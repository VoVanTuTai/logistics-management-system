import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';

import {
  useNdrCaseDetailQuery,
  useRescheduleMutation,
  useReturnDecisionMutation,
} from '../../features/ndr/ndr.api';
import type {
  NdrActionResultDto,
  RescheduleInput,
  ReturnDecisionInput,
} from '../../features/ndr/ndr.types';
import { tasksClient, useCourierOptionsQuery } from '../../features/tasks/tasks.api';
import { routePaths } from '../../navigation/routes';
import { getErrorMessage } from '../../services/api/errors';
import { useAuthStore } from '../../store/authStore';
import { queryKeys } from '../../utils/queryKeys';
import { formatDateTime } from '../../utils/format';
import { formatAnyCodeLabel, formatNdrStatusLabel } from '../../utils/logisticsLabels';
import { type NdrActionMode } from './NdrActionForm.schema';
import { formatNdrDisplayCode } from './NdrCasesTable';
import { NdrNextActionForm } from './NdrNextActionForm';

export function NdrCaseDetailPage(): React.JSX.Element {
  const { ndrId = '' } = useParams();
  const session = useAuthStore((state) => state.session);
  const accessToken = session?.tokens.accessToken ?? null;
  const queryClient = useQueryClient();
  const detailQuery = useNdrCaseDetailQuery(accessToken, ndrId);
  const rescheduleMutation = useRescheduleMutation(accessToken, ndrId);
  const returnMutation = useReturnDecisionMutation(accessToken, ndrId);
  const primaryHubCode = useMemo(() => {
    const hubs = (session?.user?.hubCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean);
    return hubs.find((c) => /^\d{5}W\d+$/.test(c)) ?? hubs[0] ?? undefined;
  }, [session?.user?.hubCodes]);
  const targetHubCode =
    detailQuery.data?.reportedHubCode?.trim().toUpperCase() || primaryHubCode;
  const couriersQuery = useCourierOptionsQuery(accessToken, targetHubCode);
  const [selectedCourierId, setSelectedCourierId] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [dispatchMsg, setDispatchMsg] = useState<string | null>(null);
  const [dispatchErr, setDispatchErr] = useState<string | null>(null);
  const [actionMode, setActionMode] = useState<NdrActionMode>('RESCHEDULE');
  const [lastActionName, setLastActionName] =
    useState<'reschedule' | 'return' | null>(null);
  const [lastActionResponse, setLastActionResponse] =
    useState<NdrActionResultDto | null>(null);

  const onDispatchRedelivery = async () => {
    if (!detailQuery.data || !selectedCourierId || dispatching) return;
    setDispatching(true);
    setDispatchErr(null);
    setDispatchMsg(null);
    try {
      await tasksClient.redeliver(accessToken, {
        ndrCaseId: detailQuery.data.id,
        courierId: selectedCourierId,
      });
      setDispatchMsg(
        `Đã điều phối giao lại đơn ${detailQuery.data.shipmentCode} cho bưu tá ${selectedCourierId}.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
        queryClient.invalidateQueries({ queryKey: queryKeys.ndr }),
      ]);
    } catch (err) {
      setDispatchErr(getErrorMessage(err));
    } finally {
      setDispatching(false);
    }
  };

  const onReschedule = async (payload: RescheduleInput) => {
    const response = await rescheduleMutation.mutateAsync(payload);
    setLastActionName('reschedule');
    setLastActionResponse(response);
  };

  const onReturnDecision = async (payload: ReturnDecisionInput) => {
    const response = await returnMutation.mutateAsync(payload);
    setLastActionName('return');
    setLastActionResponse(response);
  };
  const lastActionLabel =
    lastActionName === 'reschedule'
      ? 'dời lịch giao'
      : lastActionName === 'return'
        ? 'hoàn hàng'
        : 'không có';

  if (detailQuery.isLoading) {
    return <p>Đang tải chi tiết NDR...</p>;
  }

  if (detailQuery.isError) {
    return <p style={styles.errorText}>{getErrorMessage(detailQuery.error)}</p>;
  }

  if (!detailQuery.data) {
    return <p>Không tìm thấy case NDR.</p>;
  }

  return (
    <section>
      <h2>Chi tiết NDR</h2>
      <p>
        <Link to={routePaths.ndr}>Quay lại danh sách NDR</Link>
      </p>

      <p>
        <strong>Mã hồ sơ NDR:</strong>{' '}
        <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontWeight: 700, color: '#1e40af' }}>
          {formatNdrDisplayCode(detailQuery.data.id, detailQuery.data.createdAt)}
        </span>
        {detailQuery.data.id !== formatNdrDisplayCode(detailQuery.data.id, detailQuery.data.createdAt) && (
          <span style={{ fontSize: 12, color: '#64748b', marginLeft: 8 }}>
            (ID kỹ thuật: {detailQuery.data.id})
          </span>
        )}
      </p>
      <p>Mã vận đơn: {detailQuery.data.shipmentCode}</p>
      <p>Trạng thái: {formatNdrStatusLabel(detailQuery.data.status)}</p>
      <p>Mã lý do: {formatAnyCodeLabel(detailQuery.data.reasonCode)}</p>
      <p>Cập nhật lúc: {formatDateTime(detailQuery.data.updatedAt)}</p>
      <p>Ghi chú: {detailQuery.data.note ?? 'Không có'}</p>

      <label htmlFor="ndr-next-action">Hành động tiếp theo</label>
      <select
        id="ndr-next-action"
        value={actionMode}
        onChange={(event) => setActionMode(event.target.value as NdrActionMode)}
        style={styles.select}
      >
        <option value="RESCHEDULE">Dời lịch giao</option>
        <option value="RETURN">Hoàn hàng</option>
      </select>

      <NdrNextActionForm
        mode={actionMode}
        isSubmitting={rescheduleMutation.isPending || returnMutation.isPending}
        onReschedule={onReschedule}
        onReturnDecision={onReturnDecision}
      />

      {detailQuery.data.status === 'RESCHEDULED' && (
        <div style={styles.responseBox}>
          <strong>Điều phối giao lại cho bưu tá (Bưu cục {targetHubCode || 'hiện tại'})</strong>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              aria-label="Chọn bưu tá phụ trách giao lại"
              value={selectedCourierId}
              onChange={(e) => setSelectedCourierId(e.target.value)}
              disabled={dispatching || couriersQuery.isLoading}
              style={{ padding: '6px 10px', minWidth: 260 }}
            >
              <option value="">
                {couriersQuery.isLoading ? 'Đang tải danh sách bưu tá...' : 'Chọn bưu tá trong bưu cục'}
              </option>
              {(couriersQuery.data ?? []).map((courier) => (
                <option key={courier.courierId} value={courier.courierId}>
                  {courier.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onDispatchRedelivery}
              disabled={!selectedCourierId || dispatching}
            >
              {dispatching ? 'Đang điều phối...' : 'Điều phối vào app courier'}
            </button>
          </div>
          {dispatchMsg ? <p style={{ color: '#047857', marginTop: 8 }}>{dispatchMsg}</p> : null}
          {dispatchErr ? <p style={styles.errorText}>{dispatchErr}</p> : null}
        </div>
      )}

      {rescheduleMutation.isError ? (
        <p style={styles.errorText}>{getErrorMessage(rescheduleMutation.error)}</p>
      ) : null}
      {returnMutation.isError ? (
        <p style={styles.errorText}>{getErrorMessage(returnMutation.error)}</p>
      ) : null}

      {lastActionResponse ? (
        <div style={styles.responseBox}>
          <strong>Phản hồi hệ thống gần nhất ({lastActionLabel})</strong>
          <pre style={styles.pre}>{JSON.stringify(lastActionResponse, null, 2)}</pre>
        </div>
      ) : null}
    </section>
  );
}

const styles: Record<string, React.CSSProperties> = {
  select: {
    marginTop: 8,
  },
  responseBox: {
    marginTop: 16,
    border: '1px solid #d9def3',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#f8f9ff',
  },
  pre: {
    marginTop: 8,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    fontSize: 13,
  },
  errorText: {
    color: '#b91c1c',
  },
};
