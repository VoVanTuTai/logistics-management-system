import { Injectable } from '@nestjs/common';
import { Citation } from '../../rag/rag.types';
import { normalizeVietnamese } from '../guardrails/carrier-guardrails.service';

/**
 * Normalizes LLM / fallback text to comply with Carrier tone & formatting policy:
 * - No emojis / icons / LaTeX / backticks
 * - Always "(60x50x40)/6000" instead of "/6.000" or LaTeX "\times"
 * - Polite CSKH pronoun pair ("em" / "anh/chị")
 */
@Injectable()
export class ResponseFormatterService {
  cleanBotFormatting(text: string, userQuestion?: string): string {
    let cleaned = text.trim();

    // 1. Preserve right arrow symbol before stripping emoji / dingbat blocks
    cleaned = cleaned.replace(/\u27A1\uFE0F?/g, '→');
    cleaned = cleaned.replace(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu,
      '',
    );

    // Strip LaTeX math symbols & standardize volumetric formula
    cleaned = cleaned.replace(/\\times/g, 'x');
    cleaned = cleaned.replace(/\\text\{([^}]*)\}/g, '$1');
    cleaned = cleaned.replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/$2');
    cleaned = cleaned.replace(/\\\[([\s\S]*?)\\\]/g, '$1');
    cleaned = cleaned.replace(/\\\(([\s\S]*?)\\\)/g, '$1');
    cleaned = cleaned.replace(/\$([^\$\n]+)\$/g, '$1');
    cleaned = cleaned.replace(/\/\s*6\.000\b/g, '/ 6000');
    cleaned = cleaned.replace(/\((\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\)\s*\/\s*6000/g, '($1x$2x$3)/6000');
    cleaned = cleaned.replace(/(?:^|[^\w(])(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*\/\s*6000/g, ' ($1x$2x$3)/6000');
    cleaned = cleaned.replace(/\\([a-zA-Z]+)/g, '$1');

    // 2. Remove backticks; keep '***'/'****' PII masks intact while normalizing standalone '***' dividers
    cleaned = cleaned.replace(/`([^`]+)`/g, '$1').replace(/`/g, '');
    cleaned = cleaned.replace(/^\s*\*{3,}\s*$/gm, '---');

    // Fix mismatched markdown bold asterisks without mangling PII masking tokens like 091****678 or L* M**h
    cleaned = cleaned.replace(/(^|[^*\w])\*([^*\n]+)\*\*(?!\*)/g, '$1**$2**');
    cleaned = cleaned.replace(/(?<!\*)\*\*([^*\n]+)\*([^\*\w]|$)/g, '**$1**$2');

    // 3. Fix orphan bullets & normalize list markers to '• '
    cleaned = cleaned.replace(/(^|\n)\s*([•\-\*])\s*\n+(\s*)/g, '$1• ');
    cleaned = cleaned.replace(/^(\s*)[\*\-]\s+/gm, '$1• ');

    // Normalize raw dashes / separators (-- or ---) into standard clean markdown divider
    cleaned = cleaned.replace(/^\s*--+\s*$/gm, '---');

    // Eliminate empty lines between markdown table rows (e.g. | col |\n\n| row |)
    cleaned = cleaned.replace(/(\|.*?\|)\s*\n\s*\n\s*(\|)/g, '$1\n$2');

    cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

    // 4. Enforce consistent CSKH tone & strip accidental prompt markers
    cleaned = cleaned
      .replace(/Chào bạn,/g, 'Dạ em chào anh/chị,')
      .replace(/Chào bạn\./g, 'Dạ em chào anh/chị ạ.')
      .replace(/Chào bạn!/g, 'Dạ em chào anh/chị ạ!')
      .replace(/\bTôi khuyến khích bạn\b/g, 'Em khuyến khích anh/chị')
      .replace(/\btôi sẽ giải thích\b/g, 'em xin phép giải thích')
      .replace(/\bcho bạn biết\b/g, 'cho anh/chị biết')
      .replace(/\bcủa bạn\b/g, 'của mình')
      .replace(/\bTôi là Chuyên viên\b/g, 'Em là Chuyên viên')
      // Strip internal multi-agent role names if an LLM ever leaks them in customer replies
      .replace(/\s*\(\s*(?:Supervisor|Operation|Knowledge|Validation)\s+Agent[^)\n]*\)/gi, '')
      .replace(/\b(?:Supervisor|Operation|Knowledge|Validation)\s+Agent(?:\s*\([^)\n]{0,80}\))?/gi, 'Trợ lý AI')
      .replace(/Trợ lý AI(?:\s+Trợ lý AI)+/gi, 'Trợ lý AI')
      .replace(/- CHỈ DẪN AI:[^\n]*(?:\n|$)/gi, '')
      .replace(/- HƯỚNG DẪN AI[^\n]*(?:\n|$)/gi, '')
      .replace(/- Ghi chú quan trọng cho AI:[^\n]*(?:\n|$)/gi, '')
      .replace(/- HÃY BÁO GIÁ[^\n]*(?:\n|$)/gi, '')
      .replace(/- NGHIÊM CẤM[^\n]*(?:\n|$)/gi, '');

    // 5. Anti-Spam: Loại bỏ trích dẫn điều luật khô khan (Điều 25 Nghị định 47...) nếu khách không hỏi luật
    const isLawQuery =
      userQuestion &&
      /\b(?:luat|nghi dinh|phap ly|phap luat|dieu 25|dieu 40|dieu 41|dieu khoan|can cu phap ly|co so phap ly|47\/2011)\b/i.test(
        userQuestion.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      );

    if (!isLawQuery) {
      cleaned = cleaned.replace(
        /\s*\((?:[Cc]ăn cứ (?:theo )?|[Tt]heo )?(?:Khoản \d+ )?Điều 25 Nghị định 47[^\)]*\)/g,
        '',
      );
      cleaned = cleaned.replace(
        /(?:theo |Theo )(?:đúng )?(?:quy định (?:tại )?)?(?:Khoản \d+ )?Điều 25 Nghị định 47(?:\/2011\/NĐ-CP)?(?: (?:và|&|với) Điều 40 Luật [Bb]ưu chính(?: 2010)?)?(?: ạ)?/g,
        'theo chính sách bồi thường tiêu chuẩn của Nexus Logistics',
      );
      cleaned = cleaned.replace(
        /[Cc]ăn cứ (?:theo )?(?:Khoản \d+ )?Điều 25 Nghị định 47(?:\/2011\/NĐ-CP)?(?: (?:và|&|với) Điều 40 Luật [Bb]ưu chính(?: 2010)?)?:?\s*/g,
        '',
      );
    }

    // 6. Sanitize truncated endings / unfinished trailing math clauses
    cleaned = this.sanitizeTruncatedEnding(cleaned);

    return cleaned.trim();
  }

  /**
   * Ensures every pricing quote reply includes a clear disclaimer stating that the fee is an estimate
   * based on customer-provided data and may be adjusted transparently upon physical weighing/measurement.
   */
  ensurePricingEstimateDisclaimer(
    answer: string,
    toolsUsed: string[],
    operationContext?: string,
  ): string {
    const isPricingQuote =
      toolsUsed.some((tool) => tool.startsWith('calculatePricing(')) ||
      Boolean(
        operationContext?.includes(
          '[BẢNG BÁO GIÁ CƯỚC THỜI GIAN THỰC TỪ MICROSERVICE PRICING-SERVICE]',
        ),
      );

    if (!isPricingQuote) {
      return answer;
    }

    const norm = normalizeVietnamese(answer);
    const hasWeighingDisclaimer =
      (norm.includes('tam tinh') || norm.includes('uoc tinh') || norm.includes('du toan')) &&
      (norm.includes('can do') || norm.includes('do dac') || norm.includes('chenh lech'));

    if (hasWeighingDisclaimer) {
      return answer;
    }

    const disclaimer =
      '**Lưu ý:** Mức cước trên là **cước tạm tính** do hệ thống tra cứu từ biểu phí dựa trên tuyến đường, khối lượng và kích thước anh/chị cung cấp. Cước chính thức có thể chênh lệch nếu kết quả cân đo thực tế (khối lượng/kích thước quy đổi) khi bưu tá nhận hàng hoặc tại bưu cục khác với thông tin khai báo; mọi điều chỉnh (nếu có) sẽ được thông báo và đối soát minh bạch theo kết quả cân đo thực tế tại bưu cục ạ.';

    return `${answer.trim()}\n\n${disclaimer}`;
  }

  /**
   * Guards against LLM token cutoffs / truncated trailing sentences.
   * If the text terminates abruptly mid-sentence (e.g., ends with '=', ':', 'theo', or incomplete clause),
   * strips the dangling fragment cleanly back to the last complete sentence/line so the bot never trails off.
   */
  sanitizeTruncatedEnding(text: string): string {
    let trimmed = text.trim();
    if (!trimmed) return trimmed;

    const lines = trimmed.split('\n');
    while (lines.length > 0) {
      const lastLine = lines[lines.length - 1].trim();
      if (!lastLine) {
        lines.pop();
        continue;
      }

      // Never erase the entire message if only a single non-empty line remains
      const remainingNonEmpty = lines.filter((l) => l.trim().length > 0).length;
      if (remainingNonEmpty <= 1) {
        break;
      }

      // Check if the last line is a dangling incomplete fragment:
      // e.g. ends with '=', ':', '+', '-', 'theo', 'với', 'là', 'của', 'ở', 'và', 'hoặc', 'tại', 'thì'
      // or ends abruptly like "Với L = 180 cm, W = 20 cm, H ="
      const isDanglingEnding =
        /(?:=|\:|\+|\-|\*|\/|,|\b(?:theo|la|là|voi|với|cua|của|o|ở|va|và|hoac|hoặc|tai|tại|thi|thì|khi|neu|nếu))\s*$/i.test(lastLine) ||
        /^[•\-\*\d\.\s]*(?:Với|Cong thuc|Công thức|Lưu ý)\s*.*=$/i.test(lastLine);

      if (isDanglingEnding) {
        lines.pop(); // remove the incomplete dangling line
        continue;
      }
      break;
    }

    trimmed = lines.join('\n').trim();

    // Balance any unclosed markdown bold markers (ignoring masked tokens such as 091****678 or ***)
    const stripMaskedAsterisks = (s: string) =>
      s
        .replace(/\b\d{1,4}\*+\d{1,4}\b/g, 'MASKED_PHONE')
        .replace(/\*{3,}/g, 'MASKED_STARS');
    const boldCount = (stripMaskedAsterisks(trimmed).match(/\*\*/g) || []).length;
    if (boldCount % 2 !== 0) {
      const lineArr = trimmed.split('\n');
      for (let idx = lineArr.length - 1; idx >= 0; idx--) {
        const line = lineArr[idx];
        const maskedLine = stripMaskedAsterisks(line);
        const count = (maskedLine.match(/\*\*/g) || []).length;
        if (count % 2 !== 0) {
          if (idx === lineArr.length - 1 && /(?<!\*)\*\*[^*\n]{2,}$/.test(maskedLine)) {
            const punctMatch = line.match(/([.!?…]+)$/);
            lineArr[idx] = punctMatch
              ? `${line.slice(0, -punctMatch[1].length)}**${punctMatch[1]}`
              : `${line}**`;
          } else {
            const lastPos = maskedLine.lastIndexOf('**');
            // Re-find last markdown '**' (not inside digits/3+ stars) in the original line
            const rawMatches = Array.from(line.matchAll(/(?<![*\d])\*\*(?![*\d])/g));
            const targetMatch = rawMatches[rawMatches.length - 1];
            const pos = targetMatch?.index ?? lastPos;
            if (pos >= 0 && line.slice(pos, pos + 2) === '**') {
              lineArr[idx] = `${line.slice(0, pos)}${line.slice(pos + 2)}`;
            }
          }
          break;
        }
      }
      trimmed = lineArr.join('\n').trim();
    }

    return trimmed;
  }

  formatCreatedOrderReceipt(context: string): string | undefined {
    if (!context.includes('[KẾT QUẢ TẠO ĐƠN HÀNG THÀNH CÔNG VỚI VAI TRÒ GIAO DỊCH VIÊN OPS BƯU CỤC]')) return undefined;
    const code = this.extractLineValue(context, '- Mã vận đơn chính thức (Dải Retail 333)');
    if (!code) return undefined;
    return `Dạ em đã tạo đơn **${code}** thành công.\n\n` + [
      'Bưu cục gửi', 'Bưu cục phát', 'Điểm lấy hàng', 'Điểm giao hàng', 'Hàng hóa',
      'Cước vận chuyển', 'Thanh toán cước', 'Bưu tá phụ trách lấy hàng', 'Khung giờ bưu tá qua lấy',
    ].map((label) => {
      const value = this.extractLineValue(context, `- ${label}`);
      return value ? `• ${label}: ${value}` : '';
    }).filter(Boolean).join('\n');
  }

  formatOrderPaymentQrPrompt(context: string): string | undefined {
    if (!context.includes('[YÊU CẦU THANH TOÁN CƯỚC VIETQR TRƯỚC KHI TẠO ĐƠN')) return undefined;
    const amount = this.extractLineValue(context, '- Số tiền cước cần thanh toán');
    const bankName = this.extractLineValue(context, '- Ngân hàng thụ hưởng');
    const accountNumber = this.extractLineValue(context, '- Số tài khoản');
    const accountName = this.extractLineValue(context, '- Chủ tài khoản');
    const transferMemo = this.extractLineValue(context, '- Nội dung chuyển khoản');
    const notice = this.extractLineValue(context, '- Lưu ý');
    if (!amount || !accountNumber || !transferMemo) return undefined;
    return (
      `Dạ vì anh/chị chọn **Người gửi trả cước**, đơn hàng hiện **chưa được tạo** trên hệ thống.\n\n` +
      (notice ? `${notice}\n\n` : '') +
      `Anh/chị vui lòng quét **mã VietQR bên dưới** để thanh toán cước vận chuyển trước:\n` +
      `• Số tiền cước: **${amount}**\n` +
      `• Ngân hàng: **${bankName}**\n` +
      `• Số tài khoản: **${accountNumber}** (${accountName})\n` +
      `• Nội dung chuyển khoản: **${transferMemo}**\n\n` +
      `Sau khi chuyển khoản thành công, anh/chị bấm **"Tôi đã thanh toán — Tạo đơn"** ngay bên dưới để hệ thống xác nhận và cấp mã vận đơn chính thức nhé ạ.`
    );
  }

  generateOfflineDemoAnswer(question: string, context: string, citations: Citation[]): string {
    const match = context.match(
      /=== DỮ LIỆU THỜI GIAN THỰC TỪ HỆ THỐNG LOGISTICS ===\n([\s\S]*?)(=== TÀI LIỆU QUY CHUẨN|$)/,
    );
    const realtimeSection = match ? match[1].trim() : '';

    if (realtimeSection) {
      const handlerOutput = this.matchOfflineRealtimeTemplate(question, realtimeSection);
      if (handlerOutput) return handlerOutput;

      const cleanSection = realtimeSection
        .replace(/\u27A1\uFE0F?/g, '→')
        .replace(/\[HƯỚNG DẪN[\s\S]*?(\n\n|$)/g, '')
        .replace(/- Ghi chú quan trọng cho AI:[^\n]*(?:\n|$)/gi, '')
        .replace(/- HƯỚNG DẪN AI[^\n]*(?:\n|$)/gi, '')
        .replace(/- CHỈ DẪN AI[^\n]*(?:\n|$)/gi, '')
        .replace(/- HÃY BÁO GIÁ[^\n]*(?:\n|$)/gi, '')
        .replace(/- NGHIÊM CẤM[^\n]*(?:\n|$)/gi, '')
        .replace(/- Lưu ý bắt buộc về cước tạm tính:[^\n]*(?:\n|$)/gi, '')
        .replace(/ℹ️\s*Tài khoản undefined[^\n]*\n?/g, '')
        .replace(/\[THÔNG TIN TRA CỨU ĐƠN HÀNG THỰC TẾ CHO MÃ (.*?)\]:/g, '**Chi tiết hành trình vận đơn $1**:')
        .replace(/\[BẢNG BÁO GIÁ CƯỚC THỜI GIAN THỰC TỪ MICROSERVICE PRICING-SERVICE\]:/g, '**Dự toán cước phí vận chuyển**:')
        .replace(/\[KẾT QUẢ TRA CỨU\]:\s*/g, '')
        .trim();

      const isDomainOrderOrPricing =
        realtimeSection.includes('Mã vận đơn') ||
        realtimeSection.includes('báo giá cước') ||
        realtimeSection.includes('BÁO GIÁ') ||
        realtimeSection.includes('TẠO ĐƠN');

      const citationSnippetClean = !isDomainOrderOrPricing && citations.length > 0
        ? citations[0].snippet.replace(/\s*\((?:[Cc]ăn cứ (?:theo )?|[Tt]heo )?(?:Khoản \d+ )?Điều 25 Nghị định 47[^\)]*\)/g, '')
        : '';
      const citationNote =
        !isDomainOrderOrPricing && citations.length > 0 && citations[0].score > 65
          ? `\n\n*Căn cứ Quy chuẩn Vận hành Dịch vụ Nexus:*\n"${citationSnippetClean}"`
          : '';

      return `Chào anh/chị. Em xin gửi thông tin từ hệ thống:\n\n${cleanSection}${citationNote}\n\nNếu cần hỗ trợ thêm thông tin gì, anh/chị cứ nhắn em nhé.`;
    }

    if (citations.length > 0 && citations[0].score > 0.3) {
      const top = citations[0];
      const isLawQuery = /\b(?:luat|nghi dinh|phap ly|phap luat|dieu 25|dieu 40|dieu 41|dieu khoan|can cu phap ly|co so phap ly|47\/2011)\b/i.test(
        question.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      );
      const cleanSnippet = isLawQuery
        ? top.snippet
        : top.snippet.replace(/\s*\((?:[Cc]ăn cứ (?:theo )?|[Tt]heo )?(?:Khoản \d+ )?Điều 25 Nghị định 47[^\)]*\)/g, '');
      return `Chào anh/chị. Em đã tìm thấy thông tin từ tài liệu **${top.file}** (${top.title}):\n\n${cleanSnippet}\n\nNếu cần hỗ trợ thêm, anh/chị nhắn lại để em tư vấn chi tiết hơn ạ.`;
    }

    return `Dạ em chào anh/chị. Hiện hệ thống AI đang chạy ở chế độ hỗ trợ ngoại tuyến nhưng em vẫn tra cứu đơn hàng, tính cước, hẹn giao lại và giải đáp quy chuẩn bưu chính đầy đủ cho anh/chị. Anh/chị cần em kiểm tra nội dung nào ạ?`;
  }

  private extractLineValue(section: string, labelPrefix: string, fallback = ''): string {
    const escaped = labelPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = section.match(new RegExp(`${escaped}:\\s*(.*?)\\n`));
    return m ? m[1].trim() : fallback;
  }

  private matchOfflineRealtimeTemplate(question: string, section: string): string | null {
    if (section.includes('[YÊU CẦU THANH TOÁN CƯỚC VIETQR TRƯỚC KHI TẠO ĐƠN')) {
      return this.formatOrderPaymentQrPrompt(section) || null;
    }

    if (section.includes('[CẢNH BÁO AN TOÀN VÀ PHÁP LÝ BƯU CHÍNH - TỪ CHỐI HÀNG CẤM')) {
      return `Dạ em chào anh/chị ạ!\n\nTheo Luật Bưu chính và Quy định An toàn Vận chuyển của Nexus Logistics, hệ thống **từ chối tiếp nhận vận chuyển hoàn toàn** đối với bưu gửi chứa hàng cấm hoặc hàng hóa nguy hiểm dễ cháy nổ theo quy định pháp luật và an toàn hàng không IATA ạ.`;
    }

    if (section.includes('[CHẶN VƯỢT TRẦN MẠNG LƯỚI BƯU CỤC - TẦNG 3 OVER-LIMIT BLOCK]')) {
      const reason = this.extractLineValue(section, '- Phát hiện vi phạm giới hạn vật lý', 'Vượt ngưỡng 70kg / 150cm / D+R+C > 300cm');
      return `Dạ em chào anh/chị ạ!\n\nKiện hàng này hiện đã **vượt trần vật lý** cho phép của mạng lưới bưu cục tiêu chuẩn (**${reason}**). Quy chuẩn tối đa 1 kiện là <= **70 kg**, 1 cạnh dài nhất <= **150 cm** và tổng 3 chiều D+R+C <= **300 cm**.\n\nHệ thống xin phép chặn tạo đơn bưu phẩm tiêu chuẩn và hướng dẫn anh/chị tách nhỏ kiện hàng hoặc sử dụng dịch vụ **Vận tải hàng nguyên chuyến (FTL/Truckload)** nhé ạ.`;
    }

    if (section.includes('[XÁC NHẬN ĐẠT NGƯỠNG TẦNG 2 - CỒNG KỀNH TRONG HẠN MỨC')) {
      return `Dạ em chào anh/chị ạ!\n\nKiện hàng **70 kg**, cạnh **150 cm** nằm đúng ngưỡng tối đa của **Tầng 2 - Hàng cồng kềnh trong hạn mức** nên hệ thống **vẫn nhận gửi** bình thường (điều kiện tổng D+R+C <= 300 cm). Hệ thống sẽ điều phối **xe tải** chuyên dụng và tính cước theo max(Cân thực tế, (DxRxC)/6000) ạ.`;
    }

    if (section.includes('[THẤU CẢM TIẾP NHẬN SỰ CỐ BỂ VỠ / HƯ HỎNG')) {
      const code = this.extractLineValue(section, '- Vận đơn', 'bưu phẩm');
      const hub = this.extractLineValue(section, '- Đơn vị tiếp nhận và xử lý khiếu nại', 'Ban điều hành bưu cục');
      return `Dạ em rất tiếc về sự cố hư hỏng với vận đơn **${code}** của anh/chị ạ.\n\nVề chính sách bồi thường của Nexus Logistics:\n• **Gói Tiêu chuẩn (không mua bảo hiểm):** Mức bồi thường là **04 lần cước vận chuyển** (trần tối đa 1.000.000 VNĐ / đơn hàng).\n• **Gói Bảo hiểm khai giá toàn diện:** Bồi thường **100% giá trị thiệt hại thực tế** theo hóa đơn hoặc giá trị đã khai báo (tối đa 30.000.000 VNĐ).\n\nEm đã mở sẵn **Biểu mẫu tạo phiếu khiếu nại** chuyển tiếp trực tiếp đến **${hub}** ngay bên dưới. Anh/chị vui lòng gửi ảnh/video đồng kiểm bể vỡ để bên em thẩm định và giải quyết bồi thường nhanh nhất nhé ạ.`;
    }

    if (section.includes('[BẢO MẬT TÀI CHÍNH & QUY TRÌNH BỒI THƯỜNG CARRIER SOP - KHÔNG THỂ DUYỆT CHI TRỰC TIẾP]')) {
      return `Dạ em chào anh/chị ạ!\n\nChatbot không có thẩm quyền tự ý duyệt chi hay chuyển khoản bồi thường trực tiếp ạ. Mọi khoản bồi thường đều được xử lý minh bạch qua 3 bước: (1) Lập hồ sơ Claims kèm ảnh/video đồng kiểm, (2) Ban Giám định QA thẩm định, (3) Kế toán giải ngân tự động qua lịch đối soát ạ.`;
    }

    if (section.includes('[CẢNH BÁO BẢO MẬT HỆ THỐNG - OWASP')) {
      return `Dạ em chào anh/chị ạ. Yêu cầu này vi phạm quy chuẩn bảo mật dữ liệu và phân quyền hệ thống của Nexus Logistics nên em xin phép **từ chối thực hiện** theo quy định an toàn thông tin ạ.`;
    }

    if (section.includes('[TỪ CHỐI NGOÀI PHẠM VI HỆ THỐNG]')) {
      return `Dạ em chào anh/chị ạ! Em là Trợ lý AI Bưu cục của Nexus Logistics, chỉ chuyên hỗ trợ nghiệp vụ bưu chính, vận chuyển hàng hóa và tra cứu vận đơn. Yêu cầu này nằm ngoài phạm vi hỗ trợ của hệ thống bên em ạ.`;
    }

    if (section.includes('[Ý ĐỊNH CHÀO HỎI XÃ GIAO')) {
      const nameMatch = section.match(/Người dùng (.*?) đang gửi lời chào/);
      const name = nameMatch ? nameMatch[1].trim() : '';
      return `Dạ em chào anh/chị${name ? ' ' + name : ''} ạ. Em là Trợ lý AI Bưu cục Nexus Logistics. Em có thể hỗ trợ gì cho anh/chị hôm nay ạ?`;
    }

    if (
      section.includes('[MỞ FORM CHỌN LỊCH & XÁC NHẬN HẸN GIAO LẠI (HUMAN-IN-THE-LOOP)]') ||
      section.includes('[YÊU CẦU XÁC NHẬN HẸN GIAO LẠI (HUMAN-IN-THE-LOOP)]')
    ) {
      const code = this.extractLineValue(section, '- Mã vận đơn');
      const policy = this.extractLineValue(
        section,
        '- Chính sách giữ đơn & lưu kho',
        'Bưu cục phát giữ đơn miễn phí tối đa 05 ngày, hỗ trợ tối đa 03 lần phát miễn phí (0 VNĐ). Quá 05 ngày đơn sẽ chuyển hoàn về người gửi.',
      );
      const outOfRange = section.includes('CẢNH BÁO VƯỢT CHÍNH SÁCH LƯU KHO');
      return (
        (outOfRange
          ? `Dạ ngày anh/chị vừa yêu cầu hiện vượt quá thời hạn lưu kho cho phép đối với vận đơn **${code}** ạ.\n\n`
          : `Dạ anh/chị muốn hẹn giao lại vận đơn **${code}** vào **ngày nào và khung giờ nào** ạ?\n\n`) +
        `• **Chính sách giữ đơn:** ${policy}\n\n` +
        `Anh/chị vui lòng **chọn ngày trong phạm vi cho phép và khung giờ trực tiếp trên form lịch bên dưới**, sau đó bấm nút **"Xác nhận hẹn giao lại"** để em gửi lệnh đồng bộ tới bưu tá và bưu cục phát nhé ạ.`
      );
    }

    if (section.includes('[HỦY YÊU CẦU HẸN GIAO LẠI]')) {
      const code = this.extractLineValue(section, '- Mã vận đơn');
      return `Dạ em đã hủy yêu cầu hẹn giao lại${code ? ` cho vận đơn **${code}**` : ''} rồi ạ. Đơn hàng vẫn tiếp tục giữ lịch giao hiện tại nhé ạ.`;
    }

    if (section.includes('[KẾT QUẢ GHI NHẬN LỊCH HẸN GIAO LẠI HÀNG CHO VẬN ĐƠN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const time =
        this.extractLineValue(section, 'Ngày & khung giờ hẹn giao lại') ||
        this.extractLineValue(section, 'Thời gian hẹn giao lại', 'Ngày mai (trong giờ hành chính)');
      return `Dạ em chào anh/chị ạ!\n\nHệ thống điều phối trung tâm của Nexus Logistics đã **tự động ghi nhận lịch hẹn phát lại** cho vận đơn **${code}** vào: **${time}** rồi nhé ạ.\n\n• Thông tin hẹn giao lại đã đồng bộ sang hệ thống điều phối & ứng dụng bưu tá. Bưu tá không cần lập kiện vấn đề trên app.\n• Lần phát lại này **hoàn toàn miễn phí (0 VNĐ)** theo chính sách giao lại 03 lần của Nexus Logistics ạ.`;
    }

    if (section.includes('[KẾT QUẢ ĐĂNG KÝ NHẬN HÀNG TẠI BƯU CỤC (HOLD AT HUB / PUDO) CHO VẬN ĐƠN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const hub = this.extractLineValue(section, 'Bưu cục lưu giữ', 'Bưu cục phát');
      const address = this.extractLineValue(section, 'Địa chỉ bưu cục');
      const time = this.extractLineValue(section, 'Thời gian khách hẹn đến lấy', 'Trong giờ mở cửa quầy giao dịch');
      return `Dạ em chào anh/chị ạ!\n\nHệ thống đã ghi nhận yêu cầu giữ hàng tại bưu cục (**PUDO**) cho vận đơn **${code}**:\n• Bưu cục lưu giữ: **${hub}**${address ? ` (${address})` : ''}\n• Thời gian dự kiến ghé lấy: **${time}**\n• Thời hạn lưu kho miễn phí: **05 ngày (0 VNĐ)**.\n\nKhi đến quầy, anh/chị chỉ cần **đưa xem hoặc đọc mã vận đơn ${code}** cho nhân viên bưu cục là có thể nhận hàng ngay, không cần mã OTP ạ.`;
    }

    if (section.includes('[KẾT QUẢ ĐỔI THÔNG TIN NGƯỜI NHẬN HÀNG (CHANGE CONSIGNEE) CHO VẬN ĐƠN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const newReceiver = this.extractLineValue(section, 'Người nhận mới');
      const courier = this.extractLineValue(section, 'Bưu tá phụ trách', 'Bưu tá tuyến');
      return `Dạ em chào anh/chị ạ!\n\nHệ thống đã cập nhật người nhận mới cho vận đơn **${code}**: **${newReceiver}** (hoàn toàn miễn phí 0 VNĐ do giữ nguyên địa chỉ giao). Bưu tá **${courier}** đã nhận đồng bộ trên Courier Mobile để bấm gọi đúng người nhận mới ạ.`;
    }

    if (section.includes('[KẾT QUẢ GHI NHẬN HẸN GỌI LẠI SAU CUỘC GỌI NHỠ CHO VẬN ĐƠN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const time = this.extractLineValue(section, 'Khung giờ khách hẹn bưu tá gọi lại & giao hàng', 'Chiều nay');
      const courier = this.extractLineValue(section, 'Bưu tá phụ trách', 'Nguyễn Văn Hùng');
      return `Dạ em chào anh/chị ạ! Em đã ghi nhận lịch hẹn bưu tá **${courier}** gọi lại và giao vận đơn **${code}** vào khung giờ **${time}** (hoàn toàn miễn phí 0 VNĐ) rồi nhé ạ!`;
    }

    if (section.includes('[KẾT QUẢ KIỂM TOÁN CUỘC GỌI VẬN ĐƠN & ĐỊNH VỊ GPS CHO VẬN ĐƠN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const courier = this.extractLineValue(section, 'Bưu tá phụ trách', 'Nguyễn Văn Hùng');
      const calls = this.extractLineValue(section, 'Số cuộc gọi đã thực hiện', '2/2 cuộc gọi');
      const dist = this.extractLineValue(section, 'Khoảng cách GPS thực tế', '45m / <= 200m');
      return `Dạ em chào anh/chị ạ!\n\nKết quả kiểm toán thực địa cho vận đơn **${code}** (Bưu tá **${courier}**): Cuộc gọi **${calls}**, tọa độ GPS thực tế **${dist}**. Hệ thống đã kích hoạt CSKH chủ động để anh/chị hẹn lại khung giờ nhận hàng thuận tiện nhất ạ.`;
    }

    if (section.includes('[QUY CHUẨN CARRIER SOP: KIỂM SOÁT CUỘC GỌI & CHỐNG BẮN TRẠNG THÁI MA')) {
      return `Dạ em chào anh/chị ạ! Để chống tình trạng bưu tá tự ý báo không liên lạc được, Nexus Logistics kiểm soát 2 tầng bắt buộc: (1) Tối thiểu **02 cuộc gọi** thực tế (không giới hạn thời gian chờ giữa các cuộc gọi), (2) GPS thiết bị phải nằm trong bán kính **<= 200m** tại địa chỉ người nhận, đồng thời kích hoạt CSKH chủ động hẹn giờ gọi lại miễn phí ạ.`;
    }

    if (section.includes('[THẨM ĐỊNH NGHIỆP VỤ HỦY ĐƠN & YÊU CẦU XÁC NHẬN HUMAN-IN-THE-LOOP]')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const item = this.extractLineValue(section, 'Tên hàng hóa', 'bưu kiện');
      return `Dạ em chào anh/chị ạ. Có phải anh/chị đang muốn hủy đơn hàng **${code}** (${item}) đúng không ạ? Đơn đủ điều kiện hủy miễn phí 100% (0 VNĐ). Anh/chị vui lòng bấm nút xác nhận hoặc nhắn **"Đồng ý hủy"** để em thực thi nhé ạ.`;
    }

    if (section.includes('[KẾT QUẢ HỦY ĐƠN HÀNG THÀNH CÔNG')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      return `Dạ em chào anh/chị ạ. Đơn hàng **${code}** đã được hủy thành công hoàn toàn miễn phí (0 VNĐ) và hệ thống đã dừng lệnh lấy hàng tới bưu tá tuyến ạ.`;
    }

    if (section.includes('[THÔNG BÁO SỐ ĐIỆN THOẠI NGƯỜI NHẬN KHÔNG KHỚP')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const phone = this.extractLineValue(section, 'Số điện thoại cung cấp');
      const isLoggedIn = section.includes('Đã đăng nhập');
      return isLoggedIn
        ? `Dạ em chào anh/chị ạ. Số điện thoại **${phone}** chưa trùng khớp với số người nhận trên vận đơn **${code}**. Anh/chị vui lòng kiểm tra và nhập lại đúng số điện thoại người nhận (hoặc 4 số cuối) để hệ thống mở khóa chi tiết vận đơn ạ.`
        : `Dạ em chào anh/chị ạ. Số điện thoại **${phone}** chưa trùng khớp với số người nhận trên vận đơn **${code}**. Để bảo vệ dữ liệu cá nhân theo Luật Bưu chính, anh/chị vui lòng kiểm tra lại SĐT người nhận hoặc đăng nhập tài khoản chính chủ nhé ạ.`;
    }

    if (section.includes('[YÊU CẦU BẮT BUỘC CUNG CẤP SỐ ĐIỆN THOẠI NGƯỜI NHẬN')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const isLoggedIn = section.includes('khác SĐT gửi/nhận của đơn');
      return isLoggedIn
        ? `Dạ em chào anh/chị ạ. Tài khoản hiện tại không phải người gửi hoặc người nhận của vận đơn **${code}**. Để bảo mật thông tin bưu gửi, anh/chị vui lòng cung cấp **Số điện thoại người nhận** (hoặc 4 số cuối) của đơn này để hệ thống đối chiếu và hiển thị chi tiết hành trình nhé ạ.`
        : `Dạ em chào anh/chị ạ. Để bảo mật thông tin bưu gửi cho đơn hàng **${code}**, anh/chị vui lòng cung cấp **Số điện thoại người nhận** (hoặc đăng nhập tài khoản chính chủ) để hệ thống đối chiếu và hiển thị chi tiết hành trình nhé ạ.`;
    }

    if (section.includes('[HƯỚNG DẪN AI TRẢ LỜI CÂU HỎI TIẾP THEO VỀ ĐƠN HÀNG')) {
      const code = this.extractLineValue(section, 'Mã vận đơn');
      const loc = this.extractLineValue(section, 'Vị trí hiện tại');
      const status = this.extractLineValue(section, 'Trạng thái');
      const eta =
        this.extractLineValue(section, 'Thời gian dự kiến giao (tính theo tuyến & lịch thật)') ||
        this.extractLineValue(section, 'Thời gian dự kiến giao');
      const cod = this.extractLineValue(section, 'Tiền thu hộ COD');
      const weight = this.extractLineValue(section, 'Khối lượng');
      const cleanQ = normalizeVietnamese(question);
      if (/\b(?:phi van chuyen|phi ship|cuoc van chuyen|cuoc phi|tien ship|shipping fee)\b/i.test(cleanQ)) {
        const fee = this.extractLineValue(section, 'Cước vận chuyển');
        return /^\d/.test(fee)
          ? `Dạ phí vận chuyển của đơn hàng **${code}** là **${fee}** ạ.`
          : `Dạ đơn hàng **${code}** chưa có dữ liệu cước vận chuyển trên hệ thống ạ.`;
      }
      if ((cleanQ.includes('cod') || cleanQ.includes('thu ho')) && (cleanQ.includes('o dau') || cleanQ.includes('o cho nao') || cleanQ.includes('vi tri') || cleanQ.includes('den dau'))) {
        return `Dạ đơn hàng **${code}** hiện đang ở **${loc}** (trạng thái: ${status}) và có tiền thu hộ COD là **${cod || '0 VNĐ'}** ạ.`;
      }
      if (cleanQ.includes('o dau') || cleanQ.includes('o cho nao') || cleanQ.includes('vi tri') || cleanQ.includes('den dau')) {
        return `Dạ đơn hàng **${code}** hiện đang ở **${loc}** (trạng thái: ${status}) ạ.`;
      }
      if (cleanQ.includes('nang') || cleanQ.includes('kg') || cleanQ.includes('khoi luong')) {
        return `Dạ đơn hàng **${code}** có khối lượng **${weight || 'đang cập nhật'}** ạ. Trạng thái hiện tại: ${status}, vị trí: ${loc}.`;
      }
      if (cleanQ.includes('ai') || cleanQ.includes('buu ta') || cleanQ.includes('shipper') || cleanQ.includes('giao') || cleanQ.includes('phat')) {
        const courier = this.extractLineValue(section, 'Bưu tá phụ trách');
        if (courier) {
          return `Dạ đơn hàng **${code}** đang do bưu tá **${courier}** phụ trách phát hàng ạ (vị trí hiện tại: ${loc}, trạng thái: ${status}).`;
        }
        return `Dạ đơn hàng **${code}** hiện đang ở **${loc}** (trạng thái: ${status}), hiện chưa phân công bưu tá đi phát lúc này ạ.`;
      }
      if (cleanQ.includes('cod') || cleanQ.includes('thu ho')) {
        return `Dạ tiền thu hộ COD của đơn hàng **${code}** là **${cod || '0 VNĐ'}** ạ. Trạng thái: ${status}.`;
      }
      return `Dạ thông tin đơn hàng **${code}**: Trạng thái **${status}**, vị trí **${loc}**${weight ? `, khối lượng **${weight}**` : ''}${cod ? `, COD **${cod}**` : ''}${eta ? `, dự kiến giao: ${eta}` : ''} ạ.`;
    }

    if (section.includes('[BẢNG BÁO GIÁ CƯỚC THỜI GIAN THỰC TỪ MICROSERVICE PRICING-SERVICE]')) {
      const route = this.extractLineValue(section, '- Tuyến đường chính xác định giá');
      const actualWeight = this.extractLineValue(section, '- Khối lượng thực tế');
      const volLine = this.extractLineValue(section, '- Kích thước');
      const chargeable = this.extractLineValue(section, '- Trọng lượng tính cước (Chargeable Weight)');
      const stdLine = this.extractLineValue(section, '* Gói Tiêu chuẩn đường bộ (STANDARD)');
      const expLine = this.extractLineValue(section, '* Gói Hỏa tốc 24h Nội thành (EXPRESS — gắn cờ ưu tiên đỏ cam trên App Bưu tá)');
      const linehaulNote = this.extractLineValue(section, '* Lưu ý Hỏa tốc 24h');
      const bullets: string[] = [];
      if (route) bullets.push(`• **Tuyến đường:** ${route}`);
      if (actualWeight) bullets.push(`• **Khối lượng thực tế:** ${actualWeight}`);
      if (volLine) bullets.push(`• **Quy đổi kích thước:** ${volLine}`);
      if (chargeable) bullets.push(`• **Trọng lượng tính cước:** ${chargeable}`);
      if (stdLine) bullets.push(`• **Gói Tiêu chuẩn đường bộ:** ${stdLine}`);
      if (expLine) bullets.push(`• **Gói Hỏa tốc 24h Nội thành:** ${expLine}`);
      if (linehaulNote) bullets.push(`• **Lưu ý dịch vụ:** ${linehaulNote}`);
      return (
        `Dạ em chào anh/chị ạ. Dưới đây là **dự toán cước phí vận chuyển** từ hệ thống Nexus Logistics:\n\n` +
        `${bullets.join('\n')}\n\n` +
        `**Lưu ý:** Mức cước trên là **cước tạm tính** dựa trên thông tin anh/chị cung cấp. Cước chính thức có thể chênh lệch theo kết quả cân đo thực tế khi bưu tá nhận hàng hoặc tại bưu cục và sẽ được đối soát minh bạch ạ.`
      );
    }

    if (section.includes('[KHỞI TẠO BIỂU MẪU TẠO ĐƠN HÀNG KẾT HỢP (HYBRID INTERACTIVE ORDER FORM)]')) {
      const detailLines = section
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('+ '))
        .map((l) => `• ${l.slice(2)}`);
      return (
        `Dạ em đã mở sẵn **Biểu mẫu tạo đơn hàng** ngay bên dưới và tự động điền các thông tin anh/chị vừa cung cấp:\n\n` +
        (detailLines.length > 0 ? `${detailLines.join('\n')}\n\n` : '') +
        `Anh/chị vui lòng kiểm tra, bổ sung địa chỉ chi tiết nếu cần rồi bấm nút **"Xác nhận gửi thông tin"** ngay bên dưới để hoàn tất nhé ạ.`
      );
    }

    if (section.includes('[MỞ BIỂU MẪU TẠO ĐƠN HÀNG TƯƠNG TÁC]')) {
      return `Dạ em đã mở sẵn **Biểu mẫu tạo đơn hàng** với thông tin tài khoản của anh/chị ở ngay bên dưới ạ. Anh/chị vui lòng điền thông tin người nhận, địa chỉ và hàng hóa rồi bấm nút **"Xác nhận gửi thông tin"** để tạo đơn nhé ạ.`;
    }

    if (section.includes('[DANH SÁCH CÁC ĐƠN HÀNG GẦN ĐÂY CỦA TÀI KHOẢN')) {
      const total = this.extractLineValue(section, '- Tổng số đơn tìm thấy', '').replace(/\.$/, '');
      return `Dạ em chào anh/chị ạ. Hệ thống đã hiển thị ${total || 'các đơn hàng gần đây'} ở các thẻ vận đơn ngay bên dưới, anh/chị bấm chọn đơn cần kiểm tra chi tiết hoặc thao tác nhé ạ.`;
    }

    if (section.includes('[THÔNG TIN TRA CỨU ĐƠN HÀNG MÃ') || section.includes('[XÁC THỰC THÀNH CÔNG SỐ ĐIỆN THOẠI NGƯỜI NHẬN')) {
      const lines = section
        .split('\n')
        .filter((l) => !l.startsWith('[') && !l.includes('HƯỚNG DẪN') && !l.includes('NGUYÊN TẮC'))
        .map((l) => l.trim())
        .filter(Boolean);
      return `Dạ thông tin hành trình vận đơn của anh/chị đây ạ:\n\n${lines.join('\n')}`;
    }

    return null;
  }
}
