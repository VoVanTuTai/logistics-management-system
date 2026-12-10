import { resolveRoutingHub, type RoutingHub } from './hub-routing';

export interface ChatbotTicketRoutingPreview {
  assignedHubCode: string;
  assignedHubName: string;
  custodyStage: string;
  routingBasis: string;
  routingReason: string;
}

const POST_PICKUP_STATUSES = new Set([
  'PICKUP_COMPLETED',
  'RECEIVED_ORIGIN_HUB',
  'SORTING',
  'LINEHAUL_DISPATCH',
  'MANIFEST_SEALED',
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'SCAN_OUTBOUND',
  'SEND_GOODS',
  'IN_TRANSIT',
  'INVENTORY_CHECK',
  'RECEIVED_DESTINATION_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERING',
  'DELIVERED',
  'DELIVERY_FAILED',
  'FAILED_ATTEMPT',
  'NDR_CREATED',
  'RETURN_STARTED',
  'RETURNING',
  'RETURN_COMPLETED',
  'RETURNED',
]);

const TRANSIT_LINEHAUL_STATUSES = new Set([
  'MANIFEST_SEALED',
  'SCAN_OUTBOUND',
  'SEND_GOODS',
  'IN_TRANSIT',
  'LINEHAUL_DISPATCH',
]);

const DESTINATION_STATUSES = new Set([
  'RECEIVED_DESTINATION_HUB',
  'OUT_FOR_DELIVERY',
  'DELIVERING',
  'DELIVERED',
  'DELIVERY_FAILED',
  'FAILED_ATTEMPT',
  'NDR_CREATED',
]);

function findHubName(hubs: RoutingHub[], code?: string | null): string | undefined {
  if (!code) return undefined;
  const upper = code.trim().toUpperCase();
  return hubs.find((h) => String(h.code).trim().toUpperCase() === upper)?.name;
}

