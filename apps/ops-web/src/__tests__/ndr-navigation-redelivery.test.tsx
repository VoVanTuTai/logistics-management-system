import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Link, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NdrHandlingPage } from '../pages/ndr/NdrHandlingPage';

const { redeliver, useCourierOptionsQueryMock } = vi.hoisted(() => ({
  redeliver: vi.fn().mockResolvedValue({ id: 'new-delivery-task' }),
  useCourierOptionsQueryMock: vi.fn(() => ({ data: [{ courierId: '30002022', label: 'Bưu tá 30002022' }] })),
}));
vi.mock('../store/authStore', () => ({
  useAuthStore: (select: any) =>
    select({
      session: {
        tokens: { accessToken: 'ops-token' },
        user: { hubCodes: ['07912W001', '003079B001'] },
      },
    }),
}));
vi.mock('../features/ndr/ndr.api', () => ({
  useNdrCasesQuery: () => ({ data: [{ id: 'ndr-1', shipmentCode: '333123456789', status: 'RESCHEDULED', rescheduleAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }], refetch: vi.fn() }),
  useRescheduleMutation: () => ({ mutateAsync: vi.fn() }), useReturnDecisionMutation: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('../features/tasks/tasks.api', () => ({
  useTasksQuery: () => ({ data: [], refetch: vi.fn() }),
  useCourierOptionsQuery: useCourierOptionsQueryMock,
  tasksClient: { redeliver },
}));
vi.mock('../pages/function-groups/operations-platform/return-block/ReturnBlockManagementPage', () => ({ ReturnBlockManagementPage: () => <h1>Danh sách chuyển hoàn</h1> }));
vi.mock('../pages/ndr/NdrCasesTable', () => ({ NDR_REASON_MAP: {}, formatNdrDisplayCode: (id: string) => id, exportNdrToExcel: vi.fn(),
  NdrCasesTable: ({ items, onOpenDispatch }: any) => <button onClick={() => onOpenDispatch(items[0])}>Điều phối giao lại thử nghiệm</button>,
}));
function Navigation() { const navigate = useNavigate(); return <><Link to="/ndr?tab=return-block">Mở chuyển hoàn từ menu</Link><button onClick={() => navigate(-1)}>Quay lại</button></>; }
function setup() { render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/ndr?tab=ndr']}><Navigation /><NdrHandlingPage /></MemoryRouter></QueryClientProvider>); }

describe('NDR route and redelivery', () => {
  it('updates when the menu changes only the query string, and follows browser Back', () => {
    setup();
    expect(screen.getByText('Xử lý Giao thất bại (NDR - Non-Delivery Report)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Mở chuyển hoàn từ menu'));
    expect(screen.getByText('Danh sách chuyển hoàn')).toBeInTheDocument();
    expect(screen.queryByText('Xử lý Giao thất bại (NDR - Non-Delivery Report)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Quay lại'));
    expect(screen.getByText('Xử lý Giao thất bại (NDR - Non-Delivery Report)')).toBeInTheDocument();
  });
  it('sends an explicit NDR/courier selection to Dispatch, scopes courier list to branch hub, and shows confirmed success', async () => {
    setup();
    fireEvent.click(screen.getByText('Điều phối giao lại thử nghiệm'));
    expect(useCourierOptionsQueryMock).toHaveBeenCalledWith('ops-token', '07912W001');
    expect(document.querySelector('.ndr-modal-dialog')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Bưu tá phụ trách giao lại'), { target: { value: '30002022' } });
    fireEvent.click(screen.getByText('Điều phối vào app courier'));
    await waitFor(() => expect(redeliver).toHaveBeenCalledWith('ops-token', { ndrCaseId: 'ndr-1', courierId: '30002022' }));
    await waitFor(() => expect(screen.getByText(/Đã điều phối đơn 333123456789/)).toBeInTheDocument());
  });
});
