import type { ShipmentDto, ShipmentMetadata } from '../features/shipment/shipment.types';

/**
 * Palette màu đỏ cam nhẹ nhạt cho đơn Hỏa tốc 24h Nội thành trên ứng dụng Bưu tá.
 */
export const EXPRESS_PRIORITY_COLORS = {
  cardBackground: '#FFF5F2',      // Nền đỏ cam nhẹ nhạt (soft coral)
  cardBorder: '#FDBA9F',          // Viền đỏ cam pastel
  cardLeftAccent: '#EA580C',      // Thanh nhấn ưu tiên bên trái
  badgeBackground: '#FFEDD5',     // Nền badge cờ Hỏa tốc
  badgeBorder: '#FB923C',         // Viền badge
  badgeText: '#C2410C',           // Chữ đỏ cam đậm dễ đọc
  rowBackground: '#FFF7F4',       // Nền dòng đơn trong chế độ nhóm khách
  rowBorder: '#FDBA9F',
} as const;

function readPath(metadata: ShipmentMetadata | null | undefined, path: string): unknown {
  if (!metadata || typeof metadata !== 'object') return null;
  const keys = path.split('.');
  let curr: unknown = metadata;
  for (const key of keys) {
    if (!curr || typeof curr !== 'object' || !(key in curr)) return null;
    curr = (curr as Record<string, unknown>)[key];
  }
  return curr;
}

function readString(metadata: ShipmentMetadata | null | undefined, paths: string[]): string | null {
  for (const p of paths) {
    const val = readPath(metadata, p);
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

/**
 * Xác định đơn hàng có thuộc nhóm Hỏa tốc 24h Nội thành cần gắn cờ ưu tiên đỏ cam hay không.
 */
export function isExpress24hOrder(input: {
  shipment?: ShipmentDto | null;
  metadata?: ShipmentMetadata | null;
  serviceType?: string | null;
  taskNote?: string | null;
}): boolean {
  const metadata = input.metadata ?? input.shipment?.metadata ?? null;

  const boolFlag =
    readPath(metadata, 'isExpress') ??
    readPath(metadata, 'expressPriority') ??
    readPath(metadata, 'isUrgent');
  if (boolFlag === true) return true;

  const resolvedService =
    input.serviceType ??
    readString(metadata, [
      'serviceType',
      'service.type',
      'pricing.serviceType',
      'serviceCode',
      'priority',
    ]) ??
    '';

  const normalizedService = resolvedService
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase();

  if (
    /\b(?:EXPRESS|HOA_TOC|HOA TOC|SAME_DAY|SAMEDAY|FAST|INSTANT|PRIORITY|URGENT|24H)\b/.test(
      normalizedService,
    )
  ) {
    return true;
  }

  const normalizedNote = (input.taskNote ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase();

  if (/\b(?:HOA TOC|HOA_TOC|EXPRESS 24H|GIAO HOA TOC)\b/.test(normalizedNote)) {
    return true;
  }

  return false;
}

export function formatServiceTypeVi(rawServiceType?: string | null, isExpress?: boolean): string {
  if (isExpress) return 'Hỏa tốc 24h (Nội thành)';
  const val = (rawServiceType ?? '').trim().toUpperCase();
  if (!val || val === 'N/A' || val === 'STANDARD') return 'Tiêu chuẩn (Đường bộ)';
  return rawServiceType ?? 'Tiêu chuẩn (Đường bộ)';
}