export function resolveCskhRoutingFromTracking(
  shipment: any,
  category = 'GENERAL_INQUIRY',
  hubs: RoutingHub[] = [],
): ChatbotTicketRoutingPreview {
  const hq = hubs.find((h) => Number((h as any).level) === 0 || h.code === '000HQ001');
  const hqCode = hq?.code || '000HQ001';
  const hqName = hq?.name || 'Trụ sở Điều hành NEXUS Toàn quốc';

  if (!shipment || shipment.found === false) {
    return {
      assignedHubCode: hqCode,
      assignedHubName: hqName,
      custodyStage: 'UNKNOWN_SHIPMENT',
      routingBasis: 'HQ_CSKH_TRIAGE',
      routingReason:
        'Chưa xác minh được vận đơn trên hệ thống; chuyển Trung tâm CSKH Toàn quốc (HQ) tiếp nhận.',
    };
  }

  const originCatalog = resolveRoutingHub(
    hubs,
    shipment.senderProvince || shipment.senderCity || '',
    shipment.senderWard || '',
    shipment.senderDistrict || '',
    shipment.originHubCode,
  );
  const destCatalog = resolveRoutingHub(
    hubs,
    shipment.receiverProvince || shipment.receiverCity || '',
    shipment.receiverWard || '',
    shipment.receiverDistrict || '',
    shipment.destinationHubCode,
  );

  const originCode = shipment.originHubCode || originCatalog?.code;
  const originName =
    shipment.originHubName || findHubName(hubs, originCode) || originCatalog?.name || (originCode ? `Bưu cục ${originCode}` : undefined);

  const destCode = shipment.destinationHubCode || destCatalog?.code;
  const destName =
    shipment.destinationHubName || findHubName(hubs, destCode) || destCatalog?.name || (destCode ? `Bưu cục ${destCode}` : undefined);

  const curCode = shipment.currentHubCode || originCode;
  const curName =
    shipment.currentHubName || findHubName(hubs, curCode) || (curCode === originCode ? originName : curCode === destCode ? destName : undefined) || (curCode ? `Bưu cục ${curCode}` : undefined);

  const status = String(shipment.status || 'CREATED').trim().toUpperCase();
  const taskType = String(shipment.currentTaskType || shipment.lastAssignedTaskType || '').trim().toUpperCase();
  const cat = String(category || 'GENERAL_INQUIRY').trim().toUpperCase();

  if (status === 'RETURN_COMPLETED' || status === 'RETURNED') {
    const code = originCode || curCode || hqCode;
    const name = originName || curName || hqName;
    const isHqFallback = code === hqCode && !originCode && !curCode;
    return {
      assignedHubCode: code,
      assignedHubName: name,
      custodyStage: 'RETURNED',
      routingBasis: isHqFallback ? 'HQ_CSKH_TRIAGE' : 'ORIGIN_RETURN_UNIT',
      routingReason: isHqFallback
        ? `Đơn hàng đã hoàn (${status}) nhưng thiếu mã bưu cục; chuyển ${name} (${code}) rà soát.`
        : `Đơn hàng đã chuyển hoàn về Bưu cục gốc ${name} (${code}).`,
    };
  }

  if (status === 'RETURN_STARTED' || status === 'RETURNING') {
    const code = curCode || destCode || originCode || hqCode;
    const name = curName || destName || originName || hqName;
    const isHqFallback = code === hqCode && !curCode && !destCode && !originCode;
    return {
      assignedHubCode: code,
      assignedHubName: name,
      custodyStage: 'RETURN_IN_PROGRESS',
      routingBasis: isHqFallback ? 'HQ_CSKH_TRIAGE' : 'LAST_CUSTODY_HUB',
      routingReason: isHqFallback
        ? `Đơn hàng đang chuyển hoàn (${status}) nhưng thiếu mã Hub giữ hàng; chuyển ${name} (${code}) điều phối.`
        : `Đơn hàng đang chuyển hoàn; Hub giữ gần nhất ${name} (${code}) chịu trách nhiệm.`,
    };
  }

  if (status === 'CREATED' || status === 'UPDATED' || status === 'PENDING' || status === 'PICKUP_ASSIGNED' || status === 'PICKING_UP' || (status === 'TASK_ASSIGNED' && taskType !== 'DELIVERY')) {
    const code = originCode || curCode || hqCode;
    const name = originName || curName || hqName;
    const isHqFallback = code === hqCode && !originCode && !curCode;
    return {
      assignedHubCode: code,
      assignedHubName: name,
      custodyStage: 'PRE_PICKUP',
      routingBasis: isHqFallback ? 'HQ_CSKH_TRIAGE' : originCode ? 'ORIGIN_PICKUP_UNIT' : 'LAST_CUSTODY_HUB',
      routingReason: isHqFallback
        ? `Đơn chưa hoàn tất lấy hàng (${status}) nhưng thiếu mã bưu cục; chuyển ${name} (${code}) điều phối.`
        : `Đơn chưa hoàn tất lấy hàng (${status}); chuyển về Bưu cục lấy ${name} (${code}).`,
    };
  }

  if (DESTINATION_STATUSES.has(status) || (status === 'TASK_ASSIGNED' && taskType === 'DELIVERY') || (POST_PICKUP_STATUSES.has(status) && curCode && destCode && curCode === destCode && !TRANSIT_LINEHAUL_STATUSES.has(status))) {
    const code = destCode || curCode || hqCode;
    const name = destName || curName || hqName;
    const isHqFallback = code === hqCode && !destCode && !curCode;
    return {
      assignedHubCode: code,
      assignedHubName: name,
      custodyStage: status === 'DELIVERED' ? 'DELIVERED' : 'AT_DESTINATION_HUB',
      routingBasis: isHqFallback ? 'HQ_CSKH_TRIAGE' : 'DESTINATION_DELIVERY_UNIT',
      routingReason: isHqFallback
        ? `Đơn hàng ở chặng giao cuối (${status}) nhưng thiếu mã bưu cục phát; chuyển ${name} (${code}) điều phối.`
        : `Hàng đã đến Bưu cục phát / chặng giao cuối tại ${name} (${code}).`,
    };
  }

  if (TRANSIT_LINEHAUL_STATUSES.has(status) && cat === 'ADDRESS_CHANGE' && destCode) {
    return {
      assignedHubCode: destCode,
      assignedHubName: destName || `Bưu cục ${destCode}`,
      custodyStage: 'IN_TRANSIT_LINEHAUL',
      routingBasis: 'DESTINATION_DELIVERY_UNIT',
      routingReason: `Hàng đang trung chuyển (${status}); yêu cầu đổi địa chỉ được chuyển đón đầu về Bưu cục phát ${destName || destCode} để in lại tem khi hạ tải.`,
    };
  }

  const code = curCode || originCode || destCode || hqCode;
  const name = curName || originName || destName || hqName;
  const isHqFallback = code === hqCode && !curCode && !originCode && !destCode;
  return {
    assignedHubCode: code,
    assignedHubName: name,
    custodyStage: isHqFallback
      ? 'UNKNOWN_SHIPMENT'
      : TRANSIT_LINEHAUL_STATUSES.has(status)
        ? 'IN_TRANSIT_LINEHAUL'
        : 'AT_ORIGIN_HUB',
    routingBasis: isHqFallback ? 'HQ_CSKH_TRIAGE' : 'LAST_CUSTODY_HUB',
    routingReason: isHqFallback
      ? 'Chưa đủ thông tin định tuyến hub trên vận đơn; chuyển Trung tâm CSKH Toàn quốc (HQ) điều phối.'
      : `Hàng chưa đến Bưu cục phát (${status}); chuyển về Hub giữ/xuất quét gần nhất ${name} (${code}).`,
  };
}
