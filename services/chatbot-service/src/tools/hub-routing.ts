export interface RoutingHub {
  code: string;
  name: string;
  province: string;
  ward?: string;
  district?: string;
  isActive?: boolean;
}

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

export function normalizeRoutingLocation(value?: string): string {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|p\.|xa|thi tran|tt\.|quan|q\.|huyen|h\.|thi xa|tx\.)\s*/i, '')
    .replace(/\s+/g, ' ').trim();
}

function canonicalizeProvince(value?: string): string {
  const norm = normalizeRoutingLocation(value).replace(/\s*-\s*/g, ' ');
  if (!norm) return '';
  return PROVINCE_63_TO_34_ALIASES[norm] ?? norm;
}

function normalizeDistrictTokens(value?: string): string[] {
  const raw = (value || '').trim();
  if (!raw) return [];
  const tokens = new Set<string>();
  const whole = normalizeRoutingLocation(raw);
  if (whole) tokens.add(whole);
  for (const part of raw.split(/[-,/|]+/)) {
    const norm = normalizeRoutingLocation(part);
    if (norm) tokens.add(norm);
  }
  return Array.from(tokens);
}

export function parseRoutingHub(raw: any): RoutingHub {
  let address = raw.address || {};
  if (typeof address === 'string') {
    try { address = JSON.parse(address); } catch { address = {}; }
  }
  return { ...raw, province: raw.province || address.province || '',
    ward: raw.ward || address.ward, district: raw.district || address.district };
}

function isHqOrRegionalHub(code?: string): boolean {
  const normalized = (code || '').trim().toUpperCase();
  return /^\d{3}HQ\d+$/.test(normalized) || /^\d{3}[A-Z]\d{3}$/.test(normalized);
}

function isProvincialHub(code?: string): boolean {
  return /^\d{6}B\d+$/.test((code || '').trim().toUpperCase());
}

function isWardHub(hub: RoutingHub): boolean {
  const code = (hub.code || '').trim().toUpperCase();
  if (isHqOrRegionalHub(code) || isProvincialHub(code)) return false;
  return /^\d{5}W\d+$/.test(code) || Boolean(hub.ward && hub.district);
}

export function resolveRoutingHub(hubs: RoutingHub[], province: string, ward: string, district = '', explicitCode?: string): RoutingHub | undefined {
  const target = canonicalizeProvince(province);
  const active = hubs
    .filter((hub) => hub.isActive !== false && !isHqOrRegionalHub(hub.code))
    .sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  const candidates = target
    ? active.filter((hub) => canonicalizeProvince(hub.province) === target)
    : active;
  const targetWard = normalizeRoutingLocation(ward);
  const districtTokens = Array.from(
    new Set([
      ...normalizeDistrictTokens(district),
      ...normalizeDistrictTokens(ward.match(/\(([^)]+)\)/)?.[1]),
    ]),
  );
  const exactAll = candidates.filter((hub) => targetWard && normalizeRoutingLocation(hub.ward) === targetWard);
  const wardCandidates = exactAll.filter(isWardHub);
  const exactPool = wardCandidates.length > 0 ? wardCandidates : exactAll;
  const exact = exactPool.find((hub) => {
    const hubDistrict = normalizeRoutingLocation(hub.district);
    return districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict);
  });
  if (exact) return exact;
  if (wardCandidates.length === 1 && targetWard && !/^\d+$/.test(targetWard)) {
    return wardCandidates[0];
  }
  if (districtTokens.length > 0) {
    const districtHub = candidates.find((hub) => {
      if (isProvincialHub(hub.code)) return false;
      const hubDistrict = normalizeRoutingLocation(hub.district);
      return Boolean(hubDistrict) && districtTokens.includes(hubDistrict);
    });
    if (districtHub) return districtHub;
  }
  if (!target) return undefined;
  const explicitMatch = candidates.find((hub) => hub.code === explicitCode);
  if (explicitMatch) {
    const hubDistrict = normalizeRoutingLocation(explicitMatch.district);
    if (!isWardHub(explicitMatch) || districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict)) {
      return explicitMatch;
    }
  }
  return candidates.find((hub) => isProvincialHub(hub.code));
}

