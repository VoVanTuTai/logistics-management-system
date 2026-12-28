/**
 * Stage-0 Zero-Trust PII Masker & Outbound LLM Privacy Guard.
 *
 * Redacts personal identifiable information (Vietnamese phone numbers, full names,
 * detailed street addresses, email addresses, and CCCD/bank account numbers)
 * BEFORE any prompt, history, tool context, or embedding query leaves the server
 * to External LLM providers (Groq, Google Gemini, OpenAI, OpenRouter, NVIDIA NIM).
 *
 * Preserves logistics operational identifiers:
 * - Shipment tracking codes (e.g., 333732877053, 101..., NX-..., SPX...)
 * - Administrative regions (Ward / District / Province) for routing & hub resolution
 * - Pricing, weight, dimensions, and claim codes (CLM-...)
 */

export type PiiCategory = 'phone' | 'name' | 'address' | 'email' | 'id_number';
export type PiiMaskMode = 'display' | 'tokenized';

export interface PiiMaskOptions {
  /**
   * - 'display' (default): human-readable masking (090****456, N****n V*n A, ***) for prose synthesis.
   * - 'tokenized': collision-free indexed placeholders ([PHONE_1], [PERSON_1], [ADDR_1]) for structured Tool Calling & exact local rehydration.
   */
  mode?: PiiMaskMode;
}

export interface PiiMaskResult {
  maskedText: string;
  redacted: boolean;
  categories: PiiCategory[];
  /** Request-scoped local map (maskedValue -> originalValue) for in-memory tool-arg rehydration only */
  vault: Map<string, string>;
}

const TOKEN_PREFIX: Record<PiiCategory, string> = {
  phone: 'PHONE',
  name: 'PERSON',
  address: 'ADDR',
  email: 'EMAIL',
  id_number: 'ID',
};

const GENERIC_NON_PERSON_LABELS = new Set([
  'khach hang',
  'khach vang lai',
  'quy khach',
  'khong ro',
  'chua cap nhat',
  'buu ta tuyen',
  'buu ta',
  'nguoi dung',
  'shop',
  'merchant',
  'customer',
  'guest',
  'admin',
  'nexus logistics',
  'nexus express',
]);

function normalizeKey(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function maskVietnameseNameValue(name?: string): string {
  if (!name) return '';
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes('*')) return trimmed;
  if (GENERIC_NON_PERSON_LABELS.has(normalizeKey(trimmed))) return trimmed;

  const parts = trimmed.split(/\s+/);
  return parts
    .map((p) => (p.length > 2 ? p[0] + '*'.repeat(p.length - 2) + p[p.length - 1] : p[0] + '*'))
    .join(' ');
}

export function maskPhoneValue(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  let normalized = digits;
  if (digits.startsWith('84') && digits.length === 11) {
    normalized = '0' + digits.slice(2);
  }
  if (normalized.length < 9) return phone;
  return `${normalized.slice(0, 3)}****${normalized.slice(-3)}`;
}

export function maskAddressValue(addr?: string): string {
  if (!addr) return '';
  const trimmed = addr.trim();
  if (!trimmed || trimmed.startsWith('***')) return trimmed;

  const parts = trimmed.split(/,\s*/);
  if (parts.length > 1) {
    // Keep administrative region (Ward/District/Province), redact house number & street
    const adminIdx = parts.findIndex((seg) =>
      /^(?:phường|phuong|p\.|xã|xa|thị\s*trấn|thi\s*tran|quận|quan|q\.|huyện|huyen|tp\.?|thành\s*phố|thanh\s*pho|tỉnh|tinh)\b/i.test(
        seg.trim(),
      ),
    );
    if (adminIdx > 0) {
      return `***, ${parts.slice(adminIdx).join(', ')}`;
    }
    return `***, ${parts.slice(1).join(', ')}`;
  }

  return '***';
}

function maskEmailValue(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  return `${local[0]}***@${domain}`;
}

function maskIdNumberValue(digits: string): string {
  if (digits.length < 7) return '***';
  return `${digits.slice(0, 3)}${'*'.repeat(Math.max(3, digits.length - 6))}${digits.slice(-3)}`;
}

/**
 * Redact PII from any free-form text, prompt, or operational context before sending to External LLMs.
 * Pass a shared `vault` Map across multiple strings in the same request when local rehydration is needed.
 */
