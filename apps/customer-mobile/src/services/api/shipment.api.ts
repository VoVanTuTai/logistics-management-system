import { customerApiClient } from './client';

export interface CreateShipmentMetadata {
  sender?: {
    name?: string;
    phone?: string;
    addressDetail?: string;
    address?: string;
    province?: string;
    district?: string;
    ward?: string;
    hubCode?: string;
    latitude?: number;
    longitude?: number;
    coordinate?: { latitude: number; longitude: number };
  };
  receiver?: {
    name?: string;
    phone?: string;
    addressDetail?: string;
    address?: string;
    province?: string;
    district?: string;
    ward?: string;
    hubCode?: string;
    latitude?: number;
    longitude?: number;
    coordinate?: { latitude: number; longitude: number };
  };
  pickupLatitude?: number;
  pickupLongitude?: number;
  pickupCoordinate?: { latitude: number; longitude: number };
  deliveryLatitude?: number;
  deliveryLongitude?: number;
  deliveryCoordinate?: { latitude: number; longitude: number };
  package?: {
    itemName?: string;
    weightKg?: number;
    dimensionsCm?: {
      length?: number;
      width?: number;
      height?: number;
    };
    declaredValue?: number;
    codAmount?: number;
  };
  pickupType?: 'PICKUP' | 'DROP_OFF';
  service?: {
    type?: string;
    pickupType?: 'PICKUP' | 'DROP_OFF';
    fee?: number;
  };
  shippingFee?: number;
  estimatedFee?: number;
  codAmount?: number;
  payerType?: 'SENDER' | 'RECEIVER';
  payer?: 'SENDER' | 'RECEIVER';
  paymentMethod?: 'VIETQR' | 'CASH' | 'RECEIVER_COD';
  shippingPaymentMethod?: 'VIETQR' | 'CASH' | 'RECEIVER_COD';
  shippingPaymentStatus?: 'PAID' | 'UNPAID' | 'PAY_AT_DELIVERY';
  shippingPaidAt?: string | null;
  shippingPaymentRef?: string | null;
  payment?: {
    payer: 'SENDER' | 'RECEIVER';
    shippingFee: number;
    codAmount: number;
    shippingPaymentMethod: 'VIETQR' | 'CASH' | 'RECEIVER_COD';
    shippingPaymentStatus: 'PAID' | 'UNPAID' | 'PAY_AT_DELIVERY';
    shippingPaidAt?: string | null;
    shippingPaymentRef?: string | null;
    receiverPayableAmount: number;
  };
  notes?: string | null;
  deliveryNote?: string | null;
  originHubCode?: string;
  destinationHubCode?: string;
  senderHubCode?: string;
  receiverHubCode?: string;
  routing?: {
    originHubCode?: string;
    destinationHubCode?: string;
  };
  [key: string]: unknown;
}

export interface ShipmentResponse {
  courierAssignments?: unknown;
  id: string;
  code: string;
  currentStatus: string;
  isLocked: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentListPageResponse {
  items: ShipmentResponse[];
  pageInfo: {
    total: number;
    hasNextPage: boolean;
  };
}

export interface ShipmentFilters {
  q?: string;
  status?: string;
  createdFrom?: string;
  createdTo?: string;
  limit?: number;
  offset?: number;
  userId?: string | null;
  phone?: string | null;
}

export const shipmentApi = {
  createShipment: async (
    accessToken: string,
    metadata: CreateShipmentMetadata,
  ): Promise<ShipmentResponse> => {
    return customerApiClient.request<ShipmentResponse>('/customer/shipment/shipments', {
      method: 'POST',
      accessToken,
      body: {
        pickupLatitude: metadata.pickupLatitude,
        pickupLongitude: metadata.pickupLongitude,
        deliveryLatitude: metadata.deliveryLatitude,
        deliveryLongitude: metadata.deliveryLongitude,
        metadata,
      },
    });
  },

  getShipments: async (
    accessToken: string,
    filters: ShipmentFilters = {},
  ): Promise<ShipmentResponse[] | ShipmentListPageResponse> => {
    const params = new URLSearchParams();
    if (filters.q) params.append('q', filters.q);
    if (filters.status && filters.status !== 'ALL') params.append('status', filters.status);
    if (filters.createdFrom) params.append('createdFrom', filters.createdFrom);
    if (filters.createdTo) params.append('createdTo', filters.createdTo);
    if (filters.limit) params.append('limit', String(filters.limit));
    if (filters.offset) params.append('offset', String(filters.offset));
    if (filters.userId) params.append('userId', filters.userId);
    if (filters.phone) {
      params.append('phone', filters.phone);
      params.append('senderPhone', filters.phone);
    }

    const queryString = params.toString();
    const url = `/customer/shipment/shipments/sent${queryString ? `?${queryString}` : ''}`;

    return customerApiClient.request<ShipmentResponse[] | ShipmentListPageResponse>(url, {
      method: 'GET',
      accessToken,
    });
  },

  getReceivedShipments: async (
    accessToken: string,
    filters: ShipmentFilters = {},
  ): Promise<ShipmentResponse[] | ShipmentListPageResponse> => {
    const params = new URLSearchParams();
    if (filters.q) params.append('q', filters.q);
    if (filters.status && filters.status !== 'ALL') params.append('status', filters.status);
    if (filters.createdFrom) params.append('createdFrom', filters.createdFrom);
    if (filters.createdTo) params.append('createdTo', filters.createdTo);
    if (filters.limit) params.append('limit', String(filters.limit));
    if (filters.offset) params.append('offset', String(filters.offset));
    if (filters.phone) params.append('phone', filters.phone);

    const queryString = params.toString();
    const url = `/customer/shipment/shipments/received${queryString ? `?${queryString}` : ''}`;

    return customerApiClient.request<ShipmentResponse[] | ShipmentListPageResponse>(url, {
      method: 'GET',
      accessToken,
    });
  },

  getShipmentByCode: async (
    accessToken: string,
    code: string,
  ): Promise<ShipmentResponse> => {
    return customerApiClient.request<ShipmentResponse>(`/customer/shipment/shipments/${code}`, {
      method: 'GET',
      accessToken,
    });
  },

  cancelShipment: async (
    accessToken: string,
    code: string,
    reason: string = 'Khách hàng yêu cầu hủy đơn',
  ): Promise<ShipmentResponse> => {
    return customerApiClient.request<ShipmentResponse>(
      `/customer/shipment/shipments/${encodeURIComponent(code)}/cancel`,
      {
        method: 'POST',
        accessToken,
        body: { reason },
      },
    );
  },

  confirmShippingPayment: async (
    accessToken: string,
    code: string,
    payload: {
      paymentMethod?: 'VIETQR' | 'CASH' | 'BANK_TRANSFER';
      transferRef?: string;
      paidAmount?: number;
    } = {},
  ): Promise<ShipmentResponse> => {
    return customerApiClient.request<ShipmentResponse>(
      `/customer/shipment/shipments/${encodeURIComponent(code)}/shipping-payment/confirm`,
      {
        method: 'POST',
        accessToken,
        body: payload,
      },
    );
  },
};
