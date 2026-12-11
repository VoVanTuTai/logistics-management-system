import { courierApiClient } from '../../services/api/client';
import { courierEndpoints } from '../../services/api/endpoints';
import type { ShipmentDto } from './shipment.types';

interface ShipmentApiResponse {
  id: string;
  code: string;
  currentStatus: string;
  metadata: Record<string, unknown> | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

function readNumericField(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return null;
}

function resolveCodAmount(metadata: Record<string, unknown> | null): number | null {
  if (!metadata) {
    return null;
  }

  const payment =
    metadata.payment && typeof metadata.payment === 'object'
      ? (metadata.payment as Record<string, unknown>)
      : null;
  const pkg =
    metadata.package && typeof metadata.package === 'object'
      ? (metadata.package as Record<string, unknown>)
      : null;
  const service =
    metadata.service && typeof metadata.service === 'object'
      ? (metadata.service as Record<string, unknown>)
      : null;
  const pricing =
    metadata.pricing && typeof metadata.pricing === 'object'
      ? (metadata.pricing as Record<string, unknown>)
      : null;

  const goodsCod =
    readNumericField(metadata.codAmount) ??
    readNumericField(payment?.codAmount) ??
    readNumericField(pkg?.codAmount) ??
    0;

  const rawPayer = String(
    metadata.payerType ?? metadata.payer ?? payment?.payer ?? 'SENDER',
  ).toUpperCase();

  const shippingFee =
    readNumericField(metadata.shippingFee) ??
    readNumericField(metadata.estimatedFee) ??
    readNumericField(payment?.shippingFee) ??
    readNumericField(service?.fee) ??
    readNumericField(pricing?.totalFee) ??
    0;

  return goodsCod + (rawPayer === 'RECEIVER' ? shippingFee : 0);
}

function mapToShipmentDto(response: ShipmentApiResponse): ShipmentDto {
  return {
    id: response.id,
    code: response.code,
    currentStatus: response.currentStatus,
    metadata: response.metadata,
    codAmount: resolveCodAmount(response.metadata),
    cancellationReason: response.cancellationReason,
    createdAt: response.createdAt,
    updatedAt: response.updatedAt,
  };
}

export const shipmentApi = {
  getShipmentDetail: (
    accessToken: string,
    shipmentCode: string,
  ): Promise<ShipmentDto> =>
    courierApiClient
      .request<ShipmentApiResponse>(courierEndpoints.shipment.detail(shipmentCode), {
        accessToken,
      })
      .then(mapToShipmentDto),
};

