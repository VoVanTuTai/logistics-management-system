/**
 * Standardized Transit SLA & Real-Calendar Delivery ETA Calculator (100% Road / Linehaul Network).
 *
 * Aligns 100% with Nexus Logistics SLA (`docs/knowledge-base/08-transit-time-and-network-sla.md`):
 * - Network operates 100% by road (Courier motorcycles + Regional feeder trucks + Linehaul trunk trucks — NO air freight).
 * - Hỏa tốc 24h (Express / Same-day): ONLY applies to Intra-province / Inner-city routes (<= 24h, flagged light red-orange on Courier Mobile).
 * - Intra-province Standard: 1 business day (24-36h)
 * - Same-region inter-province (Liên tỉnh cùng vùng < 300km): 1-2 business days (24-36h, feeder truck)
 * - North-South main trunk (Hà Nội <-> TP.HCM): 2-3 business days (48-72h, Linehaul truck)
 * - Central trunk (HN/HCM <-> Đà Nẵng): 2 business days (36-48h, Linehaul truck)
 * - Cross-region far / Remote islands (Liên miền xa / Huyện đảo): 3-4 business days (72-96h)
 *
 * Rules:
 * 1. Always anchors relative terms ("hôm nay", "ngày mai") and calendar dates to REAL Vietnam time (UTC+7).
 * 2. Never outputs an ETA date in the past.
 * 3. Transit SLA starts when the shipment is actually picked up (PICKED_UP). If an order is stuck
 *    unpicked (CREATED / TASK_ASSIGNED) or overdue relative to its SLA, transparently alerts the customer
 *    and computes realistic dates from today.
 * 4. Standard service excludes Sundays when adding business days.
 */

export type VietnamRegion = 'NORTH' | 'CENTRAL' | 'SOUTH';

export type TransitRouteZone =
  | 'INTRA_PROVINCE'
  | 'SAME_REGION_INTERPROVINCE'
  | 'NORTH_SOUTH_TRUNK'
  | 'CENTRAL_TRUNK'
  | 'CROSS_REGION_FAR'
  | 'REMOTE_ISLAND';

export interface DeliveryEtaInput {
  status: string;
  serviceType?: string;
  originProvince?: string;
  originAddress?: string;
  originHubCode?: string;
  destinationProvince?: string;
  destinationAddress?: string;
  destinationHubCode?: string;
  createdAt?: string | Date;
  lastEventAt?: string | Date;
  pickedUpAt?: string | Date;
  now?: Date;
}

export interface DeliveryEtaResult {
  routeZone: TransitRouteZone;
  routeLabel: string;
  originProvinceLabel: string;
  destinationProvinceLabel: string;
  slaMinDays: number;
  slaMaxDays: number;
  isStalled: boolean;
  stalledDays: number;
  etaStartDateVi?: string;
  etaEndDateVi?: string;
  estimatedDelivery: string;
}

const HUB_PREFIX_TO_PROVINCE: Record<string, string> = {
  '001': 'Hà Nội',
  '002': 'Hà Giang',
  '004': 'Cao Bằng',
  '006': 'Bắc Kạn',
  '008': 'Tuyên Quang',
  '010': 'Lào Cai',
  '011': 'Điện Biên',
  '012': 'Lai Châu',
  '014': 'Sơn La',
  '015': 'Yên Bái',
  '017': 'Hòa Bình',
  '019': 'Thái Nguyên',
  '020': 'Lạng Sơn',
  '022': 'Quảng Ninh',
  '024': 'Bắc Giang',
  '025': 'Phú Thọ',
  '026': 'Vĩnh Phúc',
  '027': 'Bắc Ninh',
  '030': 'Hải Dương',
  '031': 'Hải Phòng',
  '033': 'Hưng Yên',
  '034': 'Thái Bình',
  '035': 'Hà Nam',
  '036': 'Nam Định',
  '037': 'Ninh Bình',
  '038': 'Thanh Hóa',
  '040': 'Nghệ An',
  '042': 'Hà Tĩnh',
  '044': 'Quảng Bình',
  '045': 'Quảng Trị',
  '046': 'Thừa Thiên Huế',
  '048': 'Đà Nẵng',
  '049': 'Quảng Nam',
  '051': 'Quảng Ngãi',
  '052': 'Bình Định',
  '054': 'Phú Yên',
  '056': 'Khánh Hòa',
  '058': 'Ninh Thuận',
  '060': 'Bình Thuận',
  '062': 'Kon Tum',
  '064': 'Gia Lai',
  '066': 'Đắk Lắk',
  '067': 'Đắk Nông',
  '068': 'Lâm Đồng',
  '070': 'Bình Phước',
  '072': 'Tây Ninh',
  '074': 'Bình Dương',
  '075': 'Đồng Nai',
  '077': 'Bà Rịa - Vũng Tàu',
  '079': 'TP. Hồ Chí Minh',
  '080': 'Long An',
  '082': 'Tiền Giang',
  '083': 'Bến Tre',
  '084': 'Trà Vinh',
  '086': 'Vĩnh Long',
  '087': 'Đồng Tháp',
  '089': 'An Giang',
  '091': 'Kiên Giang',
  '092': 'Cần Thơ',
  '093': 'Hậu Giang',
  '094': 'Sóc Trăng',
  '095': 'Bạc Liêu',
  '096': 'Cà Mau',
};

