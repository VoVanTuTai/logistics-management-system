import { Injectable } from '@nestjs/common';
import { ChatResponseDto } from '../rag/rag.types';
import { EmbeddingService } from '../rag/embedding.service';
import { KnowledgeService } from '../rag/knowledge.service';
import { HmasGraphOrchestrator } from './agents/hmas-graph.orchestrator';
import { ChatRequestDto } from './dto/chat-request.dto';
import { CarrierGuardrailsService } from './guardrails/carrier-guardrails.service';
import { LlmClientService } from './llm/llm-client.service';
import { ChatSessionService } from './session/chat-session.store';
import { LogisticsToolsService } from '../tools/logistics-tools.service';

@Injectable()
export class ChatService {
  constructor(
    private readonly sessionStore: ChatSessionService,
    private readonly guardrails: CarrierGuardrailsService,
    private readonly llmClient: LlmClientService,
    private readonly hmasGraph: HmasGraphOrchestrator,
    private readonly toolsService: LogisticsToolsService,
    private readonly knowledgeService?: KnowledgeService,
    private readonly embeddingService?: EmbeddingService,
  ) {}

  async handleMessage(dto: ChatRequestDto): Promise<ChatResponseDto> {
    const startTime = Date.now();
    const conversationId = dto.conversationId || `conv_${Date.now()}`;
    const question = (dto.message || '').trim();

    // 1. Load persistent session + conversation history (with optional UI client hydration)
    const session = await this.sessionStore.getSession(
      conversationId,
      dto.history,
      dto.selectedShipmentCode,
    );

    if (!question) {
      return {
        conversationId,
        question,
        answer: 'Dạ anh/chị vui lòng nhập câu hỏi hoặc mã vận đơn để em có thể kiểm tra và hỗ trợ ạ.',
        citations: [],
        toolsUsed: [],
        latencyMs: Date.now() - startTime,
      };
    }

    // 2. Execute Heterogeneous Multi-Agent StateGraph (Supervisor, Operation, Knowledge, Validation)
    const graphOut = await this.hmasGraph.run(dto, conversationId, session);

    // 3. Tier 3 Recursive Conversation Summary Memory (MemGPT-style Episodic Memory)
    // Commit fast extractive summary immediately so HTTP response is never blocked by +3-6s summary LLM latency,
    // then refine asynchronously in the background when LLM keys are available.
    const historyLength = (session.history || []).length;
    const recentForSummary = [
      ...(session.history || []).slice(-6),
      { role: 'user' as const, content: question },
      { role: 'assistant' as const, content: graphOut.response.answer },
    ];
    const immediateSummary =
      historyLength >= 4
        ? this.llmClient.heuristicSummarize(session.conversationSummary, recentForSummary) ||
          session.conversationSummary
        : session.conversationSummary;

    // 4. Commit User + Assistant turn & state updates to Persistent Session Store
    const committedSession = await this.sessionStore.commitTurn(
      conversationId,
      session,
      question,
      graphOut.response.answer,
      {
        ...graphOut.sessionPatch,
        conversationSummary: immediateSummary,
      },
    );

    if (historyLength >= 4 && this.llmClient.hasAnyLlmKey()) {
      void this.llmClient
        .generateConversationSummary(session.conversationSummary, recentForSummary)
        .then(async (refinedSummary) => {
          if (refinedSummary && refinedSummary.trim().length > 0 && refinedSummary !== immediateSummary) {
            const latest = await this.sessionStore.getSession(conversationId);
            await this.sessionStore.saveSession(conversationId, {
              ...committedSession,
              ...latest,
              conversationSummary: refinedSummary,
            });
          }
        })
        .catch(() => {
          // Keep immediate heuristic summary on transient failure
        });
    }

    return graphOut.response;
  }

  async *streamMessage(dto: ChatRequestDto): AsyncGenerator<{ event: string; data: any }> {
    const result = await this.handleMessage(dto);

    yield {
      event: 'metadata',
      data: {
        conversationId: result.conversationId,
        citations: result.citations,
        toolsUsed: result.toolsUsed,
        shipmentCards: result.shipmentCards,
        actionChips: result.actionChips,
        orderFormRequested: result.orderFormRequested,
        orderFormData: result.orderFormData,
        orderConfirmation: result.orderConfirmation,
        orderPaymentQr: result.orderPaymentQr,
        claimFormRequested: result.claimFormRequested,
        claimFormData: result.claimFormData,
        redeliveryConfirmation: result.redeliveryConfirmation,
      },
    };

    const tokens = result.answer.split(/(?<=\s+)/);
    for (const token of tokens) {
      yield {
        event: 'token',
        data: { content: token },
      };
      await new Promise((r) => setTimeout(r, 12));
    }

    yield {
      event: 'done',
      data: { latencyMs: result.latencyMs },
    };
  }

  async listTickets(phone?: string, shipmentCode?: string, userId?: string) {
    return this.toolsService.listUserTickets(phone, shipmentCode, userId);
  }

  async checkOrderPaymentStatus(paymentRef: string, amount?: number) {
    return this.toolsService.checkOrderPaymentStatus(paymentRef, amount);
  }

  async callValidationAgent(userPrompt: string, actionType: string, targetCode?: string) {
    return this.guardrails.callValidationAgent(userPrompt, actionType, targetCode);
  }

  async checkMultiAgentHealth() {
    return this.llmClient.checkMultiAgentHealth(this.sessionStore.getHealthInfo());
  }

  async getMonitoringOverview(probe = false) {
    const kbStatus = this.knowledgeService?.getStatus();
    const vectorStats = kbStatus?.vectorStore;
    return this.llmClient.getMonitoringSnapshot({
      probe,
      sessionHealth: this.sessionStore.getHealthInfo(),
      activeMemorySessions: this.sessionStore.getActiveMemorySessionCount(),
      knowledgeBase: {
        totalMarkdownFiles: kbStatus?.totalMarkdownFiles ?? 0,
        files: kbStatus?.files ?? [],
        totalChunks: vectorStats?.totalChunks ?? 0,
        dimensions: vectorStats?.dimensions ?? 3072,
        embeddingModel:
          this.embeddingService?.getModelName() ??
          vectorStats?.model ??
          'models/gemini-embedding-001',
        updatedAt: vectorStats?.updatedAt ?? null,
      },
      embeddingConfigured: Boolean(
        process.env.GEMINI_API_KEY || this.embeddingService?.isApiKeyConfigured(),
      ),
    });
  }
}
