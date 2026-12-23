import { randomInt } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type {
  CancelShipmentInput,
  ConfirmLabelReprintInput,
  ConfirmShippingPaymentInput,
  CreateShipmentInput,
  JsonValue,
  Shipment,
  ShipmentListFilters,
  ShipmentListPage,
  UpdateShipmentInput,
} from '../../domain/entities/shipment.entity';
import type {
  ShipmentConsumedEventType,
  ShipmentCurrentStatus,
} from '../../domain/entities/shipment-status.entity';
import { ShipmentRepository } from '../../domain/repositories/shipment.repository';
import { ShipmentStateMachine } from '../../domain/state-machine/shipment-state-machine';
import { MarketplaceWebhookSenderService } from '../../integrations/marketplace-webhook-sender.service';
import { ShipmentOutboxService } from '../../messaging/outbox/shipment-outbox.service';
import { PricingClientService } from './pricing-client.service';

const MAX_CODE_RETRY = 20;
const SHIPMENT_CODE_RULE = /^(111|101|222|333)[0-9]{9}$/;
const SHIPMENT_CODE_SEQUENCE_SIZE = 1_000_000_000;
const DESTINATION_VISIBLE_STATUSES = new Set<string>([
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'INVENTORY_CHECK',
  'DELIVERED',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'EXCEPTION',
]);

export interface OpsShipmentScopeContext {
  hubCodes: string[];
  canAccessAllHubs: boolean;
}

@Injectable()
export class ShipmentsService {
  private readonly masterdataServiceUrl =
    process.env.MASTERDATA_SERVICE_URL || 'http://localhost:3001';
  private liveHubCatalogCache: { expiresAt: number; hubs: RoutingCatalogHub[] } | null = null;

  constructor(
    @Inject(ShipmentRepository)
    private readonly shipmentRepository: ShipmentRepository,
    private readonly shipmentStateMachine: ShipmentStateMachine,
    private readonly shipmentOutboxService: ShipmentOutboxService,
    private readonly marketplaceWebhookSenderService: MarketplaceWebhookSenderService,
    private readonly pricingClientService: PricingClientService,
  ) { }

  private async getLiveRoutingHubs(): Promise<RoutingCatalogHub[] | undefined> {
    const now = Date.now();
    if (this.liveHubCatalogCache && this.liveHubCatalogCache.expiresAt > now) {
      return this.liveHubCatalogCache.hubs;
    }

    try {
      const response = await fetch(`${this.masterdataServiceUrl}/hubs?isActive=true`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) {
        return this.liveHubCatalogCache?.hubs;
      }
      const rawHubs = (await response.json()) as unknown;
      if (!Array.isArray(rawHubs) || rawHubs.length === 0) {
        return this.liveHubCatalogCache?.hubs;
      }
      const parsed = rawHubs
        .map((item) => parseMasterdataRoutingHub(item))
        .filter((hub): hub is RoutingCatalogHub => Boolean(hub));
      if (parsed.length > 0) {
        this.liveHubCatalogCache = {
          expiresAt: now + 60_000,
          hubs: parsed,
        };
        return parsed;
      }
    } catch {
      // Fallback silently to cached or static catalog when masterdata-service is unreachable
    }

    return this.liveHubCatalogCache?.hubs;
  }

  list(
    filters: ShipmentListFilters = {},
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment[] | ShipmentListPage> {
    const scopedFilters = this.applyOpsScopeToFilters(filters, opsScope);
    const shouldReturnPage =
      filters.limit !== undefined || filters.offset !== undefined;

    if (!scopedFilters) {
      return Promise.resolve(
        shouldReturnPage
          ? {
            items: [],
            pageInfo: {
              hasNextPage: false,
              total: 0,
            },
          }
          : [],
      );
    }

    if (shouldReturnPage) {
      return this.shipmentRepository.listPage(scopedFilters).then((page) => ({
        ...page,
        items: page.items.map((item) => normalizeShipmentForRead(item)),
      }));
    }

    return this.shipmentRepository
      .list(scopedFilters)
      .then((items) => items.map((item) => normalizeShipmentForRead(item)));
  }

  async getByCode(
    code: string,
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    const shipment = await this.shipmentRepository.findByCode(normalizedCode);

    if (!shipment) {
      throw new NotFoundException(`Shipment "${normalizedCode}" was not found.`);
    }

    this.ensureShipmentVisibleToOps(shipment, opsScope);
    return normalizeShipmentForRead(shipment);
  }

  async create(input: CreateShipmentInput): Promise<Shipment> {
    const rawMeta = asJsonRecord(input.metadata);
    validatePhysicalOperationalCeilings(rawMeta);

    const pricedInput = await this.pricingClientService.applyQuote(input);
    const normalizedCode = this.normalizeCode(pricedInput.code ?? null);
    const receiverPhone = extractReceiverPhoneFromMetadata(pricedInput.metadata);

    const liveRoutingHubs = await this.getLiveRoutingHubs();
    const enrichedMetadata = enrichShipmentMetadataCoordinates(
      pricedInput.metadata,
      pricedInput,
      liveRoutingHubs,
    );
    const pickupCoords = extractPickupCoordinates(enrichedMetadata as unknown as JsonValue, pricedInput);
    const deliveryCoords = extractDeliveryCoordinates(enrichedMetadata as unknown as JsonValue, pricedInput);

    const isCounterOrder = isCounterWalkInShipment(
      enrichedMetadata,
      pricedInput.createdByType,
    );

    const metaRecord = { ...asJsonRecord(enrichedMetadata) };
    enrichCommodityAndValidateCeilings(metaRecord);

    const requiresPrepaidVietQr = requiresPrepaidVietQrPayment(
      metaRecord,
      isCounterOrder,
    );
    const resolvedStatus: ShipmentCurrentStatus =
      pricedInput.currentStatus ??
      (isCounterOrder
        ? 'PICKUP_COMPLETED'
        : requiresPrepaidVietQr
          ? 'AWAITING_PAYMENT'
          : 'CREATED');
    const opCode =
      metaRecord.operatorCode ||
      (metaRecord.createdBy as Record<string, unknown> | undefined)?.username ||
      pricedInput.createdByUserId ||
      'OPS';
    const opName =
      metaRecord.operatorName ||
      (metaRecord.createdBy as Record<string, unknown> | undefined)?.name ||
      opCode;

    const finalMetadata: JsonValue = isCounterOrder
      ? ({
          ...metaRecord,
          intakeType: 'COUNTER_WALK_IN',
          initialStatus: 'PICKUP_COMPLETED',
          pickupClassification: 'COUNTER_DROP_OFF',
          skipCourierPickup: true,
          operatorCode: String(opCode),
          operatorName: String(opName),
          statusNote:
            metaRecord.statusNote ||
            `Đã tiếp nhận hàng trực tiếp tại quầy bưu cục bởi ${opName}`,
        } as unknown as JsonValue)
      : (metaRecord as unknown as JsonValue);

    const inputWithOwnership: CreateShipmentInput = {
      ...pricedInput,
      currentStatus: resolvedStatus,
      metadata: finalMetadata,
      pickupLatitude: pickupCoords.latitude,
      pickupLongitude: pickupCoords.longitude,
      deliveryLatitude: deliveryCoords.latitude,
      deliveryLongitude: deliveryCoords.longitude,
      createdByUserId: pricedInput.createdByUserId ?? (isCounterOrder ? String(opCode) : null),
      createdByType: pricedInput.createdByType ?? (isCounterOrder ? 'OPS' : null),
      receiverPhone,
    };

    const shipment = normalizedCode
      ? await this.createWithRequestedCode(inputWithOwnership, normalizedCode)
      : await this.createWithGeneratedCode(inputWithOwnership);

    // Do not publish shipment.created into operational pipeline until VietQR payment is received
    if (shipment.currentStatus !== 'AWAITING_PAYMENT') {
      await this.shipmentOutboxService.enqueueShipmentCreated(shipment);
    }

    return shipment;
  }

  async update(
    code: string,
    input: UpdateShipmentInput,
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    await this.getByCode(normalizedCode, opsScope);

    return this.shipmentRepository.update(normalizedCode, input);
  }

  async confirmLabelReprint(
    code: string,
    input: ConfirmLabelReprintInput = {},
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    const shipment = await this.getByCode(normalizedCode, opsScope);
    const metadata = asJsonRecord(shipment.metadata);
    const deliveryInfoChange = asJsonRecord(metadata.deliveryInfoChange);
    const returnWorkflow = asJsonRecord(metadata.returnWorkflow);
    const printedAt = new Date().toISOString();
    const shouldStayLocked = returnWorkflow.blocksOps === true;

    return this.shipmentRepository.updateMetadataAndLock(
      normalizedCode,
      {
        ...metadata,
        deliveryInfoChange: {
          ...deliveryInfoChange,
          requiresLabelReprint: false,
          labelReprintedAt: printedAt,
          labelReprintedBy: input.printedBy?.trim() || null,
        },
      },
      shouldStayLocked,
    );
  }

  async confirmShippingPayment(
    code: string,
    input: ConfirmShippingPaymentInput = {},
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    const shipment = await this.getByCode(normalizedCode, opsScope);
    const metadata = asJsonRecord(shipment.metadata);
    const existingPayment = asJsonRecord(metadata.payment);
    const existingPricing = asJsonRecord(metadata.pricing);
    const existingService = asJsonRecord(metadata.service);
    const existingPkg = asJsonRecord(metadata.package);
    const paidAt = new Date().toISOString();

    const shippingFee =
      toFiniteNumber(input.paidAmount) ??
      toFiniteNumber(metadata.shippingFee) ??
      toFiniteNumber(metadata.estimatedFee) ??
      toFiniteNumber(existingPayment.shippingFee) ??
      toFiniteNumber(existingService.fee) ??
      toFiniteNumber(existingPricing.totalFee) ??
      0;

    const codAmount =
      toFiniteNumber(metadata.codAmount) ??
      toFiniteNumber(existingPayment.codAmount) ??
      toFiniteNumber(existingPkg.codAmount) ??
      0;

    const paymentMethod = input.paymentMethod ?? 'VIETQR';
    const transferRef =
      input.transferRef?.trim() || `NEXUS CUOC ${normalizedCode}`;

    const nextMetadata: JsonValue = {
      ...metadata,
      payerType: 'SENDER',
      payer: 'SENDER',
      paymentMethod,
      shippingPaymentMethod: paymentMethod,
      shippingPaymentStatus: 'PAID',
      shippingPaidAt: paidAt,
      shippingPaymentRef: transferRef,
      payment: {
        ...existingPayment,
        payer: 'SENDER',
        shippingFee,
        codAmount,
        shippingPaymentMethod: paymentMethod,
        shippingPaymentStatus: 'PAID',
        shippingPaidAt: paidAt,
        shippingPaymentRef: transferRef,
        paidBy: input.paidBy?.trim() || null,
        receiverPayableAmount: codAmount,
      },
    } as unknown as JsonValue;

    if (shipment.currentStatus === 'AWAITING_PAYMENT') {
      const activatedShipment =
        await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
          normalizedCode,
          'CREATED',
          nextMetadata,
          shipment.isLocked,
        );
      await this.shipmentOutboxService.enqueueShipmentCreated(activatedShipment);
      return activatedShipment;
    }

    return this.shipmentRepository.updateMetadataAndLock(
      normalizedCode,
      nextMetadata,
      shipment.isLocked,
    );
  }

  async cancel(
    code: string,
    input: CancelShipmentInput,
    opsScope?: OpsShipmentScopeContext,
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    const shipment = await this.getByCode(normalizedCode, opsScope);

    if (!this.shipmentStateMachine.canCancel(shipment.currentStatus)) {
      throw new ConflictException(
        `Shipment "${normalizedCode}" cannot be cancelled from status "${shipment.currentStatus}".`,
      );
    }

    const cancelledShipment = await this.shipmentRepository.cancel(
      normalizedCode,
      input.reason ?? null,
    );

    await this.marketplaceWebhookSenderService.notifyStatusChanged(cancelledShipment);

    return cancelledShipment;
  }

