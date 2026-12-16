export interface CourierInfo {
  id: string;
  name: string;
  phone: string;
  hubCode: string;
  hubName: string;
  vehicleType: string;
  profileStatus: 'AVAILABLE' | 'NOT_FOUND' | 'UNAVAILABLE';
  taskId?: string;
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Contact details are accepted only from the BFF's assignment projection. */
export function resolveCourierForOrder(params: {
  courierId?: string | null;
  courierName?: string | null;
  courierPhone?: string | null;
  receiverHubCode?: string | null;
  timelineNotes?: string[];
  assignment?: unknown;
}): CourierInfo | null {
  const assignment = record(params.assignment);
  const id = text(assignment?.courierId) || text(params.courierId);
  if (!id) return null;
  const profileStatus = assignment?.profileStatus === 'AVAILABLE' ? 'AVAILABLE'
    : assignment?.profileStatus === 'NOT_FOUND' ? 'NOT_FOUND' : 'UNAVAILABLE';
  const name = profileStatus === 'AVAILABLE' ? text(assignment?.name) : '';
  const phone = profileStatus === 'AVAILABLE' ? text(assignment?.phone).replace(/[\s().-]/g, '') : '';
  return {
    id,
    name: name || 'Bưu tá ' + id,
    phone: /^\+?\d{8,15}$/.test(phone) ? phone : '',
    hubCode: text(params.receiverHubCode),
    hubName: '',
    vehicleType: '',
    profileStatus,
    taskId: text(assignment?.taskId) || undefined,
  };
}

export function formatCourierPhone(phone: string): string {
  if (phone.length === 10) return phone.slice(0, 4) + ' ' + phone.slice(4, 7) + ' ' + phone.slice(7);
  return phone;
}

export type CourierRoleType = 'PICKUP' | 'DELIVERY' | 'IN_TRANSIT' | 'UNASSIGNED';

export interface CourierResolutionResult {
  courier: CourierInfo | null;
  role: CourierRoleType;
  cardTitle: string;
  badgeLabel: string;
  badgeBg: string;
  badgeTextColor: string;
  badgeBorder: string;
  statusDescription: string;
  hubLabel: string;
  isPickup: boolean;
  isDelivery: boolean;
  isInTransit: boolean;
  isUnassigned: boolean;
}

export interface CourierContextParams {
  status?: string | null;
  courierId?: string | null;
  courierName?: string | null;
  courierPhone?: string | null;
  pickupCourierId?: string | null;
  deliveryCourierId?: string | null;
  currentTaskType?: string | null;
  senderHubCode?: string | null;
  receiverHubCode?: string | null;
  currentHubCode?: string | null;
  timelineNotes?: string[];
  assignments?: unknown;
}

export function resolveCourierContextForOrder(params: CourierContextParams): CourierResolutionResult {
  const status = text(params.status).toUpperCase();
  const taskType = text(params.currentTaskType).toUpperCase();
  const assignments = record(params.assignments);
  const authoritative = assignments?.status === 'AVAILABLE';
  const pickup = record(assignments?.pickup);
  const delivery = record(assignments?.delivery);
  const deliveryPhase = ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERING', 'DELIVERED', 'COMPLETED', 'DELIVERY_SUCCESS', 'DELIVERY_FAILED', 'NDR_CREATED'].includes(status)
    || (authoritative ? delivery?.taskStatus === 'ASSIGNED' : taskType === 'DELIVERY');
  const transitPhase = ['PICKUP_COMPLETED', 'PICKED_UP', 'MANIFEST_SEALED', 'MANIFEST_RECEIVED', 'MANIFEST_UNSEALED', 'SCAN_OUTBOUND', 'SEND_GOODS', 'IN_TRANSIT', 'INBOUND_AT_HUB', 'ARRIVED_HUB', 'SCAN_INBOUND', 'INVENTORY_CHECK'].includes(status);
  const role = deliveryPhase ? 'DELIVERY' : 'PICKUP';
  const hubLabel = text(role === 'PICKUP' ? params.senderHubCode : params.receiverHubCode);
  const base: CourierResolutionResult = {
    courier: null,
    role: 'UNASSIGNED',
    cardTitle: deliveryPhase ? 'Thông tin bưu tá giao hàng' : 'Chờ điều phối lấy hàng',
    badgeLabel: deliveryPhase ? 'Chưa có thông tin phân công' : 'Chờ phân công',
    badgeBg: '#F1F5F9', badgeTextColor: '#475569', badgeBorder: '#CBD5E1',
    statusDescription: deliveryPhase ? 'Chưa có thông tin phân công bưu tá giao hàng cho đơn này.' : 'Đang chờ phân công bưu tá lấy hàng.',
    hubLabel,
    isPickup: false, isDelivery: false, isInTransit: false, isUnassigned: true,
  };
  if (['CANCELLED', 'RETURNED', 'RETURN_STARTED', 'RETURN_COMPLETED', 'RETURNING'].includes(status)) {
    return { ...base, cardTitle: 'Thông tin bưu tá', badgeLabel: 'Không có phân công hiện tại', statusDescription: 'Không có bưu tá lấy hoặc giao hàng phụ trách ở trạng thái này.' };
  }
  if (!deliveryPhase && transitPhase) {
    return {
      ...base, role: 'IN_TRANSIT', cardTitle: 'Vận chuyển trung chuyển', badgeLabel: 'Đang chuyển Hub',
      badgeBg: '#EFF6FF', badgeTextColor: '#1D4ED8', badgeBorder: '#BFDBFE',
      statusDescription: 'Kiện hàng đang luân chuyển trên mạng lưới. Thông tin bưu tá giao hàng sẽ hiển thị khi có phân công.',
      hubLabel: text(params.currentHubCode) || text(params.receiverHubCode) || 'Bưu cục trung chuyển',
      isInTransit: true, isUnassigned: false,
    };
  }
  if (assignments && !authoritative) {
    return { ...base, badgeLabel: 'Chưa tải được phân công', statusDescription: 'Chưa tải được thông tin bưu tá. Vui lòng làm mới để thử lại.' };
  }
  const assignment = role === 'DELIVERY' ? delivery : pickup;
  // Legacy responses may provide an ID during rollout, but never a fabricated name or phone.
  const legacyId = role === 'DELIVERY'
    ? params.deliveryCourierId || (taskType === 'DELIVERY' ? params.courierId : null)
    : params.pickupCourierId || (taskType !== 'DELIVERY' ? params.courierId : null);
  const courier = resolveCourierForOrder({
    assignment: authoritative ? assignment : null,
    courierId: authoritative ? null : legacyId,
    receiverHubCode: hubLabel,
  });
  if (!courier) return base;
  const missingProfile = courier.profileStatus !== 'AVAILABLE' || courier.name === 'Bưu tá ' + courier.id;
  return {
    ...base, courier, role,
    cardTitle: role === 'PICKUP' ? 'Bưu tá gom lấy hàng' : 'Bưu tá phát hàng phụ trách',
    badgeLabel: role === 'PICKUP' ? 'Bưu tá lấy hàng' : 'Bưu tá phát hàng',
    badgeBg: role === 'PICKUP' ? '#FEF3C7' : '#ECFDF5',
    badgeTextColor: role === 'PICKUP' ? '#92400E' : '#065F46',
    badgeBorder: role === 'PICKUP' ? '#FDE68A' : '#A7F3D0',
    statusDescription: missingProfile ? 'Chưa tải được hồ sơ bưu tá. Vui lòng làm mới để thử lại.'
      : role === 'PICKUP' ? 'Bưu tá phụ trách lấy hàng tại địa chỉ người gửi.' : 'Bưu tá phụ trách giao hàng đến người nhận.',
    isPickup: role === 'PICKUP', isDelivery: role === 'DELIVERY', isUnassigned: false,
  };
}

export function resolveCourierFromShipment(status: string, metadata: unknown, assignments?: unknown): CourierResolutionResult {
  const meta = record(metadata) || {};
  const sender = record(meta.sender);
  const receiver = record(meta.receiver);
  return resolveCourierContextForOrder({
    status,
    assignments,
    courierId: text(meta.courierId) || text(meta.assignedCourier) || text(meta.assignedCourierId),
    pickupCourierId: text(meta.pickupCourierId), deliveryCourierId: text(meta.deliveryCourierId),
    currentTaskType: text(meta.currentTaskType),
    senderHubCode: text(sender?.hubCode) || text(meta.senderHubCode) || text(meta.originHubCode),
    receiverHubCode: text(receiver?.hubCode) || text(meta.receiverHubCode) || text(meta.destinationHubCode),
    currentHubCode: text(meta.currentHubCode),
  });
}
