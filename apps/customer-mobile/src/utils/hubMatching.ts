import type { HubRecord } from '../services/api/masterdata.api';

export function normalizeLocation(value?: string | null): string {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(?:thanh pho|tp\.?|tinh|phuong|xa|thi tran|quan|huyen|thi xa)\s*/i, '')
    .replace(/\s+/g, ' ').trim();
}

export function findBestHubForWard(
  ward: string, district: string,
  _coords: { latitude?: number; longitude?: number } | null,
  hubs: HubRecord[],
): HubRecord | null {
  const parsedDistrict = ward.match(/\(([^)]+)\)/)?.[1];
  const targetWard = normalizeLocation(ward);
  const targetDistrict = normalizeLocation(district || parsedDistrict);
  const active = hubs.filter((hub) => hub.isActive !== false);
  const exact = active.filter((hub) => targetWard && normalizeLocation(hub.ward) === targetWard);
  const compatible = exact.find((hub) => !targetDistrict || !hub.district || normalizeLocation(hub.district) === targetDistrict);
  if (compatible) return compatible;
  const districtHub = targetDistrict && active.find((hub) => normalizeLocation(hub.district) === targetDistrict);
  if (districtHub) return districtHub;
  // A provincial fallback must not silently point to a different ward's branch.
  return active.find((hub) => /^\d{6}B\d+$/.test(hub.code)) ||
    active.find((hub) => !hub.ward && !hub.district) || null;
}

export function findHubForAddress(hubs: HubRecord[], province: string, ward: string, district = ''): HubRecord | null {
  const target = normalizeLocation(province);
  const canonical = (value: string) => /^(?:hcm|ho chi minh|sai gon)$/.test(value) ? 'ho chi minh' : value;
  const candidates = hubs.filter((hub) => target && canonical(normalizeLocation(hub.province)) === canonical(target));
  return findBestHubForWard(ward, district, null, candidates);
}
