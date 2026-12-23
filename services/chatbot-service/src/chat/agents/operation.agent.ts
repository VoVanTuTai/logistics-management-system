import { Injectable, Logger } from '@nestjs/common';
import { LogisticsOrchestratorService } from '../handlers/logistics-orchestrator.service';
import { LlmClientService } from '../llm/llm-client.service';
import { normalizeVietnamese } from '../guardrails/carrier-guardrails.service';
import { formatVnCurrentDateTimeBanner } from '../../tools/delivery-eta.util';
import { HmasAgentState } from './hmas.state';

/**
 * Autonomous Operation Agent (powered by Groq GPT-OSS 120B).
 * Executes domain API tools (tracking, pricing, order creation, redelivery, PUDO, claims)
 * and decides dynamically whether to hand off to KnowledgeAgent for SOP/policy enrichment.
 */
@Injectable()
export class OperationAgent {
  private readonly logger = new Logger(OperationAgent.name);

  constructor(
    private readonly orchestrator: LogisticsOrchestratorService,
    private readonly llmClient: LlmClientService,
  ) {}

  async execute(state: HmasAgentState): Promise<Partial<HmasAgentState>> {
    const routed = state.routedIntent;
    if (!routed) return {};

    const execResult = await this.orchestrator.execute(state.dto, state.session, routed);
    const updatedTools = [...state.toolsUsed, ...execResult.toolsUsed];
    const updatedHandoffs = [...state.handoffs];

    // Evaluate dynamic handoff condition: does the operational outcome also need SOP / policy knowledge?
    const nq = normalizeVietnamese(state.question);
    const shouldHandoffToKnowledge =
      Boolean(state.plan?.handoffToKnowledge) ||
      (routed.intent === 'CALCULATE_PRICING' &&
        /\b(?:de vo|boc|dong goi|bao hiem|quy dinh|luu y|boi thuong)\b/i.test(nq)) ||
      ((routed.intent === 'TRACK_SHIPMENT' || routed.intent === 'FOLLOW_UP_SHIPMENT') &&
        /\b(?:quy dinh|luat|boi thuong|vo|hu hong|dong kiem)\b/i.test(nq));

    if (shouldHandoffToKnowledge) {
      updatedHandoffs.push('OPERATION_AGENT -> KNOWLEDGE_AGENT');
      this.logger.log(`OperationAgent executing tool & handing off to KnowledgeAgent (conv=${state.conversationId})`);
      return {
        operationContext: execResult.toolAugmentedContext,
        citations: [...state.citations, ...execResult.citations],
        toolsUsed: updatedTools,
        shipmentCards: execResult.shipmentCards,
        actionChips: execResult.actionChips,
        orderFormRequested: execResult.orderFormRequested,
        orderFormData: execResult.orderFormData,
        orderConfirmation: execResult.orderConfirmation,
        orderPaymentQr: execResult.orderPaymentQr,
        claimFormRequested: execResult.claimFormRequested,
        claimFormData: execResult.claimFormData,
        redeliveryConfirmation: execResult.redeliveryConfirmation,
        sessionPatch: { ...state.sessionPatch, ...execResult.sessionPatch },
        plan: state.plan ? { ...state.plan, handoffToKnowledge: true } : undefined,
        handoffs: updatedHandoffs,
      };
    }

    // Single-worker path: OperationAgent synthesizes the operational response directly with full history
    const systemPrompt = this.buildAgentPrompt(state, execResult.toolAugmentedContext);
    const synth = await this.llmClient.synthesizeAnswer({
      systemPrompt,
      userPrompt: state.question,
      rawUserQuestion: state.question,
      history: state.session.history,
      conversationSummary: state.session.conversationSummary,
      hasOperationalTools: true,
      hasKnowledgeRag: false,
    });

    updatedHandoffs.push('OPERATION_AGENT -> VALIDATION_AGENT');

    return {
      operationContext: execResult.toolAugmentedContext,
      citations: [...state.citations, ...execResult.citations],
      toolsUsed: updatedTools,
      shipmentCards: execResult.shipmentCards,
      actionChips: execResult.actionChips,
      orderFormRequested: execResult.orderFormRequested,
      orderFormData: execResult.orderFormData,
      orderConfirmation: execResult.orderConfirmation,
      orderPaymentQr: execResult.orderPaymentQr,
      claimFormRequested: execResult.claimFormRequested,
      claimFormData: execResult.claimFormData,
      redeliveryConfirmation: execResult.redeliveryConfirmation,
      sessionPatch: { ...state.sessionPatch, ...execResult.sessionPatch },
      draftAnswer: synth.answer,
      agentModelUsed: synth.agentModelUsed,
      llmStatusNote: synth.llmStatusNote,
      handoffs: updatedHandoffs,
    };
  }

  private buildAgentPrompt(state: HmasAgentState, toolContext: string): string {
    const userLabel = state.isGuest
      ? 'Khách vãng lai'
      : `${state.userDisplayName} (${state.dto.senderRole === 'MERCHANT' ? 'Shop' : 'Khách hàng'})`;

    return (
      `Bạn là Trợ lý AI Chăm sóc Khách hàng của Nexus Logistics, phụ trách hỗ trợ tra cứu vận đơn, dự toán cước phí và xử lý đơn hàng.\n` +
      `Quy tắc vai trò & danh xưng: Luôn xưng "em" (Trợ lý AI của Nexus Logistics), gọi khách là "anh/chị". Tuyệt đối KHÔNG tự xưng hoặc nhắc tới tên kiến trúc nội bộ như "Operation Agent", "Supervisor Agent", "Knowledge Agent", "Validation Agent".\n` +
      `Thời gian thực tế hiện tại: ${formatVnCurrentDateTimeBanner()}.\n` +
      `Khách đang chat: ${userLabel}.\n` +
      `Quy tắc thời gian & ngày dự kiến giao: Luôn dựa vào thời gian thực tế hiện tại ở trên và trường "Thời gian dự kiến giao" do hệ thống tính toán theo quy chuẩn tuyến (Nội tỉnh 1 ngày, Liên tỉnh cùng vùng 1–2 ngày, Trục Bắc-Nam 2–3 ngày, Liên miền xa 3–4 ngày làm việc kể từ khi lấy hàng). Tuyệt đối KHÔNG tự suy diễn "ngày mai" từ ngày tạo đơn trong quá khứ và KHÔNG báo ngày giao đã qua.\n` +
      `Phong cách: Tự nhiên, thân thiện, ngắn gọn (xưng "em", gọi "anh/chị"), dựa trên lịch sử hội thoại và dữ liệu thời gian thực dưới đây, văn bản thuần không emoji/LaTeX.\n` +
      (toolContext ? `\n=== DỮ LIỆU THỜI GIAN THỰC TỪ HỆ THỐNG LOGISTICS ===\n${toolContext}` : '')
    );
  }
}