const NORTH_PROVINCES = new Set([
  'ha noi', 'ha giang', 'cao bang', 'bac kan', 'tuyen quang', 'lao cai', 'dien bien',
  'lai chau', 'son la', 'yen bai', 'hoa binh', 'thai nguyen', 'lang son', 'quang ninh',
  'bac giang', 'phu tho', 'vinh phuc', 'bac ninh', 'hai duong', 'hai phong', 'hung yen',
  'thai binh', 'ha nam', 'nam dinh', 'ninh binh',
]);

const CENTRAL_PROVINCES = new Set([
  'thanh hoa', 'nghe an', 'ha tinh', 'quang binh', 'quang tri', 'thua thien hue', 'hue',
  'da nang', 'quang nam', 'quang ngai', 'binh dinh', 'phu yen', 'khanh hoa', 'nha trang',
  'ninh thuan', 'binh thuan', 'kon tum', 'gia lai', 'dak lak', 'dak nong', 'lam dong', 'da lat',
]);

const SOUTH_PROVINCES = new Set([
  'ho chi minh', 'tp ho chi minh', 'sai gon', 'hcm', 'tphcm',
  'binh phuoc', 'tay ninh', 'binh duong', 'dong nai', 'ba ria vung tau', 'vung tau',
  'long an', 'tien giang', 'ben tre', 'tra vinh', 'vinh long', 'dong thap', 'an giang',
  'kien giang', 'phu quoc', 'can tho', 'hau giang', 'soc trang', 'bac lieu', 'ca mau',
]);

