import { Injectable, Logger } from '@nestjs/common';
import { LogisticsToolsService, TrackingResult, phonesMatch } from '../../tools/logistics-tools.service';
import { resolveCskhRoutingFromTracking } from '../../tools/cskh-routing';
import { calculateDeliveryEta, formatVnCurrentDateTimeBanner } from '../../tools/delivery-eta.util';
import { EmbeddingService } from '../../rag/embedding.service';
import { VectorStoreService } from '../../rag/vector-store.service';
import { ActionChipDto, Citation, RedeliveryConfirmationDto, RedeliveryDateOptionDto, SearchMatch, ShipmentCardDto } from '../../rag/rag.types';
import {
  ChatSessionContext,
  OrchestrationResult,
  StructuredIntentResult,
} from '../chat.types';
import { ChatRequestDto, OrderDataDto } from '../dto/chat-request.dto';
import {
  CarrierGuardrailsService,
  extractClaimCode,
  extractPhone,
  extractTrackingCode,
  normalizeCityName,
  normalizeVietnamese,
} from '../guardrails/carrier-guardrails.service';
import { QueryRewriterService } from '../router/query-rewriter.service';

@Injectable()
export class LogisticsOrchestratorService {
  private readonly logger = new Logger(LogisticsOrchestratorService.name);

  constructor(
    private readonly toolsService: LogisticsToolsService,
    private readonly embeddingService: EmbeddingService,
    private readonly vectorStore: VectorStoreService,
    private readonly guardrails: CarrierGuardrailsService,
    private readonly queryRewriter: QueryRewriterService,
  ) {}

  async execute(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    routed: StructuredIntentResult,
  ): Promise<OrchestrationResult> {
    const question = (dto.message || '').trim();
    const isGuest = (!dto.userId && !dto.userPhone && !dto.userName) || dto.senderRole === 'GUEST';
    const userDisplayName = dto.userName || dto.userId || 'Quý khách';
    const accountPhone =
      dto.userPhone ||
      (dto.userId && /^(?:\+?84|0)\d{8,11}$/.test(dto.userId.trim()) ? dto.userId.trim() : undefined);

    let result: OrchestrationResult;

    switch (routed.intent) {
      case 'OUT_OF_DOMAIN':
        result = {
          toolsUsed: ['domainBoundaryController(Out of Domain Routing)'],
          toolAugmentedContext: `\n[TỪ CHỐI NGOÀI PHẠM VI HỆ THỐNG]: Trợ lý AI Bưu cục Nexus Logistics chỉ hỗ trợ các nghiệp vụ bưu chính, vận chuyển hàng hóa, tra cứu vận đơn và quản lý tài khoản logistics. Yêu cầu "${question}" nằm ngoài phạm vi hỗ trợ.\n`,
          citations: [],
          sessionPatch: {},
        };
        break;

      case 'GREETING':
        result = this.handleGreeting(isGuest, userDisplayName);
        break;

      case 'USER_IDENTITY':
        result = this.handleUserIdentity(dto, isGuest, userDisplayName);
        break;

      case 'TRACK_SHIPMENT':
        result = await this.handleTrackShipment(dto, session, routed.params, isGuest, accountPhone);
        break;

      case 'FOLLOW_UP_SHIPMENT':
        result = await this.handleFollowUpShipment(dto, session, routed.params, isGuest, accountPhone);
        break;

      case 'LIST_USER_SHIPMENTS':
        result = await this.handleListUserShipments(dto, isGuest, userDisplayName, accountPhone, routed.params);
        break;

      case 'CALCULATE_PRICING':
        result = await this.handleCalculatePricing(question, session, routed.params);
        break;

      case 'RETURN_FEE':
        result = this.handleReturnFee(routed.params);
        break;

      case 'CANCEL_SHIPMENT':
        result = await this.handleCancelShipment(dto, session, routed.params, isGuest, accountPhone);
        break;

      case 'CHANGE_ADDRESS':
        result = await this.handleChangeAddress(dto, session, routed.params, isGuest, accountPhone);
        break;

      case 'CHANGE_CONSIGNEE':
        result = await this.handleChangeConsignee(dto, session, routed.params);
        break;

      case 'SCHEDULE_REDELIVERY':
        result = await this.handleScheduleRedelivery(dto, session, routed.params, isGuest, accountPhone);
        break;

      case 'HOLD_AT_HUB':
        result = await this.handleHoldAtHub(dto, session, routed.params);
        break;

      case 'AUDIT_DELIVERY_ATTEMPT':
        result = await this.handleAuditDeliveryAttempt(dto, session, routed.params);
        break;

      case 'TRACK_CLAIM':
        result = await this.handleTrackClaim(dto, session, routed.params);
        break;

      case 'CREATE_ORDER':
        result = await this.handleCreateOrder(dto, session, routed.params, userDisplayName, accountPhone);
        break;

      case 'ESCALATE_HUMAN':
        result = await this.handleEscalation(dto, session, routed.params);
        break;

      case 'STORAGE_AGING_POLICY':
        result = this.handleStorageAgingPolicy();
        break;

      case 'WAYBILL_FORMAT_POLICY':
        result = this.handleWaybillFormatPolicy();
        break;

      case 'KNOWLEDGE_RAG':
      default:
        result = await this.handleKnowledgeRag(question, session);
        break;
    }

    // 1. If user switched away from CREATE_ORDER or intent is not CREATE_ORDER,
    // ensure order form / payment QR is NEVER requested and clear stale pendingOrderData
    if (routed.intent !== 'CREATE_ORDER') {
      result.orderFormRequested = false;
      result.orderFormData = undefined;
      result.orderPaymentQr = undefined;
      if (session.pendingIntent === 'CREATE_ORDER') {
        result.sessionPatch = {
          ...result.sessionPatch,
          pendingOrderData: undefined,
          pendingOrderPayment: undefined,
          pendingIntent: undefined,
        };
      }
    }

    // 2. If intent is not TRACK_CLAIM, ensure claim form is NEVER requested
    if (routed.intent !== 'TRACK_CLAIM') {
      result.claimFormRequested = false;
      result.claimFormData = undefined;
      if (session.pendingIntent === 'CLAIM') {
        result.sessionPatch = {
          ...result.sessionPatch,
          pendingIntent: undefined,
        };
      }
    }

    // 2b. If intent is not SCHEDULE_REDELIVERY, ensure redelivery confirmation card is NEVER leaked
    if (routed.intent !== 'SCHEDULE_REDELIVERY') {
      result.redeliveryConfirmation = undefined;
      if (session.pendingIntent === 'REDELIVERY') {
        result.sessionPatch = {
          ...result.sessionPatch,
          pendingIntent: undefined,
          pendingData: undefined,
        };
      }
    }

    // 3. If intent is not TRACK_SHIPMENT and not LIST_USER_SHIPMENTS, ensure shipmentCards is not returning cards
    if (routed.intent !== 'TRACK_SHIPMENT' && routed.intent !== 'LIST_USER_SHIPMENTS' && routed.intent !== 'CREATE_ORDER') {
      result.shipmentCards = undefined;
    }

    return result;
  }

  private handleGreeting(isGuest: boolean, userDisplayName: string): OrchestrationResult {
    const toolAugmentedContext = isGuest
      ? `\n[Ý ĐỊNH CHÀO HỎI XÃ GIAO - KHÁCH VÃNG LAI (GUEST)]: Chào hỏi ngắn gọn, lễ phép, xưng em gọi anh/chị.\n`
      : `\n[Ý ĐỊNH CHÀO HỎI XÃ GIAO - KHÁCH HÀNG ĐÃ ĐĂNG NHẬP]: Chào anh/chị ${userDisplayName} thân thiện.\n`;

    return {
      toolsUsed: [],
      toolAugmentedContext,
      citations: [],
      actionChips: [
        { label: 'Tra cứu hành trình đơn hàng', query: 'Tra cứu hành trình đơn hàng' },
        { label: 'Dự toán cước vận chuyển', query: 'Dự toán cước vận chuyển 2kg từ TP.HCM đi Hà Nội' },
        { label: 'Tạo đơn gửi hàng mới', query: 'Tôi muốn tạo đơn gửi hàng mới' },
      ],
      sessionPatch: {},
    };
  }

  private handleUserIdentity(dto: ChatRequestDto, isGuest: boolean, userDisplayName: string): OrchestrationResult {
    if (isGuest) {
      return {
        toolsUsed: ['checkSessionIdentity(GUEST)'],
        toolAugmentedContext:
          `\n[THÔNG TIN NGƯỜI DÙNG CHƯA ĐĂNG NHẬP]:\n` +
          `- Hiện tại người dùng là Khách vãng lai (Chưa đăng nhập).\n` +
          `- HƯỚNG DẪN AI: Giải thích nhẹ nhàng do chưa đăng nhập nên chưa xem được thông tin cá nhân, mời bấm [Đăng nhập tài khoản](/login).\n`,
        citations: [],
        actionChips: [
          { label: 'Đăng nhập tài khoản', query: 'Tôi muốn đăng nhập tài khoản' },
          { label: 'Tra cứu đơn bằng mã vận đơn', query: 'Tra cứu hành trình đơn hàng' },
        ],
        sessionPatch: {},
      };
    }

    return {
      toolsUsed: [`checkSessionIdentity(${dto.senderRole || 'CUSTOMER'}:${dto.userId})`],
      toolAugmentedContext:
        `\n[THÔNG TIN HỒ SƠ TÀI KHOẢN NGƯỜI DÙNG HIỆN TẠI (ĐÃ ĐĂNG NHẬP)]:\n` +
        `- Tên người dùng / Tên hiển thị: ${userDisplayName}\n` +
        `- Mã tài khoản / Số điện thoại (User ID): ${dto.userId}\n` +
        `- Vai trò hệ thống: ${dto.senderRole === 'MERCHANT' ? 'Chủ Shop / Merchant' : 'Khách hàng (Customer)'}\n`,
      citations: [],
      actionChips: [
        { label: 'Xem các đơn của tôi', query: 'Kiểm tra các đơn hàng của tôi' },
        { label: 'Tạo đơn gửi hàng mới', query: 'Tôi muốn tạo đơn gửi hàng mới' },
      ],
      sessionPatch: {},
    };
  }

  private async handleTrackShipment(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    isGuest: boolean,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const question = dto.message || '';
    const code = (
      params.trackingCode ||
      extractTrackingCode(question) ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    if (!code) {
      return this.handleListUserShipments(dto, isGuest, dto.userName || 'Quý khách', accountPhone);
    }

    const extractedPhone =
      (params.receiverPhone && String(params.receiverPhone).trim()) ||
      dto.receiverPhone ||
      extractPhone(question);
    const isNewCode = session.selectedCode && session.selectedCode !== code;
    const phoneToUse = extractedPhone || (isNewCode ? undefined : session.receiverPhone);

    const toolsUsed = [
      `trackShipment(${code}, isGuest=${isGuest}, phone=${phoneToUse || 'none'}, accountPhone=${accountPhone || 'none'})`,
    ];
    const trackRes = await this.toolsService.trackShipment(code, isGuest, phoneToUse, accountPhone, dto.userId);

    if (!trackRes.found) {
      if (trackRes.status === 'PHONE_MISMATCH') {
        return {
          toolsUsed,
          toolAugmentedContext:
            `\n[THÔNG BÁO SỐ ĐIỆN THOẠI NGƯỜI NHẬN KHÔNG KHỚP - BẢO MẬT PII LUẬT BƯU CHÍNH]:\n` +
            `- Mã vận đơn: ${code}\n` +
            `- Số điện thoại cung cấp: ${phoneToUse}\n` +
            `- Trạng thái tài khoản: ${isGuest ? 'Khách vãng lai (Chưa đăng nhập)' : `Đã đăng nhập (${accountPhone || dto.userId})`}\n` +
            (isGuest
              ? `- Lưu ý: Số điện thoại chưa khớp hồ sơ người nhận nên chưa hiển thị thông tin đơn; mời anh/chị nhập lại SĐT hoặc đăng nhập.\n`
              : `- Lưu ý: Anh/chị ĐÃ ĐĂNG NHẬP tài khoản, tuy nhiên SĐT cung cấp chưa khớp hồ sơ người nhận của đơn ${code}. Tuyệt đối KHÔNG yêu cầu anh/chị đăng nhập lại; chỉ mời kiểm tra và nhập lại đúng SĐT người nhận (hoặc 4 số cuối).\n`),
          citations: [],
          shipmentCards: [],
          actionChips: [
            { label: 'Nhập lại SĐT người nhận', query: `Số điện thoại người nhận đơn ${code} là ` },
            ...(isGuest ? [{ label: 'Đăng nhập tài khoản', query: 'Tôi muốn đăng nhập tài khoản' }] : []),
          ],
          sessionPatch: { selectedCode: code, pendingIntent: 'TRACKING' },
        };
      }

      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[KẾT QUẢ TRA CỨU TRẠNG THÁI VẬN ĐƠN]: Không tìm thấy mã vận đơn ${code} trên hệ thống. ${trackRes.notFoundMessage || ''}\n` +
          `- HƯỚNG DẪN AI: Thông báo trung thực chưa tìm thấy dữ liệu mã ${code} và mời anh/chị kiểm tra lại mã.\n`,
        citations: [],
        actionChips: [
          { label: 'Tra cứu đơn khác', query: 'Tra cứu hành trình đơn hàng' },
          { label: 'Dự toán cước phí', query: 'Dự toán cước vận chuyển 2kg từ TP.HCM đi Hà Nội' },
        ],
        sessionPatch: { selectedCode: code },
      };
    }

    if (trackRes.status === 'REQUIRES_RECEIVER_PHONE') {
      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[YÊU CẦU BẮT BUỘC CUNG CẤP SỐ ĐIỆN THOẠI NGƯỜI NHẬN ĐỂ TRA CỨU ĐƠN HÀNG ${code}]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- Trạng thái xác thực: ${isGuest ? 'Khách vãng lai (Chưa đăng nhập)' : `Đã đăng nhập — tài khoản ${accountPhone || dto.userId} khác SĐT gửi/nhận của đơn`}\n` +
          (isGuest
            ? `- Kết luận: Mời anh/chị cung cấp Số điện thoại người nhận (hoặc 4 số cuối) hay đăng nhập tài khoản chính chủ để mở khóa chi tiết đơn ${code}.\n`
            : `- Kết luận: Anh/chị ĐÃ ĐĂNG NHẬP nhưng tài khoản hiện tại không phải người gửi/người nhận của đơn ${code}. Tuyệt đối KHÔNG yêu cầu anh/chị đăng nhập lại; chỉ lịch sự mời anh/chị cung cấp Số điện thoại người nhận (hoặc 4 số cuối) của đơn ${code} để xác thực bảo mật PII.\n`),
        citations: [],
        shipmentCards: [],
        actionChips: [
          { label: 'Cung cấp SĐT người nhận', query: `Số điện thoại người nhận đơn ${code} là ` },
          ...(isGuest ? [{ label: 'Đăng nhập tài khoản', query: 'Tôi muốn đăng nhập tài khoản' }] : []),
        ],
        sessionPatch: { selectedCode: code, pendingIntent: 'TRACKING' },
      };
    }

    const built = this.buildVerifiedTrackingContext(dto, trackRes, isGuest, accountPhone, Boolean(extractedPhone));
    return {
      toolsUsed,
      toolAugmentedContext: built.context,
      citations: [],
      shipmentCards: [built.card],
      actionChips: built.actionChips,
      sessionPatch: {
        selectedCode: trackRes.trackingNumber,
        receiverPhone: phoneToUse,
        pendingIntent: undefined,
        lastShipmentSummary: {
          code: trackRes.trackingNumber,
          itemName: trackRes.itemName,
          status: trackRes.status,
          statusText: trackRes.statusText,
          codAmount: trackRes.codAmount,
          weightKg: trackRes.weightKg,
          isVerified: true,
        },
      },
    };
  }

  private async handleFollowUpShipment(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    isGuest: boolean,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const code = (
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      session.lastShipments?.[0]?.code ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    if (!code) {
      return {
        toolsUsed: [],
        toolAugmentedContext:
          `\n[YÊU CẦU LÀM RÕ MÃ VẬN ĐƠN]: Khách hàng đang hỏi tiếp về đơn hàng nhưng chưa xác định được mã vận đơn trong phiên hội thoại. Hãy lịch sự hỏi anh/chị cho em xin mã vận đơn cần kiểm tra ạ.\n`,
        citations: [],
        sessionPatch: {},
      };
    }

    const phoneToUse = session.receiverPhone || dto.receiverPhone || extractPhone(dto.message || '');
    const toolsUsed = [`trackShipment(${code}, followUp=${params.attribute || 'general'})`];
    const trackRes = await this.toolsService.trackShipment(code, isGuest, phoneToUse, accountPhone, dto.userId);

    if (!trackRes.found || trackRes.status === 'REQUIRES_RECEIVER_PHONE' || trackRes.status === 'PHONE_MISMATCH') {
      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[YÊU CẦU XÁC THỰC CHO ĐƠN ${code}]: Trạng thái kiểm tra là ${trackRes.status}. Theo quy chuẩn bảo mật PII, ${
            isGuest
              ? `mời anh/chị cung cấp số điện thoại người nhận hoặc đăng nhập tài khoản để xem chi tiết thuộc tính "${params.attribute || 'general'}" của đơn ${code}.`
              : `anh/chị đã đăng nhập nhưng đơn này thuộc số điện thoại khác; KHÔNG yêu cầu đăng nhập lại, chỉ mời anh/chị cung cấp số điện thoại người nhận (hoặc 4 số cuối) để xem chi tiết thuộc tính "${params.attribute || 'general'}" của đơn ${code}.`
          }\n`,
        citations: [],
        shipmentCards: [],
        sessionPatch: { selectedCode: code, pendingIntent: 'TRACKING' },
      };
    }

    const context =
      `\n[HƯỚNG DẪN AI TRẢ LỜI CÂU HỎI TIẾP THEO VỀ ĐƠN HÀNG ${trackRes.trackingNumber} (MULTI-TURN CONTEXTUAL QA)]:\n` +
      `- Câu hỏi nối tiếp của khách: "${dto.message}" (Trọng tâm: ${params.attribute || 'general'})\n` +
      `- Mã vận đơn: ${trackRes.trackingNumber}\n` +
      `- Trạng thái: ${trackRes.statusText} (${trackRes.status})\n` +
      `- Tên hàng hóa: ${trackRes.itemName || 'Bưu phẩm tiêu chuẩn'}\n` +
      `- Khối lượng: ${trackRes.weightKg ? `${trackRes.weightKg} kg` : 'Chưa ghi nhận chi tiết trên vận đơn (mặc định tiêu chuẩn)'}\n` +
      `- Cước vận chuyển: ${trackRes.shippingFee === undefined ? 'Chưa có dữ liệu cước trên vận đơn; không tự dự toán hoặc dùng tiền COD thay cước' : `${trackRes.shippingFee.toLocaleString('vi-VN')} VNĐ`}\n` +
      `- Tiền thu hộ COD: ${(trackRes.codAmount ?? 0).toLocaleString('vi-VN')} VNĐ\n` +
      `- Người gửi: ${trackRes.senderName || 'Không rõ'}${trackRes.senderAddress ? ` (${trackRes.senderAddress})` : ''}\n` +
      `- Người nhận: ${trackRes.receiverName || 'Không rõ'}\n` +
      (trackRes.receiverPhone ? `- Số điện thoại người nhận: ${trackRes.receiverPhone}\n` : '') +
      `- Địa chỉ nhận hàng (Nơi giao đến): ${trackRes.receiverAddress || [trackRes.receiverWard, trackRes.receiverDistrict, trackRes.receiverProvince].filter(Boolean).join(', ') || trackRes.receiverCity || 'Chưa cập nhật'}\n` +
      `- Vị trí hiện tại: ${trackRes.currentLocation || 'Đang cập nhật'}\n` +
      `- Ngày giờ hiện tại (lịch thật): ${formatVnCurrentDateTimeBanner()}\n` +
      `- Thời gian dự kiến giao (tính theo tuyến & lịch thật): ${trackRes.estimatedDelivery || 'Trong ngày làm việc tiếp theo'}\n` +
      (trackRes.courierName ? `- Bưu tá phụ trách: ${trackRes.courierName}${trackRes.courierPhone ? ` (${trackRes.courierPhone})` : ''}\n` : '') +
      `- Lịch sử hành trình gần nhất:\n${trackRes.timeline.slice(0, 4).map((t) => `  * ${t.time}: ${t.description}`).join('\n')}\n` +
      `- HƯỚNG DẪN AI: Trả lời TRỰC TIẾP và CHÍNH XÁC vào đúng câu hỏi nối tiếp của anh/chị dựa trên thông số thực ở trên (xưng em, gọi anh/chị, không hỏi lại mã đơn).\n`;

    const wantsCardReDisplay = /\b(?:hien thi don|xem the|the don|mo the|xem lai don|xem chi tiet van don)\b/i.test(
      normalizeVietnamese(dto.message || ''),
    );

    return {
      toolsUsed,
      toolAugmentedContext: context,
      citations: [],
      shipmentCards: wantsCardReDisplay ? [this.toShipmentCard(trackRes)] : undefined,
      actionChips: [
        { label: `Chi tiết hành trình ${trackRes.trackingNumber}`, query: `Kiểm tra đơn ${trackRes.trackingNumber}` },
        { label: 'Hẹn giao lại', query: `Hẹn giao lại đơn ${trackRes.trackingNumber} vào ngày mai` },
      ],
      sessionPatch: {
        selectedCode: trackRes.trackingNumber,
        pendingIntent: undefined,
        lastShipmentSummary: {
          code: trackRes.trackingNumber,
          itemName: trackRes.itemName,
          status: trackRes.status,
          statusText: trackRes.statusText,
          codAmount: trackRes.codAmount,
          weightKg: trackRes.weightKg,
          isVerified: true,
        },
      },
    };
  }

  private async handleListUserShipments(
    dto: ChatRequestDto,
    isGuest: boolean,
    userDisplayName: string,
    accountPhone?: string,
    params?: Record<string, any>,
  ): Promise<OrchestrationResult> {
    if (isGuest || (!dto.userId && !accountPhone)) {
      return {
        toolsUsed: ['trackingConsultationController(GUEST)'],
        toolAugmentedContext:
          `\n[TƯ VẤN PHƯƠNG THỨC TRA CỨU VẬN ĐƠN DÀNH CHO KHÁCH VÃNG LAI]:\n` +
          `- HƯỚNG DẪN AI: Mời anh/chị (1) [Đăng nhập tài khoản](/login) để xem toàn bộ danh sách đơn hàng, HOẶC (2) Gửi trực tiếp Mã vận đơn + SĐT người nhận để tra cứu nhanh.\n`,
        citations: [],
        actionChips: [
          { label: 'Đăng nhập tài khoản', query: 'Tôi muốn đăng nhập tài khoản' },
          { label: 'Dự toán cước vận chuyển', query: 'Dự toán cước vận chuyển 2kg từ TP.HCM đi Hà Nội' },
        ],
        sessionPatch: {},
      };
    }

    const effectiveUserId = dto.userId || accountPhone!;
    const rawDirection = String(params?.direction || '').toUpperCase();
    const nq = normalizeVietnamese(dto.message || '');
    const direction: 'ALL' | 'SENT' | 'RECEIVED' =
      rawDirection === 'RECEIVED' || rawDirection === 'SENT'
        ? rawDirection
        : /\b(?:sap nhan|don nhan|gui den toi|gui toi toi|giao cho toi|sap giao)\b/i.test(nq)
          ? 'RECEIVED'
          : /\b(?:toi gui|vua gui|da gui|don gui)\b/i.test(nq)
            ? 'SENT'
            : 'ALL';

    const toolsUsed = [`getUserShipments(User:${effectiveUserId}${direction !== 'ALL' ? `:${direction}` : ''})`];
    const userShipments = await this.toolsService.getUserShipments(effectiveUserId, 5, accountPhone, direction);

    if (userShipments.total === 0) {
      const scopeText =
        direction === 'RECEIVED'
          ? 'đơn hàng sắp nhận'
          : direction === 'SENT'
            ? 'đơn hàng đã gửi'
            : 'đơn gửi hoặc đơn nhận';
      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[KẾT QUẢ TRA CỨU ĐƠN HÀNG CỦA TÀI KHOẢN ĐÃ ĐĂNG NHẬP ${userDisplayName}]:\n` +
          `- Trạng thái tài khoản: ĐÃ ĐĂNG NHẬP (${accountPhone || effectiveUserId}).\n` +
          `- Kết quả: Hiện tài khoản chưa ghi nhận ${scopeText} nào khớp với tài khoản/SĐT này trên hệ thống.\n` +
          `- HƯỚNG DẪN AI: Thông báo nhẹ nhàng cho anh/chị ${userDisplayName} rằng tài khoản hiện chưa có ${scopeText} nào, mời anh/chị gửi trực tiếp Mã vận đơn nếu muốn tra cứu đơn cụ thể hoặc tạo đơn gửi hàng mới. TUYỆT ĐỐI KHÔNG nói anh/chị chưa đăng nhập hay yêu cầu đăng nhập lại.\n`,
        citations: [],
        actionChips: [
          ...(direction !== 'ALL'
            ? [{ label: 'Xem tất cả đơn hàng của tôi', query: 'Kiểm tra tất cả các đơn hàng của tôi' }]
            : []),
          { label: 'Tạo đơn gửi hàng mới', query: 'Tôi muốn tạo đơn gửi hàng mới' },
          { label: 'Dự toán cước vận chuyển', query: 'Dự toán cước vận chuyển 2kg từ TP.HCM đi Hà Nội' },
        ],
        sessionPatch: {},
      };
    }

    if (userShipments.total === 1) {
      const latestCode = userShipments.items[0].code;
      const detail = await this.toolsService.trackShipment(latestCode, false, undefined, accountPhone, dto.userId);
      if (detail.found && detail.status !== 'REQUIRES_RECEIVER_PHONE') {
        const built = this.buildVerifiedTrackingContext(dto, detail, false, accountPhone, false);
        return {
          toolsUsed,
          toolAugmentedContext: built.context,
          citations: [],
          shipmentCards: [built.card],
          actionChips: built.actionChips,
          sessionPatch: { selectedCode: latestCode, lastShipments: userShipments.items },
        };
      }
    }

    const listLabel =
      direction === 'RECEIVED'
        ? 'đơn hàng sắp nhận'
        : direction === 'SENT'
          ? 'đơn hàng anh/chị đã gửi'
          : 'đơn hàng gần đây';

    return {
      toolsUsed,
      toolAugmentedContext:
        `\n[DANH SÁCH CÁC ĐƠN HÀNG CỦA TÀI KHOẢN ${userDisplayName}]:\n` +
        `- Phân loại: ${listLabel}.\n` +
        `- Tổng số đơn tìm thấy: ${userShipments.total} đơn hàng.\n` +
        `- Giao diện chat đã tự động hiển thị ${userShipments.total} thẻ vận đơn (Shipment Cards) và các nút thao tác ngay bên dưới tin nhắn này.\n` +
        `- Yêu cầu phản hồi: Chỉ nhắn ngắn gọn 1-2 câu chào anh/chị ${userDisplayName} và thông báo hệ thống đã hiển thị ${userShipments.total} ${listLabel} ở bên dưới để anh/chị bấm chọn xem chi tiết hoặc thao tác. KHÔNG kẻ bảng Markdown, KHÔNG liệt kê lặp lại danh sách đơn hay giải thích mã trạng thái tiếng Anh.\n`,
      citations: [],
      shipmentCards: userShipments.items.map((s) => ({
        code: s.code,
        status: s.status,
        statusText: s.statusText,
        itemName: s.itemName,
        receiverCity: s.receiverCity,
        receiverName: s.receiverName,
        codAmount: s.codAmount,
        createdAt: s.createdAt,
      })),
      actionChips: userShipments.items.slice(0, 3).map((s) => ({
        label: `Xem đơn ${s.code}`,
        query: `Kiểm tra chi tiết đơn ${s.code}`,
      })),
      sessionPatch: {
        lastShipments: userShipments.items,
        selectedCode: userShipments.items[0]?.code,
      },
    };
  }

