import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  PackagePlus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';

import { routePaths } from '../../navigation/routes';
import { fetchCskhTicketsApi } from '../cskh/cskh.data';
import { useNdrCasesQuery } from '../ndr/ndr.hooks';
import { useShipmentsQuery } from '../shipments/shipments.hooks';
import type { HubDto } from '../masterdata/masterdata.types';

export interface OpsNotificationItem {
  id: string;
  kind: 'SHIPMENT' | 'CSKH' | 'NDR';
  title: string;
  description: string;
  timestampMs: number;
  timeLabel: string;
  targetPath?: string;
  actionLabel?: string;
}

export function buildCskhTicketHandlingPath(ticketIdentifier?: string | null): string {
  const trimmed = (ticketIdentifier ?? '').trim();
  if (!trimmed) return routePaths.customerServiceTickets;
  return `${routePaths.customerServiceTickets}?ticket=${encodeURIComponent(trimmed)}`;
}

function getLocalTodayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getStartOfLocalTodayIso(now = new Date()): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return start.toISOString();
}

function isSameLocalDay(isoOrDate?: string | null, todayKey = getLocalTodayKey()): boolean {
  if (!isoOrDate) return false;
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return false;
  return getLocalTodayKey(parsed) === todayKey;
}

function formatTimeHm(isoOrDate?: string | null): string {
  if (!isoOrDate) return 'Hôm nay';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return 'Hôm nay';
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function getDismissStorageKey(userKey: string, todayKey: string): string {
  return `nexus.ops.dismissed-notifications.${userKey || 'anon'}.${todayKey}`;
}

function readDismissedIds(storageKey: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function writeDismissedIds(storageKey: string, ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

const SHIPMENT_STATUS_LABELS_VI: Record<string, string> = {
  CREATED: 'Đã tạo',
  PICKUP_REQUESTED: 'Chờ lấy hàng',
  PICKUP_ASSIGNED: 'Chờ lấy hàng',
  TASK_ASSIGNED: 'Chờ lấy hàng',
  PICKED_UP: 'Đã nhận hàng',
  PICKUP_COMPLETED: 'Đã nhận hàng',
  BAGGED: 'Đóng bao',
  MANIFEST_SEALED: 'Đang luân chuyển',
  IN_TRANSIT: 'Đang luân chuyển',
  MANIFEST_RECEIVED: 'Xe đến',
  MANIFEST_UNSEALED: 'Gỡ bao',
  SCAN_INBOUND: 'Hàng đến',
  INBOUND_AT_HUB: 'Hàng đến',
  SCAN_OUTBOUND: 'Gửi hàng',
  OUTBOUND_FROM_HUB: 'Gửi hàng',
  OUT_FOR_DELIVERY: 'Đang phát hàng',
  DELIVERING: 'Đang phát hàng',
  DELIVERED: 'Ký nhận',
  DELIVERY_FAILED: 'Giao thất bại',
  NDR_CREATED: 'Ghi nhận NDR',
  EXCEPTION: 'Sự cố ngoại lệ',
  RETURNING: 'Đang hoàn hàng',
  RETURNED: 'Đã hoàn hàng',
  CANCELLED: 'Đã hủy',
};

function formatShipmentStatusVi(status?: string | null): string {
  if (!status) return '';
  const key = status.trim().toUpperCase();
  return SHIPMENT_STATUS_LABELS_VI[key] || status;
}

function hubCodeMatchesScope(targetHubCode?: string | null, scopedHubCodes?: string[]): boolean {
  if (!scopedHubCodes || scopedHubCodes.length === 0) return true;
  const target = (targetHubCode || '').trim().toUpperCase();
  if (!target) return false;

  return scopedHubCodes.some((rawAssigned) => {
    const assigned = (rawAssigned || '').trim().toUpperCase();
    if (!assigned) return false;
    if (assigned === '000HQ001' || /^\d{3}HQ\d+$/.test(assigned)) return true;
    if (target === assigned) return true;
    // Provincial hub (003079B001) covers child ward hubs in same province (07904W001)
    if (/^\d{6}B\d+$/.test(assigned) && /^\d{5}W\d+$/.test(target)) {
      return assigned.slice(3, 6) === target.slice(0, 3);
    }
    // Regional hub (003S001) covers child provincial hubs in same region (003079B001)
    if (/^\d{3}[A-Z]\d{3}$/.test(assigned) && /^\d{6}B\d+$/.test(target)) {
      return assigned.slice(0, 3) === target.slice(0, 3);
    }
    return false;
  });
}

export function useOpsTodayNotifications(params: {
  accessToken: string | null;
  userKey: string;
  scopedHubCodes?: string[];
  isOpen?: boolean;
}) {
  const { accessToken, userKey, scopedHubCodes, isOpen } = params;
  const todayKey = getLocalTodayKey();
  const startOfTodayIso = useMemo(() => getStartOfLocalTodayIso(), [todayKey]);
  const storageKey = useMemo(() => getDismissStorageKey(userKey, todayKey), [userKey, todayKey]);

  const [dismissedIds, setDismissedIds] = useState<string[]>(() => readDismissedIds(storageKey));

  useEffect(() => {
    setDismissedIds(readDismissedIds(storageKey));
  }, [storageKey]);

  const shipmentsQuery = useShipmentsQuery(
    accessToken,
    {
      createdFrom: startOfTodayIso,
      limit: 20,
      ...(scopedHubCodes && scopedHubCodes.length > 0 ? { hubCodes: scopedHubCodes } : {}),
    },
    {
      enabled: Boolean(accessToken),
      refetchInterval: isOpen ? 15000 : 45000,
    },
  );

  const ndrQuery = useNdrCasesQuery(
    accessToken,
    {},
    {
      enabled: Boolean(accessToken),
      refetchInterval: isOpen ? 15000 : 45000,
    },
  );

  const cskhQuery = useQuery({
    queryKey: ['ops-today-notifications-cskh', todayKey, userKey],
    queryFn: () => fetchCskhTicketsApi(),
    enabled: Boolean(accessToken),
    refetchInterval: isOpen ? 15000 : 45000,
    retry: false,
  });

  const allTodayItems = useMemo<OpsNotificationItem[]>(() => {
    const items: OpsNotificationItem[] = [];
    const hasHubScope = Boolean(scopedHubCodes && scopedHubCodes.length > 0);
    const scopedShipmentCodes = new Set<string>();

    const shipments = Array.isArray(shipmentsQuery.data) ? shipmentsQuery.data : [];
    for (const s of shipments) {
      if (s.shipmentCode) scopedShipmentCodes.add(s.shipmentCode.toUpperCase());
      if (!isSameLocalDay(s.createdAt, todayKey)) continue;
      const meta = (s.metadata && typeof s.metadata === 'object' ? s.metadata : {}) as Record<string, any>;
      const itemName = meta?.package?.itemName || meta?.itemName || s.parcelType || 'Bưu phẩm';
      const receiverName = s.receiverName || meta?.receiver?.name || '';
      const ts = new Date(s.createdAt).getTime() || Date.now();
      items.push({
        id: `shipment:${s.shipmentCode}`,
        kind: 'SHIPMENT',
        title: `Đơn mới trong ngày · ${s.shipmentCode}`,
        description: `${itemName}${receiverName ? ` • Người nhận: ${receiverName}` : ''} (${formatShipmentStatusVi(s.currentStatus)})`,
        timestampMs: ts,
        timeLabel: formatTimeHm(s.createdAt),
        targetPath: routePaths.shipmentDetail(encodeURIComponent(s.shipmentCode)),
      });
    }

    const tickets = Array.isArray(cskhQuery.data) ? cskhQuery.data : [];
    for (const t of tickets) {
      if (!isSameLocalDay(t.createdAt, todayKey)) continue;
      if (hasHubScope && t.assignedHubCode && !hubCodeMatchesScope(t.assignedHubCode, scopedHubCodes)) {
        continue;
      }
      const ts = new Date(t.createdAt).getTime() || Date.now();
      const ticketIdentifier = t.ticketCode || t.id;
      const summaryText = [
        t.customerName ? `Khách: ${t.customerName}` : null,
        t.title || t.description || 'Phiếu khiếu nại mới cần tiếp nhận xử lý.',
      ]
        .filter(Boolean)
        .join(' • ');
      items.push({
        id: `cskh:${ticketIdentifier}`,
        kind: 'CSKH',
        title: `Khiếu nại mới · ${t.ticketCode}${t.shipmentCode ? ` (${t.shipmentCode})` : ''}`,
        description: summaryText,
        timestampMs: ts,
        timeLabel: formatTimeHm(t.createdAt),
        targetPath: buildCskhTicketHandlingPath(ticketIdentifier),
        actionLabel: 'Xử lý khiếu nại',
      });
    }

    const ndrCases = Array.isArray(ndrQuery.data) ? ndrQuery.data : [];
    for (const n of ndrCases) {
      const refTime = n.updatedAt || n.createdAt;
      if (!isSameLocalDay(refTime, todayKey)) continue;
      if (
        hasHubScope &&
        !hubCodeMatchesScope(n.reportedHubCode, scopedHubCodes) &&
        !scopedShipmentCodes.has((n.shipmentCode || '').toUpperCase())
      ) {
        continue;
      }
      const ts = new Date(refTime).getTime() || Date.now();
      items.push({
        id: `ndr:${n.id}:${n.status}`,
        kind: 'NDR',
        title: `Cập nhật NDR / Giao lại · ${n.shipmentCode}`,
        description: n.note || `Trạng thái NDR: ${n.status}`,
        timestampMs: ts,
        timeLabel: formatTimeHm(refTime),
        targetPath: routePaths.ndr,
      });
    }

    items.sort((a, b) => b.timestampMs - a.timestampMs);
    return items;
  }, [shipmentsQuery.data, cskhQuery.data, ndrQuery.data, scopedHubCodes, todayKey]);

  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);
  const notifications = useMemo(
    () => allTodayItems.filter((item) => !dismissedSet.has(item.id)),
    [allTodayItems, dismissedSet],
  );

  const dismissOne = useCallback(
    (id: string) => {
      setDismissedIds((prev) => {
        if (prev.includes(id)) return prev;
        const next = [...prev, id];
        writeDismissedIds(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );

  const dismissAll = useCallback(() => {
    setDismissedIds((prev) => {
      const merged = Array.from(new Set([...prev, ...allTodayItems.map((item) => item.id)]));
      writeDismissedIds(storageKey, merged);
      return merged;
    });
  }, [allTodayItems, storageKey]);

  return {
    notifications,
    totalCount: notifications.length,
    isLoading: shipmentsQuery.isLoading && ndrQuery.isLoading && cskhQuery.isLoading,
    todayDateLabel: new Date().toLocaleDateString('vi-VN'),
    dismissOne,
    dismissAll,
  };
}

export interface OpsNotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: OpsNotificationItem[];
  isLoading: boolean;
  todayDateLabel: string;
  currentOperatorHub?: HubDto | null;
  anchorRef?: React.RefObject<HTMLElement | null>;
  onDismissOne: (id: string) => void;
  onDismissAll: () => void;
  onSelectNotification?: (item: OpsNotificationItem) => void;
}

interface PopoverPosition {
  top: number;
  left?: number;
  right?: number;
  width: number;
  arrowLeft?: number;
}

export function OpsNotificationsModal({
  isOpen,
  onClose,
  notifications,
  isLoading,
  todayDateLabel,
  currentOperatorHub,
  anchorRef,
  onDismissOne,
  onDismissAll,
  onSelectNotification,
}: OpsNotificationsModalProps): React.JSX.Element | null {
  const [position, setPosition] = useState<PopoverPosition>({
    top: 58,
    right: 16,
    width: 400,
  });

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const viewportMargin = 12;
    const width = Math.min(400, Math.max(280, window.innerWidth - viewportMargin * 2));
    const anchorEl = anchorRef?.current;
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        const left = Math.min(
          Math.max(viewportMargin, rect.right - width),
          window.innerWidth - width - viewportMargin,
        );
        const top = Math.max(viewportMargin, rect.bottom + 10);
        const arrowLeft = Math.min(Math.max(18, rect.left + rect.width / 2 - left), width - 18);
        setPosition({ top, left, width, arrowLeft });
        return;
      }
    }
    setPosition({ top: 58, right: 16, width });
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, updatePosition]);

  if (!isOpen) return null;

  const renderIcon = (kind: OpsNotificationItem['kind']) => {
    if (kind === 'CSKH') {
      return (
        <div className="ops-notif-icon-box" style={{ backgroundColor: '#fef2f2', color: '#dc2626' }}>
          <ShieldAlert size={18} aria-hidden="true" />
        </div>
      );
    }
    if (kind === 'NDR') {
      return (
        <div className="ops-notif-icon-box" style={{ backgroundColor: '#fef3c7', color: '#d97706' }}>
          <AlertTriangle size={18} aria-hidden="true" />
        </div>
      );
    }
    return (
      <div className="ops-notif-icon-box" style={{ backgroundColor: '#eff6ff', color: '#2563eb' }}>
        <PackagePlus size={18} aria-hidden="true" />
      </div>
    );
  };

  const popoverStyle: React.CSSProperties = {
    top: `${position.top}px`,
    width: `${position.width}px`,
    ...(position.left !== undefined ? { left: `${position.left}px` } : { right: `${position.right ?? 16}px` }),
  };

  return (
    <div
      className="ops-notif-popover"
      style={popoverStyle}
      role="dialog"
      aria-modal="false"
      aria-label="Thông báo mới trong ngày"
    >
      {position.arrowLeft !== undefined && (
        <span
          className="ops-notif-popover-arrow"
          style={{ left: `${position.arrowLeft}px` }}
          aria-hidden="true"
        />
      )}

      <div className="ops-notif-popover-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <div
            className="ops-modal-header-icon-circle"
            style={{ backgroundColor: '#fef3c7', color: '#d97706', width: 32, height: 32, flexShrink: 0 }}
          >
            <BellRing size={16} aria-hidden="true" />
          </div>
          <div style={{ minWidth: 0 }}>
            <h3 className="ops-modal-title" style={{ fontSize: 14 }}>
              Thông báo mới trong ngày ({notifications.length})
            </h3>
            <p
              className="ops-modal-subtitle"
              style={{
                fontSize: 11.5,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              Ngày {todayDateLabel}
              {currentOperatorHub ? ` · ${currentOperatorHub.name} (${currentOperatorHub.code})` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="ops-modal-close-btn"
          onClick={onClose}
          aria-label="Đóng"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="ops-notif-popover-body">
        {isLoading ? (
          <div className="ops-notif-empty">Đang tải thông báo mới trong ngày...</div>
        ) : notifications.length === 0 ? (
          <div className="ops-notif-empty">
            <CheckCircle2 size={30} style={{ color: '#10b981', marginBottom: 8 }} aria-hidden="true" />
            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 13.5 }}>
              Không có thông báo mới trong ngày
            </div>
            <div style={{ color: '#64748b', fontSize: 12, marginTop: 4 }}>
              Tất cả thông báo vận đơn, NDR và CSKH hôm nay ({todayDateLabel}) đã được xử lý hoặc xóa.
            </div>
          </div>
        ) : (
          <div className="ops-notif-list">
            {notifications.map((item) => {
              const isClickable = Boolean(item.targetPath && onSelectNotification);
              const actionLabel =
                item.actionLabel || (item.kind === 'CSKH' ? 'Xử lý khiếu nại' : undefined);
              return (
                <div
                  key={item.id}
                  className={`ops-notif-item ops-notif-item--unread${
                    item.kind === 'CSKH' ? ' ops-notif-item--cskh' : ''
                  }${isClickable ? ' ops-notif-item--clickable' : ''}`}
                  style={{ cursor: isClickable ? 'pointer' : 'default', alignItems: 'flex-start' }}
                  role={isClickable ? 'button' : undefined}
                  tabIndex={isClickable ? 0 : undefined}
                  onClick={() => {
                    if (isClickable && onSelectNotification) {
                      onSelectNotification(item);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (!isClickable || !onSelectNotification) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectNotification(item);
                    }
                  }}
                >
                  {renderIcon(item.kind)}
                  <div className="ops-notif-content">
                    <div className="ops-notif-header">
                      <span className="ops-notif-title">{item.title}</span>
                      <span className="ops-notif-time">{item.timeLabel}</span>
                    </div>
                    <div className="ops-notif-desc">{item.description}</div>
                    {actionLabel && isClickable && (
                      <div className="ops-notif-action">
                        <span>{actionLabel}</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="ops-notif-dismiss-btn"
                    aria-label={`Xóa thông báo ${item.title}`}
                    title="Xóa thông báo này"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDismissOne(item.id);
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="ops-notif-popover-footer">
        {notifications.length > 0 ? (
          <button
            type="button"
            className="ops-btn ops-btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#dc2626', padding: '6px 10px', fontSize: 12 }}
            onClick={onDismissAll}
          >
            <Trash2 size={13} aria-hidden="true" />
            <span>Xóa tất cả</span>
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="ops-btn ops-btn-primary"
          style={{ padding: '6px 14px', fontSize: 12 }}
          onClick={onClose}
        >
          Đóng
        </button>
      </div>
    </div>
  );
}
