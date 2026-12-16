import { opsApiClient } from '../services/api/client';
import { opsEndpoints } from '../services/api/endpoints';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addCskhInternalNoteApi,
  computeCskhStats,
  createCskhTicketApi,
  escalateCskhTicketToClaimApi,
  fetchCskhTicketsApi,
  readCskhTickets,
  updateCskhTicketStatusApi,
} from '../features/cskh/cskh.data';
import CustomerServiceTicketsPage from '../pages/function-groups/service-quality/cskh/CustomerServiceTicketsPage';

describe('Customer Service (CSKH) & Ticket Management Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    // This suite is isolated from running developer servers and never writes via localhost.
    const records = JSON.parse(JSON.stringify(readCskhTickets()));
    vi.spyOn(opsApiClient, 'request').mockImplementation((async (path: string, options: any = {}) => {
      if (path === opsEndpoints.cskh.list && (!options.method || options.method === 'GET')) return records;
      if (path === opsEndpoints.cskh.create && options.method === 'POST') {
        const item = { ...options.body, id: 'server-ticket', ticketCode: 'TCK-202612-ABC123', status: 'NEW', notes: [], createdAt: new Date().toISOString() };
        records.push(item); return item;
      }
      const record = records.find((item: any) => path.includes(item.id));
      if (!record) throw new Error('Not found');
      if (path.endsWith('/notes')) record.notes.push({ id: 'note-1', content: options.body.content, createdAt: new Date().toISOString() });
      if (options.method === 'PATCH') {
        record.status = options.body.status; record.resolutionSummary = options.body.resolutionSummary;
        if (record.status === 'RESOLVED') record.resolvedAt = new Date().toISOString();
      }
      return record;
    }) as any);
  });

  it('initializes seed tickets and computes operational SLA stats correctly', () => {
    const tickets = readCskhTickets();
    expect(tickets.length).toBeGreaterThanOrEqual(5);

    const stats = computeCskhStats(tickets);
    expect(stats.totalToday).toBe(tickets.length);
    expect(stats.inProgress).toBeGreaterThan(0);
    expect(stats.aiHandoverCount).toBeGreaterThanOrEqual(1);
    expect(stats.slaComplianceRate).toBeGreaterThan(0);
  });

  it('supports creating a new ticket, adding internal note, and updating status', async () => {
    // 1. Create ticket
    const newTicket = await createCskhTicketApi({
      shipmentCode: 'NX-99887766',
      customerName: 'Trần Đại Nghĩa',
      customerPhone: '0909123456',
      source: 'AI_CHATBOT',
      category: 'DELIVERY_EXPEDITE',
      priority: 'P1_CRITICAL',
      assignedHubCode: 'HUB_TAN_BINH',
      assignedHubName: 'Hub Tân Bình (TP.HCM)',
      title: 'Khách cần nhận trước 12h',
      description: 'Yêu cầu bưu tá gọi trước khi tới.',
      slaLimitHours: 4,
    });

    expect(newTicket.ticketCode).toMatch(/^TCK-\d{6}-[A-Z0-9]+$/);
    expect(newTicket.status).toBe('NEW');
    expect(newTicket.priority).toBe('P1_CRITICAL');

    // 2. Add note
    const notedTicket = await addCskhInternalNoteApi(newTicket.id, 'Đã điều phối shipper giao gấp.');
    expect(notedTicket.notes.length).toBe(1);
    expect(notedTicket.notes[0].content).toContain('Đã điều phối shipper');

    // 3. Update status to IN_PROGRESS
    const inProgressTicket = await updateCskhTicketStatusApi(
      newTicket.id,
      'IN_PROGRESS',
      'Đang trên đường giao hàng'
    );
    expect(inProgressTicket.status).toBe('IN_PROGRESS');

    // 4. Resolve ticket
    const resolvedTicket = await updateCskhTicketStatusApi(
      newTicket.id,
      'RESOLVED',
      'Khách đã nhận kiện hàng lúc 11h20'
    );
    expect(resolvedTicket.status).toBe('RESOLVED');
    expect(resolvedTicket.resolvedAt).toBeDefined();
  });

  it('renders CustomerServiceTicketsPage with header, KPI cards, and ticket table', async () => {
    render(
      <BrowserRouter>
        <CustomerServiceTicketsPage />
      </BrowserRouter>
    );

    // Check title
    expect(screen.getByText(/Trung tâm CSKH & Khiếu nại Vận hành/i)).toBeInTheDocument();

    // Check KPI cards
    expect(screen.getByText(/Tổng Ticket tiếp nhận/i)).toBeInTheDocument();
    expect(screen.getByText(/P1 Khẩn cấp \/ Quá hạn/i)).toBeInTheDocument();
    expect(screen.getAllByText(/AI Chatbot Handover/i).length).toBeGreaterThanOrEqual(1);

    // Wait for tickets to load in table
    await waitFor(() => {
      expect(screen.getByText(/TCK-202609-001/i)).toBeInTheDocument();
    });

    // Check ticket code and details
    expect(screen.getByText(/Nguyễn Văn Hùng/i)).toBeInTheDocument();
    expect(screen.getByText(/NX-88992211/i)).toBeInTheDocument();

    // Click category tab "AI Chatbot Handover"
    const aiTab = screen.getByRole('button', { name: /AI Chatbot Handover/i });
    fireEvent.click(aiTab);

    // Should filter and show AI Chatbot tickets
    expect(screen.getByText(/TCK-202609-001/i)).toBeInTheDocument();
  });
  it('does not substitute demo tickets or local-only claims when the server is unavailable', async () => {
    vi.mocked(opsApiClient.request).mockRejectedValue(new Error('Server unavailable'));
    await expect(fetchCskhTicketsApi()).rejects.toThrow('Server unavailable');
    await expect(createCskhTicketApi({ title: 'Test' })).rejects.toThrow('Server unavailable');
    await expect(updateCskhTicketStatusApi('ticket-1', 'RESOLVED')).rejects.toThrow('Server unavailable');
    await expect(escalateCskhTicketToClaimApi('ticket-1')).rejects.toThrow('Server unavailable');
  });

});