  private async handleCalculatePricing(
    question: string,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const prev = session.lastPricingParams || (session.pendingIntent === 'PRICING' ? session.pendingData : undefined);
    const fromCity = params.fromCity ? normalizeCityName(String(params.fromCity)) : prev?.fromCity;
    const toCity = params.toCity ? normalizeCityName(String(params.toCity)) : prev?.toCity;
    const weight = Number(params.weightKg) > 0 ? Number(params.weightKg) : prev?.weight;

    const length = Number(params.lengthCm) || prev?.dimensions?.length || 0;
    const width = Number(params.widthCm) || prev?.dimensions?.width || 0;
    const height = Number(params.heightCm) || prev?.dimensions?.height || 0;
    const dimensionsCm = length > 0 && width > 0 && height > 0 ? { length, width, height } : undefined;

    if (params.needsClarification || (!fromCity && !toCity && !weight && !dimensionsCm)) {
      return {
        toolsUsed: [],
        toolAugmentedContext:
          `\n[YÊU CẦU CSKH HỎI LẠI THÔNG TIN TÍNH CƯỚC VẬN CHUYỂN (ACTIVE CLARIFICATION)]:\n` +
          `- Trạng thái: Khách hàng hỏi giá cước ("${question}") nhưng chưa cung cấp tuyến đường và cân nặng.\n` +
          `- HƯỚNG DẪN AI: Chào hỏi niềm nở và hỏi lại anh/chị 3 thông tin: (1) Tuyến gửi -> nhận (tỉnh/thành), (2) Khối lượng (kg hoặc Dài x Rộng x Cao cm), (3) Loại hàng hóa.\n`,
        citations: [],
        actionChips: [
          { label: 'Báo giá Nội thành TP.HCM (1kg)', query: 'Tính cước gửi hàng nội thành TP.HCM 1kg' },
          { label: 'TP.HCM -> Hà Nội 1kg', query: 'Tính cước gửi hàng từ TP.HCM đi Hà Nội 1kg' },
          { label: 'Báo giá hàng cồng kềnh', query: 'Dự toán cước hàng cồng kềnh kích thước 50x40x30cm nặng 5kg' },
        ],
        sessionPatch: {
          pendingIntent: 'PRICING',
          pendingData: { fromCity, toCity, weight, dimensions: dimensionsCm },
          lastPricingParams: { fromCity, toCity, weight, dimensions: dimensionsCm },
        },
      };
    }

    const effFrom = fromCity || 'HO CHI MINH';
    const effTo = toCity || (effFrom === 'HA NOI' ? 'HO CHI MINH' : 'HA NOI');
    const effFromLabel = this.resolveCanonicalProvince(effFrom, true) || effFrom;
    const effToLabel = this.resolveCanonicalProvince(effTo, true) || effTo;
    const effWeight = Math.max(0.1, weight || 1);

    const isIntra = effFrom === effTo;
    const toolsUsed = [
      `calculatePricing(${effFrom}->${effTo}:${effWeight}kg${dimensionsCm ? `:${length}x${width}x${height}cm` : ''})`,
    ];

    const [stdPricing, expPricing, intraHcmPricing] = await Promise.all([
      this.toolsService.calculatePricing(effWeight, 'STANDARD', effFrom, effTo, 'GUEST', dimensionsCm),
      this.toolsService.calculatePricing(effWeight, 'EXPRESS', effFrom, effTo, 'GUEST', dimensionsCm),
      isIntra
        ? Promise.resolve(null)
        : this.toolsService.calculatePricing(effWeight, 'STANDARD', 'HO CHI MINH', 'HO CHI MINH', 'GUEST', dimensionsCm),
    ]);

    const volumetricWeightKg = dimensionsCm
      ? Number(((dimensionsCm.length * dimensionsCm.width * dimensionsCm.height) / 6000).toFixed(2))
      : 0;
    const chargeableWeightKg = Math.max(effWeight, volumetricWeightKg);

    const stdEta = calculateDeliveryEta({
      status: 'CREATED',
      serviceType: 'STANDARD',
      originProvince: effFrom,
      destinationProvince: effTo,
    });
    const expEta = isIntra
      ? calculateDeliveryEta({
          status: 'CREATED',
          serviceType: 'EXPRESS',
          originProvince: effFrom,
          destinationProvince: effTo,
        })
      : null;

    const toolAugmentedContext =
      `\n[BẢNG BÁO GIÁ CƯỚC THỜI GIAN THỰC TỪ MICROSERVICE PRICING-SERVICE]:\n` +
      `- Ngày giờ hiện tại (lịch thật): ${formatVnCurrentDateTimeBanner()}\n` +
      `- Tuyến đường chính xác định giá: ${isIntra ? `Nội thành ${effFromLabel}` : `Từ ${effFromLabel} đến ${effToLabel}`} (${effFromLabel} → ${effToLabel})\n` +
      `- Khối lượng thực tế: ${effWeight} kg\n` +
      (volumetricWeightKg > 0
        ? `- Kích thước: ${length}x${width}x${height} cm -> Cân nặng thể tích IATA = (${length}x${width}x${height})/6000 = ${volumetricWeightKg} kg\n`
        : '') +
      `- Trọng lượng tính cước (Chargeable Weight): ${chargeableWeightKg} kg (${volumetricWeightKg > effWeight ? `Do cân nặng thể tích ${volumetricWeightKg} kg > cân nặng thực tế ${effWeight} kg nên tính cước theo cân nặng thể tích theo chuẩn IATA` : 'Áp dụng trọng lượng thực tế'})\n` +
      `- Mức cước & Ngày giao dự kiến (tính từ hôm nay theo chính sách trung chuyển đường bộ):\n` +
      `  * Gói Tiêu chuẩn đường bộ (STANDARD): ${stdPricing.totalFee.toLocaleString('vi-VN')} VNĐ (Cước cơ sở: ${stdPricing.baseFee.toLocaleString('vi-VN')}đ${stdPricing.excessFee > 0 ? ` + phụ trội cân nặng: ${stdPricing.excessFee.toLocaleString('vi-VN')}đ` : ''}${stdPricing.zoneSurcharge > 0 ? ` + phụ phí tuyến: ${stdPricing.zoneSurcharge.toLocaleString('vi-VN')}đ` : ''}) | Dự kiến giao: ${stdEta.estimatedDelivery}\n` +
      (isIntra && expEta
        ? `  * Gói Hỏa tốc 24h Nội thành (EXPRESS — gắn cờ ưu tiên đỏ cam trên App Bưu tá): ${expPricing.totalFee.toLocaleString('vi-VN')} VNĐ | Dự kiến giao: ${expEta.estimatedDelivery}\n`
        : `  * Lưu ý Hỏa tốc 24h: Chỉ áp dụng tuyến Nội thành; tuyến liên tỉnh ${effFromLabel} → ${effToLabel} vận chuyển 100% bằng xe tải trung chuyển đường bộ (Linehaul).\n`) +
      `  * Chi tiết cấu thành: ${stdPricing.breakdown}\n` +
      (intraHcmPricing
        ? `- Tham chiếu thêm gói Tiêu chuẩn Nội thành TP.HCM cho ${chargeableWeightKg}kg: ${intraHcmPricing.totalFee.toLocaleString('vi-VN')} VNĐ\n`
        : '') +
      `- Lưu ý bắt buộc về cước tạm tính: Mức cước trên là cước tạm tính do hệ thống tra cứu từ biểu phí dựa trên thông tin tuyến đường, khối lượng và kích thước khách hàng cung cấp. Cước chính thức có thể chênh lệch nếu kết quả cân đo thực tế (khối lượng/kích thước quy đổi) tại thời điểm bưu tá nhận hàng hoặc tại bưu cục khác với thông tin khai báo; mọi điều chỉnh (nếu có) sẽ được thông báo và đối soát minh bạch theo số liệu cân đo thực tế tại bưu cục.\n` +
      `- HƯỚNG DẪN AI TRẢ LỜI: Trình bày mạch lạc, ngắn gọn, tự nhiên, đúng chính tả tiếng Việt có dấu (ghi rõ tên tỉnh/thành đầy đủ như "${effFromLabel} → ${effToLabel}", tuyệt đối không viết hoa không dấu kiểu "HO CHI MINH" hay sai dấu kiểu "HO CHÍ MINH"). Nêu rõ tuyến đường (${effFromLabel} → ${effToLabel}), cân nặng thực tế (${effWeight} kg)${volumetricWeightKg > 0 ? `, công thức quy đổi IATA (${length}x${width}x${height})/6000 = ${volumetricWeightKg} kg và trọng lượng tính cước áp dụng (${chargeableWeightKg} kg)` : ''}, mức cước và ngày giao dự kiến thực tế tính từ hôm nay theo chính sách trung chuyển đường bộ. Luôn kết thúc bằng một câu lưu ý ngắn gọn rằng đây là cước tạm tính dựa trên thông tin anh/chị cung cấp, có thể chênh lệch theo kết quả cân đo thực tế khi nhận hàng/tại bưu cục và sẽ được đối soát minh bạch. Kết thúc câu trọn vẹn, không bỏ lửng.\n`;

    return {
      toolsUsed,
      toolAugmentedContext,
      citations: [],
      actionChips: [
        { label: 'Tạo đơn với giá cước này', query: 'Tạo đơn ngay' },
        { label: 'Tính tuyến đường khác', query: 'Dự toán cước vận chuyển' },
      ],
      sessionPatch: {
        pendingIntent: 'PRICING',
        pendingData: { fromCity: effFrom, toCity: effTo, weight: effWeight, dimensions: dimensionsCm },
        lastPricingParams: { fromCity: effFrom, toCity: effTo, weight: effWeight, dimensions: dimensionsCm },
      },
    };
  }

  private handleReturnFee(params: Record<string, any>): OrchestrationResult {
    const baseFee = Number(params.shippingFee) || 30000;
    const standardRes = this.toolsService.calculateReturnFee(baseFee, 'STANDARD');
    const vipRes = this.toolsService.calculateReturnFee(baseFee, 'VIP_ENTERPRISE');

    return {
      toolsUsed: ['calculateReturnFee(Rule-based Policy)'],
      toolAugmentedContext:
        `\n[CHÍNH SÁCH CƯỚC CHUYỂN HOÀN RULE-BASED POLICY]:\n` +
        `- ${standardRes.explanation}\n` +
        `- ${vipRes.explanation}\n` +
        `- Quy trình 3 lần giao thất bại: Sau tối đa 3 lần phát hàng thất bại (hoặc khách từ chối nhận), đơn sẽ tự động kích hoạt chuyển hoàn về người gửi.\n`,
      citations: [],
      sessionPatch: {},
    };
  }

  private async handleCancelShipment(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    isGuest: boolean,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const code = (
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    if (params.keepOrder) {
      return {
        toolsUsed: ['keepOrderConfirmation(HITL)'],
        toolAugmentedContext: `\n[XÁC NHẬN GIỮ NGUYÊN ĐƠN HÀNG]: Khách hàng đổi ý không hủy đơn ${code || ''}. Hãy xác nhận vui vẻ đơn hàng vẫn tiếp tục hành trình bình thường.\n`,
        citations: [],
        sessionPatch: { pendingIntent: undefined },
      };
    }

    if (isGuest) {
      return {
        toolsUsed: ['securityGuard(GUEST_CANCEL_BLOCKED)'],
        toolAugmentedContext: `\n[BẢO MẬT HỆ THỐNG - CHẶN HỦY ĐƠN KHI CHƯA ĐĂNG NHẬP]: Khách vãng lai không được phép hủy đơn qua chat. Mời anh/chị [Đăng nhập tài khoản](/login) chính chủ để thực hiện.\n`,
        citations: [],
        actionChips: [{ label: 'Đăng nhập tài khoản', query: 'Tôi muốn đăng nhập tài khoản' }],
        sessionPatch: {},
      };
    }

    if (!code) {
      const userShipments =
        dto.userId || accountPhone
          ? await this.toolsService.getUserShipments(dto.userId || accountPhone, 5, accountPhone)
          : { total: 0, items: [] };
      if (userShipments.total === 1) {
        return this.prepareCancelConfirmation(dto, session, userShipments.items[0].code, params.confirmed === true, accountPhone);
      }
      return {
        toolsUsed: ['cancelFlow(NEED_TRACKING_CODE)'],
        toolAugmentedContext: `\n[YÊU CẦU MÃ VẬN ĐƠN ĐỂ HỦY]: Mời anh/chị cung cấp Mã vận đơn cần hủy để hệ thống kiểm tra trạng thái thực tế trước khi hủy.\n`,
        citations: [],
        sessionPatch: { pendingIntent: 'CANCEL' },
      };
    }

    return this.prepareCancelConfirmation(dto, session, code, params.confirmed === true, accountPhone);
  }

  private async prepareCancelConfirmation(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    code: string,
    confirmed: boolean,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const toolsUsed = [`trackShipment(${code})`];
    const trackRes = await this.toolsService.trackShipment(code, false, undefined, accountPhone, dto.userId);

    if (!trackRes.found) {
      return {
        toolsUsed,
        toolAugmentedContext: `\n[KHÔNG TÌM THẤY MÃ VẬN ĐƠN ${code} ĐỂ HỦY]: Thông báo hệ thống chưa tìm thấy mã ${code}.\n`,
        citations: [],
        sessionPatch: {},
      };
    }

    // BOLA check: verify requester owns/receives the order if logged in
    const userPhone = accountPhone || dto.userPhone;
    const isOwner =
      dto.senderRole === 'MERCHANT' ||
      (dto.userId && trackRes.userId && dto.userId === trackRes.userId) ||
      (userPhone && (phonesMatch(trackRes.senderPhone, userPhone) || phonesMatch(trackRes.receiverPhone, userPhone)));

    if (!isOwner && trackRes.status === 'REQUIRES_RECEIVER_PHONE') {
      return {
        toolsUsed,
        toolAugmentedContext: `\n[BẢO MẬT BOLA - TỪ CHỐI HỦY ĐƠN NGƯỜI KHÁC]: Tài khoản hiện tại không phải chủ sở hữu của đơn hàng ${code}.\n`,
        citations: [],
        sessionPatch: {},
      };
    }

    const nonCancellableStatuses = ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERING', 'DELIVERED', 'RETURNING', 'RETURNED'];
    if (nonCancellableStatuses.includes(trackRes.status)) {
      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[CẢNH BÁO TỪ CHỐI HỦY ĐƠN THEO QUY CHUẨN VẬN HÀNH BƯU CHÍNH (TÍNH BẤT KHẢ KHÁNG ĐANG VẬN CHUYỂN)]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- Trạng thái: ${trackRes.statusText} (${trackRes.status})\n` +
          `- HƯỚNG DẪN AI: Giải thích nhẹ nhàng kiện hàng đang luân chuyển trên mạng lưới hoặc đang đi phát nên không thể hủy ngang; khi bưu tá liên hệ phát, người nhận có thể từ chối nhận để chuyển hoàn về người gửi.\n`,
        citations: [],
        sessionPatch: { selectedCode: code, pendingIntent: undefined },
      };
    }

    const isPendingCancelSameCode = session.pendingIntent === 'CANCEL' && session.selectedCode === code;
    if (confirmed || isPendingCancelSameCode) {
      const validation = await this.guardrails.callValidationAgent(
        dto.message || '',
        'CANCEL_SHIPMENT',
        code,
        session.history,
      );
      toolsUsed.push(`validationAgent(${validation.modelUsed}:${validation.isSafe ? 'APPROVED' : 'REJECTED'})`);
      if (!validation.isSafe) {
        return {
          toolsUsed,
          toolAugmentedContext: `\n[SAFETY GATEKEEPER TỪ CHỐI]: ${validation.reason}\n`,
          citations: [],
          sessionPatch: { pendingIntent: undefined },
        };
      }

      toolsUsed.push(`cancelShipment(${code})`);
      const cancelRes = await this.toolsService.cancelShipment(code, 'Khách hàng xác nhận hủy đơn qua Trợ lý AI');
      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[KẾT QUẢ HỦY ĐƠN HÀNG THÀNH CÔNG THEO XÁC NHẬN TỪ KHÁCH HÀNG]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- Kết quả: ${cancelRes.message}\n` +
          `- Phí hủy đơn: 0 VNĐ (Miễn phí 100%).\n`,
        citations: [],
        actionChips: [
          { label: 'Tạo đơn mới', query: 'Tạo đơn ngay' },
          { label: 'Xem các đơn của tôi', query: 'Kiểm tra các đơn hàng của tôi' },
        ],
        sessionPatch: { selectedCode: code, pendingIntent: undefined },
      };
    }

    return {
      toolsUsed,
      toolAugmentedContext:
        `\n[THẨM ĐỊNH NGHIỆP VỤ HỦY ĐƠN & YÊU CẦU XÁC NHẬN HUMAN-IN-THE-LOOP]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Tên hàng hóa: ${trackRes.itemName || 'Bưu phẩm tiêu chuẩn'}\n` +
        `- Trạng thái hiện tại: ${trackRes.statusText}\n` +
        `- HƯỚNG DẪN AI: Xác nhận đơn ${code} đủ điều kiện hủy miễn phí 100% (0 VNĐ) và yêu cầu anh/chị bấm nút xác nhận hoặc nhắn "Đồng ý hủy" trước khi phát lệnh dừng lấy hàng.\n`,
      citations: [],
      actionChips: [
        { label: `Đồng ý hủy đơn ${code}`, query: `Đồng ý hủy đơn ${code}` },
        { label: `Giữ lại đơn ${code}`, query: `Không hủy nữa, giữ lại đơn ${code}` },
      ],
      sessionPatch: { selectedCode: code, pendingIntent: 'CANCEL' },
    };
  }

