import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma as PrismaNamespace } from '@prisma/client';
import type {
  Prisma,
  Shipment as PrismaShipmentRecord,
  ShipmentCurrentStatus as PrismaShipmentCurrentStatus,
} from '@prisma/client';

import type {
  CreateShipmentInput,
  JsonValue,
  Shipment,
  ShipmentListFilters,
  ShipmentListPage,
  UpdateShipmentInput,
} from '../../domain/entities/shipment.entity';
import {
  SHIPMENT_CURRENT_STATUSES,
  type ShipmentCurrentStatus,
} from '../../domain/entities/shipment-status.entity';
import { ShipmentRepository } from '../../domain/repositories/shipment.repository';
import { PrismaService } from './prisma.service';

const VALID_PRISMA_STATUS_SET = new Set<string>(SHIPMENT_CURRENT_STATUSES);

const PRISMA_STATUS_ALIASES: Record<string, PrismaShipmentCurrentStatus> = {
  PICKED_UP: 'PICKUP_COMPLETED',
  INBOUND_AT_HUB: 'SCAN_INBOUND',
  OUTBOUND_FROM_HUB: 'SCAN_OUTBOUND',
  OUT_FOR_DELIVERY: 'SEND_GOODS',
  DELIVERING: 'SEND_GOODS',
  BAGGED: 'IN_TRANSIT',
  PENDING: 'CREATED',
};

function resolvePrismaShipmentStatus(
  raw?: string | null,
): PrismaShipmentCurrentStatus | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === 'ALL' || upper === 'TAT_CA') {
    return undefined;
  }
  if (VALID_PRISMA_STATUS_SET.has(upper)) {
    return upper as PrismaShipmentCurrentStatus;
  }
  if (PRISMA_STATUS_ALIASES[upper]) {
    return PRISMA_STATUS_ALIASES[upper];
  }
  return undefined;
}

const ARRIVED_UNSIGNED_STATUSES: PrismaShipmentCurrentStatus[] = [
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'INVENTORY_CHECK',
  'TASK_ASSIGNED',
  'SCAN_OUTBOUND',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'EXCEPTION',
  'RETURN_STARTED',
];

const DESTINATION_ARRIVED_UNSIGNED_STATUSES: PrismaShipmentCurrentStatus[] = [
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'INVENTORY_CHECK',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'EXCEPTION',
  'RETURN_STARTED',
];

const CURRENT_HUB_JSON_PATHS = [
  ['currentHubCode'],
  ['currentLocation'],
  ['location', 'hubCode'],
  ['location', 'current'],
  ['hub', 'code'],
  ['hub', 'currentCode'],
];

const DESTINATION_HUB_JSON_PATHS = [
  ['receiver', 'hubCode'],
  ['routing', 'destinationHubCode'],
  ['receiverHubCode'],
  ['destinationHubCode'],
];

@Injectable()
export class ShipmentPrismaRepository extends ShipmentRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async list(filters: ShipmentListFilters): Promise<Shipment[]> {
    const where = this.buildWhere(filters);