// Offline fallback mirrors the ward & provincial branches present in the operational catalog.
export const FALLBACK_ROUTING_HUBS: RoutingHub[] = [
  { code: '07912W001', name: 'Bưu cục Phường An Phú Đông - Quận 12', province: 'Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12' },
  { code: '07904W001', name: 'Bưu cục Phường An Nhơn - Gò Vấp', province: 'Hồ Chí Minh', ward: 'Phường An Nhơn', district: 'Quận Gò Vấp' },
  { code: '07913W001', name: 'Bưu cục Phường 13 - Tân Bình', province: 'Hồ Chí Minh', ward: 'Phường 13', district: 'Quận Tân Bình' },
  { code: '07903W001', name: 'Bưu cục Phường 13 - Quận 3', province: 'Hồ Chí Minh', ward: 'Phường 13', district: 'Quận 3' },
  { code: '07905W001', name: 'Bưu cục Phường 2 - Quận 5', province: 'Hồ Chí Minh', ward: 'Phường 2', district: 'Quận 5' },
  { code: '07901W001', name: 'Bưu cục Phường Bến Thành', province: 'Hồ Chí Minh', ward: 'Phường Bến Thành', district: 'Quận 1' },
  { code: '07901W002', name: 'Bưu cục Phường Bến Nghé', province: 'Hồ Chí Minh', ward: 'Phường Bến Nghé', district: 'Quận 1' },
  { code: '00103W001', name: 'Bưu cục Phường Dịch Vọng - Cầu Giấy', province: 'Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy' },
  { code: '00104W001', name: 'Bưu cục Phường Trung Liệt - Đống Đa', province: 'Hà Nội', ward: 'Phường Trung Liệt', district: 'Quận Đống Đa' },
  { code: '00102W001', name: 'Bưu cục Phường Kim Mã - Ba Đình', province: 'Hà Nội', ward: 'Phường Kim Mã', district: 'Quận Ba Đình' },
  { code: '00101W001', name: 'Bưu cục Phường Hàng Bài - Hoàn Kiếm', province: 'Hà Nội', ward: 'Phường Hàng Bài', district: 'Quận Hoàn Kiếm' },
  { code: '04801W001', name: 'Bưu cục Phường Thạch Thang - Hải Châu', province: 'Đà Nẵng', ward: 'Phường Thạch Thang', district: 'Quận Hải Châu' },
  { code: '04801W002', name: 'Bưu cục Phường Thanh Bình - Hải Châu', province: 'Đà Nẵng', ward: 'Phường Thanh Bình', district: 'Quận Hải Châu' },
  { code: '04802W001', name: 'Bưu cục Phường An Hải Bắc - Sơn Trà', province: 'Đà Nẵng', ward: 'Phường An Hải Bắc', district: 'Quận Sơn Trà' },
  { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Hồ Chí Minh' },
  { code: '001001B001', name: 'Bưu cục Hà Nội', province: 'Hà Nội' },
  { code: '002048B001', name: 'Bưu cục Đà Nẵng', province: 'Đà Nẵng' },
  { code: '001004B001', name: 'Bưu cục Cao Bằng', province: 'Cao Bằng' },
  { code: '001008B001', name: 'Bưu cục Tuyên Quang', province: 'Tuyên Quang' },
  { code: '001011B001', name: 'Bưu cục Điện Biên', province: 'Điện Biên' },
  { code: '001012B001', name: 'Bưu cục Lai Châu', province: 'Lai Châu' },
  { code: '001014B001', name: 'Bưu cục Sơn La', province: 'Sơn La' },
  { code: '001015B001', name: 'Bưu cục Lào Cai', province: 'Lào Cai' },
  { code: '001019B001', name: 'Bưu cục Thái Nguyên', province: 'Thái Nguyên' },
  { code: '001020B001', name: 'Bưu cục Lạng Sơn', province: 'Lạng Sơn' },
  { code: '001022B001', name: 'Bưu cục Quảng Ninh', province: 'Quảng Ninh' },
  { code: '001024B001', name: 'Bưu cục Bắc Ninh', province: 'Bắc Ninh' },
  { code: '001025B001', name: 'Bưu cục Phú Thọ', province: 'Phú Thọ' },
  { code: '001031B001', name: 'Bưu cục Hải Phòng', province: 'Hải Phòng' },
  { code: '001033B001', name: 'Bưu cục Hưng Yên', province: 'Hưng Yên' },
  { code: '001037B001', name: 'Bưu cục Ninh Bình', province: 'Ninh Bình' },
  { code: '002038B001', name: 'Bưu cục Thanh Hóa', province: 'Thanh Hóa' },
  { code: '002040B001', name: 'Bưu cục Nghệ An', province: 'Nghệ An' },
  { code: '002042B001', name: 'Bưu cục Hà Tĩnh', province: 'Hà Tĩnh' },
  { code: '002044B001', name: 'Bưu cục Quảng Trị', province: 'Quảng Trị' },
  { code: '002046B001', name: 'Bưu cục Huế', province: 'Huế' },
  { code: '002051B001', name: 'Bưu cục Quảng Ngãi', province: 'Quảng Ngãi' },
  { code: '002052B001', name: 'Bưu cục Gia Lai', province: 'Gia Lai' },
  { code: '002056B001', name: 'Bưu cục Khánh Hòa', province: 'Khánh Hòa' },
  { code: '002066B001', name: 'Bưu cục Đắk Lắk', province: 'Đắk Lắk' },
  { code: '002068B001', name: 'Bưu cục Lâm Đồng', province: 'Lâm Đồng' },
  { code: '003075B001', name: 'Bưu cục Đồng Nai', province: 'Đồng Nai' },
  { code: '003080B001', name: 'Bưu cục Tây Ninh', province: 'Tây Ninh' },
  { code: '003082B001', name: 'Bưu cục Đồng Tháp', province: 'Đồng Tháp' },
  { code: '003086B001', name: 'Bưu cục Vĩnh Long', province: 'Vĩnh Long' },
  { code: '003091B001', name: 'Bưu cục An Giang', province: 'An Giang' },
  { code: '003092B001', name: 'Bưu cục Cần Thơ', province: 'Cần Thơ' },
  { code: '003096B001', name: 'Bưu cục Cà Mau', province: 'Cà Mau' },
];
