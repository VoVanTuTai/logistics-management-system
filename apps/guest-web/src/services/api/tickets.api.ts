import { apiClient } from '../client';

export interface CustomerTicket {
  id: string; ticketCode: string; shipmentCode: string; customerUserId?: string | null;
  customerName: string; customerPhone: string; title: string; description: string;
  status: string; category: string; createdAt: string; assignedHubCode?: string | null;
  assignedHubName?: string | null; routingStage?: string | null; routingBasis?: string | null;
  routingReason?: string | null; resolutionSummary?: string | null;
  attachments?: Array<{ id?: string; url: string; fileName?: string }>;
}
export interface TicketRoutingPreview {
  assignedHubCode: string;
  assignedHubName: string;
  custodyStage: string;
  routingBasis: string;
  routingReason: string;
}
export interface TicketDraft {
  shipmentCode: string; category: string; title: string; description: string;
  images?: Array<{ fileName: string; url: string; fileSizeBytes?: number; type?: string }>;
  idempotencyKey: string;
}
const path = '/customer/shipment/cskh/tickets';

export function newTicketRequestId(): string {
  return globalThis.crypto?.randomUUID?.() || 'ticket-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

export const ticketsApi = {
  async routingPreview(accessToken: string, shipmentCode: string, category?: string): Promise<TicketRoutingPreview> {
    const query = new URLSearchParams({
      shipmentCode: shipmentCode.trim().toUpperCase(),
      ...(category ? { category } : {}),
    });
    return apiClient<TicketRoutingPreview>(`${path}/routing-preview?${query}`, { accessToken });
  },
  async list(accessToken: string): Promise<CustomerTicket[]> {
    const result = await apiClient<CustomerTicket[]>(path, { accessToken });
    if (!Array.isArray(result)) throw new Error('Máy chủ trả danh sách phiếu không hợp lệ.');
    return result;
  },
  async create(accessToken: string, draft: TicketDraft): Promise<CustomerTicket> {
    const ticket = await apiClient<CustomerTicket>(path, { method: 'POST', accessToken, body: draft });
    if (!ticket?.id || !ticket.ticketCode) throw new Error('Chưa nhận được xác nhận lưu phiếu từ máy chủ.');
    return ticket;
  },
  async withdraw(accessToken: string, id: string, reason?: string): Promise<CustomerTicket> {
    const ticket = await apiClient<CustomerTicket>(`${path}/${encodeURIComponent(id)}/withdraw`, {
      method: 'POST',
      accessToken,
      body: reason?.trim() ? { reason: reason.trim() } : {},
    });
    if (!ticket?.id) throw new Error('Chưa nhận được xác nhận rút khiếu nại từ máy chủ.');
    return ticket;
  },
  async uploadEvidence(accessToken: string, file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      throw new Error('Chỉ nhận ảnh JPEG, PNG, WebP tối đa 10 MB.');
    }
    const query = new URLSearchParams({ filename: file.name, contentType: file.type, category: 'cskh-evidence' });
    const result = await apiClient<{ data: { uploadUrl: string; publicUrl: string } }>(`${path}/evidence/upload-url?${query}`, { accessToken });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const uploaded = await fetch(result.data.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file, signal: controller.signal });
      if (!uploaded.ok) throw new Error('Không tải được ảnh bằng chứng. Vui lòng thử lại.');
    } finally { clearTimeout(timeout); }
    return { fileName: file.name, url: result.data.publicUrl, fileSizeBytes: file.size, type: 'IMAGE' };
  },
};