  private applyOpsScopeToFilters(
    filters: ShipmentListFilters,
    opsScope?: OpsShipmentScopeContext,
  ): ShipmentListFilters | null {
    if (!opsScope || opsScope.canAccessAllHubs) {
      return filters;
    }

    if (opsScope.hubCodes.length === 0) {
      return null;
    }

    const requestedHubCodes = normalizeStringList(filters.hubCodes);
    const hubCodes = requestedHubCodes.length > 0
      ? requestedHubCodes.filter((requestedHubCode) =>
        opsScope.hubCodes.some((assignedHubCode) =>
          isSameHubOrScopedLocation(requestedHubCode, assignedHubCode),
        ),
      )
      : opsScope.hubCodes;

    if (hubCodes.length === 0) {
      return null;
    }

    return {
      ...filters,
      hubCodes,
    };
  }

  private ensureShipmentVisibleToOps(
    shipment: Shipment,
    opsScope?: OpsShipmentScopeContext,
  ): void {
    if (!opsScope || opsScope.canAccessAllHubs) {
      return;
    }

    const shipmentHubCodes = collectHubCodes(shipment);
    const isVisible = shipmentHubCodes.some((hubCode) =>
      opsScope.hubCodes.some((assignedHubCode) =>
        isSameHubOrScopedLocation(hubCode, assignedHubCode),
      ),
    );

    if (opsScope.hubCodes.length === 0 || !isVisible) {
      throw new ForbiddenException(
        'Tài khoản OPS không có quyền xem vận đơn ngoài phạm vi hub được gán.',
      );
    }
  }

  async applyExternalEvent(
    code: string,
    eventType: ShipmentConsumedEventType,
    data: Record<string, unknown> = {},
  ): Promise<Shipment> {
    const normalizedCode = this.normalizeRequiredCode(code);
    const shipment = await this.getByCode(normalizedCode);
    const nextStatus = this.shipmentStateMachine.resolveNextStatus(
      shipment.currentStatus,
      eventType,
      data,
    );

    const movementMetadata = this.buildMovementMetadata(
      shipment.metadata,
      eventType,
      data,
    );

    if (nextStatus === 'EXCEPTION') {
      if (movementMetadata) {
        const updatedShipment = await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
          normalizedCode,
          nextStatus,
          movementMetadata,
          true,
        );

        await this.marketplaceWebhookSenderService.notifyStatusChanged(
          updatedShipment,
          eventType,
        );

        return updatedShipment;
      }

      const updatedShipment = await this.shipmentRepository.updateCurrentStatusAndLock(
        normalizedCode,
        nextStatus,
        true,
      );

      await this.marketplaceWebhookSenderService.notifyStatusChanged(
        updatedShipment,
        eventType,
      );

      return updatedShipment;
    }

    if (eventType === 'return.started') {
      const updatedShipment = await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
        normalizedCode,
        nextStatus,
        this.buildReturnWorkflowMetadata(shipment.metadata, data, true),
        true,
      );

      await this.marketplaceWebhookSenderService.notifyStatusChanged(
        updatedShipment,
        eventType,
      );

      return updatedShipment;
    }

    if (eventType === 'return.completed') {
      const updatedShipment = await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
        normalizedCode,
        nextStatus,
        this.buildReturnWorkflowMetadata(shipment.metadata, data, false),
        false,
      );

      await this.marketplaceWebhookSenderService.notifyStatusChanged(
        updatedShipment,
        eventType,
      );

      return updatedShipment;
    }

    if (nextStatus === 'INVENTORY_CHECK') {
      const updatedShipment = movementMetadata
        ? await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
          normalizedCode,
          nextStatus,
          movementMetadata,
          false,
        )
        : await this.shipmentRepository.updateCurrentStatusAndLock(
          normalizedCode,
          nextStatus,
          false,
        );

      await this.marketplaceWebhookSenderService.notifyStatusChanged(
        updatedShipment,
        eventType,
      );

      return updatedShipment;
    }

    if (eventType === 'ndr.rescheduled') {
      const metaRecord = asJsonRecord(shipment.metadata);
      const returnWorkflow = asJsonRecord(metaRecord.returnWorkflow);
      const deliveryInfoChange = asJsonRecord(metaRecord.deliveryInfoChange);
      const shouldStayLocked =
        returnWorkflow.blocksOps === true ||
        deliveryInfoChange.requiresLabelReprint === true ||
        deliveryInfoChange.blocksOpsUntilLabelReprint === true;

      const updatedShipment = movementMetadata
        ? await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
          normalizedCode,
          nextStatus,
          movementMetadata,
          shouldStayLocked,
        )
        : await this.shipmentRepository.updateCurrentStatusAndLock(
          normalizedCode,
          nextStatus,
          shouldStayLocked,
        );

      await this.marketplaceWebhookSenderService.notifyStatusChanged(
        updatedShipment,
        eventType,
      );

      return updatedShipment;
    }

    const updatedShipment = movementMetadata
      ? await this.shipmentRepository.updateCurrentStatusMetadataAndLock(
        normalizedCode,
        nextStatus,
        movementMetadata,
        shipment.isLocked,
      )
      : await this.shipmentRepository.updateCurrentStatus(
        normalizedCode,
        nextStatus,
      );

    await this.marketplaceWebhookSenderService.notifyStatusChanged(
      updatedShipment,
      eventType,
    );

    return updatedShipment;
  }

  private async createWithRequestedCode(
    input: CreateShipmentInput,
    requestedCode: string,
  ): Promise<Shipment> {
    this.assertWaybillCode(requestedCode);

    const existedShipment = await this.shipmentRepository.findByCode(requestedCode);

    if (existedShipment) {
      throw new ConflictException(
        `Shipment code "${requestedCode}" already exists.`,
      );
    }

    return this.shipmentRepository.create({
      ...input,
      code: requestedCode,
    });
  }

  private async createWithGeneratedCode(
    input: CreateShipmentInput,
  ): Promise<Shipment> {
    const prefix = this.resolveGeneratedCodePrefix(input.metadata);

    for (let attempt = 0; attempt < MAX_CODE_RETRY; attempt += 1) {
      const generatedCode = this.generateShipmentCode(prefix);

      try {
        return await this.shipmentRepository.create({
          ...input,
          code: generatedCode,
        });
      } catch (error) {
        if (error instanceof ConflictException) {
          continue;
        }

        throw error;
      }
    }

    throw new ConflictException(
      'Unable to generate unique shipment code. Please retry.',
    );
  }

  private normalizeCode(code: string | null): string | null {
    if (!code) {
      return null;
    }

    const normalizedCode = code.trim().toUpperCase();

    if (normalizedCode.length === 0) {
      return null;
    }

    if (!/^[A-Z0-9-]{6,32}$/.test(normalizedCode)) {
      throw new BadRequestException(
        'code must match /^[A-Z0-9-]{6,32}$/ after normalization.',
      );
    }

    return normalizedCode;
  }

  private assertWaybillCode(code: string): void {
    if (!SHIPMENT_CODE_RULE.test(code)) {
      throw new BadRequestException(
        'code must be a 12-digit waybill matching /^(111|101|222|333)[0-9]{9}$/.',
      );
    }
  }

  private normalizeRequiredCode(code: string): string {
    const normalizedCode = this.normalizeCode(code);

    if (!normalizedCode) {
      throw new BadRequestException('Shipment code is required.');
    }

    return normalizedCode;
  }

  private generateShipmentCode(prefix: '111' | '101' | '222' | '333'): string {
    const sequence = randomInt(SHIPMENT_CODE_SEQUENCE_SIZE);

    return `${prefix}${String(sequence).padStart(9, '0')}`;
  }

  private resolveGeneratedCodePrefix(metadata: JsonValue | null | undefined): '111' | '101' | '222' | '333' {
    const metadataRecord = asJsonRecord(metadata);
    const platform = readString(metadataRecord.platform)?.toUpperCase() ?? '';
    const source = readString(metadataRecord.source)?.toUpperCase() ?? '';
    const integration = asJsonRecord(metadataRecord.integration);
    const integrationPlatform = readString(integration.platform)?.toUpperCase() ?? '';
    const returnWorkflow = asJsonRecord(metadataRecord.returnWorkflow);

    if (
      source.includes('RETURN') ||
      platform.includes('RETURN') ||
      returnWorkflow.blocksOps === true
    ) {
      return '222';
    }

    if (
      source.includes('MARKETPLACE') ||
      platform.includes('MARKETPLACE') ||
      platform.includes('TMDT') ||
      platform.includes('TMĐT') ||
      integrationPlatform.length > 0
    ) {
      return '111';
    }

    if (source.includes('MERCHANT') || platform.includes('MERCHANT')) {
      return '101';
    }

    return '333';
  }

  private buildReturnWorkflowMetadata(
    currentMetadata: JsonValue | null,
    eventData: Record<string, unknown>,
    blocksOps: boolean,
  ): JsonValue {
    const metadata = asJsonRecord(currentMetadata);
    const returnCase = asJsonRecord(eventData.returnCase);
    const now = new Date().toISOString();

    return {
      ...metadata,
      returnWorkflow: {
        ...asJsonRecord(metadata.returnWorkflow),
        returnCaseId: readString(returnCase.id) ?? null,
        reason: readString(returnCase.note) ?? null,
        status: blocksOps ? 'STARTED' : 'COMPLETED',
        blocksOps,
        approvedAt: readString(returnCase.startedAt) ?? now,
        completedAt: blocksOps ? null : readString(returnCase.completedAt) ?? now,
      },
    };
  }

  private buildMovementMetadata(
    currentMetadata: JsonValue | null,
    eventType: ShipmentConsumedEventType,
    eventData: Record<string, unknown>,
  ): JsonValue | null {
    let currentHubCode = this.resolveMovementHubCode(eventType, eventData);
    if (!currentHubCode) {
      return null;
    }

    const metadata = asJsonRecord(currentMetadata);
    const location = asJsonRecord(metadata.location);
    const hub = asJsonRecord(metadata.hub);
    const movement = asJsonRecord(metadata.movement);
    const routing = asJsonRecord(metadata.routing);

    // If task.assigned has a regional hub code but current shipment metadata already points to a specific branch hub,
    // prevent downgrading currentHubCode to the regional hub
    if (eventType === 'task.assigned' && isRegionalHub(currentHubCode)) {
      const existingBranchHub =
        normalizeString(metadata.currentHubCode) ??
        normalizeString(routing.originHubCode) ??
        normalizeString(metadata.senderHubCode) ??
        normalizeString(location.hubCode);
      if (existingBranchHub && !isRegionalHub(existingBranchHub)) {
        currentHubCode = existingBranchHub;
      }
    }
    const touchedHubCodes = normalizeStringList([
      ...asUnknownArray(movement.hubCodes),
      currentHubCode,
    ]);

    let assignedCourierId: string | null = null;
    let taskType: string | null = null;
    if (eventType === 'task.assigned') {
      const task = asJsonRecord(eventData.task);
      taskType = readString(task.taskType);
      const assignments = asUnknownArray(task.assignments);
      if (assignments.length > 0) {
        const activeAssignment = asJsonRecord(
          assignments.find((a: any) => !a?.unassignedAt) || assignments[assignments.length - 1],
        );
        assignedCourierId = readString(activeAssignment.courierId);
      }
    }

    const isPickupConfirmed = eventType === 'scan.pickup_confirmed';
    const isScanInbound = eventType === 'scan.inbound';

    return {
      ...metadata,
      currentHubCode,
      currentLocation: currentHubCode,
      ...(isPickupConfirmed || isScanInbound ? { currentTaskType: null } : {}),
      ...(assignedCourierId
        ? {
            assignedCourier: assignedCourierId,
            assignedCourierId: assignedCourierId,
            courierId: assignedCourierId,
            currentTaskType: taskType,
            lastAssignedTaskType: taskType,
            ...(taskType === 'DELIVERY' ? { deliveryCourierId: assignedCourierId } : {}),
            ...(taskType === 'PICKUP' ? { pickupCourierId: assignedCourierId } : {}),
          }
        : {}),
      location: {
        ...location,
        hubCode: currentHubCode,
        current: currentHubCode,
      },
      hub: {
        ...hub,
        code: currentHubCode,
        currentCode: currentHubCode,
      },
      movement: {
        ...movement,
        hubCodes: touchedHubCodes,
        hubCodesText: `|${touchedHubCodes.join('|')}|`,
        lastEventType: eventType,
        lastUpdatedAt: new Date().toISOString(),
      },
    };
  }

  private resolveMovementHubCode(
    eventType: ShipmentConsumedEventType,
    eventData: Record<string, unknown>,
  ): string | null {
    if (
      eventType === 'scan.pickup_confirmed' ||
      eventType === 'scan.inbound' ||
      eventType === 'scan.outbound'
    ) {
      const scanEvent = asJsonRecord(eventData.scanEvent);
      return normalizeString(scanEvent.locationCode);
    }

    if (eventType === 'manifest.received') {
      const receive = asJsonRecord(eventData.receive);
      const manifest = asJsonRecord(eventData.manifest);
      return (
        normalizeString(receive.processingHubCode) ??
        normalizeString(manifest.destinationHubCode)
      );
    }

    if (eventType === 'manifest.unsealed') {
      const unseal = asJsonRecord(eventData.unseal);
      const manifest = asJsonRecord(eventData.manifest);
      return (
        normalizeString(unseal.processingHubCode) ??
        normalizeString(manifest.destinationHubCode)
      );
    }

    if (eventType === 'task.assigned') {
      const location = asJsonRecord(eventData.location);
      return normalizeString(location.locationCode);
    }

    return null;
  }
}

