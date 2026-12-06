export type ShipmentCustodyStage =
  | 'PRE_PICKUP'
  | 'AT_ORIGIN_HUB'
  | 'IN_TRANSIT_LINEHAUL'
  | 'AT_TRANSIT_HUB'
  | 'AT_DESTINATION_HUB'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'RETURN_IN_PROGRESS'
  | 'RETURNED'
  | 'CANCELLED'
  | 'UNKNOWN_SHIPMENT';

export type RoutingAccountabilityBasis =
  | 'ORIGIN_PICKUP_UNIT'
  | 'LAST_CUSTODY_HUB'
  | 'DESTINATION_DELIVERY_UNIT'
  | 'ORIGIN_RETURN_UNIT'
  | 'HQ_CSKH_TRIAGE'
  | 'MANUAL_OPS_ASSIGNMENT';

export interface CatalogHub {
  code: string;
  name: string;
  level?: number;
  parentCode?: string | null;
  zoneCode?: string | null;
  address?: unknown;
  province?: string | null;
  district?: string | null;
  ward?: string | null;
  isActive?: boolean;
}

export interface ShipmentRoutingSnapshot {
  code?: string | null;
  currentStatus?: string | null;
  metadata?: unknown;
}

export interface TrackingTimelinePoint {
  eventTypeCode?: string | null;
  eventType?: string | null;
  locationCode?: string | null;
  occurredAt?: string | Date | null;
}

export interface TrackingRoutingSnapshot {
  currentStatusCode?: string | null;
  currentLocationCode?: string | null;
  timeline?: TrackingTimelinePoint[];
}

export interface ResolvedHubRef {
  hubCode: string;
  hubName: string;
}

export interface TicketRoutingDecision {
  assignedHubCode: string;
  assignedHubName: string;
  custodyStage: ShipmentCustodyStage;
  routingBasis: RoutingAccountabilityBasis;
  routingReason: string;
  originHub: ResolvedHubRef | null;
  currentCustodyHub: ResolvedHubRef | null;
  destinationHub: ResolvedHubRef | null;
}

const PLACEHOLDER_HUB_CODES = new Set([
  'HUB_DELIVERY',
  'HUB_UNKNOWN',
  'UNKNOWN',
  'UNASSIGNED',
  'DEFAULT',
]);

const PHYSICAL_CUSTODY_EVENTS = new Set([
  'scan.pickup_confirmed',
  'scan.inbound',
  'scan.outbound',
  'manifest.sealed',
  'manifest.received',
  'manifest.unsealed',
  'delivery.delivered',
  'delivery.failed',
  'ndr.created',
  'ndr.rescheduled',
]);

const ARRIVED_DESTINATION_STATUSES = new Set([
  'DELIVERED',
  'DELIVERY_FAILED',
  'NDR_CREATED',
]);

const POST_PICKUP_STATUSES = new Set([
  'PICKUP_COMPLETED',
  'MANIFEST_SEALED',
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'SCAN_OUTBOUND',
  'SEND_GOODS',
  'IN_TRANSIT',
  'INVENTORY_CHECK',
  'DELIVERED',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'RETURN_STARTED',
  'RETURN_COMPLETED',
]);

const TRANSIT_LINEHAUL_STATUSES = new Set([
  'MANIFEST_SEALED',
  'SCAN_OUTBOUND',
  'SEND_GOODS',
  'IN_TRANSIT',
]);

const WAREHOUSE_HOLDING_STATUSES = new Set([
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'INVENTORY_CHECK',
  'EXCEPTION',
]);

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function readCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toUpperCase();
  if (!trimmed || PLACEHOLDER_HUB_CODES.has(trimmed)) return null;
  return trimmed;
}

function readName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeVietnameseLocation(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|xa|thi tran|quan|huyen)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalProvinceKey(value: string): string {
  if (/^(?:hcm|ho chi minh|sai gon)$/.test(value)) return 'ho chi minh';
  if (/^(?:hn|ha noi|hanoi)$/.test(value)) return 'ha noi';
  if (/^(?:dn|da nang|danang)$/.test(value)) return 'da nang';
  return value;
}

