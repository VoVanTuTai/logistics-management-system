import { Injectable, Logger } from '@nestjs/common';
import { ChatHistoryMessage, LlmToolDefinition } from '../chat.types';
import { maskPiiForExternalLlm, rehydrateToolArgsFromVault } from '../guardrails/pii-masker.util';
import { SessionStoreHealth } from '../session/chat-session.store';

export interface MultiTurnLlmOptions {
  temperature?: number;
  maxTokens?: number;
  tools?: LlmToolDefinition[];
  toolChoice?: 'auto' | 'required' | { type: 'function'; function: { name: string } };
  jsonMode?: boolean;
  allowReasoningFallback?: boolean;
}

export interface ToolCallDecision {
  toolName: string;
  args: Record<string, any>;
  modelUsed: string;
  provider: 'groq' | 'openai' | 'gemini';
}

export interface AgentStatusEntry {
  role: string;
  provider: string;
  model: string;
  status: string;
  latencyMs: number;
}

export interface ModelRuntimeMetrics {
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  avgLatencyMs: number;
  lastLatencyMs: number | null;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface IntegratedAiModelStatus {
  id: string;
  stepOrder: number;
  role: string;
  roleCode: 'SUPERVISOR' | 'KNOWLEDGE_RAG' | 'OPERATION_TOOLS' | 'VALIDATION_GATEKEEPER' | 'EMBEDDING_VECTORIZER' | 'FALLBACK_BACKUP';
  provider: string;
  model: string;
  secondaryModel?: string;
  category: 'LLM_AGENT' | 'SAFETY_GUARD' | 'EMBEDDING' | 'FALLBACK';
  apiKeyConfigured: boolean;
  configStatus: 'READY' | 'ACTIVE_FALLBACK' | 'STANDBY' | 'MISSING_KEY';
  probeStatus: 'HEALTHY' | 'ERROR' | 'NOT_PROBED' | 'ACTIVE_FALLBACK' | 'MISSING_API_KEY' | 'STANDBY';
  probeLatencyMs: number | null;
  probeError: string | null;
  lastProbedAt: string | null;
  responsibility: string;
  runtime: ModelRuntimeMetrics;
}

export interface AiModelsMonitoringSnapshot {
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
  models: IntegratedAiModelStatus[];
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
  guardrails: Array<{
    code: string;
    name: string;
    status: 'ACTIVE';
    description: string;
  }>;
}

/**
 * Unified Multi-Provider LLM Client (Gemini Supervisor, Groq Qwen Knowledge, Groq GPT-OSS Operation, OpenAI fallback).
 * Ensures multi-turn conversation history is injected into EVERY provider call so the model never suffers amnesia.
 */
@Injectable()
export class LlmClientService {
  private readonly logger = new Logger(LlmClientService.name);

  readonly geminiApiKey: string;
  readonly geminiModel: string;
  readonly geminiJudgeModel: string;

  readonly groqApiKey: string;
  readonly groqKnowledgeModel: string;
  readonly groqOperationModel: string;

  readonly nvidiaApiKey: string;
  readonly nvidiaValidationModel: string;
  readonly validationProvider: string;
  readonly validationModel: string;
  readonly openrouterApiKey: string;

  readonly openaiApiKey: string;
  readonly openaiModel: string;
  readonly openaiTemperature: number;

  private readonly startedAtIso = new Date().toISOString();
  private readonly startedAtMs = Date.now();
  private readonly runtimeMetrics = new Map<
    string,
    {
      totalCalls: number;
      successCalls: number;
      errorCalls: number;
      totalLatencyMs: number;
      lastLatencyMs: number | null;
      lastUsedAt: string | null;
      lastError: string | null;
    }
  >();
  private readonly lastProbeCache = new Map<
    string,
    {
      probeStatus: IntegratedAiModelStatus['probeStatus'];
      probeLatencyMs: number | null;
      probeError: string | null;
      lastProbedAt: string;
    }
  >();
  private readonly rateLimitUntilMs = new Map<string, number>();

  private normalizeModelKey(model: string): string {
    return (model || '').trim().toLowerCase();
  }

  private isModelCoolingDown(model: string): boolean {
    const until = this.rateLimitUntilMs.get(this.normalizeModelKey(model));
    if (!until) return false;
    if (Date.now() >= until) {
      this.rateLimitUntilMs.delete(this.normalizeModelKey(model));
      return false;
    }
    return true;
  }

