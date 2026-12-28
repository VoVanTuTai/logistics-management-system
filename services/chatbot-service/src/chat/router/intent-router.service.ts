import { Injectable, Logger } from '@nestjs/common';
import {
  ChatSessionContext,
  LlmToolDefinition,
  StructuredIntentName,
  StructuredIntentResult,
} from '../chat.types';
import { ChatRequestDto } from '../dto/chat-request.dto';
import {
  extractClaimCode,
  extractPhone,
  extractTrackingCode,
  normalizeCityName,
  normalizeVietnamese,
} from '../guardrails/carrier-guardrails.service';
import { LlmClientService } from '../llm/llm-client.service';

/**
 * Tool / Function definitions for LLM Structured Intent Routing (Mức 2).
 * Replaces giant brittle regex/if-else chains with semantic Function Calling over multi-turn history.
 */
const ROUTER_TOOLS: LlmToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'track_shipment',
      description:
        'Tra cứu trạng thái, vị trí, lịch sử hành trình của một mã vận đơn cụ thể, HOẶC khi người dùng cung cấp số điện thoại người nhận để mở khóa mã vận đơn đã hỏi trước đó trong hội thoại.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string', description: 'Mã vận đơn (VD: 333..., 101..., NX-77889900, SPX...)' },
          receiverPhone: { type: 'string', description: 'Số điện thoại người nhận (hoặc 4 số cuối) dùng để xác thực PII' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'follow_up_shipment',
      description:
        'Người dùng hỏi nối tiếp về đơn hàng đang nói đến trong lịch sử chat (VD: "Nó nặng bao nhiêu?", "Tiền COD bao nhiêu?", "Phí vận chuyển của đơn hàng là bao nhiêu?", "Người gửi là ai?", "Giao đến quận nào?", "Khi nào giao?", "Ai phát đơn đó?").',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string', description: 'Mã vận đơn nếu được nhắc lại, hoặc để trống để lấy từ ngữ cảnh phiên' },
          attribute: {
            type: 'string',
            enum: ['weight', 'cod', 'shippingFee', 'location', 'eta', 'sender', 'receiver', 'address', 'courier', 'timeline', 'general'],
            description: 'Thuộc tính khách đang hỏi về đơn hàng',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_user_shipments',
      description:
        'Khách hàng đã đăng nhập muốn xem danh sách các đơn hàng của họ (VD: "kiểm tra các đơn của tôi", "đơn hàng sắp nhận", "đơn tôi vừa gửi", "đơn hàng gần đây", "xem danh sách đơn"). KHÔNG dùng nếu khách hỏi chính sách chung.',
      parameters: {
        type: 'object',
        properties: {
          direction: {
            type: 'string',
            enum: ['ALL', 'SENT', 'RECEIVED'],
            description:
              'RECEIVED nếu khách hỏi cụ thể đơn sắp nhận / đơn gửi tới tôi / đơn nhận; SENT nếu khách hỏi đơn tôi gửi / vừa tạo / đã gửi; ALL nếu hỏi chung tất cả đơn hàng.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_pricing',
      description:
        'Dự toán / báo giá cước vận chuyển cho một lô hàng cụ thể (có tuyến đường hoặc cân nặng/kích thước, hoặc đang trả lời tiếp cho luồng hỏi giá).',
      parameters: {
        type: 'object',
        properties: {
          fromCity: { type: 'string', description: 'Tỉnh/thành gửi (VD: HO CHI MINH, HA NOI, DA NANG)' },
          toCity: { type: 'string', description: 'Tỉnh/thành nhận' },
          weightKg: { type: 'number', description: 'Cân nặng quy đổi ra kg' },
          lengthCm: { type: 'number' },
          widthCm: { type: 'number' },
          heightCm: { type: 'number' },
          needsClarification: { type: 'boolean', description: 'true nếu khách chỉ hỏi giá chung chung chưa nêu tuyến và cân nặng' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_return_fee',
      description: 'Hỏi hoặc tính phí chuyển hoàn / cước hoàn hàng khi giao thất bại hoặc trả hàng về cho shop.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          fromCity: { type: 'string' },
          weightKg: { type: 'number' },
          shippingFee: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_shipment',
      description:
        'Khách yêu cầu hủy đơn hàng, hoặc đang xác nhận/từ chối hủy đơn trong bước HITL trước đó (VD: "hủy đơn đó đi", "đồng ý hủy", "thôi giữ lại đừng hủy").',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          confirmed: { type: 'boolean', description: 'true nếu khách xác nhận đồng ý hủy sau khi hệ thống hỏi lại' },
          keepOrder: { type: 'boolean', description: 'true nếu khách đổi ý muốn giữ lại đơn, không hủy nữa' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'change_delivery_address',
      description: 'Khách yêu cầu đổi địa chỉ giao hàng hoặc đang xác nhận đổi địa chỉ trong bước HITL.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          newAddress: { type: 'string', description: 'Địa chỉ giao hàng mới chi tiết' },
          confirmed: { type: 'boolean', description: 'true nếu khách xác nhận thay đổi sau bước HITL' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'change_consignee',
      description: 'Khách yêu cầu đổi người nhận hàng hộ / đổi SĐT người nhận tại cùng địa chỉ giao hàng.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          newReceiverName: { type: 'string' },
          newReceiverPhone: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_redelivery',
      description:
        'Khách hẹn lại lịch/khung giờ/ngày giao hàng, báo bận/cuộc gọi nhỡ muốn bưu tá giao lại, hoặc đang xác nhận / đổi giờ / hủy yêu cầu hẹn giao lại trong bước HITL.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          preferredTime: { type: 'string', description: 'Thời gian khách hẹn nhận lại (VD: Ngày mai, Sáng mai, 14:00 Chiều nay...)' },
          confirmed: { type: 'boolean', description: 'true CHỈ KHI khách xác nhận đồng ý chốt lịch hẹn giao lại sau khi hệ thống đã hỏi xác nhận ở lượt trước' },
          cancelled: { type: 'boolean', description: 'true nếu khách hủy yêu cầu hẹn giao lại / giữ lịch cũ' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hold_at_hub',
      description: 'Khách muốn giữ hàng tại bưu cục phát (PUDO) để tự ghé qua quầy nhận hàng.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          pickupTime: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'audit_delivery_attempt',
      description: 'Kiểm toán cuộc gọi/GPS của shipper chống bắn trạng thái ma, hoặc hỏi chính sách chống shipper gian lận cuộc gọi.',
      parameters: {
        type: 'object',
        properties: {
          trackingCode: { type: 'string' },
          isPolicyQuestion: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'track_claim',
      description:
        'Tra cứu hồ sơ khiếu nại đã có (CLM-...), HOẶC khi khách muốn mở biểu mẫu / tạo phiếu khiếu nại (VD: "khiếu nại", "tôi muốn khiếu nại", "tạo khiếu nại", "mở form khiếu nại", "khiếu nại đơn 333...", "hàng bị vỡ muốn đền bù"). TUYỆT ĐỐI KHÔNG dùng khi khách chỉ hỏi về quy trình, thủ tục, thời gian giải quyết khiếu nại ("bao giờ xong", "mất bao lâu", "khiếu nại giải quyết thế nào" -> dùng answer_policy_rag) hoặc câu nói xã giao, cảm ơn ("cảm ơn", "ok" -> dùng greeting).',
      parameters: {
        type: 'object',
        properties: {
          claimCode: { type: 'string', description: 'Mã phiếu khiếu nại (CLM-...)' },
          trackingCode: { type: 'string', description: 'Mã vận đơn bị hư hỏng/thất lạc/cần khiếu nại' },
          isDamageReport: { type: 'boolean', description: 'true nếu khách yêu cầu mở phiếu khiếu nại hoặc báo cáo sự cố' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_order_flow',
      description:
        'DÙNG khi người dùng muốn mở form đặt đơn hàng, HOẶC nhắn trực tiếp thông tin giao/nhận hàng (tên/SĐT người nhận, địa chỉ lấy/giao, tên hàng, cân nặng, COD, ghi chú...) để AI điền sẵn vào biểu mẫu tạo đơn — kể cả khi không nói nguyên văn "tạo đơn" hoặc đang ở bước bổ sung thông tin cho form tạo đơn. KHÔNG dùng cho câu xã giao ("ok", "cảm ơn", "dạ vâng"), câu hỏi cước giá ("bao nhiêu tiền", "tính cước", "báo giá" -> dùng calculate_pricing), hỏi thời gian vận chuyển / quy định ("mất bao lâu", "quy trình" -> dùng answer_policy_rag), hay tra cứu vận đơn.',
      parameters: {
        type: 'object',
        properties: {
          stepAction: {
            type: 'string',
            enum: ['OPEN_FORM', 'INQUIRY', 'CANCEL_FORM'],
            description: 'OPEN_FORM nếu khách muốn tạo/giao đơn hoặc cung cấp ít nhất 1 thông tin giao nhận hàng; INQUIRY nếu chỉ hỏi chung cách tạo đơn; CANCEL_FORM nếu hủy form',
          },
          senderName: { type: 'string', description: 'Tên người gửi (nếu khách có nêu)' },
          senderPhone: { type: 'string', description: 'SĐT người gửi (nếu khách có nêu)' },
          senderAddress: { type: 'string', description: 'Số nhà, tên đường nơi lấy hàng' },
          senderWard: { type: 'string', description: 'Phường/Xã/Thị trấn nơi lấy hàng' },
          senderDistrict: { type: 'string', description: 'Quận/Huyện/TP thuộc tỉnh nơi lấy hàng' },
          senderCity: { type: 'string', description: 'Tỉnh/Thành phố nơi lấy hàng' },
          receiverName: { type: 'string', description: 'Họ tên người nhận hàng' },
          receiverPhone: { type: 'string', description: 'Số điện thoại người nhận hàng' },
          receiverAddress: { type: 'string', description: 'Số nhà, tên đường nơi giao hàng' },
          receiverWard: { type: 'string', description: 'Phường/Xã/Thị trấn nơi giao hàng' },
          receiverDistrict: { type: 'string', description: 'Quận/Huyện/TP thuộc tỉnh nơi giao hàng' },
          receiverCity: { type: 'string', description: 'Tỉnh/Thành phố nơi giao hàng' },
          itemName: { type: 'string', description: 'Tên hàng hóa / bưu phẩm (VD: 2 đôi giày, Laptop Dell)' },
          weightKg: { type: 'number', description: 'Khối lượng quy đổi ra kg (500g -> 0.5)' },
          lengthCm: { type: 'number', description: 'Chiều dài cm' },
          widthCm: { type: 'number', description: 'Chiều rộng cm' },
          heightCm: { type: 'number', description: 'Chiều cao cm' },
          codAmount: { type: 'number', description: 'Tiền thu hộ COD bằng VNĐ (500k -> 500000, 1tr2 -> 1200000)' },
          payer: { type: 'string', enum: ['SENDER', 'RECEIVER'], description: 'SENDER nếu người gửi trả/bao ship/freeship; RECEIVER nếu người nhận trả' },
          notes: { type: 'string', description: 'Ghi chú giao hàng (VD: hàng dễ vỡ, giao giờ hành chính, cho xem hàng)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'escalate_to_human',
      description: 'Khách yêu cầu gặp nhân viên thật / CSKH / tổng đài viên / khiếu nại khẩn cấp.',
      parameters: {
        type: 'object',
        properties: { reason: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'storage_aging_policy',
      description: 'Hỏi quy định thời hạn lưu kho miễn phí, phí lưu kho, hoặc xử lý hàng tồn kho quá hạn / vô chủ.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'waybill_format_policy',
      description: 'Hỏi quy chuẩn cấu trúc dải mã vận đơn và mã định tuyến 3 đoạn.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'user_identity',
      description: 'Khách hỏi thông tin tài khoản hiện tại của chính họ ("tôi là ai", "tên tôi là gì", "kiểm tra tài khoản").',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'greeting',
      description:
        'Câu chào hỏi xã giao, cảm ơn, xác nhận hoặc kết thúc hội thoại ngắn gọn (VD: "xin chào", "hello", "em ơi", "cảm ơn em", "cảm ơn bạn", "thanks", "ok em", "ok bạn", "dạ vâng", "được rồi", "tôi hiểu rồi", "mình ở Hà Nội nhé", "vâng em") không kèm yêu cầu mở form hoặc tính năng mới.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'out_of_domain',
      description: 'Câu hỏi hoàn toàn ngoài lĩnh vực bưu chính/logistics (chứng khoán, crypto, nấu ăn, thời tiết, bóng đá, chính trị...).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'answer_policy_rag',
      description:
        'Mọi câu hỏi về chính sách chung, SOP đóng gói, phân loại 5 nhóm mặt hàng, quy định COD, chính sách bảo hiểm và hạn mức bồi thường hàng hư hỏng/mất mát, cước nấc cơ sở chung, hạ tầng giao thông, câu hỏi tham khảo cách tra cứu đơn hàng.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
        },
      },
    },
  },
];

const TOOL_NAME_TO_INTENT: Record<string, StructuredIntentName> = {
  track_shipment: 'TRACK_SHIPMENT',
  follow_up_shipment: 'FOLLOW_UP_SHIPMENT',
  list_user_shipments: 'LIST_USER_SHIPMENTS',
  calculate_pricing: 'CALCULATE_PRICING',
  calculate_return_fee: 'RETURN_FEE',
  cancel_shipment: 'CANCEL_SHIPMENT',
  change_delivery_address: 'CHANGE_ADDRESS',
  change_consignee: 'CHANGE_CONSIGNEE',
  schedule_redelivery: 'SCHEDULE_REDELIVERY',
  hold_at_hub: 'HOLD_AT_HUB',
  audit_delivery_attempt: 'AUDIT_DELIVERY_ATTEMPT',
  track_claim: 'TRACK_CLAIM',
  create_order_flow: 'CREATE_ORDER',
  escalate_to_human: 'ESCALATE_HUMAN',
  storage_aging_policy: 'STORAGE_AGING_POLICY',
  waybill_format_policy: 'WAYBILL_FORMAT_POLICY',
  user_identity: 'USER_IDENTITY',
  greeting: 'GREETING',
  out_of_domain: 'OUT_OF_DOMAIN',
  answer_policy_rag: 'KNOWLEDGE_RAG',
};

/**
 * Semantic Intent Router powered by LLM Function Calling over full multi-turn conversation history,
 * with clean deterministic fallback for key-free / offline execution.
 */
@Injectable()
export class IntentRouterService {
  private readonly logger = new Logger(IntentRouterService.name);

  constructor(private readonly llmClient: LlmClientService) {}

  async route(dto: ChatRequestDto, session: ChatSessionContext): Promise<StructuredIntentResult> {
    // 1. Explicit UI action buttons always bypass LLM routing for 0ms precision
    if (
      dto.action === 'OPEN_ORDER_FORM' ||
      dto.action === 'SUBMIT_ORDER_FORM' ||
      dto.action === 'CONFIRM_ORDER' ||
      dto.action === 'CONFIRM_ORDER_PAYMENT' ||
      dto.action === 'CANCEL_ORDER'
    ) {
      return {
        intent: 'CREATE_ORDER',
        confidence: 1.0,
        params: { uiAction: dto.action },
        source: 'explicit-action',
      };
    }

    if (dto.action === 'OPEN_CLAIM_FORM' || dto.action === 'SUBMIT_CLAIM_TICKET') {
      const explicitCode = extractTrackingCode(dto.message || '');
      return {
        intent: 'TRACK_CLAIM',
        confidence: 1.0,
        params: {
          action: dto.action,
          claimData: dto.claimData,
          trackingCode:
            dto.claimData?.shipmentCode ||
            explicitCode ||
            session.selectedCode ||
            dto.selectedShipmentCode,
        },
        source: 'explicit-action',
      };
    }

    if (dto.action === 'CONFIRM_REDELIVERY' || dto.action === 'CANCEL_REDELIVERY') {
      const explicitCode = extractTrackingCode(dto.message || '');
      return {
        intent: 'SCHEDULE_REDELIVERY',
        confidence: 1.0,
        params: {
          action: dto.action,
          confirmed: dto.action === 'CONFIRM_REDELIVERY',
          cancelled: dto.action === 'CANCEL_REDELIVERY',
          trackingCode:
            dto.redeliveryData?.trackingCode ||
            explicitCode ||
            session.selectedCode ||
            dto.selectedShipmentCode,
          selectedDate: dto.redeliveryData?.selectedDate || session.pendingData?.selectedDate,
          timeSlot: dto.redeliveryData?.timeSlot || session.pendingData?.timeSlot,
          preferredTime: dto.redeliveryData?.preferredTime || session.pendingData?.preferredTime,
          redeliveryData: dto.redeliveryData,
        },
        source: 'explicit-action',
      };
    }

    const question = (dto.message || '').trim();
    const extractedCode = extractTrackingCode(question);
    const extractedPhone = dto.receiverPhone || extractPhone(question);
    const extractedClaim = extractClaimCode(question);

    // 2. Pending HITL confirmation / multi-turn slot continuation fast check before calling router
    const normalizedQ = normalizeVietnamese(question);
    const isShortConfirmation =
      normalizedQ.length <= 60 &&
      /\b(?:dong y|xac nhan|chac chan|ok huy|huy di|tien hanh huy|co huy|doi di|ok doi|chot)\b/i.test(normalizedQ);
    const isKeepOrder =
      normalizedQ.length <= 80 &&
      (/\b(?:khong huy|dung huy|thoi huy|giu lai|khong muon huy)\b/i.test(normalizedQ) ||
        (session.pendingIntent === 'CANCEL' && /\b(?:khong|thoi|huy yeu cau)\b/i.test(normalizedQ)));

    if (session.pendingIntent === 'CREATE_ORDER' && session.pendingOrderPayment) {
      const isCancelPayment =
        normalizedQ.length <= 80 &&
        /\b(?:huy thanh toan|huy tao don|khong tao nua|thoi khong tao|khong gui nua|huy don)\b/i.test(normalizedQ);
      if (isCancelPayment) {
        return {
          intent: 'CREATE_ORDER',
          confidence: 0.99,
          params: { stepAction: 'CANCEL_FORM' },
          source: 'deterministic-fallback',
        };
      }
      const isResendQr =
        normalizedQ.length <= 90 &&
        /\b(?:gui lai ma qr|xem lai ma qr|gui ma qr|ma qr thanh toan|qr thanh toan|hien thi ma qr)\b/i.test(normalizedQ);
      if (isResendQr) {
        return {
          intent: 'CREATE_ORDER',
          confidence: 0.99,
          params: { stepAction: 'RESEND_PAYMENT_QR' },
          source: 'deterministic-fallback',
        };
      }
      const isConfirmPaid =
        normalizedQ.length <= 100 &&
        /\b(?:da thanh toan|da chuyen khoan|chuyen khoan roi|thanh toan roi|thanh toan xong|chuyen tien roi|da ck|xac nhan thanh toan|toi da thanh toan)\b/i.test(
          normalizedQ,
        );
      if (isConfirmPaid) {
        return {
          intent: 'CREATE_ORDER',
          confidence: 0.99,
          params: { stepAction: 'CONFIRM_PAYMENT' },
          source: 'deterministic-fallback',
        };
      }
    }

    if (session.pendingIntent === 'CREATE_ORDER' && session.pendingOrderData && !session.pendingOrderPayment) {
      const isCancelCreate =
        normalizedQ.length <= 80 &&
        /\b(?:huy tao don|khong tao nua|thoi khong tao|huy don)\b/i.test(normalizedQ);
      if (isCancelCreate) {
        return {
          intent: 'CREATE_ORDER',
          confidence: 0.99,
          params: { stepAction: 'CANCEL_FORM' },
          source: 'deterministic-fallback',
        };
      }
      const isConfirmCreate =
        normalizedQ.length <= 100 &&
        /\b(?:xac nhan tao don|dong y tao don|xac nhan va lay ma qr|lay ma qr thanh toan|thanh toan qr|xac nhan don)\b/i.test(
          normalizedQ,
        );
      if (isConfirmCreate) {
        return {
          intent: 'CREATE_ORDER',
          confidence: 0.99,
          params: { stepAction: 'CONFIRM_ORDER' },
          source: 'deterministic-fallback',
        };
      }
    }

    if (session.pendingIntent === 'CANCEL' && (isShortConfirmation || isKeepOrder)) {
      return {
        intent: 'CANCEL_SHIPMENT',
        confidence: 0.99,
        params: {
          trackingCode: extractedCode || session.selectedCode,
          confirmed: isShortConfirmation && !isKeepOrder,
          keepOrder: isKeepOrder,
        },
        source: 'deterministic-fallback',
      };
    }

    if (session.pendingIntent === 'CHANGE_ADDRESS' && isShortConfirmation) {
      return {
        intent: 'CHANGE_ADDRESS',
        confidence: 0.99,
        params: {
          trackingCode: extractedCode || session.selectedCode,
          newAddress: session.pendingData?.newAddress,
          confirmed: true,
        },
        source: 'deterministic-fallback',
      };
    }

    if (session.pendingIntent === 'REDELIVERY') {
      const isRedeliveryCancel =
        normalizedQ.length <= 80 &&
        /\b(?:huy hen|huy yeu cau|khong hen|dung hen|thoi hen|giu lich cu|khong doi lich|huy giao lai|thoi khong|khong can nua)\b/i.test(normalizedQ);
      const isRedeliveryConfirm =
        !isRedeliveryCancel &&
        normalizedQ.length <= 90 &&
        /\b(?:xac nhan hen|dong y hen|xac nhan giao lai|dong y giao lai|dong y|xac nhan|chac chan|ok hen|hen di|chot lich|chot|duoc roi|ok|dong y nhe|xac nhan nhe)\b/i.test(
          normalizedQ,
        );
      if (isRedeliveryCancel) {
        return {
          intent: 'SCHEDULE_REDELIVERY',
          confidence: 0.99,
          params: {
            trackingCode: extractedCode || session.selectedCode,
            cancelled: true,
          },
          source: 'deterministic-fallback',
        };
      }
      if (isRedeliveryConfirm) {
        return {
          intent: 'SCHEDULE_REDELIVERY',
          confidence: 0.99,
          params: {
            trackingCode: extractedCode || session.selectedCode,
            preferredTime: session.pendingData?.preferredTime,
            confirmed: true,
          },
          source: 'deterministic-fallback',
        };
      }
      const isRedeliveryTimeOrCodeUpdate =
        Boolean(extractedCode) ||
        /\b(?:doi gio|doi khung gio|doi lich|sang mai|chieu mai|ngay mai|chieu nay|toi nay|cuoi tuan|thu \d|chu nhat|\d{1,2}\s*(?:h|gio|:))\b/i.test(
          normalizedQ,
        );
      if (isRedeliveryTimeOrCodeUpdate) {
        return {
          intent: 'SCHEDULE_REDELIVERY',
          confidence: 0.98,
          params: {
            trackingCode: extractedCode || session.selectedCode,
            confirmed: false,
            changeTimeOnly:
              /\b(?:doi gio|doi khung gio|khung gio khac)\b/i.test(normalizedQ) &&
              !/\b(?:sang|chieu|toi|ngay mai|cuoi tuan|thu \d|chu nhat|\d{1,2}\s*(?:h|gio|:))\b/i.test(normalizedQ),
          },
          source: 'deterministic-fallback',
        };
      }
    }

    // Explicit complaint form opening fast-path (prevents LLM router from misrouting "khiếu nại" to policy text)
    const isTicketListQuery =
      !/\b(?:tao|lap|mo|gui)\b/i.test(normalizedQ) &&
      /\b(?:kiem tra phieu|danh sach phieu|cac phieu|phieu khieu nai cua toi|khieu nai cua toi|trang thai khieu nai|trang thai phieu|cac phieu da tao|danh sach khieu nai)\b/i.test(
        normalizedQ,
      );
    const isClaimPolicyOrTimeline =
      /\b(?:chinh sach|quy dinh|quy trinh|thu tuc|bao gio|bao lau|khi nao|mat bao lau|thoi gian|thoi han|nhu the nao|bao nhieu ngay|bao lau xong|sau khi|thi sao|dieu 25|luat buu chinh)\b/i.test(
        normalizedQ,
      );
    const isExplicitComplaintOpen =
      !extractedClaim &&
      !isTicketListQuery &&
      !isClaimPolicyOrTimeline &&
      (/^(?:khieu nai|toi muon khieu nai|muon khieu nai|minh muon khieu nai|em muon khieu nai|cho minh khieu nai|can khieu nai|tao khieu nai|lap khieu nai|gui khieu nai|bao su co)$/i.test(
        normalizedQ.trim(),
      ) ||
        /\b(?:mo form khieu nai|mo bieu mau khieu nai|tao phieu khieu nai|lap phieu khieu nai|tao khieu nai|lap khieu nai|khieu nai ngay|gui khieu nai|toi muon khieu nai|minh muon khieu nai|em muon khieu nai|muon khieu nai|can khieu nai|yeu cau khieu nai|yeu cau den bu|khieu nai don|khieu nai van don|khieu nai hang|khieu nai buu kien|khieu nai shipper|khieu nai cod)\b/i.test(
          normalizedQ,
        ));

    if (isExplicitComplaintOpen) {
      return {
        intent: 'TRACK_CLAIM',
        confidence: 1.0,
        params: {
          action: 'OPEN_CLAIM_FORM',
          isDamageReport: true,
          trackingCode: extractedCode || session.selectedCode || dto.selectedShipmentCode,
        },
        source: 'deterministic-fallback',
      };
    }

    if (
      session.pendingIntent === 'CLAIM' &&
      !extractedClaim &&
      !isTicketListQuery &&
      !isClaimPolicyOrTimeline &&
      normalizedQ.length <= 60 &&
      /^(?:co|vang|da|da vang|dong y|xac nhan|mo di|mo form|mo form di|mo bieu mau|mo bieu mau di|mo giup toi|mo giup em|mo giup minh|tao di|ok mo di|ok mo form|duoc mo di|co mo form)$/i.test(
        normalizedQ.trim(),
      )
    ) {
      return {
        intent: 'TRACK_CLAIM',
        confidence: 1.0,
        params: {
          action: 'OPEN_CLAIM_FORM',
          isDamageReport: true,
          trackingCode: extractedCode || session.selectedCode || dto.selectedShipmentCode,
        },
        source: 'deterministic-fallback',
      };
    }

    if (
      (/\b(?:tao don|len don|dat don|ship don)\b/i.test(normalizedQ) ||
        /\b(?:giao cho|gui cho|ship cho|giao toi)\b/i.test(normalizedQ)) &&
      (/\b(?:nguoi gui|nguoi nhan)\b/i.test(normalizedQ) ||
        Boolean(extractedPhone && !extractedCode)) &&
      !/\b(?:huong dan|quy dinh|chinh sach|bao gia|uoc tinh|du toan|bao nhieu|nhieu tien|tinh cuoc)\b/i.test(normalizedQ)
    ) {
      return { intent: 'CREATE_ORDER', confidence: 1, params: { stepAction: 'OPEN_FORM' }, source: 'deterministic-fallback' };
    }

    if (session.pendingIntent === 'CLAIM' && extractedCode) {
      return { intent: 'TRACK_CLAIM', confidence: 1, params: { trackingCode: extractedCode, action: 'OPEN_CLAIM_FORM' }, source: 'deterministic-fallback' };
    }

    const shipmentCode = extractedCode || session.selectedCode || dto.selectedShipmentCode;
    if (
      shipmentCode &&
      /\b(?:phi van chuyen|phi ship|cuoc van chuyen|cuoc phi|tien ship|shipping fee)\b/i.test(normalizedQ) &&
      /\b(?:don|van don|no|nay|do)\b/i.test(normalizedQ) &&
      !/\b(?:uoc tinh|du toan|bao gia|chinh sach|quy dinh|neu|tao don|don moi|phi hoan)\b/i.test(normalizedQ)
    ) {
      return {
        intent: 'FOLLOW_UP_SHIPMENT', confidence: 1,
        params: { trackingCode: shipmentCode, attribute: 'shippingFee' },
        source: 'deterministic-fallback',
      };
    }

    // 3. LLM Native Function Calling / Structured Router with Full History
    if (this.llmClient.hasAnyLlmKey()) {
      const sessionHint = [
        `selectedCode=${session.selectedCode || dto.selectedShipmentCode || 'NONE'}`,
        `receiverPhone=${session.receiverPhone || dto.receiverPhone || 'NONE'}`,
        `pendingIntent=${session.pendingIntent || 'NONE'}`,
        `senderRole=${dto.senderRole || 'GUEST'}`,
        `userId=${dto.userId || 'GUEST'}`,
        session.pendingData ? `pendingData=${JSON.stringify(session.pendingData)}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const routerSystemPrompt =
        `Bạn là Intent Router thông minh của Nexus Logistics. Hãy chọn CHÍNH XÁC 1 function tool phù hợp nhất với ý định thực sự của người dùng dựa trên TOÀN BỘ LỊCH SỬ HỘI THOẠI.\n` +
        `Ngữ cảnh phiên hiện tại: [${sessionHint}]\n` +
        `Nguyên tắc chọn tool:\n` +
        `1. Nếu khách hỏi nối tiếp thông số đơn đang nói ("nó nặng bao nhiêu", "của ai", "khi nào giao", "đến đâu rồi") và đã có selectedCode -> gọi follow_up_shipment.\n` +
        `2. Nếu khách hỏi giả định hoặc chính sách nối tiếp gắn với đơn hàng ("thế nếu vỡ thì sao?", "lỡ bom hàng mất phí không?", "bồi thường thế nào?") -> gọi answer_policy_rag (hệ thống sẽ tự viết lại câu hỏi kèm ngữ cảnh đơn).\n` +
        `3. Nếu trước đó bot vừa yêu cầu SĐT người nhận cho đơn selectedCode và giờ khách gửi SĐT -> gọi track_shipment với trackingCode=selectedCode và receiverPhone.\n` +
        `4. Nếu khách hỏi chính sách chung (COD có mất phí không, chính sách bồi thường hàng vỡ, cách tra cứu đơn hàng cho khách vãng lai...) -> gọi answer_policy_rag.\n` +
        `5. Nếu khách viết sai chính tả, nói lóng, đảo ngữ ("ship giùm tui 3 kí từ sg ra huế nhiu xèng") -> bóc tham số vào calculate_pricing; nếu đang pendingIntent=PRICING thì gộp thêm thông tin mới.\n` +
        `6. Nếu khách yêu cầu hủy đơn lần đầu chưa xác nhận rõ -> confirmed=false.\n` +
        `7. ĐẶC BIỆT LƯU Ý VỀ create_order_flow: Gọi create_order_flow (stepAction="OPEN_FORM") khi khách muốn mở form đặt đơn HOẶC nhắn thông tin giao nhận hàng (tên/SĐT người nhận, địa chỉ giao/lấy, tên hàng, cân nặng, COD...) để điền vào đơn hàng — đồng thời BÓC TÁCH ĐẦY ĐỦ tất cả trường thông tin có trong tin nhắn (receiverName, receiverPhone, receiverAddress, receiverWard, receiverDistrict, receiverCity, sender..., itemName, weightKg, codAmount, payer, notes). Nếu đang pendingIntent=CREATE_ORDER và khách bổ sung thêm/sửa thông tin giao nhận -> tiếp tục gọi create_order_flow (stepAction="OPEN_FORM") kèm các trường mới.\n` +
        `- NẾU KHÁCH HỎI CƯỚC CỦA ĐƠN ĐÃ CÓ ("phí vận chuyển của đơn hàng", "đơn đó phí ship bao nhiêu") -> gọi follow_up_shipment với attribute=shippingFee. calculate_pricing chỉ dùng dự toán lô hàng mới.\n` +
        `- NẾU KHÁCH HỎI GIÁ/CƯỚC ("bao nhiêu tiền", "hết bao nhiêu", "tính cước", "cước gửi", "giá ship") -> BẮT BUỘC gọi calculate_pricing, KHÔNG được gọi create_order_flow!\n` +
        `- NẾU KHÁCH HỎI CHÍNH SÁCH/HƯỚNG DẪN/THỜI GIAN ("làm sao để tạo đơn", "quy định", "hàng cồng kềnh có nhận không", "giao mất mấy ngày") -> BẮT BUỘC gọi answer_policy_rag!\n` +
        `- NẾU KHÁCH TRA CỨU ĐƠN / SỬA ĐƠN ĐÃ CÓ / KHIẾU NẠI -> KHÔNG được gọi create_order_flow!\n` +
        `8. ĐẶC BIỆT VỀ CÂU NÓI XÃ GIAO / CẢM ƠN / XÁC NHẬN ("cảm ơn", "cảm ơn em", "ok em", "ok bạn", "dạ vâng", "được rồi", "tôi hiểu rồi", "mình biết rồi"): BẮT BUỘC gọi greeting. TUYỆT ĐỐI KHÔNG gọi create_order_flow hay track_claim dù trong ngữ cảnh phiên có pendingIntent hay selectedCode!\n` +
        `9. ĐẶC BIỆT VỀ KHIẾU NẠI / BỒI THƯỜNG: Gọi track_claim (isDamageReport=true) khi khách muốn khiếu nại, mở form khiếu nại, báo sự cố hàng vỡ/thất lạc/sai COD, hoặc tra cứu mã CLM-... CHỈ gọi answer_policy_rag khi khách hỏi về chính sách chung, quy trình, hoặc thời gian giải quyết ("bao giờ xong", "mất bao lâu", "thời hạn bồi thường").\n` +
        `10. BẢO MẬT PII TOKEN VAULT: Các thông tin cá nhân trong tin nhắn có thể đã được ẩn danh thành token dạng [PERSON_1], [PHONE_1], [ADDR_1], [EMAIL_1], [ID_1]... Khi điền tham số tool (ví dụ create_order_flow, track_shipment), HÃY GIỮ NGUYÊN CHÍNH XÁC các token này vào đúng trường tương ứng (VD: senderName="[PERSON_1]", senderPhone="[PHONE_1]", senderAddress="[ADDR_1]", receiverName="[PERSON_2]", receiverPhone="[PHONE_2]", receiverAddress="[ADDR_2]"). Tuyệt đối không sửa đổi, xóa ngoặc vuông hay tự bịa số thay cho token — hệ thống nội bộ sẽ giải mã an toàn trong RAM.`;

      const decision = await this.llmClient.callToolRouter(
        routerSystemPrompt,
        question,
        session.history,
        ROUTER_TOOLS,
      );

      if (decision && TOOL_NAME_TO_INTENT[decision.toolName]) {
        const mappedIntent = TOOL_NAME_TO_INTENT[decision.toolName];
        const params = { ...decision.args };

        // Enrich with deterministic regex safety-nets for IDs & phones so LLM never hallucinates a tracking code digit
        if (extractedCode && !params.trackingCode) params.trackingCode = extractedCode;
        if (extractedPhone && !params.receiverPhone && mappedIntent === 'TRACK_SHIPMENT') {
          params.receiverPhone = extractedPhone;
        }
        if (extractedClaim && !params.claimCode) params.claimCode = extractedClaim;
        if (params.fromCity) params.fromCity = normalizeCityName(String(params.fromCity));
        if (params.toCity) params.toCity = normalizeCityName(String(params.toCity));

        this.logger.log(
          `LLM Router [${decision.provider}:${decision.modelUsed}] -> ${mappedIntent} ${JSON.stringify(params)}`,
        );

        return {
          intent: mappedIntent,
          confidence: 0.95,
          params,
          source: 'llm-tool-calling',
        };
      }
    }

    // 4. Graceful Deterministic Fallback (when offline / no LLM keys / router timeout)
    return this.fallbackDeterministicRoute(dto, session);
  }

  /**
   * Compact fallback intent detector when no LLM key is configured or provider times out.
   */
  fallbackDeterministicRoute(dto: ChatRequestDto, session: ChatSessionContext): StructuredIntentResult {
    const q = (dto.message || '').trim();
    const nq = normalizeVietnamese(q);
    const trackingCode = extractTrackingCode(q);
    const phone = dto.receiverPhone || extractPhone(q);
    const claimCode = extractClaimCode(q);

    const wrap = (intent: StructuredIntentName, params: Record<string, any> = {}): StructuredIntentResult => ({
      intent,
      confidence: 0.75,
      params,
      source: 'deterministic-fallback',
    });

    if (/\b(?:chung khoan|vn-index|gia vang|co phieu|bitcoin|crypto|thoi tiet|bong da|chinh tri|pho bo|nau an|cong thuc nau)\b/i.test(nq)) {
      return wrap('OUT_OF_DOMAIN');
    }

    if (
      /^(?:xin chao|chao|chao em|chao shop|hi|hello|hey|alo|good morning|good afternoon|chao ad|chao buu cuc|cam on|cam on em|cam on ban|cam on shop|thanks|thank you|ok|ok em|ok ban|ok shop|da vang|vang em|duoc roi|toi hieu roi|uh|um|da|vang|tuyet voi|da cam on)(?:\s+.*)?$/i.test(
        nq,
      ) &&
      nq.length <= 60
    ) {
      return wrap('GREETING');
    }

    if (/\b(?:toi la ai|ten toi la gi|thong tin tai khoan|tai khoan cua toi|ho so cua toi|profile cua toi|dang nhap chua|toi dang dang nhap)\b/i.test(nq) && !nq.includes('huy')) {
      return wrap('USER_IDENTITY');
    }

    if (/\b(?:gap nhan vien|nhan vien that|tu van vien|nguoi that|tong dai|chuyen cho nhan vien|ho tro truc tiep)\b/i.test(nq)) {
      return wrap('ESCALATE_HUMAN');
    }

    if (/\b(?:khong huy|dung huy|thoi huy|giu lai|khong muon huy)\b/i.test(nq)) {
      return wrap('CANCEL_SHIPMENT', { keepOrder: true, trackingCode: trackingCode || session.selectedCode });
    }

    if (/\b(?:huy don|huy van don|khong gui nua|cancel order|huy giup|muon huy|huy don hang|huy ma)\b/i.test(nq) || (session.pendingIntent === 'CANCEL' && /\b(?:dong y|xac nhan|huy di)\b/i.test(nq))) {
      return wrap('CANCEL_SHIPMENT', {
        trackingCode: trackingCode || session.selectedCode,
        confirmed: /\b(?:dong y|xac nhan|chac chan|ok huy|huy di)\b/i.test(nq),
      });
    }

    if (/\b(?:doi nguoi nhan|nhan ho|uy quyen nhan|chuyen nguoi nhan|thay nguoi nhan|nho.*nhan ho)\b/i.test(nq) && !nq.includes('cod')) {
      return wrap('CHANGE_CONSIGNEE', {
        trackingCode: trackingCode || session.selectedCode,
        newReceiverPhone: phone,
      });
    }

    if (/\b(?:doi dia chi|chuyen dia chi|sua dia chi|giao sang dia chi|giao qua dia chi|cap nhat dia chi|thay doi dia chi)\b/i.test(nq) || session.pendingIntent === 'CHANGE_ADDRESS') {
      return wrap('CHANGE_ADDRESS', {
        trackingCode: trackingCode || session.selectedCode,
        confirmed: /\b(?:dong y|xac nhan)\b/i.test(nq),
      });
    }

    if (/\b(?:giu tai buu cuc|ra buu cuc lay|tu den lay|ghe buu cuc|pudo|hold at hub|tu qua buu cuc)\b/i.test(nq) || (nq.includes('gui tai quầy') || nq.includes('gui tai quay'))) {
      return wrap('HOLD_AT_HUB', { trackingCode: trackingCode || session.selectedCode });
    }

    if (/\b(?:ban trang thai ma|kiem toan cuoc goi|chong gia mao|audit|khong lien lac duoc|shipper bao khong nghe)\b/i.test(nq)) {
      return wrap('AUDIT_DELIVERY_ATTEMPT', {
        trackingCode: trackingCode || session.selectedCode,
        isPolicyQuestion: !trackingCode && (nq.includes('quy chuan') || nq.includes('lam sao') || nq.includes('nhu the nao')),
      });
    }

    if (/\b(?:hen giao lai|giao lai|ngay mai giao|chieu giao|doi lich giao|cuoc goi nho|goi nho|luc nay ban|hop khong nghe|goi lai giao|doi gio hen|doi khung gio)\b/i.test(nq)) {
      return wrap('SCHEDULE_REDELIVERY', {
        trackingCode: trackingCode || session.selectedCode,
        confirmed: false,
      });
    }

    if (!/\b(?:tao|lap|mo|gui)\b/i.test(nq) && /\b(?:phieu khieu nai|khieu nai cua toi|kiem tra phieu|cac phieu da tao|trang thai phieu|danh sach khieu nai)\b/i.test(nq)) {
      return wrap('TRACK_CLAIM', { isQueryUserTickets: true, trackingCode: trackingCode || session.selectedCode });
    }

    if (
      claimCode ||
      (trackingCode && /\b(?:gap van de|gap su co|co su co|bi su co)\b/i.test(nq)) ||
      /\b(?:ho so boi thuong|tien do boi thuong|clm-|vo nat|be vo|mop meo|hu hong|thieu hang|mat hang|lap ho so boi thuong|bi vo|bi be|bi hong|bi mop|nut vo|den bu|boi thuong|khieu nai|khieu nai buu cuc|hang bi vo|don bi vo|toan bo bi vo|can den bu|muon den bu|yeu cau den bu)\b/i.test(
        nq,
      )
    ) {
      const isTimelineOrProcedure =
        /\b(?:bao gio|bao lau|khi nao|mat bao lau|thoi gian|quy trinh|thu tuc|nhu the nao|bao nhieu ngay|bao lau xong|sau khi|thi sao)\b/i.test(nq);
      if (isTimelineOrProcedure && !trackingCode && !nq.includes('mo form') && !nq.includes('lap phieu') && !nq.includes('tao phieu')) {
        return wrap('KNOWLEDGE_RAG');
      }

      const isPolicyOrHypothetical =
        /\b(?:chinh sach|quy dinh|quy trinh|ty le boi thuong|bao nhieu|nhu the nao|neu|the neu|thi sao)\b/i.test(nq) &&
        !claimCode &&
        !nq.includes('da bi') &&
        !nq.includes('vua mo') &&
        !nq.includes('gui anh') &&
        !nq.includes('can den bu') &&
        !nq.includes('toi can') &&
        !nq.includes('cua toi');
      if (!isPolicyOrHypothetical) {
        return wrap('TRACK_CLAIM', { claimCode, trackingCode: trackingCode || session.selectedCode, isDamageReport: !claimCode });
      }
      return wrap('KNOWLEDGE_RAG');
    }

    // Disambiguation flags
    const isPricingQuery =
      /\b(?:bao nhieu|nhieu tien|gia|cuoc|phi|tinh cuoc|bao gia|gia cuoc|ton bao nhieu|mat bao nhieu|het bao nhieu|phi ship|phi van chuyen|bao xeng|nhiu xeng|nhiu tien|uoc tinh|du toan)\b/i.test(nq);
    const isPolicyOrHowToQuery =
      /\b(?:chinh sach|quy dinh|luat|boi thuong|den bu|co duoc|nhu the nao|the nao|sao khong|tai sao|huong dan|cach|lam sao|co nhan|nhan khong|quy trinh|dieu 25|luat buu chinh)\b/i.test(nq);

    const hasBookingDetails =
      !isPricingQuery &&
      !isPolicyOrHowToQuery &&
      !trackingCode &&
      (Boolean(phone && /(?:giao|gui|ship|dat|tao|len|nhan|cho\s+(?:anh|chi|em|bac|co|chu|ban|[A-ZÀ-Ỹ]))/i.test(nq)) ||
        ((/\b(?:nguoi nhan|khach nhan|nguoi gui|giao cho|giao toi|giao den|ship cho|lay tai|lay o)\b/i.test(nq) ||
          /\b(?:gui|giao|ship|chuyen)\b.*\bcho\s+(?:anh|chi|em|bac|co|chu|ban)\b/i.test(nq)) &&
          (/(?:\+?84|0)[35789]\d{8}/.test(q) ||
            /\b(?:thu ho|cod|kg|gram|g|phuong|quan|ha noi|hcm|ho chi minh|da nang)\b/i.test(nq) ||
            /\btu\s+.+\s+(?:di|ra|vao|den|toi)\b/i.test(nq))));

    const isPendingOrderUpdate =
      session.pendingIntent === 'CREATE_ORDER' &&
      !isPricingQuery &&
      !isPolicyOrHowToQuery &&
      !trackingCode &&
      (Boolean(phone) ||
        /\b(?:nguoi gui|nguoi nhan|dia chi|phuong|quan|tinh|thanh pho|cod|thu ho|kg|gram|khoi luong|can nang|kich thuoc|ten hang|mon hang|noi dung|ten nguoi|ghi chu|freeship|bao ship|nguoi tra|giao den|giao toi|lay tai|lay o)\b/i.test(
          nq,
        ));

    if (hasBookingDetails || isPendingOrderUpdate) {
      return wrap('CREATE_ORDER', { stepAction: 'OPEN_FORM' });
    }

    if (/\b(?:phi hoan|cuoc hoan|chuyen hoàn|chuyen hoan|hoan ve|hoan hang|tra ve nguoi gui|giao 3 lan that bai)\b/i.test(nq) && (nq.includes('phi') || nq.includes('cuoc') || nq.includes('bao nhieu') || nq.includes('tinh'))) {
      return wrap('RETURN_FEE', { trackingCode: trackingCode || session.selectedCode });
    }

    if ((nq.includes('luu kho') || nq.includes('qua han') || nq.includes('vo chu')) && (nq.includes('bao lau') || nq.includes('ngay') || nq.includes('quy dinh') || nq.includes('phi') || nq.includes('xu ly'))) {
      return wrap('STORAGE_AGING_POLICY');
    }

    if ((nq.includes('ma van don') || nq.includes('dai ma') || nq.includes('dinh tuyen')) && (nq.includes('cau truc') || nq.includes('quy hoach') || nq.includes('y nghia') || nq.includes('3 doan'))) {
      return wrap('WAYBILL_FORMAT_POLICY');
    }

    // Track specific code OR unlock session code with receiver phone
    if (trackingCode || (phone && session.selectedCode && !nq.includes('tao don'))) {
      return wrap('TRACK_SHIPMENT', { trackingCode: trackingCode || session.selectedCode, receiverPhone: phone });
    }

    // Follow-up about previously tracked order
    if (
      session.selectedCode &&
      (/\b(?:don nay|don do|no|kien do|van don do|kien nay|don vua roi|don tren)\b/i.test(nq) ||
        /\b(?:nang bao nhieu|khoi luong|cod|thu ho|o dau|den dau|bao gio|khi nao|nguoi nhan|nguoi gui|dia chi|quan nao|sdt|buu ta|shipper|hanh trinh)\b/i.test(nq)) &&
      !/\b(?:chinh sach|quy dinh|dieu 25|luat buu chinh)\b/i.test(nq)
    ) {
      return wrap('FOLLOW_UP_SHIPMENT', { trackingCode: session.selectedCode, attribute: 'general' });
    }

    if (
      !isPricingQuery &&
      /\b(?:don cua toi|don hang cua toi|cac don|danh sach don|don gan day|don moi|toi co nhung don|don sap nhan|don hang sap nhan|don nhan cua toi|don gui den toi|don toi vua gui|don hang toi vua gui)\b/i.test(
        nq,
      )
    ) {
      const direction = /\b(?:sap nhan|don nhan|gui den toi|gui toi toi|giao cho toi|sap giao)\b/i.test(nq)
        ? 'RECEIVED'
        : /\b(?:toi gui|vua gui|da gui|don gui)\b/i.test(nq)
          ? 'SENT'
          : 'ALL';
      return wrap('LIST_USER_SHIPMENTS', { direction });
    }

    // PRICING CHECK: Must evaluate BEFORE bare create order inquiry so pricing questions are never intercepted by create order
    const hasPricingKeywords =
      isPricingQuery ||
      /\b(?:cuoc|phi van chuyen|phi ship|cuoc phi|du toan|uoc tinh|tinh phi|tinh cuoc|bao gia|gia cuoc)\b/i.test(nq) ||
      (/\b(?:kg|kilogram|gram|g|x)\b/i.test(nq) && /\b(?:ha noi|hcm|sai gon|da nang|tu|den|di)\b/i.test(nq));
    const isSopPolicyQuestion = isPolicyOrHowToQuery && !isPricingQuery;

    const hasPriorPricing = session.pendingIntent === 'PRICING' || Boolean(session.lastPricingParams);
    const isPricingFollowUp =
      hasPriorPricing &&
      (/\b(?:kich thuoc|thung|hop|dai|rong|cao|\d+\s*x\s*\d+\s*x\s*\d+|het bao nhieu|bao nhieu|gia sao|gia the nao|con|neu|gui di|di|ra|sang|den)\b/i.test(nq) ||
        /\b(?:\d+(?:[.,]\d+)?\s*(?:kg|kí|ki|kilogram|g|cm))\b/i.test(nq));

    if ((hasPricingKeywords && !isSopPolicyQuestion) || isPricingFollowUp) {
      return wrap('CALCULATE_PRICING', this.extractPricingParamsFallback(q, nq, session));
    }

    // CANCEL ORDER CREATION FORM
    const cancelForm =
      nq.includes('huy tao don') ||
      nq.includes('khong tao don') ||
      nq.includes('thoi khong gui') ||
      nq.includes('dong bieu mau') ||
      nq.includes('dong form') ||
      nq.includes('huy form');
    if (cancelForm) {
      return wrap('CREATE_ORDER', { stepAction: 'CANCEL_FORM' });
    }

    // EXPLICIT CREATE ORDER: When user explicitly intends to create / book / ship an order with info
    const isExplicitCreateOrder =
      /\b(?:tao don|dat don|gui hang moi|gui don moi|len don|ship don|mo form|mo bieu mau|tao don ngay|toi muon tao don|toi muon dat don|muon gui hang|can gui hang|muon ship|can ship|dat giao hang)\b/i.test(nq) &&
      !/\b(?:bao nhieu|nhieu tien|gia|cuoc|phi|mat bao lau|bao lau|khi nao|quy dinh|chinh sach|huong dan|lam sao|ok|cam on)\b/i.test(nq);

    if (isExplicitCreateOrder && !isPricingQuery && !isPolicyOrHowToQuery) {
      const openForm =
        nq === 'tao don' ||
        nq === 'tao don ngay' ||
        nq === 'toi muon tao don' ||
        nq === 'toi muon tao don hang' ||
        nq === 'toi muon gui hang moi' ||
        nq.includes('mo bieu mau') ||
        nq.includes('mo form') ||
        Boolean(phone) ||
        /\b(?:nguoi gui|nguoi nhan|giao cho|giao toi|cod|thu ho|kg|gram)\b/i.test(nq);
      return wrap('CREATE_ORDER', { stepAction: openForm ? 'OPEN_FORM' : 'INQUIRY' });
    }

    return wrap('KNOWLEDGE_RAG');
  }

  private extractPricingParamsFallback(q: string, nq: string, session?: ChatSessionContext): Record<string, any> {
    const params: Record<string, any> = {};
    const prev = session?.lastPricingParams || (session?.pendingIntent === 'PRICING' ? session?.pendingData : undefined);

    const weightMatch = q.match(/(\d+(?:[.,]\d+)?)\s*(kg|kí|ki|kilogram|g|gram)(?![a-zA-ZÀ-ỹ0-9_])/i);
    if (weightMatch) {
      let val = parseFloat(weightMatch[1].replace(',', '.'));
      if (weightMatch[2].toLowerCase().startsWith('g')) val /= 1000;
      params.weightKg = Math.max(0.1, val);
    } else if (prev?.weight) {
      params.weightKg = prev.weight;
    }

    const dimMatch = q.match(/(\d+(?:[.,]\d+)?)\s*(?:x|\*)\s*(\d+(?:[.,]\d+)?)\s*(?:x|\*)\s*(\d+(?:[.,]\d+)?)/i);
    if (dimMatch) {
      params.lengthCm = parseFloat(dimMatch[1].replace(',', '.'));
      params.widthCm = parseFloat(dimMatch[2].replace(',', '.'));
      params.heightCm = parseFloat(dimMatch[3].replace(',', '.'));
    } else if (prev?.dimensions) {
      params.lengthCm = prev.dimensions.length;
      params.widthCm = prev.dimensions.width;
      params.heightCm = prev.dimensions.height;
    }

    const routeMatch = q.match(/từ\s+([^,–\->\n]+?)\s+(?:ra|đến|đi|tới|sang|vào)\s+([^,–\->\n\?\.]+?)(?:\s+(?:cước|giá|phí|nặng|gửi|với|thế|bao nhiêu)|$)/i);
    if (routeMatch) {
      params.fromCity = normalizeCityName(routeMatch[1]);
      params.toCity = normalizeCityName(routeMatch[2]);
    } else {
      const destFollowUpMatch = q.match(/(?:gửi|gui|chuyển|chuyen|đi|di|ra|vào|vao|tới|toi|sang)\s+(?:đi\s+|ra\s+|vào\s+|sang\s+)?(hà nội|ha noi|hcm|tp\.?hcm|sài gòn|sai gon|đà nẵng|da nang|hải phòng|hai phong|cần thơ|can tho)/i);
      if (destFollowUpMatch && prev?.fromCity) {
        params.fromCity = prev.fromCity;
        params.toCity = normalizeCityName(destFollowUpMatch[1]);
      } else {
        const hasHcm = nq.includes('hcm') || nq.includes('sai gon') || nq.includes('ho chi minh');
        const hasHn = nq.includes('ha noi');
        const hasDn = nq.includes('da nang');

        if (hasHcm && hasHn) {
          const hcmIdx = Math.max(nq.indexOf('hcm'), nq.indexOf('sai gon'), nq.indexOf('ho chi minh'));
          const hnIdx = nq.indexOf('ha noi');
          params.fromCity = hnIdx < hcmIdx ? 'HA NOI' : 'HO CHI MINH';
          params.toCity = hnIdx < hcmIdx ? 'HO CHI MINH' : 'HA NOI';
        } else if (hasHcm && hasDn) {
          params.fromCity = 'HO CHI MINH';
          params.toCity = 'DA NANG';
        } else if (hasHn && hasDn) {
          params.fromCity = 'HA NOI';
          params.toCity = 'DA NANG';
        } else if (hasHn) {
          if (prev?.fromCity && prev.fromCity !== 'HA NOI') {
            params.fromCity = prev.fromCity;
            params.toCity = 'HA NOI';
          } else {
            params.fromCity = 'HA NOI';
          }
        } else if (hasHcm) {
          if (prev?.fromCity && prev.fromCity !== 'HO CHI MINH') {
            params.fromCity = prev.fromCity;
            params.toCity = 'HO CHI MINH';
          } else {
            params.fromCity = 'HO CHI MINH';
          }
        } else if (hasDn) {
          if (prev?.fromCity && prev.fromCity !== 'DA NANG') {
            params.fromCity = prev.fromCity;
            params.toCity = 'DA NANG';
          } else {
            params.fromCity = 'DA NANG';
          }
        } else if (prev?.fromCity && prev?.toCity) {
          params.fromCity = prev.fromCity;
          params.toCity = prev.toCity;
        }
      }
    }

    return params;
  }
}