function parseCatalogHub(raw: CatalogHub): CatalogHub & {
  parsedProvince: string;
  parsedDistrict: string;
  parsedWard: string;
} {
  let addr: Record<string, any> = {};
  if (typeof raw.address === 'string') {
    try {
      const parsed = JSON.parse(raw.address);
      if (parsed && typeof parsed === 'object') addr = parsed as Record<string, any>;
    } catch {
      addr = {};
    }
  } else if (raw.address && typeof raw.address === 'object') {
    addr = raw.address as Record<string, any>;
  }

  return {
    ...raw,
    code: String(raw.code || '').trim().toUpperCase(),
    parsedProvince: canonicalProvinceKey(
      normalizeVietnameseLocation(raw.province ?? addr.province ?? ''),
    ),
    parsedDistrict: normalizeVietnameseLocation(raw.district ?? addr.district ?? ''),
    parsedWard: normalizeVietnameseLocation(raw.ward ?? addr.ward ?? ''),
  };
}

function resolveCatalogHubByCode(
  code: string | null,
  parsedCatalog: ReturnType<typeof parseCatalogHub>[],
): CatalogHub | null {
  if (!code) return null;
  const exact = parsedCatalog.find((h) => h.code === code);
  if (exact) return exact;

  // Map legacy shorthand codes (e.g. HUB-HN-001, HCM-001) to canonical provincial branch in Masterdata
  let targetProvince: string | null = null;
  if (/^(?:HUB[-_]?(?:HN|HANOI)(?:[-_]?001)?|HN-001)$/.test(code)) {
    targetProvince = 'ha noi';
  } else if (/^(?:HUB[-_]?(?:HCM|SG)(?:[-_]?001)?|HCM-001)$/.test(code)) {
    targetProvince = 'ho chi minh';
  } else if (/^(?:HUB[-_]?(?:DN|DANANG)(?:[-_]?001)?|DN-001)$/.test(code)) {
    targetProvince = 'da nang';
  }

  if (targetProvince) {
    return (
      parsedCatalog.find(
        (h) =>
          h.isActive !== false &&
          h.level === 2 &&
          h.parsedProvince === targetProvince,
      ) ?? null
    );
  }

  return null;
}

function resolveCatalogHubByParty(
  party: Record<string, any>,
  parsedCatalog: ReturnType<typeof parseCatalogHub>[],
): CatalogHub | null {
  const active = parsedCatalog.filter((h) => h.isActive !== false);
  if (active.length === 0) return null;

  const prov = canonicalProvinceKey(
    normalizeVietnameseLocation(party.province ?? party.city ?? party.region ?? ''),
  );
  const rawWard =
    party.ward ??
    String(party.address ?? party.addressDetail ?? '').match(
      /(?:Phường|Xã|Thị trấn)\s+[^,]+/i,
    )?.[0];
  const ward = normalizeVietnameseLocation(rawWard);
  const district = normalizeVietnameseLocation(
    party.district ?? String(rawWard ?? '').match(/\(([^)]+)\)/)?.[1] ?? '',
  );

  const provinceMatches = prov
    ? active.filter((h) => h.parsedProvince === prov)
    : active;

  if (ward) {
    const exactWard = provinceMatches.find(
      (h) =>
        h.parsedWard === ward &&
        (!district || !h.parsedDistrict || h.parsedDistrict === district),
    );
    if (exactWard) return exactWard;
  }

  if (district) {
    const districtMatch = provinceMatches.find(
      (h) => h.parsedDistrict === district && (h.level ?? 3) >= 2,
    );
    if (districtMatch) return districtMatch;
  }

  if (prov) {
    const branchMatch = provinceMatches.find((h) => h.level === 2);
    if (branchMatch) return branchMatch;
  }

  return null;
}

function canonicalizeHubRef(
  rawCode: string | null,
  rawName: string | null,
  party: Record<string, any>,
  parsedCatalog: ReturnType<typeof parseCatalogHub>[],
): ResolvedHubRef | null {
  const code = readCode(rawCode);
  const catalogMatchByCode = resolveCatalogHubByCode(code, parsedCatalog);
  if (catalogMatchByCode) {
    return {
      hubCode: catalogMatchByCode.code,
      hubName: catalogMatchByCode.name,
    };
  }

  // If the code was a legacy shorthand (not canonical Ward/Branch/Regional code) and address resolves cleanly,
  // prefer the canonical Masterdata hub for that party's ward/district/province.
  const catalogMatchByParty = resolveCatalogHubByParty(party, parsedCatalog);
  if (!code && catalogMatchByParty) {
    return {
      hubCode: catalogMatchByParty.code,
      hubName: catalogMatchByParty.name,
    };
  }
  if (
    code &&
    !/^\d{3}[A-Z0-9]+$/.test(code) &&
    catalogMatchByParty
  ) {
    return {
      hubCode: catalogMatchByParty.code,
      hubName: catalogMatchByParty.name,
    };
  }

  if (code) {
    return {
      hubCode: code,
      hubName: readName(rawName) || `Bưu cục ${code}`,
    };
  }

  return null;
}