export function isCounterWalkInShipment(
  metadata: unknown,
  createdByType?: string | null,
): boolean {
  if (!metadata || typeof metadata !== 'object') {
    return createdByType === 'OPS';
  }
  const meta = metadata as Record<string, unknown>;
  const intakeType = meta.intakeType;
  const initialStatus = meta.initialStatus;
  const source = typeof meta.source === 'string' ? meta.source : '';
  const platform = typeof meta.platform === 'string' ? meta.platform : '';
  const pickupClassification = meta.pickupClassification;

  return (
    intakeType === 'COUNTER_WALK_IN' ||
    initialStatus === 'PICKUP_COMPLETED' ||
    pickupClassification === 'COUNTER_DROP_OFF' ||
    meta.pickupType === 'COUNTER' ||
    meta.skipCourierPickup === true ||
    createdByType === 'OPS' ||
    source.startsWith('ops-web') ||
    platform.startsWith('OPS_')
  );
}

function asJsonRecord(value: unknown): Record<string, JsonValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, JsonValue>;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function normalizeString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim().toUpperCase()
    : null;
}

function normalizeStringList(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];

  return Array.from(
    new Set(
      values
        .filter((item): item is string => typeof item === 'string')
        .flatMap((item) => item.split(','))
        .map((item) => normalizeString(item))
        .filter((item): item is string => item !== null),
    ),
  );
}

function collectHubCodes(shipment: Shipment): string[] {
  const metadata = asJsonRecord(shipment.metadata);
  const sender = asJsonRecord(metadata.sender);
  const receiver = asJsonRecord(metadata.receiver);
  const routing = asJsonRecord(metadata.routing);
  const location = asJsonRecord(metadata.location);
  const hub = asJsonRecord(metadata.hub);
  const movement = asJsonRecord(metadata.movement);
  const destinationCodes = DESTINATION_VISIBLE_STATUSES.has(shipment.currentStatus)
    ? [
      metadata.receiverHubCode,
      metadata.destinationHubCode,
      receiver.hubCode,
      routing.destinationHubCode,
    ]
    : [];

  return normalizeStringList([
    metadata.senderHubCode,
    metadata.originHubCode,
    metadata.currentHubCode,
    metadata.currentLocation,
    sender.hubCode,
    routing.originHubCode,
    location.hubCode,
    location.current,
    hub.code,
    hub.currentCode,
    ...asUnknownArray(movement.hubCodes),
    ...destinationCodes,
  ]);
}

function asUnknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

function isSameHubOrScopedLocation(
  targetCode: string,
  assignedHubCode: string,
): boolean {
  const targetPrefixes = getBranchHubProvinceScopePrefixes(targetCode);
  const assignedPrefixes = getBranchHubProvinceScopePrefixes(assignedHubCode);

  const hasCommonPrefix = targetPrefixes.some((tp) =>
    assignedPrefixes.some((ap) => tp === ap || tp.startsWith(ap) || ap.startsWith(tp)),
  );

  return (
    targetCode === assignedHubCode ||
    targetCode.startsWith(`${assignedHubCode}-`) ||
    targetCode.startsWith(`${assignedHubCode}_`) ||
    targetCode.startsWith(`${assignedHubCode}.`) ||
    hasCommonPrefix
  );
}

function isRegionalHub(code?: string | null): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  return ['001N001', '002C001', '003S001'].includes(normalized) || /^\d{3}[A-Z]\d{3}$/.test(normalized);
}

function getBranchHubProvinceScopePrefixes(hubCode: string): string[] {
  const normalizedHubCode = hubCode.trim().toUpperCase();

  if (normalizedHubCode === 'HCM-001' || normalizedHubCode === 'HUB_HCM' || normalizedHubCode === 'HUB-HCM-001') {
    return ['003079', '079', '003'];
  }
  if (normalizedHubCode === 'HN-001' || normalizedHubCode === 'HUB_HN' || normalizedHubCode === 'HUB-HN-001' || normalizedHubCode === 'HUB_HANOI') {
    return ['001001', '001'];
  }
  if (normalizedHubCode === 'DN-001' || normalizedHubCode === 'HUB_DN' || normalizedHubCode === 'HUB-DN-001' || normalizedHubCode === 'HUB_DANANG') {
    return ['002048', '048', '002'];
  }

  // Regional Hubs (e.g. 001N001, 002C001, 003S001) -> Match 3-digit region prefix (001, 002, 003)
  if (/^\d{3}[A-Z]\d{3}$/.test(normalizedHubCode)) {
    return [normalizedHubCode.slice(0, 3)];
  }

  // Branch Hubs (e.g. 003079B001) -> Match 6-digit province prefix (003079), 3-digit region prefix (003), and 3-digit province code (079)
  if (/^\d{6}[A-Z][A-Z0-9]*$/.test(normalizedHubCode)) {
    return [
      normalizedHubCode.slice(0, 6),
      normalizedHubCode.slice(0, 3),
      normalizedHubCode.slice(3, 6),
    ];
  }

  // Ward Hubs (e.g. 07912W001) -> Match 3-digit province prefix (079)
  if (/^\d{5,}[A-Z][A-Z0-9]*$/.test(normalizedHubCode)) {
    return [normalizedHubCode.slice(0, 3)];
  }

  return [];
}

function extractReceiverPhoneFromMetadata(
  metadata: JsonValue | null | undefined,
): string | null {
  const metadataRecord = asJsonRecord(metadata);
  const receiverRecord = asJsonRecord(metadataRecord.receiver);
  const phone = readString(receiverRecord.phone);

  return phone ? phone.trim() : null;
}

interface CoordinatePoint {
  latitude: number;
  longitude: number;
}

const DEFAULT_PROVINCE_COORDINATES: Record<string, CoordinatePoint> = {
  'ha noi': { latitude: 21.028511, longitude: 105.854444 },
  'hanoi': { latitude: 21.028511, longitude: 105.854444 },
  'cao bang': { latitude: 22.6657, longitude: 106.2577 },
  'tuyen quang': { latitude: 21.8233, longitude: 105.2181 },
  'dien bien': { latitude: 21.386, longitude: 103.023 },
  'lai chau': { latitude: 22.3965, longitude: 103.4682 },
  'son la': { latitude: 21.3283, longitude: 103.9148 },
  'lao cai': { latitude: 22.4856, longitude: 103.9707 },
  'thai nguyen': { latitude: 21.5942, longitude: 105.8482 },
  'lang son': { latitude: 21.8537, longitude: 106.7615 },
  'quang ninh': { latitude: 20.9505, longitude: 107.0734 },
  'bac ninh': { latitude: 21.1861, longitude: 106.0763 },
  'phu tho': { latitude: 21.3227, longitude: 105.228 },
  'hai phong': { latitude: 20.8449, longitude: 106.6881 },
  'hung yen': { latitude: 20.6464, longitude: 106.0511 },
  'ninh binh': { latitude: 20.2506, longitude: 105.9745 },
  'thanh hoa': { latitude: 19.8067, longitude: 105.7852 },
  'nghe an': { latitude: 18.6734, longitude: 105.6813 },
  'ha tinh': { latitude: 18.3435, longitude: 105.9058 },
  'quang tri': { latitude: 16.8163, longitude: 107.1006 },
  'hue': { latitude: 16.4637, longitude: 107.5909 },
  'thua thien hue': { latitude: 16.4637, longitude: 107.5909 },
  'da nang': { latitude: 16.06778, longitude: 108.22083 },
  'danang': { latitude: 16.06778, longitude: 108.22083 },
  'quang ngai': { latitude: 15.1205, longitude: 108.7923 },
  'gia lai': { latitude: 13.9833, longitude: 108.0 },
  'khanh hoa': { latitude: 12.2388, longitude: 109.1967 },
  'dak lak': { latitude: 12.6667, longitude: 108.05 },
  'lam dong': { latitude: 11.9404, longitude: 108.4583 },
  'dong nai': { latitude: 10.9574, longitude: 106.8427 },
  'ho chi minh': { latitude: 10.776889, longitude: 106.700806 },
  'tphcm': { latitude: 10.776889, longitude: 106.700806 },
  'sai gon': { latitude: 10.776889, longitude: 106.700806 },
  'tay ninh': { latitude: 11.3101, longitude: 106.0983 },
  'dong thap': { latitude: 10.4577, longitude: 105.6331 },
  'vinh long': { latitude: 10.2537, longitude: 105.9722 },
  'an giang': { latitude: 10.3759, longitude: 105.4185 },
  'can tho': { latitude: 10.0452, longitude: 105.7469 },
  'ca mau': { latitude: 9.1769, longitude: 105.1524 },
};

const DEFAULT_HUB_COORDINATES: Record<string, CoordinatePoint> = {
  '001N001': { latitude: 21.0253, longitude: 105.8572 },
  '001001B001': { latitude: 21.028511, longitude: 105.854444 },
  'HUB_HANOI': { latitude: 21.028511, longitude: 105.854444 },
  'HUB-HN-001': { latitude: 21.028511, longitude: 105.854444 },
  '002C001': { latitude: 16.0718, longitude: 108.2241 },
  '002048B001': { latitude: 16.06778, longitude: 108.22083 },
  'HUB_DANANG': { latitude: 16.06778, longitude: 108.22083 },
  'HUB-DN-001': { latitude: 16.06778, longitude: 108.22083 },
  '003S001': { latitude: 10.7797, longitude: 106.6991 },
  '003079B001': { latitude: 10.776889, longitude: 106.700806 },
  'HUB_HCM': { latitude: 10.776889, longitude: 106.700806 },
  'HUB-HCM-001': { latitude: 10.776889, longitude: 106.700806 },
  '001004B001': { latitude: 22.6657, longitude: 106.2577 },
  'HUB_CAOBANG': { latitude: 22.6657, longitude: 106.2577 },
  'HUB-CB-001': { latitude: 22.6657, longitude: 106.2577 },
};

