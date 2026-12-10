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

export interface RedeliveryConfirmationDto {
  trackingCode: string;
  preferredTime: string;
  itemName?: string;
  receiverName?: string;
  receiverPhone?: string;
  receiverAddress?: string;
  destinationHubName?: string;
  currentStatusText?: string;
  feePolicy: string;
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
    receiverName?: string;
    receiverPhone?: string;
    receiverAddress?: string;
    itemName?: string;
    weightKg?: number;
    codAmount?: number;
    payer?: 'SENDER' | 'RECEIVER';
    shippingFee?: number;
  };
  claimFormRequested?: boolean;
  claimFormData?: ClaimFormDataDto;
  redeliveryConfirmation?: RedeliveryConfirmationDto;
}