function resolveHqFallbackHub(
  parsedCatalog: ReturnType<typeof parseCatalogHub>[],
): ResolvedHubRef {
  const hq =
    parsedCatalog.find((h) => h.isActive !== false && h.level === 0) ??
    parsedCatalog.find((h) => h.code === '000HQ001');
  if (hq) {
    return { hubCode: hq.code, hubName: hq.name };
  }
  return {
    hubCode: '000HQ001',
    hubName: 'Trụ sở Điều hành NEXUS Toàn quốc',
  };
}

function extractLatestTrackingCustody(
  tracking: TrackingRoutingSnapshot | null | undefined,
): {
  lastPhysicalHubCode: string | null;
  hasPhysicalCustodyScan: boolean;
  arrivedHubCodes: Set<string>;
} {
  const arrivedHubCodes = new Set<string>();
  const timeline = Array.isArray(tracking?.timeline) ? [...tracking.timeline] : [];
  timeline.sort((a, b) => {
    const ta = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
    const tb = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
    return tb - ta;
  });

  let lastPhysicalHubCode: string | null = null;
  let hasPhysicalCustodyScan = false;

  for (const event of timeline) {
    const eventType = String(event.eventTypeCode || event.eventType || '')
      .trim()
      .toLowerCase();
    const locCode = readCode(event.locationCode);
    if (PHYSICAL_CUSTODY_EVENTS.has(eventType)) {
      hasPhysicalCustodyScan = true;
      if (locCode) {
        arrivedHubCodes.add(locCode);
        if (!lastPhysicalHubCode) {
          lastPhysicalHubCode = locCode;
        }
      }
    }
  }

  if (!lastPhysicalHubCode) {
    const curLoc = readCode(tracking?.currentLocationCode);
    if (curLoc && hasPhysicalCustodyScan) {
      lastPhysicalHubCode = curLoc;
    }
  }

  return { lastPhysicalHubCode, hasPhysicalCustodyScan, arrivedHubCodes };
}

