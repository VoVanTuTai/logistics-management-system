import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiModelsMonitoringSnapshotDto } from '../features/ai-monitoring/aiMonitoring.types';
import { AiModelsMonitoringPage } from '../pages/ai-monitoring/AiModelsMonitoringPage';
import { useAuthStore } from '../store/authStore';

const mockSnapshot: AiModelsMonitoringSnapshotDto = {
  readOnly: true,
  service: 'chatbot-service',
  port: 3013,
  architecture: 'Heterogeneous Multi-Agent System (LangGraph StateGraph + Hybrid RAG)',
  overallStatus: 'HEALTHY',
  startedAt: '2026-12-09T02:00:00.000Z',
  uptimeSeconds: 3665,
  checkedAt: '2026-12-09T03:01:05.000Z',
  probed: false,
  summary: {
    totalModels: 4,
    readyModels: 4,
    healthyProbedModels: 4,
    totalRuntimeCalls: 42,
    totalRuntimeErrors: 1,
  },
  models: [
    {
      id: 'supervisor-agent',
      stepOrder: 1,
      role: 'Supervisor Agent (Điều phối & Định tuyến)',
      roleCode: 'SUPERVISOR',
      provider: 'Google AI Studio (Gemini)',
      model: 'gemini-2.5-flash',
      secondaryModel: 'gemini-flash-lite-latest',
      category: 'LLM_AGENT',
      apiKeyConfigured: true,
      configStatus: 'READY',
      probeStatus: 'HEALTHY',
      probeLatencyMs: 312,
      probeError: null,
      lastProbedAt: '2026-12-09T03:01:05.000Z',
      responsibility: 'Điều phối ý định đa lượt và chọn nhánh Agent.',
      runtime: {
        totalCalls: 20,
        successCalls: 20,
        errorCalls: 0,
        avgLatencyMs: 340,
        lastLatencyMs: 312,
        lastUsedAt: '2026-12-09T03:00:00.000Z',
        lastError: null,
      },
    },
    {
      id: 'knowledge-agent',
      stepOrder: 2,
      role: 'Knowledge Agent (Tri thức Hybrid RAG)',
      roleCode: 'KNOWLEDGE_RAG',
      provider: 'Groq Cloud LPU',
      model: 'qwen/qwen3-32b',
      category: 'LLM_AGENT',
      apiKeyConfigured: true,
      configStatus: 'READY',
      probeStatus: 'HEALTHY',
      probeLatencyMs: 215,
      probeError: null,
      lastProbedAt: '2026-12-09T03:01:05.000Z',
      responsibility: 'Trả lời chính sách bưu chính từ Hybrid RAG.',
      runtime: {
        totalCalls: 12,
        successCalls: 11,
        errorCalls: 1,
        avgLatencyMs: 240,
        lastLatencyMs: 215,
        lastUsedAt: '2026-12-09T03:00:10.000Z',
        lastError: null,
      },
    },
    {
      id: 'operation-agent',
      stepOrder: 3,
      role: 'Operation Agent (Thực thi Tool & Nghiệp vụ)',
      roleCode: 'OPERATION_TOOLS',
      provider: 'Groq Cloud LPU',
      model: 'openai/gpt-oss-120b',
      category: 'LLM_AGENT',
      apiKeyConfigured: true,
      configStatus: 'READY',
      probeStatus: 'HEALTHY',
      probeLatencyMs: 280,
      probeError: null,
      lastProbedAt: '2026-12-09T03:01:05.000Z',
      responsibility: 'Thực thi Function Calling với Microservices.',
      runtime: {
        totalCalls: 10,
        successCalls: 10,
        errorCalls: 0,
        avgLatencyMs: 290,
        lastLatencyMs: 280,
        lastUsedAt: '2026-12-09T03:00:20.000Z',
        lastError: null,
      },
    },
    {
      id: 'validation-gatekeeper',
      stepOrder: 4,
      role: 'Validation Gatekeeper (Kiểm định & An toàn)',
      roleCode: 'VALIDATION_GATEKEEPER',
      provider: 'Groq Safeguard',
      model: 'openai/gpt-oss-safeguard-20b',
      category: 'SAFETY_GUARD',
      apiKeyConfigured: true,
      configStatus: 'READY',
      probeStatus: 'HEALTHY',
      probeLatencyMs: 190,
      probeError: null,
      lastProbedAt: '2026-12-09T03:01:05.000Z',
      responsibility: 'Kiểm duyệt đầu ra và chống Prompt Injection.',
      runtime: {
        totalCalls: 0,
        successCalls: 0,
        errorCalls: 0,
        avgLatencyMs: 0,
        lastLatencyMs: null,
        lastUsedAt: null,
        lastError: null,
      },
    },
  ],
  knowledgeBase: {
    totalMarkdownFiles: 4,
    files: ['shipping-policy.md', 'claims-sop.md'],
    totalChunks: 128,
    dimensions: 3072,
    embeddingModel: 'models/gemini-embedding-001',
    updatedAt: '2026-12-08T12:00:00.000Z',
  },
  sessionStore: {
    backend: 'redis',
    persistent: true,
    details: 'Redis RESP2 + Memory L1 cache',
    activeMemorySessions: 3,
  },
  guardrails: [
    {
      code: 'OWNER_ISOLATION',
      name: 'Cách ly dữ liệu đơn hàng theo chủ sở hữu',
      status: 'ACTIVE',
      description: 'Bắt buộc đối khớp JWT và SĐT chủ đơn.',
    },
  ],
};

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  mutate: vi.fn(),
  queryData: null as AiModelsMonitoringSnapshotDto | undefined | null,
  queryError: null as Error | null,
}));

