import React from 'react';

import {
  useAiModelsMonitoringQuery,
  useProbeAiModelsMutation,
} from '../../features/ai-monitoring/aiMonitoring.api';
import type { IntegratedAiModelStatusDto } from '../../features/ai-monitoring/aiMonitoring.types';
import { getErrorMessage } from '../../services/api/errors';
import { useAuthStore } from '../../store/authStore';
import './AiModelsMonitoringPage.css';

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatTime(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function renderConfigStatusBadge(status: IntegratedAiModelStatusDto['configStatus']) {
  if (status === 'READY') {
    return <span className="ai-status-badge ai-status-badge--ok">Sẵn sàng</span>;
  }
  if (status === 'ACTIVE_FALLBACK') {
    return <span className="ai-status-badge ai-status-badge--warn">Dự phòng</span>;
  }
  if (status === 'STANDBY') {
    return <span className="ai-status-badge ai-status-badge--neutral">Standby</span>;
  }
  return <span className="ai-status-badge ai-status-badge--error">Thiếu Key</span>;
}

function renderProbeStatusBadge(model: IntegratedAiModelStatusDto) {
  if (model.probeStatus === 'HEALTHY') {
    return (
      <span className="ai-status-badge ai-status-badge--ok">
        <span className="ai-status-dot" />
        ONLINE{model.probeLatencyMs !== null ? ` · ${model.probeLatencyMs}ms` : ''}
      </span>
    );
  }
  if (model.probeStatus === 'ACTIVE_FALLBACK') {
    return <span className="ai-status-badge ai-status-badge--warn">FALLBACK</span>;
  }
  if (model.probeStatus === 'ERROR') {
    return (
      <span
        className="ai-status-badge ai-status-badge--error"
        title={model.probeError || 'Lỗi kết nối'}
      >
        <span className="ai-status-dot" />
        LỖI
      </span>
    );
  }
  if (model.probeStatus === 'MISSING_API_KEY') {
    return <span className="ai-status-badge ai-status-badge--error">THIẾU KEY</span>;
  }
  return <span className="ai-status-badge ai-status-badge--neutral">Chưa ping</span>;
}

function getOverallStatusMeta(
  status: 'HEALTHY' | 'DEGRADED' | 'OFFLINE_FALLBACK',
): { label: string; badgeClass: string } {
  if (status === 'HEALTHY') {
    return { label: 'ỔN ĐỊNH', badgeClass: 'ai-status-badge--ok' };
  }
  if (status === 'DEGRADED') {
    return { label: 'CẢNH BÁO', badgeClass: 'ai-status-badge--warn' };
  }
  return { label: 'OFFLINE', badgeClass: 'ai-status-badge--error' };
}

function formatSessionBackend(backend: 'redis' | 'postgres' | 'file' | 'memory'): string {
  switch (backend) {
    case 'redis':
      return 'Redis + Memory';
    case 'postgres':
      return 'PostgreSQL';
    case 'file':
      return 'JSON Snapshot';
    default:
      return 'In-Memory TTL';
  }
}

export function AiModelsMonitoringPage(): React.JSX.Element {
  const session = useAuthStore((state) => state.session);
  const accessToken = session?.tokens.accessToken ?? null;

  const monitoringQuery = useAiModelsMonitoringQuery(accessToken);
  const probeMutation = useProbeAiModelsMutation(accessToken);

  const snapshot = monitoringQuery.data;
  const errorMessage = monitoringQuery.isError
    ? getErrorMessage(monitoringQuery.error)
    : probeMutation.isError
    ? getErrorMessage(probeMutation.error)
    : null;
  const overallMeta = snapshot ? getOverallStatusMeta(snapshot.overallStatus) : null;

  return (
    <div className="ai-monitor-page" data-testid="ai-models-monitoring-page">
      {/* Compact Header + Meta */}
      <section className="ai-monitor-header">
        <div>
          <div className="ai-monitor-header-title-row">
            <h1>Giám sát Model AI</h1>
            <span className="ai-monitor-readonly-pill">CHẾ ĐỘ CHỈ GIÁM SÁT (READ-ONLY)</span>
            {overallMeta ? (
              <span className={`ai-status-badge ${overallMeta.badgeClass}`}>
                <span className="ai-status-dot" />
                {overallMeta.label}
              </span>
            ) : null}
          </div>
          {snapshot ? (
            <div className="ai-monitor-submeta">
              <span>
                Service: <strong>{snapshot.service}:{snapshot.port}</strong>
              </span>
              <span>
                Uptime: <strong>{formatUptime(snapshot.uptimeSeconds)}</strong>
              </span>
              <span>
                Cập nhật: <strong>{formatTime(snapshot.checkedAt)}</strong>
              </span>
            </div>
          ) : null}
        </div>

        <div className="ai-monitor-actions">
          <button
            type="button"
            className="ai-monitor-btn"
            disabled={monitoringQuery.isFetching || probeMutation.isPending}
            onClick={() => void monitoringQuery.refetch()}
          >
            {monitoringQuery.isFetching ? 'Đang tải...' : 'Làm mới'}
          </button>
          <button
            type="button"
            className="ai-monitor-btn ai-monitor-btn--primary"
            disabled={probeMutation.isPending || monitoringQuery.isLoading}
            onClick={() => probeMutation.mutate()}
          >
            {probeMutation.isPending ? 'Đang ping...' : 'Ping kiểm tra trực tiếp'}
          </button>
        </div>
      </section>

      {errorMessage ? (
        <div className="ai-monitor-banner ai-monitor-banner--error" role="alert">
          <span>
            <strong>Lỗi tải dữ liệu giám sát AI:</strong> {errorMessage}
          </span>
          <button
            type="button"
            className="ai-monitor-btn"
            onClick={() => void monitoringQuery.refetch()}
          >
            Thử lại
          </button>
        </div>
      ) : null}

      {monitoringQuery.isLoading && !snapshot ? (
        <div className="ai-monitor-banner ai-monitor-banner--loading" role="status">
          Đang tải trạng thái các tác nhân AI...
        </div>
      ) : null}

      {snapshot ? (
        <>
          {/* Compact 4 KPI Strip */}
          <section className="ai-monitor-kpi-grid" aria-label="Chỉ số tổng quan AI">
            <article className="ai-monitor-kpi-card">
              <span className="ai-monitor-kpi-label">Tác nhân AI</span>
              <div className="ai-monitor-kpi-value">
                {snapshot.summary.readyModels} / {snapshot.summary.totalModels}
              </div>
              <div className="ai-monitor-kpi-sub">
                {snapshot.summary.healthyProbedModels} đã ping OK
              </div>
            </article>

            <article className="ai-monitor-kpi-card">
              <span className="ai-monitor-kpi-label">Lượt gọi LLM</span>
              <div className="ai-monitor-kpi-value">
                {new Intl.NumberFormat('vi-VN').format(snapshot.summary.totalRuntimeCalls)}
              </div>
              <div className="ai-monitor-kpi-sub">
                Lỗi: {snapshot.summary.totalRuntimeErrors}
              </div>
            </article>

            <article className="ai-monitor-kpi-card">
              <span className="ai-monitor-kpi-label">Kho Hybrid RAG</span>
              <div className="ai-monitor-kpi-value">
                {new Intl.NumberFormat('vi-VN').format(snapshot.knowledgeBase.totalChunks)} chunks
              </div>
              <div className="ai-monitor-kpi-sub">
                {snapshot.knowledgeBase.totalMarkdownFiles} file · {snapshot.knowledgeBase.dimensions}d
              </div>
            </article>

            <article className="ai-monitor-kpi-card">
              <span className="ai-monitor-kpi-label">Bộ nhớ hội thoại</span>
              <div className="ai-monitor-kpi-value" style={{ fontSize: 16 }}>
                {formatSessionBackend(snapshot.sessionStore.backend)}
              </div>
              <div className="ai-monitor-kpi-sub">
                {snapshot.sessionStore.activeMemorySessions} phiên đang hoạt động
              </div>
            </article>
          </section>

          {/* Single Unified 4-Agent Table (No Duplication) */}
          <section className="ai-monitor-section">
            <div className="ai-monitor-section-header">
              <h2>4 Tác nhân AI (HMAS LangGraph)</h2>
              <span className="ai-monitor-section-note">
                Chỉ hiển thị trạng thái kết nối — API Key ẩn trên server
              </span>
            </div>

            <div className="ai-monitor-table-wrap">
              <table className="ai-monitor-table">
                <thead>
                  <tr>
                    <th style={{ width: 44 }}>#</th>
                    <th>Tác nhân</th>
                    <th>Nhà cung cấp</th>
                    <th>Model ID</th>
                    <th>Key</th>
                    <th>Trạng thái Ping</th>
                    <th>Gọi / Độ trễ TB</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.models.map((model, idx) => (
                    <tr key={model.id} title={model.responsibility}>
                      <td>
                        <span className="ai-step-tag">0{idx + 1}</span>
                      </td>
                      <td>
                        <strong>{model.role}</strong>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: '#475569' }}>{model.provider}</td>
                      <td>
                        <span className="ai-model-code">{model.model}</span>
                      </td>
                      <td>{renderConfigStatusBadge(model.configStatus)}</td>
                      <td>{renderProbeStatusBadge(model)}</td>
                      <td style={{ whiteSpace: 'nowrap', color: '#475569' }}>
                        <strong>{model.runtime.totalCalls}</strong> gọi
                        {model.runtime.avgLatencyMs > 0 ? ` · ${model.runtime.avgLatencyMs}ms` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Compact 2-column Footer */}
          <div className="ai-monitor-two-col">
            <section className="ai-monitor-section">
              <div className="ai-monitor-section-header">
                <h2>Kho Tri thức RAG & Session</h2>
                <span className="ai-monitor-section-note">
                  {snapshot.knowledgeBase.embeddingModel}
                </span>
              </div>
              <div className="ai-compact-body">
                <div>
                  Session: <strong>{snapshot.sessionStore.details}</strong>
                </div>
                <div className="ai-kb-file-list">
                  {snapshot.knowledgeBase.files.map((file) => (
                    <span key={file} className="ai-kb-file-chip">
                      {file}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            <section className="ai-monitor-section">
              <div className="ai-monitor-section-header">
                <h2>Guardrails đang kích hoạt ({snapshot.guardrails.length})</h2>
                <span className="ai-monitor-section-note">Rê chuột xem mô tả</span>
              </div>
              <div className="ai-compact-body" style={{ gap: 0 }}>
                {snapshot.guardrails.map((rule) => (
                  <div
                    key={rule.code}
                    className="ai-guardrail-row"
                    title={rule.description}
                  >
                    <span className="ai-guardrail-name">{rule.name}</span>
                    <span className="ai-status-badge ai-status-badge--ok">ACTIVE</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