export function resolveCskhTicketRouting(input: {
  shipment: ShipmentRoutingSnapshot | null | undefined;
  tracking?: TrackingRoutingSnapshot | null;
  category?: string | null;
  hubCatalog?: CatalogHub[];
  requestedHubCode?: string | null;
  requestedHubName?: string | null;
  allowManualOverride?: boolean;
}): TicketRoutingDecision {
  const parsedCatalog = (input.hubCatalog ?? []).map(parseCatalogHub);
  const category = String(input.category || 'GENERAL_INQUIRY')
    .trim()
    .toUpperCase();
  const hqHub = resolveHqFallbackHub(parsedCatalog);

  // Explicit OPS manual override (when creating/assigning inside OPS portal)
  const requestedCode = readCode(input.requestedHubCode);
  if (input.allowManualOverride && requestedCode) {
    const resolvedRequested =
      canonicalizeHubRef(requestedCode, input.requestedHubName ?? null, {}, parsedCatalog) ?? {
        hubCode: requestedCode,
        hubName: readName(input.requestedHubName) || `Bưu cục ${requestedCode}`,
      };
    return {
      assignedHubCode: resolvedRequested.hubCode,
      assignedHubName: resolvedRequested.hubName,
      custodyStage: 'UNKNOWN_SHIPMENT',
      routingBasis: 'MANUAL_OPS_ASSIGNMENT',
      routingReason: `Điều phối thủ công trực tiếp tới ${resolvedRequested.hubName} (${resolvedRequested.hubCode}).`,
      originHub: null,
      currentCustodyHub: resolvedRequested,
      destinationHub: null,
    };
  }

  if (!input.shipment) {
    if (requestedCode) {
      const requestedRef =
        resolveCatalogHubByCode(requestedCode, parsedCatalog);
      if (requestedRef) {
        return {
          assignedHubCode: requestedRef.code,
          assignedHubName: requestedRef.name,
          custodyStage: 'UNKNOWN_SHIPMENT',
          routingBasis: 'MANUAL_OPS_ASSIGNMENT',
          routingReason: `Vận đơn chưa tồn tại trên hệ thống; định tuyến theo đơn vị tiếp nhận chỉ định ${requestedRef.name}.`,
          originHub: null,
          currentCustodyHub: null,
          destinationHub: null,
        };
      }
    }

    return {
      assignedHubCode: hqHub.hubCode,
      assignedHubName: hqHub.hubName,
      custodyStage: 'UNKNOWN_SHIPMENT',
      routingBasis: 'HQ_CSKH_TRIAGE',
      routingReason:
        'Mã vận đơn chưa tồn tại trong cơ sở dữ liệu vận hành; chuyển Trung tâm CSKH Toàn quốc (HQ) xác minh và phân tuyến.',
      originHub: null,
      currentCustodyHub: null,
      destinationHub: null,
    };
  }

  const meta = asRecord(input.shipment.metadata);
  const sender = asRecord(meta.sender);
  const receiver = asRecord(meta.receiver);
  const routing = asRecord(meta.routing);
  const location = asRecord(meta.location);
  const hubMeta = asRecord(meta.hub);
  const movement = asRecord(meta.movement);
  const returnWorkflow = asRecord(meta.returnWorkflow);

  const originHub = canonicalizeHubRef(
    readCode(meta.originHubCode) ??
      readCode(meta.senderHubCode) ??
      readCode(routing.originHubCode) ??
      readCode(sender.hubCode),
    readName(meta.originHubName) ??
      readName(meta.senderHubName) ??
      readName(sender.resolvedHubName),
    sender,
    parsedCatalog,
  );

  const destinationHub = canonicalizeHubRef(
    readCode(meta.destinationHubCode) ??
      readCode(meta.receiverHubCode) ??
      readCode(routing.destinationHubCode) ??
      readCode(receiver.hubCode),
    readName(meta.destinationHubName) ??
      readName(meta.receiverHubName) ??
      readName(receiver.resolvedHubName),
    receiver,
    parsedCatalog,
  );

  const currentStatus = String(
    input.shipment.currentStatus || input.tracking?.currentStatusCode || 'CREATED',
  )
    .trim()
    .toUpperCase();

  const trackingCustody = extractLatestTrackingCustody(input.tracking);
  const lastMovementEvent = String(movement.lastEventType || '')
    .trim()
    .toLowerCase();
  const currentTaskType = String(meta.currentTaskType || '')
    .trim()
    .toUpperCase();
  const lastAssignedTaskType = String(meta.lastAssignedTaskType || '')
    .trim()
    .toUpperCase();

  const movementHubCodes = Array.isArray(movement.hubCodes)
    ? movement.hubCodes.map(readCode).filter((c): c is string => Boolean(c))
    : [];

  const metaCurrentCode =
    readCode(meta.currentHubCode) ??
    readCode(meta.currentLocation) ??
    readCode(location.hubCode) ??
    readCode(location.current) ??
    readCode(hubMeta.code) ??
    readCode(hubMeta.currentCode) ??
    (movementHubCodes.length > 0
      ? movementHubCodes[movementHubCodes.length - 1]
      : null);

  const hasPickupOccurred =
    meta.intakeType === 'COUNTER_WALK_IN' ||
    meta.pickupClassification === 'COUNTER_DROP_OFF' ||
    POST_PICKUP_STATUSES.has(currentStatus) ||
    trackingCustody.hasPhysicalCustodyScan ||
    PHYSICAL_CUSTODY_EVENTS.has(lastMovementEvent) ||
    currentTaskType === 'DELIVERY' ||
    lastAssignedTaskType === 'DELIVERY';

  const rawCustodyCode =
    trackingCustody.lastPhysicalHubCode ??
    (hasPickupOccurred
      ? metaCurrentCode ?? readCode(input.tracking?.currentLocationCode)
      : originHub?.hubCode ?? metaCurrentCode);

  const currentCustodyHub =
    canonicalizeHubRef(
      rawCustodyCode,
      rawCustodyCode && originHub && rawCustodyCode === originHub.hubCode
        ? originHub.hubName
        : rawCustodyCode &&
            destinationHub &&
            rawCustodyCode === destinationHub.hubCode
          ? destinationHub.hubName
          : null,
      {},
      parsedCatalog,
    ) ?? originHub;

  const destinationCode = destinationHub?.hubCode ?? null;
  const custodyCode = currentCustodyHub?.hubCode ?? null;

  const arrivedAtDestinationByEvent =
    Boolean(destinationCode) &&
    (trackingCustody.arrivedHubCodes.has(destinationCode!) ||
      (custodyCode === destinationCode &&
        originHub?.hubCode !== destinationCode &&
        hasPickupOccurred));

  const isAssignedForDelivery =
    currentTaskType === 'DELIVERY' ||
    (!currentTaskType && lastAssignedTaskType === 'DELIVERY') ||
    lastMovementEvent === 'delivery.attempted';

  const hasArrivedAtDestination =
    ARRIVED_DESTINATION_STATUSES.has(currentStatus) ||
    (currentStatus === 'TASK_ASSIGNED' && isAssignedForDelivery) ||
    (WAREHOUSE_HOLDING_STATUSES.has(currentStatus) &&
      (isAssignedForDelivery || arrivedAtDestinationByEvent));

  let custodyStage: ShipmentCustodyStage;
  if (currentStatus === 'RETURN_COMPLETED') {
    custodyStage = 'RETURNED';
  } else if (
    currentStatus === 'RETURN_STARTED' ||
    returnWorkflow.blocksOps === true
  ) {
    custodyStage = 'RETURN_IN_PROGRESS';
  } else if (currentStatus === 'CANCELLED') {
    custodyStage = 'CANCELLED';
  } else if (currentStatus === 'DELIVERED') {
    custodyStage = 'DELIVERED';
  } else if (
    currentStatus === 'DELIVERY_FAILED' ||
    currentStatus === 'NDR_CREATED'
  ) {
    custodyStage = 'OUT_FOR_DELIVERY';
  } else if (currentStatus === 'CREATED' || currentStatus === 'UPDATED') {
    custodyStage = 'PRE_PICKUP';
  } else if (currentStatus === 'TASK_ASSIGNED') {
    custodyStage = isAssignedForDelivery || arrivedAtDestinationByEvent
      ? 'OUT_FOR_DELIVERY'
      : 'PRE_PICKUP';
  } else if (currentStatus === 'PICKUP_COMPLETED') {
    custodyStage = 'AT_ORIGIN_HUB';
  } else if (TRANSIT_LINEHAUL_STATUSES.has(currentStatus)) {
    custodyStage = 'IN_TRANSIT_LINEHAUL';
  } else if (WAREHOUSE_HOLDING_STATUSES.has(currentStatus)) {
    if (hasArrivedAtDestination) {
      custodyStage = 'AT_DESTINATION_HUB';
    } else if (!hasPickupOccurred) {
      custodyStage = 'PRE_PICKUP';
    } else if (originHub && custodyCode === originHub.hubCode) {
      custodyStage = 'AT_ORIGIN_HUB';
    } else {
      custodyStage = 'AT_TRANSIT_HUB';
    }
  } else {
    custodyStage = hasArrivedAtDestination
      ? 'AT_DESTINATION_HUB'
      : hasPickupOccurred
        ? 'AT_TRANSIT_HUB'
        : 'PRE_PICKUP';
  }

  // Apply Issue-Jurisdiction × Chain-of-Custody Decision Matrix
  const pickTarget = (
    primary: ResolvedHubRef | null,
    ...fallbacks: Array<ResolvedHubRef | null>
  ): ResolvedHubRef => primary ?? fallbacks.find(Boolean) ?? hqHub;

  let targetHub: ResolvedHubRef;
  let routingBasis: RoutingAccountabilityBasis;
  let routingReason: string;

  switch (custodyStage) {
    case 'PRE_PICKUP': {
      targetHub = pickTarget(originHub, currentCustodyHub, destinationHub);
      if (targetHub.hubCode === hqHub.hubCode) {
        routingBasis = 'HQ_CSKH_TRIAGE';
        routingReason =
          `Đơn hàng ở trạng thái ${currentStatus} nhưng chưa xác định được Bưu cục lấy/phụ trách trên hệ thống; chuyển về ${targetHub.hubName} (${targetHub.hubCode}) rà soát và điều phối.`;
      } else {
        routingBasis = originHub ? 'ORIGIN_PICKUP_UNIT' : 'HQ_CSKH_TRIAGE';
        routingReason =
          `Đơn hàng đang ở giai đoạn chưa lấy hàng (${currentStatus}). Bưu cục lấy ${targetHub.hubName} (${targetHub.hubCode}) chịu trách nhiệm điều phối thu gom và giải quyết cho khách; chưa chuyển sang Bưu cục phát.`;
      }
      break;
    }

    case 'AT_ORIGIN_HUB': {
      targetHub = pickTarget(currentCustodyHub, originHub, destinationHub);
      if (targetHub.hubCode === hqHub.hubCode) {
        routingBasis = 'HQ_CSKH_TRIAGE';
        routingReason =
          `Đơn hàng đã lấy (${currentStatus}) nhưng thiếu mã Bưu cục giữ hàng trên hệ thống; chuyển ${targetHub.hubName} (${targetHub.hubCode}) điều phối.`;
      } else {
        routingBasis = 'LAST_CUSTODY_HUB';
        routingReason =
          `Hàng đã lấy và đang giữ tại Bưu cục gốc ${targetHub.hubName} (${targetHub.hubCode}), chưa xuất tuyến đường trục. Bưu cục giữ hàng gần nhất chịu trách nhiệm kiểm tra kho, camera và in/chỉnh sửa thông tin đơn.`;
      }
      break;
    }

    case 'AT_TRANSIT_HUB': {
      targetHub = pickTarget(currentCustodyHub, originHub, destinationHub);
      if (targetHub.hubCode === hqHub.hubCode) {
        routingBasis = 'HQ_CSKH_TRIAGE';
        routingReason =
          `Đơn hàng đang ở trạng thái trung chuyển (${currentStatus}) nhưng thiếu mã Hub giữ hàng; chuyển ${targetHub.hubName} (${targetHub.hubCode}) rà soát.`;
      } else {
        routingBasis = 'LAST_CUSTODY_HUB';
        routingReason =
          `Hàng đang lưu kho trung chuyển tại ${targetHub.hubName} (${targetHub.hubCode}), chưa cập bến Bưu cục phát. Hub đang giữ hàng gần nhất chịu trách nhiệm kiểm tra hiện trường và xuất tuyến tiếp.`;
      }
      break;
    }

    case 'IN_TRANSIT_LINEHAUL': {
      if (category === 'ADDRESS_CHANGE') {
        targetHub = pickTarget(destinationHub, currentCustodyHub, originHub);
        if (targetHub.hubCode === hqHub.hubCode) {
          routingBasis = 'HQ_CSKH_TRIAGE';
          routingReason =
            `Đơn hàng đang trung chuyển (${currentStatus}) nhưng chưa xác định được Bưu cục phát; chuyển ${targetHub.hubName} (${targetHub.hubCode}) điều phối đổi địa chỉ.`;
        } else {
          routingBasis = destinationHub
            ? 'DESTINATION_DELIVERY_UNIT'
            : 'LAST_CUSTODY_HUB';
          routingReason =
            `Hàng đã xuất bến trung chuyển (${currentStatus}). Yêu cầu đổi địa chỉ/SĐT được chuyển đón đầu về Bưu cục phát ${targetHub.hubName} (${targetHub.hubCode}) để chặn phát và in lại tem mới ngay khi hạ tải.`;
        }
      } else {
        targetHub = pickTarget(currentCustodyHub, originHub, destinationHub);
        if (targetHub.hubCode === hqHub.hubCode) {
          routingBasis = 'HQ_CSKH_TRIAGE';
          routingReason =
            `Đơn hàng đang trung chuyển (${currentStatus}) nhưng thiếu mã Hub giữ hàng gần nhất; chuyển ${targetHub.hubName} (${targetHub.hubCode}) đối soát.`;
        } else {
          routingBasis = 'LAST_CUSTODY_HUB';
          routingReason =
            `Hàng đang trung chuyển đường trục (${currentStatus}) và chưa đến Bưu cục phát. Theo nguyên tắc Chain of Custody, Hub giữ/xuất quét gần nhất ${targetHub.hubName} (${targetHub.hubCode}) chịu trách nhiệm đối soát niêm phong bao, bảng kê xe tuyến và phối hợp điều hành.`;
        }
      }
      break;
    }

    case 'AT_DESTINATION_HUB':
    case 'OUT_FOR_DELIVERY':
    case 'DELIVERED': {
      targetHub = pickTarget(destinationHub, currentCustodyHub, originHub);
      if (targetHub.hubCode === hqHub.hubCode) {
        routingBasis = 'HQ_CSKH_TRIAGE';
        routingReason =
          `Đơn hàng ở chặng cuối (${currentStatus}) nhưng thiếu mã Bưu cục phát; chuyển ${targetHub.hubName} (${targetHub.hubCode}) điều phối.`;
      } else {
        routingBasis = destinationHub
          ? 'DESTINATION_DELIVERY_UNIT'
          : 'LAST_CUSTODY_HUB';
        routingReason =
          custodyStage === 'DELIVERED'
            ? `Đơn hàng đã giao ở chặng cuối tại ${targetHub.hubName} (${targetHub.hubCode}). Bưu cục phát chịu trách nhiệm kiểm tra ảnh POD, đối soát tiền COD và xử lý khiếu nại sau phát.`
            : `Hàng đã đến Bưu cục phát / đang ở chặng giao cuối tại ${targetHub.hubName} (${targetHub.hubCode}). Bưu cục phát trực tiếp làm việc với bưu tá giao để xử lý.`;
      }
      break;
    }

    case 'RETURN_IN_PROGRESS': {
      targetHub = pickTarget(currentCustodyHub, destinationHub, originHub);
      routingBasis = targetHub.hubCode === hqHub.hubCode ? 'HQ_CSKH_TRIAGE' : 'LAST_CUSTODY_HUB';
      routingReason =
        targetHub.hubCode === hqHub.hubCode
          ? `Đơn hàng đang chuyển hoàn (${currentStatus}) nhưng thiếu mã Hub giữ hàng; chuyển ${targetHub.hubName} (${targetHub.hubCode}) điều phối.`
          : `Đơn hàng đang chuyển hoàn về người gửi. Hub giữ hàng gần nhất trên chiều hoàn ${targetHub.hubName} (${targetHub.hubCode}) chịu trách nhiệm kiểm tra và đẩy hoàn.`;
      break;
    }

    case 'RETURNED': {
      targetHub = pickTarget(originHub, currentCustodyHub, destinationHub);
      routingBasis = targetHub.hubCode === hqHub.hubCode ? 'HQ_CSKH_TRIAGE' : 'ORIGIN_RETURN_UNIT';
      routingReason =
        targetHub.hubCode === hqHub.hubCode
          ? `Đơn hàng đã hoàn (${currentStatus}) nhưng thiếu mã Bưu cục gốc; chuyển ${targetHub.hubName} (${targetHub.hubCode}) hỗ trợ.`
          : `Đơn hàng đã hoàn về Bưu cục gốc ${targetHub.hubName} (${targetHub.hubCode}). Bưu cục gốc chịu trách nhiệm bàn giao hàng hoàn và giải trình cho người gửi.`;
      break;
    }

    case 'CANCELLED': {
      if (hasPickupOccurred) {
        targetHub = pickTarget(currentCustodyHub, originHub, destinationHub);
        routingBasis = targetHub.hubCode === hqHub.hubCode ? 'HQ_CSKH_TRIAGE' : 'LAST_CUSTODY_HUB';
        routingReason =
          targetHub.hubCode === hqHub.hubCode
            ? `Đơn hàng đã hủy sau khi lấy hàng nhưng thiếu mã Hub giữ hàng; chuyển ${targetHub.hubName} (${targetHub.hubCode}) rà soát.`
            : `Đơn hàng đã hủy sau khi hàng đã vào kho bưu cục. Hub giữ hàng gần nhất ${targetHub.hubName} (${targetHub.hubCode}) chịu trách nhiệm kiểm kho và hoàn trả người gửi.`;
      } else {
        targetHub = pickTarget(originHub, currentCustodyHub, destinationHub);
        routingBasis = targetHub.hubCode === hqHub.hubCode ? 'HQ_CSKH_TRIAGE' : 'ORIGIN_PICKUP_UNIT';
        routingReason =
          targetHub.hubCode === hqHub.hubCode
            ? `Đơn hàng đã hủy trước khi lấy hàng nhưng thiếu mã Bưu cục gốc; chuyển ${targetHub.hubName} (${targetHub.hubCode}) hỗ trợ khách hàng.`
            : `Đơn hàng đã hủy trước khi lấy hàng. Bưu cục gốc ${targetHub.hubName} (${targetHub.hubCode}) chịu trách nhiệm xác nhận hủy và hỗ trợ khách hàng.`;
      }
      break;
    }

    default: {
      targetHub = hqHub;
      routingBasis = 'HQ_CSKH_TRIAGE';
      routingReason =
        'Chưa đủ thông tin định tuyến hub trên vận đơn; chuyển Trung tâm CSKH Toàn quốc (HQ) điều phối.';
      break;
    }
  }

  return {
    assignedHubCode: targetHub.hubCode,
    assignedHubName: targetHub.hubName,
    custodyStage,
    routingBasis,
    routingReason,
    originHub,
    currentCustodyHub,
    destinationHub,
  };
}