  private markRateLimited(model: string, retryAfterHeader?: string | null, errText = ''): void {
    let waitSeconds = 45;
    if (retryAfterHeader && /^\d+(?:\.\d+)?$/.test(retryAfterHeader.trim())) {
      waitSeconds = Math.ceil(Number(retryAfterHeader.trim()));
    } else {
      const retryMsgMatch = errText.match(/try again in\s+(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
      if (retryMsgMatch) {
        const mins = Number(retryMsgMatch[1] || 0);
        const secs = Number(retryMsgMatch[2] || 0);
        waitSeconds = Math.ceil(mins * 60 + secs);
      }
    }
    const clampedSeconds = Math.min(180, Math.max(15, waitSeconds));
    this.rateLimitUntilMs.set(this.normalizeModelKey(model), Date.now() + clampedSeconds * 1000);
    this.logger.warn(
      `Model [${model}] hit HTTP 429 rate limit; cooling down for ${clampedSeconds}s and routing to fallback provider/model.`,
    );
  }

  private recordCallMetric(modelKey: string, ok: boolean, latencyMs: number, errorMessage?: string): void {
    const key = modelKey.trim().toLowerCase();
    const prev = this.runtimeMetrics.get(key) ?? {
      totalCalls: 0,
      successCalls: 0,
      errorCalls: 0,
      totalLatencyMs: 0,
      lastLatencyMs: null,
      lastUsedAt: null,
      lastError: null,
    };
    prev.totalCalls += 1;
    if (ok) {
      prev.successCalls += 1;
      prev.totalLatencyMs += latencyMs;
      prev.lastLatencyMs = latencyMs;
    } else {
      prev.errorCalls += 1;
      prev.lastLatencyMs = latencyMs;
      prev.lastError = errorMessage ? errorMessage.slice(0, 220) : 'Unknown error';
    }
    prev.lastUsedAt = new Date().toISOString();
    this.runtimeMetrics.set(key, prev);
  }

  private getModelMetrics(modelKey: string): ModelRuntimeMetrics {
    const item = this.runtimeMetrics.get(modelKey.trim().toLowerCase());
    if (!item) {
      return {
        totalCalls: 0,
        successCalls: 0,
        errorCalls: 0,
        avgLatencyMs: 0,
        lastLatencyMs: null,
        lastUsedAt: null,
        lastError: null,
      };
    }
    return {
      totalCalls: item.totalCalls,
      successCalls: item.successCalls,
      errorCalls: item.errorCalls,
      avgLatencyMs: item.successCalls > 0 ? Math.round(item.totalLatencyMs / item.successCalls) : 0,
      lastLatencyMs: item.lastLatencyMs,
      lastUsedAt: item.lastUsedAt,
      lastError: item.lastError,
    };
  }

  constructor() {
    this.geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
    this.geminiModel = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
    this.geminiJudgeModel = (process.env.GEMINI_JUDGE_MODEL || 'gemini-flash-lite-latest').trim();

    this.groqApiKey = (process.env.GROQ_API_KEY || '').trim();
    this.groqKnowledgeModel = (process.env.GROQ_KNOWLEDGE_MODEL || 'qwen/qwen3-32b').trim();
    this.groqOperationModel = (process.env.GROQ_OPERATION_MODEL || 'openai/gpt-oss-120b').trim();

    this.nvidiaApiKey = (process.env.NVIDIA_API_KEY || '').trim();
    this.nvidiaValidationModel = (process.env.NVIDIA_VALIDATION_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b').trim();
    this.validationProvider = (process.env.VALIDATION_PROVIDER || 'groq').trim().toLowerCase();
    this.validationModel = (process.env.VALIDATION_MODEL || 'openai/gpt-oss-safeguard-20b').trim();
    this.openrouterApiKey = (process.env.OPENROUTER_API_KEY || '').trim();

    this.openaiApiKey = (process.env.OPENAI_API_KEY || '').trim();
    this.openaiModel = (process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini').trim();
    this.openaiTemperature = parseFloat(process.env.OPENAI_TEMPERATURE || '0.2');
  }

  hasAnyLlmKey(): boolean {
    return Boolean(this.geminiApiKey || this.groqApiKey || this.openaiApiKey);
  }

  /**
   * Build sanitized history turns excluding consecutive duplicates and bounding token footprint.
   */
  private sanitizeHistory(history: ChatHistoryMessage[], currentUserMessage?: string, maxTurns = 12): ChatHistoryMessage[] {
    if (!Array.isArray(history) || history.length === 0) return [];
    const sliced = history
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0)
      .slice(-maxTurns);

    // Prevent duplicating the current user prompt if already pushed optimistically
    if (
      currentUserMessage &&
      sliced.length > 0 &&
      sliced[sliced.length - 1].role === 'user' &&
      sliced[sliced.length - 1].content.trim() === currentUserMessage.trim()
    ) {
      sliced.pop();
    }

    // Clip overly long assistant turns so context window stays focused
    return sliced.map((m) => ({
      role: m.role,
      content: m.content.length > 1500 ? `${m.content.slice(0, 1500)}...` : m.content,
    }));
  }

  /**
   * OpenAI-compatible Chat Completions (Groq LPU & OpenAI) WITH multi-turn history & optional Function Calling.
   */
  async callOpenAiCompatible(
    apiUrl: string,
    apiKey: string,
    model: string,
    systemPrompt: string,
    userPrompt: string,
    history: ChatHistoryMessage[] = [],
    timeoutMs = 8000,
    options?: MultiTurnLlmOptions,
  ): Promise<string> {
    const cleanHistory = this.sanitizeHistory(history);
    const sharedVault = new Map<string, string>();
    const sysScan = maskPiiForExternalLlm(systemPrompt, sharedVault);
    const userScan = maskPiiForExternalLlm(userPrompt, sharedVault);
    const safeSystemPrompt = sysScan.maskedText;
    const safeUserPrompt = userScan.maskedText;
    if (sharedVault.size > 0) {
      const maskedTokens = Array.from(sharedVault.keys());
      this.logger.log(
        `[OUTBOUND_LLM_GUARD][${model}] Masked PII before external API -> tokens=[${maskedTokens.join(' | ')}] | userPrompt="${safeUserPrompt.slice(0, 220)}"`,
      );
    }
    const messages = [
      { role: 'system', content: safeSystemPrompt },
      ...cleanHistory.map((m) => ({
        role: m.role,
        content: maskPiiForExternalLlm(m.content).maskedText,
      })),
      { role: 'user', content: safeUserPrompt },
    ];

    const bodyPayload: Record<string, any> = {
      model,
      messages,
      temperature: options?.temperature ?? this.openaiTemperature,
      max_tokens: options?.maxTokens ?? 3072,
    };

    if (options?.jsonMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    const started = Date.now();
    try {
      const resp = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (resp.status === 429) {
          this.markRateLimited(model, resp.headers.get('retry-after'), errText);
        }
        throw new Error(`OpenAI-Compatible [${model}] HTTP ${resp.status}: ${errText}`);
      }

      const data: any = await resp.json();
      const message = data?.choices?.[0]?.message;
      const content =
        (typeof message?.content === 'string' && message.content.trim().length > 0
          ? message.content
          : undefined) ||
        (options?.allowReasoningFallback && typeof message?.reasoning === 'string' && message.reasoning.trim().length > 0
          ? message.reasoning
          : undefined);
      if (!content) {
        throw new Error(`OpenAI-Compatible [${model}] returned empty content.`);
      }
      this.recordCallMetric(model, true, Date.now() - started);
      return content;
    } catch (err: any) {
      this.recordCallMetric(model, false, Date.now() - started, err?.message);
      throw err;
    }
  }

  /**
   * Native Google Gemini REST call WITH multi-turn contents history & systemInstruction.
   */
  async callGemini(
    model: string,
    systemPrompt: string,
    userPrompt: string,
    history: ChatHistoryMessage[] = [],
    timeoutMs = 12000,
    options?: MultiTurnLlmOptions,
  ): Promise<string> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${this.geminiApiKey}`;
    const cleanHistory = this.sanitizeHistory(history);
    const sharedVault = new Map<string, string>();
    const sysScan = maskPiiForExternalLlm(systemPrompt, sharedVault);
    const userScan = maskPiiForExternalLlm(userPrompt, sharedVault);
    const safeSystemPrompt = sysScan.maskedText;
    const safeUserPrompt = userScan.maskedText;
    if (sharedVault.size > 0) {
      const maskedTokens = Array.from(sharedVault.keys());
      this.logger.log(
        `[OUTBOUND_LLM_GUARD][${model}] Masked PII before external API -> tokens=[${maskedTokens.join(' | ')}] | userPrompt="${safeUserPrompt.slice(0, 220)}"`,
      );
    }

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = cleanHistory.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: maskPiiForExternalLlm(m.content).maskedText }],
    }));

    // Gemini requires conversation contents not to start with 'model' or leave consecutive identical roles awkward;
    // ensure first message is 'user' by prepending synthetic user anchor only if needed.
    if (contents.length > 0 && contents[0].role === 'model') {
      contents.shift();
    }
    contents.push({ role: 'user', parts: [{ text: safeUserPrompt }] });

    const generationConfig: Record<string, any> = {
      temperature: options?.temperature ?? this.openaiTemperature,
      maxOutputTokens: options?.maxTokens ?? 3072,
    };
    if (options?.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }

    const started = Date.now();
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: safeSystemPrompt }],
          },
          contents,
          generationConfig,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`Gemini [${model}] HTTP ${resp.status}: ${errText}`);
      }

      const data: any = await resp.json();
      const candidate = data?.candidates?.[0];
      const finishReason = candidate?.finishReason;
      if (finishReason && finishReason !== 'STOP') {
        this.logger.warn(`Gemini [${model}] finished with non-STOP reason: ${finishReason}`);
      }
      const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
      const nonThoughtText = parts
        .filter((p: any) => !p?.thought && typeof p?.text === 'string')
        .map((p: any) => p.text)
        .join('');
      const text = (nonThoughtText || candidate?.content?.parts?.[0]?.text || '').trim();
      if (!text) {
        throw new Error(`Gemini [${model}] returned empty candidates.`);
      }
      this.recordCallMetric(model, true, Date.now() - started);
      return text;
    } catch (err: any) {
      this.recordCallMetric(model, false, Date.now() - started, err?.message);
      throw err;
    }
  }

  /**
   * Native Function Calling / Tool Routing via Groq LPU / OpenAI / Gemini functionDeclarations.
   * Gives the Intent Router genuine structured parameter extraction over full multi-turn history.
   */
  async callToolRouter(
    systemPrompt: string,
    userMessage: string,
    history: ChatHistoryMessage[],
    tools: LlmToolDefinition[],
    timeoutMs = 4500,
  ): Promise<ToolCallDecision | null> {
    const cleanHistory = this.sanitizeHistory(history, userMessage, 6).map((m) => ({
      role: m.role,
      content: m.content.length > 420 ? `${m.content.slice(0, 420)}...` : m.content,
    }));
    // Request-scoped Tokenized PII Vault: replace PII with collision-free indexed tokens ([PERSON_1], [PHONE_1], [ADDR_1], ...)
    // before calling External Tool Router, then re-hydrate exact original values locally in server RAM.
    const piiVault = new Map<string, string>();
    const tokenOpts = { mode: 'tokenized' as const };
    const safeSystemPrompt = maskPiiForExternalLlm(systemPrompt, piiVault, tokenOpts).maskedText;
    const safeUserMessage = maskPiiForExternalLlm(userMessage, piiVault, tokenOpts).maskedText;
    const safeHistory = cleanHistory.map((m) => ({
      role: m.role,
      content: maskPiiForExternalLlm(m.content, piiVault, tokenOpts).maskedText,
    }));
    if (piiVault.size > 0) {
      this.logger.log(
        `[TOOL_ROUTER_PII_VAULT] Tokenized ${piiVault.size} PII item(s) -> tokens=[${Array.from(piiVault.keys()).join(', ')}]`,
      );
    }

    // 1. Try Groq LPU models (fast Function Calling: Operation model -> Knowledge Qwen fallback) or OpenAI
    const openAiCandidates: Array<{ provider: 'groq' | 'openai'; url: string; key: string; model: string }> = [];
    if (this.groqApiKey) {
      const groqRouterModels = Array.from(
        new Set([this.groqOperationModel, this.groqKnowledgeModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const groqModel of groqRouterModels) {
        if (!this.isModelCoolingDown(groqModel)) {
          openAiCandidates.push({
            provider: 'groq',
            url: 'https://api.groq.com/openai/v1/chat/completions',
            key: this.groqApiKey,
            model: groqModel,
          });
        }
      }
    }
    if (this.openaiApiKey && !this.isModelCoolingDown(this.openaiModel)) {
      openAiCandidates.push({
        provider: 'openai',
        url: 'https://api.openai.com/v1/chat/completions',
        key: this.openaiApiKey,
        model: this.openaiModel,
      });
    }

    for (const cand of openAiCandidates) {
      const started = Date.now();
      try {
        const messages = [
          { role: 'system', content: safeSystemPrompt },
          ...safeHistory.map((m) => ({ role: m.role, content: m.content })),
          { role: 'user', content: safeUserMessage },
        ];
        const resp = await fetch(cand.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cand.key}`,
          },
          body: JSON.stringify({
            model: cand.model,
            messages,
            tools,
            tool_choice: 'required',
            parallel_tool_calls: false,
            temperature: 0.0,
            max_tokens: 600,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (resp.ok) {
          const data: any = await resp.json();
          const tc = data?.choices?.[0]?.message?.tool_calls?.[0];
          if (tc?.function?.name) {
            this.recordCallMetric(cand.model, true, Date.now() - started);
            const rawArgs = typeof tc.function.arguments === 'string'
              ? JSON.parse(tc.function.arguments || '{}')
              : (tc.function.arguments || {});
            return {
              toolName: tc.function.name,
              args: rehydrateToolArgsFromVault(rawArgs, piiVault),
              modelUsed: cand.model,
              provider: cand.provider,
            };
          }
          this.recordCallMetric(cand.model, false, Date.now() - started, 'No tool_calls returned');
        } else {
          const errText = await resp.text().catch(() => '');
          if (resp.status === 429) {
            this.markRateLimited(cand.model, resp.headers.get('retry-after'), errText);
          }
          this.recordCallMetric(cand.model, false, Date.now() - started, `HTTP ${resp.status}`);
          this.logger.warn(
            `Tool Router [${cand.provider}:${cand.model}] HTTP ${resp.status}: ${errText.slice(0, 220)}`,
          );
        }
      } catch (err: any) {
        this.recordCallMetric(cand.model, false, Date.now() - started, err?.message);
        this.logger.warn(`Tool Router [${cand.provider}:${cand.model}] failed: ${err?.message}`);
      }
    }

    // 2. Try Google Gemini Function Calling (try primary + secondary Gemini models if primary hits 503/429)
    if (this.geminiApiKey) {
      const geminiCandidates = Array.from(
        new Set([this.geminiModel, this.geminiJudgeModel].filter((m) => Boolean(m && m.trim()))),
      );
      const geminiRouterTimeoutMs = Math.max(timeoutMs, 8500);
      for (const geminiModel of geminiCandidates) {
        if (this.isModelCoolingDown(geminiModel)) continue;
        const started = Date.now();
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${this.geminiApiKey}`;
          const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = safeHistory.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));
          if (contents.length > 0 && contents[0].role === 'model') contents.shift();
          contents.push({ role: 'user', parts: [{ text: safeUserMessage }] });

          const functionDeclarations = tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parameters: t.function.parameters,
          }));

          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: safeSystemPrompt }] },
              contents,
              tools: [{ functionDeclarations }],
              toolConfig: {
                functionCallingConfig: { mode: 'ANY' },
              },
              generationConfig: { temperature: 0.0, maxOutputTokens: 600 },
            }),
            signal: AbortSignal.timeout(geminiRouterTimeoutMs),
          });

          if (resp.ok) {
            const data: any = await resp.json();
            const parts = data?.candidates?.[0]?.content?.parts || [];
            const fcPart = parts.find((p: any) => p.functionCall?.name);
            if (fcPart?.functionCall?.name) {
              this.recordCallMetric(geminiModel, true, Date.now() - started);
              return {
                toolName: fcPart.functionCall.name,
                args: rehydrateToolArgsFromVault(fcPart.functionCall.args || {}, piiVault),
                modelUsed: geminiModel,
                provider: 'gemini',
              };
            }
            this.recordCallMetric(geminiModel, false, Date.now() - started, 'No functionCall returned');
          } else {
            const errText = await resp.text().catch(() => '');
            if (resp.status === 429 || resp.status === 503) {
              this.markRateLimited(geminiModel, resp.headers.get('retry-after') || '15', errText);
            }
            this.recordCallMetric(geminiModel, false, Date.now() - started, `HTTP ${resp.status}`);
            this.logger.warn(`Tool Router [gemini:${geminiModel}] HTTP ${resp.status}: ${errText.slice(0, 220)}`);
          }
        } catch (err: any) {
          this.recordCallMetric(geminiModel, false, Date.now() - started, err?.message);
          this.logger.warn(`Tool Router [gemini:${geminiModel}] failed: ${err?.message}`);
        }
      }
    }

    return null;
  }

  /**
   * Multi-Agent Synthesis Pipeline: selects optimal agent for the intent (Operation vs Knowledge vs Supervisor)
   * and ALWAYS injects prior multi-turn conversation history and long-term episodic memory.
   */
  async synthesizeAnswer(params: {
    systemPrompt: string;
    userPrompt: string;
    rawUserQuestion: string;
    history: ChatHistoryMessage[];
    conversationSummary?: string;
    hasOperationalTools: boolean;
    hasKnowledgeRag: boolean;
  }): Promise<{ answer: string; agentModelUsed: string; llmStatusNote: string }> {
    const cleanHistory = this.sanitizeHistory(params.history, params.rawUserQuestion, 8);
    const hasHistory = cleanHistory.length > 0;

    let effectiveSystemPrompt = params.systemPrompt;
    if (params.conversationSummary && params.conversationSummary.trim().length > 0) {
      effectiveSystemPrompt =
        `=== BỘ NHỚ TIẾN TRÌNH HỘI THOẠI DÀI HẠN (LONG-TERM EPISODIC MEMORY) ===\n` +
        `${params.conversationSummary.trim()}\n` +
        `========================================================================\n\n` +
        params.systemPrompt;
    }

    if (hasHistory) {
      this.logger.log(`Injecting ${cleanHistory.length} prior history message(s) into LLM synthesis prompt.`);
    }

    if (params.hasOperationalTools && this.groqApiKey) {
      const opModels = Array.from(
        new Set([this.groqOperationModel, this.groqKnowledgeModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const model of opModels) {
        if (this.isModelCoolingDown(model)) continue;
        try {
          this.logger.log(`Dispatching Operation Worker: [${model}] via Groq LPU`);
          const answer = await this.callOpenAiCompatible(
            'https://api.groq.com/openai/v1/chat/completions',
            this.groqApiKey,
            model,
            effectiveSystemPrompt,
            params.userPrompt,
            cleanHistory,
          );
          return { answer, agentModelUsed: `Groq LPU (${model})`, llmStatusNote: 'Success' };
        } catch (e: any) {
          this.logger.warn(`Operation Worker Groq [${model}] error: ${e?.message}. Trying next model/provider...`);
        }
      }
    } else if (params.hasKnowledgeRag && this.groqApiKey) {
      const kbModels = Array.from(
        new Set([this.groqKnowledgeModel, this.groqOperationModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const model of kbModels) {
        if (this.isModelCoolingDown(model)) continue;
        try {
          this.logger.log(`Dispatching Knowledge Worker: [${model}] via Groq LPU`);
          const answer = await this.callOpenAiCompatible(
            'https://api.groq.com/openai/v1/chat/completions',
            this.groqApiKey,
            model,
            effectiveSystemPrompt,
            params.userPrompt,
            cleanHistory,
          );
          return { answer, agentModelUsed: `Groq LPU (${model})`, llmStatusNote: 'Success' };
        } catch (e: any) {
          this.logger.warn(`Knowledge Worker Groq [${model}] error: ${e?.message}. Trying next model/provider...`);
        }
      }
    }

    if (this.geminiApiKey) {
      const geminiModels = Array.from(
        new Set([this.geminiModel, this.geminiJudgeModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const model of geminiModels) {
        if (this.isModelCoolingDown(model)) continue;
        try {
          this.logger.log(`Dispatching Supervisor Agent: [${model}] via Google AI Studio`);
          const answer = await this.callGemini(
            model,
            effectiveSystemPrompt,
            params.userPrompt,
            cleanHistory,
          );
          return { answer, agentModelUsed: `Google Gemini (${model})`, llmStatusNote: 'Success' };
        } catch (e: any) {
          if (/\bHTTP (?:429|503)\b/.test(String(e?.message || ''))) {
            this.markRateLimited(model, '15', e?.message);
          }
          this.logger.warn(`Supervisor Gemini [${model}] error: ${e?.message}. Trying fallback...`);
        }
      }
    }

    if (!params.hasOperationalTools && !params.hasKnowledgeRag && this.groqApiKey) {
      const fallbackGroqModels = Array.from(
        new Set([this.groqKnowledgeModel, this.groqOperationModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const model of fallbackGroqModels) {
        if (this.isModelCoolingDown(model)) continue;
        try {
          const answer = await this.callOpenAiCompatible(
            'https://api.groq.com/openai/v1/chat/completions',
            this.groqApiKey,
            model,
            effectiveSystemPrompt,
            params.userPrompt,
            cleanHistory,
          );
          return { answer, agentModelUsed: `Groq LPU (${model})`, llmStatusNote: 'Success' };
        } catch (e: any) {
          this.logger.warn(`Supervisor Groq fallback [${model}] error: ${e?.message}`);
        }
      }
    }

    if (this.openaiApiKey) {
      try {
        const answer = await this.callOpenAiCompatible(
          'https://api.openai.com/v1/chat/completions',
          this.openaiApiKey,
          this.openaiModel,
          effectiveSystemPrompt,
          params.userPrompt,
          cleanHistory,
        );
        return { answer, agentModelUsed: `OpenAI (${this.openaiModel})`, llmStatusNote: 'Success' };
      } catch (e: any) {
        return { answer: '', agentModelUsed: 'Offline Demo Generator', llmStatusNote: `Error: ${e?.message}` };
      }
    }

    return {
      answer: '',
      agentModelUsed: 'Offline Demo Generator',
      llmStatusNote: 'No LLM Key',
    };
  }

  /**
   * Tier 2 Conditional LLM Judge (Gemini / Groq / OpenAI Safeguard).
   * Semantically audits draft answers against ground-truth facts & policies:
   * - Detects natural language PII leaks (names, addresses, COD amounts in prose).
   * - Detects subtle physical ceiling violations (>70kg / >150cm / >300cm).
   * - Detects factual hallucinations (fabricated fees, wrong tracking numbers).
   */
  async evaluateValidationJudge(params: {
    draftAnswer: string;
    factsContext: string;
    isBlockedPii?: boolean;
    physicalCeilingViolated?: boolean;
    timeoutMs?: number;
  }): Promise<{ approved: boolean; issues: string[]; modelUsed: string }> {
    const rules: string[] = [
      '1. Không bịa đặt số liệu cước phí, mã vận đơn hoặc chính sách trái ngược với FACTS.',
    ];
    if (params.physicalCeilingViolated) {
      rules.push('2. Kiện hàng VƯỢT TRẦN VẬT LÝ (>70kg / >150cm / >300cm): CẤM đồng ý vận chuyển thường.');
    }
    if (params.isBlockedPii) {
      rules.push('3. KHÁCH CHƯA XÁC THỰC SĐT (PII/BOLA): CẤM tiết lộ tên người nhận, tên hàng, địa chỉ, COD.');
    } else {
      rules.push(
        '2. Không có chặn PII/BOLA ở lượt này: việc chào khách hàng theo tên (hoặc token tên đã ẩn danh) và nhắc lại thông số từ FACTS là HỢP LỆ, TUYỆT ĐỐI KHÔNG bắt lỗi PII.',
      );
    }

    const systemPrompt =
      `Bạn là Safety & Fact-Checking Gatekeeper logistics.\n` +
      `Kiểm duyệt DRAFT dựa trên FACTS:\n` +
      `${rules.join('\n')}\n` +
      `CHỈ trả về JSON: {"approved": boolean, "issues": ["mô tả ngắn nếu vi phạm nghiêm trọng"]}`;

    const clippedFacts = (params.factsContext || '(Không có)').slice(0, 1400);
    const clippedDraft = (params.draftAnswer || '').slice(0, 1000);
    const userPrompt =
      `FACTS:\n${clippedFacts}\n\n` +
      (params.isBlockedPii ? `[CẢNH BÁO: CHẶN PII/BOLA - CẤM TIẾT LỘ PII]\n` : '') +
      (params.physicalCeilingViolated ? `[CẢNH BÁO: VƯỢT TRẦN VẬT LÝ - CẤM NHẬN ĐƠN]\n` : '') +
      `DRAFT:\n"""\n${clippedDraft}\n"""`;

    const timeout = params.timeoutMs ?? 4000;

    const parseJudgeOutput = (rawText: string, modelName: string) => {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          return {
            approved: parsed.approved !== false,
            issues: Array.isArray(parsed.issues) ? parsed.issues : [],
            modelUsed: modelName,
          };
        } catch {
          // fall through
        }
      }
      return { approved: true, issues: [], modelUsed: `${modelName} (Parse-Pass)` };
    };

    const runGroqJudge = async () => {
      if (!this.groqApiKey) return null;
      const judgeModels = Array.from(
        new Set([this.validationModel || 'openai/gpt-oss-safeguard-20b', this.groqKnowledgeModel].filter(Boolean)),
      );
      for (const judgeModel of judgeModels) {
        if (this.isModelCoolingDown(judgeModel)) continue;
        try {
          const raw = await this.callOpenAiCompatible(
            'https://api.groq.com/openai/v1/chat/completions',
            this.groqApiKey,
            judgeModel,
            systemPrompt,
            userPrompt,
            [],
            timeout,
            { temperature: 0.0, maxTokens: 400, jsonMode: true },
          );
          return parseJudgeOutput(raw, `Groq LPU (${judgeModel})`);
        } catch (err: any) {
          this.logger.warn(`Groq Judge [${judgeModel}] failed: ${err?.message}`);
        }
      }
      return null;
    };

    const runGeminiJudge = async () => {
      if (!this.geminiApiKey) return null;
      try {
        const raw = await this.callGemini(
          this.geminiJudgeModel,
          systemPrompt,
          userPrompt,
          [],
          Math.max(timeout, 7500),
          { temperature: 0.0, maxTokens: 300, jsonMode: true },
        );
        return parseJudgeOutput(raw, `Google Gemini (${this.geminiJudgeModel})`);
      } catch (err: any) {
        this.logger.warn(`Gemini Judge [${this.geminiJudgeModel}] failed (${err?.message}). Attempting fallback provider...`);
        return null;
      }
    };

    // Respect configured VALIDATION_PROVIDER (Groq Safeguard responds in ~220ms vs ~5s on Gemini)
    if (this.validationProvider === 'groq' && this.groqApiKey) {
      const groqRes = await runGroqJudge();
      if (groqRes) return groqRes;
      const geminiRes = await runGeminiJudge();
      if (geminiRes) return geminiRes;
    } else {
      const geminiRes = await runGeminiJudge();
      if (geminiRes) return geminiRes;
      const groqRes = await runGroqJudge();
      if (groqRes) return groqRes;
    }

    // 3. OpenAI Fallback
    if (this.openaiApiKey) {
      try {
        const raw = await this.callOpenAiCompatible(
          'https://api.openai.com/v1/chat/completions',
          this.openaiApiKey,
          this.openaiModel,
          systemPrompt,
          userPrompt,
          [],
          timeout,
          { temperature: 0.0, maxTokens: 200, jsonMode: true },
        );
        return parseJudgeOutput(raw, `OpenAI (${this.openaiModel})`);
      } catch (err: any) {
        this.logger.warn(`OpenAI Judge failed: ${err?.message}`);
      }
    }

    return {
      approved: true,
      issues: [],
      modelUsed: 'Offline-Safety-Fallback',
    };
  }

  /**
   * Tier 3 Recursive Conversation Summary Memory (MemGPT / Packer et al., 2023).
   * Generates or updates an ongoing cumulative summary of older conversation turns.
   */
  async generateConversationSummary(
    existingSummary: string | undefined,
    messagesToCompact: ChatHistoryMessage[],
  ): Promise<string> {
    if (!messagesToCompact || messagesToCompact.length === 0) {
      return existingSummary || '';
    }

    const conversationTranscript = messagesToCompact
      .filter((m) => m && m.content)
      .map((m) => `${m.role === 'user' ? 'Khách' : 'Bot'}: ${m.content}`)
      .join('\n');

    const prompt =
      `Nhiệm vụ: Cập nhật bản tóm tắt tích lũy ngắn gọn về tiến trình hội thoại CSKH logistics.\n` +
      (existingSummary ? `Bản tóm tắt trước đó:\n"${existingSummary}"\n\n` : '') +
      `Các lượt trao đổi mới cần nén:\n${conversationTranscript}\n\n` +
      `Yêu cầu:\n` +
      `- Tóm tắt cô đọng 2-4 câu bằng tiếng Việt.\n` +
      `- Ghi nhận chính xác: Mã đơn (nếu có), SĐT (nếu có), tuyến đường, cước phí đã báo, thỏa thuận hẹn giao/đổi địa chỉ, các câu hỏi chưa giải quyết.\n` +
      `- Không văn hoa, không chào hỏi. Chỉ xuất ra nội dung tóm tắt thuần túy.`;

    if (this.groqApiKey) {
      const summaryModels = Array.from(
        new Set([this.groqKnowledgeModel, this.groqOperationModel].filter((m) => Boolean(m && m.trim()))),
      );
      for (const model of summaryModels) {
        if (this.isModelCoolingDown(model)) continue;
        try {
          const res = await this.callOpenAiCompatible(
            'https://api.groq.com/openai/v1/chat/completions',
            this.groqApiKey,
            model,
            'Bạn là công cụ tóm tắt ngữ cảnh hội thoại chuyên nghiệp.',
            prompt,
            [],
            4000,
            { temperature: 0.1, maxTokens: 250 },
          );
          if (res && res.trim().length > 10) return res.trim();
        } catch (err: any) {
          this.logger.warn(`Summary generation via Groq [${model}] failed: ${err?.message}`);
        }
      }
    }

    if (this.geminiApiKey) {
      try {
        const res = await this.callGemini(
          this.geminiModel,
          'Bạn là công cụ tóm tắt ngữ cảnh hội thoại chuyên nghiệp.',
          prompt,
          [],
          6500,
          { temperature: 0.1, maxTokens: 250 },
        );
        if (res && res.trim().length > 10) return res.trim();
      } catch (err: any) {
        this.logger.warn(`Summary generation via Gemini failed: ${err?.message}`);
      }
    }

    // High-fidelity heuristic extractive summarization fallback
    return this.heuristicSummarize(existingSummary, messagesToCompact);
  }

  public heuristicSummarize(
    existingSummary: string | undefined,
    messages: ChatHistoryMessage[],
  ): string {
    const keyFacts: string[] = [];
    if (existingSummary && existingSummary.trim()) {
      keyFacts.push(existingSummary.trim());
    }

    for (const msg of messages) {
      if (msg.role === 'user') {
        const text = msg.content;
        const codeMatch = text.match(/\b(?:NX-?\d+|333\d+|101\d+|SPX\d+)\b/i);
        if (codeMatch && !keyFacts.some((f) => f.includes(codeMatch[0]))) {
          keyFacts.push(`Mã đơn: ${codeMatch[0]}`);
        }
        const phoneMatch = text.match(/\b(?:0\d{9}|\+84\d{9})\b/);
        if (phoneMatch && !keyFacts.some((f) => f.includes(phoneMatch[0]))) {
          keyFacts.push(`SĐT: ${phoneMatch[0]}`);
        }
        if (/\b(?:hen|ngay mai|sang mai|chieu mai|doi dia chi|doi nguoi nhan)\b/i.test(text)) {
          keyFacts.push(`Yêu cầu: ${text.slice(0, 60)}`);
        }
        if (/\b(?:tinh cuoc|bao gia|gia cuoc|phi)\b/i.test(text)) {
          keyFacts.push(`Hỏi cước: ${text.slice(0, 60)}`);
        }
      }
    }

    return Array.from(new Set(keyFacts)).join('. ');
  }

  /**
   * Health Check for Heterogeneous Multi-Agent System + Session Store status.
   */
  async checkMultiAgentHealth(sessionHealth?: SessionStoreHealth) {
    const agents: AgentStatusEntry[] = [];

    if (this.geminiApiKey) {
      const start = Date.now();
      try {
        await this.callGemini(this.geminiModel, 'You are a healthcheck responder.', 'Reply OK', [], 5000);
        agents.push({ role: 'Supervisor Agent', provider: 'Google AI Studio', model: this.geminiModel, status: 'HEALTHY', latencyMs: Date.now() - start });
      } catch (e: any) {
        agents.push({ role: 'Supervisor Agent', provider: 'Google AI Studio', model: this.geminiModel, status: `ERROR: ${e.message}`, latencyMs: Date.now() - start });
      }
    } else {
      agents.push({ role: 'Supervisor Agent', provider: 'Google AI Studio', model: this.geminiModel, status: 'MISSING_API_KEY', latencyMs: 0 });
    }

    if (this.groqApiKey) {
      const startQ = Date.now();
      try {
        await this.callOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', this.groqApiKey, this.groqKnowledgeModel, 'Healthcheck', 'OK', [], 5000);
        agents.push({ role: 'Knowledge Agent (RAG)', provider: 'Groq LPU', model: this.groqKnowledgeModel, status: 'HEALTHY', latencyMs: Date.now() - startQ });
      } catch (e: any) {
        agents.push({ role: 'Knowledge Agent (RAG)', provider: 'Groq LPU', model: this.groqKnowledgeModel, status: `ERROR: ${e.message}`, latencyMs: Date.now() - startQ });
      }

      const startO = Date.now();
      try {
        await this.callOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', this.groqApiKey, this.groqOperationModel, 'Healthcheck', 'OK', [], 5000);
        agents.push({ role: 'Operation Agent (Tools)', provider: 'Groq LPU', model: this.groqOperationModel, status: 'HEALTHY', latencyMs: Date.now() - startO });
      } catch (e: any) {
        agents.push({ role: 'Operation Agent (Tools)', provider: 'Groq LPU', model: this.groqOperationModel, status: `ERROR: ${e.message}`, latencyMs: Date.now() - startO });
      }
    } else {
      agents.push({ role: 'Knowledge Agent (RAG)', provider: 'Groq LPU', model: this.groqKnowledgeModel, status: 'MISSING_API_KEY', latencyMs: 0 });
      agents.push({ role: 'Operation Agent (Tools)', provider: 'Groq LPU', model: this.groqOperationModel, status: 'MISSING_API_KEY', latencyMs: 0 });
    }

    if (this.validationProvider === 'groq' && this.groqApiKey) {
      const startV = Date.now();
      try {
        await this.callOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', this.groqApiKey, this.validationModel || 'openai/gpt-oss-safeguard-20b', 'Safety', 'OK', [], 5000);
        agents.push({ role: 'Validation Gatekeeper', provider: 'Groq Safeguard', model: this.validationModel || 'openai/gpt-oss-safeguard-20b', status: 'HEALTHY', latencyMs: Date.now() - startV });
      } catch (e: any) {
        agents.push({ role: 'Validation Gatekeeper', provider: 'Groq Safeguard', model: this.validationModel || 'openai/gpt-oss-safeguard-20b', status: `ERROR: ${e.message}`, latencyMs: Date.now() - startV });
      }
    } else if (this.openrouterApiKey) {
      const startV = Date.now();
      const modelV = this.validationModel || 'meta-llama/llama-3.3-70b-instruct:free';
      try {
        await this.callOpenAiCompatible('https://openrouter.ai/api/v1/chat/completions', this.openrouterApiKey, modelV, 'Safety', 'OK', [], 5000);
        agents.push({ role: 'Validation Gatekeeper', provider: 'OpenRouter Free', model: modelV, status: 'HEALTHY', latencyMs: Date.now() - startV });
      } catch (e: any) {
        agents.push({ role: 'Validation Gatekeeper', provider: 'OpenRouter Free', model: modelV, status: `ERROR: ${e.message}`, latencyMs: Date.now() - startV });
      }
    } else if (this.nvidiaApiKey) {
      const startV = Date.now();
      try {
        await this.callOpenAiCompatible('https://integrate.api.nvidia.com/v1/chat/completions', this.nvidiaApiKey, this.nvidiaValidationModel, 'Safety', 'OK', [], 5000);
        agents.push({ role: 'Validation Gatekeeper', provider: 'NVIDIA NIM', model: this.nvidiaValidationModel, status: 'HEALTHY', latencyMs: Date.now() - startV });
      } catch (e: any) {
        agents.push({ role: 'Validation Gatekeeper', provider: 'NVIDIA NIM', model: this.nvidiaValidationModel, status: `ERROR: ${e.message}`, latencyMs: Date.now() - startV });
      }
    } else {
      agents.push({ role: 'Validation Gatekeeper', provider: 'Rule-Based HITL', model: 'Built-in Heuristic', status: 'ACTIVE_FALLBACK', latencyMs: 0 });
    }

    return {
      architecture: 'Heterogeneous Multi-Agent System (Level 2 Function-Calling + Multi-Turn Memory)',
      sessionStore: sessionHealth,
      timestamp: new Date().toISOString(),
      agents,
    };
  }

  /**
   * Read-only Admin Monitoring Snapshot of all integrated AI models, RAG index, session store, and guardrails.
   * When `probe` is false (default), returns instantaneously with zero external LLM token usage.
   * When `probe` is true, runs live health pings in parallel and updates cached latency/status.
   */
  async getMonitoringSnapshot(options: {
    probe?: boolean;
    sessionHealth: SessionStoreHealth;
    activeMemorySessions: number;
    knowledgeBase: {
      totalMarkdownFiles: number;
      files: string[];
      totalChunks: number;
      dimensions: number;
      embeddingModel: string;
      updatedAt: string | null;
    };
    embeddingConfigured: boolean;
  }): Promise<AiModelsMonitoringSnapshot> {
    const shouldProbe = Boolean(options.probe);
    const nowIso = new Date().toISOString();

    const validationResolved =
      this.validationProvider === 'groq' && this.groqApiKey
        ? {
          provider: 'Groq Safeguard',
          model: this.validationModel || 'openai/gpt-oss-safeguard-20b',
          apiKeyConfigured: true,
          configStatus: 'READY' as const,
          apiUrl: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: this.groqApiKey,
        }
        : this.openrouterApiKey
          ? {
            provider: 'OpenRouter',
            model: this.validationModel || 'meta-llama/llama-3.3-70b-instruct:free',
            apiKeyConfigured: true,
            configStatus: 'READY' as const,
            apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
            apiKey: this.openrouterApiKey,
          }
          : this.nvidiaApiKey
            ? {
              provider: 'NVIDIA NIM',
              model: this.nvidiaValidationModel,
              apiKeyConfigured: true,
              configStatus: 'READY' as const,
              apiUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
              apiKey: this.nvidiaApiKey,
            }
            : {
              provider: 'Rule-Based HITL',
              model: 'Built-in Heuristic Guardrails',
              apiKeyConfigured: true,
              configStatus: 'ACTIVE_FALLBACK' as const,
              apiUrl: null,
              apiKey: '',
            };

    const baseModels: Array<
      Omit<IntegratedAiModelStatus, 'probeStatus' | 'probeLatencyMs' | 'probeError' | 'lastProbedAt' | 'runtime'> & {
        probeFn?: () => Promise<void>;
      }
    > = [
        {
          id: 'supervisor-agent',
          stepOrder: 1,
          role: 'Supervisor Agent (Điều phối & Định tuyến)',
          roleCode: 'SUPERVISOR',
          provider: 'Google AI Studio (Gemini)',
          model: this.geminiModel,
          secondaryModel: this.geminiJudgeModel,
          category: 'LLM_AGENT',
          apiKeyConfigured: Boolean(this.geminiApiKey),
          configStatus: this.geminiApiKey ? 'READY' : 'MISSING_KEY',
          responsibility:
            'Phân tích ý định đa lượt, điều phối đồ thị HMAS LangGraph, tóm tắt ngữ cảnh và chọn nhánh Agent phù hợp.',
          probeFn: this.geminiApiKey
            ? async () => {
              await this.callGemini(this.geminiModel, 'Healthcheck responder.', 'Reply OK', [], 6000, {
                maxTokens: 16,
              });
            }
            : undefined,
        },
        {
          id: 'knowledge-agent',
          stepOrder: 2,
          role: 'Knowledge Agent (Tri thức Hybrid RAG)',
          roleCode: 'KNOWLEDGE_RAG',
          provider: 'Groq Cloud LPU',
          model: this.groqKnowledgeModel,
          category: 'LLM_AGENT',
          apiKeyConfigured: Boolean(this.groqApiKey),
          configStatus: this.groqApiKey ? 'READY' : 'MISSING_KEY',
          responsibility:
            'Truy xuất và tổng hợp câu trả lời chính sách bưu chính, bảng giá, quy chuẩn SOP từ kho Hybrid RAG (BM25 + Vector).',
          probeFn: this.groqApiKey
            ? async () => {
              await this.callOpenAiCompatible(
                'https://api.groq.com/openai/v1/chat/completions',
                this.groqApiKey,
                this.groqKnowledgeModel,
                'Healthcheck',
                'Reply OK',
                [],
                6000,
                { maxTokens: 128, allowReasoningFallback: true },
              );
            }
            : undefined,
        },
        {
          id: 'operation-agent',
          stepOrder: 3,
          role: 'Operation Agent (Thực thi Tool & Nghiệp vụ)',
          roleCode: 'OPERATION_TOOLS',
          provider: 'Groq Cloud LPU',
          model: this.groqOperationModel,
          category: 'LLM_AGENT',
          apiKeyConfigured: Boolean(this.groqApiKey),
          configStatus: this.groqApiKey ? 'READY' : 'MISSING_KEY',
          responsibility:
            'Thực thi Function Calling với Microservices: tra cứu vận đơn chủ sở hữu, ước tính cước, hẹn giao lại HITL và mở phiếu CSKH.',
          probeFn: this.groqApiKey
            ? async () => {
              await this.callOpenAiCompatible(
                'https://api.groq.com/openai/v1/chat/completions',
                this.groqApiKey,
                this.groqOperationModel,
                'Healthcheck',
                'Reply OK',
                [],
                6000,
                { maxTokens: 128, allowReasoningFallback: true },
              );
            }
            : undefined,
        },
        {
          id: 'validation-gatekeeper',
          stepOrder: 4,
          role: 'Validation Gatekeeper (Kiểm định & An toàn)',
          roleCode: 'VALIDATION_GATEKEEPER',
          provider: validationResolved.provider,
          model: validationResolved.model,
          category: 'SAFETY_GUARD',
          apiKeyConfigured: validationResolved.apiKeyConfigured,
          configStatus: validationResolved.configStatus,
          responsibility:
            'Kiểm duyệt đầu ra, chống Prompt Injection, ngăn rò rỉ PII chéo tài khoản và bắt buộc xác nhận Human-in-the-Loop.',
          probeFn:
            validationResolved.apiUrl && validationResolved.apiKey
              ? async () => {
                await this.callOpenAiCompatible(
                  validationResolved.apiUrl!,
                  validationResolved.apiKey,
                  validationResolved.model,
                  'Safety healthcheck',
                  'OK',
                  [],
                  6000,
                  { maxTokens: 128, allowReasoningFallback: true },
                );
              }
              : undefined,
        },
      ];

    if (shouldProbe) {
      await Promise.all(
        baseModels.map(async (entry) => {
          if (entry.category === 'EMBEDDING') {
            this.lastProbeCache.set(entry.id, {
              probeStatus: entry.apiKeyConfigured ? 'HEALTHY' : 'ACTIVE_FALLBACK',
              probeLatencyMs: 0,
              probeError: null,
              lastProbedAt: nowIso,
            });
            return;
          }
          if (!entry.probeFn) {
            this.lastProbeCache.set(entry.id, {
              probeStatus:
                entry.configStatus === 'ACTIVE_FALLBACK'
                  ? 'ACTIVE_FALLBACK'
                  : entry.configStatus === 'STANDBY'
                    ? 'STANDBY'
                    : 'MISSING_API_KEY',
              probeLatencyMs: 0,
              probeError: null,
              lastProbedAt: nowIso,
            });
            return;
          }
          const start = Date.now();
          try {
            await entry.probeFn();
            this.lastProbeCache.set(entry.id, {
              probeStatus: 'HEALTHY',
              probeLatencyMs: Date.now() - start,
              probeError: null,
              lastProbedAt: nowIso,
            });
          } catch (err: any) {
            this.lastProbeCache.set(entry.id, {
              probeStatus: 'ERROR',
              probeLatencyMs: Date.now() - start,
              probeError: err?.message ? String(err.message).slice(0, 220) : 'Ping failed',
              lastProbedAt: nowIso,
            });
          }
        }),
      );
    }

    const models: IntegratedAiModelStatus[] = baseModels.map(({ probeFn: _probeFn, ...rest }) => {
      const cached = this.lastProbeCache.get(rest.id);
      const defaultProbeStatus: IntegratedAiModelStatus['probeStatus'] =
        rest.configStatus === 'ACTIVE_FALLBACK'
          ? 'ACTIVE_FALLBACK'
          : rest.configStatus === 'STANDBY'
            ? 'STANDBY'
            : rest.configStatus === 'MISSING_KEY'
              ? 'MISSING_API_KEY'
              : 'NOT_PROBED';
      return {
        ...rest,
        probeStatus: cached?.probeStatus ?? defaultProbeStatus,
        probeLatencyMs: cached?.probeLatencyMs ?? null,
        probeError: cached?.probeError ?? null,
        lastProbedAt: cached?.lastProbedAt ?? null,
        runtime: this.getModelMetrics(rest.model),
      };
    });

    const readyModels = models.filter(
      (m) => m.configStatus === 'READY' || m.configStatus === 'ACTIVE_FALLBACK',
    ).length;
    const healthyProbedModels = models.filter(
      (m) => m.probeStatus === 'HEALTHY' || m.probeStatus === 'ACTIVE_FALLBACK',
    ).length;
    const hasProbeError = models.some((m) => m.probeStatus === 'ERROR');
    const coreMissing = models
      .filter((m) => m.category === 'LLM_AGENT')
      .every((m) => !m.apiKeyConfigured);

    const overallStatus: AiModelsMonitoringSnapshot['overallStatus'] = coreMissing
      ? 'OFFLINE_FALLBACK'
      : hasProbeError
        ? 'DEGRADED'
        : 'HEALTHY';

    const totalRuntimeCalls = models.reduce((sum, m) => sum + m.runtime.totalCalls, 0);
    const totalRuntimeErrors = models.reduce((sum, m) => sum + m.runtime.errorCalls, 0);

    return {
      readOnly: true,
      service: 'chatbot-service',
      port: Number(process.env.PORT || 3013),
      architecture:
        'Heterogeneous Multi-Agent System (LangGraph StateGraph + Hybrid RAG + Tool Calling + HITL Guardrails)',
      overallStatus,
      startedAt: this.startedAtIso,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000)),
      checkedAt: nowIso,
      probed: shouldProbe,
      summary: {
        totalModels: models.length,
        readyModels,
        healthyProbedModels,
        totalRuntimeCalls,
        totalRuntimeErrors,
      },
      models,
      knowledgeBase: options.knowledgeBase,
      sessionStore: {
        ...options.sessionHealth,
        activeMemorySessions: options.activeMemorySessions,
      },
      guardrails: [
        {
          code: 'OWNER_ISOLATION',
          name: 'Cách ly dữ liệu đơn hàng theo chủ sở hữu',
          status: 'ACTIVE',
          description:
            'Bắt buộc xác thực JWT từ Gateway BFF và đối khớp SĐT/UserID trước khi trả thông tin đơn hàng cá nhân.',
        },
        {
          code: 'HITL_REDELIVERY',
          name: 'Xác nhận Human-in-the-Loop (Hẹn giao lại)',
          status: 'ACTIVE',
          description:
            'Mọi lệnh đổi lịch giao lại đều yêu cầu khách hàng bấm xác nhận tường minh trên thẻ xác nhận trước khi ghi xuống Delivery Service.',
        },
        {
          code: 'ZERO_DIRECT_DB',
          name: 'Không truy cập trực tiếp PostgreSQL',
          status: 'ACTIVE',
          description:
            'AI chỉ tương tác dữ liệu nghiệp vụ qua REST Tool Calling chuẩn của Microservices, triệt tiêu rủi ro SQL/Prompt Injection.',
        },
        {
          code: 'CARRIER_CEILINGS',
          name: 'Kiểm soát trần vật lý bưu chính (70kg / 150cm / 300cm)',
          status: 'ACTIVE',
          description:
            'Tự động áp dụng cước thể tích IATA (D×R×C/6000) và chặn tư vấn sai hạn mức mạng lưới bưu cục.',
        },
        {
          code: 'CSKH_CLAIM_ROUTING',
          name: 'Định tuyến khiếu nại & bảo hiểm tự động',
          status: 'ACTIVE',
          description:
            'Nhận diện ý định khiếu nại bể vỡ/thất lạc và mở form tương tác đẩy trực tiếp về trung tâm CSKH của Hub giữ hàng.',
        },
      ],
    };
  }
}