function normalizeText(raw?: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalProvinceKey(raw?: string): string {
  const n = normalizeText(raw)
    .replace(/^(?:tp|thanh pho|tinh)\s+/i, '')
    .trim();
  if (!n) return '';
  if (n.includes('ho chi minh') || n.includes('sai gon') || n === 'hcm' || n === 'tphcm' || n === 'sg') {
    return 'ho chi minh';
  }
  if (n.includes('ha noi') || n === 'hn') return 'ha noi';
  if (n.includes('da nang') || n === 'dn') return 'da nang';
  if (n.includes('hai phong') || n === 'hp') return 'hai phong';
  if (n.includes('can tho')) return 'can tho';
  if (n.includes('vung tau') || n.includes('ba ria')) return 'ba ria vung tau';
  if (n.includes('hue')) return 'thua thien hue';
  if (n.includes('nha trang') || n.includes('khanh hoa')) return 'khanh hoa';
  if (n.includes('da lat') || n.includes('lam dong')) return 'lam dong';
  if (n.includes('bien hoa') || n.includes('dong nai')) return 'dong nai';
  if (n.includes('phu quoc') || n.includes('kien giang')) return 'kien giang';
  return n;
}

function prettyProvinceName(key: string, fallbackRaw?: string): string {
  if (!key) return fallbackRaw?.trim() || 'Không xác định';
  if (key === 'ho chi minh') return 'TP. Hồ Chí Minh';
  if (key === 'ha noi') return 'Hà Nội';
  if (key === 'da nang') return 'Đà Nẵng';
  if (key === 'hai phong') return 'Hải Phòng';
  if (key === 'can tho') return 'Cần Thơ';
  for (const label of Object.values(HUB_PREFIX_TO_PROVINCE)) {
    if (canonicalProvinceKey(label) === key) return label;
  }
  return fallbackRaw?.trim() || key;
}

function resolveProvinceFromHubCode(hubCode?: string): string | undefined {
  const code = (hubCode || '').trim().toUpperCase();
  if (!code) return undefined;
  if (code.startsWith('003S')) return 'TP. Hồ Chí Minh';
  if (code.startsWith('002C')) return 'Đà Nẵng';
  if (code.startsWith('001N')) return 'Hà Nội';
  const prefix3 = code.slice(0, 3);
  return HUB_PREFIX_TO_PROVINCE[prefix3];
}

function resolveProvinceFromAddress(address?: string): string | undefined {
  if (!address) return undefined;
  const norm = normalizeText(address);
  if (norm.includes('ho chi minh') || norm.includes('sai gon') || /\btphcm\b|\bhcm\b/.test(norm)) {
    return 'TP. Hồ Chí Minh';
  }
  if (norm.includes('ha noi')) return 'Hà Nội';
  if (norm.includes('da nang')) return 'Đà Nẵng';
  for (const label of Object.values(HUB_PREFIX_TO_PROVINCE)) {
    const key = canonicalProvinceKey(label);
    if (key && norm.includes(key)) return label;
  }
  return undefined;
}

function getRegion(provinceKey: string): VietnamRegion | undefined {
  if (!provinceKey) return undefined;
  if (NORTH_PROVINCES.has(provinceKey)) return 'NORTH';
  if (CENTRAL_PROVINCES.has(provinceKey)) return 'CENTRAL';
  if (SOUTH_PROVINCES.has(provinceKey)) return 'SOUTH';
  return undefined;
}

function toVnDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
  utcMidnightMs: number;
} {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const year = vn.getUTCFullYear();
  const month = vn.getUTCMonth() + 1;
  const day = vn.getUTCDate();
  return {
    year,
    month,
    day,
    hour: vn.getUTCHours(),
    minute: vn.getUTCMinutes(),
    weekday: vn.getUTCDay(),
    utcMidnightMs: Date.UTC(year, month - 1, day),
  };
}

export function formatVnCurrentDateTimeBanner(now = new Date()): string {
  const p = toVnDateParts(now);
  const wdNames = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const dd = String(p.day).padStart(2, '0');
  const mm = String(p.month).padStart(2, '0');
  const hh = String(p.hour).padStart(2, '0');
  const mi = String(p.minute).padStart(2, '0');
  return `${wdNames[p.weekday]}, ngày ${dd}/${mm}/${p.year} (${hh}:${mi} giờ Việt Nam)`;
}