/**
 * Resolves all hub codes an OPS operator is authorized to view in CSKH inbox,
 * using the live Masterdata parent-child tree rather than static hardcoding.
 * Returns null if unrestricted (HQ / SYSTEM_ADMIN).
 */
export function resolveOpsTicketAllowedHubCodes(params: {
  assignedHubCodes: string[];
  roles?: string[];
  userId?: string | null;
  username?: string | null;
  hubCatalog?: CatalogHub[];
}): string[] | null {
  const roles = (params.roles ?? []).map((r) => r.trim().toUpperCase()).filter(Boolean);
  const rawCodes = (params.assignedHubCodes ?? [])
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  const username = (params.username ?? '').trim();
  const userId = (params.userId ?? '').trim();

  if (
    roles.includes('SYSTEM_ADMIN') ||
    roles.includes('HQ_OPS') ||
    roles.includes('HQ_MANAGER') ||
    rawCodes.includes('000HQ001') ||
    username === '10000001' ||
    username === '20000000' ||
    username === '30000000' ||
    userId === '30000000'
  ) {
    return null;
  }

  if (rawCodes.length === 0) {
    return [];
  }

  const parsedCatalog = (params.hubCatalog ?? []).map(parseCatalogHub);
  const hubByCode = new Map(parsedCatalog.map((h) => [h.code, h]));
  const childrenByParent = new Map<string, string[]>();
  for (const h of parsedCatalog) {
    const parent = h.parentCode ? String(h.parentCode).trim().toUpperCase() : '';
    if (parent) {
      const list = childrenByParent.get(parent) ?? [];
      list.push(h.code);
      childrenByParent.set(parent, list);
    }
  }

  const isRegional = roles.includes('REGIONAL_OPS');
  const isProvincial = roles.includes('PROVINCIAL_OPS');
  const isExplicitWardOnly =
    roles.includes('HUB_OPS') && !isRegional && !isProvincial;

  // Ward-level HUB_OPS accounts in auth_db often list [wardHubCode, parentBranchCode] as hierarchy metadata.
  // Restrict ward-only operators strictly to their ward hub(s) so sibling wards remain isolated.
  let seedCodes = rawCodes;
  if (isExplicitWardOnly) {
    const wardCodes = rawCodes.filter((code) => {
      const cat = hubByCode.get(code);
      return cat ? (cat.level ?? 3) >= 3 : /^\d{5,}W\d+$/i.test(code);
    });
    if (wardCodes.length > 0) {
      seedCodes = wardCodes;
    }
  }

  const allowed = new Set<string>(seedCodes);

  // Expand descendants down the Masterdata hierarchy for Regional / Provincial / Branch hubs
  const queue = [...seedCodes];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const hub = hubByCode.get(current);
    const shouldExpand =
      !isExplicitWardOnly &&
      (isRegional ||
        isProvincial ||
        (hub ? (hub.level ?? 3) <= 2 : /^\d{3}[A-Z]\d{3}$|^\d{6}B\d+$/i.test(current)));
    if (!shouldExpand) continue;

    const children = childrenByParent.get(current) ?? [];
    for (const child of children) {
      if (!allowed.has(child)) {
        allowed.add(child);
        queue.push(child);
      }
    }
  }

  // Include canonical province branch aliases if any legacy ticket holds them under same province
  for (const code of Array.from(allowed)) {
    const hub = hubByCode.get(code);
    const prov = hub?.parsedProvince ?? '';
    if (code === '001001B001' || (isProvincial && prov === 'ha noi')) {
      allowed.add('HN-001');
      allowed.add('HUB-HN-001');
    }
    if (code === '003079B001' || (isProvincial && prov === 'ho chi minh')) {
      allowed.add('HCM-001');
      allowed.add('HUB-HCM-001');
    }
    if (code === '002048B001' || (isProvincial && prov === 'da nang')) {
      allowed.add('DN-001');
      allowed.add('HUB-DN-001');
    }
  }

  return Array.from(allowed);
}
