import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ScopeLevel =
  | 'NATIONWIDE'
  | 'REGION_NORTH'
  | 'REGION_CENTRAL'
  | 'REGION_SOUTH'
  | 'PROVINCE'
  | 'HUB';

export type OpsTier = 'HQ' | 'REGION' | 'PROVINCE' | 'WARD';

export interface OpsTierMeta {
  tier: OpsTier;
  label: string;
  badgeLabel: string;
  badgeColor: string;
  icon: string;
  description: string;
}

export interface ScopeOption {
  key: ScopeLevel;
  label: string;
  badge: string;
  icon: string;
}

export const SCOPE_OPTIONS: ScopeOption[] = [
  {
    key: 'NATIONWIDE',
    label: 'Toàn Quốc (HQ Ops)',
    badge: 'HQ MASTER',
    icon: 'public',
  },
  {
    key: 'REGION_NORTH',
    label: 'Khu Vực Miền Bắc (Zone 1)',
    badge: 'MIỀN BẮC',
    icon: 'map',
  },
  {
    key: 'REGION_CENTRAL',
    label: 'Khu Vực Miền Trung (Zone 2)',
    badge: 'MIỀN TRUNG',
    icon: 'map',
  },
  {
    key: 'REGION_SOUTH',
    label: 'Khu Vực Miền Nam (Zone 3)',
    badge: 'MIỀN NAM',
    icon: 'map',
  },
  {
    key: 'PROVINCE',
    label: 'Khu Vực Toàn Tỉnh / Thành Phố',
    badge: 'TỈNH / TP',
    icon: 'location_city',
  },
  {
    key: 'HUB',
    label: 'Bưu Cục Cơ Sở (Xã / Phường)',
    badge: 'BƯU CỤC',
    icon: 'hub',
  },
];

export type OpsRegion = 'NORTH' | 'CENTRAL' | 'SOUTH';

export interface OpsHubMetadata {
  code?: string | null;
  name?: string | null;
  level?: number | null;
  zoneCode?: string | null;
  province?: string | null;
  district?: string | null;
  ward?: string | null;
  address?: string | null;
}

function parseEightDigitOpsCode(username: string): number | null {
  return /^\d{8}$/.test(username) ? Number(username) : null;
}

function isWardHubCode(code: string): boolean {
  return /^\d{5,}W\d+$/i.test(code.trim());
}

function isBranchHubCode(code: string): boolean {
  return /^\d{6}B\d+$/i.test(code.trim());
}

function resolveRegionFromZoneCode(zoneCode?: string | null): OpsRegion | null {
  const norm = (zoneCode ?? '').trim().toUpperCase();
  if (norm === '001' || norm === 'NORTH' || norm === 'REGION_NORTH') return 'NORTH';
  if (norm === '002' || norm === 'CENTRAL' || norm === 'REGION_CENTRAL') return 'CENTRAL';
  if (norm === '003' || norm === 'SOUTH' || norm === 'REGION_SOUTH') return 'SOUTH';
  return null;
}

function resolveRegionalHubCode(code: string): OpsRegion | null {
  const normalized = code.trim().toUpperCase();
  if (/^(?:001|001N\d+|HUB[_-]?NORTH|REGION[_-]?NORTH)$/.test(normalized)) {
    return 'NORTH';
  }
  if (/^(?:002|002C\d+|HUB[_-]?CENTRAL|REGION[_-]?CENTRAL)$/.test(normalized)) {
    return 'CENTRAL';
  }
  if (/^(?:003|003S\d+|HUB[_-]?SOUTH|REGION[_-]?SOUTH)$/.test(normalized)) {
    return 'SOUTH';
  }
  return null;
}

function extractHubDisplayProvince(hub?: OpsHubMetadata | null): string | null {
  if (!hub) return null;
  if (hub.province?.trim()) return hub.province.trim();
  if (hub.address) {
    try {
      const parsed = JSON.parse(hub.address) as { province?: string };
      if (parsed?.province?.trim()) return parsed.province.trim();
    } catch {
      // address is plain text, ignore
    }
  }
  if (hub.name?.trim()) {
    return hub.name
      .trim()
      .replace(/^(?:bưu cục|kho|chi nhánh|trung tâm khai thác)\s+/i, '')
      .trim();
  }
  return null;
}

function extractHubDisplayWard(hub?: OpsHubMetadata | null): string | null {
  if (!hub) return null;
  if (hub.ward?.trim()) return hub.ward.trim();
  if (hub.address) {
    try {
      const parsed = JSON.parse(hub.address) as { ward?: string };
      if (parsed?.ward?.trim()) return parsed.ward.trim();
    } catch {
      // address is plain text, ignore
    }
  }
  if (hub.name?.trim()) {
    return hub.name
      .trim()
      .replace(/^bưu cục\s+/i, '')
      .trim();
  }
  return null;
}

function shortAdminLabel(raw: string): string {
  return raw
    .replace(/^Thành phố\s+/i, 'TP. ')
    .replace(/^Tỉnh\s+/i, '')
    .trim();
}

