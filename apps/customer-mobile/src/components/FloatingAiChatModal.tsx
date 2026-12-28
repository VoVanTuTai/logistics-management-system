import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Image,
  Keyboard,
  Linking,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import {
  ALL_VIETNAMESE_PROVINCES,
  removeAccents,
  getWardsForProvinceName,
  resolveHubForAddress,
  parseWardAndDistrict,
  type ResolvedWard,
} from '../utils/vietnamProvincesData';
import { normalizeLocation } from '../utils/hubMatching';
import { customerApiClient } from '../services/api/client';
import { authStore, useAuthSession } from '../store/authStore';
import { appEnv } from '../utils/env';
import { ClaimTicketForm, type ClaimTicketData, type ClaimFormDefaults } from './ClaimTicketForm';
import { CustomerComplaintsModal } from './CustomerComplaintsModal';
import { cskhApi } from '../services/api/cskh.api';
import { copyToClipboard } from '../utils/clipboard';
import { colors, spacing, shadows, borderRadius } from '../theme';

export interface ShipmentCard {
  code: string;
  status?: string;
  statusText?: string;
  itemName?: string;
  receiverCity?: string;
  receiverName?: string;
  codAmount?: number;
  createdAt?: string;
}

export interface ActionChip {
  label: string;
  query: string;
  icon?: string;
}

export interface RedeliveryDateOptionMobile {
  isoDate: string;
  label: string;
  shortLabel: string;
  weekday: string;
}

export interface RedeliveryConfirmationMobile {
  trackingCode: string;
  preferredTime: string;
  selectedDate?: string;
  selectedTimeSlot?: string;
  minDate?: string;
  maxDate?: string;
  maxHoldDays?: number;
  allowedDates?: RedeliveryDateOptionMobile[];
  timeSlots?: string[];
  holdPolicyText?: string;
  itemName?: string;
  receiverName?: string;
  receiverPhone?: string;
  receiverAddress?: string;
  destinationHubName?: string;
  currentStatusText?: string;
  feePolicy: string;
}

export interface RedeliverySubmitPayloadMobile {
  trackingCode: string;
  selectedDate: string;
  timeSlot: string;
  preferredTime: string;
}

export interface OrderPaymentQrMobile {
  paymentRef: string;
  transferMemo: string;
  amount: number;
  codAmount: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  bin: string;
  qrUrl: string;
  expiresAt: string;
}

const DEFAULT_REDELIVERY_SLOTS_MOBILE = [
  'Sáng (08:30 - 11:30)',
  'Chiều (13:30 - 17:30)',
  'Tối (18:00 - 20:30)',
  'Trong giờ hành chính',
];

