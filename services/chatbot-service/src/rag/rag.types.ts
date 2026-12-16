export interface KnowledgeChunk {
  id: string;
  sourceFile: string;
  sectionTitle: string;
  level: number;
  content: string;
  charCount: number;
  tokenEstimate: number;
  embedding?: number[];
}

export interface SearchMatch {
  chunk: KnowledgeChunk;
  score: number;
}

export interface VectorIndexData {
  version: string;
  updatedAt: string;
  model: string;
  dimensions: number;
  totalChunks: number;
  chunks: KnowledgeChunk[];
}

export interface Citation {
  file: string;
  title: string;
  score: number;
  snippet: string;
}

export interface ShipmentCardDto {
  code: string;
  status: string;
  statusText: string;
  itemName?: string;
  receiverCity?: string;
  receiverName?: string;
  codAmount?: number;
  createdAt?: string;
}

export interface ActionChipDto {
  label: string;
  query: string;
}

export interface ClaimFormDataDto {
  trackingCode?: string;
  category?: string;
  customerName?: string;
  customerPhone?: string;
  assignedHubCode?: string;
  assignedHubName?: string;
  routingReason?: string;
  custodyStage?: string;
  defaultDescription?: string;
}

export interface RedeliveryDateOptionDto {
  isoDate: string;    // YYYY-MM-DD
  label: string;      // e.g. 'Ngày mai (10/12)'
  shortLabel: string; // e.g. '10/12'
  weekday: string;    // e.g. 'T4'
}

export interface RedeliveryConfirmationDto {
  trackingCode: string;
  preferredTime: string;
  selectedDate?: string;
  selectedTimeSlot?: string;
  minDate?: string;
  maxDate?: string;
  maxHoldDays?: number;
  allowedDates?: RedeliveryDateOptionDto[];
  timeSlots?: string[];
  holdPolicyText?: string;
  itemName?: string;
  receiverName?: string;
  receiverPhone?: string;
  receiverAddress?: string;
  destinationHubName?: string;
  currentStatusText?: string;
  feePolicy: string;
}

export interface OrderPaymentQrDto {
  paymentRef: string;
  transferMemo: string;
  amount: number;
  codAmount: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bin: string;
  qrUrl: string;
  expiresAt: string;
  orderSummary?: {
    senderName?: string;
    senderPhone?: string;
    receiverName?: string;
    receiverPhone?: string;
    itemName?: string;
    weightKg?: number;
    senderHubCode?: string;
    senderHubName?: string;
    receiverHubCode?: string;
    receiverHubName?: string;
  };
}

export interface ChatResponseDto {
  conversationId: string;
  question: string;
  answer: string;
  citations: Citation[];
  toolsUsed: string[];
  latencyMs: number;
  shipmentCards?: ShipmentCardDto[];
  actionChips?: ActionChipDto[];
  orderFormRequested?: boolean;
  orderFormData?: {
    senderName?: string;
    senderPhone?: string;
    senderAddress?: string;
    senderCity?: string;
    senderDistrict?: string;
    senderWard?: string;
    receiverName?: string;
    receiverPhone?: string;
    receiverAddress?: string;
    receiverCity?: string;
    receiverDistrict?: string;
    receiverWard?: string;
    itemName?: string;
    weightKg?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    codAmount?: number;
    payer?: 'SENDER' | 'RECEIVER';
    shippingFee?: number;
    notes?: string;
  };
  orderConfirmation?: {
    senderName?: string;
    senderPhone?: string;
    senderAddress?: string;
    senderCity?: string;
    senderDistrict?: string;
    senderWard?: string;
    senderHubCode?: string;
    senderHubName?: string;
    receiverName?: string;
    receiverPhone?: string;
    receiverAddress?: string;
    receiverCity?: string;
    receiverDistrict?: string;
    receiverWard?: string;
    receiverHubCode?: string;
    receiverHubName?: string;
    itemName?: string;
    weightKg?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    codAmount?: number;
    payer?: 'SENDER' | 'RECEIVER';
    shippingFee?: number;
    notes?: string;
  };
  orderPaymentQr?: OrderPaymentQrDto;
  claimFormRequested?: boolean;
  claimFormData?: ClaimFormDataDto;
  redeliveryConfirmation?: RedeliveryConfirmationDto;
}
