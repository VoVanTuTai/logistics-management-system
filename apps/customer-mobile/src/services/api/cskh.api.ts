import { authStore } from '../../store/authStore';
import { customerApiClient } from './client';

export type CskhTicketCategory =
  | 'DELIVERY_EXPEDITE'
  | 'ADDRESS_CHANGE'
  | 'DAMAGE_COMPLAINT'
  | 'LOST_IN_TRANSIT'
  | 'COURIER_ATTITUDE'
  | 'AI_HANDOVER'
  | 'COD_DISCREPANCY'
  | 'GENERAL_INQUIRY';

export type CskhTicketPriority = 'P1_CRITICAL' | 'P2_HIGH' | 'P3_NORMAL';

export type CskhTicketStatus =
  | 'NEW'
  | 'IN_PROGRESS'
  | 'WAITING_CUSTOMER'
  | 'ESCALATED_CLAIMS'
  | 'RESOLVED'
  | 'CLOSED';

export interface CskhTicketNote {
  id: string;
  author: string;
  authorRole: string;
  content: string;
  createdAt: string;
}

export interface CustomerCskhTicket {
  id: string;
  ticketCode: string;
  shipmentCode: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  source: string;
  category: CskhTicketCategory;
  priority: CskhTicketPriority;
  status: CskhTicketStatus;
  title: string;
  description: string;
  assignedHubCode: string;
  assignedHubName: string;
  assignedAgent: string;
  slaLimitHours: number;
  slaDeadline: string;
  isOverdue: boolean;
  claimCode?: string | null;
  notes: CskhTicketNote[];
  resolutionSummary?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  closedAt?: string | null;
}

export interface CreateCustomerTicketPayload {
  idempotencyKey?: string;
  shipmentCode: string;
  customerName: string;
  customerPhone: string;
  category: CskhTicketCategory;
  title: string;
  description: string;
  priority?: CskhTicketPriority;
}

const path = '/customer/shipment/cskh/tickets';
const draftKeys = new Map<string, string>();
function token(): string {
  const value = authStore.getAccessToken();
  if (!value) throw new Error('Vui lòng đăng nhập để xem và tạo phiếu khiếu nại.');
  return value;
}
function normalize(ticket: CustomerCskhTicket): CustomerCskhTicket {
  return { ...ticket, notes: Array.isArray(ticket.notes) ? ticket.notes : [] };
}

export const cskhApi = {
  async getTickets(params?: { customerPhone?: string; shipmentCode?: string }): Promise<CustomerCskhTicket[]> {
    const query = params?.shipmentCode ? '?shipmentCode=' + encodeURIComponent(params.shipmentCode) : '';
    const tickets = await customerApiClient.request<CustomerCskhTicket[]>(path + query, { accessToken: token() });
    if (!Array.isArray(tickets)) throw new Error('Máy chủ trả danh sách phiếu không hợp lệ.');
    return tickets.map(normalize);
  },
  async createTicket(payload: CreateCustomerTicketPayload): Promise<CustomerCskhTicket> {
    const accessToken = token();
    const signature = JSON.stringify([authStore.getUser()?.id, payload.shipmentCode, payload.category, payload.title, payload.description]);
    let key = payload.idempotencyKey || draftKeys.get(signature);
    if (!key) { key = 'mobile-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2); draftKeys.set(signature, key); }
    if (draftKeys.size > 50) draftKeys.delete(draftKeys.keys().next().value!);
    const result = await customerApiClient.request<CustomerCskhTicket>(path, {
      method: 'POST', accessToken, body: { ...payload, idempotencyKey: key, source: 'CUSTOMER_MOBILE' },
    });
    if (!result?.id || !result.ticketCode) throw new Error('Chưa nhận được xác nhận lưu phiếu từ máy chủ.');
    draftKeys.delete(signature);
    return normalize(result);
  },
  async addNote(ticketId: string, content: string, _customerName: string): Promise<CustomerCskhTicket> {
    const updated = await customerApiClient.request<CustomerCskhTicket>(path + '/' + encodeURIComponent(ticketId) + '/notes', {
      method: 'POST', accessToken: token(), body: { content },
    });
    return normalize(updated);
  },
  async withdrawTicket(ticketId: string, reason?: string): Promise<CustomerCskhTicket> {
    const updated = await customerApiClient.request<CustomerCskhTicket>(path + '/' + encodeURIComponent(ticketId) + '/withdraw', {
      method: 'POST', accessToken: token(), body: reason?.trim() ? { reason: reason.trim() } : {},
    });
    return normalize(updated);
  },
};