vi.mock('../features/ai-monitoring/aiMonitoring.api', () => ({
  useAiModelsMonitoringQuery: () => ({
    data: mocks.queryData,
    error: mocks.queryError,
    isError: Boolean(mocks.queryError),
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
  }),
  useProbeAiModelsMutation: () => ({
    mutate: mocks.mutate,
    isPending: false,
    isError: false,
    error: null,
  }),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiModelsMonitoringPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.refetch.mockReset();
  mocks.mutate.mockReset();
  mocks.queryData = mockSnapshot;
  mocks.queryError = null;
  useAuthStore.getState().setSession({
    user: {
      id: '10000001',
      username: '10000001',
      displayName: 'System Admin',
      phone: null,
      roles: ['SYSTEM_ADMIN'],
      hubCodes: [],
    },
    tokens: {
      accessToken: 'admin-token',
      refreshToken: 'refresh-token',
      tokenType: 'Bearer',
      accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      refreshTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    },
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().clearSession();
});

describe('AiModelsMonitoringPage (Read-Only)', () => {
  it('renders read-only monitoring badge, integrated AI models, RAG metrics, and guardrails without edit inputs', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText(/CHẾ ĐỘ CHỈ GIÁM SÁT \(READ-ONLY\)/i)).toBeInTheDocument();
    expect(screen.getAllByText('gemini-2.5-flash').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('qwen/qwen3-32b').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('openai/gpt-oss-120b').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('openai/gpt-oss-safeguard-20b').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/128 chunks/i)).toBeInTheDocument();
    expect(screen.getByText(/Cách ly dữ liệu đơn hàng theo chủ sở hữu/i)).toBeInTheDocument();

    // Verify strictly read-only: no text/password inputs or save buttons
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /lưu/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: /Ping kiểm tra trực tiếp/i }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Làm mới/i }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it('displays error banner cleanly when chatbot-service is unreachable', () => {
    mocks.queryData = undefined;
    mocks.queryError = new Error('Chatbot AI Service hiện không phản hồi');

    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Chatbot AI Service hiện không phản hồi/i,
    );
  });
});
