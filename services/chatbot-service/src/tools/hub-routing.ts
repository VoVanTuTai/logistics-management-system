export interface RoutingHub {
  code: string;
  name: string;
  province: string;
  ward?: string;
  district?: string;
  isActive?: boolean;
}

export function normalizeRoutingLocation(value?: string): string {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|xa|thi tran|quan|huyen)\s*/i, '')
    .replace(/\s+/g, ' ').trim();
}

export function parseRoutingHub(raw: any): RoutingHub {
  let address = raw.address || {};
  if (typeof address === 'string') {
    try { address = JSON.parse(address); } catch { address = {}; }
  }
  return { ...raw, province: raw.province || address.province || '',
    ward: raw.ward || address.ward, district: raw.district || address.district };
}

export function resolveRoutingHub(hubs: RoutingHub[], province: string, ward: string, district = '', explicitCode?: string): RoutingHub | undefined {
  const canonicalProvince = (value: string) => /^(?:hcm|ho chi minh|sai gon)$/.test(value) ? 'ho chi minh' : value;
  const target = canonicalProvince(normalizeRoutingLocation(province));
  const active = hubs.filter((hub) => hub.isActive !== false);
  const candidates = target
    ? active.filter((hub) => canonicalProvince(normalizeRoutingLocation(hub.province)) === target)
    : active;
  const targetWard = normalizeRoutingLocation(ward);
  const targetDistrict = normalizeRoutingLocation(district || ward.match(/\(([^)]+)\)/)?.[1]);
  const exact = candidates.find((hub) => targetWard && normalizeRoutingLocation(hub.ward) === targetWard &&
    (!targetDistrict || !hub.district || normalizeRoutingLocation(hub.district) === targetDistrict));
  if (exact) return exact;
  if (!target) return undefined;
  return candidates.find((hub) => hub.code === explicitCode) ||
    candidates.find((hub) => targetDistrict && normalizeRoutingLocation(hub.district) === targetDistrict) ||
    candidates.find((hub) => /^\d{6}B\d+$/.test(hub.code));
}

// Offline fallback mirrors the ward branches already present in the operational catalog.
export const FALLBACK_ROUTING_HUBS: RoutingHub[] = [
  { code: '07912W001', name: 'Bưu cục Phường An Phú Đông - Quận 12', province: 'Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12' },
  { code: '07904W001', name: 'Bưu cục Phường An Nhơn - Gò Vấp', province: 'Hồ Chí Minh', ward: 'Phường An Nhơn', district: 'Quận Gò Vấp' },
  { code: '07913W001', name: 'Bưu cục Phường 13 - Tân Bình', province: 'Hồ Chí Minh', ward: 'Phường 13', district: 'Quận Tân Bình' },
  { code: '07901W001', name: 'Bưu cục Phường Bến Thành', province: 'Hồ Chí Minh', ward: 'Phường Bến Thành', district: 'Quận 1' },
  { code: '07901W002', name: 'Bưu cục Phường Bến Nghé', province: 'Hồ Chí Minh', ward: 'Phường Bến Nghé', district: 'Quận 1' },
  { code: '00103W001', name: 'Bưu cục Phường Dịch Vọng - Cầu Giấy', province: 'Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy' },
  { code: '00104W001', name: 'Bưu cục Phường Trung Liệt - Đống Đa', province: 'Hà Nội', ward: 'Phường Trung Liệt', district: 'Quận Đống Đa' },
  { code: '00102W001', name: 'Bưu cục Phường Kim Mã - Ba Đình', province: 'Hà Nội', ward: 'Phường Kim Mã', district: 'Quận Ba Đình' },
  { code: '00101W001', name: 'Bưu cục Phường Hàng Bài - Hoàn Kiếm', province: 'Hà Nội', ward: 'Phường Hàng Bài', district: 'Quận Hoàn Kiếm' },
  { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Hồ Chí Minh' },
  { code: '001001B001', name: 'Bưu cục Hà Nội', province: 'Hà Nội' },
  { code: '002048B001', name: 'Bưu cục Đà Nẵng', province: 'Đà Nẵng' },
];