function resolveCoordinateFallback(
  partyRecord: Record<string, unknown> | null,
  hubCode: string | null | undefined,
  fallbackProvinceName?: string | null,
): CoordinatePoint {
  if (partyRecord) {
    const rawLat = partyRecord.latitude ?? partyRecord.lat ?? (partyRecord.coordinate as Record<string, unknown> | undefined)?.latitude ?? (partyRecord.location as Record<string, unknown> | undefined)?.latitude;
    const rawLng = partyRecord.longitude ?? partyRecord.lng ?? (partyRecord.coordinate as Record<string, unknown> | undefined)?.longitude ?? (partyRecord.location as Record<string, unknown> | undefined)?.longitude;
    const numLat = typeof rawLat === 'number' ? rawLat : typeof rawLat === 'string' ? Number(rawLat) : null;
    const numLng = typeof rawLng === 'number' ? rawLng : typeof rawLng === 'string' ? Number(rawLng) : null;
    if (
      numLat !== null &&
      numLng !== null &&
      Number.isFinite(numLat) &&
      Number.isFinite(numLng) &&
      numLat >= -90 &&
      numLat <= 90 &&
      numLng >= -180 &&
      numLng <= 180
    ) {
      return { latitude: Number(numLat.toFixed(6)), longitude: Number(numLng.toFixed(6)) };
    }
  }

  const wardHub = partyRecord ? resolvePartyWardHub(partyRecord as Record<string, JsonValue>) : undefined;
  if (wardHub) return { latitude: wardHub.latitude, longitude: wardHub.longitude };

  const normHub = (hubCode || (partyRecord?.hubCode as string) || '').trim().toUpperCase();
  if (normHub) {
    const matchedSpatialWard = SPATIAL_WARD_HUBS.find((w) => w.code === normHub);
    if (matchedSpatialWard) {
      return { latitude: matchedSpatialWard.latitude, longitude: matchedSpatialWard.longitude };
    }
    if (DEFAULT_HUB_COORDINATES[normHub]) {
      return DEFAULT_HUB_COORDINATES[normHub];
    }
  }

  const rawAddressText = [
    partyRecord?.province,
    partyRecord?.region,
    fallbackProvinceName,
    partyRecord?.address,
    partyRecord?.addressDetail,
  ]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ');

  const normAddress = rawAddressText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^(thanh pho|tinh|tp)\s+/i, '')
    .trim();

  for (const [key, coords] of Object.entries(DEFAULT_PROVINCE_COORDINATES)) {
    if (normAddress.includes(key) || key.includes(normAddress)) {
      return coords;
    }
  }

  return { latitude: 10.776889, longitude: 106.700806 };
}

function extractPickupCoordinates(
  metadata: JsonValue | null | undefined,
  input?: CreateShipmentInput,
): CoordinatePoint {
  if (
    typeof input?.pickupLatitude === 'number' &&
    typeof input?.pickupLongitude === 'number' &&
    Number.isFinite(input.pickupLatitude) &&
    Number.isFinite(input.pickupLongitude)
  ) {
    return {
      latitude: Number(input.pickupLatitude.toFixed(6)),
      longitude: Number(input.pickupLongitude.toFixed(6)),
    };
  }

  const metadataRecord = asJsonRecord(metadata);
  const senderRecord = asJsonRecord(metadataRecord.sender);
  const routingRecord = asJsonRecord(metadataRecord.routing);
  const hubCode = readString(routingRecord.originHubCode) ?? readString(metadataRecord.originHubCode) ?? readString(metadataRecord.senderHubCode);

  return resolveCoordinateFallback(senderRecord, hubCode);
}

function extractDeliveryCoordinates(
  metadata: JsonValue | null | undefined,
  input?: CreateShipmentInput,
): CoordinatePoint {
  if (
    typeof input?.deliveryLatitude === 'number' &&
    typeof input?.deliveryLongitude === 'number' &&
    Number.isFinite(input.deliveryLatitude) &&
    Number.isFinite(input.deliveryLongitude)
  ) {
    return {
      latitude: Number(input.deliveryLatitude.toFixed(6)),
      longitude: Number(input.deliveryLongitude.toFixed(6)),
    };
  }

  const metadataRecord = asJsonRecord(metadata);
  const receiverRecord = asJsonRecord(metadataRecord.receiver);
  const routingRecord = asJsonRecord(metadataRecord.routing);
  const hubCode = readString(routingRecord.destinationHubCode) ?? readString(metadataRecord.destinationHubCode) ?? readString(metadataRecord.receiverHubCode);

  return resolveCoordinateFallback(receiverRecord, hubCode);
}

export interface RoutingCatalogHub {
  code: string;
  name: string;
  level: number;
  province: string;
  district?: string;
  ward?: string;
  parentHubCode?: string;
  latitude: number;
  longitude: number;
  boundaryPolygon?: Array<[number, number]>;
  isActive?: boolean;
}

const LEGACY_HUB_CODE_ALIASES: Record<string, string> = {
  'HUB-HCM-001': '003079B001',
  'HCM-001': '003079B001',
  'HUB_HCM': '003079B001',
  'HUB-HN-001': '001001B001',
  'HN-001': '001001B001',
  'HUB_HANOI': '001001B001',
  'HUB-DN-001': '002048B001',
  'DN-001': '002048B001',
  'HUB_DANANG': '002048B001',
  'HUB-CB-001': '001004B001',
  'HUB_CAOBANG': '001004B001',
  'HUB-HP-001': '001031B001',
  'HUB-CT-001': '003092B001',
  'HUB-DNA-001': '003075B001',
  'HUB-TD-001': '003079B001',
};

const PROVINCE_63_TO_34_ALIASES: Record<string, string> = {
  'hcm': 'ho chi minh',
  'tphcm': 'ho chi minh',
  'sai gon': 'ho chi minh',
  'saigon': 'ho chi minh',
  'ho chi minh': 'ho chi minh',
  'binh duong': 'ho chi minh',
  'ba ria vung tau': 'ho chi minh',
  'ba ria - vung tau': 'ho chi minh',
  'vung tau': 'ho chi minh',
  'hn': 'ha noi',
  'hanoi': 'ha noi',
  'ha noi': 'ha noi',
  'dn': 'da nang',
  'danang': 'da nang',
  'da nang': 'da nang',
  'quang nam': 'da nang',
  'thua thien hue': 'hue',
  'thua thien - hue': 'hue',
  'hue': 'hue',
  'ha giang': 'tuyen quang',
  'yen bai': 'lao cai',
  'bac kan': 'thai nguyen',
  'bac can': 'thai nguyen',
  'bac giang': 'bac ninh',
  'vinh phuc': 'phu tho',
  'hoa binh': 'phu tho',
  'hai duong': 'hai phong',
  'thai binh': 'hung yen',
  'ha nam': 'ninh binh',
  'nam dinh': 'ninh binh',
  'quang binh': 'quang tri',
  'kon tum': 'quang ngai',
  'binh dinh': 'gia lai',
  'ninh thuan': 'khanh hoa',
  'phu yen': 'dak lak',
  'dak nong': 'lam dong',
  'binh thuan': 'lam dong',
  'binh phuoc': 'dong nai',
  'long an': 'tay ninh',
  'tien giang': 'dong thap',
  'ben tre': 'vinh long',
  'tra vinh': 'vinh long',
  'kien giang': 'an giang',
  'hau giang': 'can tho',
  'soc trang': 'can tho',
  'bac lieu': 'ca mau',
};