export function resolveOpsRegion(
  username?: string | null,
  hubCodes: string[] = [],
  hub?: OpsHubMetadata | null,
): OpsRegion | null {
  // 1. Ưu tiên tuyệt đối zoneCode từ Masterdata DB nếu có
  const fromZone = resolveRegionFromZoneCode(hub?.zoneCode);
  if (fromZone) return fromZone;

  // 2. Fallback theo tài khoản miền chuẩn 20000001-20000006
  const normUsername = (username ?? '').trim();
  if (normUsername === '20000001' || normUsername === '20000004') return 'NORTH';
  if (normUsername === '20000002' || normUsername === '20000005') return 'CENTRAL';
  if (normUsername === '20000003' || normUsername === '20000006') return 'SOUTH';

  // 3. Fallback theo mã Hub Miền chuẩn (001N..., 002C..., 003S...)
  const allCodes = [hub?.code, ...hubCodes].filter((c): c is string => Boolean(c && c.trim()));
  for (const code of allCodes) {
    const region = resolveRegionalHubCode(code);
    if (region) return region;
  }
  return null;
}

export function resolveOpsTier(
  username?: string | null,
  roles: string[] = [],
  hubCodes: string[] = [],
  hub?: OpsHubMetadata | null,
): OpsTierMeta {
  const normUsername = (username ?? '').trim();
  const numericCode = parseEightDigitOpsCode(normUsername);

  // 1. HQ Level 0 (Role HQ/SYSTEM_ADMIN, tài khoản HQ, hoặc hub.level === 0 từ Masterdata DB)
  const isHqMaster =
    normUsername === '20000000' ||
    normUsername === '10000001' ||
    roles.includes('SYSTEM_ADMIN') ||
    roles.includes('HQ_OPS') ||
    roles.includes('HQ_MANAGER') ||
    hub?.level === 0;

  if (isHqMaster) {
    return {
      tier: 'HQ',
      label: hub?.name?.trim() || 'HQ Toàn Hệ Thống',
      badgeLabel: 'HQ MASTER',
      badgeColor: '#0284c7',
      icon: 'public',
      description: 'Giám sát vĩ mô toàn mạng lưới, radar SLA và hạm đội liên miền',
    };
  }

  // 2. Nếu có dữ liệu Hub thật từ Masterdata DB -> dùng trực tiếp hub.level (1: Miền, 2: Tỉnh/TP, 3: Phường/Xã)
  if (hub && typeof hub.level === 'number') {
    if (hub.level === 1) {
      const region = resolveOpsRegion(normUsername, hubCodes, hub) ?? 'SOUTH';
      const regionName =
        region === 'NORTH' ? 'Miền Bắc' : region === 'CENTRAL' ? 'Miền Trung' : 'Miền Nam';
      return {
        tier: 'REGION',
        label: hub.name?.trim() || `OPS ${regionName}`,
        badgeLabel: regionName.toUpperCase(),
        badgeColor: '#7c3aed',
        icon: 'map',
        description: 'Tổng hợp sản lượng, tải trọng miền để trung chuyển liên miền',
      };
    }

    if (hub.level === 2) {
      const provinceName = extractHubDisplayProvince(hub);
      const badgeText = provinceName
        ? `TỈNH · ${shortAdminLabel(provinceName).toUpperCase()}`
        : 'KHO TỈNH / TP';
      return {
        tier: 'PROVINCE',
        label: hub.name?.trim() || (provinceName ? `OPS ${provinceName}` : 'OPS Tỉnh / Thành Phố'),
        badgeLabel: badgeText,
        badgeColor: '#ea580c',
        icon: 'location_city',
        description: 'Thống kê toàn tỉnh, kiêm nhiệm bưu cục phường sở tại và chia tuyến Courier',
      };
    }

    if (hub.level >= 3) {
      const wardName = extractHubDisplayWard(hub);
      const badgeText = wardName ? wardName.toUpperCase() : 'BƯU CỤC PHƯỜNG';
      return {
        tier: 'WARD',
        label: hub.name?.trim() || (wardName ? `Bưu cục ${wardName}` : 'OPS Xã / Phường (Bưu Cục)'),
        badgeLabel: badgeText,
        badgeColor: '#10b981',
        icon: 'store',
        description: 'Khai thác bưu cục, tác nghiệp quầy và chia tuyến cho Courier',
      };
    }
  }

  // 3. Fallback khi Masterdata chưa tải xong: phân cấp chuẩn theo cấu trúc mã Hub & dải mã NV
  const hasWardHub = hubCodes.some((h) => isWardHubCode(h));
  const hasBranchHub = hubCodes.some((h) => isBranchHubCode(h));
  const detectedRegion = resolveOpsRegion(normUsername, hubCodes, hub);

  const isRegionalUsername = numericCode !== null && numericCode >= 20000001 && numericCode <= 20000006;
  const isRegionalByHub = Boolean(detectedRegion) && !hasWardHub && !hasBranchHub;

  if (isRegionalUsername || roles.includes('REGIONAL_OPS') || isRegionalByHub) {
    const region = detectedRegion ?? 'SOUTH';
    const regionName =
      region === 'NORTH' ? 'Miền Bắc' : region === 'CENTRAL' ? 'Miền Trung' : 'Miền Nam';
    return {
      tier: 'REGION',
      label: `OPS ${regionName}`,
      badgeLabel: regionName.toUpperCase(),
      badgeColor: '#7c3aed',
      icon: 'map',
      description: 'Tổng hợp sản lượng, tải trọng miền để trung chuyển liên miền',
    };
  }

  const isProvincial =
    roles.includes('PROVINCIAL_OPS') ||
    (numericCode !== null && numericCode >= 20000007 && numericCode <= 20000069) ||
    (hasBranchHub && !hasWardHub);

  if (isProvincial) {
    return {
      tier: 'PROVINCE',
      label: 'OPS Tỉnh / Thành Phố',
      badgeLabel: 'KHO TỈNH / TP',
      badgeColor: '#ea580c',
      icon: 'location_city',
      description: 'Thống kê toàn tỉnh, kiêm nhiệm bưu cục phường sở tại và chia tuyến Courier',
    };
  }

  return {
    tier: 'WARD',
    label: 'OPS Xã / Phường (Bưu Cục)',
    badgeLabel: 'BƯU CỤC PHƯỜNG',
    badgeColor: '#10b981',
    icon: 'store',
    description: 'Khai thác bưu cục, tác nghiệp quầy và chia tuyến cho Courier',
  };
}

