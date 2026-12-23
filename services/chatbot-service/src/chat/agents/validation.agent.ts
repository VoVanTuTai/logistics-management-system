import { Injectable, Logger } from '@nestjs/common';
import { CarrierGuardrailsService, extractPhone } from '../guardrails/carrier-guardrails.service';
import { LlmClientService } from '../llm/llm-client.service';
import { HmasAgentState, ValidationCritique } from './hmas.state';

/**
 * Autonomous Validation Agent Node (Gatekeeper & Output Critique).
 * Architecture: 2-Tier Cascading Gatekeeper
 * - Tier 1: Fast Deterministic Gate (< 1ms, 0 Token Overhead)
 *           Validates hard policy invariants: empty output, unverified phone leakage, and explicit ceiling keywords.
 *           Rejects immediately on violation without wasting API quota or adding LLM latency.
 * - Tier 2: Conditional Gemini Judge (Semantic & Factual Grounding)
 *           Selectively triggered ONLY when business context exists (operation/knowledge context)
 *           or sensitive/high-risk actions are present. Bypasses trivial greetings to preserve RPM quota.
 *           Calls Gemini with jsonMode: true (maxTokens: 200, temperature: 0) to detect natural-language
 *           PII leakage, subtle physical ceiling violations, and factual hallucination.
 */
@Injectable()
export class ValidationAgent {
  private readonly logger = new Logger(ValidationAgent.name);

  constructor(
    private readonly guardrails: CarrierGuardrailsService,
    private readonly llmClient: LlmClientService,
  ) {}