export function maskPiiForExternalLlm(
  text: string,
  sharedVault?: Map<string, string>,
  options?: PiiMaskOptions,
): PiiMaskResult {
  const vault = sharedVault ?? new Map<string, string>();
  const mode: PiiMaskMode = options?.mode ?? 'display';
  if (!text || typeof text !== 'string') {
    return { maskedText: text || '', redacted: false, categories: [], vault };
  }

  const foundCategories = new Set<PiiCategory>();
  let out = text;

  const findExistingToken = (category: PiiCategory, original: string): string | null => {
    const prefix = `[${TOKEN_PREFIX[category]}_`;
    const normOrig = original.trim();
    for (const [token, stored] of vault.entries()) {
      if (token.startsWith(prefix) && stored.trim() === normOrig) {
        return token;
      }
    }
    return null;
  };

  const nextToken = (category: PiiCategory): string => {
    const prefix = `[${TOKEN_PREFIX[category]}_`;
    let maxIdx = 0;
    for (const token of vault.keys()) {
      if (token.startsWith(prefix) && token.endsWith(']')) {
        const idx = parseInt(token.slice(prefix.length, -1), 10);
        if (Number.isFinite(idx) && idx > maxIdx) maxIdx = idx;
      }
    }
    return `${prefix}${maxIdx + 1}]`;
  };

  const record = (category: PiiCategory, original: string, displayMasked: string): string => {
    const cleanOrig = original.trim();
    if (!cleanOrig) return original;
    // Do not re-mask an already tokenized placeholder
    if (/^\[(?:PHONE|PERSON|ADDR|EMAIL|ID)_\d+\]$/.test(cleanOrig)) {
      return original;
    }

    if (mode === 'tokenized') {
      if (category === 'name' && GENERIC_NON_PERSON_LABELS.has(normalizeKey(cleanOrig))) {
        return original;
      }
      const existing = findExistingToken(category, cleanOrig);
      const token = existing ?? nextToken(category);
      foundCategories.add(category);
      if (!vault.has(token)) {
        vault.set(token, cleanOrig);
      }
      return token;
    }

    if (displayMasked && displayMasked !== original) {
      foundCategories.add(category);
      if (!vault.has(displayMasked)) {
        vault.set(displayMasked, original);
      }
    }
    return displayMasked;
  };

  const maskAddressPreservingAdmin = (addrRaw: string): string => {
    const trimmed = addrRaw.trim();
    if (!trimmed || trimmed.startsWith('***') || /^\[ADDR_\d+\]/.test(trimmed)) {
      return addrRaw;
    }
    const parts = trimmed.split(/,\s*/);
    if (parts.length > 1) {
      const adminIdx = parts.findIndex((seg) =>
        /^(?:phường|phuong|p\.|xã|xa|thị\s*trấn|thi\s*tran|quận|quan|q\.|huyện|huyen|tp\.?|thành\s*phố|thanh\s*pho|tỉnh|tinh)\b/i.test(
          seg.trim(),
        ),
      );
      const cutIdx = adminIdx > 0 ? adminIdx : 1;
      const streetPart = parts.slice(0, cutIdx).join(', ').trim();
      const adminPart = parts.slice(cutIdx).join(', ').trim();
      const streetToken = record('address', streetPart, '***');
      return `${streetToken}, ${adminPart}`;
    }
    return record('address', trimmed, '***');
  };

  // 1. Mask Email addresses
  out = out.replace(
    /\b([A-Za-z0-9._%+-]{2,}@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
    (match) => record('email', match, maskEmailValue(match)),
  );

  // 2. Mask labeled CCCD / CMND / Bank Account Numbers (STK)
  out = out.replace(
    /(\b(?:cccd|cmnd|căn\s*cước|can\s*cuoc|số\s*tài\s*khoản|so\s*tai\s*khoan|stk|tài\s*khoản\s*ngân\s*hàng)\s*[:#]?\s*)(\d{9,16})\b/gi,
    (_m, prefix: string, digits: string) => `${prefix}${record('id_number', digits, maskIdNumberValue(digits))}`,
  );

  // 3a. Mask explicitly labeled Phone Numbers (including test/landline numbers like "SĐT 0123456789")
  out = out.replace(
    /(\b(?:sđt|sdt|số\s*điện\s*thoại|so\s*dien\s*thoai|điện\s*thoại|đt|tel|phone)(?:\s*(?:người\s*(?:gửi|nhận)|liên\s*hệ))?\s*[:\-]?\s*)((?:\+?84|0)(?:[\s.\-]?\d){8,10})(?!\d)/gi,
    (_m, prefix: string, phoneRaw: string) => {
      const digits = phoneRaw.replace(/\D/g, '');
      if (digits.length < 9 || digits.length > 11) return `${prefix}${phoneRaw}`;
      return `${prefix}${record('phone', phoneRaw.trim(), maskPhoneValue(phoneRaw))}`;
    },
  );

  // 3b. Mask unlabeled Vietnamese Phone Numbers (03/05/07/08/09 + 8 digits, or +84/84 + [35789] + 8 digits)
  // Carefully avoids 12-digit shipment tracking codes like 333732877053 or 101...
  out = out.replace(
    /(?<!\d)(?:\+?84|0)[35789](?:[\s.\-]?\d){8}(?!\d)/g,
    (match) => {
      const digits = match.replace(/\D/g, '');
      const validLength =
        (digits.startsWith('0') && digits.length === 10) ||
        (digits.startsWith('84') && digits.length === 11);
      if (!validLength) return match;
      return record('phone', match, maskPhoneValue(match));
    },
  );

  // 4. Mask labeled addresses (e.g. "- Địa chỉ nhận hàng (Nơi giao đến): Số 45 Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh")
  out = out.replace(
    /((?:địa\s*chỉ\s*(?:nhận\s*hàng|giao\s*hàng|lấy\s*hàng|người\s*nhận|người\s*gửi|chi\s*tiết|mới)?(?:\s*\([^)]*\))?|nơi\s*giao\s*đến)\s*:\s*)([^\n]+)/gi,
    (_m, prefix: string, addrRaw: string) => {
      const trimmed = addrRaw.trim();
      if (!trimmed || /^(?:chưa\s*cập\s*nhật|không\s*rõ|\*\*\*|\[ADDR_\d+\])/i.test(trimmed)) {
        return `${prefix}${addrRaw}`;
      }
      return `${prefix}${maskAddressPreservingAdmin(trimmed)}`;
    },
  );

  // 5. Mask inline street addresses in natural Vietnamese text (house number 1-5 digits + street before Phường/Quận/Huyện/TP)
  out = out.replace(
    /(?:(?:số[ \t]*(?:nhà[ \t]*)?|địa[ \t]*chỉ[ \t]*(?:là[ \t]*)?)?(?<!\d)\d{1,5}[A-Za-z]?(?:\/\d{1,4}[A-Za-z]?)*)[ \t]+(?:đường[ \t]+|hẻm[ \t]+|ngõ[ \t]+|phố[ \t]+)?[^,\n.;]{2,45}(?=[ \t]*,[ \t]*(?:phường|phuong|p\.|xã|xa|thị[ \t]*trấn|quận|quan|q\.|huyện|huyen|tp\.?|thành[ \t]*phố|tỉnh)\b)/gi,
    (match) => {
      // Do not redact weights/dimensions/currency like "5kg, Quận 1" or "120cm, TP.HCM"
      if (/(?:\d\s*(?:kg|g|gram|cm|mm|m|lần|cuộc|giờ|phút|k|đ|d)\b|\b(?:kg|gram|cm|mm|triệu|vnd|vnđ|đồng|nặng|cân|kích\s*thước|đơn|mã)\b)/i.test(match)) {
        return match;
      }
      const prefixMatch = match.match(/^(địa\s*chỉ\s*(?:là\s*)?)/i);
      const lead = prefixMatch ? prefixMatch[1] : '';
      const rawStreet = match.slice(lead.length).trim();
      if (!rawStreet || rawStreet.startsWith('***') || /^\[ADDR_\d+\]/.test(rawStreet)) return match;
      return `${lead}${record('address', rawStreet, '***')}`;
    },
  );

  // 6. Mask labeled Person Names in tool context / system prompts
  // 6a. Line-anchored labels: "- Người gửi: Nguyễn Văn A (Số 12 Lê Lợi, Phường Bến Thành, Quận 1)"
  // Anchored to start of line / bullet so "Số điện thoại người nhận:" is NOT mis-matched as "Người nhận:"
  out = out.replace(
    /((?:^|\n)[ \t]*(?:[-*•][ \t]*)?(?:người\s*gửi|người\s*nhận|bưu\s*tá\s*phụ\s*trách(?:\s*phát)?|tên\s*người\s*dùng\s*\/\s*tên\s*hiển\s*thị|họ\s*(?:và\s*)?tên|tên\s*(?:khách\s*hàng|người\s*nhận|người\s*gửi)|khách\s*đang\s*chat)\s*:\s*)([^\n(]+?)(\s*\(([^)\n]+)\))?(?=\n|$)/gi,
    (_m, prefix: string, rawName: string, parenFull = '', parenInner = '') => {
      const cleanName = rawName.trim();
      const maskedName = record('name', cleanName, maskVietnameseNameValue(cleanName));

      if (!parenFull) {
        return `${prefix}${maskedName}`;
      }

      // Preserve role tag like "(Khách hàng)" / "(Shop)" or "(SĐT: 090****456)"
      const normInner = normalizeKey(parenInner);
      if (
        normInner === 'khach hang' ||
        normInner === 'shop' ||
        normInner === 'merchant' ||
        normInner === 'customer' ||
        normInner.startsWith('sdt:') ||
        parenInner.includes('****') ||
        parenInner.includes('[PHONE_')
      ) {
        return `${prefix}${maskedName}${parenFull}`;
      }

      // Otherwise treat parenthetical after Người gửi as an address and mask it too
      const maskedAddr = maskAddressPreservingAdmin(parenInner.trim());
      return `${prefix}${maskedName} (${maskedAddr})`;
    },
  );

  // 6b. Greeting / identity context: "Chào anh/chị <Name> thân thiện" or "Tên <Name>, User ID:"
  out = out.replace(
    /(Chào\s+anh\/chị\s+)([^\n]+?)(\s+thân\s+thiện)/gi,
    (_m, lead: string, rawName: string, tail: string) =>
      `${lead}${record('name', rawName.trim(), maskVietnameseNameValue(rawName.trim()))}${tail}`,
  );
  out = out.replace(
    /(Tên\s+)([^,\n]+?)(,\s*User\s*ID\s*:)/gi,
    (_m, lead: string, rawName: string, tail: string) =>
      `${lead}${record('name', rawName.trim(), maskVietnameseNameValue(rawName.trim()))}${tail}`,
  );

  // 6c. Inline party labels & natural self-introduction / recipient name in user message:
  // e.g. "Người gửi Nguyễn Văn A", "Người nhận Trần Thị B", "Tôi là Nguyễn Văn An", "gửi cho anh Lê Minh Quân"
  out = out.replace(
    /((?:^|[\s,.;:])(?:[Nn]gười\s+(?:gửi|nhận)(?:\s+là|\s*[:\-])?|[Bb]ên\s+(?:gửi|nhận)(?:\s+là|\s*[:\-])?|[Tt]ôi\s+(?:tên\s+)?là|[Mm]ình\s+(?:tên\s+)?là|[Ee]m\s+(?:tên\s+)?là|[Tt]ên\s+(?:tôi|mình|em)\s+là|[Hh]ọ\s+(?:và\s+)?tên\s+(?:là\s+)?|[Gg]ửi\s+cho\s+(?:anh|chị|bạn|ông|bà))\s+)([A-ZÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđA-Z]*(?:\s+[A-ZÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđA-Z]*){1,4})/g,
    (_m, prefix: string, rawName: string) => {
      const trimmedName = rawName.trim();
      if (/^(?:trả|thanh\s*toán|chịu|bao\s*ship)/i.test(trimmedName)) {
        return `${prefix}${rawName}`;
      }
      return `${prefix}${record('name', trimmedName, maskVietnameseNameValue(trimmedName))}`;
    },
  );

  return {
    maskedText: out,
    redacted: foundCategories.size > 0,
    categories: Array.from(foundCategories),
    vault,
  };
}

/**
 * Locally re-hydrates masked PII tokens inside structured tool arguments returned by an External LLM Tool Router.
 * The re-hydration occurs strictly in server memory so backend tools (e.g. trackShipment BOLA verification)
 * can operate on the real value while the External LLM never saw raw PII.
 */
export function rehydrateToolArgsFromVault(
  args: Record<string, any>,
  vault: Map<string, string>,
): Record<string, any> {
  if (!args || typeof args !== 'object' || vault.size === 0) {
    return args;
  }

  const sortedEntries = Array.from(vault.entries()).sort(
    (a, b) => b[0].length - a[0].length,
  );

  const rehydrateValue = (val: any): any => {
    if (typeof val === 'string') {
      let restored = val;
      for (const [masked, original] of sortedEntries) {
        if (restored.includes(masked)) {
          restored = restored.split(masked).join(original);
        }
      }
      return restored;
    }
    if (Array.isArray(val)) {
      return val.map(rehydrateValue);
    }
    if (val && typeof val === 'object') {
      const next: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        next[k] = rehydrateValue(v);
      }
      return next;
    }
    return val;
  };

  return rehydrateValue(args);
}