function formatViDateFromUtcMs(utcMidnightMs: number): string {
  const d = new Date(utcMidnightMs);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatWeekdayAndDateVi(utcMidnightMs: number, todayUtcMidnightMs: number): string {
  const diffDays = Math.round((utcMidnightMs - todayUtcMidnightMs) / 86400000);
  const viDate = formatViDateFromUtcMs(utcMidnightMs);
  if (diffDays === 0) return `hôm nay (${viDate})`;
  if (diffDays === 1) return `ngày mai (${viDate})`;
  const wdNames = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const wd = wdNames[new Date(utcMidnightMs).getUTCDay()];
  return `${wd}, ${viDate}`;
}

function addBusinessDaysMs(startUtcMidnightMs: number, businessDays: number, skipSundays = true): number {
  let cursor = startUtcMidnightMs;
  let added = 0;
  while (added < businessDays) {
    cursor += 86400000;
    const dayOfWeek = new Date(cursor).getUTCDay();
    if (skipSundays && dayOfWeek === 0) {
      continue;
    }
    added++;
  }
  return cursor;
}

function parseFlexibleDate(value?: string | Date): Date | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  const raw = String(value).trim();
  if (!raw) return undefined;

  // Handle Vietnamese locale string e.g. "19:28:45 27/11/2026" or "27/11/2026, 19:28:45" or "27/11/2026"
  const viDateMatch = raw.match(/(\d{1,2})\/(\d{1,2})\/(20\d{2})/);
  if (viDateMatch) {
    const day = Number(viDateMatch[1]);
    const month = Number(viDateMatch[2]);
    const year = Number(viDateMatch[3]);
    const timeMatch = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const hh = timeMatch ? Number(timeMatch[1]) : 9;
    const mm = timeMatch ? Number(timeMatch[2]) : 0;
    const ss = timeMatch && timeMatch[3] ? Number(timeMatch[3]) : 0;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+07:00`;
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export function classifyTransitRoute(input: {
  originProvince?: string;
  originAddress?: string;
  originHubCode?: string;
  destinationProvince?: string;
  destinationAddress?: string;
  destinationHubCode?: string;
  serviceType?: string;
}): {
  routeZone: TransitRouteZone;
  routeLabel: string;
  originProvinceLabel: string;
  destinationProvinceLabel: string;
  slaMinDays: number;
  slaMaxDays: number;
  skipSundays: boolean;
} {
  const originRaw =
    input.originProvince ||
    resolveProvinceFromAddress(input.originAddress) ||
    resolveProvinceFromHubCode(input.originHubCode);
  const destRaw =
    input.destinationProvince ||
    resolveProvinceFromAddress(input.destinationAddress) ||
    resolveProvinceFromHubCode(input.destinationHubCode);

  const originKey = canonicalProvinceKey(originRaw);
  const destKey = canonicalProvinceKey(destRaw);
  const originProvinceLabel = prettyProvinceName(originKey, originRaw);
  const destinationProvinceLabel = prettyProvinceName(destKey, destRaw);

  const normDestAddr = normalizeText(`${input.destinationAddress || ''} ${destRaw || ''}`);
  const isRemoteIsland = /\b(?:phu quoc|con dao|ly son|cat hai|bach long vi|truong sa|hoang sa|huyen dao|vung sau|vung xa)\b/.test(
    normDestAddr,
  );

  const svcNorm = normalizeText(input.serviceType || 'STANDARD');
  const isExpressService = /\b(?:same day|hoa toc|express|nhanh|fast|instant)\b/.test(svcNorm);
  // Hỏa tốc 24h chỉ áp dụng Nội thành / Nội tỉnh; toàn bộ tuyến liên tỉnh vận chuyển 100% bằng xe tải Linehaul
  const isInnerCityExpress = isExpressService && Boolean(originKey && destKey && originKey === destKey);
  const skipSundays = !isInnerCityExpress;

  let routeZone: TransitRouteZone;
  let routeLabel: string;
  let slaMinDays: number;
  let slaMaxDays: number;

  if (isRemoteIsland) {
    routeZone = 'REMOTE_ISLAND';
    routeLabel = 'Tuyến Huyện đảo / Vùng sâu vùng xa (đường bộ)';
    slaMinDays = 3;
    slaMaxDays = 4;
  } else if (originKey && destKey && originKey === destKey) {
    routeZone = 'INTRA_PROVINCE';
    routeLabel = isInnerCityExpress
      ? `Hỏa tốc 24h Nội thành (${originProvinceLabel})`
      : `Nội tỉnh (${originProvinceLabel})`;
    if (isInnerCityExpress) {
      slaMinDays = 0;
      slaMaxDays = 1;
    } else {
      slaMinDays = 1;
      slaMaxDays = 1;
    }
  } else if (
    (originKey === 'ha noi' && destKey === 'ho chi minh') ||
    (originKey === 'ho chi minh' && destKey === 'ha noi')
  ) {
    routeZone = 'NORTH_SOUTH_TRUNK';
    routeLabel = `Trục chính Bắc - Nam đường bộ Linehaul (${originProvinceLabel} → ${destinationProvinceLabel})`;
    slaMinDays = 2;
    slaMaxDays = 3;
  } else if (
    (originKey === 'da nang' && (destKey === 'ha noi' || destKey === 'ho chi minh')) ||
    (destKey === 'da nang' && (originKey === 'ha noi' || originKey === 'ho chi minh'))
  ) {
    routeZone = 'CENTRAL_TRUNK';
    routeLabel = `Tuyến trục Miền Trung đường bộ Linehaul (${originProvinceLabel} → ${destinationProvinceLabel})`;
    slaMinDays = 2;
    slaMaxDays = 2;
  } else {
    const originRegion = getRegion(originKey);
    const destRegion = getRegion(destKey);
    if (originRegion && destRegion && originRegion === destRegion) {
      routeZone = 'SAME_REGION_INTERPROVINCE';
      routeLabel = `Liên tỉnh cùng vùng đường bộ (${originProvinceLabel} → ${destinationProvinceLabel})`;
      slaMinDays = 1;
      slaMaxDays = 2;
    } else if (originRegion && destRegion && originRegion !== destRegion) {
      routeZone = 'CROSS_REGION_FAR';
      routeLabel = `Liên miền xa đường bộ (${originProvinceLabel} → ${destinationProvinceLabel})`;
      slaMinDays = 3;
      slaMaxDays = 4;
    } else {
      routeZone = 'SAME_REGION_INTERPROVINCE';
      routeLabel = 'Liên tỉnh tiêu chuẩn đường bộ';
      slaMinDays = 2;
      slaMaxDays = 3;
    }
  }

  return {
    routeZone,
    routeLabel,
    originProvinceLabel,
    destinationProvinceLabel,
    slaMinDays,
    slaMaxDays,
    skipSundays,
  };
}

export function calculateDeliveryEta(input: DeliveryEtaInput): DeliveryEtaResult {
  const now = input.now || new Date();
  const vnNow = toVnDateParts(now);
  const status = (input.status || '').trim().toUpperCase();
  const route = classifyTransitRoute(input);

  const createdDate = parseFlexibleDate(input.createdAt);
  const lastEventDate = parseFlexibleDate(input.lastEventAt) || createdDate;
  const pickedUpDate = parseFlexibleDate(input.pickedUpAt);

  const daysSinceLastEvent = lastEventDate
    ? Math.max(0, Math.floor((vnNow.utcMidnightMs - toVnDateParts(lastEventDate).utcMidnightMs) / 86400000))
    : 0;

  const formatSlaRange = (minD: number, maxD: number) =>
    minD === 0 && maxD <= 1
      ? 'trong ngày / tối đa 24 giờ'
      : minD === maxD
      ? `${minD} ngày làm việc`
      : `${minD}–${maxD} ngày làm việc`;

  const formatDateRange = (startMs: number, endMs: number) => {
    const s = formatWeekdayAndDateVi(startMs, vnNow.utcMidnightMs);
    const e = formatWeekdayAndDateVi(endMs, vnNow.utcMidnightMs);
    return startMs === endMs ? s : `từ ${s} đến ${e}`;
  };

  // Terminal statuses
  if (status === 'DELIVERED') {
    return {
      ...route,
      isStalled: false,
      stalledDays: 0,
      estimatedDelivery: 'Đơn hàng đã giao thành công',
    };
  }
  if (status === 'CANCELLED') {
    return {
      ...route,
      isStalled: false,
      stalledDays: 0,
      estimatedDelivery: 'Đơn hàng đã hủy',
    };
  }
  if (status === 'RETURNED' || status === 'RETURN_COMPLETED') {
    return {
      ...route,
      isStalled: false,
      stalledDays: 0,
      estimatedDelivery: 'Đơn hàng đã chuyển hoàn về người gửi',
    };
  }

  // Stage 5: Out for delivery
  if (status === 'OUT_FOR_DELIVERY' || status === 'DELIVERING') {
    const startMs = vnNow.hour < 18 ? vnNow.utcMidnightMs : addBusinessDaysMs(vnNow.utcMidnightMs, 1, route.skipSundays);
    return {
      ...route,
      isStalled: daysSinceLastEvent >= 2,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(startMs),
      estimatedDelivery:
        vnNow.hour < 18
          ? `Dự kiến trong ${formatWeekdayAndDateVi(startMs, vnNow.utcMidnightMs)} (trước 18:00)`
          : `Dự kiến cuối ngày hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}) hoặc sáng ${formatWeekdayAndDateVi(startMs, vnNow.utcMidnightMs)}`,
    };
  }

  // Stage 4: Arrived at destination hub
  if (status === 'RECEIVED_DESTINATION_HUB') {
    const startMs = vnNow.hour < 15 ? vnNow.utcMidnightMs : addBusinessDaysMs(vnNow.utcMidnightMs, 1, route.skipSundays);
    const endMs = addBusinessDaysMs(vnNow.utcMidnightMs, 1, route.skipSundays);
    return {
      ...route,
      isStalled: daysSinceLastEvent >= 2,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(endMs),
      estimatedDelivery: `Đơn đã tới bưu cục phát — dự kiến giao ${formatDateRange(startMs, endMs)}`,
    };
  }

  // Stage 6: Failed delivery / waiting redelivery
  if (status === 'FAILED_ATTEMPT' || status === 'STORED_FOR_REDELIVERY' || status === 'DELIVERY_FAILED') {
    const nextMs = addBusinessDaysMs(vnNow.utcMidnightMs, 1, route.skipSundays);
    return {
      ...route,
      isStalled: daysSinceLastEvent >= 3,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(nextMs),
      etaEndDateVi: formatViDateFromUtcMs(nextMs),
      estimatedDelivery: `Chờ phát lại vào ${formatWeekdayAndDateVi(nextMs, vnNow.utcMidnightMs)} hoặc theo lịch hẹn của người nhận (lưu kho miễn phí tối đa 05 ngày)`,
    };
  }

  // Stage 7: Returning
  if (status === 'RETURNING') {
    const startMs = addBusinessDaysMs(vnNow.utcMidnightMs, Math.max(1, route.slaMinDays), route.skipSundays);
    const endMs = addBusinessDaysMs(vnNow.utcMidnightMs, Math.max(1, route.slaMaxDays), route.skipSundays);
    return {
      ...route,
      isStalled: daysSinceLastEvent >= 3,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(endMs),
      estimatedDelivery: `Đang chuyển hoàn về người gửi — dự kiến hoàn về ${formatDateRange(startMs, endMs)} (${route.routeLabel})`,
    };
  }

  // Stage 1: Pre-pickup (CREATED / TASK_ASSIGNED / PICKUP_ASSIGNED / PICKING_UP)
  const prePickupStatuses = new Set(['CREATED', 'PENDING', 'READY_TO_SHIP', 'TASK_ASSIGNED', 'PICKUP_ASSIGNED', 'PICKING_UP']);
  if (prePickupStatuses.has(status)) {
    // Theo lịch xe gom nội vùng (chuyến cuối 19:00), nếu đã qua 19:00 thì tính ngày xuất phát từ ngày làm việc kế tiếp
    const baseMs = vnNow.hour < 19 ? vnNow.utcMidnightMs : addBusinessDaysMs(vnNow.utcMidnightMs, 1, route.skipSundays);
    const startMs = route.slaMinDays === 0 ? baseMs : addBusinessDaysMs(baseMs, route.slaMinDays, route.skipSundays);
    const endMs = route.slaMaxDays === 0 ? baseMs : addBusinessDaysMs(baseMs, route.slaMaxDays, route.skipSundays);
    const isStalled = daysSinceLastEvent >= 2;
    const lastDateStr = lastEventDate ? formatViDateFromUtcMs(toVnDateParts(lastEventDate).utcMidnightMs) : '';

    const slaText = `${route.routeLabel}, toàn trình chuẩn ${formatSlaRange(route.slaMinDays, route.slaMaxDays)} kể từ lúc bưu tá quét lấy hàng thành công`;
    const estimatedDelivery = isStalled
      ? `Chưa có ngày giao cố định vì đơn vẫn chưa được quét lấy hàng (đã quá ${daysSinceLastEvent} ngày kể từ ${lastDateStr} — nên kiểm tra/thúc đẩy lấy hàng với bưu cục gốc hoặc CSKH). Tính từ hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}) theo quy chuẩn ${slaText}, nếu bưu tá lấy hàng trong hôm nay thì dự kiến giao ${formatDateRange(startMs, endMs)}.`
      : `Tính từ hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}), dự kiến giao ${formatDateRange(startMs, endMs)} (${slaText}).`;

    return {
      ...route,
      isStalled,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(endMs),
      estimatedDelivery,
    };
  }

  // Stage 2 & 3: In-network transit (PICKED_UP, RECEIVED_ORIGIN_HUB, SORTING, LINEHAUL_DISPATCH, IN_TRANSIT)
  const isInLinehaul = status === 'LINEHAUL_DISPATCH' || status === 'IN_TRANSIT';
  const anchorDate = pickedUpDate || lastEventDate || now;
  const anchorMs = toVnDateParts(anchorDate).utcMidnightMs;
  const nominalStartMs = route.slaMinDays === 0 ? anchorMs : addBusinessDaysMs(anchorMs, route.slaMinDays, route.skipSundays);
  const nominalEndMs = route.slaMaxDays === 0 ? anchorMs : addBusinessDaysMs(anchorMs, route.slaMaxDays, route.skipSundays);

  // If the nominal SLA window is already in the past -> order is overdue! Compute realistic remaining ETA from today.
  if (nominalEndMs < vnNow.utcMidnightMs) {
    const overdueDays = Math.max(1, Math.floor((vnNow.utcMidnightMs - nominalEndMs) / 86400000));
    const remainMin = isInLinehaul ? 1 : Math.max(1, route.slaMinDays);
    const remainMax = isInLinehaul ? Math.max(1, route.slaMaxDays - 1) : Math.max(1, route.slaMaxDays);
    const startMs = addBusinessDaysMs(vnNow.utcMidnightMs, remainMin, route.skipSundays);
    const endMs = addBusinessDaysMs(vnNow.utcMidnightMs, remainMax, route.skipSundays);

    return {
      ...route,
      isStalled: true,
      stalledDays: Math.max(daysSinceLastEvent, overdueDays),
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(endMs),
      estimatedDelivery: `Đơn hàng đang chậm so với toàn trình cam kết (${route.routeLabel}: ${formatSlaRange(route.slaMinDays, route.slaMaxDays)}, đã quá hạn khoảng ${overdueDays} ngày). Tính từ hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}) theo chặng trung chuyển còn lại, dự kiến giao ${formatDateRange(startMs, endMs)} (anh/chị có thể liên hệ CSKH kiểm tra tiến độ).`,
    };
  }

  // For active Linehaul / In-transit shipments without a past pickup date, compute remaining days from today
  if (isInLinehaul && !pickedUpDate) {
    const remainMin = Math.max(1, route.slaMinDays - 1);
    const remainMax = Math.max(1, route.slaMaxDays - 1);
    const startMs = addBusinessDaysMs(vnNow.utcMidnightMs, remainMin, route.skipSundays);
    const endMs = addBusinessDaysMs(vnNow.utcMidnightMs, remainMax, route.skipSundays);
    return {
      ...route,
      isStalled: daysSinceLastEvent >= 3,
      stalledDays: daysSinceLastEvent,
      etaStartDateVi: formatViDateFromUtcMs(startMs),
      etaEndDateVi: formatViDateFromUtcMs(endMs),
      estimatedDelivery: `Đơn đang trung chuyển trên tuyến ${route.routeLabel}. Tính từ hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}), dự kiến giao ${formatDateRange(startMs, endMs)} (toàn trình chuẩn ${formatSlaRange(route.slaMinDays, route.slaMaxDays)}).`,
    };
  }

  const effectiveStartMs = Math.max(vnNow.utcMidnightMs, nominalStartMs);
  const effectiveEndMs = Math.max(effectiveStartMs, nominalEndMs);

  return {
    ...route,
    isStalled: daysSinceLastEvent >= 3,
    stalledDays: daysSinceLastEvent,
    etaStartDateVi: formatViDateFromUtcMs(effectiveStartMs),
    etaEndDateVi: formatViDateFromUtcMs(effectiveEndMs),
    estimatedDelivery: `Tính từ hôm nay (${formatViDateFromUtcMs(vnNow.utcMidnightMs)}), dự kiến giao ${formatDateRange(effectiveStartMs, effectiveEndMs)} (${route.routeLabel}, toàn trình chuẩn ${formatSlaRange(route.slaMinDays, route.slaMaxDays)}).`,
  };
}
