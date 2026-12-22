function readNestedValue(
  source: Record<string, unknown> | null | undefined,
  path: string,
): unknown {
  if (!source) {
    return undefined;
  }

  let current: unknown = source;

  for (const segment of path.split('.')) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }

    current = (current as Record<string, unknown>)[segment];
  }

  return current;
}

function readMetadataNumber(
  metadata: Record<string, unknown> | null | undefined,
  paths: string[],
): number | null {
  for (const path of paths) {
    const raw = readNestedValue(metadata, path);

    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw;
    }

    if (typeof raw === 'string' && raw.trim().length > 0) {
      const parsed = Number(raw.trim());

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function readMetadataString(
  metadata: Record<string, unknown> | null | undefined,
  paths: string[],
): string | null {
  for (const path of paths) {
    const raw = readNestedValue(metadata, path);

    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }

  return null;
}

function normalizeVnd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }

  return Math.round(value);
}

export interface DeliveryFinancials {
  goodsCodAmount: number;
  shippingFee: number;
  prepaidAmount: number;
  payerType: 'SENDER' | 'RECEIVER';
  codIncludesShippingFee: boolean;
  receiverShippingFee: number;
  totalAmountDue: number;
}

export function resolveDeliveryFinancials(input: {
  shipmentCodAmount?: number | null;
  metadata?: Record<string, unknown> | null;
  codRecordAmount?: number | null;
}): DeliveryFinancials {
  const metadata = input.metadata ?? null;
  const metadataGoodsCod = readMetadataNumber(metadata, [
    'codAmount',
    'payment.codAmount',
    'package.codAmount',
    'cod.amount',
    'financials.codAmount',
  ]);
  const goodsCodAmount = normalizeVnd(
    metadataGoodsCod !== null ? metadataGoodsCod : (input.shipmentCodAmount ?? 0),
  );
  const rawPayer = (
    readMetadataString(metadata, ['payerType', 'payer', 'payment.payer']) ?? 'SENDER'
  ).toUpperCase();
  const payerType: 'SENDER' | 'RECEIVER' =
    rawPayer === 'RECEIVER' ? 'RECEIVER' : 'SENDER';
  const codIncludesShippingFee =
    readNestedValue(metadata, 'payment.codIncludesShippingFee') === true ||
    readNestedValue(metadata, 'codIncludesShippingFee') === true;
  const shippingFee = normalizeVnd(
    readMetadataNumber(metadata, [
      'payment.shippingFee',
      'shippingFee',
      'pricing.totalFee',
      'estimatedFee',
      'service.fee',
      'financials.totalFee',
      'fee',
    ]) ?? 0,
  );
  const prepaidAmount = normalizeVnd(
    readMetadataNumber(metadata, ['prepaidAmount', 'payment.prepaidAmount']) ?? 0,
  );
  const explicitReceiverPayable = readMetadataNumber(metadata, [
    'payment.receiverPayableAmount',
    'receiverPayableAmount',
  ]);
  const receiverShippingFee =
    payerType === 'RECEIVER' && !codIncludesShippingFee ? shippingFee : 0;

  const fallbackTotal = normalizeVnd(
    Math.max(0, goodsCodAmount + receiverShippingFee - prepaidAmount),
  );
  const totalAmountDue =
    typeof input.codRecordAmount === 'number' && input.codRecordAmount > 0
      ? normalizeVnd(input.codRecordAmount)
      : explicitReceiverPayable !== null && explicitReceiverPayable > 0
        ? normalizeVnd(explicitReceiverPayable)
        : fallbackTotal;

  return {
    goodsCodAmount,
    shippingFee,
    prepaidAmount,
    payerType,
    codIncludesShippingFee,
    receiverShippingFee,
    totalAmountDue,
  };
}