    const records = await this.prisma.shipment.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
    });

    return records.map((record) => this.toEntity(record));
  }

  async listPage(filters: ShipmentListFilters): Promise<ShipmentListPage> {
    const where = this.buildWhere(filters);
    const limit = normalizePaginationNumber(filters.limit, 20, 1, 100);
    const offset = normalizePaginationNumber(filters.offset, 0, 0, 1_000_000);
    const [records, total] = await this.prisma.$transaction([
      this.prisma.shipment.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        skip: offset,
        take: limit,
      }),
      this.prisma.shipment.count({ where }),
    ]);

    return {
      items: records.map((record) => this.toEntity(record)),
      pageInfo: {
        hasNextPage: offset + records.length < total,
        total,
      },
    };
  }

  async findByCode(code: string): Promise<Shipment | null> {
    const record = await this.prisma.shipment.findUnique({
      where: { code },
    });

    return record ? this.toEntity(record) : null;
  }

  async create(input: CreateShipmentInput): Promise<Shipment> {
    if (!input.code) {
      throw new Error(
        'Shipment code must be generated or provided before persistence.',
      );
    }

    const data: Prisma.ShipmentCreateInput = {
      code: input.code,
      createdByUserId: input.createdByUserId ?? null,
      createdByType: input.createdByType ?? null,
      receiverPhone: input.receiverPhone ?? null,
      pickupLatitude: input.pickupLatitude ?? null,
      pickupLongitude: input.pickupLongitude ?? null,
      deliveryLatitude: input.deliveryLatitude ?? null,
      deliveryLongitude: input.deliveryLongitude ?? null,
      metadata: (input.metadata ?? null) as unknown as Prisma.InputJsonValue,
      currentStatus: input.currentStatus ?? 'CREATED',
    };

    try {
      const record = await this.prisma.shipment.create({ data });

      return this.toEntity(record);
    } catch (error) {
      if (
        error instanceof PrismaNamespace.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `Shipment code "${input.code}" already exists.`,
        );
      }

      throw error;
    }
  }

  async update(code: string, input: UpdateShipmentInput): Promise<Shipment> {
    const data: Prisma.ShipmentUpdateInput = {
      currentStatus: 'UPDATED',
    };

    if (input.metadata !== undefined) {
      data.metadata = input.metadata as unknown as Prisma.InputJsonValue;
    }

    const record = await this.prisma.shipment.update({
      where: { code },
      data,
    });

    return this.toEntity(record);
  }

  async updateMetadataAndLock(
    code: string,
    metadata: JsonValue | null,
    isLocked: boolean,
  ): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: {
        metadata: (metadata ?? null) as unknown as Prisma.InputJsonValue,
        isLocked,
      },
    });

    return this.toEntity(record);
  }

  async updateCurrentStatus(
    code: string,
    currentStatus: ShipmentCurrentStatus,
  ): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: {
        currentStatus: currentStatus as PrismaShipmentCurrentStatus,
      },
    });

    return this.toEntity(record);
  }

  async updateCurrentStatusAndLock(
    code: string,
    currentStatus: ShipmentCurrentStatus,
    isLocked: boolean,
  ): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: {
        currentStatus: currentStatus as PrismaShipmentCurrentStatus,
        isLocked,
      },
    });

    return this.toEntity(record);
  }

  async updateCurrentStatusMetadataAndLock(
    code: string,
    currentStatus: ShipmentCurrentStatus,
    metadata: JsonValue | null | undefined,
    isLocked: boolean,
  ): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: {
        currentStatus: currentStatus as PrismaShipmentCurrentStatus,
        metadata: (metadata ?? null) as unknown as Prisma.InputJsonValue,
        isLocked,
      },
    });

    return this.toEntity(record);
  }

  async lock(code: string): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: { isLocked: true },
    });

    return this.toEntity(record);
  }

  async unlock(code: string): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: { isLocked: false },
    });

    return this.toEntity(record);
  }

  async cancel(code: string, reason?: string | null): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code },
      data: {
        currentStatus: 'CANCELLED',
        isLocked: true,
        cancellationReason: reason?.trim() || null,
      },
    });

    return this.toEntity(record);
  }

  async save(shipment: Shipment): Promise<Shipment> {
    const record = await this.prisma.shipment.update({
      where: { code: shipment.code },
      data: {
        currentStatus: shipment.currentStatus,
        isLocked: shipment.isLocked,
        createdByUserId: shipment.createdByUserId ?? null,
        createdByType: shipment.createdByType ?? null,
        receiverPhone: shipment.receiverPhone ?? null,
        pickupLatitude: shipment.pickupLatitude ?? null,
        pickupLongitude: shipment.pickupLongitude ?? null,
        deliveryLatitude: shipment.deliveryLatitude ?? null,
        deliveryLongitude: shipment.deliveryLongitude ?? null,
        metadata: (shipment.metadata ?? null) as unknown as Prisma.InputJsonValue,
        cancellationReason: shipment.cancellationReason ?? null,
      },
    });

    return this.toEntity(record);
  }

  private toEntity(record: PrismaShipmentRecord): Shipment {
    return {
      id: record.id,
      code: record.code,
      currentStatus: record.currentStatus as ShipmentCurrentStatus,
      isLocked: record.isLocked,
      createdByUserId: record.createdByUserId,
      createdByType: record.createdByType,
      receiverPhone: record.receiverPhone,
      pickupLatitude: record.pickupLatitude,
      pickupLongitude: record.pickupLongitude,
      deliveryLatitude: record.deliveryLatitude,
      deliveryLongitude: record.deliveryLongitude,
      metadata: record.metadata as JsonValue | null,
      cancellationReason: record.cancellationReason,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  private buildWhere(filters: ShipmentListFilters): Prisma.ShipmentWhereInput {
    const where: Prisma.ShipmentWhereInput = {};
    const andFilters: Prisma.ShipmentWhereInput[] = [];
    const status = normalizeString(filters.status);
    const keyword = normalizeString(filters.shipmentCode) ?? normalizeString(filters.q);
    const shipmentCodes = normalizeStringList(filters.shipmentCodes);
    const hubCodes = normalizeStringList(filters.hubCodes);
    const createdFrom = normalizeDate(filters.createdFrom);
    const createdTo = normalizeDate(filters.createdTo);
    const opsArrivedUnsigned = normalizeBoolean(filters.opsArrivedUnsigned);
    const createdByUserId = normalizeString(filters.createdByUserId);
    const senderPhone = normalizeString(filters.senderPhone);
    const receiverPhone = normalizeString(filters.receiverPhone);
    const externalOrderId = normalizeString(filters.externalOrderId);
    const externalOrderCode = normalizeString(filters.externalOrderCode);

    const resolvedStatus = resolvePrismaShipmentStatus(status);
    if (resolvedStatus) {
      where.currentStatus = resolvedStatus;
    } else if (status && !['ALL', 'TAT_CA'].includes(status.trim().toUpperCase())) {
      where.code = '__NO_MATCHING_STATUS__';
    } else if (filters.excludeAwaitingPayment) {
      andFilters.push({
        currentStatus: {
          not: 'AWAITING_PAYMENT',
        },
      });
    }

    if (createdByUserId || senderPhone) {
      const orConditions: Prisma.ShipmentWhereInput[] = [];
      if (createdByUserId) {
        orConditions.push(
          { createdByUserId },
          { metadata: { path: ['createdByUserId'], equals: createdByUserId } },
          { metadata: { path: ['sender', 'phone'], equals: createdByUserId } },
          { metadata: { path: ['senderPhone'], equals: createdByUserId } },
        );
      }
      if (senderPhone) {
        orConditions.push(
          { createdByUserId: senderPhone },
          { metadata: { path: ['createdByUserId'], equals: senderPhone } },
          { metadata: { path: ['sender', 'phone'], equals: senderPhone } },
          { metadata: { path: ['senderPhone'], equals: senderPhone } },
        );
      }
      andFilters.push({ OR: orConditions });
    }

    if (receiverPhone) {
      where.receiverPhone = receiverPhone;
    }

    if (externalOrderId) {
      andFilters.push({
        metadata: {
          path: ['external', 'externalOrderId'],
          equals: externalOrderId,
        },
      });
    }

    if (externalOrderCode) {
      andFilters.push({
        metadata: {
          path: ['external', 'externalOrderCode'],
          equals: externalOrderCode,
        },
      });
    }

    if (shipmentCodes.length > 0) {
      andFilters.push({
        code: {
          in: shipmentCodes,
        },
      });
    } else if (keyword) {
      andFilters.push({
        OR: [
          {
            code: {
              contains: keyword,
              mode: 'insensitive',
            },
          },
          {
            metadata: {
              path: ['external', 'externalOrderId'],
              string_contains: keyword,
            },
          },
          {
            metadata: {
              path: ['external', 'externalOrderCode'],
              string_contains: keyword,
            },
          },
        ],
      });
    }

    if (createdFrom || createdTo) {
      andFilters.push({
        createdAt: {
          ...(createdFrom ? { gte: createdFrom } : {}),
          ...(createdTo ? { lt: createdTo } : {}),
        },
      });
    }

    if (opsArrivedUnsigned) {
      andFilters.push(
        buildArrivedUnsignedWhere(hubCodes.length > 0 ? hubCodes : undefined),
      );
    }

    if (hubCodes.length > 0) {
      const originOrCurrentHubJsonPaths = [
        ['sender', 'hubCode'],
        ['routing', 'originHubCode'],
        ['senderHubCode'],
        ['originHubCode'],
        ...CURRENT_HUB_JSON_PATHS,
      ];
      const destinationVisibleStatuses: PrismaShipmentCurrentStatus[] = [
        'MANIFEST_RECEIVED',
        'MANIFEST_UNSEALED',
        'SCAN_INBOUND',
        'INVENTORY_CHECK',
        'DELIVERED',
        'DELIVERY_FAILED',
        'NDR_CREATED',
        'EXCEPTION',
      ];

      andFilters.push({
        OR: [
          ...hubCodes.flatMap((hubCode) =>
            originOrCurrentHubJsonPaths.flatMap((path) =>
              buildHubJsonPathScopeFilters(path, hubCode),
            ),
          ),
          ...hubCodes.flatMap((hubCode) =>
            buildHubMovementHistoryScopeFilters(hubCode),
          ),
          {
            AND: [
              {
                currentStatus: {
                  in: destinationVisibleStatuses,
                },
              },
              {
                OR: hubCodes.flatMap((hubCode) =>
                  DESTINATION_HUB_JSON_PATHS.flatMap((path) =>
                    buildHubJsonPathScopeFilters(path, hubCode),
                  ),
                ),
              },
            ],
          },
        ],
      });
    }

    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    return where;
  }
}

function buildArrivedUnsignedWhere(
  scopedHubCodes: string[] | undefined,
): Prisma.ShipmentWhereInput {
  const statusFilter: Prisma.ShipmentWhereInput = {
    currentStatus: {
      in: ARRIVED_UNSIGNED_STATUSES,
    },
  };

  if (!scopedHubCodes?.length) {
    return statusFilter;
  }

  return {
    AND: [
      statusFilter,
      {
        OR: [
          ...scopedHubCodes.flatMap((hubCode) =>
            CURRENT_HUB_JSON_PATHS.flatMap((path) =>
              buildHubJsonPathScopeFilters(path, hubCode),
            ),
          ),
          {
            AND: [
              {
                currentStatus: {
                  in: DESTINATION_ARRIVED_UNSIGNED_STATUSES,
                },
              },
              {
                OR: scopedHubCodes.flatMap((hubCode) =>
                  DESTINATION_HUB_JSON_PATHS.flatMap((path) =>
                    buildHubJsonPathScopeFilters(path, hubCode),
                  ),
                ),
              },
            ],
          },
        ],
      },
    ],
  };
}

function buildHubMovementHistoryScopeFilters(
  hubCode: string,
): Prisma.ShipmentWhereInput[] {
  const filters: Prisma.ShipmentWhereInput[] = [
    {
      metadata: {
        path: ['movement', 'hubCodesText'],
        string_contains: `|${hubCode}|`,
      },
    },
  ];
  const prefixes = getBranchHubProvinceScopePrefixes(hubCode);

  for (const prefix of prefixes) {
    filters.push({
      metadata: {
        path: ['movement', 'hubCodesText'],
        string_contains: `|${prefix}`,
      },
    });
  }

  return filters;
}

function buildHubJsonPathScopeFilters(
  path: string[],
  hubCode: string,
): Prisma.ShipmentWhereInput[] {
  const filters: Prisma.ShipmentWhereInput[] = [
    {
      metadata: {
        path,
        equals: hubCode,
      },
    },
  ];
  const prefixes = getBranchHubProvinceScopePrefixes(hubCode);

  for (const prefix of prefixes) {
    filters.push({
      metadata: {
        path,
        string_starts_with: prefix,
      },
    });
  }

  return filters;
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

  // Branch Hubs (e.g. 003079B001) -> Match 6-digit province prefix (003079) and 3-digit province code (079)
  if (/^\d{6}[A-Z][A-Z0-9]*$/.test(normalizedHubCode)) {
    return [
      normalizedHubCode.slice(0, 6),
      normalizedHubCode.slice(3, 6),
    ];
  }

  // Ward Hubs (e.g. 07912W001) -> Match 3-digit province prefix (079)
  if (/^\d{5,}[A-Z][A-Z0-9]*$/.test(normalizedHubCode)) {
    return [normalizedHubCode.slice(0, 3)];
  }

  return [];
}

function normalizeString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeStringList(value: string | string[] | null | undefined): string[] {
  const source = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];

  return Array.from(
    new Set(
      source
        .map((item) => item.trim().toUpperCase())
        .filter((item) => item.length > 0),
    ),
  );
}

function normalizeDate(value: unknown): Date | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value !== 'string') {
    return false;
  }

  const normalizedValue = value.trim().toLowerCase();
  return normalizedValue === 'true' || normalizedValue === '1' || normalizedValue === 'yes';
}

function normalizePaginationNumber(
  value: string | number | null | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}