  private async handleChangeAddress(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    isGuest: boolean,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const code = (
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    const newAddress = (params.newAddress || session.pendingData?.newAddress || '').toString().trim();

    if (!code) {
      return {
        toolsUsed: ['changeAddressFlow(NEED_TRACKING_CODE)'],
        toolAugmentedContext:
          `\n[YÊU CẦU CSKH HỎI LẠI THÔNG TIN ĐỔI ĐỊA CHỈ NHẬN HÀNG]:\n` +
          `- HƯỚNG DẪN AI: Hỏi anh/chị 3 thông tin: (1) Mã vận đơn cần đổi địa chỉ, (2) Địa chỉ mới chi tiết, (3) SĐT người nhận nếu cần xác thực.\n`,
        citations: [],
        sessionPatch: { pendingIntent: 'CHANGE_ADDRESS', pendingData: newAddress ? { newAddress } : undefined },
      };
    }

    if (!newAddress || newAddress.length < 6) {
      return {
        toolsUsed: [`trackShipment(${code})`],
        toolAugmentedContext:
          `\n[YÊU CẦU CSKH HỎI LẠI ĐỊA CHỈ MỚI CHO VẬN ĐƠN ${code}]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- HƯỚNG DẪN AI: Mời anh/chị cung cấp địa chỉ giao hàng mới chi tiết (Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành) để bên em cập nhật cho đơn ${code}.\n`,
        citations: [],
        sessionPatch: { selectedCode: code, pendingIntent: 'CHANGE_ADDRESS' },
      };
    }

    const trackRes = await this.toolsService.trackShipment(code, isGuest, session.receiverPhone, accountPhone, dto.userId);
    if (trackRes.found && trackRes.status === 'DELIVERED') {
      return {
        toolsUsed: [`trackShipment(${code})`],
        toolAugmentedContext: `\n[KHÔNG THỂ ĐỔI ĐỊA CHỈ]: Đơn hàng ${code} đã giao thành công nên không thể điều chỉnh địa chỉ nhận hàng.\n`,
        citations: [],
        sessionPatch: { selectedCode: code, pendingIntent: undefined },
      };
    }

    const validation = await this.guardrails.callValidationAgent(
      dto.message || '',
      'CHANGE_ADDRESS',
      code,
      session.history,
    );
    const toolsUsed = [`validationAgent(${validation.modelUsed})`];
    if (!validation.isSafe) {
      return {
        toolsUsed,
        toolAugmentedContext: `\n[SAFETY GATEKEEPER TỪ CHỐI ĐỔI ĐỊA CHỈ]: ${validation.reason}\n`,
        citations: [],
        sessionPatch: { pendingIntent: undefined },
      };
    }

    toolsUsed.push(`changeDeliveryAddress(${code}, ${newAddress})`);
    const changeRes = await this.toolsService.changeDeliveryAddress({
      trackingNumber: code,
      newAddress,
      reason: 'Khách hàng yêu cầu đổi địa chỉ qua Trợ lý AI',
    });

    return {
      toolsUsed,
      toolAugmentedContext:
        `\n[KẾT QUẢ ĐIỀU CHỈNH ĐỊA CHỈ GIAO HÀNG THÀNH CÔNG]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Địa chỉ giao hàng mới: ${newAddress}\n` +
        `- Trạng thái: ${changeRes.message}\n`,
      citations: [],
      actionChips: [{ label: `Kiểm tra lại đơn ${code}`, query: `Kiểm tra đơn ${code}` }],
      sessionPatch: { selectedCode: code, pendingIntent: undefined, pendingData: undefined },
    };
  }

  private async handleChangeConsignee(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const code = (
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    const newPhone =
      (params.newReceiverPhone && String(params.newReceiverPhone).trim()) ||
      extractPhone(dto.message || '') ||
      session.pendingData?.newReceiverPhone ||
      '';
    const newName =
      (params.newReceiverName && String(params.newReceiverName).trim()) ||
      session.pendingData?.newReceiverName ||
      'Người nhận hộ được ủy quyền';

    if (!code || !newPhone) {
      return {
        toolsUsed: ['changeConsigneeFlow(ACTIVE_CLARIFICATION)'],
        toolAugmentedContext:
          `\n[YÊU CẦU THÔNG TIN ĐỔI NGƯỜI NHẬN HỘ]: Để cập nhật trực tiếp lên App bưu tá, mời anh/chị cung cấp rõ ${!code ? 'Mã vận đơn và ' : ''}Họ tên + Số điện thoại của người nhận hộ mới nhé ạ (hoàn toàn miễn phí 0 VNĐ nếu giữ nguyên địa chỉ).\n`,
        citations: [],
        sessionPatch: {
          selectedCode: code || session.selectedCode,
          pendingIntent: 'CHANGE_CONSIGNEE',
          pendingData: { newReceiverName: newName, newReceiverPhone: newPhone || undefined },
        },
      };
    }

    const res = await this.toolsService.changeConsignee({
      trackingNumber: code,
      newReceiverName: newName,
      newReceiverPhone: newPhone,
    });

    return {
      toolsUsed: [`changeConsignee(${code}, ${res.newReceiver.name}, ${res.newReceiver.phone})`],
      toolAugmentedContext:
        `\n[KẾT QUẢ ĐỔI THÔNG TIN NGƯỜI NHẬN HÀNG (CHANGE CONSIGNEE) CHO VẬN ĐƠN ${code}]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Người nhận mới: ${res.newReceiver.name} (${res.newReceiver.phone})\n` +
        `- Địa chỉ giao hàng: ${res.deliveryAddress}\n` +
        `- Bưu tá phụ trách: ${res.courierName}\n` +
        `- Chi phí điều chỉnh: 0 VNĐ (Hoàn toàn miễn phí do giao cùng địa chỉ).\n`,
      citations: [],
      actionChips: [{ label: `Kiểm tra đơn ${code}`, query: `Kiểm tra đơn ${code}` }],
      sessionPatch: { selectedCode: code, pendingIntent: undefined, pendingData: undefined },
    };
  }

  private static readonly REDELIVERY_MAX_HOLD_DAYS = 5;
  private static readonly REDELIVERY_TIME_SLOTS = [
    'Sáng (08:30 - 11:30)',
    'Chiều (13:30 - 17:30)',
    'Tối (18:00 - 20:30)',
    'Trong giờ hành chính',
  ];

  private buildRedeliveryPolicyWindow(referenceNow = new Date()): {
    todayIso: string;
    tomorrowIso: string;
    minDate: string;
    maxDate: string;
    maxHoldDays: number;
    allowedDates: RedeliveryDateOptionDto[];
    holdPolicyText: string;
    formatViDate: (iso: string) => string;
  } {
    const vnMs = referenceNow.getTime() + 7 * 60 * 60 * 1000;
    const vnNow = new Date(vnMs);
    const vnHour = vnNow.getUTCHours();

    const toIso = (d: Date) => {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const formatViDate = (iso: string) => {
      const [y, m, d] = iso.split('-');
      return d && m && y ? `${d}/${m}/${y}` : iso;
    };

    const weekdayLabels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const weekdayFull = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

    const baseDay = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()));
    const todayIso = toIso(baseDay);
    const tomorrowDay = new Date(baseDay.getTime() + 86400000);
    const tomorrowIso = toIso(tomorrowDay);

    const startOffset = vnHour < 17 ? 0 : 1;
    const maxHoldDays = LogisticsOrchestratorService.REDELIVERY_MAX_HOLD_DAYS;
    const allowedDates: RedeliveryDateOptionDto[] = [];

    for (let offset = startOffset; offset <= maxHoldDays; offset++) {
      const d = new Date(baseDay.getTime() + offset * 86400000);
      const isoDate = toIso(d);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const wdIdx = d.getUTCDay();
      const shortLabel = `${dd}/${mm}`;
      const dayPrefix = offset === 0 ? 'Hôm nay' : offset === 1 ? 'Ngày mai' : weekdayFull[wdIdx];
      allowedDates.push({
        isoDate,
        label: `${dayPrefix} (${shortLabel})`,
        shortLabel,
        weekday: offset === 0 ? 'Hôm nay' : offset === 1 ? 'Ngày mai' : weekdayLabels[wdIdx],
      });
    }

    const minDate = allowedDates[0]?.isoDate || tomorrowIso;
    const maxDate = allowedDates[allowedDates.length - 1]?.isoDate || tomorrowIso;
    const holdPolicyText =
      `Bưu cục phát giữ đơn miễn phí tối đa 0${maxHoldDays} ngày (từ ${formatViDate(minDate)} đến ${formatViDate(maxDate)}), ` +
      `hỗ trợ tối đa 03 lần phát miễn phí (0 VNĐ). Quá 0${maxHoldDays} ngày đơn sẽ tự động chuyển hoàn về người gửi.`;

    return {
      todayIso,
      tomorrowIso,
      minDate,
      maxDate,
      maxHoldDays,
      allowedDates,
      holdPolicyText,
      formatViDate,
    };
  }

  private parseRequestedRedeliveryDate(
    text: string,
    explicitIsoDate: string | undefined,
    window: ReturnType<LogisticsOrchestratorService['buildRedeliveryPolicyWindow']>,
  ): { isoDate?: string; outOfRange?: boolean; rawLabel?: string } {
    const checkRange = (iso: string, rawLabel?: string) => ({
      isoDate: iso,
      outOfRange: iso < window.minDate || iso > window.maxDate,
      rawLabel,
    });

    if (explicitIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitIsoDate.trim())) {
      return checkRange(explicitIsoDate.trim(), window.formatViDate(explicitIsoDate.trim()));
    }

    const nq = normalizeVietnamese(text || '');
    const baseMs = new Date(`${window.todayIso}T00:00:00Z`).getTime();
    const isoFromOffset = (days: number) => {
      const d = new Date(baseMs + days * 86400000);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    };

    // Explicit YYYY-MM-DD
    const isoMatch = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (isoMatch) {
      const iso = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
      return checkRange(iso, window.formatViDate(iso));
    }

    // Explicit DD/MM(/YYYY) or DD-MM(-YYYY)
    const dmyMatch = text.match(/\b(?:ngay\s*)?(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](20\d{2}))?\b/i);
    if (dmyMatch) {
      const day = Number(dmyMatch[1]);
      const month = Number(dmyMatch[2]);
      const curYear = Number(window.todayIso.slice(0, 4));
      const year = dmyMatch[3] ? Number(dmyMatch[3]) : curYear;
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return checkRange(candidate, `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`);
      }
    }

    // Relative "N ngày nữa" / "sau N ngày"
    const relDays = nq.match(/\b(?:sau\s*(\d{1,2})\s*ngay|(\d{1,2})\s*ngay\s*nua)\b/);
    if (relDays) {
      const offset = Number(relDays[1] || relDays[2]);
      if (offset >= 0 && offset <= 60) {
        const iso = isoFromOffset(offset);
        return checkRange(iso, `sau ${offset} ngày (${window.formatViDate(iso)})`);
      }
    }

    if (/\b(?:hom nay|chieu nay|toi nay|sang nay)\b/.test(nq)) {
      return checkRange(window.todayIso, 'Hôm nay');
    }
    if (/\b(?:ngay mai|sang mai|chieu mai|toi mai)\b/.test(nq)) {
      return checkRange(window.tomorrowIso, 'Ngày mai');
    }
    if (/\b(?:ngay kia|ngay mot)\b/.test(nq)) {
      const iso = isoFromOffset(2);
      return checkRange(iso, `Ngày kia (${window.formatViDate(iso)})`);
    }

    return {};
  }

  private resolveTimeSlotFromText(text?: string): string {
    const nq = normalizeVietnamese(text || '');
    if (/\bsang\b|\b0?[89][:h]|\b10[:h]|\b11[:h]/.test(nq)) return 'Sáng (08:30 - 11:30)';
    if (/\bchieu\b|\b1[34567][:h]/.test(nq)) return 'Chiều (13:30 - 17:30)';
    if (/\btoi\b|\b1[89][:h]|\b20[:h]/.test(nq)) return 'Tối (18:00 - 20:30)';
    return 'Trong giờ hành chính';
  }

  private async handleScheduleRedelivery(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    isGuest = true,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const code = (
      dto.redeliveryData?.trackingCode ||
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    if (params.cancelled === true || dto.action === 'CANCEL_REDELIVERY') {
      return {
        toolsUsed: ['redeliveryConfirmation(CANCELLED_BY_CUSTOMER)'],
        toolAugmentedContext:
          `\n[HỦY YÊU CẦU HẸN GIAO LẠI]:\n` +
          (code ? `- Mã vận đơn: ${code}\n` : '') +
          `- Kết quả: Khách hàng đã hủy yêu cầu hẹn giao lại; hệ thống KHÔNG thay đổi lịch phát hiện tại của vận đơn.\n`,
        citations: [],
        redeliveryConfirmation: undefined,
        actionChips: code
          ? [{ label: `Kiểm tra đơn ${code}`, query: `Kiểm tra đơn ${code}` }]
          : [{ label: 'Tra cứu vận đơn', query: 'Tra cứu hành trình đơn hàng' }],
        sessionPatch: { selectedCode: code || session.selectedCode, pendingIntent: undefined, pendingData: undefined },
      };
    }

    const policyWindow = this.buildRedeliveryPolicyWindow();
    const explicitTime =
      (dto.redeliveryData?.preferredTime && String(dto.redeliveryData.preferredTime).trim()) ||
      (params.preferredTime && String(params.preferredTime).trim()) ||
      this.extractExplicitPreferredTime(dto.message || '');

    const requestedDateCheck = this.parseRequestedRedeliveryDate(
      dto.message || '',
      dto.redeliveryData?.selectedDate || params.selectedDate || session.pendingData?.selectedDate,
      policyWindow,
    );

    const selectedTimeSlot =
      dto.redeliveryData?.timeSlot ||
      params.timeSlot ||
      (explicitTime ? this.resolveTimeSlotFromText(explicitTime) : undefined) ||
      session.pendingData?.timeSlot ||
      'Sáng (08:30 - 11:30)';

    const validSelectedDate =
      requestedDateCheck.isoDate && !requestedDateCheck.outOfRange
        ? requestedDateCheck.isoDate
        : policyWindow.allowedDates.some((d) => d.isoDate === policyWindow.tomorrowIso)
        ? policyWindow.tomorrowIso
        : policyWindow.minDate;

    const preferredTime =
      dto.redeliveryData?.preferredTime?.trim() ||
      (dto.redeliveryData?.selectedDate && !requestedDateCheck.outOfRange
        ? `${selectedTimeSlot} - Ngày ${policyWindow.formatViDate(dto.redeliveryData.selectedDate)}`
        : explicitTime ||
          session.pendingData?.preferredTime ||
          `Ngày mai (${policyWindow.formatViDate(validSelectedDate)}) - ${selectedTimeSlot}`);

    if (!code) {
      let recentChips: ActionChipDto[] = [];
      if (!isGuest && (dto.userId || accountPhone) && typeof this.toolsService.getUserShipments === 'function') {
        try {
          const userShipments = await this.toolsService.getUserShipments(dto.userId || accountPhone, 3, accountPhone);
          recentChips = userShipments.items.slice(0, 3).map((s) => ({
            label: `Hẹn giao lại đơn ${s.code}`,
            query: `Hẹn giao lại đơn ${s.code}`,
          }));
        } catch {
          // ignore best-effort lookup
        }
      }
      return {
        toolsUsed: ['redeliveryFlow(NEED_TRACKING_CODE)'],
        toolAugmentedContext:
          `\n[YÊU CẦU CSKH HỎI LẠI THÔNG TIN HẸN GIAO LẠI HÀNG]:\n` +
          `- Chính sách giữ đơn: ${policyWindow.holdPolicyText}\n` +
          `- HƯỚNG DẪN AI: Thông báo rõ chính sách bưu cục giữ đơn miễn phí tối đa 0${policyWindow.maxHoldDays} ngày (đến ${policyWindow.formatViDate(policyWindow.maxDate)}, hỗ trợ tối đa 03 lần phát miễn phí 0 VNĐ) và mời anh/chị cung cấp Mã vận đơn${recentChips.length > 0 ? ' (hoặc bấm chọn đơn gần đây bên dưới)' : ''} cùng ngày muốn nhận hàng để em mở form chọn lịch và xác nhận nhé ạ.\n`,
        citations: [],
        actionChips: recentChips.length > 0 ? recentChips : undefined,
        sessionPatch: {
          pendingIntent: 'REDELIVERY',
          pendingData: { preferredTime, selectedDate: validSelectedDate, timeSlot: selectedTimeSlot },
        },
      };
    }

    const isConfirmed = dto.action === 'CONFIRM_REDELIVERY' || params.confirmed === true;

    // Server-side policy guard: never execute scheduleRedelivery API if chosen date exceeds maxHoldDays window
    if (isConfirmed && !requestedDateCheck.outOfRange) {
      const toolsUsed: string[] = [];
      if (this.guardrails && typeof this.guardrails.callValidationAgent === 'function') {
        const validation = await this.guardrails.callValidationAgent(
          dto.message || '',
          'SCHEDULE_REDELIVERY',
          code,
          session.history,
        );
        toolsUsed.push(`validationAgent(${validation.modelUsed}:${validation.isSafe ? 'APPROVED' : 'REJECTED'})`);
        if (!validation.isSafe) {
          return {
            toolsUsed,
            toolAugmentedContext: `\n[SAFETY GATEKEEPER TỪ CHỐI HẸN GIAO LẠI]: ${validation.reason}\n`,
            citations: [],
            redeliveryConfirmation: undefined,
            sessionPatch: { pendingIntent: undefined, pendingData: undefined },
          };
        }
      }

      const res = await this.toolsService.scheduleRedelivery({
        trackingNumber: code,
        preferredTime,
        scheduledDate: validSelectedDate,
        timeSlot: selectedTimeSlot,
        notes:
          dto.redeliveryData?.note ||
          `Khách đã chọn lịch và xác nhận hẹn giao lại trên form Chatbot: ${preferredTime}`,
      });
      toolsUsed.push(`scheduleRedelivery(${code}, ${preferredTime})`);

      return {
        toolsUsed,
        toolAugmentedContext:
          `\n[KẾT QUẢ GHI NHẬN LỊCH HẸN GIAO LẠI HÀNG CHO VẬN ĐƠN ${code}]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- Ngày & khung giờ hẹn giao lại: ${res.scheduledTime} (${policyWindow.formatViDate(validSelectedDate)})\n` +
          `- Đồng bộ Backend Delivery API: ${res.apiSynced ? 'Đã đồng bộ trực tiếp' : 'Đã ghi nhận điều phối trung tâm'}\n` +
          `- Chỉ dẫn Shipper SOP: ${res.carrierSop.shipperInstruction}\n` +
          `- Chỉ dẫn OPS: ${res.carrierSop.opsInstruction}\n` +
          `- Chính sách phí: ${res.carrierSop.feePolicy}\n`,
        citations: [],
        redeliveryConfirmation: undefined,
        actionChips: [
          { label: `Kiểm tra đơn ${code}`, query: `Kiểm tra đơn ${code}` },
          { label: 'Giữ hàng tại bưu cục', query: `Giữ đơn ${code} tại bưu cục để tôi tự đến lấy` },
        ],
        sessionPatch: { selectedCode: code, pendingIntent: undefined, pendingData: undefined },
      };
    }

    // Step 1 (Human-in-the-Loop Calendar Form): Show holding policy + interactive date/time picker BEFORE calling scheduleRedelivery API
    let trackRes: TrackingResult | undefined;
    if (typeof this.toolsService.trackShipment === 'function') {
      try {
        trackRes = await this.toolsService.trackShipment(
          code,
          isGuest,
          session.receiverPhone || dto.receiverPhone,
          accountPhone,
          dto.userId,
        );
      } catch {
        // best-effort preview lookup
      }
    }

    if (trackRes && !trackRes.found && trackRes.status === 'NOT_FOUND') {
      return {
        toolsUsed: [`trackShipment(${code})`],
        toolAugmentedContext:
          `\n[KHÔNG TÌM THẤY MÃ VẬN ĐƠN ${code} ĐỂ HẸN GIAO LẠI]: Hệ thống chưa tìm thấy vận đơn ${code}. Mời anh/chị kiểm tra lại mã vận đơn chính xác.\n`,
        citations: [],
        sessionPatch: {
          pendingIntent: 'REDELIVERY',
          pendingData: { preferredTime, selectedDate: validSelectedDate, timeSlot: selectedTimeSlot },
        },
      };
    }

    const nonReschedulableStatuses = ['DELIVERED', 'CANCELLED', 'RETURNED', 'RETURN_COMPLETED'];
    if (trackRes?.found && nonReschedulableStatuses.includes(trackRes.status)) {
      return {
        toolsUsed: [`trackShipment(${code})`],
        toolAugmentedContext:
          `\n[KHÔNG THỂ HẸN GIAO LẠI CHO VẬN ĐƠN ${code}]:\n` +
          `- Mã vận đơn: ${code}\n` +
          `- Trạng thái hiện tại: ${trackRes.statusText} (${trackRes.status})\n` +
          `- HƯỚNG DẪN AI: Thông báo nhẹ nhàng vận đơn đã ở trạng thái kết thúc (${trackRes.statusText}) nên không thể đặt lịch hẹn giao lại.\n`,
        citations: [],
        sessionPatch: { selectedCode: code, pendingIntent: undefined, pendingData: undefined },
      };
    }

    const verifiedInfo =
      trackRes?.found && trackRes.status !== 'REQUIRES_RECEIVER_PHONE' && trackRes.status !== 'PHONE_MISMATCH'
        ? trackRes
        : undefined;

    const redeliveryConfirmation: RedeliveryConfirmationDto = {
      trackingCode: code,
      preferredTime,
      selectedDate: validSelectedDate,
      selectedTimeSlot,
      minDate: policyWindow.minDate,
      maxDate: policyWindow.maxDate,
      maxHoldDays: policyWindow.maxHoldDays,
      allowedDates: policyWindow.allowedDates,
      timeSlots: LogisticsOrchestratorService.REDELIVERY_TIME_SLOTS,
      holdPolicyText: policyWindow.holdPolicyText,
      itemName: verifiedInfo?.itemName,
      receiverName: verifiedInfo?.receiverName,
      receiverPhone: verifiedInfo?.receiverPhone,
      receiverAddress: verifiedInfo?.receiverAddress,
      destinationHubName: verifiedInfo?.destinationHubName,
      currentStatusText: verifiedInfo?.statusText,
      feePolicy: 'Miễn phí (0 VNĐ)',
    };

    const outOfRangeNotice = requestedDateCheck.outOfRange
      ? `- CẢNH BÁO VƯỢT CHÍNH SÁCH LƯU KHO: Ngày khách yêu cầu (${requestedDateCheck.rawLabel || requestedDateCheck.isoDate}) vượt quá phạm vi giữ đơn cho phép (${policyWindow.formatViDate(policyWindow.minDate)} – ${policyWindow.formatViDate(policyWindow.maxDate)}). Tuyệt đối KHÔNG chấp nhận ngày này; hãy giải thích nhẹ nhàng quy định giữ đơn tối đa 0${policyWindow.maxHoldDays} ngày và mời khách chọn lại ngày hợp lệ trên form lịch bên dưới.\n`
      : '';

    return {
      toolsUsed: [
        requestedDateCheck.outOfRange
          ? `redeliveryPolicyGuard(OUT_OF_RANGE:${code})`
          : `previewRedeliveryCalendarForm(HITL:${code})`,
      ],
      toolAugmentedContext:
        `\n[MỞ FORM CHỌN LỊCH & XÁC NHẬN HẸN GIAO LẠI (HUMAN-IN-THE-LOOP)]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Chính sách giữ đơn & lưu kho: ${policyWindow.holdPolicyText}\n` +
        `- Phạm vi ngày cho phép chọn trên lịch: Từ ${policyWindow.formatViDate(policyWindow.minDate)} đến ${policyWindow.formatViDate(policyWindow.maxDate)} (tối đa 0${policyWindow.maxHoldDays} ngày miễn phí).\n` +
        `- Ngày đề xuất mặc định trên form: ${policyWindow.formatViDate(validSelectedDate)} | Khung giờ: ${selectedTimeSlot}\n` +
        outOfRangeNotice +
        (verifiedInfo?.itemName ? `- Hàng hóa: ${verifiedInfo.itemName}\n` : '') +
        (verifiedInfo?.receiverName ? `- Người nhận: ${verifiedInfo.receiverName}\n` : '') +
        (verifiedInfo?.receiverAddress ? `- Địa chỉ giao: ${verifiedInfo.receiverAddress}\n` : '') +
        (verifiedInfo?.statusText ? `- Trạng thái hiện tại: ${verifiedInfo.statusText}\n` : '') +
        `- Phí phát lại: Miễn phí (0 VNĐ, hỗ trợ tối đa 03 lần phát).\n` +
        `- Trạng thái thực thi: CHƯA gọi API hẹn giao lại — đang chờ khách chọn ngày/giờ trên form lịch và bấm nút xác nhận.\n` +
        `- HƯỚNG DẪN AI: Hỏi anh/chị muốn hẹn giao lại đơn ${code} vào ngày nào và khung giờ nào; nêu rõ chính sách bưu cục giữ đơn miễn phí tối đa 0${policyWindow.maxHoldDays} ngày (từ ${policyWindow.formatViDate(policyWindow.minDate)} đến ${policyWindow.formatViDate(policyWindow.maxDate)}, miễn phí 0 VNĐ, quá 0${policyWindow.maxHoldDays} ngày sẽ chuyển hoàn), và mời anh/chị chọn ngày trực tiếp trên form lịch bên dưới rồi bấm "Xác nhận hẹn giao lại" để hệ thống ghi nhận lên bưu tá và bưu cục phát. Tuyệt đối KHÔNG báo là đã lưu hay đã đồng bộ thành công ở bước này.\n`,
      citations: [],
      redeliveryConfirmation,
      actionChips: [
        { label: 'Xác nhận hẹn giao lại', query: `Xác nhận hẹn giao lại đơn ${code} vào ${preferredTime}` },
        { label: 'Hủy hẹn giao lại', query: `Hủy yêu cầu hẹn giao lại đơn ${code}` },
      ],
      sessionPatch: {
        selectedCode: code,
        pendingIntent: 'REDELIVERY',
        pendingData: {
          preferredTime,
          selectedDate: validSelectedDate,
          timeSlot: selectedTimeSlot,
        },
      },
    };
  }

  private async handleHoldAtHub(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const code = (
      params.trackingCode ||
      extractTrackingCode(dto.message || '') ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    )
      .toString()
      .trim()
      .toUpperCase();

    const pickupTime = (params.pickupTime && String(params.pickupTime).trim()) || 'Trong giờ mở cửa quầy giao dịch';

    if (!code) {
      return {
        toolsUsed: ['holdAtHubFlow(NEED_TRACKING_CODE)'],
        toolAugmentedContext:
          `\n[YÊU CẦU MÃ VẬN ĐƠN ĐỂ GIỮ HÀNG TẠI BƯU CỤC (PUDO)]: Mời anh/chị cung cấp Mã vận đơn và thời gian dự kiến ghé quầy để hệ thống ghi nhận giữ hàng miễn phí tại bưu cục (khi đến nhận chỉ cần đọc hoặc đưa xem mã vận đơn, không cần mã OTP).\n`,
        citations: [],
        sessionPatch: { pendingIntent: 'HOLD_AT_HUB', pendingData: { pickupTime } },
      };
    }

    const holdRes = await this.toolsService.holdAtHubForPickup({
      trackingNumber: code,
      pickupTime,
      notes: dto.message,
    });

    return {
      toolsUsed: [`holdAtHubForPickup(${code}, ${pickupTime})`],
      toolAugmentedContext:
        `\n[KẾT QUẢ ĐĂNG KÝ NHẬN HÀNG TẠI BƯU CỤC (HOLD AT HUB / PUDO) CHO VẬN ĐƠN ${code}]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Thủ tục nhận tại quầy: Khách đến chỉ cần đưa xem hoặc đọc mã vận đơn ${code} cho nhân viên bưu cục (KHÔNG cần mã OTP hay mã PIN).\n` +
        `- Bưu cục lưu giữ: ${holdRes.destinationHub.name}\n` +
        `- Địa chỉ bưu cục: ${holdRes.destinationHub.address}\n` +
        `- Giờ mở cửa quầy giao dịch: ${holdRes.destinationHub.openingHours}\n` +
        `- Thời gian khách hẹn đến lấy: ${holdRes.pickupTime}\n` +
        `- Thời hạn lưu kho miễn phí: ${holdRes.freeHoldDays} ngày (0 VNĐ)\n` +
        `- HƯỚNG DẪN AI: Thông báo đã ghi nhận giữ đơn ${code} tại bưu cục, nêu rõ địa chỉ, giờ mở cửa, thời hạn giữ miễn phí ${holdRes.freeHoldDays} ngày và hướng dẫn khách khi đến quầy chỉ cần đưa xem hoặc đọc mã vận đơn ${code} là nhận được hàng (tuyệt đối KHÔNG tự bịa hay yêu cầu mã OTP/PIN).\n`,
      citations: [],
      actionChips: [{ label: `Kiểm tra đơn ${code}`, query: `Kiểm tra đơn ${code}` }],
      sessionPatch: { selectedCode: code, pendingIntent: undefined, pendingData: undefined },
    };
  }

  private async handleAuditDeliveryAttempt(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const code = (params.trackingCode || extractTrackingCode(dto.message || '') || session.selectedCode || '').toUpperCase();

    if (params.isPolicyQuestion || !code) {
      return {
        toolsUsed: ['antiGhostDeliveryPolicy(SOP_CHECK)'],
        toolAugmentedContext:
          `\n[QUY CHUẨN CARRIER SOP: KIỂM SOÁT CUỘC GỌI & CHỐNG BẮN TRẠNG THÁI MA]:\n` +
          `- Tầng 1 (Call Attempt Audit): Bưu tá bắt buộc thực hiện tối thiểu 02 cuộc gọi tới người nhận (không giới hạn thời gian giãn cách giữa các cuộc gọi để giữ năng suất).\n` +
          `- Tầng 2 (GPS Geofencing): Tọa độ GPS khi báo giao thất bại phải nằm trong bán kính <= 200m so với địa chỉ nhận hàng.\n` +
          `- CSKH chủ động: Khi có cuộc gọi nhỡ hợp lệ, AI Chatbot chủ động mời khách hẹn giờ gọi lại / giao lại hoàn toàn miễn phí.\n`,
        citations: [],
        sessionPatch: {},
      };
    }

    const auditRes = await this.toolsService.auditDeliveryAttempt({ trackingNumber: code });
    return {
      toolsUsed: [`auditDeliveryAttempt(${code})`],
      toolAugmentedContext:
        `\n[KẾT QUẢ KIỂM TOÁN CUỘC GỌI VẬN ĐƠN & ĐỊNH VỊ GPS CHO VẬN ĐƠN ${code}]:\n` +
        `- Mã vận đơn: ${code}\n` +
        `- Bưu tá phụ trách: ${auditRes.courierName} (${auditRes.courierPhone})\n` +
        `- Số cuộc gọi đã thực hiện: ${auditRes.callCount}/${auditRes.minCallCountRequired} cuộc gọi\n` +
        `- Khoảng cách GPS thực tế: ${auditRes.courierDistanceMeters}m / Bán kính cho phép <= ${auditRes.maxDistanceAllowedMeters}m\n` +
        `- Kết luận kiểm toán: ${auditRes.message}\n`,
      citations: [],
      actionChips: [{ label: 'Hẹn giờ bưu tá gọi lại giao', query: `Hẹn bưu tá giao lại đơn ${code} vào ngày mai` }],
      sessionPatch: { selectedCode: code },
    };
  }

  private async handleTrackClaim(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const claimCode = (params.claimCode || extractClaimCode(dto.message || '') || '').toUpperCase();
    const explicitTrackingCode = (
      dto.claimData?.shipmentCode ||
      extractTrackingCode(dto.message || '') ||
      params.trackingCode ||
      ''
    ).toUpperCase();
    const trackingCode = (
      explicitTrackingCode ||
      session.selectedCode ||
      dto.selectedShipmentCode ||
      ''
    ).toUpperCase();
    const uiAction = dto.action || params.action;
    const accountPhone =
      dto.userPhone ||
      (dto.userId && /^(?:\+?84|0)\d{8,11}$/.test(dto.userId.trim()) ? dto.userId.trim() : undefined);
    const receiverPhone = dto.receiverPhone || session.receiverPhone;

    // 1. SUBMIT CLAIM TICKET FROM FORM
    if (uiAction === 'SUBMIT_CLAIM_TICKET' && (dto.claimData || params.claimData)) {
      const claimPayload = dto.claimData || params.claimData;
      const targetCode = (claimPayload.shipmentCode || trackingCode || session.selectedCode || '').toUpperCase();
      if (!targetCode) {
        return {
          toolsUsed: [],
          citations: [],
          toolAugmentedContext: 'Chưa có mã vận đơn để lập phiếu. Hãy hỏi khách mã vận đơn cần khiếu nại; chưa tạo hay chuyển phiếu tới OPS.',
          claimFormRequested: true,
          claimFormData: {
            trackingCode: '',
            category: claimPayload.category || 'DAMAGE_COMPLAINT',
            customerName: claimPayload.customerName || dto.userName || '',
            customerPhone: claimPayload.customerPhone || accountPhone || '',
            defaultDescription: claimPayload.description || '',
          },
          sessionPatch: { pendingIntent: 'CLAIM' },
        };
      }
      const shipment = await this.toolsService.trackShipment(targetCode, !dto.userId && !accountPhone, receiverPhone, accountPhone, dto.userId);

      const createdTicket = await this.toolsService.createClaimTicket({
        shipmentCode: targetCode,
        customerUserId: dto.userId,
        customerName: claimPayload.customerName || dto.userName || shipment?.receiverName || '',
        customerPhone: claimPayload.customerPhone || accountPhone || shipment?.receiverPhone || '',
        category: claimPayload.category || 'DAMAGE_COMPLAINT',
        priority: claimPayload.priority || 'P1_CRITICAL',
        title: claimPayload.title || `Khiếu nại sự cố bưu kiện ${targetCode}`,
        description: claimPayload.description,
        images: claimPayload.images || [],
      });

      if (!createdTicket.success) {
        return {
          toolsUsed: ['createClaimTicket(FAILED)'], citations: [],
          toolAugmentedContext: createdTicket.message + ' Chưa chuyển phiếu tới OPS; không thông báo thành công hay tự sinh mã phiếu.',
          sessionPatch: { selectedCode: targetCode, pendingIntent: 'CLAIM' },
        };
      }

      return {
        toolsUsed: [`createClaimTicket(POST /cskh/tickets -> Postgres: ${createdTicket.ticketCode})`],
        toolAugmentedContext:
          `\n[TIẾP NHẬN THÀNH CÔNG PHIẾU KHIẾU NẠI & CHUYỂN TUYẾN ĐÚNG BƯU CỤC PHỤ TRÁCH]:\n` +
          `- Mã phiếu khiếu nại: ${createdTicket.ticketCode}\n` +
          `- Mã vận đơn liên kết: ${createdTicket.shipmentCode}\n` +
          `- Đơn vị tiếp nhận & chịu trách nhiệm trực tiếp: ${createdTicket.assignedHubName} (${createdTicket.assignedHubCode})\n` +
          (createdTicket.routingReason ? `- Lý do định tuyến nghiệp vụ: ${createdTicket.routingReason}\n` : '') +
          `- Mức độ ưu tiên: P1 - Khẩn cấp (SLA xử lý < ${createdTicket.slaLimitHours} giờ)\n` +
          `- Trạng thái hiện tại: Mới tiếp nhận (NEW) - Đang chờ chuyên viên CSKH ${createdTicket.assignedHubName} kiểm tra xử lý.\n` +
          `- Hướng dẫn khách hàng: Toàn bộ thông tin mô tả và hình ảnh bằng chứng đã được chuyển trực tiếp vào màn hình Giám sát CSKH của ${createdTicket.assignedHubName}. Khách hàng có thể theo dõi tiến độ giải quyết tại mục "Khiếu nại của tôi" trong khung chat này.\n`,
        citations: [],
        actionChips: [
          { label: 'Khiếu nại của tôi', query: 'Kiểm tra phiếu khiếu nại của tôi' },
          { label: 'Tra cứu vận đơn', query: `Kiểm tra đơn hàng ${createdTicket.shipmentCode}` },
        ],
        sessionPatch: { selectedCode: createdTicket.shipmentCode, pendingIntent: undefined },
      };
    }

    // 2. OPEN CLAIM FORM
    if (uiAction === 'OPEN_CLAIM_FORM') {
      const code = trackingCode || session.selectedCode || '';
      if (!code) {
        let recentChips: ActionChipDto[] = [];
        if ((dto.userId || accountPhone) && dto.senderRole !== 'GUEST' && typeof this.toolsService.getUserShipments === 'function') {
          try {
            const userShipments = await this.toolsService.getUserShipments(dto.userId || accountPhone, 3, accountPhone);
            recentChips = userShipments.items.slice(0, 3).map((s) => ({
              label: `Khiếu nại đơn ${s.code}`,
              query: `Mở form khiếu nại đơn ${s.code}`,
            }));
          } catch {
            // best-effort
          }
        }
        return {
          toolsUsed: [],
          toolAugmentedContext:
            `\n[MỞ BIỂU MẪU KHIẾU NẠI BƯU CỤC]: Chưa có mã vận đơn sẵn trong phiên, nên em đã mở sẵn biểu mẫu khiếu nại ngay bên dưới để anh/chị nhập mã vận đơn${recentChips.length > 0 ? ' (hoặc chọn nhanh đơn gần đây)' : ''}, mô tả sự cố và gửi trực tiếp tới OPS. Chưa tạo hay chuyển phiếu tới OPS cho đến khi anh/chị bấm gửi.\n`,
          citations: [],
          claimFormRequested: true,
          claimFormData: {
            trackingCode: '',
            category: 'DAMAGE_COMPLAINT',
            customerName: dto.userName || '',
            customerPhone: accountPhone || '',
            defaultDescription: '',
          },
          actionChips: [
            ...recentChips,
            { label: 'Khiếu nại của tôi', query: 'Kiểm tra phiếu khiếu nại của tôi' },
          ],
          sessionPatch: { pendingIntent: 'CLAIM' },
        };
      }

      const shipment = await this.toolsService.trackShipment(code, !dto.userId && !accountPhone, receiverPhone, accountPhone, dto.userId);
      const routing =
        typeof this.toolsService.previewClaimRouting === 'function'
          ? await this.toolsService.previewClaimRouting(code, 'DAMAGE_COMPLAINT', shipment)
          : resolveCskhRoutingFromTracking(shipment, 'DAMAGE_COMPLAINT');

      return {
        toolsUsed: [],
        toolAugmentedContext:
          `\n[MỞ BIỂU MẪU KHIẾU NẠI BƯU CỤC]: Mời anh/chị điền thông tin và tải ảnh bằng chứng vào biểu mẫu bên dưới. Phiếu sẽ được chuyển thẳng đến ${routing.assignedHubName} (${routing.assignedHubCode}). ${routing.routingReason}\n`,
        citations: [],
        claimFormRequested: true,
        claimFormData: {
          trackingCode: code,
          category: 'DAMAGE_COMPLAINT',
          customerName: dto.userName || shipment?.receiverName || '',
          customerPhone: accountPhone || shipment?.receiverPhone || '',
          assignedHubCode: routing.assignedHubCode,
          assignedHubName: routing.assignedHubName,
          routingReason: routing.routingReason,
          custodyStage: routing.custodyStage,
          defaultDescription: '',
        },
        actionChips: [
          { label: 'Khiếu nại của tôi', query: 'Kiểm tra phiếu khiếu nại của tôi' },
        ],
        sessionPatch: { selectedCode: code, pendingIntent: 'CLAIM' },
      };
    }

    // 3. QUERY USER'S TICKETS
    const isQueryTickets =
      params.isQueryUserTickets ||
      (!/\b(?:tao|lap|mo|gui)\b/i.test(normalizeVietnamese(dto.message || '')) &&
        /\b(?:kiem tra phieu|danh sach phieu|cac phieu|phieu khieu nai|khieu nai cua toi|trang thai khieu nai)\b/i.test(normalizeVietnamese(dto.message || '')));

    if (isQueryTickets) {
      const lookupPhone = dto.userPhone || (dto.userId && /^\d{9,11}$/.test(dto.userId) ? dto.userId : undefined);
      if (!lookupPhone && !dto.userId) {
        return {
          toolsUsed: [],
          toolAugmentedContext:
            '\n[YÊU CẦU ĐĂNG NHẬP ĐỂ XEM PHIẾU KHIẾU NẠI]: Khách hàng chưa đăng nhập tài khoản số điện thoại. Chỉ hướng dẫn khách đăng nhập bằng số điện thoại tại mục "Khiếu nại" hoặc góc trên trang để hệ thống hiển thị chính xác danh sách phiếu khiếu nại; tuyệt đối không tự suy đoán hay mở phiếu mới.\n',
          citations: [],
          actionChips: [
            { label: 'Tạo phiếu khiếu nại mới', query: 'Mở form khiếu nại' },
          ],
          sessionPatch: {},
        };
      }

      const userTickets = await this.toolsService.listUserTickets(
        lookupPhone,
        explicitTrackingCode || undefined,
        dto.userId,
      );

      if (userTickets && userTickets.length > 0) {
        let ticketSummary = `\n[DANH SÁCH PHIẾU KHIẾU NẠI ĐANG XỬ LÝ (${userTickets.length} phiếu)]:\n`;
        for (const t of userTickets) {
          ticketSummary += `- Phiếu [${t.ticketCode}] - Đơn: ${t.shipmentCode} (${t.title || 'Khiếu nại'})\n`;
          ticketSummary += `  + Trạng thái: ${t.status} | Đơn vị phụ trách: ${t.assignedHubName || 'Bưu cục phát'}\n`;
          if (t.routingReason) {
            ticketSummary += `  + Lý do định tuyến: ${t.routingReason}\n`;
          }
          if (t.resolutionSummary) {
            ticketSummary += `  + PHẢN HỒI TỪ BƯU CỤC: "${t.resolutionSummary}"\n`;
          }
          if (t.notes && Array.isArray(t.notes) && t.notes.length > 0) {
            const lastNote = t.notes[t.notes.length - 1];
            ticketSummary += `  + Cập nhật mới nhất (${lastNote.author}): "${lastNote.content}"\n`;
          }
        }
        return {
          toolsUsed: [`listUserTickets(${userTickets.length} tickets found)`],
          toolAugmentedContext: ticketSummary,
          citations: [],
          actionChips: [
            { label: 'Tạo phiếu khiếu nại mới', query: 'Mở form khiếu nại' },
            {
              label: 'Tra cứu vận đơn',
              query: explicitTrackingCode ? `Kiểm tra đơn hàng ${explicitTrackingCode}` : 'Tra cứu hành trình đơn hàng',
            },
          ],
          sessionPatch: {},
        };
      }

      return {
        toolsUsed: ['listUserTickets(0 tickets found)'],
        toolAugmentedContext:
          `\n[KHÔNG TÌM THẤY PHIẾU KHIẾU NẠI]: Tài khoản (${lookupPhone || dto.userId}) hiện chưa có phiếu khiếu nại nào${explicitTrackingCode ? ` cho vận đơn ${explicitTrackingCode}` : ''} được lưu trên hệ thống.\n`,
        citations: [],
        actionChips: [
          { label: 'Tạo phiếu khiếu nại mới', query: 'Mở form khiếu nại' },
          { label: 'Tra cứu vận đơn', query: 'Tra cứu hành trình đơn hàng' },
        ],
        sessionPatch: {},
      };
    }

    // 4. SPECIFIC CLAIM CODE (CLM-...)
    if (claimCode) {
      const claimRes = await this.toolsService.trackClaimStatus(claimCode);
      return {
        toolsUsed: [`trackClaimStatus(${claimCode})`],
        toolAugmentedContext:
          `\n[TIẾN ĐỘ XỬ LÝ HỒ SƠ BỒI THƯỜNG MÃ ${claimCode}]:\n` +
          `- Vận đơn liên kết: ${claimRes.shipmentCode}\n` +
          `- Trạng thái: ${claimRes.statusText} (${claimRes.status})\n` +
          `- Mức bồi thường phê duyệt: ${(claimRes.approvedAmount ?? 0).toLocaleString('vi-VN')} VNĐ\n` +
          `- Đơn vị chịu trách nhiệm: ${claimRes.responsibleParty}\n` +
          `- Phương thức chi trả: ${claimRes.settlementMethod}\n` +
          `- Thời điểm thẩm định: ${claimRes.adjudicatedAt}\n` +
          (claimRes.notes ? `- Ghi chú giám định QA: ${claimRes.notes}\n` : ''),
        citations: [],
        sessionPatch: {},
      };
    }

    // 5. UNRESOLVABLE INCIDENT / DAMAGE REPORT
    const code = trackingCode || session.selectedCode || '';
    const shipment = code
      ? await this.toolsService.trackShipment(code, !dto.userId && !accountPhone, receiverPhone, accountPhone, dto.userId)
      : undefined;
    const routing = code
      ? typeof this.toolsService.previewClaimRouting === 'function'
        ? await this.toolsService.previewClaimRouting(code, 'DAMAGE_COMPLAINT', shipment)
        : resolveCskhRoutingFromTracking(shipment, 'DAMAGE_COMPLAINT')
      : {
          assignedHubCode: '',
          assignedHubName: 'Bưu cục phụ trách của vận đơn',
          custodyStage: 'UNKNOWN_SHIPMENT' as const,
          routingBasis: 'HQ_CSKH_TRIAGE' as const,
          routingReason: 'Hệ thống sẽ tự động định tuyến đến đúng bưu cục phụ trách sau khi anh/chị nhập mã vận đơn.',
        };
    const hubCode = routing.assignedHubCode;
    const hubName = routing.assignedHubName;

    const userMsgNorm = normalizeVietnamese(dto.message || '');
    const isTimelineQuestion = /\b(?:bao gio|bao lau|khi nao|mat bao lau|quy trinh|thu tuc|thoi gian|nhu the nao|bao nhieu ngay|bao lau xong|sau khi|thi sao)\b/i.test(userMsgNorm);
    const isExplicitOpenClaim =
      uiAction === 'OPEN_CLAIM_FORM' ||
      (!isTimelineQuestion &&
        (/\b(?:mo form|mo bieu mau|lap phieu|tao phieu|tao khieu nai|lap khieu nai|khieu nai ngay|gui khieu nai|muon khieu nai|can khieu nai|yeu cau khieu nai|yeu cau den bu|khieu nai don|khieu nai van don|khieu nai hang|khieu nai buu kien|khieu nai shipper|khieu nai cod|bao su co)\b/i.test(
          userMsgNorm,
        ) ||
          /^khieu nai$/i.test(userMsgNorm.trim()))) ||
      (Boolean(params.isDamageReport) &&
        /\b(?:vo|be|hong|mop|mat hang|thieu hang|khieu nai)\b/i.test(userMsgNorm) &&
        !isTimelineQuestion);

    const claimFormRequested = isExplicitOpenClaim;
    const claimFormData = claimFormRequested
      ? {
          trackingCode: code,
          category: 'DAMAGE_COMPLAINT',
          customerName: dto.userName || shipment?.receiverName || '',
          customerPhone: accountPhone || shipment?.receiverPhone || '',
          assignedHubCode: hubCode,
          assignedHubName: hubName,
          routingReason: routing.routingReason,
          custodyStage: routing.custodyStage,
          defaultDescription: code
            ? `Kiện hàng ${code} gặp sự cố khi giao nhận, yêu cầu kiểm tra và hỗ trợ giải quyết.`
            : '',
        }
      : undefined;

    return {
      toolsUsed: [`claimIntakeRouter(${routing.routingBasis}: ${hubName})`],
      toolAugmentedContext:
        `\n[THẤU CẢM TIẾP NHẬN SỰ CỐ BỂ VỠ / HƯ HỎNG & CHÍNH SÁCH BỒI THƯỜNG]:\n` +
        `- Vận đơn: ${code} (${shipment?.itemName || 'Kiện hàng bưu gửi'})\n` +
        `- Đơn vị tiếp nhận và xử lý khiếu nại: ${hubName} (${hubCode})\n` +
        (routing.routingReason ? `- Lý do định tuyến nghiệp vụ: ${routing.routingReason}\n` : '') +
        `- CHÍNH SÁCH BỒI THƯỜNG QUY CHUẨN NEXUS LOGISTICS (Giải thích thân thiện, không spam Điều 25 NĐ 47 nếu khách không hỏi luật):\n` +
        `  1. Hàng có khai giá / Bảo hiểm toàn diện: Bồi thường 100% giá trị thiệt hại thực tế theo hóa đơn mua hàng hợp lệ hoặc giá trị đã khai báo (tối đa 30.000.000 VNĐ).\n` +
        `  2. Bưu gửi tiêu chuẩn không mua bảo hiểm: Bồi thường 04 lần cước dịch vụ chuyển phát đã sử dụng (trần tối đa 1.000.000 VNĐ / đơn hàng).\n` +
        `  3. Hồ sơ cần cung cấp: Biên bản đồng kiểm khi nhận hàng (hoặc video unboxing khui hộp), ảnh chụp ngoại quan bao bì 6 mặt và chi tiết điểm bể vỡ của sản phẩm.\n` +
        (claimFormRequested
          ? `- HƯỚNG DẪN AI: Trả lời với giọng điệu đồng cảm, giải thích chính sách bồi thường rõ ràng bằng ngôn từ CSKH thân thiện (tuyệt đối không spam trích dẫn Điều 25 Nghị định 47 hay luật khô khan), và thông báo hệ thống đã mở sẵn biểu mẫu khiếu nại trực tiếp đến ${hubName} ngay bên dưới để anh/chị tải ảnh bằng chứng và gửi yêu cầu đền bù. Tuyệt đối KHÔNG tự bịa đường dẫn website hay link URL bên ngoài (như nexuslogistics.vn).\n`
          : `- HƯỚNG DẪN AI: Trả lời với giọng điệu đồng cảm, giải thích chính sách bồi thường và thời hạn xử lý thẩm định hồ sơ (24h - 48h làm việc). Nếu anh/chị muốn mở phiếu khiếu nại đền bù ngay, mời bấm nút "Mở form khiếu nại" bên dưới. Tuyệt đối KHÔNG tự bịa link URL website bên ngoài.\n`),
      citations: [],
      claimFormRequested,
      claimFormData,
      actionChips: [
        {
          label: 'Tạo phiếu khiếu nại',
          query: code ? `Mở form khiếu nại đơn ${code}` : 'Mở form khiếu nại',
        },
        { label: 'Khiếu nại của tôi', query: 'Kiểm tra phiếu khiếu nại của tôi' },
        { label: 'Chính sách bồi thường', query: 'Quy chuẩn bồi thường hàng dễ vỡ' },
      ],
      sessionPatch: {
        pendingIntent: claimFormRequested || code ? 'CLAIM' : undefined,
        selectedCode: code || session.selectedCode,
      },
    };
  }

  private async handleCreateOrder(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
    userDisplayName: string,
    accountPhone?: string,
  ): Promise<OrchestrationResult> {
    const uiAction = dto.action;
    const stepAction = params.stepAction;

    if (uiAction === 'CANCEL_ORDER' || stepAction === 'CANCEL_FORM') {
      return {
        toolsUsed: [],
        toolAugmentedContext: `\n[HỦY YÊU CẦU TẠO ĐƠN HÀNG]: Đã hủy biểu mẫu tạo đơn và phiên thanh toán (nếu có) theo yêu cầu của anh/chị. Không có đơn hàng nào được tạo trên hệ thống.\n`,
        citations: [],
        orderFormRequested: false,
        orderFormData: undefined,
        orderConfirmation: undefined,
        orderPaymentQr: undefined,
        actionChips: [
          { label: 'Tạo đơn ngay', query: 'Tạo đơn ngay' },
          { label: 'Tra cứu vận đơn', query: 'Tra cứu hành trình đơn hàng' },
        ],
        sessionPatch: {
          pendingOrderData: undefined,
          pendingOrderPayment: undefined,
          pendingIntent: undefined,
        },
      };
    }

    const buildPendingPaymentResult = async (
      pending: OrderDataDto,
      opts?: { reuseExisting?: boolean; notice?: string },
    ): Promise<OrchestrationResult> => {
      const shippingFee = pending.shippingFee || 32000;
      const existing = session.pendingOrderPayment;
      const isExistingValid =
        Boolean(opts?.reuseExisting) &&
        Boolean(existing) &&
        existing!.amount === Math.round(shippingFee) &&
        Date.now() < new Date(existing!.expiresAt).getTime();

      const paymentQr = isExistingValid
        ? existing!
        : await this.toolsService.buildOrderPaymentQr(pending, shippingFee);

      return {
        toolsUsed: ['generateShippingPaymentQr(VIETQR)'],
        toolAugmentedContext:
          `\n[YÊU CẦU THANH TOÁN CƯỚC VIETQR TRƯỚC KHI TẠO ĐƠN (NGƯỜI GỬI TRẢ CƯỚC)]:\n` +
          (opts?.notice ? `- Lưu ý: ${opts.notice}\n` : '') +
          `- Trạng thái đơn hàng: CHƯA TẠO ĐƠN (bắt buộc thanh toán trước khi hệ thống cấp mã vận đơn)\n` +
          `- Số tiền cước cần thanh toán: ${paymentQr.amount.toLocaleString('vi-VN')} VNĐ\n` +
          `- Tiền thu hộ COD (người nhận trả khi giao): ${paymentQr.codAmount.toLocaleString('vi-VN')} VNĐ\n` +
          `- Ngân hàng thụ hưởng: ${paymentQr.bankName}\n` +
          `- Số tài khoản: ${paymentQr.accountNumber}\n` +
          `- Chủ tài khoản: ${paymentQr.accountName}\n` +
          `- Nội dung chuyển khoản: ${paymentQr.transferMemo}\n` +
          `- Mã tham chiếu thanh toán: ${paymentQr.paymentRef}\n` +
          `- HƯỚNG DẪN AI: Thông báo rõ đơn hàng CHƯA được tạo; vì anh/chị chọn Người gửi trả cước nên vui lòng quét mã VietQR ngay bên dưới để thanh toán đúng số tiền và nội dung chuyển khoản. Sau khi chuyển khoản thành công, hệ thống sẽ TỰ ĐỘNG nhận xác nhận từ ngân hàng trong vài giây, lập tức tạo đơn và trả mã vận đơn ngay tại khung chat (anh/chị không cần bấm xác nhận thủ công).\n`,
        citations: [],
        orderFormRequested: false,
        orderFormData: undefined,
        orderConfirmation: undefined,
        orderPaymentQr: paymentQr,
        actionChips: [
          { label: 'Tôi đã thanh toán — Tạo đơn', query: 'Tôi đã thanh toán cước, xác nhận tạo đơn' },
          { label: 'Hủy thanh toán', query: 'Hủy tạo đơn' },
        ],
        sessionPatch: {
          pendingOrderData: pending,
          pendingOrderPayment: paymentQr,
          pendingIntent: 'CREATE_ORDER',
        },
      };
    };

    const finalizeAndCreateOrder = async (
      pending: OrderDataDto,
      paidPaymentRef?: string,
    ): Promise<OrchestrationResult> => {
      const payer = pending.payer === 'SENDER' ? 'SENDER' : 'RECEIVER';
      const shippingFee = pending.shippingFee || 32000;
      const creatorUserId = dto.userId || pending.senderPhone || dto.userPhone || 'retail_customer';
      const effectiveSenderPhone =
        pending.senderPhone ||
        dto.userPhone ||
        (dto.userId && /\d{9,11}/.test(dto.userId) ? dto.userId : undefined);
      const isSenderPaid = payer === 'SENDER';
      const shippingPaidAt = isSenderPaid ? new Date().toISOString() : undefined;

      const created = await this.toolsService.createRetailOrder({
        userId: creatorUserId,
        senderName: pending.senderName,
        senderPhone: effectiveSenderPhone,
        senderAddress: pending.senderAddress,
        senderCity: pending.senderCity,
        senderWard: pending.senderWard,
        senderDistrict: pending.senderDistrict,
        senderHubCode: pending.senderHubCode,
        senderHubName: pending.senderHubName,
        receiverName: pending.receiverName,
        receiverPhone: pending.receiverPhone,
        receiverAddress: pending.receiverAddress,
        receiverCity: pending.receiverCity,
        receiverWard: pending.receiverWard,
        receiverDistrict: pending.receiverDistrict,
        receiverHubCode: pending.receiverHubCode,
        receiverHubName: pending.receiverHubName,
        itemName: pending.itemName,
        weightKg: pending.weightKg,
        lengthCm: pending.lengthCm,
        widthCm: pending.widthCm,
        heightCm: pending.heightCm,
        codAmount: pending.codAmount,
        payer,
        shippingFee,
        shippingPaymentMethod: isSenderPaid ? 'VIETQR' : 'RECEIVER_COD',
        shippingPaymentStatus: isSenderPaid ? 'PAID' : 'PAY_AT_DELIVERY',
        shippingPaidAt,
        shippingPaymentRef: isSenderPaid ? paidPaymentRef : undefined,
        notes: pending.notes,
      });

      const newCard: ShipmentCardDto = {
        code: created.trackingNumber,
        itemName: pending.itemName || 'Bưu phẩm tiêu chuẩn',
        status: 'TASK_ASSIGNED',
        statusText: 'Đã phân công bưu tá lấy hàng',
        receiverCity: pending.receiverCity || pending.receiverAddress || 'Hà Nội',
        receiverName: pending.receiverName || 'Người nhận',
        codAmount: pending.codAmount || 0,
        createdAt: 'Hôm nay',
      };

      return {
        toolsUsed: isSenderPaid
          ? ['verifyShippingPayment(VIETQR)', 'createRetailOrder(Auto-dispatch Courier)']
          : ['createRetailOrder(Auto-dispatch Courier)'],
        toolAugmentedContext:
          `\n[KẾT QUẢ TẠO ĐƠN HÀNG THÀNH CÔNG VỚI VAI TRÒ GIAO DỊCH VIÊN OPS BƯU CỤC]:\n` +
          `- Mã vận đơn chính thức (Dải Retail 333): ${created.trackingNumber}\n` +
          `- Bưu tá phụ trách lấy hàng: ${created.courierName} (Hotline: ${created.courierPhone} - Tuyến: ${created.courierRoute})\n` +
          `- Khung giờ bưu tá qua lấy: ${created.pickupWindow}\n` +
          `- Bưu cục gửi: ${pending.senderHubName || created.trackingResult.originHubName || pending.senderHubCode} (${pending.senderHubCode})\n` +
          `- Bưu cục phát: ${pending.receiverHubName || created.trackingResult.destinationHubName || pending.receiverHubCode} (${pending.receiverHubCode})\n` +
          `- Điểm lấy hàng: ${pending.senderAddress}\n` +
          `- Điểm giao hàng: ${pending.receiverAddress}\n` +
          `- Hàng hóa: ${pending.itemName || 'Bưu phẩm tiêu chuẩn'}\n` +
          `- Cước vận chuyển: ${shippingFee.toLocaleString('vi-VN')} VNĐ (${payer === 'SENDER' ? 'Người gửi thanh toán' : 'Người nhận thanh toán'})\n` +
          (isSenderPaid
            ? `- Thanh toán cước: Đã thanh toán qua VietQR (Mã GD: ${paidPaymentRef || 'VIETQR'})\n`
            : ''),
        citations: [],
        orderFormRequested: false,
        orderConfirmation: undefined,
        orderPaymentQr: undefined,
        shipmentCards: [newCard],
        actionChips: [
          { label: `Tra cứu đơn ${created.trackingNumber}`, query: `Tra cứu hành trình đơn ${created.trackingNumber}` },
          { label: 'Tạo đơn khác', query: 'Tạo đơn ngay' },
        ],
        sessionPatch: {
          selectedCode: created.trackingNumber,
          lastShipments: [newCard, ...(session.lastShipments || [])],
          pendingOrderData: undefined,
          pendingOrderPayment: undefined,
          pendingIntent: undefined,
        },
      };
    };

    if (uiAction === 'CONFIRM_ORDER_PAYMENT' || stepAction === 'CONFIRM_PAYMENT') {
      if (!session.pendingOrderData) {
        return {
          toolsUsed: ['verifyShippingPayment(NO_PENDING_ORDER)'],
          toolAugmentedContext:
            `\n[KHÔNG CÓ ĐƠN HÀNG CHỜ THANH TOÁN]: Hiện phiên hội thoại không có đơn hàng nào đang chờ thanh toán. Mời anh/chị bấm "Tạo đơn ngay" để khởi tạo đơn mới ạ.\n`,
          citations: [],
          actionChips: [{ label: 'Tạo đơn ngay', query: 'Tạo đơn ngay' }],
          sessionPatch: { pendingOrderPayment: undefined, pendingIntent: undefined },
        };
      }

      const pending = await this.toolsService.resolveOrderHubs(session.pendingOrderData);
      const payer = pending.payer === 'SENDER' ? 'SENDER' : 'RECEIVER';
      if (payer === 'RECEIVER') {
        return finalizeAndCreateOrder(pending);
      }

      const pendingPayment = session.pendingOrderPayment;
      if (!pendingPayment) {
        return buildPendingPaymentResult(pending, {
          notice: 'Chưa có mã QR thanh toán cho đơn này. Em vừa tạo mã VietQR mới, anh/chị vui lòng thanh toán trước khi tạo đơn ạ.',
        });
      }

      const requestedRef = dto.paymentRef?.trim().toUpperCase();
      if (requestedRef && requestedRef !== pendingPayment.paymentRef.toUpperCase()) {
        return buildPendingPaymentResult(pending, {
          reuseExisting: true,
          notice: 'Mã thanh toán anh/chị vừa xác nhận không khớp với mã VietQR mới nhất. Vui lòng sử dụng đúng mã VietQR bên dưới để thanh toán ạ.',
        });
      }

      if (Date.now() > new Date(pendingPayment.expiresAt).getTime()) {
        return buildPendingPaymentResult(pending, {
          reuseExisting: false,
          notice: 'Mã QR thanh toán trước đó đã hết hạn (quá 15 phút). Em đã tạo mã VietQR mới, anh/chị vui lòng quét mã mới và xác nhận để hoàn tất tạo đơn ạ.',
        });
      }

      return finalizeAndCreateOrder(pending, pendingPayment.transferMemo);
    }

    if (
      (uiAction === 'CONFIRM_ORDER' || stepAction === 'CONFIRM_ORDER' || stepAction === 'RESEND_PAYMENT_QR') &&
      session.pendingOrderData
    ) {
      const pending = await this.toolsService.resolveOrderHubs(session.pendingOrderData);
      const payer = pending.payer === 'SENDER' ? 'SENDER' : 'RECEIVER';

      // Bắt buộc người gửi thanh toán cước qua VietQR trước khi tạo đơn chính thức
      if (payer === 'SENDER') {
        return buildPendingPaymentResult(pending, {
          reuseExisting: stepAction === 'RESEND_PAYMENT_QR',
        });
      }

      return finalizeAndCreateOrder(pending);
    }

    if (uiAction === 'SUBMIT_ORDER_FORM' && dto.orderData) {
      const order = await this.toolsService.resolveOrderHubs(dto.orderData);
      const weightKg = Number(order.weightKg) || 1.0;
      const lengthCm = Math.max(1, Number(order.lengthCm) || 10);
      const widthCm = Math.max(1, Number(order.widthCm) || 10);
      const heightCm = Math.max(1, Number(order.heightCm) || 10);
      const maxSingle = Math.max(lengthCm, widthCm, heightCm);
      const sumDims = lengthCm + widthCm + heightCm;

      // Hard ceiling check even on structured order form submission
      if (weightKg > 70 || maxSingle > 150 || sumDims > 300) {
        return {
          toolsUsed: [`physicalCeilingController(FORM_OVER_LIMIT: w=${weightKg}kg, max=${maxSingle}cm, sum=${sumDims}cm)`],
          toolAugmentedContext:
            `\n[CHẶN VƯỢT TRẦN MẠNG LƯỚI BƯU CỤC - TẦNG 3 OVER-LIMIT BLOCK]:\n` +
            `- Thông số biểu mẫu vượt trần mạng lưới bưu cục (<= 70kg, <= 150cm/cạnh, D+R+C <= 300cm).\n` +
            `- HƯỚNG DẪN AI: Hướng dẫn anh/chị tách kiện hoặc chuyển dịch vụ xe tải FTL.\n`,
          citations: [],
          sessionPatch: { pendingOrderData: undefined, pendingOrderPayment: undefined, pendingIntent: undefined },
        };
      }

      const senderCity = order.senderCity?.trim() || 'TP. Hồ Chí Minh';
      const receiverCity = order.receiverCity?.trim() || 'Hà Nội';
      const codAmountValue = Math.max(0, Number(order.codAmount) || 0);
      const pricingQuote = await this.toolsService.calculatePricing(
        weightKg,
        'STANDARD',
        normalizeCityName(senderCity),
        normalizeCityName(receiverCity),
        'GUEST',
        { length: lengthCm, width: widthCm, height: heightCm },
        codAmountValue,
      );
      const shippingFee = pricingQuote.totalFee;

      const resolvedPayer: 'SENDER' | 'RECEIVER' = order.payer === 'SENDER' ? 'SENDER' : 'RECEIVER';
      const pendingOrderData: OrderDataDto = {
        ...order,
        senderName: order.senderName?.trim() || userDisplayName || 'Khách gửi',
        senderPhone: order.senderPhone?.trim() || dto.userPhone || dto.userId || '0901234567',
        senderCity,
        receiverCity,
        itemName: order.itemName?.trim() || 'Bưu phẩm tiêu chuẩn',
        weightKg,
        lengthCm,
        widthCm,
        heightCm,
        codAmount: Number(order.codAmount) || 0,
        payer: resolvedPayer,
        shippingFee,
      };

      const isSenderPays = resolvedPayer === 'SENDER';
      return {
        toolsUsed: ['previewOrderSummary(HITL)'],
        toolAugmentedContext:
          `\n[TÓM TẮT THÔNG TIN ĐƠN HÀNG VÀ CHỜ KHÁCH HÀNG XÁC NHẬN]:\n` +
          `- Người gửi: ${pendingOrderData.senderName} (${pendingOrderData.senderPhone})\n` +
          `- Địa chỉ lấy hàng: ${pendingOrderData.senderAddress || ''} (${senderCity})\n` +
          `- Người nhận: ${pendingOrderData.receiverName} (${pendingOrderData.receiverPhone})\n` +
          `- Địa chỉ giao hàng: ${pendingOrderData.receiverAddress || ''} (${receiverCity})\n` +
          `- Hàng hóa: ${pendingOrderData.itemName} (${weightKg} kg, ${lengthCm}x${widthCm}x${heightCm} cm)\n` +
          `- Tiền thu hộ COD: ${(pendingOrderData.codAmount || 0).toLocaleString('vi-VN')} VNĐ\n` +
          `- Cước vận chuyển tạm tính: ${shippingFee.toLocaleString('vi-VN')} VNĐ\n` +
          `- Người trả cước: ${isSenderPays ? 'Người gửi thanh toán trước qua mã VietQR' : 'Người nhận thanh toán khi nhận hàng'}\n` +
          (isSenderPays
            ? `- HƯỚNG DẪN AI: Mời anh/chị kiểm tra lại thông tin trên thẻ xác nhận bên dưới. Vì anh/chị chọn Người gửi trả cước, sau khi bấm "Xác nhận & Lấy mã QR thanh toán", hệ thống sẽ gửi mã VietQR để anh/chị thanh toán cước trước — đơn hàng chỉ được tạo chính thức sau khi hoàn tất thanh toán ạ.\n`
            : `- HƯỚNG DẪN AI: Mời anh/chị kiểm tra lại thông tin trên thẻ xác nhận bên dưới và bấm "Xác nhận tạo đơn" để hệ thống cấp mã vận đơn ạ.\n`),
        citations: [],
        orderConfirmation: pendingOrderData,
        orderPaymentQr: undefined,
        actionChips: [
          isSenderPays
            ? { label: 'Xác nhận & Lấy mã QR thanh toán', query: 'Xác nhận và lấy mã QR thanh toán' }
            : { label: 'Xác nhận tạo đơn', query: 'Xác nhận tạo đơn' },
          { label: 'Chỉnh sửa thông tin', query: 'Tạo đơn ngay' },
          { label: 'Hủy tạo đơn', query: 'Hủy tạo đơn' },
        ],
        sessionPatch: {
          pendingOrderData,
          pendingOrderPayment: undefined,
          pendingIntent: 'CREATE_ORDER',
        },
      };
    }

    // HYBRID CREATION: Kết hợp LLM Router slot extraction + Deterministic NLP + Ngữ cảnh form trước đó
    const llmExtracted = this.extractOrderParamsFromRouter(params);
    const detExtracted = this.extractOrderEntities(dto.message || '');
    const priorOrder =
      session.pendingIntent === 'CREATE_ORDER' && session.pendingOrderData && uiAction !== 'OPEN_ORDER_FORM'
        ? session.pendingOrderData
        : {};

    const pickStr = (a?: string, b?: string, c?: string): string | undefined =>
      [a, b, c].find((v) => typeof v === 'string' && v.trim().length > 0)?.trim();
    const pickNum = (a?: number, b?: number, c?: number): number | undefined =>
      [a, b, c].find((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const pickCod = (a?: number, b?: number, c?: number): number | undefined =>
      [a, b, c].find((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);

    const extracted: Partial<OrderDataDto> = {
      senderName: pickStr(detExtracted.senderName, llmExtracted.senderName, priorOrder.senderName) || userDisplayName || '',
      senderPhone: pickStr(detExtracted.senderPhone, llmExtracted.senderPhone, priorOrder.senderPhone) || accountPhone || '',
      senderAddress: pickStr(detExtracted.senderAddress, llmExtracted.senderAddress, priorOrder.senderAddress),
      senderWard: pickStr(detExtracted.senderWard, llmExtracted.senderWard, priorOrder.senderWard),
      senderDistrict: pickStr(detExtracted.senderDistrict, llmExtracted.senderDistrict, priorOrder.senderDistrict),
      senderCity: pickStr(detExtracted.senderCity, llmExtracted.senderCity, priorOrder.senderCity),
      receiverName: pickStr(detExtracted.receiverName, llmExtracted.receiverName, priorOrder.receiverName),
      receiverPhone: pickStr(detExtracted.receiverPhone, llmExtracted.receiverPhone, priorOrder.receiverPhone),
      receiverAddress: pickStr(detExtracted.receiverAddress, llmExtracted.receiverAddress, priorOrder.receiverAddress),
      receiverWard: pickStr(detExtracted.receiverWard, llmExtracted.receiverWard, priorOrder.receiverWard),
      receiverDistrict: pickStr(detExtracted.receiverDistrict, llmExtracted.receiverDistrict, priorOrder.receiverDistrict),
      receiverCity: pickStr(detExtracted.receiverCity, llmExtracted.receiverCity, priorOrder.receiverCity),
      itemName: pickStr(detExtracted.itemName, llmExtracted.itemName, priorOrder.itemName),
      weightKg: pickNum(detExtracted.weightKg, llmExtracted.weightKg, priorOrder.weightKg),
      lengthCm: pickNum(detExtracted.lengthCm, llmExtracted.lengthCm, priorOrder.lengthCm),
      widthCm: pickNum(detExtracted.widthCm, llmExtracted.widthCm, priorOrder.widthCm),
      heightCm: pickNum(detExtracted.heightCm, llmExtracted.heightCm, priorOrder.heightCm),
      codAmount: pickCod(detExtracted.codAmount, llmExtracted.codAmount, priorOrder.codAmount),
      payer: detExtracted.payer ?? llmExtracted.payer ?? priorOrder.payer,
      notes: pickStr(detExtracted.notes, llmExtracted.notes, priorOrder.notes),
    };

    const weightKg = extracted.weightKg || 1;
    const lengthCm = extracted.lengthCm || 10;
    const widthCm = extracted.widthCm || 10;
    const heightCm = extracted.heightCm || 10;
    const maxSingle = Math.max(lengthCm, widthCm, heightCm);
    const sumDims = lengthCm + widthCm + heightCm;

    // Kiểm soát 3 tầng trần vật lý Carrier (<= 70kg, <= 150cm, D+R+C <= 300cm)
    if (weightKg > 70 || maxSingle > 150 || sumDims > 300) {
      return {
        toolsUsed: [`physicalCeilingController(EXTRACTED_OVER_LIMIT: w=${weightKg}kg, max=${maxSingle}cm, sum=${sumDims}cm)`],
        toolAugmentedContext:
          `\n[CHẶN VƯỢT TRẦN MẠNG LƯỚI BƯU CỤC - TẦNG 3 OVER-LIMIT BLOCK]:\n` +
          `- Kiện hàng yêu cầu vượt quá trần vật lý mạng lưới bưu chính tiêu chuẩn (Khối lượng: ${weightKg}kg > 70kg hoặc Kích thước cạnh > 150cm / tổng 3 chiều > 300cm).\n` +
          `- HƯỚNG DẪN AI: Giải thích rõ quy định bưu cục tối đa 70kg/kiện, hướng dẫn anh/chị tách thành các kiện nhỏ hơn hoặc sử dụng dịch vụ Vận tải hàng nguyên chuyến (FTL/Truckload).\n`,
        citations: [],
        sessionPatch: { pendingOrderData: undefined, pendingIntent: undefined },
      };
    }

    const resolvedOrderForm = await this.toolsService.resolveOrderHubs({
      senderName: extracted.senderName || userDisplayName || '',
      senderPhone: extracted.senderPhone || accountPhone || '',
      senderCity: extracted.senderCity || (extracted.senderWard ? '' : 'TP. Hồ Chí Minh'),
      senderAddress: extracted.senderAddress || '',
      senderWard: extracted.senderWard,
      senderDistrict: extracted.senderDistrict,
      receiverName: extracted.receiverName || '',
      receiverPhone: extracted.receiverPhone || '',
      receiverCity: extracted.receiverCity || (extracted.receiverWard ? '' : 'Hà Nội'),
      receiverAddress: extracted.receiverAddress || '',
      receiverWard: extracted.receiverWard,
      receiverDistrict: extracted.receiverDistrict,
      itemName: extracted.itemName || 'Bưu phẩm tiêu chuẩn',
      weightKg,
      lengthCm,
      widthCm,
      heightCm,
      codAmount: extracted.codAmount || 0,
      payer: extracted.payer || 'RECEIVER',
      notes: extracted.notes || '',
    });
    const orderFormData: OrderDataDto = {
      ...resolvedOrderForm,
      senderCity: resolvedOrderForm.senderCity || 'TP. Hồ Chí Minh',
      receiverCity: resolvedOrderForm.receiverCity || 'Hà Nội',
    };

    const hasExtractedSpecifics = Boolean(
      extracted.itemName ||
      extracted.weightKg ||
      extracted.receiverName ||
      extracted.receiverPhone ||
      extracted.receiverAddress ||
      extracted.senderAddress ||
      extracted.senderWard ||
      extracted.receiverWard ||
      extracted.notes ||
      extracted.payer ||
      (extracted.receiverCity && extracted.receiverCity !== 'Hà Nội') ||
      (extracted.senderCity && extracted.senderCity !== 'TP. Hồ Chí Minh') ||
      (extracted.codAmount !== undefined && extracted.codAmount > 0),
    );

    const userMsgNorm = normalizeVietnamese(dto.message || '');
    const isExplicitCreateMessage =
      uiAction === 'OPEN_ORDER_FORM' ||
      stepAction === 'OPEN_FORM' ||
      hasExtractedSpecifics ||
      /\b(?:tao don|dat don|gui hang moi|len don|ship don|mo form|mo bieu mau|tao don ngay|toi muon tao don|toi muon dat don|muon gui hang|can gui hang|muon ship|can ship|dat giao hang)\b/i.test(userMsgNorm) ||
      userMsgNorm === 'tao don' ||
      userMsgNorm === 'dat don';

    const shouldOpenForm =
      uiAction === 'OPEN_ORDER_FORM' ||
      stepAction === 'OPEN_FORM' ||
      hasExtractedSpecifics ||
      isExplicitCreateMessage;

    if (!shouldOpenForm) {
      return {
        toolsUsed: ['orderCreationGuide(Information Only)'],
        toolAugmentedContext:
          `\n[HƯỚNG DẪN TẠO ĐƠN HÀNG TẠI NEXUS LOGISTICS]:\n` +
          `- Khách hàng đang hỏi tham khảo hoặc tìm hiểu quy trình gửi hàng.\n` +
          `- HƯỚNG DẪN AI: Giải thích ngắn gọn các bước tạo đơn (cung cấp địa chỉ lấy hàng, người nhận, món hàng). Mời khách hàng bấm vào nút "Tạo đơn ngay" bên dưới nếu muốn mở biểu mẫu tạo đơn.\n`,
        citations: [],
        orderFormRequested: false,
        orderFormData: undefined,
        actionChips: [
          { label: 'Tạo đơn ngay', query: 'Tạo đơn ngay' },
          { label: 'Dự toán cước', query: 'Dự toán cước vận chuyển' },
          { label: 'Tra cứu vận đơn', query: 'Tra cứu hành trình đơn hàng' },
        ],
        sessionPatch: { pendingOrderData: undefined, pendingIntent: undefined },
      };
    }

    const toolsUsed = hasExtractedSpecifics
      ? ['extractOrderEntities(NLP-Hybrid-Prefill)']
      : [];

    let toolAugmentedContext = '';
    if (hasExtractedSpecifics) {
      toolAugmentedContext =
        `\n[KHỞI TẠO BIỂU MẪU TẠO ĐƠN HÀNG KẾT HỢP (HYBRID INTERACTIVE ORDER FORM)]:\n` +
        `- Hệ thống AI đã tự động bóc tách các thông tin từ tin nhắn của khách hàng:\n` +
        (extracted.itemName ? `  + Tên hàng hóa: ${extracted.itemName}\n` : '') +
        (extracted.weightKg ? `  + Khối lượng: ${extracted.weightKg} kg\n` : '') +
        (extracted.senderAddress || extracted.senderWard || extracted.senderCity
          ? `  + Nơi gửi: ${[extracted.senderAddress, extracted.senderWard, extracted.senderCity].filter(Boolean).join(', ')}\n`
          : '') +
        (extracted.receiverName ? `  + Người nhận: ${extracted.receiverName}\n` : '') +
        (extracted.receiverPhone ? `  + SĐT người nhận: ${extracted.receiverPhone}\n` : '') +
        (extracted.receiverAddress || extracted.receiverWard || extracted.receiverCity
          ? `  + Nơi nhận: ${[extracted.receiverAddress, extracted.receiverWard, extracted.receiverCity].filter(Boolean).join(', ')}\n`
          : '') +
        (extracted.codAmount !== undefined ? `  + Tiền thu hộ COD: ${extracted.codAmount.toLocaleString('vi-VN')} VNĐ\n` : '') +
        (extracted.payer ? `  + Người trả cước: ${extracted.payer === 'SENDER' ? 'Người gửi' : 'Người nhận'}\n` : '') +
        (extracted.notes ? `  + Ghi chú: ${extracted.notes}\n` : '') +
        `- Biểu mẫu tạo đơn đã được mở sẵn ngay bên dưới với các thông tin trên đã được điền tự động.\n` +
        `- HƯỚNG DẪN AI: Trả lời thân thiện, tóm tắt nhanh thông tin đã điền sẵn và mời khách hàng kiểm tra, bổ sung chỗ nào còn thiếu (nếu có) rồi bấm "Xác nhận gửi thông tin" ngay trên biểu mẫu bên dưới.\n`;
    } else {
      toolAugmentedContext =
        `\n[MỞ BIỂU MẪU TẠO ĐƠN HÀNG TƯƠNG TÁC]:\n` +
        `- Biểu mẫu tạo đơn đã được mở sẵn ngay bên dưới với thông tin người gửi của anh/chị.\n` +
        `- HƯỚNG DẪN AI: Mời khách hàng điền các thông tin người nhận, địa chỉ và hàng hóa vào biểu mẫu bên dưới để tạo đơn nhanh chóng.\n`;
    }

    return {
      toolsUsed,
      toolAugmentedContext,
      citations: [],
      orderFormRequested: true,
      orderFormData,
      actionChips: [
        { label: 'Hủy tạo đơn', query: 'Hủy tạo đơn' },
        { label: 'Dự toán cước', query: `Dự toán cước ${orderFormData.weightKg}kg từ ${orderFormData.senderCity} đi ${orderFormData.receiverCity}` },
      ],
      sessionPatch: { pendingOrderData: orderFormData, pendingIntent: 'CREATE_ORDER' },
    };
  }

  private resolveCanonicalProvince(raw?: string, allowSubstring = false): string | undefined {
    if (!raw || typeof raw !== 'string') return undefined;
    const cleaned = raw.trim().replace(/[.;\s]+$/, '');
    if (!cleaned) return undefined;

    const PROVINCES: Record<string, string> = {
      'AN GIANG': 'An Giang',
      'LONG XUYEN': 'An Giang',
      'BA RIA VUNG TAU': 'Bà Rịa - Vũng Tàu',
      'VUNG TAU': 'Bà Rịa - Vũng Tàu',
      'BR VT': 'Bà Rịa - Vũng Tàu',
      'BAC GIANG': 'Bắc Giang',
      'BAC KAN': 'Bắc Kạn',
      'BAC LIEU': 'Bạc Liêu',
      'BAC NINH': 'Bắc Ninh',
      'BEN TRE': 'Bến Tre',
      'BINH DINH': 'Bình Định',
      'QUY NHON': 'Bình Định',
      'BINH DUONG': 'Bình Dương',
      'THU DAU MOT': 'Bình Dương',
      'DI AN': 'Bình Dương',
      'THUAN AN': 'Bình Dương',
      'BINH PHUOC': 'Bình Phước',
      'BINH THUAN': 'Bình Thuận',
      'PHAN THIET': 'Bình Thuận',
      'CA MAU': 'Cà Mau',
      'CAN THO': 'Cần Thơ',
      'CAO BANG': 'Cao Bằng',
      'DA NANG': 'Đà Nẵng',
      'DANANG': 'Đà Nẵng',
      'DN': 'Đà Nẵng',
      'DAK LAK': 'Đắk Lắk',
      'BUON MA THUOT': 'Đắk Lắk',
      'DAK NONG': 'Đắk Nông',
      'DIEN BIEN': 'Điện Biên',
      'DONG NAI': 'Đồng Nai',
      'BIEN HOA': 'Đồng Nai',
      'DONG THAP': 'Đồng Tháp',
      'GIA LAI': 'Gia Lai',
      'PLEIKU': 'Gia Lai',
      'HA GIANG': 'Hà Giang',
      'HA NAM': 'Hà Nam',
      'HA NOI': 'Hà Nội',
      'HANOI': 'Hà Nội',
      'HN': 'Hà Nội',
      'HA TINH': 'Hà Tĩnh',
      'HAI DUONG': 'Hải Dương',
      'HAI PHONG': 'Hải Phòng',
      'HP': 'Hải Phòng',
      'HAU GIANG': 'Hậu Giang',
      'HOA BINH': 'Hòa Bình',
      'HUNG YEN': 'Hưng Yên',
      'KHANH HOA': 'Khánh Hòa',
      'NHA TRANG': 'Khánh Hòa',
      'KIEN GIANG': 'Kiên Giang',
      'PHU QUOC': 'Kiên Giang',
      'RACH GIA': 'Kiên Giang',
      'KON TUM': 'Kon Tum',
      'LAI CHAU': 'Lai Châu',
      'LAM DONG': 'Lâm Đồng',
      'DA LAT': 'Lâm Đồng',
      'LANG SON': 'Lạng Sơn',
      'LAO CAI': 'Lào Cai',
      'LONG AN': 'Long An',
      'TAN AN': 'Long An',
      'NAM DINH': 'Nam Định',
      'NGHE AN': 'Nghệ An',
      'VINH': 'Nghệ An',
      'NINH BINH': 'Ninh Bình',
      'NINH THUAN': 'Ninh Thuận',
      'PHU THO': 'Phú Thọ',
      'VIET TRI': 'Phú Thọ',
      'PHU YEN': 'Phú Yên',
      'TUY HOA': 'Phú Yên',
      'QUANG BINH': 'Quảng Bình',
      'DONG HOI': 'Quảng Bình',
      'QUANG NAM': 'Quảng Nam',
      'TAM KY': 'Quảng Nam',
      'HOI AN': 'Quảng Nam',
      'QUANG NGAI': 'Quảng Ngãi',
      'QUANG NINH': 'Quảng Ninh',
      'HA LONG': 'Quảng Ninh',
      'QUANG TRI': 'Quảng Trị',
      'SOC TRANG': 'Sóc Trăng',
      'SON LA': 'Sơn La',
      'TAY NINH': 'Tây Ninh',
      'THAI BINH': 'Thái Bình',
      'THAI NGUYEN': 'Thái Nguyên',
      'THANH HOA': 'Thanh Hóa',
      'THUA THIEN HUE': 'Thừa Thiên Huế',
      'HUE': 'Thừa Thiên Huế',
      'TIEN GIANG': 'Tiền Giang',
      'MY THO': 'Tiền Giang',
      'HO CHI MINH': 'TP. Hồ Chí Minh',
      'HCM': 'TP. Hồ Chí Minh',
      'TP HCM': 'TP. Hồ Chí Minh',
      'TPHCM': 'TP. Hồ Chí Minh',
      'SAI GON': 'TP. Hồ Chí Minh',
      'SG': 'TP. Hồ Chí Minh',
      'TRA VINH': 'Trà Vinh',
      'TUYEN QUANG': 'Tuyên Quang',
      'VINH LONG': 'Vĩnh Long',
      'VINH PHUC': 'Vĩnh Phúc',
      'YEN BAI': 'Yên Bái',
    };

    const stripped = normalizeVietnamese(cleaned)
      .replace(/^(?:thanh pho|tp\.?|tinh)\s+/i, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .toUpperCase();
    if (PROVINCES[stripped]) return PROVINCES[stripped];

    if (
      allowSubstring &&
      !/^(?:\d+|so\s+\d|duong\s|dai lo\s|quoc lo\s|ngo\s|hem\s|khu\s|lo\s|toa\s)/i.test(stripped) &&
      !/\bnguyen hue\b/i.test(stripped)
    ) {
      const byNorm = normalizeCityName(cleaned);
      if (PROVINCES[byNorm]) return PROVINCES[byNorm];
    }
    return undefined;
  }

  private extractOrderParamsFromRouter(params: Record<string, any> | undefined): Partial<OrderDataDto> {
    if (!params || typeof params !== 'object') return {};
    const out: Partial<OrderDataDto> = {};
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const partyStr = (v: unknown) => {
      const s = str(v);
      if (!s) return undefined;
      if (
        /^(?:trả\s*(?:ship|cước)|thanh\s*toán|bao\s*ship|freeship|người\s*(?:gửi|nhận)|bên\s*(?:gửi|nhận)|quý\s*khách|khách\s*hàng|không\s*có|chưa\s*rõ|n\/a|unknown|none|null)$/i.test(
          s,
        )
      ) {
        return undefined;
      }
      return s;
    };
    const num = (v: unknown) => {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };

    out.senderName = partyStr(params.senderName);
    out.senderPhone = str(params.senderPhone);
    out.senderAddress = str(params.senderAddress);
    out.senderWard = str(params.senderWard);
    out.senderDistrict = str(params.senderDistrict);
    out.senderCity = this.resolveCanonicalProvince(str(params.senderCity)) || str(params.senderCity);

    out.receiverName = partyStr(params.receiverName);
    out.receiverPhone = str(params.receiverPhone);
    out.receiverAddress = str(params.receiverAddress);
    out.receiverWard = str(params.receiverWard);
    out.receiverDistrict = str(params.receiverDistrict);
    out.receiverCity = this.resolveCanonicalProvince(str(params.receiverCity)) || str(params.receiverCity);

    out.itemName = str(params.itemName);
    const w = num(params.weightKg);
    if (w && w > 0) out.weightKg = w;
    const l = num(params.lengthCm);
    const wi = num(params.widthCm);
    const h = num(params.heightCm);
    if (l && l > 0) out.lengthCm = Math.round(l);
    if (wi && wi > 0) out.widthCm = Math.round(wi);
    if (h && h > 0) out.heightCm = Math.round(h);
    const cod = num(params.codAmount);
    if (cod !== undefined) out.codAmount = Math.round(cod);
    if (params.payer === 'SENDER' || params.payer === 'RECEIVER') out.payer = params.payer;
    out.notes = str(params.notes);

    return out;
  }

  private extractOrderEntities(
    text: string,
    defaultSenderName?: string,
    defaultSenderPhone?: string,
  ): Partial<OrderDataDto> {
    const extracted: Partial<OrderDataDto> = {};
    if (!text || typeof text !== 'string') return extracted;

    const DISTRICT_CITY_HINTS: Record<string, { district: string; city: string }> = {
      'cau giay': { district: 'Quận Cầu Giấy', city: 'Hà Nội' },
      'hoan kiem': { district: 'Quận Hoàn Kiếm', city: 'Hà Nội' },
      'ba dinh': { district: 'Quận Ba Đình', city: 'Hà Nội' },
      'dong da': { district: 'Quận Đống Đa', city: 'Hà Nội' },
      'hai ba trung': { district: 'Quận Hai Bà Trưng', city: 'Hà Nội' },
      'thanh xuan': { district: 'Quận Thanh Xuân', city: 'Hà Nội' },
      'hoang mai': { district: 'Quận Hoàng Mai', city: 'Hà Nội' },
      'long bien': { district: 'Quận Long Biên', city: 'Hà Nội' },
      'nam tu liem': { district: 'Quận Nam Từ Liêm', city: 'Hà Nội' },
      'bac tu liem': { district: 'Quận Bắc Từ Liêm', city: 'Hà Nội' },
      'ha dong': { district: 'Quận Hà Đông', city: 'Hà Nội' },
      'tay ho': { district: 'Quận Tây Hồ', city: 'Hà Nội' },
      'go vap': { district: 'Quận Gò Vấp', city: 'TP. Hồ Chí Minh' },
      'tan binh': { district: 'Quận Tân Bình', city: 'TP. Hồ Chí Minh' },
      'binh thanh': { district: 'Quận Bình Thạnh', city: 'TP. Hồ Chí Minh' },
      'phu nhuan': { district: 'Quận Phú Nhuận', city: 'TP. Hồ Chí Minh' },
      'tan phu': { district: 'Quận Tân Phú', city: 'TP. Hồ Chí Minh' },
      'binh tan': { district: 'Quận Bình Tân', city: 'TP. Hồ Chí Minh' },
      'thu duc': { district: 'TP. Thủ Đức', city: 'TP. Hồ Chí Minh' },
      'hai chau': { district: 'Quận Hải Châu', city: 'Đà Nẵng' },
      'thanh khe': { district: 'Quận Thanh Khê', city: 'Đà Nẵng' },
      'lien chieu': { district: 'Quận Liên Chiểu', city: 'Đà Nẵng' },
      'son tra': { district: 'Quận Sơn Trà', city: 'Đà Nẵng' },
      'ngu hanh son': { district: 'Quận Ngũ Hành Sơn', city: 'Đà Nẵng' },
      'cam le': { district: 'Quận Cẩm Lệ', city: 'Đà Nẵng' },
      'ninh kieu': { district: 'Quận Ninh Kiều', city: 'Cần Thơ' },
    };

    const expandAddressAbbr = (raw: string): string =>
      raw
        .replace(/\bP\.?\s*(\d{1,2})\b/gi, 'Phường $1')
        .replace(/\bP\.\s*([A-ZÀ-Ỹ])/g, 'Phường $1')
        .replace(/\bQ\.?\s*(\d{1,2})\b/gi, 'Quận $1')
        .replace(/\bQ\.\s*([A-ZÀ-Ỹ])/g, 'Quận $1')
        .replace(/\bH\.\s*([A-ZÀ-Ỹ])/g, 'Huyện $1')
        .replace(/\bTX\.\s*([A-ZÀ-Ỹ])/gi, 'Thị xã $1');

    const parseAddressSegment = (raw: string): { street?: string; ward?: string; district?: string; city?: string } => {
      const cleanedRaw = raw
        .replace(/(?:sđt|sdt|điện thoại|đt|tel|phone)?\s*[:\-]?\s*(?:\+?84|0)[35789]\d{8}\b/gi, ' ')
        .replace(/\s+\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|cân|g|gram|gam)\b[\s\S]*$/i, '')
        .trim();
      const cleaned = expandAddressAbbr(cleanedRaw.replace(/[.;\s]+$/, ''));
      if (!cleaned) return {};
      const parts = cleaned.split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
      let city: string | undefined;
      let ward: string | undefined;
      let district: string | undefined;
      const streetParts: string[] = [];

      for (let i = 0; i < parts.length; i++) {
        let part = parts[i];
        const maybeStrictCity = this.resolveCanonicalProvince(part, false);
        if (maybeStrictCity) {
          city = maybeStrictCity;
          continue;
        }
        const leadingCityStreet = part.match(
          /^(TP\.?\s*HCM|Thành phố Hồ Chí Minh|Hồ Chí Minh|Sài Gòn|Hà Nội|Đà Nẵng|Hải Phòng|Cần Thơ|Bình Dương|Đồng Nai|Thừa Thiên Huế|Huế|Nha Trang|Khánh Hòa|Đà Lạt|Lâm Đồng|Vũng Tàu)\s+(\d+[A-Za-z0-9/\-]*\s+.*)$/i,
        );
        if (leadingCityStreet) {
          const parsedLeadingCity = this.resolveCanonicalProvince(leadingCityStreet[1], false);
          if (parsedLeadingCity && !city) city = parsedLeadingCity;
          part = leadingCityStreet[2].trim();
        }
        const wardMatch = part.match(/^((?:Phường|Xã|Thị trấn)\s+[^,]+?)(?:\s+(?:Quận|Huyện|Thị xã|TP\.?\s*Thủ Đức)\s*.+)?$/i);
        if (!ward && wardMatch) {
          ward = wardMatch[1].trim();
          const inlineDist = part.slice(wardMatch[1].length).trim();
          if (inlineDist && !district) district = inlineDist;
          continue;
        }
        if (!district && /^(?:Quận|Huyện|Thị xã|TP\.?\s*Thủ Đức)\s*/i.test(part)) {
          district = part;
          const distNorm = normalizeVietnamese(part.replace(/^(?:quan|huyen|thi xa|tp\.?)\s+/i, '').trim());
          if (!city && DISTRICT_CITY_HINTS[distNorm]) {
            city = DISTRICT_CITY_HINTS[distNorm].city;
          } else if (!city && /^Quận\s+(?:1[0-2]|[1-9])$/i.test(part)) {
            city = 'TP. Hồ Chí Minh';
          }
          continue;
        }
        const barePartNorm = normalizeVietnamese(part);
        if (!district && DISTRICT_CITY_HINTS[barePartNorm]) {
          district = DISTRICT_CITY_HINTS[barePartNorm].district;
          if (!city) city = DISTRICT_CITY_HINTS[barePartNorm].city;
          continue;
        }
        if (i === parts.length - 1) {
          const lastCity = this.resolveCanonicalProvince(part, true);
          if (lastCity) {
            city = lastCity;
            continue;
          }
        }
        streetParts.push(part);
      }

      if (!ward) {
        const inlineWard = cleaned.match(/((?:Phường|Xã|Thị trấn)\s+[A-Za-zÀ-Ỹ0-9\s]+?)(?=\s+(?:Quận|Huyện|Thị xã|TP\.?|Thành phố|Tỉnh)\b|,|$)/i)?.[1]?.trim();
        if (inlineWard) ward = inlineWard;
      }
      if (!district) {
        for (const [k, hint] of Object.entries(DISTRICT_CITY_HINTS)) {
          if (normalizeVietnamese(cleaned).includes(k)) {
            district = hint.district;
            if (!city) city = hint.city;
            break;
          }
        }
      }
      if (!city) {
        city = this.resolveCanonicalProvince(parts.at(-1) || cleaned, true);
      }

      return {
        street: streetParts.length > 0 ? streetParts.join(', ') : undefined,
        ward,
        district,
        city,
      };
    };

    const looksLikeAddressStart = (segment: string): boolean =>
      /^(?:\d+[A-Za-z0-9/\-]*\s|số\s+\d|đường\s|ngõ\s|hẻm\s|khu\s|lô\s|tòa\s|chung cư\s|phường\s|p\.?\d|xã\s|quận\s|q\.?\d|huyện\s|tp\.?|tỉnh\s)/i.test(
        segment.trim(),
      ) || Boolean(this.resolveCanonicalProvince(segment));

    const parsePartyBlock = (rawBlock: string) => {
      const cleaned = rawBlock.trim().replace(/[.;\s]+$/, '');
      const labeledPhoneMatch = cleaned.match(
        /(?:sđt|sdt|điện\s*thoại|đt|tel|phone)\s*[:\-]?\s*((?:\+?84|0)\d{8,10})\b/i,
      );
      const mobilePhoneMatch = cleaned.match(/(?:\+?84|0)[35789]\d{8}\b/);
      const phone = labeledPhoneMatch?.[1] ?? mobilePhoneMatch?.[0];
      const phoneMatchIndex = labeledPhoneMatch
        ? labeledPhoneMatch.index!
        : mobilePhoneMatch
          ? mobilePhoneMatch.index!
          : -1;
      const phoneMatchLength = labeledPhoneMatch
        ? labeledPhoneMatch[0].length
        : mobilePhoneMatch
          ? mobilePhoneMatch[0].length
          : 0;

      let working = cleaned;
      if (phone) {
        working = working
          .replace(
            new RegExp(`(?:sđt|sdt|điện\\s*thoại|đt|tel|phone)\\s*[:\\-]?\\s*${phone.replace('+', '\\+')}`, 'i'),
            ' ',
          )
          .replace(phone, ' ');
      }
      working = working
        .replace(/^(?:là|tên|họ tên)\s*[:\-]?\s*/i, '')
        .replace(/\b(?:địa chỉ|đ\/c|dc)\s*[:\-]\s*/gi, ', ')
        .trim();

      let name: string | undefined;
      let addressRaw = working;

      if (phone && phoneMatchIndex > 0) {
        const beforePhone = cleaned
          .slice(0, phoneMatchIndex)
          .replace(/\b(?:sđt|sdt|điện\s*thoại|đt|tel|phone)\s*[:\-]?\s*$/i, '')
          .replace(/^(?:là|tên|họ tên)\s*[:\-]?\s*/i, '')
          .replace(/[,;\-\|\s]+$/, '')
          .trim();
        const afterPhone = cleaned
          .slice(phoneMatchIndex + phoneMatchLength)
          .replace(/^[,;\-\|\s]+/, '')
          .replace(/^(?:địa chỉ|đ\/c|dc|tại|ở)\s*[:\-]?\s*/i, '')
          .trim();

        const beforeChunks = beforePhone.split(/[,\n|\-–]+/).map((c) => c.trim()).filter(Boolean);
        if (beforeChunks.length === 1 && !looksLikeAddressStart(beforeChunks[0]) && beforeChunks[0].length <= 45) {
          name = beforeChunks[0];
          addressRaw = afterPhone;
        } else if (beforeChunks.length > 1 && !looksLikeAddressStart(beforeChunks[0]) && beforeChunks[0].length <= 45) {
          name = beforeChunks[0];
          addressRaw = [beforeChunks.slice(1).join(', '), afterPhone].filter(Boolean).join(', ');
        } else {
          addressRaw = [beforePhone, afterPhone].filter(Boolean).join(', ');
        }
      } else {
        const chunks = working.split(/[,\n|]+/).map((c) => c.trim()).filter(Boolean);
        if (chunks.length >= 2 && !looksLikeAddressStart(chunks[0]) && chunks[0].length <= 45) {
          name = chunks[0];
          addressRaw = chunks.slice(1).join(', ');
        } else if (chunks.length === 1 && !looksLikeAddressStart(chunks[0]) && chunks[0].length <= 45) {
          name = chunks[0];
          addressRaw = '';
        }
      }

      if (name) {
        name = name.replace(/^(?:anh|chị|em|bác|cô|chú|bạn|ông|bà)\s+/i, '').trim() || name.trim();
        if (
          /^(?:trả\s*(?:ship|cước|phí)|thanh\s*toán|chịu\s*(?:ship|cước|phí)|bao\s*ship|freeship|người\s*(?:gửi|nhận)|bên\s*(?:gửi|nhận)|quý\s*khách|khách\s*hàng|không\s*có|chưa\s*rõ)/i.test(
            name,
          )
        ) {
          name = undefined;
        }
      }
      const parsedAddr = parseAddressSegment(addressRaw);
      return { name, phone, parsedAddr };
    };

    // Labeled parties own their names, phone numbers and addresses. Keep them out of item extraction.
    let itemText = text;
    const endTok = '(?=$|[\\s,.;:!?])';
    const sectionBoundary =
      `(?=(?:^|[.;\\n])\\s*(?:người\\s+(?:gửi|nhận)|bên\\s+(?:gửi|nhận)|khách\\s+nhận|nơi\\s+(?:gửi|nhận)|địa\\s+chỉ\\s+(?:lấy|giao)|lấy\\s+(?:tại|ở)|giao\\s+(?:cho|tới|đến)|gửi${endTok}|ship${endTok}|hàng\\s*hóa|tên\\s*hàng|món\\s*hàng|sản\\s*phẩm|nội\\s*dung|hàng\\s*:|thu\\s*hộ|tiền\\s*thu|cod\\b|nặng${endTok}|cân\\s*nặng|trọng\\s*lượng|kích\\s*thước|người\\s*trả|bên\\s*trả|phí\\s*ship|thanh\\s*toán|freeship|bao\\s*ship|ghi\\s*chú|note\\b)|,\\s*(?:hàng\\s*hóa|tên\\s*hàng|món\\s*hàng|sản\\s*phẩm|hàng\\s*:|thu\\s*hộ|tiền\\s*thu|cod\\b|nặng${endTok}|cân\\s*nặng|trọng\\s*lượng|kích\\s*thước|(?:người|bên)\\s+(?:gửi|nhận)\\s+(?:trả|thanh\\s*toán|chịu|đóng)|người\\s*trả|bên\\s*trả|phí\\s*ship|thanh\\s*toán|freeship|bao\\s*ship|ghi\\s*chú|note\\b|gửi\\s+(?:[\\d\\wÀ-ỹ]))|$)`;
    const partyRegex = new RegExp(
      `(?:người\\s+(gửi|nhận)(?!\\s+(?:trả|thanh\\s*toán|chịu|đóng))|bên\\s+(gửi|nhận)(?!\\s+(?:trả|thanh\\s*toán|chịu|đóng))|khách\\s+(nhận)(?!\\s+(?:trả|thanh\\s*toán|chịu|đóng))|nơi\\s+(gửi|nhận)|lấy\\s+hàng\\s*(?:tại|ở)?|giao\\s+(?:cho|tới|đến))\\s*(?:là\\s*|:?\\s*)?([\\s\\S]*?)${sectionBoundary}`,
      'gi',
    );
    const partyBlocks = Array.from(text.matchAll(partyRegex));
    for (const block of partyBlocks) {
      const matchedPrefix = block[0].toLowerCase();
      const roleToken = (block[1] || block[2] || block[3] || block[4] || '').toLowerCase();
      const isSender = roleToken === 'gửi' || matchedPrefix.startsWith('lấy');
      const details = block[5] || '';
      if (!details.trim()) continue;

      const { name, phone, parsedAddr } = parsePartyBlock(details);
      if (isSender) {
        if (name && !extracted.senderName) extracted.senderName = name;
        if (phone && !extracted.senderPhone) extracted.senderPhone = phone;
        if (parsedAddr.street && !extracted.senderAddress) extracted.senderAddress = parsedAddr.street;
        if (parsedAddr.city && !extracted.senderCity) extracted.senderCity = parsedAddr.city;
        if (parsedAddr.ward && !extracted.senderWard) extracted.senderWard = parsedAddr.ward;
        if (parsedAddr.district && !extracted.senderDistrict) extracted.senderDistrict = parsedAddr.district;
      } else {
        if (name && !extracted.receiverName) extracted.receiverName = name;
        if (phone && !extracted.receiverPhone) extracted.receiverPhone = phone;
        if (parsedAddr.street && !extracted.receiverAddress) extracted.receiverAddress = parsedAddr.street;
        if (parsedAddr.city && !extracted.receiverCity) extracted.receiverCity = parsedAddr.city;
        if (parsedAddr.ward && !extracted.receiverWard) extracted.receiverWard = parsedAddr.ward;
        if (parsedAddr.district && !extracted.receiverDistrict) extracted.receiverDistrict = parsedAddr.district;
      }
      itemText = itemText.replace(block[0], ' ');
    }

    // 1. Khối lượng (Weight)
    const gramMatch = text.match(/(?:nặng|khoảng|cân nặng|trọng lượng|tầm|cỡ)?\s*(\d+(?:[.,]\d+)?)\s*(?:g|gram|gam)\b/i);
    if (gramMatch) {
      const g = parseFloat(gramMatch[1].replace(',', '.'));
      if (g > 0) extracted.weightKg = Number((g / 1000).toFixed(2));
    } else {
      const kgMatch = text.match(/(?:nặng|khoảng|cân nặng|trọng lượng|tầm|cỡ)?\s*(\d+(?:[.,]\d+)?)\s*(?:kg|kí|ký|cân)\b/i);
      if (kgMatch) {
        const kg = parseFloat(kgMatch[1].replace(',', '.'));
        if (kg > 0) extracted.weightKg = Number(kg.toFixed(2));
      }
    }

    // 2. Kích thước (Dimensions)
    const dimMatch = text.match(/(\d+)\s*(?:x|\*)\s*(\d+)\s*(?:x|\*)\s*(\d+)\s*(?:cm)?\b/i);
    if (dimMatch) {
      extracted.lengthCm = parseInt(dimMatch[1], 10);
      extracted.widthCm = parseInt(dimMatch[2], 10);
      extracted.heightCm = parseInt(dimMatch[3], 10);
    }

    // 3. Tiền thu hộ COD (hỗ trợ 450000, 450.000, 450k, 1tr2, 1.5 triệu, không thu hộ)
    if (/\b(?:không\s+thu\s+hộ|không\s+cod|cod\s*[:=]?\s*0\b)/i.test(text)) {
      extracted.codAmount = 0;
    } else {
      const compactTrMatch = text.match(/(?:thu hộ(?:\s+cod)?|tiền thu|cod|thu)\s*[:=]?\s*(?:là|khoảng|tầm)?\s*(\d+)\s*(?:tr|triệu)\s*(\d{1,2})\b/i);
      if (compactTrMatch) {
        const whole = parseInt(compactTrMatch[1], 10);
        const fracStr = compactTrMatch[2];
        const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
        extracted.codAmount = Math.round((whole + frac) * 1_000_000);
      } else {
        const codMatch =
          text.match(/(?:thu hộ(?:\s+cod)?|tiền thu|cod|thu cod|thu tiền)\s*[:=]?\s*(?:là|khoảng|tầm)?\s*([\d.]+(?:,\d+)?)\s*(k|nghìn|ngàn|tr|triệu|đ|vnd|vnđ)?\b/i) ||
          text.match(/\b([\d.]+(?:,\d+)?)\s*(k|nghìn|ngàn|tr|triệu)\s*(?:cod|tiền thu|thu hộ)\b/i);
        if (codMatch) {
          const valStr = codMatch[1].replace(/\./g, '').replace(',', '.');
          const unit = (codMatch[2] || '').toLowerCase();
          let num = parseFloat(valStr) || 0;
          if (unit === 'tr' || unit === 'triệu') {
            num = num * 1_000_000;
          } else if (unit === 'k' || unit === 'nghìn' || unit === 'ngàn') {
            num = num * 1_000;
          } else if (num < 1000 && !unit) {
            num = num * 1_000;
          }
          extracted.codAmount = Math.round(num);
        }
      }
    }

    // 3b. Người thanh toán cước & Ghi chú
    if (/(?:người gửi trả|bên gửi trả|shop trả|người gửi thanh toán|bao ship|freeship|free ship)/i.test(text)) {
      extracted.payer = 'SENDER';
    } else if (/(?:người nhận trả|bên nhận trả|khách trả|người nhận thanh toán)/i.test(text)) {
      extracted.payer = 'RECEIVER';
    }

    const explicitNoteMatch = text.match(/(?:ghi chú|lưu ý|note)\s*[:\-]?\s*([^\n.;]+?)(?=(?:[.;\n]|$))/i);
    if (explicitNoteMatch) {
      extracted.notes = explicitNoteMatch[1].trim();
      itemText = itemText.replace(explicitNoteMatch[0], ' ');
    } else {
      const hintNotes = Array.from(
        text.matchAll(/(?:^|[\s,;.(])(hàng dễ vỡ|xin nhẹ tay|cho xem hàng|không đồng kiểm|đồng kiểm|giao giờ hành chính|gọi trước khi giao)(?=$|[\s,;.)!?])/gi),
      ).map((m) => m[1]);
      if (hintNotes.length > 0) {
        extracted.notes = Array.from(new Set(hintNotes.map((s) => s.trim()))).join(', ');
      }
    }

    // 4. Địa chỉ Tỉnh/Thành (không cắt nhầm dấu chấm trong P. Dịch Vọng, Q. Cầu Giấy, TP. Hồ Chí Minh)
    const sentenceEndLookahead =
      '(?=\\s+(?:thu\\s*hộ|cod|tiền|sdt|sđt|gửi|ship|nặng|ghi\\s*chú|\\d+(?:[.,]\\d+)?\\s*(?:kg|kí|ký|g|gram|gam|x))|[;\\n]|\\.(?=\\s+(?:người|bên|khách|nơi|hàng|thu|cod|nặng|gửi|giao|ship|ghi|lấy|tôi)(?:$|\\s)|\\s*$)|$)';
    // Nơi nhận gắn liền với người nhận (ví dụ: "cho chị Lan 0987654321 ở Đà Nẵng")
    const recipientLocMatch = text.match(
      new RegExp(`(?:^|[\\s,.;:(])(?:cho|gửi cho|tới|giao cho)\\s+[^,\\n]+?\\s+(?:ở|o|tại|tai)\\s+([a-zA-Zà-ỹÀ-Ỹ0-9\\s\\.\\-,]+?)${sentenceEndLookahead}`, 'i'),
    );
    if (recipientLocMatch) {
      const parsed = parseAddressSegment(recipientLocMatch[1]);
      if (parsed.city && !extracted.receiverCity) extracted.receiverCity = parsed.city;
      if (parsed.ward && !extracted.receiverWard) extracted.receiverWard = parsed.ward;
      if (parsed.district && !extracted.receiverDistrict) extracted.receiverDistrict = parsed.district;
      if (parsed.street && !extracted.receiverAddress) extracted.receiverAddress = parsed.street;
    }

    // Cặp tuyến đường: "từ <địa chỉ/tỉnh> [đi/ra/vào/đến/tới] <địa chỉ/tỉnh>"
    const routeMatch = text.match(
      /(?:^|\s)(?:gửi\s+|giao\s+)?từ\s+(.+?)\s+(?:đi|ra|vào|đến|tới)\s+(.+?)(?=\s+(?:cho\s+(?:anh|chị|em|bác|cô|chú|bạn)|sdt|sđt|thu\s*hộ|cod|nặng|\d+\s*kg|ghi\s*chú)|[;\n]|\.(?=\s+(?:người|bên|khách|nơi|hàng|thu|cod|nặng|gửi|giao|ship|ghi|lấy|tôi)(?:$|\s)|\s*$)|\s*$)/i,
    );
    if (routeMatch) {
      const originParsed = parseAddressSegment(routeMatch[1]);
      const destParsed = parseAddressSegment(routeMatch[2]);
      if (!extracted.senderCity && originParsed.city) extracted.senderCity = originParsed.city;
      if (!extracted.senderWard && originParsed.ward) extracted.senderWard = originParsed.ward;
      if (!extracted.senderDistrict && originParsed.district) extracted.senderDistrict = originParsed.district;
      if (!extracted.senderAddress && originParsed.street) extracted.senderAddress = originParsed.street;
      if (!extracted.receiverCity && destParsed.city) extracted.receiverCity = destParsed.city;
      if (!extracted.receiverWard && destParsed.ward) extracted.receiverWard = destParsed.ward;
      if (!extracted.receiverDistrict && destParsed.district) extracted.receiverDistrict = destParsed.district;
      if (!extracted.receiverAddress && destParsed.street) extracted.receiverAddress = destParsed.street;
    }

    // Nơi gửi riêng lẻ (Origin)
    if (!extracted.senderCity && !extracted.senderWard && !extracted.senderAddress) {
      const senderCityRegex = /(?:^|[\s,.;:(])(?:từ|tu|gửi từ|gui tu|lấy tại|lay tai|lấy ở|lay o|địa chỉ lấy)(?:\s*[:\-]\s*|\s+)([a-zA-Zà-ỹÀ-Ỹ0-9\s\.\-,]+?)(?=,\s*(?:thu\s*hộ|cod|nặng|ghi\s*chú|người\s*trả|bên\s*trả|freeship|bao\s*ship)|\s+(?:ra|vào|vao|đến|den|tới|toi|về|ve|cho|sang|nhận|nhan|thu\s*hộ|cod|nặng|người\s*trả|bên\s*trả|freeship|bao\s*ship)|[;\n]|\.(?=\s+(?:người|bên|khách|nơi|hàng|thu|cod|nặng|gửi|giao|ship|ghi|lấy|tôi)(?:$|\s)|\s*$)|$)/i;
      const sMatch = text.match(senderCityRegex);
      if (sMatch) {
        const parsed = parseAddressSegment(sMatch[1]);
        if (parsed.city) extracted.senderCity = parsed.city;
        if (parsed.ward) extracted.senderWard = parsed.ward;
        if (parsed.district) extracted.senderDistrict = parsed.district;
        if (parsed.street) extracted.senderAddress = parsed.street;
      }
    }

    // Nơi nhận riêng lẻ (Destination)
    if (!extracted.receiverCity && !extracted.receiverWard && !extracted.receiverAddress) {
      const receiverCityRegex = /(?:^|[\s,.;:(])(?:ra|vào|vao|đến|den|tới|toi|về|ve|gửi đến|gui den|giao đến|giao den|giao tới|địa chỉ giao|địa chỉ nhận|địa chỉ(?!\s+lấy)|đ\/c|sang|đi|di|ở|tại)(?:\s*[:\-]\s*|\s+)([a-zA-Zà-ỹÀ-Ỹ0-9\s\.\-,]+?)(?=,\s*(?:thu\s*hộ|cod|nặng|ghi\s*chú|người\s*trả|bên\s*trả|freeship|bao\s*ship)|\s+(?:cho|sdt|sđt|nhận|nhan|thu hộ|thu ho|cod|để|nặng|ghi chú|người\s*trả|bên\s*trả|freeship|bao\s*ship)|[;\n]|\.(?=\s+(?:người|bên|khách|nơi|hàng|thu|cod|nặng|gửi|giao|ship|ghi|lấy|tôi)(?:$|\s)|\s*$)|$)/i;
      const rMatch = text.match(receiverCityRegex);
      if (rMatch) {
        const parsed = parseAddressSegment(rMatch[1]);
        if (parsed.city) extracted.receiverCity = parsed.city;
        if (parsed.ward) extracted.receiverWard = parsed.ward;
        if (parsed.district) extracted.receiverDistrict = parsed.district;
        if (parsed.street) extracted.receiverAddress = parsed.street;
      }
    }

    // 5. Số điện thoại & Người nhận (hỗ trợ cả SĐT test/cố định có nhãn "SĐT 0123456789" lẫn di động VN)
    const labeledPhones = Array.from(
      text.matchAll(/(?:sđt|sdt|điện\s*thoại|đt|tel|phone)\s*[:\-]?\s*((?:\+?84|0)\d{8,10})\b/gi),
    ).map((m) => m[1]);
    const mobilePhones = Array.from(text.matchAll(/(?:\+?84|0)[35789]\d{8}\b/g)).map((m) => m[0]);
    const allPhones: string[] = [];
    for (const p of [...labeledPhones, ...mobilePhones]) {
      if (!allPhones.some((existing) => phonesMatch(existing, p))) {
        allPhones.push(p);
      }
    }
    if (!extracted.senderPhone && allPhones.length >= 2) {
      extracted.senderPhone = allPhones[0];
      if (!extracted.receiverPhone) extracted.receiverPhone = allPhones[1];
    }
    if (!extracted.receiverPhone && allPhones.length > 0) {
      const candidateReceiverPhone = allPhones.find((p) => !phonesMatch(p, extracted.senderPhone || defaultSenderPhone));
      if (candidateReceiverPhone) {
        extracted.receiverPhone = candidateReceiverPhone;
      } else if (!extracted.senderPhone) {
        extracted.receiverPhone = allPhones[0];
      }
    }

    if (!extracted.receiverName) {
      const nameWithPhone = text.match(
        /([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+[A-ZÀ-Ỹ][a-zà-ỹ]+){1,3})\s*(?:[-–,]\s*|\s+(?:sđt|sdt|đt)\s*[:\-]?\s*|\s+)(?:\+?84|0)[35789]\d{8}\b/,
      );
      const receiverNameMatch = text.match(
        /(?:cho|gửi cho|giao cho|tới|người nhận(?: là)?|khách nhận(?: là)?)\s+(?:anh|chị|em|bác|cô|chú|bạn)?\s*([A-ZÀ-Ỹa-zà-ỹ]+(?:\s+[A-ZÀ-Ỹa-zà-ỹ]+){0,3})/i,
      );
      const rawCandidate = receiverNameMatch?.[1] || nameWithPhone?.[1];
      if (rawCandidate) {
        const cleanedName = rawCandidate
          .trim()
          .replace(/\b(?:ở|tại|sđt|sdt|số|đt|cod|thu|tiền|kg|g|từ)\b.*$/i, '')
          .trim();
        const normName = normalizeVietnamese(cleanedName);
        if (
          cleanedName.length >= 2 &&
          !/^(?:đơn|hàng|gói|thùng)$/i.test(cleanedName) &&
          !this.resolveCanonicalProvince(cleanedName) &&
          !DISTRICT_CITY_HINTS[normName]
        ) {
          extracted.receiverName = cleanedName
            .split(/\s+/)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
        }
      }
    }

    // 6. Tên hàng hóa (hỗ trợ cả nhãn tường minh, cân nặng đứng trước hoặc đứng sau món hàng)
    const strippedForItem = itemText
      .replace(/\b\d+\s*(?:x|\*)\s*\d+\s*(?:x|\*)\s*\d+\s*(?:cm)?\b/gi, ' ')
      .replace(/(?:\+?84|0)[35789]\d{8}\b/g, ' ')
      .replace(/(?:người|bên|shop|khách)\s+(?:gửi|nhận)\s+(?:trả|thanh\s*toán|chịu|đóng)(?:\s+(?:ship|cước|phí))?/gi, ' ')
      .replace(/\b(?:freeship|free\s*ship|bao\s*ship)\b/gi, ' ');

    const labeledItemMatch = strippedForItem.match(
      /(?:hàng\s*hóa|tên\s*hàng|món\s*hàng|sản\s*phẩm|nội\s*dung|hàng)\s*[:\-]\s*([^,.;\n\s][^,.;\n]*?)(?=\s+(?:nặng|khoảng|tầm|cân\s*nặng|thu\s*hộ|cod|\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|g|gram))|\s*$|[,\n.;])/i,
    );
    const weightFirstItemMatch = strippedForItem.match(
      /(?:gửi|gui|ship|chuyển|chuyen|đặt|dat|giao)\s+(?:đơn\s+|gửi\s+|giao\s+)?(?:\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|cân|g|gram|gam))\s+(?:hàng\s+)?([A-Za-zÀ-ỹ0-9\s\-]+?)(?=\s+(?:từ|tu|ra|vào|vao|đến|den|tới|toi|giao|cho|cod|thu\s*hộ|ở|tại|ghi\s*chú)|\s*$|[,\n.;])/i,
    );
    const standaloneWeightItemMatch = strippedForItem.match(
      /(?:^|[\s,])\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|cân|g|gram|gam)\s+(?!cho\s|tới\s|đến\s|từ\s|ra\s|vào\s|đi\s|về\s|ở\s|tại\s|cod\b|thu\s|nặng\b|freeship\b|bao\s)(?:hàng\s+)?([A-Za-zÀ-ỹ0-9\s\-]{2,}?)(?=\s+(?:từ|tu|ra|vào|vao|đến|den|tới|toi|giao|cho|cod|thu\s*hộ|ở|tại|ghi\s*chú)|\s*$|[,\n.;])/i,
    );
    const itemMatch = strippedForItem.match(
      /(?:gửi|gui|ship|chuyển|chuyen|giao)\s+(?:1\s+|một\s+|gói\s+|thùng\s+|kiện\s+|hộp\s+|cái\s+|chiếc\s+|đơn\s+)?([A-Za-zÀ-ỹ0-9\s\-]+?)(?=\s+(?:nặng|khoảng|tầm|từ|tu|ra|vào|vao|đến|den|tới|toi|cho|giao|ở|tại|cod|thu\s*hộ|ghi\s*chú|\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|g|gram))|\s*$|[,\n.;])/i,
    );

    const sanitizeItemCandidate = (raw?: string): string | undefined => {
      if (!raw) return undefined;
      const candidate = raw
        .trim()
        .replace(/^(?:tôi\s+muốn|giúp\s+tôi|hộ\s+mình|cho\s+mình|đơn\s+hàng)\s+/i, '')
        .replace(/\s+\d+(?:[.,]\d+)?\s*(?:kg|kí|ký|g|gram)$/i, '')
        .trim();
      if (
        candidate.length >= 2 &&
        !/^(?:hàng|đơn|đồ|tạo đơn|đặt đơn|giao hàng)$/i.test(candidate) &&
        !/^(?:cho\s+(?:anh|chị|em|bác|cô|chú|bạn|người|khách)|tới\s+|đến\s+|trả\s*(?:ship|cước|phí)|thanh\s*toán|chịu\s*(?:ship|cước|phí)|freeship|bao\s*ship|ship|cước)/i.test(
          candidate,
        )
      ) {
        return candidate.charAt(0).toUpperCase() + candidate.slice(1);
      }
      return undefined;
    };

    const resolvedItemName =
      sanitizeItemCandidate(labeledItemMatch?.[1]) ||
      sanitizeItemCandidate(weightFirstItemMatch?.[1]) ||
      sanitizeItemCandidate(itemMatch?.[1]) ||
      sanitizeItemCandidate(standaloneWeightItemMatch?.[1]);
    if (resolvedItemName) {
      extracted.itemName = resolvedItemName;
    }

    // 7. Thông tin người gửi mặc định
    if (defaultSenderName && !extracted.senderName) {
      extracted.senderName = defaultSenderName;
    }
    if (defaultSenderPhone && !extracted.senderPhone) {
      extracted.senderPhone = defaultSenderPhone;
    }

    return extracted;
  }

  private async handleEscalation(
    dto: ChatRequestDto,
    session: ChatSessionContext,
    params: Record<string, any>,
  ): Promise<OrchestrationResult> {
    const trackingNumber = (params.trackingCode || extractTrackingCode(dto.message || '') || session.selectedCode || dto.selectedShipmentCode || '').toUpperCase();
    if (!trackingNumber) {
      return {
        toolsUsed: [], citations: [], sessionPatch: {},
        toolAugmentedContext: 'Hãy hỏi khách mã vận đơn cần CSKH hỗ trợ để chuyển yêu cầu đến đúng bưu cục. Chưa tạo phiếu.',
      };
    }
    const handover = await this.toolsService.escalateToHumanAgent({
      userId: dto.userId, trackingNumber,
      customerName: dto.userName, customerPhone: dto.userPhone,
      reason: params.reason || dto.message,
    });
    return {
      toolsUsed: ['escalateToHumanAgent()'], citations: [],
      toolAugmentedContext: handover.success
        ? `Đã lưu phiếu hỗ trợ ${handover.ticketCode} cho vận đơn ${handover.shipmentCode} và chuyển tới OPS ${handover.assignedHubName} (${handover.assignedHubCode}). Trạng thái ${handover.status}. Chuyên viên sẽ tiếp nhận theo SLA ${handover.slaLimitHours} giờ.`
        : handover.message + ' Chưa chuyển tới OPS, không thông báo đã kết nối nhân viên.',
      sessionPatch: { selectedCode: trackingNumber },
    };
  }

  private handleStorageAgingPolicy(): OrchestrationResult {
    const policy = this.toolsService.getStorageAgingPolicy();
    return {
      toolsUsed: ['getStorageAgingPolicy(Articles 18 & 28 Postal Law)'],
      toolAugmentedContext:
        `\n[QUY ĐỊNH THỜI HẠN LƯU KHO & XỬ LÝ HÀNG QUÁ HẠN / VÔ CHỦ - ${policy.legalBasis}]:\n` +
        `- Hub trung chuyển: ${policy.agingLimits.sortingHub}\n` +
        `- Bưu cục phát chờ giao lại: ${policy.agingLimits.deliveryHubPending}\n` +
        `- Bưu cục gom hàng hoàn: ${policy.agingLimits.returnHubStaging}\n` +
        `- Bưu cục trả hàng cho Shop: ${policy.agingLimits.originHubReturnHolding}\n` +
        `- Quy trình 5 bước (Điều 18 & 28 Luật Bưu chính): ${policy.overdueAndDeadLetterWorkflow.step1}; ${policy.overdueAndDeadLetterWorkflow.step2}; ${policy.overdueAndDeadLetterWorkflow.step3}; ${policy.overdueAndDeadLetterWorkflow.step4}; ${policy.overdueAndDeadLetterWorkflow.step5}\n`,
      citations: [],
      sessionPatch: {},
    };
  }

  private handleWaybillFormatPolicy(): OrchestrationResult {
    const wp = this.toolsService.getWaybillFormatPolicy();
    return {
      toolsUsed: ['getWaybillFormatPolicy(Waybill Prefix & 3-Segment Routing)'],
      toolAugmentedContext:
        `\n[QUY HOẠCH DẢI MÃ VẬN ĐƠN & MÃ ĐỊNH TUYẾN 3 ĐOẠN]:\n` +
        `- Đầu 101: ${wp.numberSeries.merchant101}\n` +
        `- Đầu 111: ${wp.numberSeries.marketplace111}\n` +
        `- Đầu 333: ${wp.numberSeries.retail333}\n` +
        `- Đầu 222: ${wp.numberSeries.return222}\n` +
        `- Định tuyến 3 đoạn: ${wp.jtRoutingComparison.threeSegmentRoutingCode}\n`,
      citations: [],
      sessionPatch: {},
    };
  }

  private async handleKnowledgeRag(question: string, session: ChatSessionContext): Promise<OrchestrationResult> {
    const rewrite = await this.queryRewriter.rewriteForRetrieval(question, session);
    const searchQuery = rewrite.rewrittenQuery;
    const toolsUsed: string[] = [];

    if (rewrite.wasRewritten) {
      toolsUsed.push(`queryRewrite(${rewrite.source}: "${searchQuery}")`);
    }

    let matches: SearchMatch[] = [];
    try {
      const embRes = await this.embeddingService.getEmbedding(searchQuery);
      const minScore = embRes.isMock ? 0.08 : 0.15;
      matches = this.vectorStore.hybridSearch(embRes.embedding, searchQuery, 5, minScore);
    } catch (err: any) {
      this.logger.warn(`RAG hybridSearch fallback (${err?.message})`);
    }

    // Fallback keyword match across loaded SOP chunks when offline embedding dimension differs from stored index
    if (matches.length === 0) {
      matches = this.keywordFallbackSearch(searchQuery, 5);
    }

    const citations: Citation[] = matches.map((m: SearchMatch) => ({
      file: m.chunk.sourceFile,
      title: m.chunk.sectionTitle,
      snippet: m.chunk.content.slice(0, 320).replace(/\n/g, ' ') + (m.chunk.content.length > 320 ? '...' : ''),
      score: Math.round(m.score * 100) / 100,
    }));

    if (citations.length > 0) {
      toolsUsed.push('hybridSearchRAG');
    }

    const ragContext = matches
      .map(
        (m: SearchMatch, i: number) =>
          `[Tài liệu ${i + 1}: ${m.chunk.sourceFile} - Mục "${m.chunk.sectionTitle}" | Score: ${m.score.toFixed(2)}]\n${m.chunk.content}`,
      )
      .join('\n\n');

    // Attach verified active shipment context so policy answers apply directly to the parcel under discussion
    let activeShipmentContext = '';
    if (session.lastShipmentSummary?.isVerified) {
      const s = session.lastShipmentSummary;
      activeShipmentContext =
        `\n[NGỮ CẢNH ĐƠN HÀNG ĐANG TRAO ĐỔI TRONG PHIÊN]:\n` +
        `- Mã vận đơn: ${s.code}\n` +
        (s.itemName ? `- Mặt hàng: ${s.itemName}\n` : '') +
        (s.statusText ? `- Trạng thái hiện tại: ${s.statusText}\n` : '') +
        (s.codAmount !== undefined ? `- Giá trị thu hộ COD: ${s.codAmount.toLocaleString('vi-VN')} VNĐ\n` : '') +
        (s.weightKg ? `- Khối lượng: ${s.weightKg} kg\n` : '') +
        (rewrite.wasRewritten ? `- Câu hỏi đã được làm rõ ngữ cảnh: ${searchQuery}\n` : '');
    }

    return {
      toolsUsed,
      toolAugmentedContext: activeShipmentContext,
      citations,
      ragQuery: ragContext,
      sessionPatch: {},
    };
  }

  private keywordFallbackSearch(queryText: string, topK = 5): SearchMatch[] {
    const chunks = this.vectorStore.getChunks();
    if (!chunks.length) return [];

    const terms = normalizeVietnamese(queryText)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && !['cho', 'cua', 'nay', 'voi', 'khi', 'duoc', 'trong', 'thi', 'sao', 'la', 'nhu', 'the', 'neu'].includes(t));
    if (!terms.length) return [];

    const scored: SearchMatch[] = [];
    for (const chunk of chunks) {
      const hay = normalizeVietnamese(`${chunk.sectionTitle} ${chunk.sourceFile} ${chunk.content}`);
      let hits = 0;
      for (const term of terms) {
        if (hay.includes(term)) hits++;
      }
      if (hits > 0) {
        scored.push({ chunk, score: Number((hits / terms.length).toFixed(3)) });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  private extractExplicitPreferredTime(message: string): string | undefined {
    const nq = normalizeVietnamese(message);
    if (nq.includes('ngay mai') || /\b(?:sang mai|chieu mai|toi mai)\b/.test(nq)) {
      if (nq.includes('sang')) return 'Sáng mai (08:30 - 11:30)';
      if (nq.includes('chieu')) return 'Chiều mai (13:30 - 17:30)';
      if (nq.includes('toi')) return 'Tối mai (18:00 - 20:30)';
      return 'Ngày mai (trong giờ hành chính)';
    }
    if (nq.includes('chieu nay') || /\bchieu\b/.test(nq)) return 'Chiều nay (13:30 - 17:30)';
    if (nq.includes('toi nay') || /\btoi\b/.test(nq)) return 'Tối nay (18:00 - 20:30)';
    if (nq.includes('sang nay')) return 'Sáng nay (08:30 - 11:30)';
    if (nq.includes('cuoi tuan') || nq.includes('thu 7') || nq.includes('chu nhat')) return 'Cuối tuần';
    const dayMatch = message.match(/(?:thứ|thu)\s*([2-7])/i);
    if (dayMatch) {
      return `Thứ ${dayMatch[1]}`;
    }
    const hourMatch = message.match(/(\d{1,2})\s*(?:h|giờ|:)\s*(\d{0,2})/i);
    if (hourMatch) {
      return `${hourMatch[1]}:${(hourMatch[2] || '00').padStart(2, '0')}`;
    }
    return undefined;
  }

  private inferPreferredTime(message: string): string {
    return this.extractExplicitPreferredTime(message) || 'Ngày mai (trong giờ hành chính)';
  }

  private toShipmentCard(trackRes: TrackingResult): ShipmentCardDto {
    return {
      code: trackRes.trackingNumber,
      status: trackRes.status,
      statusText: trackRes.statusText,
      itemName: trackRes.itemName,
      receiverCity:
        trackRes.receiverAddress ||
        [trackRes.receiverWard, trackRes.receiverDistrict, trackRes.receiverProvince].filter(Boolean).join(', ') ||
        trackRes.receiverCity,
      receiverName: trackRes.receiverName,
      codAmount: trackRes.codAmount,
      createdAt: trackRes.createdAt,
    };
  }

  private buildVerifiedTrackingContext(
    dto: ChatRequestDto,
    trackRes: TrackingResult,
    isGuest: boolean,
    accountPhone: string | undefined,
    unlockedByPhone: boolean,
  ): { context: string; card: ShipmentCardDto; actionChips: ActionChipDto[] } {
    const isOutForDelivery =
      trackRes.status === 'OUT_FOR_DELIVERY' ||
      trackRes.status === 'DELIVERING' ||
      trackRes.statusText?.toLowerCase().includes('dang phat') ||
      trackRes.statusText?.toLowerCase().includes('dang giao');

    const isSender =
      (!isGuest && !!accountPhone && phonesMatch(trackRes.senderPhone, accountPhone)) ||
      dto.senderRole === 'MERCHANT';

    const canCancel = ['CREATED', 'TASK_ASSIGNED', 'PICKUP_ASSIGNED', 'PICKING_UP', 'PENDING', 'READY_TO_SHIP'].includes(trackRes.status);

    let actionChips: ActionChipDto[];
    if (isOutForDelivery) {
      actionChips = isSender
        ? [
            { label: 'Tra cứu đơn khác', query: 'Tra cứu hành trình đơn hàng' },
            { label: 'Liên hệ bưu tá phát', query: `Tôi muốn liên hệ bưu tá phát đơn ${trackRes.trackingNumber}` },
          ]
        : [
            { label: 'Hẹn giao lại ngày mai', query: `Hôm nay tôi bận, hẹn giao lại đơn ${trackRes.trackingNumber} vào ngày mai` },
            { label: 'Giữ tại bưu cục (Tự đến lấy)', query: `Đơn ${trackRes.trackingNumber} giữ tại bưu cục phát giúp mình` },
            { label: 'Đổi người nhận hộ', query: `Đơn ${trackRes.trackingNumber} đổi người nhận sang người nhà giúp mình` },
          ];
    } else {
      actionChips = [
        ...(canCancel ? [{ label: `Hủy đơn ${trackRes.trackingNumber}`, query: `Tôi muốn hủy đơn hàng ${trackRes.trackingNumber}` }] : []),
        { label: 'Tra cứu đơn khác', query: 'Tra cứu hành trình đơn hàng' },
        { label: 'Gửi đơn hàng mới', query: 'Tôi muốn gửi hàng mới' },
      ];
    }

    let context =
      (unlockedByPhone
        ? `\n[XÁC THỰC THÀNH CÔNG SỐ ĐIỆN THOẠI NGƯỜI NHẬN - HIỂN THỊ TOÀN BỘ THÔNG TIN CHI TIẾT]:\n`
        : `\n[THÔNG TIN TRA CỨU ĐƠN HÀNG MÃ ${trackRes.trackingNumber} (ĐÃ XÁC THỰC CHÍNH CHỦ)]:\n`) +
      `- Mã vận đơn: ${trackRes.trackingNumber}\n` +
      `- Trạng thái: ${trackRes.statusText} (${trackRes.status})\n` +
      (trackRes.itemName ? `- Tên hàng hóa: ${trackRes.itemName}\n` : '') +
      (trackRes.weightKg ? `- Khối lượng: ${trackRes.weightKg} kg\n` : '') +
      (trackRes.senderName ? `- Người gửi: ${trackRes.senderName}${trackRes.senderAddress ? ` (${trackRes.senderAddress})` : ''}\n` : '') +
      (trackRes.receiverName ? `- Người nhận: ${trackRes.receiverName}\n` : '') +
      (trackRes.receiverPhone ? `- Số điện thoại người nhận: ${trackRes.receiverPhone}\n` : '') +
      (trackRes.receiverAddress ? `- Địa chỉ nhận hàng (Nơi giao đến): ${trackRes.receiverAddress}\n` : '') +
      (trackRes.destinationHubName ? `- Bưu cục phát: ${trackRes.destinationHubName}\n` : '') +
      (trackRes.codAmount !== undefined ? `- Tiền thu hộ COD: ${trackRes.codAmount.toLocaleString('vi-VN')} VNĐ\n` : '') +
      `- Vị trí hiện tại: ${trackRes.currentLocation}\n` +
      `- Ngày giờ hiện tại (lịch thật): ${formatVnCurrentDateTimeBanner()}\n` +
      `- Thời gian dự kiến giao (tính theo tuyến & lịch thật): ${trackRes.estimatedDelivery}\n` +
      `- Lịch sử vận chuyển:\n${trackRes.timeline.map((t) => `  * ${t.time}: ${t.description}`).join('\n')}\n`;

    if (isOutForDelivery) {
      context += isSender
        ? `\n[THÔNG BÁO VẬN HÀNH DÀNH CHO NGƯỜI GỬI / SHOP - ĐƠN HÀNG ĐANG ĐƯỢC BƯU TÁ PHÁT]:\n` +
          `- Bưu tá phụ trách phát: ${trackRes.courierName || 'Bưu tá tuyến'}${trackRes.courierPhone ? ` (SĐT: ${trackRes.courierPhone})` : ''}\n`
        : `\n[THÔNG BÁO VẬN HÀNH DÀNH CHO NGƯỜI NHẬN - ĐƠN HÀNG ĐANG ĐƯỢC BƯU TÁ PHÁT TẬN NƠI]:\n` +
          `- Bưu tá phụ trách phát: ${trackRes.courierName || 'Bưu tá tuyến'}${trackRes.courierPhone ? ` (SĐT: ${trackRes.courierPhone})` : ''}\n` +
          `- Lưu ý tiện ích: Nếu hôm nay anh/chị bận, có thể hẹn giao lại sang ngày mai hoặc giữ tại bưu cục miễn phí 0 VNĐ ngay tại đây.\n`;
    }

    return { context, card: this.toShipmentCard(trackRes), actionChips };
  }
}
