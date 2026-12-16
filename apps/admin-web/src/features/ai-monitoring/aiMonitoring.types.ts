export interface ModelRuntimeMetricsDto {
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  avgLatencyMs: number;
  lastLatencyMs: number | null;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface IntegratedAiModelStatusDto {
  id: string;
  stepOrder: number;
  role: string;
  roleCode:
    | 'SUPERVISOR'
    | 'KNOWLEDGE_RAG'
    | 'OPERATION_TOOLS'
    | 'VALIDATION_GATEKEEPER'
    | 'EMBEDDING_VECTORIZER'
    | 'FALLBACK_BACKUP';
  provider: string;
  model: string;
  secondaryModel?: string;
  category: 'LLM_AGENT' | 'SAFETY_GUARD' | 'EMBEDDING' | 'FALLBACK';
  apiKeyConfigured: boolean;
  configStatus: 'READY' | 'ACTIVE_FALLBACK' | 'STANDBY' | 'MISSING_KEY';
  probeStatus:
    | 'HEALTHY'
    | 'ERROR'
    | 'NOT_PROBED'
    | 'ACTIVE_FALLBACK'
    | 'MISSING_API_KEY'
    | 'STANDBY';
  probeLatencyMs: number | null;
  probeError: string | null;
  lastProbedAt: string | null;
  responsibility: string;
  runtime: ModelRuntimeMetricsDto;
}

export interface AiGuardrailPolicyDto {
  code: string;
  name: string;
  status: 'ACTIVE';
  description: string;
}

export interface AiModelsMonitoringSnapshotDto {
  readOnly: true;
  service: string;
  port: number;
  architecture: string;
  overallStatus: 'HEALTHY' | 'DEGRADED' | 'OFFLINE_FALLBACK';
  startedAt: string;
  uptimeSeconds: number;
  checkedAt: string;
  probed: boolean;
  summary: {
    totalModels: number;
    readyModels: number;
    healthyProbedModels: number;
    totalRuntimeCalls: number;
    totalRuntimeErrors: number;
  };
  models: IntegratedAiModelStatusDto[];
  knowledgeBase: {
    totalMarkdownFiles: number;
    files: string[];
    totalChunks: number;
    dimensions: number;
    embeddingModel: string;
    updatedAt: string | null;
  };
  sessionStore: {
    backend: 'redis' | 'postgres' | 'file' | 'memory';
    persistent: boolean;
    details: string;
    activeMemorySessions: number;
  };
  guardrails: AiGuardrailPolicyDto[];
}
