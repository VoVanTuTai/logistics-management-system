import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import {
  type OpsShipmentScopeContext,
  ShipmentsService,
} from '../../application/services/shipments.service';
import type {
  CancelShipmentInput,
  ConfirmLabelReprintInput,
  ConfirmShippingPaymentInput,
  CreateShipmentInput,
  Shipment,
  ShipmentListFilters,
  ShipmentListPage,
  UpdateShipmentInput,
} from '../../domain/entities/shipment.entity';

interface ScopedRequest {
  headers: Record<string, string | string[] | undefined>;
}

@Controller('shipments')
export class ShipmentController {
  constructor(private readonly shipmentsService: ShipmentsService) {}

  @Get()
  list(
    @Query() filters: ShipmentListFilters,
    @Req() request: ScopedRequest,
  ): Promise<Shipment[] | ShipmentListPage> {
    const opsScope = getOpsShipmentScopeContext(request);
    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const effectiveFilters = { ...filters };

    // Only auto-scope createdByUserId for Merchant web calls (not OPS portal calls)
    if (!opsScope && ownerContext.createdByUserId && ownerContext.createdByType === 'MERCHANT') {
      effectiveFilters.createdByUserId = ownerContext.createdByUserId;
    }

    // Operational OPS lists should not surface unpaid draft shipments awaiting VietQR payment
    if (opsScope && (!effectiveFilters.status || effectiveFilters.status.toUpperCase() !== 'AWAITING_PAYMENT')) {
      effectiveFilters.excludeAwaitingPayment = true;
    }

    return this.shipmentsService.list(
      effectiveFilters,
      opsScope,
    );
  }

  @Get('sent')
  listSent(
    @Query() filters: ShipmentListFilters & { userId?: string; phone?: string; senderPhone?: string },
    @Req() request: ScopedRequest,
  ): Promise<Shipment[] | ShipmentListPage> {
    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const userPhone = getSingleHeader(request, 'x-user-phone') || filters.senderPhone || filters.phone;
    const { createdByUserId: _ignored1, userId: queryUserId, ...cleanFilters } = filters;

    const targetUserId = ownerContext.createdByUserId || queryUserId;

    if (!targetUserId && !userPhone) {
      return Promise.resolve([]);
    }

    const effectiveFilters: ShipmentListFilters = {
      ...cleanFilters,
      createdByUserId: targetUserId || undefined,
      senderPhone: userPhone || undefined,
    };

    return this.shipmentsService.list(effectiveFilters);
  }

  @Get('received')
  listReceived(
    @Query() filters: ShipmentListFilters & { phone?: string },
    @Req() request: ScopedRequest,
  ): Promise<Shipment[] | ShipmentListPage> {
    const userPhone = getSingleHeader(request, 'x-user-phone') || filters.phone;
    const { receiverPhone: _ignored1, phone: _ignored2, ...cleanFilters } = filters;

    if (!userPhone) {
      return Promise.resolve([]);
    }

    const effectiveFilters: ShipmentListFilters = {
      ...cleanFilters,
      receiverPhone: userPhone,
      excludeAwaitingPayment: true,
    };

    return this.shipmentsService.list(effectiveFilters);
  }

  @Get(':code')
  async getByCode(
    @Param('code') code: string,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    const opsScope = getOpsShipmentScopeContext(request);
    const shipment = await this.shipmentsService.getByCode(code, opsScope);

    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const userRoles = getHeaderList(request, 'x-user-roles');
    const userPhone = getSingleHeader(request, 'x-user-phone');

    if (userRoles.includes('CUSTOMER')) {
      const isSender =
        ownerContext.createdByUserId &&
        shipment.createdByUserId === ownerContext.createdByUserId;
      const isReceiver =
        userPhone && shipment.receiverPhone === userPhone;

      if (!isSender && !isReceiver) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    }

    return shipment;
  }

  @Post()
  create(
    @Body() body: CreateShipmentInput,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    const ownerContext = getAuthenticatedOwnerContext(request, body);

    const {
      createdByUserId: bodyCreatedByUserId,
      createdByType: bodyCreatedByType,
      receiverPhone: _ignored3,
      ...cleanBody
    } = body;

    const metadata = asRecord(body.metadata);
    const sender = asRecord(metadata?.sender);
    const resolvedUserId =
      ownerContext.createdByUserId ||
      (typeof metadata?.createdByUserId === 'string' ? metadata.createdByUserId.trim() : null) ||
      (typeof (metadata as any)?.senderPhone === 'string' ? (metadata as any).senderPhone.trim() : null) ||
      (typeof sender?.phone === 'string' ? sender.phone.trim() : null) ||
      (typeof bodyCreatedByUserId === 'string' && bodyCreatedByUserId.trim().length > 0 ? bodyCreatedByUserId.trim() : null) ||
      null;

    return this.shipmentsService.create({
      ...cleanBody,
      createdByUserId: resolvedUserId,
      createdByType: ownerContext.createdByType || bodyCreatedByType || 'CUSTOMER',
    });
  }