export function resolveAllowedScopes(
  username?: string | null,
  roles: string[] = [],
  hubCodes: string[] = [],
  hub?: OpsHubMetadata | null,
): ScopeOption[] {
  const meta = resolveOpsTier(username, roles, hubCodes, hub);

  // 1. HQ -> Toàn quyền tất cả
  if (meta.tier === 'HQ') {
    return SCOPE_OPTIONS;
  }

  // 2. Miền -> Chọn miền tương ứng + Tỉnh + Hub trong miền
  if (meta.tier === 'REGION') {
    const region = resolveOpsRegion(username, hubCodes, hub) ?? 'SOUTH';
    const regionKey: ScopeLevel =
      region === 'NORTH'
        ? 'REGION_NORTH'
        : region === 'CENTRAL'
          ? 'REGION_CENTRAL'
          : 'REGION_SOUTH';

    return SCOPE_OPTIONS.filter(
      (opt) => opt.key === regionKey || opt.key === 'PROVINCE' || opt.key === 'HUB',
    );
  }

  // 3. Tỉnh -> Xem phạm vi Tỉnh + Hub bưu cục tỉnh (phường sở tại)
  if (meta.tier === 'PROVINCE') {
    return SCOPE_OPTIONS.filter((opt) => opt.key === 'PROVINCE' || opt.key === 'HUB');
  }

  // 4. Xã / Phường -> Khóa cố định duy nhất tại Hub bưu cục
  return SCOPE_OPTIONS.filter((opt) => opt.key === 'HUB');
}

interface OpsScopeState {
  scopeLevel: ScopeLevel;
  selectedProvinceCode: string | null;
  selectedProvinceName: string | null;
  selectedHubCode: string | null;
  selectedHubName: string | null;
  setScopeLevel: (level: ScopeLevel) => void;
  setSelectedProvince: (code: string | null, name?: string | null) => void;
  setSelectedHub: (code: string | null, name?: string | null) => void;
  resetToNationwide: () => void;
}

export const useOpsScopeStore = create<OpsScopeState>()(
  persist(
    (set) => ({
      scopeLevel: 'NATIONWIDE',
      selectedProvinceCode: null,
      selectedProvinceName: null,
      selectedHubCode: null,
      selectedHubName: null,
      setScopeLevel: (level) =>
        set((state) => ({
          scopeLevel: level,
          selectedHubCode: level === 'HUB' ? state.selectedHubCode : null,
          selectedHubName: level === 'HUB' ? state.selectedHubName : null,
          selectedProvinceCode: level === 'PROVINCE' ? state.selectedProvinceCode : null,
          selectedProvinceName: level === 'PROVINCE' ? state.selectedProvinceName : null,
        })),
      setSelectedProvince: (code, name = null) =>
        set({
          scopeLevel: 'PROVINCE',
          selectedProvinceCode: code,
          selectedProvinceName: name,
        }),
      setSelectedHub: (code, name = null) =>
        set({
          scopeLevel: 'HUB',
          selectedHubCode: code,
          selectedHubName: name,
        }),
      resetToNationwide: () =>
        set({
          scopeLevel: 'NATIONWIDE',
          selectedProvinceCode: null,
          selectedProvinceName: null,
          selectedHubCode: null,
          selectedHubName: null,
        }),
    }),
    {
      name: 'nexus-ops-scope-storage',
    },
  ),
);