const PROVINCIAL_BRANCH_CATALOG: RoutingCatalogHub[] = [
  { code: '001001B001', name: 'Bưu cục Hà Nội', level: 2, province: 'Thành phố Hà Nội', latitude: 21.028511, longitude: 105.854444 },
  { code: '001004B001', name: 'Bưu cục Cao Bằng', level: 2, province: 'Tỉnh Cao Bằng', latitude: 22.6657, longitude: 106.2577 },
  { code: '001008B001', name: 'Bưu cục Tuyên Quang', level: 2, province: 'Tỉnh Tuyên Quang', latitude: 21.8233, longitude: 105.2181 },
  { code: '001011B001', name: 'Bưu cục Điện Biên', level: 2, province: 'Tỉnh Điện Biên', latitude: 21.386, longitude: 103.023 },
  { code: '001012B001', name: 'Bưu cục Lai Châu', level: 2, province: 'Tỉnh Lai Châu', latitude: 22.3965, longitude: 103.4682 },
  { code: '001014B001', name: 'Bưu cục Sơn La', level: 2, province: 'Tỉnh Sơn La', latitude: 21.3283, longitude: 103.9148 },
  { code: '001015B001', name: 'Bưu cục Lào Cai', level: 2, province: 'Tỉnh Lào Cai', latitude: 22.4856, longitude: 103.9707 },
  { code: '001019B001', name: 'Bưu cục Thái Nguyên', level: 2, province: 'Tỉnh Thái Nguyên', latitude: 21.5942, longitude: 105.8482 },
  { code: '001020B001', name: 'Bưu cục Lạng Sơn', level: 2, province: 'Tỉnh Lạng Sơn', latitude: 21.8537, longitude: 106.7615 },
  { code: '001022B001', name: 'Bưu cục Quảng Ninh', level: 2, province: 'Tỉnh Quảng Ninh', latitude: 20.9505, longitude: 107.0734 },
  { code: '001024B001', name: 'Bưu cục Bắc Ninh', level: 2, province: 'Tỉnh Bắc Ninh', latitude: 21.1861, longitude: 106.0763 },
  { code: '001025B001', name: 'Bưu cục Phú Thọ', level: 2, province: 'Tỉnh Phú Thọ', latitude: 21.3227, longitude: 105.228 },
  { code: '001031B001', name: 'Bưu cục Hải Phòng', level: 2, province: 'Thành phố Hải Phòng', latitude: 20.8449, longitude: 106.6881 },
  { code: '001033B001', name: 'Bưu cục Hưng Yên', level: 2, province: 'Tỉnh Hưng Yên', latitude: 20.6464, longitude: 106.0511 },
  { code: '001037B001', name: 'Bưu cục Ninh Bình', level: 2, province: 'Tỉnh Ninh Bình', latitude: 20.2506, longitude: 105.9745 },
  { code: '002038B001', name: 'Bưu cục Thanh Hóa', level: 2, province: 'Tỉnh Thanh Hóa', latitude: 19.8067, longitude: 105.7852 },
  { code: '002040B001', name: 'Bưu cục Nghệ An', level: 2, province: 'Tỉnh Nghệ An', latitude: 18.6734, longitude: 105.6813 },
  { code: '002042B001', name: 'Bưu cục Hà Tĩnh', level: 2, province: 'Tỉnh Hà Tĩnh', latitude: 18.3435, longitude: 105.9058 },
  { code: '002044B001', name: 'Bưu cục Quảng Trị', level: 2, province: 'Tỉnh Quảng Trị', latitude: 16.8163, longitude: 107.1006 },
  { code: '002046B001', name: 'Bưu cục Huế', level: 2, province: 'Thành phố Huế', latitude: 16.4637, longitude: 107.5909 },
  { code: '002048B001', name: 'Bưu cục Đà Nẵng', level: 2, province: 'Thành phố Đà Nẵng', latitude: 16.06778, longitude: 108.22083 },
  { code: '002051B001', name: 'Bưu cục Quảng Ngãi', level: 2, province: 'Tỉnh Quảng Ngãi', latitude: 15.1205, longitude: 108.7923 },
  { code: '002052B001', name: 'Bưu cục Gia Lai', level: 2, province: 'Tỉnh Gia Lai', latitude: 13.9833, longitude: 108.0 },
  { code: '002056B001', name: 'Bưu cục Khánh Hòa', level: 2, province: 'Tỉnh Khánh Hòa', latitude: 12.2388, longitude: 109.1967 },
  { code: '002066B001', name: 'Bưu cục Đắk Lắk', level: 2, province: 'Tỉnh Đắk Lắk', latitude: 12.6667, longitude: 108.05 },
  { code: '002068B001', name: 'Bưu cục Lâm Đồng', level: 2, province: 'Tỉnh Lâm Đồng', latitude: 11.9404, longitude: 108.4583 },
  { code: '003075B001', name: 'Bưu cục Đồng Nai', level: 2, province: 'Tỉnh Đồng Nai', latitude: 10.9574, longitude: 106.8427 },
  { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', level: 2, province: 'Thành phố Hồ Chí Minh', latitude: 10.776889, longitude: 106.700806 },
  { code: '003080B001', name: 'Bưu cục Tây Ninh', level: 2, province: 'Tỉnh Tây Ninh', latitude: 11.3101, longitude: 106.0983 },
  { code: '003082B001', name: 'Bưu cục Đồng Tháp', level: 2, province: 'Tỉnh Đồng Tháp', latitude: 10.4577, longitude: 105.6331 },
  { code: '003086B001', name: 'Bưu cục Vĩnh Long', level: 2, province: 'Tỉnh Vĩnh Long', latitude: 10.2537, longitude: 105.9722 },
  { code: '003091B001', name: 'Bưu cục An Giang', level: 2, province: 'Tỉnh An Giang', latitude: 10.3759, longitude: 105.4185 },
  { code: '003092B001', name: 'Bưu cục Cần Thơ', level: 2, province: 'Thành phố Cần Thơ', latitude: 10.0452, longitude: 105.7469 },
  { code: '003096B001', name: 'Bưu cục Cà Mau', level: 2, province: 'Tỉnh Cà Mau', latitude: 9.1769, longitude: 105.1524 },
];

interface SpatialWardHub {
  code: string;
  name: string;
  parentHubCode: string;
  province?: string;
  district?: string;
  ward?: string;
  latitude: number;
  longitude: number;
  boundaryPolygon: Array<[number, number]>;
}

const SPATIAL_WARD_HUBS: SpatialWardHub[] = [
  // Bình Dương
  {
    code: '07401W001',
    name: 'Bưu cục Phường Dĩ An',
    parentHubCode: '003074B001',
    latitude: 10.9032,
    longitude: 106.7725,
    boundaryPolygon: [
      [10.9250, 106.7620],
      [10.9235, 106.7710],
      [10.9180, 106.7785],
      [10.9125, 106.7840],
      [10.9080, 106.7920],
      [10.9015, 106.7865],
      [10.8950, 106.7790],
      [10.8880, 106.7750],
      [10.8810, 106.7720],
      [10.8775, 106.7680],
      [10.8830, 106.7610],
      [10.8890, 106.7565],
      [10.8970, 106.7540],
      [10.9060, 106.7560],
      [10.9160, 106.7585],
      [10.9250, 106.7620],
    ],
  },
  // TP.HCM
  {
    code: '07901W001',
    name: 'Bưu cục Phường Bến Thành',
    parentHubCode: '003079B001',
    latitude: 10.7715,
    longitude: 106.6932,
    boundaryPolygon: [
      [10.766, 106.687],
      [10.777, 106.689],
      [10.779, 106.696],
      [10.774, 106.699],
      [10.768, 106.696],
      [10.765, 106.691],
      [10.766, 106.687],
    ],
  },
  {
    code: '07901W002',
    name: 'Bưu cục Phường Bến Nghé',
    parentHubCode: '003079B001',
    latitude: 10.7758,
    longitude: 106.7012,
    boundaryPolygon: [
      [10.772, 106.698],
      [10.785, 106.701],
      [10.789, 106.707],
      [10.778, 106.712],
      [10.770, 106.706],
      [10.772, 106.698],
    ],
  },
  {
    code: '07903W001',
    name: 'Bưu cục Phường 13 - Quận 3',
    parentHubCode: '003079B001',
    latitude: 10.7891,
    longitude: 106.6775,
    boundaryPolygon: [
      [10.782, 106.671],
      [10.794, 106.673],
      [10.795, 106.684],
      [10.784, 106.683],
      [10.782, 106.671],
    ],
  },
  {
    code: '07905W001',
    name: 'Bưu cục Phường 2 - Quận 5',
    parentHubCode: '003079B001',
    latitude: 10.7538,
    longitude: 106.6782,
    boundaryPolygon: [
      [10.746, 106.672],
      [10.759, 106.673],
      [10.760, 106.685],
      [10.748, 106.684],
      [10.746, 106.672],
    ],
  },
  {
    code: '07904W001',
    name: 'Bưu cục Phường An Nhơn - Gò Vấp',
    parentHubCode: '003079B001',
    latitude: 10.840,
    longitude: 106.680,
    boundaryPolygon: [
      [10.825, 106.668],
      [10.855, 106.670],
      [10.856, 106.692],
      [10.828, 106.690],
      [10.825, 106.668],
    ],
  },
  {
    code: '07912W001',
    name: 'Bưu cục Phường An Phú Đông - Quận 12',
    parentHubCode: '003079B001',
    latitude: 10.867,
    longitude: 106.696,
    boundaryPolygon: [
      [10.850, 106.683],
      [10.880, 106.686],
      [10.885, 106.713],
      [10.857, 106.715],
      [10.850, 106.683],
    ],
  },
  {
    code: '07913W001',
    name: 'Bưu cục Phường 13 - Tân Bình',
    parentHubCode: '003079B001',
    latitude: 10.8035,
    longitude: 106.6436,
    boundaryPolygon: [
      [10.794, 106.633],
      [10.815, 106.636],
      [10.813, 106.655],
      [10.796, 106.652],
      [10.794, 106.633],
    ],
  },
  // Hà Nội
  {
    code: '00101W001',
    name: 'Bưu cục Phường Hàng Bài - Hoàn Kiếm',
    parentHubCode: '001001B001',
    latitude: 21.0185,
    longitude: 105.8524,
    boundaryPolygon: [
      [21.012, 105.847],
      [21.024, 105.849],
      [21.025, 105.858],
      [21.013, 105.857],
      [21.012, 105.847],
    ],
  },
  {
    code: '00102W001',
    name: 'Bưu cục Phường Kim Mã - Ba Đình',
    parentHubCode: '001001B001',
    latitude: 21.0318,
    longitude: 105.8247,
    boundaryPolygon: [
      [21.025, 105.817],
      [21.037, 105.819],
      [21.038, 105.831],
      [21.026, 105.829],
      [21.025, 105.817],
    ],
  },
  {
    code: '00103W001',
    name: 'Bưu cục Phường Dịch Vọng - Cầu Giấy',
    parentHubCode: '001001B001',
    latitude: 21.0336,
    longitude: 105.7958,
    boundaryPolygon: [
      [21.025, 105.787],
      [21.041, 105.789],
      [21.042, 105.804],
      [21.027, 105.803],
      [21.025, 105.787],
    ],
  },
  {
    code: '00104W001',
    name: 'Bưu cục Phường Trung Liệt - Đống Đa',
    parentHubCode: '001001B001',
    latitude: 21.0135,
    longitude: 105.8194,
    boundaryPolygon: [
      [21.007, 105.811],
      [21.019, 105.813],
      [21.020, 105.826],
      [21.008, 105.825],
      [21.007, 105.811],
    ],
  },
  // Đà Nẵng
  {
    code: '04801W001',
    name: 'Bưu cục Phường Thạch Thang - Hải Châu',
    parentHubCode: '002048B001',
    province: 'Thành phố Đà Nẵng',
    district: 'Quận Hải Châu',
    ward: 'Phường Thạch Thang',
    latitude: 16.0742,
    longitude: 108.2239,
    boundaryPolygon: [
      [16.067, 108.217],
      [16.081, 108.219],
      [16.082, 108.229],
      [16.068, 108.228],
      [16.067, 108.217],
    ],
  },
  {
    code: '04801W002',
    name: 'Bưu cục Phường Thanh Bình - Hải Châu',
    parentHubCode: '002048B001',
    province: 'Thành phố Đà Nẵng',
    district: 'Quận Hải Châu',
    ward: 'Phường Thanh Bình',
    latitude: 16.0635,
    longitude: 108.2105,
    boundaryPolygon: [
      [16.056, 108.203],
      [16.071, 108.204],
      [16.072, 108.217],
      [16.057, 108.216],
      [16.056, 108.203],
    ],
  },
  {
    code: '04802W001',
    name: 'Bưu cục Phường An Hải Bắc - Sơn Trà',
    parentHubCode: '002048B001',
    province: 'Thành phố Đà Nẵng',
    district: 'Quận Sơn Trà',
    ward: 'Phường An Hải Bắc',
    latitude: 16.078,
    longitude: 108.2365,
    boundaryPolygon: [
      [16.070, 108.229],
      [16.086, 108.230],
      [16.087, 108.246],
      [16.071, 108.245],
      [16.070, 108.229],
    ],
  },
];

function isPointInPolygon(
  point: CoordinatePoint,
  polygon: Array<[number, number]>,
): boolean {
  if (!polygon || polygon.length < 3) return false;
  const x = point.latitude;
  const y = point.longitude;
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;

    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function normalizeRoutingLocation(value: unknown): string {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|p\.|xa|thi tran|tt\.|quan|q\.|huyen|h\.|thi xa|tx\.)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalizeProvince(value: unknown): string {
  const norm = normalizeRoutingLocation(value).replace(/\s*-\s*/g, ' ');
  if (!norm) return '';
  return PROVINCE_63_TO_34_ALIASES[norm] ?? norm;
}

function normalizeDistrictTokens(value: unknown): string[] {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const pieces = raw.split(/[-,/|]+/);
  const tokens = new Set<string>();
  const whole = normalizeRoutingLocation(raw);
  if (whole) tokens.add(whole);
  for (const piece of pieces) {
    const norm = normalizeRoutingLocation(piece);
    if (norm) tokens.add(norm);
  }
  return Array.from(tokens);
}

function isHqOrRegionalHubCode(code?: string | null): boolean {
  const normalized = (code || '').trim().toUpperCase();
  return /^\d{3}HQ\d+$/.test(normalized) || /^\d{3}[A-Z]\d{3}$/.test(normalized);
}

function isProvincialHubCode(code?: string | null): boolean {
  return /^\d{6}B\d+$/.test((code || '').trim().toUpperCase());
}

function isWardHubEntry(hub: RoutingCatalogHub): boolean {
  const code = (hub.code || '').trim().toUpperCase();
  if (isHqOrRegionalHubCode(code) || isProvincialHubCode(code)) return false;
  return hub.level === 3 || /^\d{5}W\d+$/.test(code) || Boolean(hub.ward && hub.district);
}

function normalizeHubCodeAlias(code?: string | null): string | null {
  const normalized = (code || '').trim().toUpperCase();
  if (!normalized) return null;
  return LEGACY_HUB_CODE_ALIASES[normalized] ?? normalized;
}

function inferSpatialWardMeta(hub: SpatialWardHub): RoutingCatalogHub {
  const stripped = hub.name.replace(/^Bưu cục\s+/i, '');
  const [wardPart, districtPart] = stripped.split(' - ').map((s) => s.trim());
  const province =
    hub.province ??
    (hub.parentHubCode === '001001B001'
      ? 'Thành phố Hà Nội'
      : hub.parentHubCode === '002048B001'
        ? 'Thành phố Đà Nẵng'
        : hub.parentHubCode === '003074B001'
          ? 'Tỉnh Bình Dương'
          : 'Thành phố Hồ Chí Minh');
  const inferredDistrict =
    hub.district ??
    districtPart ??
    (hub.code === '07901W001' || hub.code === '07901W002'
      ? 'Quận 1'
      : hub.code === '07401W001'
        ? 'Thành phố Dĩ An'
        : undefined);
  return {
    code: hub.code,
    name: hub.name,
    level: 3,
    province,
    district: inferredDistrict,
    ward: hub.ward ?? wardPart,
    parentHubCode: hub.parentHubCode,
    latitude: hub.latitude,
    longitude: hub.longitude,
    boundaryPolygon: hub.boundaryPolygon,
    isActive: true,
  };
}

function parseMasterdataRoutingHub(raw: unknown): RoutingCatalogHub | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const code = typeof rec.code === 'string' ? rec.code.trim().toUpperCase() : '';
  if (!code) return null;

  let addr: Record<string, unknown> = {};
  if (typeof rec.address === 'string') {
    try {
      const parsed = JSON.parse(rec.address);
      if (parsed && typeof parsed === 'object') addr = parsed as Record<string, unknown>;
    } catch {
      addr = {};
    }
  } else if (rec.address && typeof rec.address === 'object') {
    addr = rec.address as Record<string, unknown>;
  }

  const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : code;
  const province =
    (typeof addr.province === 'string' && addr.province.trim()) ||
    (typeof rec.province === 'string' && rec.province.trim()) ||
    '';
  const district =
    (typeof rec.district === 'string' && rec.district.trim()) ||
    (typeof addr.district === 'string' && addr.district.trim()) ||
    undefined;
  const ward =
    (typeof rec.ward === 'string' && rec.ward.trim()) ||
    (typeof addr.ward === 'string' && addr.ward.trim()) ||
    undefined;
  const parentHubCode =
    (typeof rec.parentCode === 'string' && rec.parentCode.trim()) ||
    (typeof addr.parentHubCode === 'string' && addr.parentHubCode.trim()) ||
    undefined;
  const level =
    typeof rec.level === 'number'
      ? rec.level
      : /^\d{5}W\d+$/.test(code)
        ? 3
        : isProvincialHubCode(code)
          ? 2
          : isHqOrRegionalHubCode(code)
            ? 1
            : 2;

  const fallbackSpatial = SPATIAL_WARD_HUBS.find((w) => w.code === code);
  const fallbackProv = PROVINCIAL_BRANCH_CATALOG.find((p) => p.code === code);
  const latitude =
    typeof rec.latitude === 'number' && Number.isFinite(rec.latitude)
      ? rec.latitude
      : (fallbackSpatial?.latitude ?? fallbackProv?.latitude ?? 10.776889);
  const longitude =
    typeof rec.longitude === 'number' && Number.isFinite(rec.longitude)
      ? rec.longitude
      : (fallbackSpatial?.longitude ?? fallbackProv?.longitude ?? 106.700806);
  const boundaryPolygon =
    Array.isArray(rec.boundaryPolygon) && rec.boundaryPolygon.length >= 3
      ? (rec.boundaryPolygon as Array<[number, number]>)
      : fallbackSpatial?.boundaryPolygon;

  return {
    code,
    name,
    level,
    province,
    district,
    ward,
    parentHubCode,
    latitude,
    longitude,
    boundaryPolygon,
    isActive: rec.isActive !== false,
  };
}

function buildEffectiveRoutingCatalog(liveHubs?: RoutingCatalogHub[]): RoutingCatalogHub[] {
  const byCode = new Map<string, RoutingCatalogHub>();
  for (const prov of PROVINCIAL_BRANCH_CATALOG) {
    byCode.set(prov.code, prov);
  }
  for (const ward of SPATIAL_WARD_HUBS) {
    byCode.set(ward.code, inferSpatialWardMeta(ward));
  }
  if (Array.isArray(liveHubs)) {
    for (const hub of liveHubs) {
      if (!hub?.code) continue;
      if (hub.isActive === false) {
        byCode.delete(hub.code);
        continue;
      }
      const existing = byCode.get(hub.code);
      byCode.set(hub.code, {
        ...existing,
        ...hub,
        boundaryPolygon: hub.boundaryPolygon ?? existing?.boundaryPolygon,
      });
    }
  }
  return Array.from(byCode.values()).filter((h) => h.isActive !== false);
}

function parsePartyLocationFields(
  party: Record<string, JsonValue>,
  fallbackProvinceName?: string | null,
): { province: string; ward: string; districtTokens: string[] } {
  const fullAddress = [readString(party.address), readString(party.addressDetail)]
    .filter(Boolean)
    .join(', ');

  let rawProvince = readString(party.province) ?? readString(party.city) ?? readString(party.region) ?? fallbackProvinceName ?? '';
  if (!rawProvince && fullAddress) {
    const normFull = fullAddress
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase();
    for (const prov of PROVINCIAL_BRANCH_CATALOG) {
      const pNorm = normalizeRoutingLocation(prov.province);
      if (pNorm && normFull.includes(pNorm)) {
        rawProvince = prov.province;
        break;
      }
    }
    if (!rawProvince) {
      for (const alias of Object.keys(PROVINCE_63_TO_34_ALIASES)) {
        if (alias.length >= 4 && normFull.includes(alias)) {
          rawProvince = alias;
          break;
        }
      }
    }
  }

  const rawWardField = readString(party.ward) ?? '';
  const wardFromAddress =
    fullAddress.match(/(?:Phường|P\.|Xã|Thị trấn|TT\.)\s*[^,()]+/i)?.[0] ?? '';
  const rawWard = rawWardField || wardFromAddress;
  const ward = normalizeRoutingLocation(rawWard);

  const districtCandidates: string[] = [];
  const explicitDistrict = readString(party.district);
  if (explicitDistrict) districtCandidates.push(explicitDistrict);
  const parenDistrict = rawWardField.match(/\(([^)]+)\)/)?.[1];
  if (parenDistrict) districtCandidates.push(parenDistrict);
  const addressDistrictMatch = fullAddress.match(
    /(?:Quận|Q\.|Huyện|H\.|Thị xã|TX\.|Thành phố|TP\.)\s*[^,]+/gi,
  );
  if (addressDistrictMatch) {
    for (const m of addressDistrictMatch) {
      const normM = canonicalizeProvince(m);
      if (normM && normM !== canonicalizeProvince(rawProvince)) {
        districtCandidates.push(m);
      }
    }
  }

  const districtTokens = Array.from(
    new Set(districtCandidates.flatMap((d) => normalizeDistrictTokens(d))),
  );

  return {
    province: canonicalizeProvince(rawProvince),
    ward,
    districtTokens,
  };
}

