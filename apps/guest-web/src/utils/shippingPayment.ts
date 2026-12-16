import { apiClient } from '../services/client';

export type PayerType = 'SENDER' | 'RECEIVER';
export type ShippingPaymentMethod = 'VIETQR' | 'CASH' | 'RECEIVER_COD';
export type ShippingPaymentStatus = 'PAID' | 'UNPAID' | 'PAY_AT_DELIVERY';

export interface CompanyBankInfo {
  bankName: string;
  accountNumber: string;
  accountName: string;
  bin: string;
}

export interface ResolvedOrderPayment {
  payerType: PayerType;
  shippingPaymentMethod: ShippingPaymentMethod;
  shippingPaymentStatus: ShippingPaymentStatus;
  shippingFee: number;
  codAmount: number;
  receiverPayableAmount: number;
  shippingPaidAt: string | null;
  shippingPaymentRef: string | null;
}

export const DEFAULT_COMPANY_BANK_INFO: CompanyBankInfo = {
  bankName: 'MBBank',
  accountNumber: '0869500573',
  accountName: 'VO VAN TU TAI',
  bin: '970422',
};

let cachedBankInfo: CompanyBankInfo | null = null;

export async function fetchCompanyBankInfo(): Promise<CompanyBankInfo> {
  if (cachedBankInfo) return cachedBankInfo;
  try {
    const info = await apiClient<CompanyBankInfo>('/public/payment/cod/bank-info', {
      method: 'GET',
    });
    if (info?.accountNumber && info?.bin) {
      cachedBankInfo = info;
      return info;
    }
  } catch {
    // Fallback to default NEXUS company bank info when payment-service is unavailable
  }
  return DEFAULT_COMPANY_BANK_INFO;
}

export function buildShippingVietQrUrl(
  bankInfo: CompanyBankInfo,
  amount: number,
  memo: string,
): string {
  const safeAmount = Math.max(0, Math.round(amount));
  const query = new URLSearchParams({
    amount: String(safeAmount),
    addInfo: memo,
    accountName: bankInfo.accountName,
  });
  return `https://img.vietqr.io/image/${bankInfo.bin}-${bankInfo.accountNumber}-compact2.png?${query.toString()}`;
}

export function buildShippingTransferMemo(orderCode: string): string {
  return `NEXUS CUOC ${orderCode.trim().toUpperCase()}`;
}

export function resolveOrderPayment(
  source: Record<string, any> | null | undefined,
  fallbackFee = 0,
  fallbackCod = 0,
): ResolvedOrderPayment {
  const meta = source || {};
  const paymentObj = (meta.payment && typeof meta.payment === 'object' ? meta.payment : {}) as Record<string, any>;
  const pkg = (meta.package && typeof meta.package === 'object' ? meta.package : {}) as Record<string, any>;
  const service = (meta.service && typeof meta.service === 'object' ? meta.service : {}) as Record<string, any>;
  const pricing = (meta.pricing && typeof meta.pricing === 'object' ? meta.pricing : {}) as Record<string, any>;

  const rawPayer = String(
    meta.payerType ?? meta.payer ?? paymentObj.payer ?? 'SENDER',
  ).toUpperCase();
  const payerType: PayerType = rawPayer === 'RECEIVER' ? 'RECEIVER' : 'SENDER';

  const shippingFee = Number(
    meta.shippingFee ??
      meta.estimatedFee ??
      paymentObj.shippingFee ??
      service.fee ??
      pricing.totalFee ??
      fallbackFee ??
      0,
  ) || 0;

  const codAmount = Number(
    meta.codAmount ??
      paymentObj.codAmount ??
      pkg.codAmount ??
      fallbackCod ??
      0,
  ) || 0;

  const rawMethod = String(
    meta.shippingPaymentMethod ??
      paymentObj.shippingPaymentMethod ??
      meta.paymentMethod ??
      (payerType === 'RECEIVER' ? 'RECEIVER_COD' : 'VIETQR'),
  ).toUpperCase();

  const shippingPaymentMethod: ShippingPaymentMethod =
    payerType === 'RECEIVER'
      ? 'RECEIVER_COD'
      : rawMethod === 'CASH'
        ? 'CASH'
        : 'VIETQR';

  const rawStatus = String(
    meta.shippingPaymentStatus ?? paymentObj.shippingPaymentStatus ?? '',
  ).toUpperCase();

  const shippingPaidAt: string | null =
    meta.shippingPaidAt ?? paymentObj.shippingPaidAt ?? null;
  const shippingPaymentRef: string | null =
    meta.shippingPaymentRef ?? paymentObj.shippingPaymentRef ?? null;

  let shippingPaymentStatus: ShippingPaymentStatus;
  if (payerType === 'RECEIVER') {
    shippingPaymentStatus = 'PAY_AT_DELIVERY';
  } else if (rawStatus === 'PAID') {
    shippingPaymentStatus = 'PAID';
  } else if (rawStatus === 'UNPAID') {
    shippingPaymentStatus = 'UNPAID';
  } else if (shippingPaidAt) {
    shippingPaymentStatus = 'PAID';
  } else {
    // Legacy orders created before explicit payment status default to PAID
    shippingPaymentStatus = 'PAID';
  }

  const receiverPayableAmount =
    codAmount + (payerType === 'RECEIVER' ? shippingFee : 0);

  return {
    payerType,
    shippingPaymentMethod,
    shippingPaymentStatus,
    shippingFee,
    codAmount,
    receiverPayableAmount,
    shippingPaidAt,
    shippingPaymentRef,
  };
}
