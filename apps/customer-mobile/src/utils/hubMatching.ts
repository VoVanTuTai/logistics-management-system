import type { HubRecord } from '../services/api/masterdata.api';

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

export function normalizeLocation(value?: string | null): string {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|p\.|xa|thi tran|tt\.|quan|q\.|huyen|h\.|thi xa|tx\.)\s*/i, '')
    .replace(/\s+/g, ' ').trim();
}

export function canonicalizeProvince(value?: string | null): string {
  const norm = normalizeLocation(value).replace(/\s*-\s*/g, ' ');
  if (!norm) return '';
  return PROVINCE_63_TO_34_ALIASES[norm] ?? norm;
}

function normalizeDistrictTokens(value?: string | null): string[] {
  const raw = (value || '').trim();
  if (!raw) return [];
  const tokens = new Set<string>();
  const whole = normalizeLocation(raw);
  if (whole) tokens.add(whole);
  for (const part of raw.split(/[-,/|]+/)) {
    const norm = normalizeLocation(part);
    if (norm) tokens.add(norm);
  }
  return Array.from(tokens);
}

function isHqOrRegionalHub(code?: string | null): boolean {
  const normalized = (code || '').trim().toUpperCase();
  return /^\d{3}HQ\d+$/.test(normalized) || /^\d{3}[A-Z]\d{3}$/.test(normalized);
}

function isProvincialHub(code?: string | null): boolean {
  return /^\d{6}B\d+$/.test((code || '').trim().toUpperCase());
}

function isWardHub(hub: HubRecord): boolean {
  const code = (hub.code || '').trim().toUpperCase();
  if (isHqOrRegionalHub(code) || isProvincialHub(code)) return false;
  return /^\d{5}W\d+$/.test(code) || Boolean(hub.ward && hub.district);
}

export function findBestHubForWard(
  ward: string, district: string,
  _coords: { latitude?: number; longitude?: number } | null,
  hubs: HubRecord[],
): HubRecord | null {
  const parsedDistrict = ward.match(/\(([^)]+)\)/)?.[1];
  const targetWard = normalizeLocation(ward);
  const districtTokens = Array.from(
    new Set([
      ...normalizeDistrictTokens(district),
      ...normalizeDistrictTokens(parsedDistrict),
    ]),
  );
  const active = hubs
    .filter((hub) => hub.isActive !== false && !isHqOrRegionalHub(hub.code))
    .sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  const exact = active.filter((hub) => targetWard && normalizeLocation(hub.ward) === targetWard);
  const wardCandidates = exact.filter(isWardHub);
  const exactPool = wardCandidates.length > 0 ? wardCandidates : exact;
  const compatible = exactPool.find((hub) => {
    const hubDistrict = normalizeLocation(hub.district);
    return districtTokens.length === 0 || !hubDistrict || districtTokens.includes(hubDistrict);
  });
  if (compatible) return compatible;
  if (wardCandidates.length === 1 && targetWard && !/^\d+$/.test(targetWard)) {
    return wardCandidates[0];
  }
  if (districtTokens.length > 0) {
    const districtHub = active.find((hub) => {
      if (isProvincialHub(hub.code)) return false;
      const hubDistrict = normalizeLocation(hub.district);
      return Boolean(hubDistrict) && districtTokens.includes(hubDistrict);
    });
    if (districtHub) return districtHub;
  }
  // A provincial fallback must not silently point to a different ward's branch.
  return active.find((hub) => isProvincialHub(hub.code)) ||
    active.find((hub) => !hub.ward && !hub.district) || null;
}

export function findHubForAddress(hubs: HubRecord[], province: string, ward: string, district = ''): HubRecord | null {
  const target = canonicalizeProvince(province);
  const candidates = hubs.filter((hub) => target && canonicalizeProvince(hub.province) === target);
  return findBestHubForWard(ward, district, null, candidates);
}