function readExplicitCoords(
  partyRecord: Record<string, unknown> | null,
  explicitLat?: number | null,
  explicitLng?: number | null,
): CoordinatePoint | null {
  if (
    typeof explicitLat === 'number' &&
    typeof explicitLng === 'number' &&
    Number.isFinite(explicitLat) &&
    Number.isFinite(explicitLng) &&
    explicitLat >= -90 &&
    explicitLat <= 90 &&
    explicitLng >= -180 &&
    explicitLng <= 180
  ) {
    return { latitude: Number(explicitLat.toFixed(6)), longitude: Number(explicitLng.toFixed(6)) };
  }
  if (!partyRecord) return null;
  const rawLat =
    partyRecord.latitude ??
    partyRecord.lat ??
    (partyRecord.coordinate as Record<string, unknown> | undefined)?.latitude ??
    (partyRecord.location as Record<string, unknown> | undefined)?.latitude;
  const rawLng =
    partyRecord.longitude ??
    partyRecord.lng ??
    (partyRecord.coordinate as Record<string, unknown> | undefined)?.longitude ??
    (partyRecord.location as Record<string, unknown> | undefined)?.longitude;
  const numLat = typeof rawLat === 'number' ? rawLat : typeof rawLat === 'string' && rawLat.trim() ? Number(rawLat) : null;
  const numLng = typeof rawLng === 'number' ? rawLng : typeof rawLng === 'string' && rawLng.trim() ? Number(rawLng) : null;
  if (
    numLat !== null &&
    numLng !== null &&
    Number.isFinite(numLat) &&
    Number.isFinite(numLng) &&
    numLat >= -90 &&
    numLat <= 90 &&
    numLng >= -180 &&
    numLng <= 180
  ) {
    return { latitude: Number(numLat.toFixed(6)), longitude: Number(numLng.toFixed(6)) };
  }
  return null;
}

function resolvePartyWardHub(
  party: Record<string, JsonValue>,
  catalog?: RoutingCatalogHub[],
): SpatialWardHub | undefined {
  const hubs = (catalog ?? buildEffectiveRoutingCatalog()).filter(isWardHubEntry);
  const { province, ward, districtTokens } = parsePartyLocationFields(party);
  if (!province || !ward) return undefined;
  const candidates = hubs
    .filter(
      (hub) =>
        canonicalizeProvince(hub.province) === province &&
        normalizeRoutingLocation(hub.ward) === ward,
    )
    .sort((a, b) => a.code.localeCompare(b.code));
  const matched = candidates.find((hub) => {
    const hubDistrict = normalizeRoutingLocation(hub.district);
    return districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict);
  });
  const chosen = matched ?? (candidates.length === 1 && !/^\d+$/.test(ward) ? candidates[0] : undefined);
  if (!chosen) return undefined;
  return {
    code: chosen.code,
    name: chosen.name,
    parentHubCode: chosen.parentHubCode || '',
    latitude: chosen.latitude,
    longitude: chosen.longitude,
    boundaryPolygon: chosen.boundaryPolygon ?? [],
  };
}