  @Patch(':code')
  async update(
    @Param('code') code: string,
    @Body() body: UpdateShipmentInput,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    const opsScope = getOpsShipmentScopeContext(request);
    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const userRoles = getHeaderList(request, 'x-user-roles');

    // Chặn lỗ hổng BOLA (Broken Object Level Authorization):
    // Chỉ người tạo đơn hoặc Ops được phân quyền mới có thể cập nhật thông tin vận đơn.
    if (userRoles.includes('CUSTOMER') || (userRoles.includes('MERCHANT') && !opsScope)) {
      const shipment = await this.shipmentsService.getByCode(code, opsScope);
      const isOwner =
        ownerContext.createdByUserId &&
        shipment.createdByUserId === ownerContext.createdByUserId;

      if (!isOwner) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    }

    return this.shipmentsService.update(
      code,
      body,
      opsScope,
    );
  }

  @Post(':code/label-reprint/confirm')
  confirmLabelReprint(
    @Param('code') code: string,
    @Body() body: ConfirmLabelReprintInput,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    return this.shipmentsService.confirmLabelReprint(
      code,
      body,
      getOpsShipmentScopeContext(request),
    );
  }

  @Post(':code/shipping-payment/confirm')
  async confirmShippingPayment(
    @Param('code') code: string,
    @Body() body: ConfirmShippingPaymentInput,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    const opsScope = getOpsShipmentScopeContext(request);
    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const userRoles = getHeaderList(request, 'x-user-roles');
    const userPhone = getSingleHeader(request, 'x-user-phone');

    if (userRoles.includes('CUSTOMER')) {
      const shipment = await this.shipmentsService.getByCode(code, opsScope);
      const metadata = asRecord(shipment.metadata);
      const sender = asRecord(metadata?.sender);
      const senderPhone =
        typeof sender?.phone === 'string' ? sender.phone.trim() : null;

      const isSender =
        (ownerContext.createdByUserId &&
          shipment.createdByUserId === ownerContext.createdByUserId) ||
        (userPhone && senderPhone && senderPhone === userPhone);

      if (!isSender) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    } else if (userRoles.includes('MERCHANT') && !opsScope) {
      const shipment = await this.shipmentsService.getByCode(code, opsScope);
      const isOwner =
        ownerContext.createdByUserId &&
        shipment.createdByUserId === ownerContext.createdByUserId;

      if (!isOwner) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    }

    return this.shipmentsService.confirmShippingPayment(
      code,
      {
        ...body,
        paidBy:
          body?.paidBy ??
          ownerContext.createdByUserId ??
          userPhone ??
          null,
      },
      opsScope,
    );
  }

  @Post(':code/cancel')
  async cancel(
    @Param('code') code: string,
    @Body() body: CancelShipmentInput,
    @Req() request: ScopedRequest,
  ): Promise<Shipment> {
    const opsScope = getOpsShipmentScopeContext(request);
    const ownerContext = getAuthenticatedOwnerContext(request, {});
    const userRoles = getHeaderList(request, 'x-user-roles');
    const userPhone = getSingleHeader(request, 'x-user-phone');

    // Chặn lỗ hổng BOLA / IDOR (OWASP API1:2023):
    // Chỉ người tạo đơn (Sender / Creator) hoặc Merchant chủ shop mới có quyền hủy vận đơn.
    if (userRoles.includes('CUSTOMER')) {
      const shipment = await this.shipmentsService.getByCode(code, opsScope);
      const metadata = asRecord(shipment.metadata);
      const sender = asRecord(metadata?.sender);
      const senderPhone =
        typeof sender?.phone === 'string' ? sender.phone.trim() : null;

      const isSender =
        (ownerContext.createdByUserId &&
          shipment.createdByUserId === ownerContext.createdByUserId) ||
        (userPhone && senderPhone && senderPhone === userPhone);

      if (!isSender) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    } else if (userRoles.includes('MERCHANT') && !opsScope) {
      const shipment = await this.shipmentsService.getByCode(code, opsScope);
      const isOwner =
        ownerContext.createdByUserId &&
        shipment.createdByUserId === ownerContext.createdByUserId;

      if (!isOwner) {
        throw new NotFoundException(`Shipment "${code}" was not found.`);
      }
    }

    return this.shipmentsService.cancel(
      code,
      body,
      opsScope,
    );
  }
}

