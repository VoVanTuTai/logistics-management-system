import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { readCskhTickets } from '../features/cskh/cskh.data';
import {
  OpsNotificationsModal,
  buildCskhTicketHandlingPath,
  type OpsNotificationItem,
} from '../features/notifications/OpsNotificationsModal';
import { routePaths } from '../navigation/routes';
import CustomerServiceTicketsPage from '../pages/function-groups/service-quality/cskh/CustomerServiceTicketsPage';
import { opsApiClient } from '../services/api/client';
import { opsEndpoints } from '../services/api/endpoints';

const SAMPLE_ITEMS: OpsNotificationItem[] = [
  {
    id: 'shipment:333100000001',
    kind: 'SHIPMENT',
    title: 'Đơn mới trong ngày · 333100000001',
    description: 'Giày thể thao • Người nhận: Anh Minh (CREATED)',
    timestampMs: Date.now(),
    timeLabel: '09:15',
    targetPath: routePaths.shipmentDetail('333100000001'),
  },
  {
    id: 'cskh:TCK-001',
    kind: 'CSKH',
    title: 'Khiếu nại mới · TCK-001 (333100000001)',
    description: 'Khách báo bể vỡ kiện hàng',
    timestampMs: Date.now() - 60000,
    timeLabel: '09:14',
    targetPath: buildCskhTicketHandlingPath('TCK-001'),
    actionLabel: 'Xử lý khiếu nại',
  },
];

function Harness({ onSelect }: { onSelect?: (item: OpsNotificationItem) => void }) {
  const [items, setItems] = useState(SAMPLE_ITEMS);
  return (
    <OpsNotificationsModal
      isOpen={true}
      onClose={vi.fn()}
      notifications={items}
      isLoading={false}
      todayDateLabel="08/12/2026"
      onDismissOne={(id) => setItems((prev) => prev.filter((item) => item.id !== id))}
      onDismissAll={() => setItems([])}
      onSelectNotification={onSelect}
    />
  );
}

describe('OpsNotificationsModal', () => {
  it('renders today notifications and removes individual items when clicking X without triggering row navigation', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(<Harness onSelect={onSelect} />);

    expect(screen.getByText('Thông báo mới trong ngày (2)')).toBeInTheDocument();
    expect(screen.getByText('Đơn mới trong ngày · 333100000001')).toBeInTheDocument();
    expect(screen.getByText('Khiếu nại mới · TCK-001 (333100000001)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Xóa thông báo Đơn mới trong ngày · 333100000001' }));

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByText('Đơn mới trong ngày · 333100000001')).not.toBeInTheDocument();
    expect(screen.getByText('Thông báo mới trong ngày (1)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Xóa tất cả/i }));

    expect(screen.getByText('Không có thông báo mới trong ngày')).toBeInTheDocument();
  });

  it('navigates to the CSKH complaint handling page with ticket query param when clicking a complaint notification card', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(<Harness onSelect={onSelect} />);

    await user.click(screen.getByText('Khiếu nại mới · TCK-001 (333100000001)'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]?.targetPath).toBe(
      `${routePaths.customerServiceTickets}?ticket=TCK-001`,
    );
  });

  it('renders as a non-blocking popover anchored near the bell without a modal backdrop so background controls remain interactive', async () => {
    const user = userEvent.setup();
    const onBackgroundClick = vi.fn();

    render(
      <div>
        <button type="button" onClick={onBackgroundClick}>
          Thao tác khác trên trang
        </button>
        <Harness />
      </div>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Thông báo mới trong ngày' });
    expect(dialog).toHaveClass('ops-notif-popover');
    expect(dialog).toHaveAttribute('aria-modal', 'false');
    expect(document.querySelector('.ops-modal-backdrop')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Thao tác khác trên trang' }));
    expect(onBackgroundClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Thông báo mới trong ngày' })).toBeInTheDocument();
  });

  it('auto-opens the matching complaint ticket drawer on CustomerServiceTicketsPage from ?ticket= query param', async () => {
    const records = JSON.parse(JSON.stringify(readCskhTickets()));
    const spy = vi.spyOn(opsApiClient, 'request').mockImplementation((async (path: string) => {
      if (path === opsEndpoints.cskh.list) return records;
      return [];
    }) as any);

    try {
      render(
        <MemoryRouter initialEntries={[buildCskhTicketHandlingPath('TCK-202609-001')]}>
          <Routes>
            <Route
              path={routePaths.customerServiceTickets}
              element={<CustomerServiceTicketsPage />}
            />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/Tiếp nhận lúc:/i)).toBeInTheDocument();
      });
      expect(screen.getAllByText('TCK-202609-001').length).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });
});