function formatIsoDateViMobile(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function buildFallbackRedeliveryDatesMobile(maxHoldDays = 5): RedeliveryDateOptionMobile[] {
  const now = new Date();
  const startOffset = now.getHours() < 17 ? 0 : 1;
  const wdShort = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const wdFull = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const out: RedeliveryDateOptionMobile[] = [];
  for (let offset = startOffset; offset <= maxHoldDays; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const isoDate = `${yyyy}-${mm}-${dd}`;
    const shortLabel = `${dd}/${mm}`;
    const prefix = offset === 0 ? 'Hôm nay' : offset === 1 ? 'Ngày mai' : wdFull[d.getDay()];
    out.push({
      isoDate,
      label: `${prefix} (${shortLabel})`,
      shortLabel,
      weekday: offset === 0 ? 'Hôm nay' : offset === 1 ? 'Ngày mai' : wdShort[d.getDay()],
    });
  }
  return out;
}

const InlineRedeliveryCalendarFormMobile: React.FC<{
  conf: RedeliveryConfirmationMobile;
  resolved?: 'CONFIRMED' | 'CANCELLED';
  confirmedSummary?: string;
  disabled?: boolean;
  onConfirm: (payload: RedeliverySubmitPayloadMobile) => void;
  onCancel: () => void;
}> = ({ conf, resolved, confirmedSummary, disabled, onConfirm, onCancel }) => {
  const maxHoldDays = conf.maxHoldDays || 5;
  const allowedDates =
    conf.allowedDates && conf.allowedDates.length > 0
      ? conf.allowedDates
      : buildFallbackRedeliveryDatesMobile(maxHoldDays);
  const minDate = conf.minDate || allowedDates[0]?.isoDate || '';
  const maxDate = conf.maxDate || allowedDates[allowedDates.length - 1]?.isoDate || '';
  const timeSlots =
    conf.timeSlots && conf.timeSlots.length > 0 ? conf.timeSlots : DEFAULT_REDELIVERY_SLOTS_MOBILE;

  const initialDate =
    conf.selectedDate && conf.selectedDate >= minDate && conf.selectedDate <= maxDate
      ? conf.selectedDate
      : allowedDates.find((d) => d.weekday === 'Ngày mai')?.isoDate || minDate;

  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>(
    conf.selectedTimeSlot && timeSlots.includes(conf.selectedTimeSlot)
      ? conf.selectedTimeSlot
      : timeSlots[0],
  );

  const isDateInRange = Boolean(selectedDate) && selectedDate >= minDate && selectedDate <= maxDate;
  const selectedFormatted = `${selectedTimeSlot} - Ngày ${formatIsoDateViMobile(selectedDate)}`;
  const policyText =
    conf.holdPolicyText ||
    `Bưu cục phát giữ đơn miễn phí tối đa 0${maxHoldDays} ngày (từ ${formatIsoDateViMobile(minDate)} đến ${formatIsoDateViMobile(maxDate)}), hỗ trợ tối đa 03 lần phát miễn phí (0 VNĐ).`;

  return (
    <View style={formStyles.confirmationCard}>
      <View style={formStyles.confHeader}>
        <Text style={formStyles.confTitle}>Chọn lịch &amp; xác nhận hẹn giao lại</Text>
        <View
          style={[
            formStyles.confBadge,
            resolved === 'CONFIRMED' && { backgroundColor: '#DCFCE7' },
            resolved === 'CANCELLED' && { backgroundColor: '#F1F5F9' },
          ]}
        >
          <Text
            style={[
              formStyles.confBadgeText,
              resolved === 'CONFIRMED' && { color: '#15803D' },
              resolved === 'CANCELLED' && { color: '#64748B' },
            ]}
          >
            {resolved === 'CONFIRMED' ? 'Đã xác nhận' : resolved === 'CANCELLED' ? 'Đã hủy' : 'Chờ chọn lịch'}
          </Text>
        </View>
      </View>

      <View
        style={{
          backgroundColor: '#FFFBEB',
          borderColor: '#FDE68A',
          borderWidth: 1,
          borderRadius: 8,
          padding: 7,
          marginBottom: 8,
        }}
      >
        <Text style={{ fontSize: 10.5, color: '#92400E', lineHeight: 15 }}>
          <Text style={{ fontWeight: '700' }}>Chính sách giữ đơn: </Text>
          {policyText}
        </Text>
      </View>

      <View style={formStyles.confBody}>
        <Text style={formStyles.confLine}>
          Mã vận đơn: <Text style={formStyles.confBold}>{conf.trackingCode}</Text>
        </Text>
        {conf.itemName ? (
          <Text style={formStyles.confLine}>
            Hàng hóa: <Text style={formStyles.confBold}>{conf.itemName}</Text>
          </Text>
        ) : null}
        {conf.receiverName ? (
          <Text style={formStyles.confLine}>
            Người nhận:{' '}
            <Text style={formStyles.confBold}>
              {conf.receiverName}
              {conf.receiverPhone ? ` (${conf.receiverPhone})` : ''}
            </Text>
          </Text>
        ) : null}
        {conf.receiverAddress ? (
          <Text style={formStyles.confLine}>
            Địa chỉ giao: <Text style={formStyles.confBold}>{conf.receiverAddress}</Text>
          </Text>
        ) : null}
      </View>

      {resolved ? (
        <View style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#DBEAFE' }}>
          <Text style={formStyles.confLine}>
            Lịch hẹn: <Text style={formStyles.confBold}>{confirmedSummary || conf.preferredTime}</Text>
          </Text>
          <Text style={[formStyles.confFee, { marginTop: 3, color: '#15803D' }]}>
            Phí phát lại: {conf.feePolicy}
          </Text>
        </View>
      ) : (
        <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#DBEAFE' }}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E293B', marginBottom: 6 }}>
            1. Chọn ngày giao lại ({formatIsoDateViMobile(minDate)} – {formatIsoDateViMobile(maxDate)})
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {allowedDates.map((d) => {
              const active = selectedDate === d.isoDate;
              return (
                <TouchableOpacity
                  key={d.isoDate}
                  disabled={disabled}
                  onPress={() => setSelectedDate(d.isoDate)}
                  style={{
                    width: '31%',
                    paddingVertical: 6,
                    paddingHorizontal: 4,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: active ? '#2563EB' : '#CBD5E1',
                    backgroundColor: active ? '#2563EB' : '#FFFFFF',
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 9.5, color: active ? '#DBEAFE' : '#64748B', fontWeight: '600' }}>
                    {d.weekday}
                  </Text>
                  <Text style={{ fontSize: 11, color: active ? '#FFFFFF' : '#0F172A', fontWeight: '700' }}>
                    {d.shortLabel}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E293B', marginBottom: 6 }}>
            2. Chọn khung giờ nhận hàng
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {timeSlots.map((slot) => {
              const active = selectedTimeSlot === slot;
              return (
                <TouchableOpacity
                  key={slot}
                  disabled={disabled}
                  onPress={() => setSelectedTimeSlot(slot)}
                  style={{
                    width: '48%',
                    paddingVertical: 6,
                    paddingHorizontal: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: active ? '#2563EB' : '#CBD5E1',
                    backgroundColor: active ? '#2563EB' : '#FFFFFF',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      color: active ? '#FFFFFF' : '#334155',
                      fontWeight: active ? '700' : '500',
                    }}
                  >
                    {slot}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderColor: '#DBEAFE',
              borderWidth: 1,
              borderRadius: 8,
              padding: 7,
              marginBottom: 8,
            }}
          >
            <Text style={{ fontSize: 10.5, color: '#475569' }}>
              Lịch đã chọn:{' '}
              <Text style={{ fontWeight: '700', color: '#1D4ED8' }}>{selectedFormatted}</Text>
            </Text>
            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#15803D', marginTop: 2 }}>
              Phí phát lại: {conf.feePolicy}
            </Text>
          </View>

          <View style={formStyles.confBtnRow}>
            <TouchableOpacity
              style={[formStyles.confConfirmBtn, (disabled || !isDateInRange) && { opacity: 0.55 }]}
              disabled={disabled || !isDateInRange}
              onPress={() =>
                onConfirm({
                  trackingCode: conf.trackingCode,
                  selectedDate,
                  timeSlot: selectedTimeSlot,
                  preferredTime: selectedFormatted,
                })
              }
            >
              <Text style={formStyles.confConfirmText}>Xác nhận hẹn giao lại</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[formStyles.confCancelBtn, disabled && { opacity: 0.6 }]}
              disabled={disabled}
              onPress={onCancel}
            >
              <Text style={formStyles.confCancelText}>Hủy</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
};

const InlineOrderPaymentQrCardMobile: React.FC<{
  qr: OrderPaymentQrMobile;
  resolved?: 'PAID' | 'CANCELLED';
  disabled?: boolean;
  onConfirmPaid: () => void;
  onCancel: () => void;
}> = ({ qr, resolved, disabled, onConfirmPaid, onCancel }) => {
  const [copiedField, setCopiedField] = useState<'acc' | 'memo' | null>(null);

  const handleCopy = (value: string, field: 'acc' | 'memo', label: string) => {
    copyToClipboard(value, label);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  };

  return (
    <View style={formStyles.qrCard}>
      <View style={formStyles.confHeader}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Ionicons name="qr-code-outline" size={15} color="#1D4ED8" />
          <Text style={formStyles.confTitle}>Thanh toán cước VietQR</Text>
        </View>
        <View
          style={[
            formStyles.confBadge,
            resolved === 'PAID'
              ? { backgroundColor: '#D1FAE5' }
              : resolved === 'CANCELLED'
                ? { backgroundColor: '#E2E8F0' }
                : undefined,
          ]}
        >
          <Text
            style={[
              formStyles.confBadgeText,
              resolved === 'PAID'
                ? { color: '#065F46' }
                : resolved === 'CANCELLED'
                  ? { color: '#475569' }
                  : undefined,
            ]}
          >
            {resolved === 'PAID'
              ? 'Đã thanh toán'
              : resolved === 'CANCELLED'
                ? 'Đã hủy'
                : 'Chưa tạo đơn'}
          </Text>
        </View>
      </View>

      <View style={formStyles.qrAmountBanner}>
        <View>
          <Text style={formStyles.qrAmountLabel}>CƯỚC NGƯỜI GỬI THANH TOÁN</Text>
          <Text style={formStyles.qrAmountValue}>
            {Number(qr.amount || 0).toLocaleString('vi-VN')} đ
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={formStyles.qrAmountLabel}>NGƯỜI NHẬN TRẢ</Text>
          <Text style={formStyles.qrCodValue}>
            {Number(qr.codAmount || 0) > 0
              ? `${Number(qr.codAmount).toLocaleString('vi-VN')} đ`
              : '0 đ'}
          </Text>
        </View>
      </View>

      {!resolved && (
        <>
          <View style={formStyles.qrImageWrap}>
            <Image
              source={{ uri: qr.qrUrl }}
              style={formStyles.qrImage}
              resizeMode="contain"
            />
            <Text style={formStyles.qrImageHint}>
              Mở App Ngân hàng bất kỳ để quét mã VietQR
            </Text>
          </View>

          <View style={formStyles.qrBankBox}>
            <View style={formStyles.qrBankRow}>
              <Text style={formStyles.qrBankLabel}>Ngân hàng</Text>
              <Text style={formStyles.qrBankVal}>{qr.bankName}</Text>
            </View>
            <View style={formStyles.qrBankRow}>
              <Text style={formStyles.qrBankLabel}>Số tài khoản</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={formStyles.qrBankMono}>{qr.accountNumber}</Text>
                <TouchableOpacity
                  style={formStyles.qrCopyChip}
                  onPress={() => handleCopy(qr.accountNumber, 'acc', 'số tài khoản')}
                >
                  <Text style={formStyles.qrCopyChipText}>
                    {copiedField === 'acc' ? 'Đã chép' : 'Chép'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
            <View style={formStyles.qrBankRow}>
              <Text style={formStyles.qrBankLabel}>Chủ tài khoản</Text>
              <Text style={formStyles.qrBankVal}>{qr.accountName}</Text>
            </View>
            <View style={formStyles.qrMemoBox}>
              <Text style={formStyles.qrMemoTitle}>NỘI DUNG CHUYỂN KHOẢN</Text>
              <View style={formStyles.qrMemoRow}>
                <Text style={formStyles.qrMemoCode}>{qr.transferMemo}</Text>
                <TouchableOpacity
                  style={formStyles.qrCopyChip}
                  onPress={() => handleCopy(qr.transferMemo, 'memo', 'nội dung chuyển khoản')}
                >
                  <Text style={formStyles.qrCopyChipText}>
                    {copiedField === 'memo' ? 'Đã chép' : 'Chép'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <View style={[formStyles.qrNoticeBox, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
            <Ionicons name="radio-button-on" size={14} color="#059669" />
            <Text style={[formStyles.qrNoticeText, { color: '#065F46' }]}>
              Đang tự động kiểm tra giao dịch VietQR từ ngân hàng. Ngay khi chuyển khoản thành công, trợ lý AI sẽ tự động tạo đơn và trả mã vận đơn ngay cho bạn.
            </Text>
          </View>

          <View style={formStyles.confBtnRow}>
            <TouchableOpacity
              style={[formStyles.qrPaidBtn, disabled && { opacity: 0.6 }]}
              disabled={disabled}
              onPress={onConfirmPaid}
            >
              <Text style={formStyles.confConfirmText}>Tôi đã thanh toán — Tạo đơn</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[formStyles.confCancelBtn, disabled && { opacity: 0.6 }]}
              disabled={disabled}
              onPress={onCancel}
            >
              <Text style={formStyles.confCancelText}>Hủy</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );
};

interface ChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  time: string;
  toolsUsed?: string[];
  citations?: { file: string; title: string; score: number }[];
  shipmentCards?: ShipmentCard[];
  actionChips?: ActionChip[];
  orderFormRequested?: boolean;
  orderFormData?: any;
  orderConfirmation?: any;
  orderConfirmationResolved?: 'CONFIRMED' | 'CANCELLED';
  orderPaymentQr?: OrderPaymentQrMobile;
  orderPaymentResolved?: 'PAID' | 'CANCELLED';
  claimFormRequested?: boolean;
  claimFormData?: ClaimFormDefaults;
  redeliveryConfirmation?: RedeliveryConfirmationMobile;
  redeliveryConfirmationResolved?: 'CONFIRMED' | 'CANCELLED';
  redeliveryConfirmedSummary?: string;
}

const QUICK_SUGGESTIONS = [
  {
    icon: 'add-circle-outline' as const,
    label: 'Tạo đơn ngay',
    query: 'Tôi muốn tạo đơn hàng',
  },
  {
    icon: 'search-outline' as const,
    label: 'Tra cứu bưu gửi',
    query: 'Tra cứu hành trình đơn hàng gần nhất của tôi',
  },
  {
    icon: 'cube-outline' as const,
    label: 'Đơn tôi vừa gửi',
    query: 'đơn hàng tôi vừa gửi sao rồi',
  },
  {
    icon: 'car-outline' as const,
    label: 'Bưu tá qua lấy',
    query: 'Tôi muốn gửi một kiện hàng, bưu tá có qua lấy tận nơi không?',
  },
  {
    icon: 'calculator-outline' as const,
    label: 'Dự toán cước IATA',
    query: 'Dự toán cước bưu kiện tiêu chuẩn 2kg từ TP.HCM đi Hà Nội',
  },
  {
    icon: 'warning-outline' as const,
    label: 'Khiếu nại đơn hàng',
    query: 'Mở form khiếu nại',
  },
  {
    icon: 'shield-checkmark-outline' as const,
    label: 'Đồng kiểm & Bồi thường',
    query: 'Chính sách đồng kiểm và bồi thường hàng dễ vỡ khi bể',
  },
  {
    icon: 'return-up-back-outline' as const,
    label: 'Cước hoàn bom hàng',
    query: 'Quy định thu cước chuyển hoàn khi người nhận từ chối nhận hàng',
  },
  {
    icon: 'call-outline' as const,
    label: 'Tổng đài viên CSKH',
    query: 'Tôi muốn gặp trực tiếp chuyên viên CSKH để giục giao gấp',
  },
];

interface FloatingAiChatModalProps {
  visible: boolean;
  onClose: () => void;
  onRequireLogin?: () => void;
}

interface FormattedMessageProps {
  text: string;
  isUser: boolean;
  onInternalLinkPress?: (path: string) => void;
}

const RenderFormattedMessage: React.FC<FormattedMessageProps> = ({ text, isUser, onInternalLinkPress }) => {
  if (isUser) {
    return <Text style={[styles.messageText, styles.messageTextUser]}>{text}</Text>;
  }

  // 1. Tiền xử lý: chuẩn hóa công thức toán LaTeX sang văn bản thuần túy, dọn sạch backticks, dấu sao thô, bảng và phân cách
  const cleanText = text
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1) / $2')
    .replace(/\\(?:text|mathrm|mathbf|textit)\{([^}]*)\}/g, '$1')
    .replace(/\\times\b/g, 'x')
    .replace(/\\cdot\b/g, 'x')
    .replace(/\\div\b/g, '/')
    .replace(/\\le\b/g, '<=')
    .replace(/\\ge\b/g, '>=')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\$([^\$\n]+)\$/g, '$1')
    .replace(/\/\s*6\.000\b/g, '/ 6000')
    .replace(/\((\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\)\s*\/\s*6000/g, '($1x$2x$3)/6000')
    .replace(/(?:^|[^\w(])(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*\/\s*6000/g, ' ($1x$2x$3)/6000')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/`/g, '')
    .replace(/^\s*\*{3,}\s*$/gm, '---')
    // Sửa lỗi lệch sao (*tiêu đề** -> **tiêu đề**, **tiêu đề* -> **tiêu đề**) mà không làm hỏng **** trong SĐT ẩn
    .replace(/(^|[^*\w])\*([^*\n]+)\*\*(?!\*)/g, '$1**$2**')
    .replace(/(?<!\*)\*\*([^*\n]+)\*([^\*\w]|$)/g, '**$1**$2')
    // Chuẩn hóa đường kẻ ngang (-- hoặc ---)
    .replace(/^\s*--+\s*$/gm, '---')
    // Loại bỏ dòng trống xen giữa các hàng của bảng markdown
    .replace(/(\|.*?\|)\s*\n\s*\n\s*(\|)/g, '$1\n$2')
    .replace(/(^|\n)\s*([•\-\*])\s*\n+(\s*)/g, '$1• ');

  const rawLines = cleanText.split('\n');
  const lines: string[] = [];
  for (const line of rawLines) {
    if (line.trim() === '' && lines.length > 0 && lines[lines.length - 1].trim() === '') {
      continue;
    }
    lines.push(line);
  }

  // Phân tách và hiển thị in đậm **...** và liên kết markdown [Nhãn](url)
  const renderInlineBold = (content: string, keyPrefix: string) => {
    const tokenRegex = /(\*\*.*?\*\*|\[[^\]]+\]\((?:https?:\/\/[^\s)]+|\/[^\s)]+)\))/g;
    const parts = content.split(tokenRegex);
    return parts.map((part, pIdx) => {
      if (!part) return null;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <Text key={`${keyPrefix}-b-${pIdx}`} style={styles.boldTextBot}>
            {part.slice(2, -2)}
          </Text>
        );
      }
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)$/.exec(part);
      if (linkMatch) {
        const [, label, targetUrl] = linkMatch;
        return (
          <Text
            key={`${keyPrefix}-l-${pIdx}`}
            style={styles.inlineLinkBot}
            onPress={() => {
              if (targetUrl.startsWith('/')) {
                onInternalLinkPress?.(targetUrl);
              } else {
                void Linking.openURL(targetUrl).catch(() => {});
              }
            }}
          >
            {label}
          </Text>
        );
      }
      return (
        <Text key={`${keyPrefix}-t-${pIdx}`} style={styles.messageTextBot}>
          {part}
        </Text>
      );
    });
  };

  // Gom các dòng bảng markdown (| cột 1 | cột 2 |) thành khối bảng
  type MobileRenderBlock =
    | { type: 'table'; headers: string[]; rows: string[][] }
    | { type: 'line'; line: string };

  const blocks: MobileRenderBlock[] = [];
  let currentTableLines: string[] = [];

  const flushTable = () => {
    if (currentTableLines.length >= 2) {
      const parsedRows = currentTableLines.map((l) =>
        l
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
      );
      const headers = parsedRows[0];
      const dataRows = parsedRows.slice(1).filter((row) => !row.every((c) => /^[-:\s]+$/.test(c)));
      blocks.push({ type: 'table', headers, rows: dataRows });
    } else {
      currentTableLines.forEach((l) => blocks.push({ type: 'line', line: l }));
    }
    currentTableLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      currentTableLines.push(trimmed);
    } else {
      if (currentTableLines.length > 0) {
        flushTable();
      }
      blocks.push({ type: 'line', line: lines[i] });
    }
  }
  if (currentTableLines.length > 0) {
    flushTable();
  }

  return (
    <View style={styles.formattedContainer}>
      {blocks.map((block, bIdx) => {
        if (block.type === 'table') {
          return (
            <View key={`table-${bIdx}`} style={styles.tableContainer}>
              <View style={styles.tableHeaderRow}>
                {block.headers.map((h, hIdx) => (
                  <Text key={hIdx} style={styles.tableHeaderCell}>
                    {renderInlineBold(h, `th-${bIdx}-${hIdx}`)}
                  </Text>
                ))}
              </View>
              {block.rows.map((row, rIdx) => (
                <View key={rIdx} style={styles.tableDataRow}>
                  {row.map((cell, cIdx) => (
                    <Text key={cIdx} style={styles.tableCell}>
                      {renderInlineBold(cell, `td-${bIdx}-${rIdx}-${cIdx}`)}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          );
        }

        const trimmed = block.line.trim();
        if (!trimmed) {
          return <View key={`sp-${bIdx}`} style={styles.emptyLineSpacer} />;
        }

        // Đường kẻ ngang (--- hoặc --)
        if (trimmed === '---' || /^[-*_]{2,}$/.test(trimmed)) {
          return <View key={`hr-${bIdx}`} style={styles.horizontalDivider} />;
        }

        // Tiêu đề Section (# hoặc **Tiêu đề** hoặc ngắn kết thúc bằng ':')
        const isMarkdownHeader = /^#{1,4}\s+/.test(trimmed);
        const isBoldOnlyHeader = /^\*\*[^*]+\*\*:?$/.test(trimmed);
        const isShortColonHeader = trimmed.length < 80 && trimmed.endsWith(':') && !trimmed.startsWith('•') && !trimmed.startsWith('-');
        if (isMarkdownHeader || isBoldOnlyHeader || isShortColonHeader) {
          const cleanHdr = trimmed.replace(/^#+\s*/, '');
          return (
            <View key={`hdr-${bIdx}`} style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeaderText}>
                {renderInlineBold(cleanHdr, `hdr-${bIdx}`)}
              </Text>
            </View>
          );
        }

        // Dòng danh sách có đánh số (1. hoặc 2. ...)
        const numMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
        if (numMatch) {
          return (
            <View key={`num-${bIdx}`} style={styles.numberedRow}>
              <Text style={styles.numberedPrefix}>{numMatch[1]}.</Text>
              <Text style={styles.bulletTextWrapper}>
                {renderInlineBold(numMatch[2], `num-${bIdx}`)}
              </Text>
            </View>
          );
        }

        // Dòng gạch đầu dòng (• hoặc - hoặc * nhưng KHÔNG PHẢI **)
        const isBullet = /^(?:[•\-]|(?:\*(?!\*)))\s+/.test(trimmed);
        if (isBullet) {
          const itemContent = trimmed.replace(/^(?:[•\-]|(?:\*(?!\*)))\s+/, '');
          return (
            <View key={`bullet-${bIdx}`} style={styles.bulletRow}>
              <View style={styles.bulletDot} />
              <Text style={styles.bulletTextWrapper}>
                {renderInlineBold(itemContent, `bullet-${bIdx}`)}
              </Text>
            </View>
          );
        }

        // Dòng thông thường
        return (
          <Text key={`p-${bIdx}`} style={[styles.messageText, styles.messageTextBot, styles.paragraphText]}>
            {renderInlineBold(trimmed, `p-${bIdx}`)}
          </Text>
        );
      })}
    </View>
  );
};

function formatToolBadge(tool: string): string | null {
  if (tool.includes('trackShipment') || tool.includes('getUserShipments')) return 'Đã cập nhật hành trình';
  if (tool.includes('calculatePricing') || tool.includes('quoteShipmentOrder')) return 'Đã tính cước tự động';
  if (tool.includes('createRetailOrder')) return 'Đã tiếp nhận tạo đơn';
  if (tool.includes('trackClaimStatus') || tool.includes('getDamageAndClaimPolicy')) return 'Chính sách bồi thường & sự cố';
  if (tool.includes('escalateToHumanAgent')) return 'Kết nối tổng đài viên';
  if (tool.includes('calculateReturnFee')) return 'Quy chuẩn chuyển hoàn';
  if (tool.includes('getStorageAgingPolicy')) return 'Quy định lưu kho';
  return null;
}

export interface OrderFormDataMobile {
  senderName: string;
  senderPhone: string;
  senderAddress: string;
  senderCity: string;
  senderWard: string;
  senderDistrict?: string;
  senderHubCode?: string;
  senderHubName?: string;
  receiverName: string;
  receiverPhone: string;
  receiverAddress: string;
  receiverCity: string;
  receiverWard: string;
  receiverDistrict?: string;
  receiverHubCode?: string;
  receiverHubName?: string;
  itemName: string;
  weightKg: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  codAmount: number;
  payer: 'SENDER' | 'RECEIVER';
  notes?: string;
}

const normalizeAdminTextMobile = (value?: string | null): string =>
  (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const stripWardPrefixMobile = (value?: string | null): string =>
  normalizeAdminTextMobile(value).replace(/^(?:phuong|xa|thi tran|p|x|tt)\s+/i, '').trim();

const stripDistrictPrefixMobile = (value?: string | null): string =>
  normalizeAdminTextMobile(value).replace(/^(?:thanh pho|tp|quan|q|huyen|h|thi xa|tx)\s+/i, '').trim();

const resolveProvinceOptionMobile = (rawCity?: string, fallback = 'TP. Hồ Chí Minh'): string => {
  if (!rawCity?.trim()) return fallback;
  const norm = normalizeLocation(rawCity);
  const compact = normalizeAdminTextMobile(rawCity);
  if (/^(?:hcm|tphcm|tp hcm|ho chi minh|sai gon|saigon)$/.test(norm) || /\b(?:tphcm|tp hcm|ho chi minh|sai gon)\b/.test(compact)) {
    return 'TP. Hồ Chí Minh';
  }
  if (compact === 'hue' || compact === 'tp hue' || compact === 'thanh pho hue' || norm === 'hue') {
    return 'Thừa Thiên Huế';
  }
  if (compact === 'vung tau' || compact === 'tp vung tau' || compact === 'ba ria') {
    return 'Bà Rịa - Vũng Tàu';
  }
  const exact = ALL_VIETNAMESE_PROVINCES.find(
    (p) => normalizeLocation(p) === norm || normalizeAdminTextMobile(p) === compact,
  );
  if (exact) return exact;
  const partial = ALL_VIETNAMESE_PROVINCES.find((p) => {
    const np = normalizeLocation(p);
    return Boolean(np && norm && (np.includes(norm) || norm.includes(np)));
  });
  return partial || fallback;
};

const findMatchingWardOptionMobile = (
  wards: ResolvedWard[],
  rawWard?: string,
  rawDistrict?: string,
): ResolvedWard | undefined => {
  if (!wards.length) return undefined;
  const parsed = parseWardAndDistrict(rawWard || '');
  const cleanWard = parsed.wardName || rawWard?.trim() || '';
  const targetWard = stripWardPrefixMobile(cleanWard);
  const targetDistrict = stripDistrictPrefixMobile(rawDistrict || parsed.district || '');

  if (rawWard?.trim()) {
    const targetDisplay = normalizeAdminTextMobile(rawWard);
    const wardMatches = wards.filter((w) => {
      const candidateWard = stripWardPrefixMobile(w.wardName || parseWardAndDistrict(w.name).wardName);
      return Boolean(targetWard && candidateWard === targetWard) || normalizeLocation(w.wardName || w.name) === normalizeLocation(cleanWard);
    });
    if (wardMatches.length > 0) {
      if (targetDistrict) {
        const distMatch = wardMatches.find((w) => {
          const d = stripDistrictPrefixMobile(w.district);
          return d === targetDistrict || (Boolean(d) && (d.includes(targetDistrict) || targetDistrict.includes(d)));
        });
        if (distMatch) return distMatch;
      }
      return wardMatches[0];
    }
    const displayMatch = wards.find((w) => normalizeAdminTextMobile(w.name) === targetDisplay);
    if (displayMatch) return displayMatch;
  }

  if (targetDistrict) {
    return wards.find((w) => {
      const d = stripDistrictPrefixMobile(w.district);
      return d === targetDistrict || (Boolean(d) && (d.includes(targetDistrict) || targetDistrict.includes(d)));
    });
  }
  return undefined;
};

const resolveInitialWardValueMobile = (
  city: string,
  rawWard: string | undefined,
  rawDistrict: string | undefined,
  hasLocationContext: boolean,
  defaultWard: string,
): string => {
  if (!hasLocationContext && !rawWard?.trim() && !rawDistrict?.trim()) {
    return defaultWard;
  }
  const wards = getWardsForProvinceName(city);
  const match = findMatchingWardOptionMobile(wards, rawWard, rawDistrict);
  if (match) return match.name;
  if (rawWard?.trim()) {
    return rawDistrict?.trim() && !rawWard.includes('(')
      ? `${rawWard.trim()} (${rawDistrict.trim()})`
      : rawWard.trim();
  }
  return '';
};

const OrderCreationFormMobile: React.FC<{
  defaultSenderName?: string;
  defaultSenderPhone?: string;
  initialData?: Partial<OrderFormDataMobile>;
  onSubmit: (data: OrderFormDataMobile) => void;
  onCancel: () => void;
  disabled?: boolean;
}> = ({ defaultSenderName = '', defaultSenderPhone = '', initialData, onSubmit, onCancel, disabled = false }) => {
  const initialSenderCity = resolveProvinceOptionMobile(initialData?.senderCity, 'TP. Hồ Chí Minh');
  const hasSenderLocContext = Boolean(initialData?.senderCity || initialData?.senderWard || initialData?.senderDistrict);
  const initialSenderWard = resolveInitialWardValueMobile(
    initialSenderCity,
    initialData?.senderWard,
    initialData?.senderDistrict,
    hasSenderLocContext,
    'Phường An Nhơn (Quận Gò Vấp)',
  );

  const initialReceiverCity = resolveProvinceOptionMobile(initialData?.receiverCity, 'Hà Nội');
  const hasReceiverLocContext = Boolean(initialData?.receiverCity || initialData?.receiverWard || initialData?.receiverDistrict);
  const initialReceiverWard = resolveInitialWardValueMobile(
    initialReceiverCity,
    initialData?.receiverWard,
    initialData?.receiverDistrict,
    hasReceiverLocContext,
    'Phường Tràng Tiền (Quận Hoàn Kiếm)',
  );

  const [senderName, setSenderName] = useState(initialData?.senderName || defaultSenderName);
  const [senderPhone, setSenderPhone] = useState(initialData?.senderPhone || defaultSenderPhone);
  const [senderCity, setSenderCity] = useState(initialSenderCity);
  const [senderWard, setSenderWard] = useState(initialSenderWard);
  const [senderAddress, setSenderAddress] = useState(initialData?.senderAddress || '');

  const [receiverName, setReceiverName] = useState(initialData?.receiverName || '');
  const [receiverPhone, setReceiverPhone] = useState(initialData?.receiverPhone || '');
  const [receiverCity, setReceiverCity] = useState(initialReceiverCity);
  const [receiverWard, setReceiverWard] = useState(initialReceiverWard);
  const [receiverAddress, setReceiverAddress] = useState(initialData?.receiverAddress || '');

  const [itemName, setItemName] = useState(initialData?.itemName || '');
  const [weightKg, setWeightKg] = useState(initialData?.weightKg !== undefined ? String(initialData.weightKg) : '1');
  const [lengthCm, setLengthCm] = useState(initialData?.lengthCm !== undefined ? String(initialData.lengthCm) : '10');
  const [widthCm, setWidthCm] = useState(initialData?.widthCm !== undefined ? String(initialData.widthCm) : '10');
  const [heightCm, setHeightCm] = useState(initialData?.heightCm !== undefined ? String(initialData.heightCm) : '10');
  const [codAmount, setCodAmount] = useState(initialData?.codAmount !== undefined ? String(initialData.codAmount) : '0');
  const [notes, setNotes] = useState(initialData?.notes || '');
  const [payer, setPayer] = useState<'SENDER' | 'RECEIVER'>(initialData?.payer === 'SENDER' ? 'SENDER' : 'RECEIVER');

  // Tính toán thể tích IATA và trần vận hành Carrier
  const numWeight = Math.max(0.1, parseFloat(weightKg) || 1);
  const numL = Math.max(1, parseInt(lengthCm, 10) || 10);
  const numW = Math.max(1, parseInt(widthCm, 10) || 10);
  const numH = Math.max(1, parseInt(heightCm, 10) || 10);
  const volW = Number(((numL * numW * numH) / 6000).toFixed(2));
  const chargeableW = Math.max(numWeight, volW);
  const isVolApplied = volW > numWeight;
  const maxEdge = Math.max(numL, numW, numH);
  const sumDims = numL + numW + numH;
  const isBulky = numWeight > 20 || maxEdge > 60;
  const isOverLimit = numWeight > 70 || maxEdge > 150 || sumDims > 300;

  // Quản lý modal chọn Tỉnh/Thành hoặc Phường/Xã
  const [activePicker, setActivePicker] = useState<
    'SENDER_PROVINCE' | 'RECEIVER_PROVINCE' | 'SENDER_WARD' | 'RECEIVER_WARD' | null
  >(null);
  const [pickerSearch, setPickerSearch] = useState('');

  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(false);

  // Xác định Bưu cục điều phối lấy hàng và bưu cục phát
  const senderParsedPreview = parseWardAndDistrict(senderWard);
  const receiverParsedPreview = parseWardAndDistrict(receiverWard);
  const senderHub = resolveHubForAddress(senderCity, senderParsedPreview.wardName || senderWard, senderParsedPreview.district || initialData?.senderDistrict);
  const receiverHub = resolveHubForAddress(receiverCity, receiverParsedPreview.wardName || receiverWard, receiverParsedPreview.district || initialData?.receiverDistrict);

  const handleSubmit = () => {
    if (!senderName.trim() || !senderPhone.trim()) {
      setErrorMsg('Vui lòng điền họ tên và SĐT người gửi.');
      return;
    }
    if (!senderWard.trim()) {
      setErrorMsg('Vui lòng chọn Phường / Xã người gửi để bưu cục điều phối bưu tá.');
      return;
    }
    if (!senderAddress.trim()) {
      setErrorMsg('Vui lòng nhập số nhà, tên đường người gửi.');
      return;
    }
    if (!receiverName.trim() || !receiverPhone.trim()) {
      setErrorMsg('Vui lòng điền họ tên và SĐT người nhận.');
      return;
    }
    if (!receiverWard.trim()) {
      setErrorMsg('Vui lòng chọn Phường / Xã người nhận để gán bưu cục giao hàng.');
      return;
    }
    if (!receiverAddress.trim()) {
      setErrorMsg('Vui lòng nhập số nhà, tên đường người nhận.');
      return;
    }
    if (!itemName.trim()) {
      setErrorMsg('Vui lòng nhập tên bưu phẩm / hàng hóa.');
      return;
    }
    if (isOverLimit) {
      setErrorMsg('Vượt trần mạng lưới bưu cục (Tối đa 70kg, 1 cạnh ≤ 150cm, tổng 3 cạnh ≤ 300cm). Vui lòng tách kiện hoặc đổi dịch vụ vận tải.');
      return;
    }
    setErrorMsg('');
    setSubmitted(true);

    const senderParsed = parseWardAndDistrict(senderWard);
    const receiverParsed = parseWardAndDistrict(receiverWard);

    onSubmit({
      senderName: senderName.trim(),
      senderPhone: senderPhone.trim(),
      senderAddress: senderAddress.trim(),
      senderCity,
      senderWard,
      senderDistrict: senderParsed.district || initialData?.senderDistrict || '',
      senderHubCode: senderHub.hubCode,
      senderHubName: senderHub.hubName,
      receiverName: receiverName.trim(),
      receiverPhone: receiverPhone.trim(),
      receiverAddress: receiverAddress.trim(),
      receiverCity,
      receiverWard,
      receiverDistrict: receiverParsed.district || initialData?.receiverDistrict || '',
      receiverHubCode: receiverHub.hubCode,
      receiverHubName: receiverHub.hubName,
      itemName: itemName.trim(),
      weightKg: numWeight,
      lengthCm: numL,
      widthCm: numW,
      heightCm: numH,
      codAmount: Math.max(0, parseInt(codAmount.replace(/\D/g, ''), 10) || 0),
      payer,
      notes: notes.trim(),
    });
  };

  if (submitted || disabled) {
    return (
      <View style={formStyles.submittedCard}>
        <Ionicons name="checkmark-circle" size={16} color="#059669" style={{ marginRight: 6 }} />
        <Text style={formStyles.submittedText}>Đã gửi thông tin đơn hàng - Đang chờ xác nhận</Text>
      </View>
    );
  }

  // 1. Màn hình chọn Tỉnh / Thành phố (trong 63 tỉnh)
  if (activePicker === 'SENDER_PROVINCE' || activePicker === 'RECEIVER_PROVINCE') {
    const isSenderPicker = activePicker === 'SENDER_PROVINCE';
    const currentSelected = isSenderPicker ? senderCity : receiverCity;
    const title = isSenderPicker ? 'Chọn Tỉnh / Thành người gửi' : 'Chọn Tỉnh / Thành người nhận';

    const filteredProvinces = ALL_VIETNAMESE_PROVINCES.filter((p) => {
      if (!pickerSearch.trim()) return true;
      const cleanP = removeAccents(p);
      const cleanQ = removeAccents(pickerSearch.trim());
      return cleanP.includes(cleanQ) || p.toLowerCase().includes(pickerSearch.trim().toLowerCase());
    });

    const handleSelectProvince = (prov: string) => {
      const wards = getWardsForProvinceName(prov);
      const defaultWard = wards[0]?.name || '';
      if (isSenderPicker) {
        setSenderCity(prov);
        setSenderWard(defaultWard);
      } else {
        setReceiverCity(prov);
        setReceiverWard(defaultWard);
      }
      setActivePicker(null);
      setPickerSearch('');
    };

    return (
      <View style={formStyles.pickerContainer}>
        <View style={formStyles.pickerHeader}>
          <TouchableOpacity
            style={formStyles.pickerBackBtn}
            onPress={() => {
              setActivePicker(null);
              setPickerSearch('');
            }}
          >
            <Ionicons name="arrow-back" size={18} color="#1D4ED8" />
            <Text style={formStyles.pickerBackText}>Quay lại</Text>
          </TouchableOpacity>
          <Text style={formStyles.pickerTitle}>{title}</Text>
        </View>

        <View style={formStyles.pickerSearchBox}>
          <Ionicons name="search" size={16} color="#94A3B8" style={{ marginRight: 6 }} />
          <TextInput
            style={formStyles.pickerSearchInput}
            placeholder="Tìm theo tên tỉnh thành (vd: Hà Nội, Đồng Nai...)"
            placeholderTextColor="#94A3B8"
            value={pickerSearch}
            onChangeText={setPickerSearch}
            autoFocus
          />
          {pickerSearch ? (
            <TouchableOpacity onPress={() => setPickerSearch('')}>
              <Ionicons name="close-circle" size={16} color="#94A3B8" />
            </TouchableOpacity>
          ) : null}
        </View>

        {!pickerSearch && (
          <View style={formStyles.pickerQuickWrapper}>
            <Text style={formStyles.pickerQuickLabel}>Phổ biến:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={formStyles.pickerQuickRow}>
              {['TP. Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng', 'Bình Dương', 'Đồng Nai', 'Hải Phòng', 'Cần Thơ'].map((city) => (
                <TouchableOpacity
                  key={city}
                  style={[formStyles.pickerQuickPill, currentSelected === city && formStyles.pickerQuickPillActive]}
                  onPress={() => handleSelectProvince(city)}
                >
                  <Text style={[formStyles.pickerQuickPillText, currentSelected === city && formStyles.pickerQuickPillTextActive]}>
                    {city === 'TP. Hồ Chí Minh' ? 'TP.HCM' : city}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        <Text style={formStyles.pickerCountText}>Toàn bộ 63 Tỉnh / Thành phố ({filteredProvinces.length})</Text>

        <ScrollView style={formStyles.pickerList} keyboardShouldPersistTaps="handled">
          {filteredProvinces.map((prov) => {
            const isSelected = currentSelected === prov;
            return (
              <TouchableOpacity
                key={prov}
                style={[formStyles.pickerItem, isSelected && formStyles.pickerItemActive]}
                onPress={() => handleSelectProvince(prov)}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={isSelected ? '#1D4ED8' : '#94A3B8'}
                  style={{ marginRight: 10 }}
                />
                <Text style={[formStyles.pickerItemText, isSelected && formStyles.pickerItemTextActive]}>
                  {prov}
                </Text>
                {isSelected && (
                  <Ionicons name="checkmark" size={18} color="#1D4ED8" style={{ marginLeft: 'auto' }} />
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  // 2. Màn hình chọn Phường / Xã (kèm Quận / Huyện) theo Tỉnh đã chọn
  if (activePicker === 'SENDER_WARD' || activePicker === 'RECEIVER_WARD') {
    const isSender = activePicker === 'SENDER_WARD';
    const targetCity = isSender ? senderCity : receiverCity;
    const currentSelected = isSender ? senderWard : receiverWard;
    const title = isSender ? `Chọn Phường / Xã gửi (${targetCity})` : `Chọn Phường / Xã nhận (${targetCity})`;

    const allWards = getWardsForProvinceName(targetCity);
    const filteredWards = allWards.filter((w) => {
      if (!pickerSearch.trim()) return true;
      const cleanW = removeAccents(w.name);
      const cleanQ = removeAccents(pickerSearch.trim());
      return cleanW.includes(cleanQ) || w.name.toLowerCase().includes(pickerSearch.trim().toLowerCase());
    });

    const handleSelectWard = (w: ResolvedWard) => {
      if (isSender) {
        setSenderWard(w.name);
      } else {
        setReceiverWard(w.name);
      }
      setActivePicker(null);
      setPickerSearch('');
    };

    return (
      <View style={formStyles.pickerContainer}>
        <View style={formStyles.pickerHeader}>
          <TouchableOpacity
            style={formStyles.pickerBackBtn}
            onPress={() => {
              setActivePicker(null);
              setPickerSearch('');
            }}
          >
            <Ionicons name="arrow-back" size={18} color="#1D4ED8" />
            <Text style={formStyles.pickerBackText}>Quay lại</Text>
          </TouchableOpacity>
          <Text style={formStyles.pickerTitle} numberOfLines={1}>{title}</Text>
        </View>

        <View style={formStyles.pickerSearchBox}>
          <Ionicons name="search" size={16} color="#94A3B8" style={{ marginRight: 6 }} />
          <TextInput
            style={formStyles.pickerSearchInput}
            placeholder="Tìm theo tên phường, xã, quận, huyện..."
            placeholderTextColor="#94A3B8"
            value={pickerSearch}
            onChangeText={setPickerSearch}
            autoFocus
          />
          {pickerSearch ? (
            <TouchableOpacity onPress={() => setPickerSearch('')}>
              <Ionicons name="close-circle" size={16} color="#94A3B8" />
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={formStyles.pickerCountText}>Danh sách Phường / Xã ({filteredWards.length})</Text>

        <ScrollView style={formStyles.pickerList} keyboardShouldPersistTaps="handled">
          {filteredWards.map((w) => {
            const parsedCur = parseWardAndDistrict(currentSelected);
            const curDistrict = stripDistrictPrefixMobile(parsedCur.district);
            const wDistrict = stripDistrictPrefixMobile(w.district);
            const sameWard =
              stripWardPrefixMobile(parsedCur.wardName || currentSelected) === stripWardPrefixMobile(w.wardName || w.name) ||
              normalizeLocation(currentSelected) === normalizeLocation(w.wardName || w.name);
            const isSelected = Boolean(sameWard && (!curDistrict || !wDistrict || curDistrict === wDistrict));
            return (
              <TouchableOpacity
                key={w.name}
                style={[formStyles.pickerItem, isSelected && formStyles.pickerItemActive]}
                onPress={() => handleSelectWard(w)}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={isSelected ? '#1D4ED8' : '#94A3B8'}
                  style={{ marginRight: 10 }}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[formStyles.pickerItemText, isSelected && formStyles.pickerItemTextActive]}>
                    {w.wardName}
                  </Text>
                  {w.district && (
                    <Text style={{ fontSize: 10, color: '#64748B', marginTop: 1 }}>
                      {w.district}
                    </Text>
                  )}
                </View>
                {isSelected && (
                  <Ionicons name="checkmark" size={18} color="#1D4ED8" style={{ marginLeft: 'auto' }} />
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={formStyles.container}>
      <View style={formStyles.headerRow}>
        <View>
          <Text style={formStyles.headerTitle}>Biểu mẫu tạo đơn hàng</Text>
          <Text style={formStyles.headerSub}>Bưu tá qua lấy tận nơi • Toàn quốc</Text>
        </View>
        <View style={formStyles.stdBadge}>
          <Text style={formStyles.stdBadgeText}>Chuẩn Carrier</Text>
        </View>
      </View>

      {/* AI Pre-fill Banner */}
      {Boolean(
        initialData?.senderName ||
        initialData?.senderPhone ||
        initialData?.senderCity ||
        initialData?.senderWard ||
        initialData?.senderAddress ||
        initialData?.receiverName ||
        initialData?.receiverPhone ||
        initialData?.receiverCity ||
        initialData?.receiverWard ||
        initialData?.receiverDistrict ||
        initialData?.receiverAddress ||
        initialData?.itemName ||
        initialData?.notes ||
        initialData?.payer ||
        initialData?.weightKg ||
        (initialData?.codAmount && initialData.codAmount > 0),
      ) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, marginTop: 4, marginBottom: 8, gap: 6 }}>
          <Ionicons name="sparkles" size={14} color="#2563EB" />
          <Text style={{ fontSize: 11, color: '#1E40AF', flex: 1, fontWeight: '500' }}>
            AI đã tự động điền sẵn thông tin từ tin nhắn của bạn. Vui lòng kiểm tra lại.
          </Text>
        </View>
      )}

      {/* 1. NGƯỜI GỬI */}
      <Text style={formStyles.sectionTitle}>1. THÔNG TIN NGƯỜI GỬI (ĐỊA CHỈ LẤY HÀNG)</Text>
      <View style={formStyles.inputRow}>
        <TextInput
          style={[formStyles.input, { flex: 1, marginRight: 6 }]}
          placeholder="Họ tên người gửi *"
          placeholderTextColor="#94A3B8"
          value={senderName}
          onChangeText={setSenderName}
        />
        <TextInput
          style={[formStyles.input, { flex: 1 }]}
          placeholder="SĐT người gửi *"
          placeholderTextColor="#94A3B8"
          keyboardType="phone-pad"
          value={senderPhone}
          onChangeText={setSenderPhone}
        />
      </View>

      {/* Chọn Tỉnh/Thành gửi */}
      <View style={formStyles.provinceSelectorBox}>
        <Text style={formStyles.labelTiny}>Tỉnh / Thành phố gửi *:</Text>
        <TouchableOpacity
          style={formStyles.provinceSelectBtn}
          onPress={() => {
            setActivePicker('SENDER_PROVINCE');
            setPickerSearch('');
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="location" size={15} color="#1D4ED8" style={{ marginRight: 6 }} />
          <Text style={formStyles.provinceSelectText}>{senderCity}</Text>
          <View style={formStyles.provinceChangeBadge}>
            <Text style={formStyles.provinceChangeText}>Đổi trong 63 tỉnh ▾</Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Quick selection pills người gửi */}
      <View style={formStyles.citySelectorRow}>
        {['TP. Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng', 'Bình Dương'].map((city) => (
          <TouchableOpacity
            key={city}
            style={[formStyles.cityPill, senderCity === city && formStyles.cityPillActive]}
            onPress={() => {
              setSenderCity(city);
              const wards = getWardsForProvinceName(city);
              setSenderWard(wards[0]?.name || '');
            }}
          >
            <Text style={[formStyles.cityPillText, senderCity === city && formStyles.cityPillTextActive]}>
              {city === 'TP. Hồ Chí Minh' ? 'TP.HCM' : city}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Phường / Xã gửi - Hiện khi đã có tỉnh */}
      <View style={formStyles.provinceSelectorBox}>
        <Text style={formStyles.labelTiny}>Phường / Xã & Quận / Huyện gửi * (điều phối bưu tá lấy hàng):</Text>
        <TouchableOpacity
          style={formStyles.provinceSelectBtn}
          onPress={() => {
            setActivePicker('SENDER_WARD');
            setPickerSearch('');
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="business" size={15} color="#1D4ED8" style={{ marginRight: 6 }} />
          <Text style={[formStyles.provinceSelectText, !senderWard && formStyles.wardSelectPlaceholder]} numberOfLines={1}>
            {senderWard || 'Chạm để chọn Phường / Xã ▾'}
          </Text>
          <View style={formStyles.provinceChangeBadge}>
            <Text style={formStyles.provinceChangeText}>Chọn ▾</Text>
          </View>
        </TouchableOpacity>
        {senderHub && (
          <View style={formStyles.hubBadge}>
            <Ionicons name="checkmark-circle" size={12} color="#15803D" style={{ marginRight: 4 }} />
            <Text style={formStyles.hubBadgeText}>
              Bưu cục điều phối lấy hàng: [{senderHub.hubCode}] {senderHub.hubName}
            </Text>
          </View>
        )}
      </View>

      <TextInput
        style={[formStyles.input, { marginTop: 6 }]}
        placeholder="Số nhà, tên đường (Địa chỉ nhà lấy hàng) *"
        placeholderTextColor="#94A3B8"
        value={senderAddress}
        onChangeText={setSenderAddress}
      />

      {/* 2. NGƯỜI NHẬN */}
      <Text style={[formStyles.sectionTitle, { marginTop: 12 }]}>2. THÔNG TIN NGƯỜI NHẬN (ĐỊA CHỈ GIAO HÀNG)</Text>
      <View style={formStyles.inputRow}>
        <TextInput
          style={[formStyles.input, { flex: 1, marginRight: 6 }]}
          placeholder="Họ tên người nhận *"
          placeholderTextColor="#94A3B8"
          value={receiverName}
          onChangeText={setReceiverName}
        />
        <TextInput
          style={[formStyles.input, { flex: 1 }]}
          placeholder="SĐT người nhận *"
          placeholderTextColor="#94A3B8"
          keyboardType="phone-pad"
          value={receiverPhone}
          onChangeText={setReceiverPhone}
        />
      </View>

      {/* Chọn Tỉnh/Thành nhận */}
      <View style={formStyles.provinceSelectorBox}>
        <Text style={formStyles.labelTiny}>Tỉnh / Thành phố nhận *:</Text>
        <TouchableOpacity
          style={formStyles.provinceSelectBtn}
          onPress={() => {
            setActivePicker('RECEIVER_PROVINCE');
            setPickerSearch('');
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="location" size={15} color="#1D4ED8" style={{ marginRight: 6 }} />
          <Text style={formStyles.provinceSelectText}>{receiverCity}</Text>
          <View style={formStyles.provinceChangeBadge}>
            <Text style={formStyles.provinceChangeText}>Đổi trong 63 tỉnh ▾</Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Quick selection pills người nhận */}
      <View style={formStyles.citySelectorRow}>
        {['Hà Nội', 'TP. Hồ Chí Minh', 'Đà Nẵng', 'Hải Phòng', 'Cần Thơ'].map((city) => (
          <TouchableOpacity
            key={city}
            style={[formStyles.cityPill, receiverCity === city && formStyles.cityPillActive]}
            onPress={() => {
              setReceiverCity(city);
              const wards = getWardsForProvinceName(city);
              setReceiverWard(wards[0]?.name || '');
            }}
          >
            <Text style={[formStyles.cityPillText, receiverCity === city && formStyles.cityPillTextActive]}>
              {city === 'TP. Hồ Chí Minh' ? 'TP.HCM' : city}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Phường / Xã nhận - Hiện khi đã có tỉnh */}
      <View style={formStyles.provinceSelectorBox}>
        <Text style={formStyles.labelTiny}>Phường / Xã & Quận / Huyện nhận * (phục vụ phát hàng):</Text>
        <TouchableOpacity
          style={formStyles.provinceSelectBtn}
          onPress={() => {
            setActivePicker('RECEIVER_WARD');
            setPickerSearch('');
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="business" size={15} color="#1D4ED8" style={{ marginRight: 6 }} />
          <Text style={[formStyles.provinceSelectText, !receiverWard && formStyles.wardSelectPlaceholder]} numberOfLines={1}>
            {receiverWard || 'Chạm để chọn Phường / Xã ▾'}
          </Text>
          <View style={formStyles.provinceChangeBadge}>
            <Text style={formStyles.provinceChangeText}>Chọn ▾</Text>
          </View>
        </TouchableOpacity>
        {receiverHub && (
          <View style={formStyles.hubBadge}>
            <Ionicons name="checkmark-circle" size={12} color="#15803D" style={{ marginRight: 4 }} />
            <Text style={formStyles.hubBadgeText}>
              Bưu cục phát: [{receiverHub.hubCode}] {receiverHub.hubName}
            </Text>
          </View>
        )}
      </View>

      <TextInput
        style={[formStyles.input, { marginTop: 6 }]}
        placeholder="Số nhà, tên đường (Địa chỉ nhà giao hàng) *"
        placeholderTextColor="#94A3B8"
        value={receiverAddress}
        onChangeText={setReceiverAddress}
      />

      {/* 3. BƯU PHẨM & CƯỚC */}
      <Text style={[formStyles.sectionTitle, { marginTop: 12 }]}>3. BƯU PHẨM & CƯỚC VẬN CHUYỂN</Text>
      <TextInput
        style={formStyles.input}
        placeholder="Tên hàng hóa (ví dụ: Quần áo, tài liệu, đồ gia dụng...) *"
        placeholderTextColor="#94A3B8"
        value={itemName}
        onChangeText={setItemName}
      />

      <View style={[formStyles.inputRow, { marginTop: 6 }]}>
        <View style={{ flex: 1, marginRight: 6 }}>
          <Text style={formStyles.labelTiny}>Khối lượng (kg) *</Text>
          <TextInput
            style={formStyles.input}
            placeholder="1"
            placeholderTextColor="#94A3B8"
            keyboardType="numeric"
            value={weightKg}
            onChangeText={setWeightKg}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={formStyles.labelTiny}>Tiền thu hộ COD (đ)</Text>
          <TextInput
            style={formStyles.input}
            placeholder="0"
            placeholderTextColor="#94A3B8"
            keyboardType="numeric"
            value={codAmount}
            onChangeText={setCodAmount}
          />
        </View>
      </View>

      {/* Kích thước Dài x Rộng x Cao (cm) & Quy đổi thể tích IATA */}
      <View style={{ marginTop: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={formStyles.labelTiny}>Kích thước (Dài x Rộng x Cao cm) *</Text>
          <Text style={{ fontSize: 9, color: '#94A3B8' }}>IATA: D x R x C / 6000</Text>
        </View>
        <View style={formStyles.inputRowThree}>
          <View style={{ flex: 1, marginRight: 4 }}>
            <TextInput
              style={[formStyles.input, { textAlign: 'center' }]}
              placeholder="Dài (cm)"
              placeholderTextColor="#94A3B8"
              keyboardType="numeric"
              value={lengthCm}
              onChangeText={setLengthCm}
            />
          </View>
          <View style={{ flex: 1, marginRight: 4 }}>
            <TextInput
              style={[formStyles.input, { textAlign: 'center' }]}
              placeholder="Rộng (cm)"
              placeholderTextColor="#94A3B8"
              keyboardType="numeric"
              value={widthCm}
              onChangeText={setWidthCm}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextInput
              style={[formStyles.input, { textAlign: 'center' }]}
              placeholder="Cao (cm)"
              placeholderTextColor="#94A3B8"
              keyboardType="numeric"
              value={heightCm}
              onChangeText={setHeightCm}
            />
          </View>
        </View>

        {/* Volumetric Weight & Bulky/Ceiling badge */}
        <View style={formStyles.volumetricBox}>
          <Text style={formStyles.volumetricText}>
            Quy đổi IATA: <Text style={{ fontWeight: '700', color: '#1E293B' }}>{volW} kg</Text>
            {isVolApplied ? ' (Tính cước)' : ''}
          </Text>
          <Text style={formStyles.chargeableText}>
            Tính cước: {chargeableW} kg
          </Text>
        </View>
        {isBulky && !isOverLimit && (
          <View style={formStyles.bulkyBadge}>
            <Ionicons name="warning-outline" size={12} color="#92400E" style={{ marginRight: 4 }} />
            <Text style={formStyles.bulkyBadgeText}>Hàng cồng kềnh - Cần điều phối xe tải</Text>
          </View>
        )}
        {isOverLimit && (
          <View style={formStyles.overLimitBadge}>
            <Ionicons name="alert-circle-outline" size={12} color="#BE123C" style={{ marginRight: 4 }} />
            <Text style={formStyles.overLimitBadgeText}>Vượt trần bưu cục (&gt;70kg hoặc cạnh &gt;150cm)</Text>
          </View>
        )}
      </View>

      <TextInput
        style={[formStyles.input, { marginTop: 6 }]}
        placeholder="Ghi chú giao hàng (ví dụ: Cho xem hàng, gọi trước khi giao)"
        placeholderTextColor="#94A3B8"
        value={notes}
        onChangeText={setNotes}
      />

      <Text style={[formStyles.labelTiny, { marginTop: 8 }]}>Bên thanh toán cước vận chuyển:</Text>
      <View style={formStyles.payerRow}>
        <TouchableOpacity
          style={[formStyles.payerBtn, payer === 'RECEIVER' && formStyles.payerBtnActive]}
          onPress={() => setPayer('RECEIVER')}
        >
          <Text style={[formStyles.payerText, payer === 'RECEIVER' && formStyles.payerTextActive]}>
            Người nhận trả khi nhận
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[formStyles.payerBtn, payer === 'SENDER' && formStyles.payerBtnActive]}
          onPress={() => setPayer('SENDER')}
        >
          <Text style={[formStyles.payerText, payer === 'SENDER' && formStyles.payerTextActive]}>
            Người gửi thanh toán khi gửi
          </Text>
        </TouchableOpacity>
      </View>

      {errorMsg ? <Text style={formStyles.errorText}>{errorMsg}</Text> : null}

      <View style={formStyles.btnRow}>
        <TouchableOpacity style={formStyles.submitBtn} onPress={handleSubmit}>
          <Text style={formStyles.submitBtnText}>Xác nhận gửi thông tin</Text>
        </TouchableOpacity>
        <TouchableOpacity style={formStyles.cancelBtn} onPress={onCancel}>
          <Text style={formStyles.cancelBtnText}>Hủy</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const formStyles = StyleSheet.create({
  container: {
    marginTop: 8,
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    marginBottom: 8,
  },
  headerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  headerSub: {
    fontSize: 10,
    color: '#2563EB',
    fontWeight: '500',
  },
  stdBadge: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  stdBadgeText: {
    fontSize: 9,
    color: '#4338CA',
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
    letterSpacing: 0.5,
  },
  inputRow: {
    flexDirection: 'row',
  },
  inputRowThree: {
    flexDirection: 'row',
  },
  volumetricBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 4,
  },
  volumetricText: {
    fontSize: 10,
    color: '#64748B',
  },
  chargeableText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  bulkyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 4,
  },
  bulkyBadgeText: {
    fontSize: 9,
    color: '#92400E',
    fontWeight: '600',
  },
  overLimitBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFE4E6',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 4,
  },
  overLimitBadgeText: {
    fontSize: 9,
    color: '#BE123C',
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    color: '#0F172A',
  },
  provinceSelectorBox: {
    marginTop: 6,
  },
  provinceSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  provinceSelectText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  provinceChangeBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  provinceChangeText: {
    fontSize: 10,
    color: '#1E40AF',
    fontWeight: '600',
  },
  citySelectorRow: {
    flexDirection: 'row',
    marginTop: 6,
    gap: 4,
    flexWrap: 'wrap',
  },
  cityPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  cityPillActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  cityPillText: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '500',
  },
  cityPillTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  hubBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 4,
  },
  hubBadgeText: {
    fontSize: 10,
    color: '#15803D',
    fontWeight: '600',
  },
  wardSelectPlaceholder: {
    color: '#94A3B8',
    fontWeight: '400',
  },
  emptyGuideText: {
    fontSize: 11,
    color: '#D97706',
    fontStyle: 'italic',
    marginTop: 4,
  },
  labelTiny: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 2,
  },
  payerRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
  },
  payerBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  payerBtnActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  payerText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
    textAlign: 'center',
  },
  payerTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  errorText: {
    color: '#E11D48',
    fontSize: 11,
    marginTop: 6,
    fontWeight: '500',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  submitBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '500',
  },
  // Style cho màn hình chọn 63 Tỉnh/Thành
  pickerContainer: {
    marginTop: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    minHeight: 340,
    maxHeight: 440,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  pickerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 6,
    backgroundColor: '#EFF6FF',
  },
  pickerBackText: {
    fontSize: 11,
    color: '#1D4ED8',
    fontWeight: '700',
    marginLeft: 4,
  },
  pickerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  pickerSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 8,
  },
  pickerSearchInput: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
    paddingVertical: 2,
  },
  pickerQuickWrapper: {
    marginBottom: 8,
  },
  pickerQuickLabel: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 4,
  },
  pickerQuickRow: {
    flexDirection: 'row',
    gap: 4,
  },
  pickerQuickPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pickerQuickPillActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#3B82F6',
  },
  pickerQuickPillText: {
    fontSize: 10,
    color: '#475569',
    fontWeight: '500',
  },
  pickerQuickPillTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  pickerCountText: {
    fontSize: 10,
    color: '#64748B',
    marginBottom: 4,
    fontWeight: '600',
  },
  pickerList: {
    maxHeight: 240,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  pickerItemActive: {
    backgroundColor: '#EFF6FF',
    borderRadius: 6,
  },
  pickerItemText: {
    fontSize: 12,
    color: '#334155',
  },
  pickerItemTextActive: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  submittedCard: {
    marginTop: 8,
    padding: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  submittedText: {
    fontSize: 11,
    color: '#065F46',
    fontWeight: '600',
  },
  confirmationCard: {
    marginTop: 8,
    padding: 10,
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  confHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  confTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E3A8A',
  },
  confBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  confBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#92400E',
  },
  confBody: {
    gap: 2,
  },
  confLine: {
    fontSize: 11,
    color: '#475569',
  },
  confBold: {
    fontWeight: '600',
    color: '#0F172A',
  },
  confFeeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#DBEAFE',
  },
  confFee: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E3A8A',
  },
  confBtnRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
  },
  confConfirmBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  confConfirmText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  confCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    alignItems: 'center',
  },
  confCancelText: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '500',
  },
  qrCard: {
    marginTop: 8,
    padding: 10,
    backgroundColor: '#F8FAFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  qrAmountBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1D4ED8',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
  },
  qrAmountLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: '#DBEAFE',
  },
  qrAmountValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
  },
  qrCodValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
  },
  qrImageWrap: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 8,
    marginBottom: 8,
  },
  qrImage: {
    width: 176,
    height: 176,
  },
  qrImageHint: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  qrBankBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 8,
    gap: 5,
    marginBottom: 8,
  },
  qrBankRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  qrBankLabel: {
    fontSize: 10.5,
    color: '#64748B',
  },
  qrBankVal: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
  },
  qrBankMono: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  qrCopyChip: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  qrCopyChipText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  qrMemoBox: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 6,
    marginTop: 2,
  },
  qrMemoTitle: {
    fontSize: 9,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 4,
  },
  qrMemoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  qrMemoCode: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1D4ED8',
    flex: 1,
    marginRight: 6,
  },
  qrNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 7,
  },
  qrNoticeText: {
    flex: 1,
    fontSize: 10.5,
    color: '#92400E',
    lineHeight: 15,
  },
  qrPaidBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
});

export function FloatingAiChatModal({ visible, onClose, onRequireLogin }: FloatingAiChatModalProps): React.JSX.Element {
  const authSession = useAuthSession();
  const currentUser = authSession?.user || authStore.getUser();
  const currentUserId = currentUser?.id || currentUser?.phone || null;

  const buildWelcomeMessage = (user: typeof currentUser, uid: string | null): ChatMessage => ({
    id: 'welcome_' + (uid || 'guest'),
    sender: 'bot',
    text: uid
      ? `Chào Quý khách ${user?.displayName || user?.username || user?.phone || ''}. Tôi là Trợ lý AI của Nexus Logistics. Tôi có thể hỗ trợ Quý khách tra cứu vận đơn, dự toán cước hoặc tạo đơn gửi hàng. Quý khách cần hỗ trợ thông tin gì ạ?`
      : 'Chào Quý khách. Tôi là Trợ lý AI của Nexus Logistics. Tôi có thể hỗ trợ Quý khách giải đáp dịch vụ bưu chính, dự toán cước hoặc tạo đơn gửi hàng. Quý khách cần hỗ trợ thông tin gì ạ?',
    time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  });

  const [inputMessage, setInputMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [complaintsVisible, setComplaintsVisible] = useState(false);
  const [complaintCount, setComplaintCount] = useState(0);
  const [headerTab, setHeaderTab] = useState<'chat' | 'tickets'>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    buildWelcomeMessage(currentUser, currentUserId),
  ]);

  const scrollViewRef = useRef<any>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const clearTrackedShipmentStorage = () => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem('nexus_last_tracked_code');
      }
    } catch {}
  };

  const handleClearChat = () => {
    clearTrackedShipmentStorage();
    setConversationId(null);
    setMessages([buildWelcomeMessage(currentUser, currentUserId)]);
  };

  // Reset và phân lập đoạn chat + conversationId khi đổi tài khoản hoặc mới đăng nhập
  useEffect(() => {
    clearTrackedShipmentStorage();
    setConversationId(null);
    setMessages([buildWelcomeMessage(currentUser, currentUserId)]);
  }, [currentUserId]);

  useEffect(() => {
    let active = true;
    if (!visible || !currentUserId) {
      setComplaintCount(0);
      return () => { active = false; };
    }
    void cskhApi.getTickets().then((tickets) => {
      if (active) setComplaintCount(tickets.length);
    }).catch(() => {
      if (active) setComplaintCount(0);
    });
    return () => { active = false; };
  }, [visible, currentUserId, complaintsVisible]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const getLastTrackedShipmentCode = (): string | undefined => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        const savedCode = window.sessionStorage.getItem('nexus_last_tracked_code');
        if (
          savedCode &&
          /^(101\d{9}|111\d{9}|333\d{9}|222\d{9}|\d{10,15}|NX[-_]?[A-Z0-9]{4,16})$/i.test(savedCode.trim())
        ) {
          return savedCode.trim().toUpperCase();
        }
      }
    } catch {}

    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.shipmentCards && msg.shipmentCards.length === 1) {
        return msg.shipmentCards[0].code;
      }
      const formalMatch = msg.text.match(/\b(101\d{9}|111\d{9}|333\d{9}|222\d{9}|NX[-_]?[A-Z0-9]{4,16}|SPX[A-Z0-9]+|VN\d+[A-Z0-9]*|DH\d+)\b/i);
      if (formalMatch) return formalMatch[0].toUpperCase();
      const numMatch = msg.text.match(/\b\d{10,15}\b/);
      if (numMatch && !/^0[35789]\d{8}$/.test(numMatch[0])) {
        return numMatch[0];
      }
    }
    return undefined;
  };

  const scrollToBottom = () => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 150);
  };

  useEffect(() => {
    if (visible) {
      scrollToBottom();
    }
  }, [visible, messages]);

  const autoConfirmedPaymentRefsRef = useRef<Set<string>>(new Set());
  const handleSendMessageRef = useRef<typeof handleSendMessage | null>(null);

  const handleSendMessage = async (
    textToSend?: string,
    options?: {
      action?: string;
      paymentRef?: string;
      orderData?: any;
      claimData?: ClaimTicketData;
      redeliveryData?: RedeliverySubmitPayloadMobile;
      silentUserMessage?: boolean;
    },
  ): Promise<boolean> => {
    const query = (textToSend || inputMessage).trim();
    if (!query || isLoading) return false;

    if (!options?.silentUserMessage) {
      const userMsgId = 'usr_' + Date.now();
      const userMsg: ChatMessage = {
        id: userMsgId,
        sender: 'user',
        text: query,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, userMsg]);
    }
    if (!textToSend) setInputMessage('');
    setIsLoading(true);
    scrollToBottom();

    try {
      await authStore.waitForInit();
      const activeSession = authStore.getSession() || authSession || null;
      const resolvedUser = activeSession?.user || authSession?.user || null;
      const accessToken = activeSession?.accessToken || authSession?.accessToken || null;
      const lastShipmentCode = getLastTrackedShipmentCode();
      const recentHistory = messages
        .filter((m) => (m.sender === 'user' || m.sender === 'bot') && typeof m.text === 'string' && m.text.trim().length > 0)
        .slice(-12)
        .map((m) => ({
          role: m.sender === 'user' ? ('user' as const) : ('assistant' as const),
          content: m.text.trim(),
        }));
      const requestPayload = {
        conversationId: conversationId || undefined,
        selectedShipmentCode: lastShipmentCode,
        message: query,
        history: recentHistory,
        action: options?.action,
        paymentRef: options?.paymentRef,
        orderData: options?.orderData,
        claimData: options?.claimData,
        redeliveryData: options?.redeliveryData,
        userId: resolvedUser?.id || resolvedUser?.phone || undefined,
        userPhone: resolvedUser?.phone || resolvedUser?.username || undefined,
        userName: resolvedUser?.displayName || resolvedUser?.username || undefined,
        senderRole: resolvedUser && accessToken ? 'CUSTOMER' : 'GUEST',
      };

      let answerData: any = null;
      try {
        answerData = await customerApiClient.request<any>('/api/v1/ai-assistant/message', {
          method: 'POST',
          accessToken,
          body: requestPayload,
          timeoutMs: 45000,
        });
      } catch (error) {
        if (options?.action === 'SUBMIT_CLAIM_TICKET' || Platform.OS === 'web') throw error;
        if (error instanceof Error && error.name === 'ApiClientError' && (error as any).isNetworkError === false) {
          throw error;
        }
        // Native-only fallback across Cloudflare public gateways (+ LAN :3000 in __DEV__) preserving Authorization header
        const isDevRuntime = typeof __DEV__ !== 'undefined' && __DEV__;
        const devHost = isDevRuntime ? Constants.expoConfig?.hostUri?.split(':')[0] : null;
        const fallbackGatewayUrls = Array.from(
          new Set(
            [
              'https://customer.nexus-ex.site/api/v1/ai-assistant/message',
              'https://ops.nexus-ex.site/api/v1/ai-assistant/message',
              'https://tracking.nexus-ex.site/api/v1/ai-assistant/message',
              ...(devHost ? [`http://${devHost}:3000/api/v1/ai-assistant/message`] : []),
            ].filter(Boolean),
          ),
        );

        for (const url of fallbackGatewayUrls) {
          try {
            const fallbackController = new AbortController();
            const fallbackTimer = setTimeout(() => fallbackController.abort(), 30000);
            try {
              const fallbackResp = await fetch(url, {
                method: 'POST',
                headers: {
                  Accept: 'application/json',
                  'Content-Type': 'application/json',
                  ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
                },
                body: JSON.stringify(requestPayload),
                signal: fallbackController.signal,
              });
              if (fallbackResp.ok) {
                answerData = await fallbackResp.json();
                if (answerData && answerData.answer) break;
              }
            } finally {
              clearTimeout(fallbackTimer);
            }
          } catch {
            // Try next fallback gateway
          }
        }
      }

      if (answerData && answerData.answer) {
        if (answerData.conversationId) {
          setConversationId(answerData.conversationId);
        }
        if (answerData.shipmentCards && answerData.shipmentCards.length === 1) {
          try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
              window.sessionStorage.setItem('nexus_last_tracked_code', answerData.shipmentCards[0].code);
            }
          } catch {}
        }
        const botMsg: ChatMessage = {
          id: 'bot_' + Date.now(),
          sender: 'bot',
          text: answerData.answer,
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          toolsUsed: answerData.toolsUsed,
          citations: answerData.citations,
          shipmentCards: answerData.shipmentCards,
          actionChips: answerData.actionChips,
          orderFormRequested: answerData.orderFormRequested,
          orderFormData: answerData.orderFormData,
          orderConfirmation: answerData.orderConfirmation,
          orderPaymentQr: answerData.orderPaymentQr,
          claimFormRequested: answerData.claimFormRequested,
          claimFormData: answerData.claimFormData,
          redeliveryConfirmation: answerData.redeliveryConfirmation,
        };
        setMessages((prev) => [...prev, botMsg]);
        const claimSaved =
          options?.action === 'SUBMIT_CLAIM_TICKET' &&
          Boolean(answerData.toolsUsed?.some((tool: string) => tool.startsWith('createClaimTicket(POST')));
        if (claimSaved && resolvedUser) {
          void cskhApi.getTickets().then((tickets) => setComplaintCount(tickets.length)).catch(() => {});
        }
        return options?.action !== 'SUBMIT_CLAIM_TICKET' || claimSaved;
      } else {
        throw new Error('No answer received from server');
      }
    } catch {
      if (options?.action === 'SUBMIT_CLAIM_TICKET') {
        setMessages((prev) => [...prev, {
          id: 'error_' + Date.now(), sender: 'bot',
          text: 'Chưa gửi được phiếu khiếu nại tới OPS. Vui lòng thử lại.',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        }]);
        return false;
      }
      // Fallback đồng bộ với Guest Web khi mất kết nối mạng
      const isZaloQuery = /zalo|tác giả|liên hệ|contact/i.test(query);
      const isClaimQuery = /CLM|khiếu nại|bồi thường|đền bù/i.test(query);
      const isDamageQuery = /hỏng|hư|bể|vỡ|móp|thiệt hại/i.test(query);
      const isReturnQuery = /hoàn|bom|phí hoàn/i.test(query);
      const isOrderQuery = /đơn|hàng|tra cứu|mã|gửi|vận đơn|cod|bưu/i.test(query);

      let fallbackText = '';
      let toolsUsed: string[] = [];

      if (isZaloQuery) {
        fallbackText =
          `Quý khách có thể nhắn tin trực tiếp với chuyên viên hỗ trợ qua Zalo [tại đây](https://zalo.me/0869500573) để được xử lý nhanh nhất.`;
      } else if (isDamageQuery) {
        toolsUsed = ['getDamageAndClaimPolicy(Fragile Goods & Damage Settlement)'];
        fallbackText =
          `Với hàng hóa có dấu hiệu hư hỏng hoặc bể vỡ, quý khách lưu ý đồng kiểm cùng bưu tá và yêu cầu lập biên bản bất thường ngay lúc nhận.\n\n` +
          `• Gói Tiêu chuẩn: Bồi thường tối đa 4 lần cước vận chuyển (không quá 1.000.000 đ/đơn).\n` +
          `• Gói Bảo hiểm khai giá: Đền bù 100% giá trị tổn thất thực tế theo hóa đơn (tối đa 30.000.000 đ/đơn).\n\n` +
          `Thời gian thẩm định hồ sơ trong vòng 24 đến 48 giờ làm việc.`;
      } else if (isClaimQuery) {
        toolsUsed = ['trackClaimStatus(CLM-Policy)'];
        fallbackText =
          `Hồ sơ khiếu nại bồi thường được thẩm định trong vòng 24 đến 48 giờ làm việc. Nếu cần xử lý khẩn, quý khách vui lòng liên hệ hotline 1900 1234.`;
      } else if (isReturnQuery) {
        toolsUsed = ['calculateReturnFee(Rule-based Policy)'];
        fallbackText =
          `Về quy định chuyển hoàn bưu gửi: cước hoàn tiêu chuẩn là 50% cước chiều đi; khách hàng doanh nghiệp theo hợp đồng được miễn phí hoàn 100%.`;
      } else if (isOrderQuery) {
        fallbackText =
          `Hệ thống đang xử lý nhiều lượt tra cứu cùng lúc. Quý khách vui lòng thử lại sau giây lát hoặc gửi lại mã vận đơn.`;
      } else {
        fallbackText =
          `Hiện tại kết nối đến máy chủ Trợ lý AI tạm thời bị gián đoạn. Quý khách vui lòng thử lại sau giây lát hoặc liên hệ tổng đài 1900 1234.`;
      }

      const botMsg: ChatMessage = {
        id: 'bot_' + Date.now(),
        sender: 'bot',
        text: fallbackText,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        toolsUsed,
      };
      setMessages((prev) => [...prev, botMsg]);
    } finally {
      setIsLoading(false);
      scrollToBottom();
    }
    return false;
  };

  handleSendMessageRef.current = handleSendMessage;

  // Tự động kiểm tra giao dịch VietQR từ SePay webhook:
  // ngay khi thanh toán thành công, tự động báo cho Trợ lý AI tạo đơn & trả lời khách luôn (không cần bấm nút).
  useEffect(() => {
    if (!visible) {
      return;
    }

    const activeQrMsg = [...messages]
      .reverse()
      .find((m) => m.orderPaymentQr && !m.orderPaymentResolved);

    if (!activeQrMsg?.orderPaymentQr) {
      return;
    }

    const { paymentRef, amount, expiresAt } = activeQrMsg.orderPaymentQr;
    if (!paymentRef || autoConfirmedPaymentRefsRef.current.has(paymentRef)) {
      return;
    }

    const targetMsgId = activeQrMsg.id;
    let cancelled = false;
    let inFlight = false;

    const pollPaymentStatus = async () => {
      if (cancelled || inFlight || isLoading) return;
      if (autoConfirmedPaymentRefsRef.current.has(paymentRef)) return;
      if (expiresAt && Date.now() > new Date(expiresAt).getTime()) return;

      inFlight = true;
      try {
        const activeSession = authStore.getSession();
        const accessToken = activeSession?.accessToken || authSession?.accessToken || null;
        const params = new URLSearchParams({ paymentRef });
        if (amount > 0) params.set('amount', String(Math.round(amount)));
        const status = await customerApiClient.request<{ paid?: boolean }>(
          `/api/v1/ai-assistant/payment-status?${params.toString()}`,
          { method: 'GET', accessToken },
        );

        if (!cancelled && status?.paid === true && !autoConfirmedPaymentRefsRef.current.has(paymentRef)) {
          autoConfirmedPaymentRefsRef.current.add(paymentRef);
          setMessages((prev) =>
            prev.map((item) =>
              item.id === targetMsgId ? { ...item, orderPaymentResolved: 'PAID' } : item,
            ),
          );
          void handleSendMessageRef.current?.(
            'Hệ thống đã nhận thanh toán VietQR tự động, xác nhận tạo đơn',
            {
              action: 'CONFIRM_ORDER_PAYMENT',
              paymentRef,
              silentUserMessage: true,
            },
          );
        }
      } catch {
        // Ignore transient network errors and keep polling
      } finally {
        inFlight = false;
      }
    };

    void pollPaymentStatus();
    const timer = setInterval(() => {
      void pollPaymentStatus();
    }, 2500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [visible, messages, isLoading, authSession?.accessToken]);

  return (
    <>
    <Modal
      visible={visible && !complaintsVisible}
      animationType="slide"
      transparent={true}
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <KeyboardAvoidingView
          style={[
            styles.keyboardContainer,
            Platform.OS === 'android' && keyboardHeight > 0
              ? { paddingBottom: keyboardHeight, height: '100%' }
              : null,
          ]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.chatSheet}>
            {/* 1. Header (Synchronized with Web Tracking Nexus AI Robot) */}
            <View style={styles.header}>
              <View style={styles.headerTop}>
              <View style={styles.headerLeft}>
                <View style={styles.botIconWrapper}>
                  <MaterialCommunityIcons name="robot" size={22} color="#FFFFFF" />
                </View>
                <View style={styles.headerCopy}>
                  <View style={styles.titleRow}>
                    <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail">Nexus AI Robot</Text>
                    <View style={styles.ragBadge}>
                      <Text style={styles.ragBadgeText}>AI BOT</Text>
                    </View>
                  </View>
                  <View style={styles.statusRow}>
                    <View style={styles.statusDot} />
                    <Text style={styles.headerSubtitle} numberOfLines={1} ellipsizeMode="tail">Trợ lý robot bưu chính trực tuyến 24/7</Text>
                  </View>
                </View>
              </View>

              <View style={styles.headerActions}>
                <TouchableOpacity
                  onPress={handleClearChat}
                  style={styles.closeBtn}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel="Làm mới cuộc trò chuyện"
                >
                  <Ionicons name="refresh-outline" size={20} color="#FFFFFF" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={onClose}
                  style={styles.closeBtn}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  accessibilityRole="button"
                  accessibilityLabel="Đóng khung chat"
                >
                  <Ionicons name="close" size={22} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
              </View>
              <View style={styles.headerTabs}>
                <TouchableOpacity
                  onPress={() => {
                    setHeaderTab('tickets');
                    setComplaintsVisible(true);
                  }}
                  style={[styles.headerTab, headerTab === 'tickets' && styles.headerTabActive]}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={`Khiếu nại của tôi, ${complaintCount} phiếu`}
                >
                  <Ionicons name="shield-outline" size={15} color={headerTab === 'tickets' ? '#E11D48' : '#FFFFFF'} />
                  <Text style={[styles.headerTabText, headerTab === 'tickets' && styles.headerTabTextActive]}>Khiếu nại</Text>
                  {complaintCount > 0 && (
                    <View style={styles.headerCountBadge}>
                      <Text style={styles.headerCountText}>{complaintCount > 99 ? '99+' : complaintCount}</Text>
                    </View>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => Linking.openURL('https://zalo.me/0869500573')}
                  style={styles.headerTab}
                  activeOpacity={0.85}
                  accessibilityRole="link"
                  accessibilityLabel="Mở Zalo hỗ trợ"
                >
                  <Text style={styles.headerTabText}>Zalo</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Operational Linehaul SLA Banner */}
            <View style={styles.slaBanner}>
              <View style={styles.slaLeft}>
                <View style={styles.slaDot} />
                <Text style={styles.slaText}>
                  Tuyến Trục Quốc Gia: <Text style={styles.slaBold}>Bình thường</Text>
                </Text>
              </View>
              <Text style={styles.slaBadge}>SLA 99.4%</Text>
            </View>

            {/* 2. Quick Suggestions Chips */}
            <View style={styles.quickSuggestionsWrapper}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickSuggestionsContent}
              >
                {QUICK_SUGGESTIONS.map((item, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.suggestionChip}
                    onPress={() => handleSendMessage(item.query)}
                    disabled={isLoading}
                    activeOpacity={0.8}
                  >
                    <Ionicons name={item.icon} size={13} color="#1D4ED8" />
                    <Text style={styles.suggestionText}>{item.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* 3. Message List */}
            <ScrollView
              ref={scrollViewRef}
              style={styles.messagesContainer}
              contentContainerStyle={styles.messagesContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {messages.map((msg) => (
                <View
                  key={msg.id}
                  style={[
                    styles.messageRow,
                    msg.sender === 'user' ? styles.messageRowUser : styles.messageRowBot,
                  ]}
                >
                  {msg.sender === 'bot' && (
                    <View style={styles.botAvatarMini}>
                      <MaterialCommunityIcons name="robot" size={16} color="#FFFFFF" />
                    </View>
                  )}

                  <View
                    style={[
                      styles.messageBubble,
                      msg.sender === 'user' ? styles.bubbleUser : styles.bubbleBot,
                    ]}
                  >
                    {/* Tool Used Badge */}
                    {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                      <View style={styles.toolsUsedRow}>
                        {msg.toolsUsed.map((tool, tIdx) => {
                          const friendlyLabel = formatToolBadge(tool);
                          if (!friendlyLabel) return null;
                          return (
                            <View key={tIdx} style={styles.toolBadge}>
                              <Ionicons name="shield-checkmark-outline" size={10} color="#1D4ED8" />
                              <Text style={styles.toolBadgeText}>{friendlyLabel}</Text>
                            </View>
                          );
                        })}
                      </View>
                    )}

                    {/* Text Body */}
                    <RenderFormattedMessage
                      text={msg.text}
                      isUser={msg.sender === 'user'}
                      onInternalLinkPress={(path) => {
                        if (path === '/login') {
                          onRequireLogin?.();
                        }
                      }}
                    />

                    {/* Interactive Order Creation Form */}
                    {msg.orderFormRequested && (
                      <OrderCreationFormMobile
                        defaultSenderName={currentUser?.displayName || currentUser?.username || ''}
                        defaultSenderPhone={currentUser?.phone || ''}
                        initialData={msg.orderFormData}
                        onSubmit={(formData) => {
                          handleSendMessage(
                            `Tạo đơn hàng từ ${formData.senderCity} đi ${formData.receiverCity}: ${formData.itemName}`,
                            {
                              action: 'SUBMIT_ORDER_FORM',
                              orderData: formData,
                            }
                          );
                        }}
                        onCancel={() => {
                          handleSendMessage('Hủy tạo đơn', { action: 'CANCEL_ORDER' });
                        }}
                      />
                    )}

                    {msg.claimFormRequested && (
                      <ClaimTicketForm
                        defaults={{
                          ...msg.claimFormData,
                          customerName: msg.claimFormData?.customerName || currentUser?.displayName || currentUser?.username || '',
                          customerPhone: msg.claimFormData?.customerPhone || currentUser?.phone || '',
                        }}
                        disabled={isLoading}
                        onSubmit={(claimData) => handleSendMessage(`Gửi phiếu khiếu nại vận đơn ${claimData.shipmentCode}`, {
                          action: 'SUBMIT_CLAIM_TICKET', claimData,
                        })}
                        onCancel={() => setMessages((prev) => prev.map((item) => item.id === msg.id ? { ...item, claimFormRequested: false } : item))}
                      />
                    )}

                    {/* Redelivery Interactive Calendar & Confirmation Form (Human-in-the-Loop) */}
                    {msg.redeliveryConfirmation && (
                      <InlineRedeliveryCalendarFormMobile
                        conf={msg.redeliveryConfirmation}
                        resolved={msg.redeliveryConfirmationResolved}
                        confirmedSummary={msg.redeliveryConfirmedSummary}
                        disabled={isLoading}
                        onConfirm={(payload) => {
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id
                                ? {
                                    ...item,
                                    redeliveryConfirmationResolved: 'CONFIRMED',
                                    redeliveryConfirmedSummary: payload.preferredTime,
                                  }
                                : item,
                            ),
                          );
                          handleSendMessage(
                            `Xác nhận hẹn giao lại đơn ${payload.trackingCode} vào ${payload.preferredTime}`,
                            { action: 'CONFIRM_REDELIVERY', redeliveryData: payload },
                          );
                        }}
                        onCancel={() => {
                          const conf = msg.redeliveryConfirmation!;
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id
                                ? { ...item, redeliveryConfirmationResolved: 'CANCELLED' }
                                : item,
                            ),
                          );
                          handleSendMessage(`Hủy yêu cầu hẹn giao lại đơn ${conf.trackingCode}`, {
                            action: 'CANCEL_REDELIVERY',
                          });
                        }}
                      />
                    )}

                    {/* Order Confirmation Card */}
                    {msg.orderConfirmation && (
                      <View style={formStyles.confirmationCard}>
                        <View style={formStyles.confHeader}>
                          <Text style={formStyles.confTitle}>Đơn hàng chờ xác nhận</Text>
                          <View style={formStyles.confBadge}>
                            <Text style={formStyles.confBadgeText}>Chưa tạo đơn</Text>
                          </View>
                        </View>
                        <View style={formStyles.confBody}>
                          <Text style={formStyles.confLine}>Người gửi: <Text style={formStyles.confBold}>{msg.orderConfirmation.senderName} ({msg.orderConfirmation.senderPhone})</Text></Text>
                          <Text style={formStyles.confLine}>Lấy tại: <Text style={formStyles.confBold}>{[msg.orderConfirmation.senderAddress, msg.orderConfirmation.senderWard, msg.orderConfirmation.senderCity].filter(Boolean).join(', ')} [{msg.orderConfirmation.senderHubCode || '07904W001'}]</Text></Text>
                          <Text style={formStyles.confLine}>Người nhận: <Text style={formStyles.confBold}>{msg.orderConfirmation.receiverName} ({msg.orderConfirmation.receiverPhone})</Text></Text>
                          <Text style={formStyles.confLine}>Giao đến: <Text style={formStyles.confBold}>{[msg.orderConfirmation.receiverAddress, msg.orderConfirmation.receiverWard, msg.orderConfirmation.receiverCity].filter(Boolean).join(', ')} [{msg.orderConfirmation.receiverHubCode || 'HUB-HN-001'}]</Text></Text>
                          <Text style={formStyles.confLine}>Hàng hóa: <Text style={formStyles.confBold}>{msg.orderConfirmation.itemName} ({msg.orderConfirmation.weightKg} kg • {msg.orderConfirmation.lengthCm || 10}x{msg.orderConfirmation.widthCm || 10}x{msg.orderConfirmation.heightCm || 10} cm)</Text></Text>
                          <Text style={[formStyles.confLine, { fontSize: 10, color: '#64748B' }]}>Quy đổi thể tích IATA: {Number((((msg.orderConfirmation.lengthCm || 10) * (msg.orderConfirmation.widthCm || 10) * (msg.orderConfirmation.heightCm || 10)) / 6000).toFixed(2))} kg</Text>
                          <View style={formStyles.confFeeRow}>
                            <Text style={formStyles.confFee}>COD: {Number(msg.orderConfirmation.codAmount || 0).toLocaleString('vi-VN')} đ</Text>
                            <Text style={formStyles.confFee}>Cước: {Number(msg.orderConfirmation.shippingFee || 21500).toLocaleString('vi-VN')} đ</Text>
                          </View>
                          <Text style={[formStyles.confLine, { marginTop: 4 }]}>
                            Người trả cước:{' '}
                            <Text style={[formStyles.confBold, msg.orderConfirmation.payer === 'SENDER' ? { color: '#B45309' } : undefined]}>
                              {msg.orderConfirmation.payer === 'SENDER'
                                ? 'Người gửi trả trước (VietQR)'
                                : 'Người nhận trả khi giao'}
                            </Text>
                          </Text>
                          {msg.orderConfirmation.payer === 'SENDER' && (
                            <Text style={[formStyles.confLine, { fontSize: 10, color: '#92400E', marginTop: 2 }]}>
                              Đơn hàng chỉ được tạo sau khi người gửi thanh toán cước qua mã VietQR.
                            </Text>
                          )}
                        </View>
                        {!msg.orderConfirmationResolved ? (
                          <View style={formStyles.confBtnRow}>
                            <TouchableOpacity
                              style={[formStyles.confConfirmBtn, isLoading && { opacity: 0.6 }]}
                              disabled={isLoading}
                              onPress={() => {
                                setMessages((prev) =>
                                  prev.map((item) =>
                                    item.id === msg.id ? { ...item, orderConfirmationResolved: 'CONFIRMED' } : item,
                                  ),
                                );
                                handleSendMessage(
                                  msg.orderConfirmation.payer === 'SENDER'
                                    ? 'Xác nhận và lấy mã QR thanh toán'
                                    : 'Xác nhận tạo đơn',
                                  { action: 'CONFIRM_ORDER' },
                                );
                              }}
                            >
                              <Text style={formStyles.confConfirmText}>
                                {msg.orderConfirmation.payer === 'SENDER'
                                  ? 'Xác nhận & Lấy mã QR'
                                  : 'Xác nhận tạo đơn'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[formStyles.confCancelBtn, isLoading && { opacity: 0.6 }]}
                              disabled={isLoading}
                              onPress={() => {
                                setMessages((prev) =>
                                  prev.map((item) =>
                                    item.id === msg.id ? { ...item, orderConfirmationResolved: 'CANCELLED' } : item,
                                  ),
                                );
                                handleSendMessage('Hủy tạo đơn', { action: 'CANCEL_ORDER' });
                              }}
                            >
                              <Text style={formStyles.confCancelText}>Hủy</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <Text style={[formStyles.confLine, { marginTop: 6, fontWeight: '600', color: '#475569' }]}>
                            {msg.orderConfirmationResolved === 'CONFIRMED'
                              ? msg.orderConfirmation.payer === 'SENDER'
                                ? 'Đã xác nhận — Chuyển sang thanh toán VietQR'
                                : 'Đã xác nhận tạo đơn'
                              : 'Đã hủy tạo đơn'}
                          </Text>
                        )}
                      </View>
                    )}

                    {/* Mandatory Sender-Pays VietQR Payment Card */}
                    {msg.orderPaymentQr && (
                      <InlineOrderPaymentQrCardMobile
                        qr={msg.orderPaymentQr}
                        resolved={msg.orderPaymentResolved}
                        disabled={isLoading}
                        onConfirmPaid={() => {
                          const paymentRef = msg.orderPaymentQr!.paymentRef;
                          autoConfirmedPaymentRefsRef.current.add(paymentRef);
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id ? { ...item, orderPaymentResolved: 'PAID' } : item,
                            ),
                          );
                          handleSendMessage('Tôi đã thanh toán cước, xác nhận tạo đơn', {
                            action: 'CONFIRM_ORDER_PAYMENT',
                            paymentRef,
                          });
                        }}
                        onCancel={() => {
                          setMessages((prev) =>
                            prev.map((item) =>
                              item.id === msg.id ? { ...item, orderPaymentResolved: 'CANCELLED' } : item,
                            ),
                          );
                          handleSendMessage('Hủy tạo đơn', { action: 'CANCEL_ORDER' });
                        }}
                      />
                    )}

                    {/* Interactive Shipment Cards */}
                    {msg.shipmentCards && msg.shipmentCards.length > 0 && (
                      <View style={styles.shipmentCardsContainer}>
                        <View style={styles.shipmentCardsHeader}>
                          <Text style={styles.shipmentCardsTitle}>DANH SÁCH BƯU KIỆN ({msg.shipmentCards.length})</Text>
                          <Text style={styles.shipmentCardsSub}>Chạm thẻ để tra cứu</Text>
                        </View>
                        {msg.shipmentCards.map((card, idx) => (
                          <TouchableOpacity
                            key={card.code || idx}
                            style={styles.shipmentCardItem}
                            onPress={() => handleSendMessage(`Tra cứu hành trình đơn ${card.code}`)}
                            activeOpacity={0.7}
                          >
                            <View style={styles.shipmentCardRowTop}>
                              <Text style={styles.shipmentCardCode}>{card.code}</Text>
                              <View style={styles.shipmentCardBadge}>
                                <Text style={styles.shipmentCardBadgeText}>
                                   {card.statusText || card.status || 'Đang xử lý'}
                                </Text>
                              </View>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                              <Ionicons name="cube-outline" size={13} color="#0052CC" style={{ marginRight: 4 }} />
                              <Text style={styles.shipmentCardItemName} numberOfLines={1}>
                                {card.itemName || 'Kiện hàng'}
                              </Text>
                            </View>
                            <View style={styles.shipmentCardRowBottom}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                                <Ionicons name="location-outline" size={13} color="#64748B" style={{ marginRight: 3 }} />
                                <Text style={styles.shipmentCardDest} numberOfLines={1}>
                                  {card.receiverCity || card.receiverName || 'Điểm giao'}
                                </Text>
                              </View>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <Text style={styles.shipmentCardAction}>Tra cứu</Text>
                                <Ionicons name="arrow-forward" size={12} color="#0052CC" style={{ marginLeft: 2 }} />
                              </View>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}

                    {/* Link Quy định & Chính sách dịch vụ */}
                    {msg.sender === 'bot' && (
                      <View style={styles.policyRowContainer}>
                        <Ionicons name="shield-checkmark" size={13} color="#1D4ED8" style={{ marginRight: 4 }} />
                        <Text style={styles.policyRowText}>
                          Theo Quy chuẩn & Chính sách dịch vụ Nexus Logistics
                        </Text>
                      </View>
                    )}

                    {/* Interactive Action Chips */}
                    {msg.actionChips && msg.actionChips.length > 0 && (
                      <View style={styles.actionChipsContainer}>
                        {msg.actionChips.map((chip, cIdx) => (
                          <TouchableOpacity
                            key={cIdx}
                            style={styles.actionChipItem}
                            onPress={() => {
                              if (chip.query.endsWith('là ') || chip.query.endsWith('sđt ')) {
                                setInputMessage(chip.query);
                              } else if (chip.label.includes('Đăng nhập')) {
                                onRequireLogin?.();
                              } else if (
                                chip.label === 'Xác nhận tạo đơn' ||
                                chip.query === 'Xác nhận tạo đơn' ||
                                chip.label === 'Xác nhận & Lấy mã QR thanh toán' ||
                                chip.query === 'Xác nhận và lấy mã QR thanh toán'
                              ) {
                                handleSendMessage(chip.query || 'Xác nhận tạo đơn', { action: 'CONFIRM_ORDER' });
                              } else if (
                                chip.label === 'Tôi đã thanh toán — Tạo đơn' ||
                                chip.query === 'Tôi đã thanh toán cước, xác nhận tạo đơn'
                              ) {
                                const latestQr = [...messages].reverse().find((m) => m.orderPaymentQr)?.orderPaymentQr;
                                handleSendMessage('Tôi đã thanh toán cước, xác nhận tạo đơn', {
                                  action: 'CONFIRM_ORDER_PAYMENT',
                                  paymentRef: latestQr?.paymentRef,
                                });
                              } else if (
                                chip.label === 'Tạo đơn ngay' ||
                                chip.query === 'Tạo đơn ngay' ||
                                chip.label === 'Chỉnh sửa thông tin'
                              ) {
                                handleSendMessage('Tạo đơn ngay', { action: 'OPEN_ORDER_FORM' });
                              } else if (
                                chip.label === 'Hủy tạo đơn' ||
                                chip.label === 'Hủy thanh toán' ||
                                chip.query === 'Hủy tạo đơn'
                              ) {
                                handleSendMessage('Hủy tạo đơn', { action: 'CANCEL_ORDER' });
                              } else if (chip.label === 'Xác nhận hẹn giao lại') {
                                handleSendMessage(chip.query, { action: 'CONFIRM_REDELIVERY' });
                              } else if (chip.label === 'Hủy hẹn giao lại') {
                                handleSendMessage(chip.query, { action: 'CANCEL_REDELIVERY' });
                              } else if (chip.label === 'Tạo phiếu khiếu nại' || chip.query === 'Mở form khiếu nại' || chip.query.startsWith('Mở form khiếu nại')) {
                                handleSendMessage(chip.query || 'Mở biểu mẫu khiếu nại', { action: 'OPEN_CLAIM_FORM' });
                              } else if (chip.label === 'Khiếu nại của tôi' || chip.query === 'Kiểm tra phiếu khiếu nại của tôi') {
                                setHeaderTab('tickets');
                                setComplaintsVisible(true);
                              } else {
                                handleSendMessage(chip.query);
                              }
                            }}
                            disabled={isLoading}
                            activeOpacity={0.7}
                          >
                            <Ionicons name={(chip.icon as any) || 'flash-outline'} size={12} color="#1D4ED8" />
                            <Text style={styles.actionChipText}>{chip.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}

                    {/* Timestamp */}
                    <Text
                      style={[
                        styles.timestampText,
                        msg.sender === 'user' ? styles.timestampUser : styles.timestampBot,
                      ]}
                    >
                      {msg.time}
                    </Text>
                  </View>
                </View>
              ))}

              {isLoading && (
                <View style={[styles.messageRow, styles.messageRowBot]}>
                  <View style={styles.botAvatarMini}>
                    <MaterialCommunityIcons name="robot" size={16} color="#FFFFFF" />
                  </View>
                  <View style={[styles.messageBubble, styles.bubbleBot, styles.loadingBubble]}>
                    <ActivityIndicator size="small" color="#1D4ED8" />
                    <Text style={styles.loadingText}>Đang kết nối bưu cục & tra cứu dữ liệu...</Text>
                  </View>
                </View>
              )}
            </ScrollView>

            {/* 4. Footer Input */}
            <View style={styles.footerContainer}>
              <View style={styles.inputWrapper}>
                <TextInput
                  value={inputMessage}
                  onChangeText={setInputMessage}
                  placeholder="Nhập mã vận đơn, mã CLM hoặc hỏi cước..."
                  placeholderTextColor="#94A3B8"
                  style={styles.textInput}
                  multiline={false}
                  returnKeyType="send"
                  onSubmitEditing={() => handleSendMessage()}
                  editable={!isLoading}
                  onFocus={() => {
                    setTimeout(() => {
                      scrollViewRef.current?.scrollToEnd({ animated: true });
                    }, 120);
                  }}
                />
                <TouchableOpacity
                  style={[
                    styles.sendButton,
                    (!inputMessage.trim() || isLoading) && styles.sendButtonDisabled,
                  ]}
                  onPress={() => handleSendMessage()}
                  disabled={!inputMessage.trim() || isLoading}
                  activeOpacity={0.8}
                >
                  <Ionicons name="send" size={16} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <Text style={styles.footerCaption}>Nexus Express • Hệ thống chuyển phát nhanh toàn quốc • Hotline: 1900 1234</Text>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
    <CustomerComplaintsModal
      visible={complaintsVisible}
      onClose={() => {
        setComplaintsVisible(false);
        setHeaderTab('chat');
      }}
    />
    </>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  keyboardContainer: {
    width: '100%',
    height: '92%',
  },
  chatSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  header: {
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 0,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  headerCopy: {
    minWidth: 0,
    flexShrink: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  botIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    flexShrink: 1,
  },
  ragBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  ragBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#34D399',
  },
  headerSubtitle: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.85)',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  closeBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  headerTabs: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
    marginTop: 10,
    minHeight: 42,
  },
  headerTab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 82,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  headerTabActive: {
    backgroundColor: '#FFFFFF',
  },
  headerTabText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
  },
  headerTabTextActive: {
    color: '#1E293B',
  },
  headerCountBadge: {
    minWidth: 26,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 12,
    backgroundColor: '#C92342',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCountText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    includeFontPadding: false,
  },
  slaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1E3A8A',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#172554',
  },
  slaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  slaDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#38BDF8',
  },
  slaText: {
    fontSize: 11,
    color: '#BFDBFE',
  },
  slaBold: {
    fontWeight: '700',
    color: '#FFFFFF',
  },
  slaBadge: {
    fontSize: 10,
    fontWeight: '600',
    color: '#93C5FD',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  quickSuggestionsWrapper: {
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingVertical: 8,
  },
  quickSuggestionsContent: {
    paddingHorizontal: 12,
    gap: 8,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    ...shadows.sm,
  },
  suggestionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#334155',
  },
  messagesContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  messagesContent: {
    padding: 16,
    gap: 12,
  },
  messageRow: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 2,
  },
  messageRowUser: {
    justifyContent: 'flex-end',
  },
  messageRowBot: {
    justifyContent: 'flex-start',
  },
  botAvatarMini: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#1D4ED8',
    borderWidth: 1,
    borderColor: '#60A5FA',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    marginRight: 8,
  },
  messageBubble: {
    maxWidth: '82%',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 18,
  },
  bubbleUser: {
    backgroundColor: '#1D4ED8',
    borderBottomRightRadius: 4,
  },
  bubbleBot: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderBottomLeftRadius: 4,
    ...shadows.sm,
  },
  toolsUsedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginBottom: 6,
  },
  toolBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  toolBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  messageText: {
    fontSize: 13,
    lineHeight: 19,
  },
  messageTextUser: {
    color: '#FFFFFF',
    fontWeight: '500',
  },
  messageTextBot: {
    color: '#1E293B',
  },
  inlineLinkBot: {
    color: '#1D4ED8',
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  formattedContainer: {
    gap: 2,
  },
  emptyLineSpacer: {
    height: 4,
  },
  horizontalDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 6,
  },
  numberedRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingLeft: 2,
    marginVertical: 1.5,
  },
  numberedPrefix: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
    minWidth: 16,
    marginTop: 1,
  },
  tableContainer: {
    marginVertical: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tableDataRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tableCell: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#334155',
  },
  tableHeaderCell: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingLeft: 2,
    marginVertical: 1.5,
  },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#1D4ED8',
    marginTop: 7,
  },
  bulletTextWrapper: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: '#1E293B',
  },
  boldTextBot: {
    fontWeight: '700',
    color: '#0F172A',
  },
  sectionHeaderRow: {
    marginTop: 4,
    marginBottom: 2,
  },
  sectionHeaderText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    lineHeight: 20,
  },
  paragraphText: {
    marginVertical: 1,
  },
  policyRowContainer: {
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    flexDirection: 'row',
    alignItems: 'center',
  },
  policyRowText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#1D4ED8',
    flex: 1,
  },
  timestampText: {
    fontSize: 9,
    marginTop: 4,
    textAlign: 'right',
  },
  timestampUser: {
    color: 'rgba(255, 255, 255, 0.7)',
  },
  timestampBot: {
    color: '#94A3B8',
  },
  loadingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  loadingText: {
    fontSize: 12,
    color: '#64748B',
    fontStyle: 'italic',
  },
  footerContainer: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textInput: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 22,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 13,
    color: '#1E293B',
    maxHeight: 80,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.md,
  },
  sendButtonDisabled: {
    opacity: 0.4,
  },
  footerCaption: {
    fontSize: 10,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 6,
  },
  shipmentCardsContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 6,
  },
  shipmentCardsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  shipmentCardsTitle: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
    letterSpacing: 0.5,
  },
  shipmentCardsSub: {
    fontSize: 9,
    color: '#94A3B8',
    fontStyle: 'italic',
  },
  shipmentCardItem: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 9,
    gap: 4,
  },
  shipmentCardRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  shipmentCardCode: {
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontWeight: '700',
    fontSize: 12,
    color: '#0F172A',
  },
  shipmentCardBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  shipmentCardBadgeText: {
    fontSize: 9,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  shipmentCardItemName: {
    fontSize: 11,
    fontWeight: '500',
    color: '#334155',
  },
  shipmentCardRowBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#EDF2F7',
  },
  shipmentCardDest: {
    fontSize: 10,
    color: '#64748B',
    flex: 1,
  },
  shipmentCardAction: {
    fontSize: 10,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  actionChipsContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  actionChipItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 4,
  },
  actionChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#1D4ED8',
  },
});