function resolveResponsibleHubForParty(params: {
  party: Record<string, JsonValue>;
  explicitCoords: CoordinatePoint | null;
  explicitHubCode?: string | null;
  fallbackProvinceName?: string | null;
  isDropOff?: boolean;
  catalog: RoutingCatalogHub[];
}): { hubCode: string; hubName: string; level: number; latitude: number; longitude: number } {
  const { party, explicitCoords, explicitHubCode, fallbackProvinceName, isDropOff, catalog } = params;
  const operational = catalog.filter((h) => h.isActive !== false && !isHqOrRegionalHubCode(h.code));
  const normalizedExplicit = normalizeHubCodeAlias(explicitHubCode);

  // 0. DROP_OFF (sender drops off directly at chosen branch): respect explicit hub selection
  if (isDropOff && normalizedExplicit) {
    const explicitMatch = operational.find((h) => h.code === normalizedExplicit);
    if (explicitMatch) {
      return {
        hubCode: explicitMatch.code,
        hubName: explicitMatch.name,
        level: explicitMatch.level,
        latitude: explicitMatch.latitude,
        longitude: explicitMatch.longitude,
      };
    }
    return {
      hubCode: normalizedExplicit,
      hubName: normalizedExplicit,
      level: /^\d{5}W\d+$/.test(normalizedExplicit) ? 3 : 2,
      latitude: explicitCoords?.latitude ?? 10.776889,
      longitude: explicitCoords?.longitude ?? 106.700806,
    };
  }

  const { province, ward, districtTokens } = parsePartyLocationFields(party, fallbackProvinceName);
  const provinceHubs = province
    ? operational.filter((h) => canonicalizeProvince(h.province) === province)
    : operational;
  const provinceWardHubs = provinceHubs
    .filter(isWardHubEntry)
    .sort((a, b) => a.code.localeCompare(b.code));

  // 1. Exact Ward Hub match within the same province
  if (ward && provinceWardHubs.length > 0) {
    const exactWard = provinceWardHubs.filter(
      (h) => normalizeRoutingLocation(h.ward) === ward,
    );
    const wardWithDistrict = exactWard.find((h) => {
      const hubDistrict = normalizeRoutingLocation(h.district);
      return districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict);
    });
    const chosenWard =
      wardWithDistrict ??
      (exactWard.length === 1 && !/^\d+$/.test(ward) ? exactWard[0] : undefined);
    if (chosenWard) {
      return {
        hubCode: chosenWard.code,
        hubName: chosenWard.name,
        level: 3,
        latitude: chosenWard.latitude,
        longitude: chosenWard.longitude,
      };
    }
  }

  // 2. District Ward Hub match within the same province (exact district token, never substring)
  if (districtTokens.length > 0 && provinceWardHubs.length > 0) {
    const districtMatch = provinceWardHubs.find((h) => {
      const hubDistrict = normalizeRoutingLocation(h.district);
      return Boolean(hubDistrict) && districtTokens.includes(hubDistrict);
    });
    if (districtMatch) {
      return {
        hubCode: districtMatch.code,
        hubName: districtMatch.name,
        level: 3,
        latitude: districtMatch.latitude,
        longitude: districtMatch.longitude,
      };
    }
  }

  // 3. Real GPS spatial matching (ONLY when caller supplied real coordinates, never synthetic province fallback)
  if (explicitCoords) {
    const spatialPool = province ? provinceWardHubs : operational.filter(isWardHubEntry);
    for (const hub of spatialPool) {
      if (hub.boundaryPolygon && isPointInPolygon(explicitCoords, hub.boundaryPolygon)) {
        return {
          hubCode: hub.code,
          hubName: hub.name,
          level: 3,
          latitude: hub.latitude,
          longitude: hub.longitude,
        };
      }
    }

    let nearestWard: RoutingCatalogHub | null = null;
    let minDistance = Infinity;
    for (const hub of spatialPool) {
      const dist = calculateHaversineDistanceKm(
        explicitCoords.latitude,
        explicitCoords.longitude,
        hub.latitude,
        hub.longitude,
      );
      if (dist <= 3.5 && dist < minDistance) {
        minDistance = dist;
        nearestWard = hub;
      }
    }
    if (nearestWard) {
      return {
        hubCode: nearestWard.code,
        hubName: nearestWard.name,
        level: 3,
        latitude: nearestWard.latitude,
        longitude: nearestWard.longitude,
      };
    }
  }

  // 4. Explicit Ward Hub in the same province (only when it does not contradict the parsed district)
  if (normalizedExplicit) {
    const explicitWard = provinceWardHubs.find((h) => h.code === normalizedExplicit);
    if (explicitWard) {
      const hubDistrict = normalizeRoutingLocation(explicitWard.district);
      if (districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict)) {
        return {
          hubCode: explicitWard.code,
          hubName: explicitWard.name,
          level: 3,
          latitude: explicitWard.latitude,
          longitude: explicitWard.longitude,
        };
      }
    }
  }

  // 5. Canonical Provincial Branch Hub for the party's province (covers all 34 provinces + 63 legacy aliases)
  if (province) {
    const provincialHub = provinceHubs.find((h) => isProvincialHubCode(h.code));
    if (provincialHub) {
      return {
        hubCode: provincialHub.code,
        hubName: provincialHub.name,
        level: 2,
        latitude: provincialHub.latitude,
        longitude: provincialHub.longitude,
      };
    }
  }

  // 6. Explicit hub code fallback if no province was supplied
  if (normalizedExplicit) {
    const knownExplicit = operational.find((h) => h.code === normalizedExplicit);
    if (knownExplicit) {
      return {
        hubCode: knownExplicit.code,
        hubName: knownExplicit.name,
        level: knownExplicit.level,
        latitude: knownExplicit.latitude,
        longitude: knownExplicit.longitude,
      };
    }
    return {
      hubCode: normalizedExplicit,
      hubName: normalizedExplicit,
      level: /^\d{5}W\d+$/.test(normalizedExplicit) ? 3 : 2,
      latitude: explicitCoords?.latitude ?? 10.776889,
      longitude: explicitCoords?.longitude ?? 106.700806,
    };
  }

  return {
    hubCode: '003079B001',
    hubName: 'Bưu cục Hồ Chí Minh',
    level: 2,
    latitude: 10.776889,
    longitude: 106.700806,
  };
}

export function enrichShipmentMetadataCoordinates(
  metadata: JsonValue | null | undefined,
  input?: CreateShipmentInput,
  liveHubs?: RoutingCatalogHub[],
): Record<string, JsonValue> {
  const meta: Record<string, JsonValue> = { ...asJsonRecord(metadata) };
  const sender: Record<string, JsonValue> = { ...asJsonRecord(meta.sender) };
  const receiver: Record<string, JsonValue> = { ...asJsonRecord(meta.receiver) };
  const routing: Record<string, JsonValue> = { ...asJsonRecord(meta.routing) };

  const catalog = buildEffectiveRoutingCatalog(liveHubs);
  const explicitPickupCoords = readExplicitCoords(sender, input?.pickupLatitude, input?.pickupLongitude);
  const explicitDeliveryCoords = readExplicitCoords(receiver, input?.deliveryLatitude, input?.deliveryLongitude);

  const senderProv = readString(sender.province) ?? readString(sender.region);
  const receiverProv = readString(receiver.province) ?? readString(receiver.region);

  const pickupType = meta.pickupType || asJsonRecord(meta.service).pickupType;
  const originHub = resolveResponsibleHubForParty({
    party: sender,
    explicitCoords: explicitPickupCoords,
    explicitHubCode: readString(sender.hubCode) ?? readString(routing.originHubCode) ?? readString(meta.originHubCode),
    fallbackProvinceName: senderProv,
    isDropOff: pickupType === 'DROP_OFF',
    catalog,
  });

  const destHub = resolveResponsibleHubForParty({
    party: receiver,
    explicitCoords: explicitDeliveryCoords,
    explicitHubCode: readString(receiver.hubCode) ?? readString(routing.destinationHubCode) ?? readString(meta.destinationHubCode),
    fallbackProvinceName: receiverProv,
    isDropOff: false,
    catalog,
  });

  const pickupCoords: CoordinatePoint = explicitPickupCoords ?? {
    latitude: originHub.latitude,
    longitude: originHub.longitude,
  };
  const deliveryCoords: CoordinatePoint = explicitDeliveryCoords ?? {
    latitude: destHub.latitude,
    longitude: destHub.longitude,
  };

  sender.latitude = (sender.latitude as number | undefined) ?? pickupCoords.latitude;
  sender.longitude = (sender.longitude as number | undefined) ?? pickupCoords.longitude;
  sender.coordinate = ((sender.coordinate as unknown) ?? pickupCoords) as unknown as JsonValue;
  sender.hubCode = originHub.hubCode;
  sender.resolvedHubName = originHub.hubName;

  receiver.latitude = (receiver.latitude as number | undefined) ?? deliveryCoords.latitude;
  receiver.longitude = (receiver.longitude as number | undefined) ?? deliveryCoords.longitude;
  receiver.coordinate = ((receiver.coordinate as unknown) ?? deliveryCoords) as unknown as JsonValue;
  receiver.hubCode = destHub.hubCode;
  receiver.resolvedHubName = destHub.hubName;

  routing.originHubCode = originHub.hubCode;
  routing.destinationHubCode = destHub.hubCode;

  meta.sender = sender as unknown as JsonValue;
  meta.receiver = receiver as unknown as JsonValue;
  meta.routing = routing as unknown as JsonValue;
  meta.originHubCode = originHub.hubCode;
  meta.destinationHubCode = destHub.hubCode;
  meta.originHubName = originHub.hubName;
  meta.destinationHubName = destHub.hubName;
  meta.senderHubCode = originHub.hubCode;
  meta.receiverHubCode = destHub.hubCode;
  meta.currentHubCode = originHub.hubCode;
  meta.currentLocation = originHub.hubCode;

  meta.pickupLatitude = pickupCoords.latitude;
  meta.pickupLongitude = pickupCoords.longitude;
  meta.pickupCoordinate = pickupCoords as unknown as JsonValue;
  meta.deliveryLatitude = deliveryCoords.latitude;
  meta.deliveryLongitude = deliveryCoords.longitude;
  meta.deliveryCoordinate = deliveryCoords as unknown as JsonValue;

  return meta;
}

function validatePhysicalOperationalCeilings(meta: Record<string, unknown> | null): void {
  if (!meta) return;
  const pkg = asJsonRecord(meta.package);
  if (!pkg) return;

  const actualWeightKg = typeof pkg.weightKg === 'number' ? pkg.weightKg : 0;
  const dims = asJsonRecord(pkg.dimensionsCm);
  const length = typeof dims?.length === 'number' ? dims.length : 0;
  const width = typeof dims?.width === 'number' ? dims.width : 0;
  const height = typeof dims?.height === 'number' ? dims.height : 0;

  if (actualWeightKg > 70) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Khối lượng thực tế không được vượt quá 70 kg/kiện. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }
  const maxSide = Math.max(length, width, height);
  if (maxSide > 150) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Chiều dài một cạnh lớn nhất không được vượt quá 150 cm. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }
  if (length > 0 && width > 0 && height > 0 && (length + width + height) > 300) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Tổng 3 chiều (Dài + Rộng + Cao) không được vượt quá 300 cm. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }
}

/**
 * ===================================================================================
 * QUY CHUẨN CARRIER: PHÂN LOẠI 5 NHÓM HÀNG VÀ 3 TẦNG TRẦN VẬT LÝ BƯU CỤC
 * ===================================================================================
 * 1. KIỂM THỬ GIÁ TRỊ BIÊN (BVA) - 3 TẦNG TRẦN VẬT LÝ MẠNG LƯỚI:
 *   - Khối lượng tối đa: <= 70 kg / kiện.
 *   - Chiều dài 1 cạnh lớn nhất: <= 150 cm.
 *   - Tổng kích thước 3 chiều: D + R + C <= 300 cm.
 *   -> Vượt bất kỳ chỉ số nào: Chặn cứng Validation (HTTP 400), bảo vệ an toàn Hub.
 *
 * 2. PHÂN LOẠI 5 NHÓM MẶT HÀNG CHUẨN CARRIER:
 *   - GENERAL: Hàng thông thường, tính cước theo cân nặng thực tế.
 *   - FRAGILE: Hàng dễ vỡ, tự động gắn nhãn "XIN NHẸ TAY", kích hoạt SOP bọc Bubble wrap >= 3 lớp.
 *   - HIGH_VALUE: Giá trị cao, bắt buộc khai giá, tự động kích hoạt bảo hiểm 100% (cước 0.5%) + tem seal niêm phong.
 *   - BULKY: Hàng cồng kềnh, tính cước IATA max(W, D*R*C/6000), tự động gán nhãn [CẦN XE TẢI].
 *   - DOCUMENT: Hồ sơ thư từ, miễn trừ cước thể tích, khóa đồng kiểm nội dung theo Luật Bưu chính.
 * ===================================================================================
 */
