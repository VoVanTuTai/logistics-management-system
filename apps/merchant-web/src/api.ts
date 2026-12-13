import type {
  CreateShipmentForm,
  PricingQuoteResponse,
  ShipmentResponse,
  ShipmentRow,
} from './types';

export const gatewayBaseUrl = import.meta.env.VITE_GATEWAY_BFF_URL ?? '';

interface ApiErrorPayload {
  message?: string | string[];
}

export function parseStorage<T>(value: string | null, fallback: T): T {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return fallback;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return '-';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}

export function toInputDate(value: Date): string {
  const year = value.getFullYear();
  const month = `${value.getMonth() + 1}`.padStart(2, '0');
  const day = `${value.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isToday(value: string): boolean {
  const date = new Date(value);
  const now = new Date();

  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function parseApiError(payload: unknown, status: number): string {
  if (typeof payload === 'string' && payload.trim()) {
    return payload;
  }

  const maybePayload = payload as ApiErrorPayload | null;

  if (Array.isArray(maybePayload?.message)) {
    return maybePayload.message.join(', ');
  }

  if (typeof maybePayload?.message === 'string') {
    return maybePayload.message;
  }

  return `Request failed (${status})`;
}

function resolveApiUrl(path: string): string {
  if (typeof window !== 'undefined') {
    if (window.location.hostname === 'merchant.nexus-ex.site') {
      return path;
    }
    if (window.location.protocol === 'https:' && gatewayBaseUrl.startsWith('http://')) {
      return path;
    }
  }

  if (!gatewayBaseUrl) {
    return path;
  }

  const normalizedBase = gatewayBaseUrl.endsWith('/')
    ? gatewayBaseUrl.slice(0, -1)
    : gatewayBaseUrl;
  return `${normalizedBase}${path}`;
}

export async function request<T>(
  path: string,
  options: RequestInit,
  accessToken?: string,
): Promise<T> {
  const headers = new Headers(options.headers ?? {});

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const response = await fetch(resolveApiUrl(path), {
    ...options,
    headers,
  });
  const text = await response.text();
  let payload: unknown = null;

  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const errorMessage = parseApiError(payload, response.status);
    if (
      response.status === 401 &&
      accessToken &&
      typeof window !== 'undefined' &&
      !path.includes('/auth/login')
    ) {
      window.dispatchEvent(
        new CustomEvent('nexus:merchant-unauthorized', {
          detail: { message: errorMessage },
        }),
      );
    }
    throw new Error(errorMessage);
  }

  return payload as T;
}

export function randomCodeSegment(size: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let value = '';

  for (let index = 0; index < size; index += 1) {
    value += chars[Math.floor(Math.random() * chars.length)];
  }

  return value;
}

export function generatePickupCode(): string {
  const date = new Date();
  const datePart = `${date.getFullYear().toString().slice(-2)}${`${date.getMonth() + 1}`.padStart(2, '0')}${`${date.getDate()}`.padStart(2, '0')}`;
  return `PU${datePart}${randomCodeSegment(4)}`;
}

export function generateLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

export function computeEstimatedFee(form: CreateShipmentForm): number {
  const serviceBase = {
    STANDARD: 18000,
    EXPRESS: 28000,
    SAME_DAY: 42000,
  }[form.serviceType];

  const weightKg = Math.max(asNumber(form.weightKg, 0), 0);
  const length = Math.max(asNumber(form.lengthCm, 0), 0);
  const width = Math.max(asNumber(form.widthCm, 0), 0);
  const height = Math.max(asNumber(form.heightCm, 0), 0);

  const weightFee = weightKg * 4500;
  const volumetricWeight = (length * width * height) / 6000;
  const volumeFee = volumetricWeight * 3200;

  return Math.round(serviceBase + weightFee + volumeFee);
}

export function buildShipmentMetadata(
  form: CreateShipmentForm,
  estimatedFee: number,
  createdBy?: {
    username?: string | null;
    userId?: string | null;
  },
  pricingQuote?: PricingQuoteResponse | null,
): Record<string, unknown> {
  const normalizedCreatedByUsername = createdBy?.username?.trim().toUpperCase() ?? null;
  const normalizedCreatedByUserId = createdBy?.userId?.trim().toUpperCase() ?? null;

  const metadata: Record<string, unknown> = {
    createdBy: {
      username: normalizedCreatedByUsername,
      userId: normalizedCreatedByUserId,
    },
    createdByUsername: normalizedCreatedByUsername,
    createdByUserId: normalizedCreatedByUserId,
    sender: {
      name: form.senderName.trim() || null,
      phone: form.senderPhone.trim() || null,
      address: form.senderAddress.trim() || null,
      addressDetail: form.senderAddressDetail.trim() || null,
      province: form.senderProvince.trim() || null,
      ward: form.senderWard.trim() || null,
      hubCode: form.senderHubCode.trim() || null,
      latitude: form.senderLatitude,
      longitude: form.senderLongitude,
      coordinate: form.senderLatitude && form.senderLongitude ? { latitude: form.senderLatitude, longitude: form.senderLongitude } : undefined,
    },
    receiver: {
      name: form.receiverName.trim() || null,
      phone: form.receiverPhone.trim() || null,
      address: form.receiverAddress.trim() || null,
      addressDetail: form.receiverAddressDetail.trim() || null,
      region: form.receiverRegion.trim() || null,
      province: form.receiverProvince.trim() || null,
      ward: form.receiverWard.trim() || null,
      hubCode: form.receiverHubCode.trim() || null,
      latitude: form.receiverLatitude,
      longitude: form.receiverLongitude,
      coordinate: form.receiverLatitude && form.receiverLongitude ? { latitude: form.receiverLatitude, longitude: form.receiverLongitude } : undefined,
    },
    pickupLatitude: form.senderLatitude,
    pickupLongitude: form.senderLongitude,
    pickupCoordinate: form.senderLatitude && form.senderLongitude ? { latitude: form.senderLatitude, longitude: form.senderLongitude } : undefined,
    deliveryLatitude: form.receiverLatitude,
    deliveryLongitude: form.receiverLongitude,
    deliveryCoordinate: form.receiverLatitude && form.receiverLongitude ? { latitude: form.receiverLatitude, longitude: form.receiverLongitude } : undefined,
    originHubCode: form.senderHubCode.trim() || null,
    destinationHubCode: form.receiverHubCode.trim() || null,
    senderHubCode: form.senderHubCode.trim() || null,
    receiverHubCode: form.receiverHubCode.trim() || null,
    package: {
      itemType: form.itemType.trim() || null,
      weightKg: asNumber(form.weightKg, 0),
      dimensionsCm: {
        length: asNumber(form.lengthCm, 0),
        width: asNumber(form.widthCm, 0),
        height: asNumber(form.heightCm, 0),
      },
      declaredValue: 0,
    },
    service: {
      type: form.serviceType,
    },
    codAmount: asNumber(form.codAmount, 0),
    deliveryNote: form.deliveryNote.trim() || null,
    inspectionPolicy: form.inspectionPolicy ?? 'VIEW_ONLY',
    estimatedFee,
    routing: {
      originHubCode: form.senderHubCode.trim() || null,
      destinationHubCode: form.receiverHubCode.trim() || null,
    },
    source: 'merchant-web',
  };

  if (pricingQuote) {
    metadata.currency = pricingQuote.currency;
    metadata.pricing = {
      quoteId: pricingQuote.quoteId,
      quoteVersion: pricingQuote.quoteVersion,
      currency: pricingQuote.currency,
      totalFee: pricingQuote.totalFee,
      validUntil: pricingQuote.validUntil,
      serviceType: pricingQuote.serviceType,
      zone: pricingQuote.zone,
      actualWeightKg: pricingQuote.actualWeightKg,
      volumetricWeightKg: pricingQuote.volumetricWeightKg,
      chargeableWeightKg: pricingQuote.chargeableWeightKg,
      breakdown: pricingQuote.breakdown,
      source: 'pricing-service',
    };
  }

  return metadata;
}

export async function requestPricingQuote(
  form: CreateShipmentForm,
  accessToken: string,
): Promise<PricingQuoteResponse> {
  return request<PricingQuoteResponse>(
    '/merchant/pricing/quotes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceType: form.serviceType,
        sender: {
          province: form.senderProvince.trim() || null,
          hubCode: form.senderHubCode.trim() || null,
        },
        receiver: {
          province: form.receiverProvince.trim() || null,
          region: form.receiverRegion.trim() || null,
          hubCode: form.receiverHubCode.trim() || null,
        },
        package: {
          weightKg: asNumber(form.weightKg, 0),
          dimensionsCm: {
            length: asNumber(form.lengthCm, 0),
            width: asNumber(form.widthCm, 0),
            height: asNumber(form.heightCm, 0),
          },
          declaredValue: 0,
        },
        codAmount: asNumber(form.codAmount, 0),
        currency: 'VND',
      }),
    },
    accessToken,
  );
}

export function extractShipmentRow(shipment: ShipmentResponse): ShipmentRow {
  const metadata = asRecord(shipment.metadata) ?? {};
  const sender = asRecord(metadata.sender);
  const receiver = asRecord(metadata.receiver);
  const packageInfo = asRecord(metadata.package);
  const service = asRecord(metadata.service);
  const routing = asRecord(metadata.routing);
  const dimensions = asRecord(packageInfo?.dimensionsCm);

  const senderName = asString(sender?.name) || asString(metadata.senderName) || '-';
  const senderPhone = asString(sender?.phone) || '-';
  const senderAddress = asString(sender?.address) || '-';
  const senderProvince = asString(sender?.province) || '-';
  const senderWard = asString(sender?.ward) || '-';
  const senderHubCode =
    asString(sender?.hubCode) || asString(routing?.originHubCode) || '-';
  const receiverName =
    asString(receiver?.name) || asString(metadata.receiverName) || '-';
  const receiverPhone =
    asString(receiver?.phone) || asString(metadata.receiverPhone) || '-';
  const receiverAddress = asString(receiver?.address) || '-';
  const receiverProvince = asString(receiver?.province) || '-';
  const receiverWard = asString(receiver?.ward) || '-';
  const receiverHubCode =
    asString(receiver?.hubCode) ||
    asString(routing?.destinationHubCode) ||
    '-';
  const receiverRegion = asString(receiver?.region) || '-';
  const serviceType = asString(service?.type) || 'STANDARD';
  const itemType = asString(packageInfo?.itemType) || '-';
  const weightKg = asNumber(packageInfo?.weightKg, 0);
  const length = asNumber(dimensions?.length, 0);
  const width = asNumber(dimensions?.width, 0);
  const height = asNumber(dimensions?.height, 0);
  const declaredValue = asNumber(packageInfo?.declaredValue, 0);
  const codAmount = asNumber(metadata.codAmount, 0);
  const feeEstimate = asNumber(metadata.estimatedFee, 0);
  const deliveryNote =
    asString(metadata.deliveryNote) || asString(metadata.note) || '-';

  const pricing = asRecord(metadata.pricing);
  const pricingBreakdown = Array.isArray(pricing?.breakdown)
    ? (pricing.breakdown as Array<{ code: string; label: string; amount: number; basis?: string }>)
    : undefined;
  const chargeableWeightKg = asNumber(pricing?.chargeableWeightKg, 0) || undefined;
  const pricingZone = asString(pricing?.zone) || undefined;

  return {
    shipment,
    senderName,
    senderPhone,
    senderAddress,
    senderProvince,
    senderWard,
    senderHubCode,
    receiverName,
    receiverPhone,
    receiverAddress,
    receiverProvince,
    receiverWard,
    receiverHubCode,
    receiverRegion,
    serviceType,
    itemType,
    weightKg,
    dimensionsText: `${length}x${width}x${height} cm`,
    declaredValue,
    codAmount,
    feeEstimate,
    deliveryNote,
    pricingBreakdown,
    chargeableWeightKg,
    pricingZone,
  };
}

export function statusClass(status: string): string {
  if (status === 'CREATED' || status === 'UPDATED' || status === 'WAITING_PICKUP') {
    return 'status status-created';
  }
  if (status === 'DELIVERED' || status === 'COMPLETED' || status === 'RETURN_COMPLETED') {
    return 'status status-done';
  }
  if (
    status === 'DELIVERY_FAILED' ||
    status === 'RETURN_STARTED' ||
    status === 'CANCELLED' ||
    status === 'NDR_CREATED' ||
    status === 'EXCEPTION'
  ) {
    return 'status status-fail';
  }

  return 'status status-inprogress';
}

export function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown error';
}