  async execute(state: HmasAgentState | any): Promise<Partial<HmasAgentState>> {
    const issues: string[] = [];
    const draft = (state.draftAnswer || '').trim();
    const combinedContext = `${state.operationContext || ''}\n${state.knowledgeContext || ''}`.trim();

    // =========================================================================
    // TẦNG 1: FAST DETERMINISTIC GATE (< 1ms, 0 TOKEN OVERHEAD)
    // =========================================================================

    // 1. Anti-Empty Output Check
    if (!draft && !state.guardrail?.violated) {
      // Offline demo generator will synthesize when draft is empty; no retry needed if offline
      return {
        validation: {
          approved: true,
          issues: [],
          modelUsed: 'Policy-Invariant-Pass(Empty)',
          safetyReason: 'Không có bản nháp hoặc chạy generator ngoại tuyến.',
        },
      };
    }

    // 2. Deterministic PII / BOLA Leakage Guard on Guest / Unverified Tracking
    const isBlockedPii =
      combinedContext.includes('[YÊU CẦU BẮT BUỘC CUNG CẤP SỐ ĐIỆN THOẠI NGƯỜI NHẬN') ||
      combinedContext.includes('[THÔNG BÁO SỐ ĐIỆN THOẠI NGƯỜI NHẬN KHÔNG KHỚP') ||
      combinedContext.includes('[BẢO MẬT BOLA');

    if (isBlockedPii && draft) {
      const leakedPhone = extractPhone(draft);
      if (leakedPhone && leakedPhone !== state.session?.receiverPhone && leakedPhone !== state.dto?.receiverPhone) {
        issues.push(`Potential unverified PII phone number leaked (${leakedPhone}) while tracking verification is blocked.`);
      }
      // Fast deterministic check for classic labels
      if (/\b(?:Tên hàng hóa|Người gửi|Tiền thu hộ COD|Địa chỉ nhận hàng):/i.test(draft)) {
        issues.push('Draft reveals shipment PII details before phone/account ownership verification passed.');
      }
    }

    // 3. Deterministic Physical Ceiling Consistency Guard (70kg / 150cm / 300cm)
    const isPhysicalCeilingViolated = state.guardrail?.category === 'OVER_PHYSICAL_CEILING';
    if (isPhysicalCeilingViolated && draft) {
      if (/\b(?:đủ điều kiện gửi|tiếp nhận vận chuyển bình thường|mời anh\/chị bấm tạo đơn ngay)\b/i.test(draft.toLowerCase())) {
        issues.push('Draft contradicts Tier 3 Over-Limit Physical Ceiling block (>70kg / >150cm / >300cm).');
      }
    }

    // NẾU TẦNG 1 ĐÃ BẮT ĐƯỢC VI PHẠM -> REJECT NGAY LẬP TỨC (< 1ms, 0 Token Gemini)
    if (issues.length > 0) {
      const critique: ValidationCritique = {
        approved: false,
        issues,
        modelUsed: 'Fast-Deterministic-Gate',
        safetyReason: issues.join(' | '),
      };
      this.logger.warn(
        `ValidationAgent [Tầng 1 - Deterministic Gate] REJECTED draft for conv=${state.conversationId} (reflection #${state.reflectionCount}): ${critique.safetyReason}`,
      );
      return {
        validation: critique,
        reflectionCount: (state.reflectionCount || 0) + 1,
        handoffs: [...(state.handoffs || []), 'VALIDATION_AGENT(Deterministic) -> SUPERVISOR_REFLECTION'],
        toolsUsed: [...(state.toolsUsed || []), 'validationReflection(DETERMINISTIC_REJECT)'],
      };
    }

    // =========================================================================
    // TẦNG 2: CONDITIONAL GEMINI JUDGE (Chỉ gọi khi cần)
    // =========================================================================

    // Điều kiện bỏ qua Tầng 2 để tiết kiệm 100% quota (đặc biệt Groq 2000 TPM) và triệt tiêu độ trễ:
    // - Câu xã giao (GREETING, OUT_OF_DOMAIN, USER_IDENTITY)
    // - Thao tác biểu mẫu / danh sách đơn đã xác thực / template kết quả giao dịch (không chứa rủi ro PII/trần vật lý)
    // - Không có dữ liệu thật (combinedContext quá ngắn) và không có rủi ro PII / trần vật lý / HITL
    const intent = state.routedIntent?.intent;
    const isSocialOrOutOfDomain = intent === 'GREETING' || intent === 'OUT_OF_DOMAIN' || intent === 'USER_IDENTITY';
    const isDeterministicTemplateTurn =
      !isBlockedPii &&
      !isPhysicalCeilingViolated &&
      (intent === 'LIST_USER_SHIPMENTS' ||
        (intent === 'CREATE_ORDER' &&
          (Boolean(state.orderFormRequested) ||
            combinedContext.includes('[KẾT QUẢ TẠO ĐƠN') ||
            combinedContext.includes('[YÊU CẦU THANH TOÁN') ||
            combinedContext.includes('[KHỞI TẠO BIỂU MẪU'))) ||
        (intent === 'SCHEDULE_REDELIVERY' && combinedContext.includes('[MỞ FORM CHỌN LỊCH')));
    const hasBusinessData = combinedContext.length > 25;
    const isHighRisk = isBlockedPii || isPhysicalCeilingViolated || (state as any).requiresHitl === true;

    const shouldInvokeJudge =
      !isSocialOrOutOfDomain &&
      !isDeterministicTemplateTurn &&
      (hasBusinessData || isHighRisk);

    let finalModelUsed = 'Fast-Deterministic-Pass';

    if (shouldInvokeJudge && this.llmClient.hasAnyLlmKey()) {
      try {
        const judgeFacts =
          !state.isGuest && state.userDisplayName
            ? `- Khách đang chat đã đăng nhập: ${state.userDisplayName}\n${combinedContext}`
            : combinedContext;
        const judgeResult = await this.llmClient.evaluateValidationJudge({
          draftAnswer: draft,
          factsContext: judgeFacts,
          isBlockedPii,
          physicalCeilingViolated: isPhysicalCeilingViolated,
        });

        finalModelUsed = judgeResult.modelUsed;

        if (!judgeResult.approved && judgeResult.issues.length > 0) {
          issues.push(...judgeResult.issues);
        }
      } catch (err: any) {
        this.logger.warn(`ValidationAgent [Tầng 2 - Judge] execution error: ${err?.message}, falling back to pass.`);
      }
    }

    const approved = issues.length === 0;
    const critique: ValidationCritique = {
      approved,
      issues,
      modelUsed: finalModelUsed,
      safetyReason: approved
        ? 'Đạt chuẩn an toàn PII/BOLA, tính xác thực dữ liệu và trần vật lý.'
        : issues.join(' | '),
    };

    if (!approved) {
      this.logger.warn(
        `ValidationAgent [Tầng 2 - LLM Judge] REJECTED draft for conv=${state.conversationId} (reflection #${state.reflectionCount}): ${critique.safetyReason}`,
      );
      return {
        validation: critique,
        reflectionCount: (state.reflectionCount || 0) + 1,
        handoffs: [...(state.handoffs || []), 'VALIDATION_AGENT(LLMJudge) -> SUPERVISOR_REFLECTION'],
        toolsUsed: [...(state.toolsUsed || []), 'validationReflection(LLM_JUDGE_REJECT)'],
      };
    }

    return {
      validation: critique,
    };
  }
}