function getOpsShipmentScopeContext(
  request: ScopedRequest,
): OpsShipmentScopeContext | undefined {
  const roles = getHeaderList(request, 'x-ops-roles');
  const hubCodes = getHeaderList(request, 'x-ops-hub-codes');
  const userId = (request.headers['x-ops-user-id'] || request.headers['x-user-id'] || '') as string;
  const username = (request.headers['x-ops-username'] || request.headers['x-username'] || '') as string;
  const isGlobalCourier = userId === '30000000' || username === '30000000';

  if (roles.length === 0 && hubCodes.length === 0 && !isGlobalCourier) {
    return undefined;
  }

  return {
    hubCodes,
    canAccessAllHubs: roles.includes('SYSTEM_ADMIN') || isGlobalCourier,
  };
}

function getHeaderList(request: ScopedRequest, name: string): string[] {
  const value = request.headers[name];
  const rawValues = Array.isArray(value) ? value : [value];

  return Array.from(
    new Set(
      rawValues
        .filter((item): item is string => typeof item === 'string')
        .flatMap((item) => item.split(','))
        .map((item) => item.trim().toUpperCase())
        .filter((item) => item.length > 0),
    ),
  );
}

function getAuthenticatedOwnerContext(
  request: ScopedRequest,
  body: CreateShipmentInput,
): { createdByUserId: string | null; createdByType: 'MERCHANT' | 'CUSTOMER' | 'OPS' | null } {
  const opsUserId = getSingleHeader(request, 'x-ops-user-id');
  const userId =
    opsUserId ||
    getSingleHeader(request, 'x-user-id') ||
    getSingleHeader(request, 'x-merchant-id');
  const roles = getHeaderList(request, 'x-user-roles');
  const opsRoles = getHeaderList(request, 'x-ops-roles');
  const allRoles = [...roles, ...opsRoles];

  const metadata = asRecord(body.metadata);
  const createdBy = asRecord(metadata?.createdBy);
  const explicitOperatorCode =
    typeof metadata?.operatorCode === 'string' && metadata.operatorCode.trim().length > 0
      ? metadata.operatorCode.trim()
      : null;

  const isOps =
    Boolean(opsUserId) ||
    allRoles.includes('OPS') ||
    allRoles.includes('STAFF') ||
    allRoles.includes('BRANCH_MANAGER') ||
    allRoles.includes('ADMIN') ||
    allRoles.includes('SYSTEM_ADMIN') ||
    metadata?.intakeType === 'COUNTER_WALK_IN' ||
    metadata?.pickupClassification === 'COUNTER_DROP_OFF' ||
    String(metadata?.source || '').startsWith('ops-web') ||
    String(metadata?.platform || '').startsWith('OPS_') ||
    Boolean(explicitOperatorCode);

  if (isOps) {
    return {
      createdByUserId: userId || explicitOperatorCode || (typeof createdBy?.username === 'string' ? createdBy.username.trim() : 'OPS'),
      createdByType: 'OPS',
    };
  }

  const createdByType = allRoles.includes('CUSTOMER') ? 'CUSTOMER' : 'MERCHANT';

  if (userId) {
    return {
      createdByUserId: userId,
      createdByType,
    };
  }

  const merchant = asRecord(metadata?.merchant);
  const sender = asRecord(metadata?.sender);

  const fallbackUserId =
    typeof metadata?.createdByUserId === 'string'
      ? metadata.createdByUserId.trim()
      : typeof createdBy?.userId === 'string'
        ? createdBy.userId.trim()
        : typeof (metadata as any)?.senderPhone === 'string'
          ? (metadata as any).senderPhone.trim()
          : typeof sender?.phone === 'string'
            ? sender.phone.trim()
            : typeof (body as any)?.createdByUserId === 'string'
              ? (body as any).createdByUserId.trim()
              : typeof merchant?.username === 'string'
                ? merchant.username.trim()
                : null;

  const isCustomer =
    allRoles.includes('CUSTOMER') ||
    metadata?.source === 'customer-mobile' ||
    metadata?.source === 'chatbot-service' ||
    typeof metadata?.createdByUserId === 'string' ||
    typeof (metadata as any)?.senderPhone === 'string' ||
    typeof createdBy?.userId === 'string';

  return {
    createdByUserId: fallbackUserId,
    createdByType: isCustomer ? 'CUSTOMER' : fallbackUserId ? 'MERCHANT' : null,
  };
}

function getSingleHeader(request: ScopedRequest, name: string): string | null {
  const value = request.headers[name];
  const rawValue = Array.isArray(value) ? value[0] : value;
  return typeof rawValue === 'string' && rawValue.trim().length > 0 ? rawValue.trim() : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