function enrichCommodityAndValidateCeilings(meta: Record<string, JsonValue>): void {
  const pkg = asJsonRecord(meta.package);
  if (!pkg) return;

  const actualWeightKg = typeof pkg.weightKg === 'number' ? pkg.weightKg : 0;
  const dims = asJsonRecord(pkg.dimensionsCm);
  const length = typeof dims?.length === 'number' ? dims.length : 0;
  const width = typeof dims?.width === 'number' ? dims.width : 0;
  const height = typeof dims?.height === 'number' ? dims.height : 0;

  // 1. Kiểm tra 3 Tầng trần vật lý tối đa của mạng lưới bưu cục (Ceiling Boundaries)
  if (actualWeightKg > 70) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Khối lượng thực tế không được vượt quá 70 kg/kiện. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }
  const maxSide = Math.max(length, width, height);
  if (maxSide > 150) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Chiều dài một cạnh lớn nhất không được vượt quá 150 cm. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }
  if (length > 0 && width > 0 && height > 0 && (length + width + height) > 300) {
    throw new BadRequestException(
      'Vượt trần mạng lưới bưu cục: Tổng 3 chiều (Dài + Rộng + Cao) không được vượt quá 300 cm. Vui lòng tách kiện hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (Truckload/FTL).',
    );
  }

  // 2. Phân loại 5 nhóm mặt hàng chuẩn Carrier (Commodity Classification)
  const itemType = (readString(pkg.itemType) || readString(pkg.category) || '').toUpperCase();
  const isFragile = Boolean(pkg.isFragile || itemType.includes('FRAGILE') || itemType.includes('DỄ VỠ'));
  const isDoc = itemType.includes('DOCUMENT') || itemType.includes('TÀI LIỆU') || itemType.includes('THƯ');
  const isHighValue = Boolean(
    itemType.includes('HIGH_VALUE') ||
    itemType.includes('ELECTRONICS') ||
    itemType.includes('ĐIỆN TỬ') ||
    (typeof pkg.declaredValue === 'number' && pkg.declaredValue >= 5000000)
  );

  if (isDoc) {
    meta.commodityGroup = 'DOCUMENT';
    meta.inspectionPolicy = 'KHONG_DONG_KIEM_CHI_XEM_NGOAI_QUAN';
  } else if (isHighValue) {
    meta.commodityGroup = 'HIGH_VALUE';
    meta.insuranceTier = 'COMPREHENSIVE_100';
    meta.securitySealRequired = true;
  } else if (isFragile) {
    meta.commodityGroup = 'FRAGILE';
    meta.warningLabel = 'HÀNG DỄ VỠ - XIN NHẸ TAY';
    meta.packagingSop = 'Bubble wrap ≥ 3 lớp';
  } else if (actualWeightKg > 20 || maxSide > 60) {
    meta.commodityGroup = 'BULKY';
    meta.dispatchTier = 'BULKY_TRUCK';
    meta.handlingTag = 'CẦN XE TẢI / HÀNG CỒNG KỀNH';
  } else {
    meta.commodityGroup = 'GENERAL';
    meta.dispatchTier = 'STANDARD_COURIER';
  }
}

function requiresPrepaidVietQrPayment(
  meta: Record<string, unknown>,
  isCounterOrder: boolean,
): boolean {
  if (isCounterOrder) {
    return false;
  }

  const payment = asJsonRecord(meta.payment);
  const service = asJsonRecord(meta.service);
  const pricing = asJsonRecord(meta.pricing);

  const rawPayer = String(
    meta.payerType ?? meta.payer ?? payment.payer ?? '',
  ).trim().toUpperCase();
  if (rawPayer !== 'SENDER') {
    return false;
  }

  const rawMethod = String(
    meta.shippingPaymentMethod ??
      payment.shippingPaymentMethod ??
      meta.paymentMethod ??
      '',
  ).trim().toUpperCase();
  if (rawMethod !== 'VIETQR') {
    return false;
  }

  const rawStatus = String(
    meta.shippingPaymentStatus ?? payment.shippingPaymentStatus ?? '',
  ).trim().toUpperCase();
  if (rawStatus === 'PAID' || Boolean(meta.shippingPaidAt ?? payment.shippingPaidAt)) {
    return false;
  }

  const shippingFee =
    toFiniteNumber(meta.shippingFee) ??
    toFiniteNumber(meta.estimatedFee) ??
    toFiniteNumber(payment.shippingFee) ??
    toFiniteNumber(service.fee) ??
    toFiniteNumber(pricing.totalFee) ??
    0;

  return shippingFee > 0;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function readFirstNonEmptyString(values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function extractParcelItemsSummary(parcel: Record<string, unknown>): string | null {
  const items = parcel.items;
  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }
  const names = items
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const name = readFirstNonEmptyString([rec.name, rec.title, rec.productName, rec.sku]);
      if (!name) return null;
      const qty = toFiniteNumber(rec.quantity);
      return qty && qty > 1 ? `${qty}x ${name}` : name;
    })
    .filter((v): v is string => Boolean(v));
  return names.length > 0 ? names.join(', ') : null;
}

function composeNormalizedPartyAddress(
  primaryAddress: string | null,
  party: Record<string, unknown>,
): string | null {
  const parts: string[] = [];
  let normAcc = '';

  const normText = (v: string) =>
    v
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const appendPart = (val: unknown) => {
    if (typeof val !== 'string' || !val.trim()) return;
    const clean = val.trim();
    const norm = normText(clean);
    if (!norm) return;
    const stripped = norm.replace(/^(phuong|xa|thi tran|quan|huyen|thi xa|thanh pho|tp|tinh)\s+/, '');
    if (normAcc && (normAcc.includes(norm) || (stripped.length >= 3 && normAcc.includes(stripped)))) {
      return;
    }
    parts.push(clean);
    normAcc = `${normAcc} ${norm}`.trim();
  };

  appendPart(primaryAddress ?? party.addressDetail ?? party.rawAddress);
  appendPart(party.ward);
  appendPart(party.district);
  appendPart(party.province ?? party.city ?? party.region);

  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Chuẩn hóa non-destructive các alias trường metadata giữa mọi kênh tạo đơn
 * (Chatbot AI, Customer Mobile, Merchant Web, Marketplace DT_COMMERCE, OPS Counter, Bulk Seed)
 * giúp Courier Mobile / Ops Web luôn hiển thị đầy đủ thông tin, không bị N/A.
 */
function normalizeShipmentForRead(shipment: Shipment): Shipment {
  const rawMeta = asJsonRecord(shipment.metadata);
  if (Object.keys(rawMeta).length === 0) {
    return shipment;
  }

  const sender = asJsonRecord(rawMeta.sender);
  const receiver = asJsonRecord(rawMeta.receiver);
  const recipient = asJsonRecord(rawMeta.recipient);
  const pickup = asJsonRecord(rawMeta.pickup);
  const pkg = asJsonRecord(rawMeta.package);
  const parcel = asJsonRecord(rawMeta.parcel);
  const pkgDims = asJsonRecord(pkg.dimensionsCm);
  const payment = asJsonRecord(rawMeta.payment);
  const pricing = asJsonRecord(rawMeta.pricing);
  const financials = asJsonRecord(rawMeta.financials);
  const codObj = asJsonRecord(rawMeta.cod);
  const service = asJsonRecord(rawMeta.service);

  const normalizedItemType =
    readFirstNonEmptyString([
      rawMeta.itemType,
      pkg.itemType,
      pkg.itemName,
      rawMeta.itemName,
      rawMeta.goodsName,
      rawMeta.productName,
      extractParcelItemsSummary(parcel),
    ]) ?? 'Hàng tiêu chuẩn';

  const parcelWeightGram = toFiniteNumber(parcel.weightGram);
  const pricingWeightKg = toFiniteNumber(pricing.actualWeightKg);
  const normalizedWeightKg =
    toFiniteNumber(rawMeta.weightKg) ??
    toFiniteNumber(pkg.weightKg) ??
    (parcelWeightGram !== null && parcelWeightGram > 0
      ? Number((parcelWeightGram / 1000).toFixed(2))
      : null) ??
    (pricingWeightKg !== null && pricingWeightKg > 0 ? pricingWeightKg : null);

  const normalizedLengthCm =
    toFiniteNumber(rawMeta.lengthCm) ??
    toFiniteNumber(pkgDims.length) ??
    toFiniteNumber(parcel.lengthCm);
  const normalizedWidthCm =
    toFiniteNumber(rawMeta.widthCm) ??
    toFiniteNumber(pkgDims.width) ??
    toFiniteNumber(parcel.widthCm);
  const normalizedHeightCm =
    toFiniteNumber(rawMeta.heightCm) ??
    toFiniteNumber(pkgDims.height) ??
    toFiniteNumber(parcel.heightCm);

  const normalizedDeclaredValue =
    toFiniteNumber(rawMeta.declaredValue) ??
    toFiniteNumber(pkg.declaredValue) ??
    toFiniteNumber(parcel.declaredValue) ??
    0;

  const normalizedCodAmount =
    toFiniteNumber(rawMeta.codAmount) ??
    toFiniteNumber(payment.codAmount) ??
    toFiniteNumber(pkg.codAmount) ??
    toFiniteNumber(codObj.amount) ??
    toFiniteNumber(financials.codAmount) ??
    0;

  const normalizedShippingFee =
    toFiniteNumber(payment.shippingFee) ??
    toFiniteNumber(rawMeta.shippingFee) ??
    toFiniteNumber(pricing.totalFee) ??
    toFiniteNumber(rawMeta.estimatedFee) ??
    toFiniteNumber(service.fee) ??
    toFiniteNumber(financials.totalFee);

  const normalizedSenderName = readFirstNonEmptyString([
    rawMeta.senderName,
    sender.name,
  ]);
  const normalizedSenderPhone = readFirstNonEmptyString([
    rawMeta.senderPhone,
    sender.phone,
    rawMeta.shipperPhone,
  ]);
  const normalizedPickupAddress = composeNormalizedPartyAddress(
    readFirstNonEmptyString([
      rawMeta.pickupAddress,
      pickup.address,
      rawMeta.senderAddress,
      sender.address,
    ]),
    sender,
  );

  const normalizedReceiverName = readFirstNonEmptyString([
    rawMeta.receiverName,
    receiver.name,
    rawMeta.recipientName,
    recipient.name,
  ]);
  const normalizedReceiverPhone = readFirstNonEmptyString([
    rawMeta.receiverPhone,
    receiver.phone,
    rawMeta.recipientPhone,
    recipient.phone,
    shipment.receiverPhone,
  ]);
  const normalizedDeliveryAddress = composeNormalizedPartyAddress(
    readFirstNonEmptyString([
      rawMeta.deliveryAddress,
      rawMeta.receiverAddress,
      rawMeta.recipientAddress,
      receiver.address,
      recipient.address,
      rawMeta.address,
    ]),
    receiver,
  );

  const normalizedNote =
    readFirstNonEmptyString([
      rawMeta.note,
      rawMeta.shipmentNote,
      rawMeta.deliveryNote,
      rawMeta.notes,
      pkg.note,
      parcel.note,
    ]) ?? 'Không có ghi chú';

  const enrichedMeta: Record<string, unknown> = {
    ...rawMeta,
    itemType: normalizedItemType,
    declaredValue: normalizedDeclaredValue,
    codAmount: normalizedCodAmount,
    note: normalizedNote,
    ...(normalizedWeightKg !== null ? { weightKg: normalizedWeightKg } : {}),
    ...(normalizedLengthCm !== null ? { lengthCm: normalizedLengthCm } : {}),
    ...(normalizedWidthCm !== null ? { widthCm: normalizedWidthCm } : {}),
    ...(normalizedHeightCm !== null ? { heightCm: normalizedHeightCm } : {}),
    ...(normalizedShippingFee !== null ? { shippingFee: normalizedShippingFee } : {}),
    ...(normalizedSenderName ? { senderName: normalizedSenderName } : {}),
    ...(normalizedSenderPhone ? { senderPhone: normalizedSenderPhone } : {}),
    ...(normalizedPickupAddress ? { pickupAddress: normalizedPickupAddress } : {}),
    ...(normalizedReceiverName ? { receiverName: normalizedReceiverName } : {}),
    ...(normalizedReceiverPhone ? { receiverPhone: normalizedReceiverPhone } : {}),
    ...(normalizedDeliveryAddress ? { deliveryAddress: normalizedDeliveryAddress } : {}),
  };

  return {
    ...shipment,
    metadata: enrichedMeta as JsonValue,
  };
}
