import type { ShipmentCurrentStatus } from './shipment-status.entity';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface Shipment {
  id: string;
  code: string;
  currentStatus: ShipmentCurrentStatus;
  isLocked: boolean;
  createdByUserId?: string | null;
  createdByType?: string | null;
  receiverPhone?: string | null;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  metadata: JsonValue | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateShipmentInput {
  code?: string | null;
  currentStatus?: ShipmentCurrentStatus | null;
  metadata?: JsonValue | null;
  createdByUserId?: string | null;
  createdByType?: string | null;
  receiverPhone?: string | null;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
}

export interface UpdateShipmentInput {
  metadata?: JsonValue | null;
}

export interface ConfirmLabelReprintInput {
  printedBy?: string | null;
}

export interface ConfirmShippingPaymentInput {
  paymentMethod?: 'VIETQR' | 'CASH' | 'BANK_TRANSFER' | null;
  transferRef?: string | null;
  paidAmount?: number | null;
  paidBy?: string | null;
}

export interface CancelShipmentInput {
  reason?: string | null;
}

export interface ShipmentListFilters {
  q?: string | null;
  shipmentCode?: string | null;
  shipmentCodes?: string | string[] | null;
  status?: string | null;
  hubCodes?: string | string[] | null;
  opsArrivedUnsigned?: string | boolean | null;
  createdByUserId?: string | null;
  senderPhone?: string | null;
  receiverPhone?: string | null;
  createdFrom?: string | null;
  createdTo?: string | null;
  limit?: string | number | null;
  offset?: string | number | null;
  externalOrderId?: string | null;
  externalOrderCode?: string | null;
  excludeAwaitingPayment?: boolean | null;
}

export interface ShipmentListPageInfo {
  hasNextPage: boolean;
  total: number;
}

export interface ShipmentListPage {
  items: Shipment[];
  pageInfo: ShipmentListPageInfo;
}
