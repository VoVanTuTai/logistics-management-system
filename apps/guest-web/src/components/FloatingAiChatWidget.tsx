import { Link } from 'react-router-dom';
import { authApi } from '../services/api/auth.api';
import { ticketsApi, newTicketRequestId } from '../services/api/tickets.api';
import { apiClient } from '../services/client';
import { normalizeLocation } from '../utils/hubMatching';
import React, { useState, useRef, useEffect } from 'react';
import {
  MessageSquare,
  ArrowUp,
  X,
  RotateCcw,
  ChevronDown,
  User,
  MapPin,
  ArrowRight,
  Copy,
  Check,
  Package,
  Bot,
  Sparkles,
  Truck,
  Camera,
  Upload,
  ShieldAlert,
  CheckCircle2,
  Building2,
  AlertTriangle,
  FileText,
  RefreshCw,
  Clock,
  Calendar,
  Send,
  Eye,
  Lock,
  Phone,
  LogIn,
  QrCode,
  ShieldCheck,
  CreditCard,
} from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { ZaloIcon } from './ZaloIcon';
import {
  getWardsForProvinceName,
  resolveHubForAddress,
  parseWardAndDistrict,
} from '../utils/vietnamAdministrativeData';

export interface RedeliveryDateOption {
  isoDate: string;
  label: string;
  shortLabel: string;
  weekday: string;
}

export interface RedeliveryConfirmationData {
  trackingCode: string;
  preferredTime: string;
  selectedDate?: string;
  selectedTimeSlot?: string;
  minDate?: string;
  maxDate?: string;
  maxHoldDays?: number;
  allowedDates?: RedeliveryDateOption[];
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

export interface RedeliverySubmitPayload {
  trackingCode: string;
  selectedDate: string;
  timeSlot: string;
  preferredTime: string;
}

export interface OrderPaymentQrData {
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
  orderSummary?: {
    senderName?: string;
    senderPhone?: string;
    receiverName?: string;
    receiverPhone?: string;
    itemName?: string;
    weightKg?: number;
    senderHubCode?: string;
    senderHubName?: string;
    receiverHubCode?: string;
    receiverHubName?: string;
  };
}

const InlineOrderPaymentQrCard: React.FC<{
  qr: OrderPaymentQrData;
  resolved?: 'PAID' | 'CANCELLED';
  disabled?: boolean;
  onConfirmPaid: () => void;
  onCancel: () => void;
}> = ({ qr, resolved, disabled, onConfirmPaid, onCancel }) => {
  const [copiedField, setCopiedField] = useState<'acc' | 'memo' | null>(null);

  const handleCopy = (value: string, field: 'acc' | 'memo') => {
    try {
      navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard errors in non-HTTPS contexts
    }
  };

  return (
    <div className="mt-3 p-3.5 bg-gradient-to-b from-blue-50/90 to-white border border-blue-200 rounded-2xl space-y-2.5 text-xs shadow-xs">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-200/70">
        <div className="flex items-center gap-1.5 font-bold text-blue-900">
          <QrCode className="h-4 w-4 text-blue-600 shrink-0" />
          <span>Thanh toán cước VietQR</span>
        </div>
        {resolved === 'PAID' ? (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
            Đã xác nhận thanh toán
          </span>
        ) : resolved === 'CANCELLED' ? (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
            Đã hủy
          </span>
        ) : (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
            Chờ thanh toán • Chưa tạo đơn
          </span>
        )}
      </div>

      {/* Amount summary */}
      <div className="p-2.5 rounded-xl bg-blue-600 text-white flex items-center justify-between gap-2">
        <div>
          <span className="text-[10px] uppercase tracking-wider text-blue-100 block font-semibold">
            Cước người gửi thanh toán
          </span>
          <span className="text-base font-extrabold font-mono">
            {Number(qr.amount || 0).toLocaleString('vi-VN')} đ
          </span>
        </div>
        <div className="text-right">
          <span className="text-[10px] text-blue-100 block">Người nhận trả khi giao</span>
          <span className="text-[11px] font-bold font-mono">
            {Number(qr.codAmount || 0) > 0
              ? `${Number(qr.codAmount).toLocaleString('vi-VN')} đ (COD)`
              : '0 đ'}
          </span>
        </div>
      </div>

      {!resolved && (
        <>
          {/* QR image */}
          <div className="flex flex-col items-center py-1">
            <div className="bg-white p-2 rounded-xl border border-slate-200 shadow-xs">
              <img
                src={qr.qrUrl}
                alt={`VietQR thanh toán cước ${qr.paymentRef}`}
                className="w-44 h-44 object-contain"
              />
            </div>
            <span className="text-[10px] text-slate-500 mt-1 text-center">
              Mở App Ngân hàng bất kỳ để quét mã VietQR Napas 247
            </span>
          </div>

          {/* Bank details */}
          <div className="space-y-1.5 bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Ngân hàng</span>
              <span className="font-semibold text-slate-900">{qr.bankName}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Số tài khoản</span>
              <div className="flex items-center gap-1.5">
                <code className="font-mono font-bold text-slate-900">{qr.accountNumber}</code>
                <button
                  type="button"
                  onClick={() => handleCopy(qr.accountNumber, 'acc')}
                  className="p-1 rounded bg-white border border-slate-200 hover:bg-blue-50 text-slate-600 hover:text-blue-700 transition cursor-pointer"
                  title="Sao chép số tài khoản"
                >
                  {copiedField === 'acc' ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Chủ tài khoản</span>
              <span className="font-semibold text-slate-900 text-right">{qr.accountName}</span>
            </div>
            <div className="pt-1 border-t border-slate-200">
              <span className="text-[10px] font-semibold uppercase text-slate-500 block mb-1">
                Nội dung chuyển khoản (bắt buộc giữ nguyên)
              </span>
              <div className="flex items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-2 py-1.5">
                <code className="font-mono font-extrabold text-blue-700 text-[11px] break-all">
                  {qr.transferMemo}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(qr.transferMemo, 'memo')}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:text-blue-800 shrink-0 cursor-pointer"
                >
                  {copiedField === 'memo' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span className="text-emerald-600">Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Chép</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-1.5 text-[10.5px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-2">
            <span className="mt-1 inline-block h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <span>
              Đang <strong>tự động kiểm tra giao dịch VietQR</strong>. Ngay khi chuyển khoản thành công, trợ lý AI sẽ tự động tạo đơn và trả mã vận đơn mà không cần bấm xác nhận.
            </span>
          </div>

          <div className="pt-1 flex gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={onConfirmPaid}
              className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 active:scale-95 text-white rounded-xl font-bold text-center shadow-xs transition cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>Tôi đã thanh toán — Tạo đơn</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={onCancel}
              className="py-2 px-3 border border-slate-300 hover:bg-slate-100 disabled:opacity-60 active:scale-95 text-slate-700 rounded-xl font-medium text-center transition cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const DEFAULT_REDELIVERY_SLOTS = [
  'Sáng (08:30 - 11:30)',
  'Chiều (13:30 - 17:30)',
  'Tối (18:00 - 20:30)',
  'Trong giờ hành chính',
];

function formatIsoDateVi(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function buildFallbackRedeliveryDates(maxHoldDays = 5): RedeliveryDateOption[] {
  const now = new Date();
  const startOffset = now.getHours() < 17 ? 0 : 1;
  const wdShort = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const wdFull = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const out: RedeliveryDateOption[] = [];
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

const InlineRedeliveryCalendarForm: React.FC<{
  conf: RedeliveryConfirmationData;
  resolved?: 'CONFIRMED' | 'CANCELLED';
  confirmedSummary?: string;
  disabled?: boolean;
  onConfirm: (payload: RedeliverySubmitPayload) => void;
  onCancel: () => void;
}> = ({ conf, resolved, confirmedSummary, disabled, onConfirm, onCancel }) => {
  const maxHoldDays = conf.maxHoldDays || 5;
  const allowedDates =
    conf.allowedDates && conf.allowedDates.length > 0
      ? conf.allowedDates
      : buildFallbackRedeliveryDates(maxHoldDays);
  const minDate = conf.minDate || allowedDates[0]?.isoDate || '';
  const maxDate = conf.maxDate || allowedDates[allowedDates.length - 1]?.isoDate || '';
  const timeSlots =
    conf.timeSlots && conf.timeSlots.length > 0 ? conf.timeSlots : DEFAULT_REDELIVERY_SLOTS;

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
  const selectedFormatted = `${selectedTimeSlot} - Ngày ${formatIsoDateVi(selectedDate)}`;
  const policyText =
    conf.holdPolicyText ||
    `Bưu cục phát giữ đơn miễn phí tối đa 0${maxHoldDays} ngày (từ ${formatIsoDateVi(minDate)} đến ${formatIsoDateVi(maxDate)}), hỗ trợ tối đa 03 lần phát miễn phí (0 VNĐ).`;

  return (
    <div className="mt-3 p-3 bg-blue-50/70 border border-blue-200/90 rounded-2xl space-y-2.5 text-xs shadow-xs">
      <div className="font-semibold text-blue-900 flex items-center justify-between pb-1.5 border-b border-blue-200/60">
        <span className="flex items-center gap-1.5">
          <Calendar className="h-4 w-4 text-blue-600" />
          Chọn lịch &amp; xác nhận hẹn giao lại
        </span>
        <span
          className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
            resolved === 'CONFIRMED'
              ? 'bg-emerald-100 text-emerald-800'
              : resolved === 'CANCELLED'
              ? 'bg-slate-200 text-slate-600'
              : 'bg-amber-100 text-amber-800'
          }`}
        >
          {resolved === 'CONFIRMED'
            ? 'Đã xác nhận'
            : resolved === 'CANCELLED'
            ? 'Đã hủy'
            : 'Chờ chọn lịch'}
        </span>
      </div>

      {/* Chính sách giữ đơn */}
      <div className="p-2 rounded-xl bg-amber-50/90 border border-amber-200/80 text-[11px] text-amber-900 leading-relaxed">
        <span className="font-semibold">Chính sách giữ đơn:</span> {policyText}
      </div>

      <div className="text-slate-600 space-y-1">
        <div>
          Mã vận đơn: <span className="font-semibold text-slate-900">{conf.trackingCode}</span>
        </div>
        {conf.itemName && (
          <div>
            Hàng hóa: <span className="font-medium text-slate-800">{conf.itemName}</span>
          </div>
        )}
        {conf.receiverName && (
          <div>
            Người nhận:{' '}
            <span className="font-medium text-slate-800">
              {conf.receiverName}
              {conf.receiverPhone ? ` (${conf.receiverPhone})` : ''}
            </span>
          </div>
        )}
        {conf.receiverAddress && (
          <div>
            Địa chỉ giao: <span className="font-medium text-slate-800">{conf.receiverAddress}</span>
          </div>
        )}
      </div>

      {resolved ? (
        <div className="pt-1.5 border-t border-blue-100 space-y-1">
          <div>
            Lịch hẹn:{' '}
            <span className="font-semibold text-blue-800">
              {confirmedSummary || conf.preferredTime}
            </span>
          </div>
          <div className="font-semibold text-emerald-700">Phí phát lại: {conf.feePolicy}</div>
        </div>
      ) : (
        <div className="space-y-2.5 pt-1 border-t border-blue-200/60">
          {/* Bước 1: Chọn ngày trong phạm vi chính sách */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-semibold text-slate-800">
                1. Chọn ngày giao lại ({formatIsoDateVi(minDate)} – {formatIsoDateVi(maxDate)})
              </label>
            </div>
            <div className="grid grid-cols-3 gap-1.5 mb-2">
              {allowedDates.map((d) => {
                const active = selectedDate === d.isoDate;
                return (
                  <button
                    key={d.isoDate}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedDate(d.isoDate)}
                    className={`py-1.5 px-2 rounded-lg border text-center transition cursor-pointer ${
                      active
                        ? 'bg-blue-600 border-blue-600 text-white font-semibold shadow-xs'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50/60'
                    }`}
                  >
                    <div className="text-[10px] opacity-90">{d.weekday}</div>
                    <div className="text-[11px] font-semibold">{d.shortLabel}</div>
                  </button>
                );
              })}
            </div>
            <input
              type="date"
              min={minDate}
              max={maxDate}
              value={selectedDate}
              disabled={disabled}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-blue-200 bg-white text-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
            {!isDateInRange && (
              <p className="mt-1 text-[11px] text-rose-600 font-medium">
                Ngày chọn phải nằm trong phạm vi lưu kho tối đa 0{maxHoldDays} ngày ({formatIsoDateVi(minDate)} – {formatIsoDateVi(maxDate)}).
              </p>
            )}
          </div>

          {/* Bước 2: Chọn khung giờ */}
          <div>
            <label className="block font-semibold text-slate-800 mb-1.5">
              2. Chọn khung giờ nhận hàng
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {timeSlots.map((slot) => {
                const active = selectedTimeSlot === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedTimeSlot(slot)}
                    className={`py-1.5 px-2 rounded-lg border text-[11px] text-left transition cursor-pointer ${
                      active
                        ? 'bg-blue-600 border-blue-600 text-white font-semibold shadow-xs'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50/60'
                    }`}
                  >
                    {slot}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tóm tắt lịch chuẩn bị xác nhận */}
          <div className="p-2 rounded-xl bg-white/90 border border-blue-100 space-y-0.5">
            <div className="text-[11px] text-slate-600">
              Lịch đã chọn:{' '}
              <span className="font-semibold text-blue-800">
                {isDateInRange ? selectedFormatted : 'Chưa hợp lệ'}
              </span>
            </div>
            <div className="text-[11px] font-semibold text-emerald-700">
              Phí phát lại: {conf.feePolicy}
            </div>
          </div>

          <div className="pt-0.5 flex gap-2">
            <button
              type="button"
              disabled={disabled || !isDateInRange}
              onClick={() =>
                onConfirm({
                  trackingCode: conf.trackingCode,
                  selectedDate,
                  timeSlot: selectedTimeSlot,
                  preferredTime: selectedFormatted,
                })
              }
              className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-50 text-white rounded-lg font-semibold text-center shadow-xs transition cursor-pointer"
            >
              Xác nhận hẹn giao lại
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={onCancel}
              className="py-2 px-3 border border-slate-300 hover:bg-slate-100 active:scale-95 disabled:opacity-50 text-slate-700 rounded-lg font-medium text-center transition cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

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

export interface OrderFormData {
  senderName: string;
  senderPhone: string;
  senderAddress: string;
  senderCity: string;
  senderWard?: string;
  senderDistrict?: string;
  senderHubCode?: string;
  senderHubName?: string;
  receiverName: string;
  receiverPhone: string;
  receiverAddress: string;
  receiverCity: string;
  receiverWard?: string;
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

export const VIETNAM_63_PROVINCES: string[] = [
  'An Giang',
  'Bà Rịa - Vũng Tàu',
  'Bắc Giang',
  'Bắc Kạn',
  'Bạc Liêu',
  'Bắc Ninh',
  'Bến Tre',
  'Bình Định',
  'Bình Dương',
  'Bình Phước',
  'Bình Thuận',
  'Cà Mau',
  'Cần Thơ',
  'Cao Bằng',
  'Đà Nẵng',
  'Đắk Lắk',
  'Đắk Nông',
  'Điện Biên',
  'Đồng Nai',
  'Đồng Tháp',
  'Gia Lai',
  'Hà Giang',
  'Hà Nam',
  'Hà Nội',
  'Hà Tĩnh',
  'Hải Dương',
  'Hải Phòng',
  'Hậu Giang',
  'Hòa Bình',
  'Hưng Yên',
  'Khánh Hòa',
  'Kiên Giang',
  'Kon Tum',
  'Lai Châu',
  'Lâm Đồng',
  'Lạng Sơn',
  'Lào Cai',
  'Long An',
  'Nam Định',
  'Nghệ An',
  'Ninh Bình',
  'Ninh Thuận',
  'Phú Thọ',
  'Phú Yên',
  'Quảng Bình',
  'Quảng Nam',
  'Quảng Ngãi',
  'Quảng Ninh',
  'Quảng Trị',
  'Sóc Trăng',
  'Sơn La',
  'Tây Ninh',
  'Thái Bình',
  'Thái Nguyên',
  'Thanh Hóa',
  'Thừa Thiên Huế',
  'Tiền Giang',
  'TP. Hồ Chí Minh',
  'Trà Vinh',
  'Tuyên Quang',
  'Vĩnh Long',
  'Vĩnh Phúc',
  'Yên Bái',
];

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
  orderFormData?: Partial<OrderFormData>;
  orderConfirmation?: any;
  orderConfirmationResolved?: 'CONFIRMED' | 'CANCELLED';
  orderPaymentQr?: OrderPaymentQrData;
  orderPaymentResolved?: 'PAID' | 'CANCELLED';
  claimFormRequested?: boolean;
  claimFormData?: {
    trackingCode?: string;
    category?: string;
    customerName?: string;
    customerPhone?: string;
    assignedHubCode?: string;
    assignedHubName?: string;
    routingReason?: string;
    custodyStage?: string;
    defaultDescription?: string;
  };
  redeliveryConfirmation?: RedeliveryConfirmationData;
  redeliveryConfirmationResolved?: 'CONFIRMED' | 'CANCELLED';
  redeliveryConfirmedSummary?: string;
}

const QUICK_SUGGESTIONS = [
  { label: 'Tạo đơn ngay', query: 'Tôi muốn tạo đơn hàng' },
  { label: 'Dự toán cước', query: 'Dự toán cước bưu kiện tiêu chuẩn 2kg từ TP.HCM đi Hà Nội' },
  { label: 'Tra cứu vận đơn', query: 'Tra cứu hành trình đơn hàng gần nhất của tôi' },
  { label: 'Bồi thường bể vỡ', query: 'Chính sách bồi thường hàng dễ vỡ khi bể vỡ' },
  { label: 'Quy định hoàn hàng', query: 'Quy định thu cước chuyển hoàn khi người nhận từ chối nhận hàng' },
];

const FormattedChatMessage: React.FC<{ text: string; isUser: boolean }> = ({ text, isUser }) => {
  if (isUser) {
    return <div className="whitespace-pre-wrap">{text}</div>;
  }

  // Pre-process: sanitize LaTeX math formulas to plain text, remove raw backticks, normalize asterisks, separators, and tables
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
    .replace(/\*{3,}/g, '**')
    // Fix accidental mismatched asterisks (*heading** -> **heading**, **heading* -> **heading**)
    .replace(/(^|[^\*])\*([^*\n]+)\*\*/g, '$1**$2**')
    .replace(/\*\*([^*\n]+)\*([^\*]|$)/g, '**$1**$2')
    // Clean raw dashes/separators (-- or ---)
    .replace(/^\s*--+\s*$/gm, '---')
    // Clean empty lines between markdown table rows
    .replace(/(\|.*?\|)\s*\n\s*\n\s*(\|)/g, '$1\n$2')
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F100}-\u{1F1FF}\u{1F200}-\u{1F2FF}\u{1F680}-\u{1F6FF}\u{1F600}-\u{1F64F}\u{1FA00}-\u{1FAFF}\u{200D}\u{FE0F}]/gu, '')
    .replace(/[📦📍🏷️👤💰🏢⏰🚚📋💡✅❌⚠️👋🚨💬💳🎁✈️⚖️📐🔄✏️🔑📱🔍🎉👉📌ℹ️📖]/g, '')
    .replace(/(^|\n)\s*([•\-\*])\s*\n+(\s*)/g, '$1• ');

  const rawLines = cleanText.split('\n');
  const lines: string[] = [];
  for (const line of rawLines) {
    if (line.trim() === '' && lines.length > 0 && lines[lines.length - 1].trim() === '') {
      continue;
    }
    lines.push(line);
  }

  const renderInlineFormatted = (content: string) => {
    // Matches markdown links: [text](url) and bold: **text**
    const regex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|\*\*([^*]+)\*\*/g;
    const elements: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        elements.push(content.slice(lastIndex, match.index));
      }

      if (match[1] && match[2]) {
        // [link text](url) -> Clickable Link (supports both internal /login and external https)
        const isInternal = match[2].startsWith('/');
        elements.push(
          <a
            key={`link-${match.index}`}
            href={match[2]}
            {...(!isInternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="text-blue-600 hover:text-blue-800 underline font-semibold inline-block break-all"
          >
            {match[1]}
          </a>
        );
      } else if (match[3]) {
        // **bold text**
        elements.push(
          <strong key={`bold-${match.index}`} className="font-semibold text-zinc-950">
            {match[3]}
          </strong>
        );
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < content.length) {
      elements.push(content.slice(lastIndex));
    }

    return elements.length > 0 ? elements : content;
  };

  // Group contiguous markdown table lines (| col | col |) into structured table blocks
  type RenderBlock =
    | { type: 'table'; headers: string[]; rows: string[][] }
    | { type: 'line'; line: string };

  const blocks: RenderBlock[] = [];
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
      // Filter out divider row (e.g., |---|---|)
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
    <div className="space-y-1.5 text-zinc-800 leading-relaxed font-sans text-[13px]">
      {blocks.map((block, bIdx) => {
        if (block.type === 'table') {
          return (
            <div key={`table-${bIdx}`} className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
              <table className="w-full text-left text-[12px] border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                    {block.headers.map((h, hIdx) => (
                      <th key={hIdx} className="py-1.5 px-2.5 text-xs">
                        {renderInlineFormatted(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50/60 transition-colors">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-1.5 px-2.5 text-slate-700 align-top">
                          {renderInlineFormatted(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        const trimmed = block.line.trim();
        if (!trimmed) {
          return <div key={`sp-${bIdx}`} className="h-1" />;
        }

        // Horizontal rule (--- or --)
        if (trimmed === '---' || /^[-*_]{2,}$/.test(trimmed)) {
          return <hr key={`hr-${bIdx}`} className="my-2 border-slate-200" />;
        }

        // Section header (# Header or ### Header or **1. Title** / **Title:**)
        const isMarkdownHeader = /^#{1,4}\s+/.test(trimmed);
        const isBoldOnlyHeader = /^\*\*[^*]+\*\*:?$/.test(trimmed);
        const isShortColonHeader = trimmed.length < 80 && trimmed.endsWith(':') && !trimmed.startsWith('•') && !trimmed.startsWith('-');
        if (isMarkdownHeader || isBoldOnlyHeader || isShortColonHeader) {
          const headerClean = trimmed.replace(/^#+\s*/, '');
          return (
            <div key={`hdr-${bIdx}`} className="font-semibold text-zinc-950 pt-1 text-[13px]">
              {renderInlineFormatted(headerClean)}
            </div>
          );
        }

        // Numbered list item (e.g. "1. Tách kiện" or "1. **Tách kiện**")
        const numberedMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
        if (numberedMatch) {
          return (
            <div key={`num-${bIdx}`} className="flex items-start gap-2 pl-0.5 py-0.5">
              <span className="font-bold text-blue-600 text-[12px] min-w-[16px] shrink-0 mt-0.5">
                {numberedMatch[1]}.
              </span>
              <div className="flex-1">{renderInlineFormatted(numberedMatch[2])}</div>
            </div>
          );
        }

        // Bullet list item (• or - or * but NEVER **)
        const isBullet = /^(?:[•\-]|(?:\*(?!\*)))\s+/.test(trimmed);
        if (isBullet) {
          const itemContent = trimmed.replace(/^(?:[•\-]|(?:\*(?!\*)))\s+/, '');
          return (
            <div key={`bullet-${bIdx}`} className="flex items-start gap-2 pl-0.5 py-0.5">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 mt-2 shrink-0" />
              <div className="flex-1">{renderInlineFormatted(itemContent)}</div>
            </div>
          );
        }

        return <p key={`p-${bIdx}`}>{renderInlineFormatted(trimmed)}</p>;
      })}
    </div>
  );
};

const InteractiveShipmentCards: React.FC<{
  cards: ShipmentCard[];
  onSelect: (code: string) => void;
}> = ({ cards, onSelect }) => {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopy = (e: React.MouseEvent, code: string) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-2">
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wide px-0.5">
        <span>Vận đơn liên quan ({cards.length})</span>
        <span className="text-[10px] text-blue-600 font-normal lowercase">nhấp để tra cứu</span>
      </div>

      <div className="flex flex-col gap-2">
        {cards.map((card, idx) => (
          <div
            key={card.code || idx}
            onClick={() => onSelect(card.code)}
            className="group border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/50 hover:border-blue-400 p-3 rounded-xl transition-all cursor-pointer text-left shadow-xs hover:shadow-md hover:shadow-blue-500/5"
          >
            <div className="flex items-center justify-between gap-1.5 mb-1.5">
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-bold text-blue-700 text-xs tracking-tight">
                  #{card.code}
                </span>
                <button
                  type="button"
                  onClick={(e) => handleCopy(e, card.code)}
                  title="Sao chép mã"
                  className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition"
                >
                  {copiedCode === card.code ? (
                    <Check className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
              <span className="px-2.5 py-0.5 text-[10px] font-semibold border border-blue-100 bg-blue-50/80 text-blue-700 rounded-full shrink-0">
                {card.statusText || card.status || 'Đang xử lý'}
              </span>
            </div>

            <div className="text-xs text-slate-700 font-medium truncate mb-1.5">
              {card.itemName || 'Bưu gửi bưu chính'}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
              <div className="truncate flex items-center gap-1 max-w-[65%]">
                <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                <span className="truncate">{card.receiverCity || card.receiverName || 'Điểm giao'}</span>
              </div>
              {card.codAmount !== undefined && (
                <div className="text-right shrink-0 font-semibold text-slate-800">
                  COD: {card.codAmount.toLocaleString('vi-VN')} đ
                </div>
              )}
            </div>

            <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-blue-600 font-semibold group-hover:text-blue-700">
              <span>Xem tiến trình vận chuyển</span>
              <ArrowRight className="h-3 w-3 group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const normalizeAdminText = (value?: string | null): string =>
  (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const stripWardPrefix = (value?: string | null): string =>
  normalizeAdminText(value).replace(/^(?:phuong|xa|thi tran|p|x|tt)\s+/i, '').trim();

const stripDistrictPrefix = (value?: string | null): string =>
  normalizeAdminText(value).replace(/^(?:thanh pho|tp|quan|q|huyen|h|thi xa|tx)\s+/i, '').trim();

const resolveProvinceOption = (rawCity?: string, fallback = 'TP. Hồ Chí Minh'): string => {
  if (!rawCity?.trim()) return fallback;
  const norm = normalizeLocation(rawCity);
  const compact = normalizeAdminText(rawCity);
  if (/^(?:hcm|tphcm|tp hcm|ho chi minh|sai gon|saigon)$/.test(norm) || /\b(?:tphcm|tp hcm|ho chi minh|sai gon)\b/.test(compact)) {
    return 'TP. Hồ Chí Minh';
  }
  if (compact === 'hue' || compact === 'tp hue' || compact === 'thanh pho hue' || norm === 'hue') {
    return 'Thừa Thiên Huế';
  }
  if (compact === 'vung tau' || compact === 'tp vung tau' || compact === 'ba ria') {
    return 'Bà Rịa - Vũng Tàu';
  }
  const exact = VIETNAM_63_PROVINCES.find(
    (p) => normalizeLocation(p) === norm || normalizeAdminText(p) === compact,
  );
  if (exact) return exact;
  const partial = VIETNAM_63_PROVINCES.find((p) => {
    const np = normalizeLocation(p);
    return Boolean(np && norm && (np.includes(norm) || norm.includes(np)));
  });
  return partial || fallback;
};

const findMatchingWardOption = <T extends { name: string; district?: string; displayName?: string }>(
  wardList: T[],
  rawWard?: string,
  rawDistrict?: string,
): T | undefined => {
  if (!wardList.length) return undefined;
  const parsed = parseWardAndDistrict(rawWard || '');
  const cleanWard = parsed.ward || rawWard?.trim() || '';
  const targetWard = stripWardPrefix(cleanWard);
  const targetDistrict = stripDistrictPrefix(rawDistrict || parsed.district || '');

  if (rawWard?.trim()) {
    const targetDisplay = normalizeAdminText(rawWard);
    const wardMatches = wardList.filter((w) => {
      const candidateWard = stripWardPrefix(w.name);
      return Boolean(targetWard && candidateWard === targetWard) || normalizeLocation(w.name) === normalizeLocation(cleanWard);
    });
    if (wardMatches.length > 0) {
      if (targetDistrict) {
        const distMatch = wardMatches.find((w) => {
          const d = stripDistrictPrefix(w.district);
          return d === targetDistrict || (Boolean(d) && (d.includes(targetDistrict) || targetDistrict.includes(d)));
        });
        if (distMatch) return distMatch;
      }
      return wardMatches[0];
    }
    const displayMatch = wardList.find((w) => normalizeAdminText(w.displayName || w.name) === targetDisplay);
    if (displayMatch) return displayMatch;
  }

  if (targetDistrict) {
    return wardList.find((w) => {
      const d = stripDistrictPrefix(w.district);
      return d === targetDistrict || (Boolean(d) && (d.includes(targetDistrict) || targetDistrict.includes(d)));
    });
  }
  return undefined;
};

const resolveInitialWardValue = (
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
  const match = findMatchingWardOption(wards, rawWard, rawDistrict);
  if (match) return match.displayName || match.name;
  if (rawWard?.trim()) {
    return rawDistrict?.trim() && !rawWard.includes('(')
      ? `${rawWard.trim()} (${rawDistrict.trim()})`
      : rawWard.trim();
  }
  return '';
};

const OrderCreationForm: React.FC<{
  defaultSenderName?: string;
  defaultSenderPhone?: string;
  initialData?: Partial<OrderFormData>;
  onSubmit: (data: OrderFormData) => void;
  onCancel: () => void;
  disabled?: boolean;
}> = ({ defaultSenderName = '', defaultSenderPhone = '', initialData, onSubmit, onCancel, disabled = false }) => {
  const initialSenderCity = resolveProvinceOption(initialData?.senderCity, 'TP. Hồ Chí Minh');
  const hasSenderLocContext = Boolean(initialData?.senderCity || initialData?.senderWard || initialData?.senderDistrict);
  const initialSenderWard = resolveInitialWardValue(
    initialSenderCity,
    initialData?.senderWard,
    initialData?.senderDistrict,
    hasSenderLocContext,
    'Phường 10 (Quận Gò Vấp)',
  );

  const initialReceiverCity = resolveProvinceOption(initialData?.receiverCity, 'Hà Nội');
  const hasReceiverLocContext = Boolean(initialData?.receiverCity || initialData?.receiverWard || initialData?.receiverDistrict);
  const initialReceiverWard = resolveInitialWardValue(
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
  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(false);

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

  // Danh sách Phường/Xã người gửi tương ứng Tỉnh/Thành đã chọn (Chọn tỉnh trước, hiện phường/xã sau)
  const senderWardList = React.useMemo(() => {
    return getWardsForProvinceName(senderCity);
  }, [senderCity]);

  // Danh sách Phường/Xã người nhận tương ứng Tỉnh/Thành đã chọn
  const receiverWardList = React.useMemo(() => {
    return getWardsForProvinceName(receiverCity);
  }, [receiverCity]);

  const prevSenderCityRef = useRef(senderCity);
  const prevReceiverCityRef = useRef(receiverCity);

  // Tự động chuyển phường/xã khi đổi Tỉnh/Thành người gửi (giữ nguyên ward AI điền nếu tỉnh không đổi)
  useEffect(() => {
    const cityChanged = prevSenderCityRef.current !== senderCity;
    prevSenderCityRef.current = senderCity;
    if (senderWardList.length === 0) return;

    const match = findMatchingWardOption(
      senderWardList,
      senderWard,
      cityChanged ? undefined : initialData?.senderDistrict,
    );
    if (match) {
      const nextVal = match.displayName || match.name;
      if (nextVal !== senderWard) setSenderWard(nextVal);
    } else if (cityChanged) {
      setSenderWard(senderWardList[0].displayName || senderWardList[0].name);
    }
  }, [senderCity, senderWardList]);

  // Tự động chuyển phường/xã khi đổi Tỉnh/Thành người nhận (giữ nguyên ward AI điền nếu tỉnh không đổi)
  useEffect(() => {
    const cityChanged = prevReceiverCityRef.current !== receiverCity;
    prevReceiverCityRef.current = receiverCity;
    if (receiverWardList.length === 0) return;

    const match = findMatchingWardOption(
      receiverWardList,
      receiverWard,
      cityChanged ? undefined : initialData?.receiverDistrict,
    );
    if (match) {
      const nextVal = match.displayName || match.name;
      if (nextVal !== receiverWard) setReceiverWard(nextVal);
    } else if (cityChanged) {
      setReceiverWard(receiverWardList[0].displayName || receiverWardList[0].name);
    }
  }, [receiverCity, receiverWardList]);

  // Phân giải bưu cục điều phối lấy hàng (Origin Hub) & bưu cục phát tuyến (Destination Hub)
  const senderParsed = parseWardAndDistrict(senderWard);
  const cleanSenderWard = senderParsed.ward || senderWard;
  const senderDistrict = senderParsed.district || initialData?.senderDistrict || '';
  const senderHub = resolveHubForAddress(senderCity, cleanSenderWard, senderDistrict);

  const receiverParsed = parseWardAndDistrict(receiverWard);
  const cleanReceiverWard = receiverParsed.ward || receiverWard;
  const receiverDistrict = receiverParsed.district || initialData?.receiverDistrict || '';
  const receiverHub = resolveHubForAddress(receiverCity, cleanReceiverWard, receiverDistrict);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!senderName.trim() || !senderPhone.trim() || !senderAddress.trim()) {
      setErrorMsg('Vui lòng điền đủ thông tin người gửi (Họ tên, SĐT, Số nhà/tên đường).');
      return;
    }
    if (!senderCity || !senderWard) {
      setErrorMsg('Vui lòng chọn Tỉnh/Thành và Phường/Xã lấy hàng.');
      return;
    }
    if (!receiverName.trim() || !receiverPhone.trim() || !receiverAddress.trim()) {
      setErrorMsg('Vui lòng điền đủ thông tin người nhận (Họ tên, SĐT, Số nhà/tên đường).');
      return;
    }
    if (!receiverCity || !receiverWard) {
      setErrorMsg('Vui lòng chọn Tỉnh/Thành và Phường/Xã nhận hàng.');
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

    onSubmit({
      senderName: senderName.trim(),
      senderPhone: senderPhone.trim(),
      senderAddress: senderAddress.trim(),
      senderCity,
      senderWard: cleanSenderWard,
      senderDistrict,
      senderHubCode: senderHub.hubCode,
      senderHubName: senderHub.hubName,
      receiverName: receiverName.trim(),
      receiverPhone: receiverPhone.trim(),
      receiverAddress: receiverAddress.trim(),
      receiverCity,
      receiverWard: cleanReceiverWard,
      receiverDistrict,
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
      <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center justify-between">
        <span className="font-medium">Đã gửi thông tin đơn hàng - Đang chờ xác nhận</span>
        <Check className="h-4 w-4 text-emerald-600" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-3 p-3.5 bg-slate-50 border border-slate-200/90 rounded-2xl text-xs space-y-3 shadow-xs">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200 font-semibold text-slate-800">
        <div>
          <span className="text-[13px] font-bold text-slate-900 block">Biểu mẫu tạo đơn hàng</span>
          <span className="text-[10px] text-blue-600 font-normal">Lấy hàng tận nơi • Gán bưu cục điều phối tự động</span>
        </div>
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-medium">
          63 Tỉnh Thành
        </span>
      </div>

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
        <div className="flex items-center gap-2 px-3 py-2 bg-gradient-to-r from-blue-50/90 to-indigo-50/90 border border-blue-200/80 rounded-xl text-blue-900 text-[11px] font-medium">
          <Sparkles className="h-3.5 w-3.5 text-blue-600 shrink-0" />
          <span>AI đã tự động điền thông tin từ tin nhắn của bạn. Vui lòng kiểm tra lại trước khi gửi.</span>
        </div>
      )}

      {/* Thông tin người gửi & Địa chỉ lấy hàng */}
      <div className="space-y-1.5">
        <div className="font-semibold text-slate-700 text-[11px] uppercase tracking-wide flex items-center justify-between">
          <span>1. Người gửi & Địa chỉ lấy hàng</span>
          <span className="text-[10px] text-blue-600 font-medium lowercase">bưu tá lấy tận nhà</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="text"
            placeholder="Họ tên người gửi *"
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
          />
          <input
            type="tel"
            placeholder="SĐT người gửi *"
            value={senderPhone}
            onChange={(e) => setSenderPhone(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
          />
        </div>
        {/* Phân cấp Tỉnh/Thành -> Phường/Xã -> Số nhà/Tên đường */}
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Tỉnh / Thành phố lấy hàng *</label>
            <select
              value={senderCity}
              onChange={(e) => setSenderCity(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-[11px] font-medium text-slate-700"
            >
              {VIETNAM_63_PROVINCES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Phường / Xã lấy hàng *</label>
            <select
              value={senderWard}
              onChange={(e) => setSenderWard(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-[11px] font-medium text-slate-700"
            >
              {!senderWard && <option value="">-- Chọn Phường / Xã --</option>}
              {senderWard && !senderWardList.some((w) => (w.displayName || w.name) === senderWard) && (
                <option value={senderWard}>{senderWard}</option>
              )}
              {senderWardList.map((w, idx) => (
                <option key={idx} value={w.displayName || w.name}>
                  {w.displayName || w.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <input
          type="text"
          placeholder="Số nhà, tên đường (Địa chỉ nhà lấy hàng) *"
          value={senderAddress}
          onChange={(e) => setSenderAddress(e.target.value)}
          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
        />
        {/* Hub điều phối badge */}
        <div className="px-2 py-1 bg-blue-50/70 border border-blue-200/60 rounded-md text-[10px] text-blue-800 flex items-center justify-between">
          <span className="truncate">
            <span className="font-semibold">Bưu cục điều phối lấy hàng:</span> [{senderHub.hubCode}] {senderHub.hubName}
          </span>
          <span className="shrink-0 ml-1 inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
        </div>
      </div>

      {/* Thông tin người nhận & Địa chỉ giao hàng */}
      <div className="space-y-1.5 pt-1 border-t border-slate-100">
        <div className="font-semibold text-slate-700 text-[11px] uppercase tracking-wide flex items-center justify-between">
          <span>2. Người nhận & Địa chỉ giao hàng</span>
          <span className="text-[10px] text-emerald-600 font-medium lowercase">giao tận tay</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="text"
            placeholder="Họ tên người nhận *"
            value={receiverName}
            onChange={(e) => setReceiverName(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
          />
          <input
            type="tel"
            placeholder="SĐT người nhận *"
            value={receiverPhone}
            onChange={(e) => setReceiverPhone(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
          />
        </div>
        {/* Phân cấp Tỉnh/Thành -> Phường/Xã -> Số nhà/Tên đường */}
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Tỉnh / Thành phố giao đến *</label>
            <select
              value={receiverCity}
              onChange={(e) => setReceiverCity(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-[11px] font-medium text-slate-700"
            >
              {VIETNAM_63_PROVINCES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Phường / Xã giao đến *</label>
            <select
              value={receiverWard}
              onChange={(e) => setReceiverWard(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-[11px] font-medium text-slate-700"
            >
              {!receiverWard && <option value="">-- Chọn Phường / Xã --</option>}
              {receiverWard && !receiverWardList.some((w) => (w.displayName || w.name) === receiverWard) && (
                <option value={receiverWard}>{receiverWard}</option>
              )}
              {receiverWardList.map((w, idx) => (
                <option key={idx} value={w.displayName || w.name}>
                  {w.displayName || w.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <input
          type="text"
          placeholder="Số nhà, tên đường (Địa chỉ nhà giao hàng) *"
          value={receiverAddress}
          onChange={(e) => setReceiverAddress(e.target.value)}
          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
        />
        {/* Hub phát tuyến badge */}
        <div className="px-2 py-1 bg-indigo-50/70 border border-indigo-200/60 rounded-md text-[10px] text-indigo-800 flex items-center justify-between">
          <span className="truncate">
            <span className="font-semibold">Bưu cục phát tuyến:</span> [{receiverHub.hubCode}] {receiverHub.hubName}
          </span>
          <span className="shrink-0 ml-1 inline-block w-1.5 h-1.5 rounded-full bg-blue-500" />
        </div>
      </div>

      {/* Thông tin hàng hóa */}
      <div className="space-y-1.5 pt-1 border-t border-slate-100">
        <div className="font-semibold text-slate-700 text-[11px] uppercase tracking-wide">3. Hàng hóa & Cước phí</div>
        <input
          type="text"
          placeholder="Tên hàng hóa (ví dụ: Quần áo, tài liệu, đồ gia dụng...) *"
          value={itemName}
          onChange={(e) => setItemName(e.target.value)}
          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Khối lượng (kg) *</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500 block mb-0.5">Tiền thu hộ COD (VNĐ)</label>
            <input
              type="number"
              step="1000"
              min="0"
              value={codAmount}
              onChange={(e) => setCodAmount(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
            />
          </div>
        </div>

        {/* Kích thước Dài x Rộng x Cao (cm) & Quy đổi thể tích IATA */}
        <div>
          <div className="flex items-center justify-between mb-0.5">
            <label className="text-[10px] text-slate-500">Kích thước (Dài x Rộng x Cao cm) *</label>
            <span className="text-[9px] text-slate-400 font-mono">IATA: D x R x C / 6000</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <input
              type="number"
              min="1"
              max="150"
              placeholder="Dài (cm)"
              value={lengthCm}
              onChange={(e) => setLengthCm(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs text-center font-mono"
            />
            <input
              type="number"
              min="1"
              max="150"
              placeholder="Rộng (cm)"
              value={widthCm}
              onChange={(e) => setWidthCm(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs text-center font-mono"
            />
            <input
              type="number"
              min="1"
              max="150"
              placeholder="Cao (cm)"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
              className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs text-center font-mono"
            />
          </div>
          {/* Volumetric Weight & Bulky / Ceiling status */}
          <div className="mt-1 flex items-center justify-between px-2 py-1 bg-slate-100/90 border border-slate-200 rounded-md text-[10px]">
            <span className="text-slate-600">
              Quy đổi IATA: <strong className="text-slate-800">{volW} kg</strong>
              {isVolApplied && <span className="text-blue-700 ml-1 font-semibold">(Áp dụng cước)</span>}
            </span>
            <span className="font-semibold text-blue-700">
              Tính cước: {chargeableW} kg
            </span>
          </div>
          {isBulky && !isOverLimit && (
            <div className="mt-1 px-2 py-0.5 bg-amber-50 border border-amber-200 rounded text-[10px] text-amber-800 font-medium flex items-center gap-1">
              <span>Hàng cồng kềnh - Tự động điều phối xe tải</span>
            </div>
          )}
          {isOverLimit && (
            <div className="mt-1 px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[10px] text-rose-700 font-semibold flex items-center gap-1">
              <span>Vượt trần mạng lưới bưu cục (&gt;70kg hoặc cạnh &gt;150cm)</span>
            </div>
          )}
        </div>

        {/* Ghi chú giao hàng */}
        <div>
          <label className="text-[10px] text-slate-500 block mb-0.5">Ghi chú giao hàng</label>
          <input
            type="text"
            placeholder="Ví dụ: Cho xem hàng, gọi trước khi giao..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500 text-xs"
          />
        </div>

        <div className="pt-1">
          <label className="text-[10px] text-slate-500 block mb-1">Người trả cước vận chuyển:</label>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setPayer('RECEIVER')}
              className={`py-1 px-2 rounded-lg border text-center transition ${
                payer === 'RECEIVER'
                  ? 'bg-blue-50 border-blue-500 text-blue-700 font-semibold'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              Người nhận trả
            </button>
            <button
              type="button"
              onClick={() => setPayer('SENDER')}
              className={`py-1 px-2 rounded-lg border text-center transition ${
                payer === 'SENDER'
                  ? 'bg-blue-50 border-blue-500 text-blue-700 font-semibold'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              Người gửi trả
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="text-rose-600 text-[11px] font-medium pt-1">
          {errorMsg}
        </div>
      )}

      {/* Nút hành động */}
      <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
        <button
          type="submit"
          className="flex-1 py-1.5 px-3 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold rounded-lg shadow-sm transition cursor-pointer text-center"
        >
          Xác nhận gửi thông tin
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="py-1.5 px-3 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg font-medium transition cursor-pointer"
        >
          Hủy
        </button>
      </div>
    </form>
  );
};

export interface ClaimFormData {
  idempotencyKey?: string;
  shipmentCode: string;
  customerName: string;
  customerPhone: string;
  category: string;
  title: string;
  description: string;
  assignedHubCode: string;
  assignedHubName: string;
  images: Array<{ fileName: string; url: string; fileSizeBytes?: number; type?: string }>;
}

const ClaimTicketFormCard: React.FC<{
  defaultTrackingCode?: string;
  defaultCustomerName?: string;
  defaultCustomerPhone?: string;
  suggestedCategory?: string;
  assignedHubCode?: string;
  assignedHubName?: string;
  defaultRoutingReason?: string;
  defaultDescription?: string;
  onSubmit: (data: ClaimFormData) => Promise<boolean>;
  onCancel: () => void;
  disabled?: boolean;
}> = ({
  defaultTrackingCode = '',
  defaultCustomerName = '',
  defaultCustomerPhone = '',
  suggestedCategory = 'DAMAGE_COMPLAINT',
  assignedHubCode = '',
  assignedHubName = '',
  defaultRoutingReason = '',
  defaultDescription = '',
  onSubmit,
  onCancel,
  disabled = false,
}) => {
  const [shipmentCode, setShipmentCode] = useState(defaultTrackingCode);
  const [customerName, setCustomerName] = useState(defaultCustomerName);
  const [customerPhone, setCustomerPhone] = useState(defaultCustomerPhone);
  const [category, setCategory] = useState(suggestedCategory || 'DAMAGE_COMPLAINT');
  const [resolvedHubCode, setResolvedHubCode] = useState(assignedHubCode);
  const [resolvedHubName, setResolvedHubName] = useState(assignedHubName);
  const [routingReason, setRoutingReason] = useState(defaultRoutingReason);
  const [description, setDescription] = useState(
    defaultDescription
  );
  const [images, setImages] = useState<Array<{ fileName: string; url: string; fileSizeBytes?: number; type?: string }>>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const { token: claimToken } = useAuthStore();
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const submission = useRef({ signature: '', key: newTicketRequestId() });

  useEffect(() => {
    const cleanCode = shipmentCode.trim().toUpperCase();
    if (!claimToken || cleanCode.length < 6) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const preview = await ticketsApi.routingPreview(claimToken, cleanCode, category);
        if (!active) return;
        if (preview?.assignedHubCode) setResolvedHubCode(preview.assignedHubCode);
        if (preview?.assignedHubName) setResolvedHubName(preview.assignedHubName);
        if (preview?.routingReason) setRoutingReason(preview.routingReason);
      } catch {
        // Ignore preview error for unknown/unowned code while user is typing
      }
    }, 320);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [claimToken, shipmentCode, category]);
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || uploadingEvidence) return;
    if (!claimToken) { setErrorMsg('Vui lòng đăng nhập để tải ảnh bằng chứng.'); return; }
    if (images.length >= 8) { setErrorMsg('Tối đa 8 ảnh bằng chứng.'); return; }
    setUploadingEvidence(true); setErrorMsg('');
    try { const image = await ticketsApi.uploadEvidence(claimToken, file); setImages((prev) => [...prev, image]); }
    catch (error) { setErrorMsg(error instanceof Error ? error.message : 'Không tải được ảnh.'); }
    finally { setUploadingEvidence(false); e.target.value = ''; }
  };

  const handleRemoveImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shipmentCode.trim()) {
      setErrorMsg('Vui lòng nhập mã vận đơn cần khiếu nại.');
      return;
    }
    if (!description.trim()) {
      setErrorMsg('Vui lòng mô tả chi tiết sự cố hàng hóa.');
      return;
    }
    if (!claimToken) { setErrorMsg('Vui lòng đăng nhập để tạo và đồng bộ phiếu khiếu nại.'); return; }
    if (uploadingEvidence) { setErrorMsg('Vui lòng chờ tải ảnh xong.'); return; }
    const signature = JSON.stringify({ shipmentCode, category, description, images });
    if (submission.current.signature !== signature) submission.current = { signature, key: newTicketRequestId() };
    setErrorMsg('');
    const saved = await onSubmit({
      idempotencyKey: submission.current.key,
      shipmentCode: shipmentCode.trim().toUpperCase(),
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      category,
      title: `Khiếu nại ${category === 'DAMAGE_COMPLAINT' ? 'bể vỡ' : 'sự cố'} bưu kiện ${shipmentCode}`,
      description: description.trim(),
      assignedHubCode: resolvedHubCode,
      assignedHubName: resolvedHubName,
      images,
    });
    setSubmitted(saved);
    if (!saved) setErrorMsg('Chưa gửi được phiếu tới OPS. Vui lòng thử lại.');
  };

  if (submitted) {
    return (
      <div className="mt-2.5 p-3 rounded-xl border border-emerald-200 bg-emerald-50/90 text-xs text-emerald-800 shadow-2xs">
        <div className="flex items-center gap-2 font-bold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" />
          Đã lưu phiếu khiếu nại thành công!
        </div>
        <p className="mt-1 text-[11px] text-emerald-600">
          Mã vận đơn: <strong>{shipmentCode}</strong>. Xem tiến độ xử lý tại mục Khiếu nại của tôi.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className="mt-3 p-3.5 rounded-2xl border border-rose-200/90 bg-gradient-to-b from-rose-50/50 to-white shadow-sm text-xs font-sans text-slate-700"
    >
      <div className="flex items-center justify-between pb-2 border-b border-rose-100">
        <div className="flex items-center gap-1.5 font-bold text-rose-800 text-xs">
          <ShieldAlert className="h-4 w-4 text-rose-600" />
          Phiếu khiếu nại bưu cục & Yêu cầu bồi thường
        </div>
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700">
          P1 Khẩn cấp
        </span>
      </div>

      <div className="mt-2.5 p-2 rounded-lg bg-blue-50/90 border border-blue-200 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-blue-900 font-semibold text-[11px] min-w-0">
            <Building2 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
            <span className="shrink-0">Đơn vị tiếp nhận:</span>
            <strong className="text-blue-700 truncate">
              {resolvedHubName || 'Tự động định tuyến theo chặng vận đơn'}
            </strong>
          </div>
          {resolvedHubCode && (
            <span className="text-[10px] text-blue-600 bg-blue-100/80 px-1.5 py-0.5 rounded font-mono shrink-0">
              {resolvedHubCode}
            </span>
          )}
        </div>
        {routingReason && (
          <p className="text-[10.5px] text-blue-800/85 leading-snug">
            {routingReason}
          </p>
        )}
      </div>

      {errorMsg && (
        <div className="mt-2 p-2 rounded-lg bg-red-50 text-red-700 border border-red-200 text-[11px] flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {errorMsg}
        </div>
      )}

      <p className="mt-2 text-xs text-slate-600">Phiếu được gắn với tài khoản đang đăng nhập để bạn xem lại trên mọi thiết bị.</p>
      <div className="mt-2.5 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
              Mã vận đơn (*)
            </label>
            <input
              type="text"
              className="w-full h-8 px-2.5 text-xs font-mono font-bold text-blue-700 rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 uppercase bg-slate-50"
              value={shipmentCode}
              onChange={(e) => setShipmentCode(e.target.value)}
              placeholder="VD: 09412832109"
              required
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
              Loại khiếu nại
            </label>
            <select
              className="w-full h-8 px-2 text-xs rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 bg-white"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="DAMAGE_COMPLAINT">Hàng bể vỡ / Hư hỏng</option>
              <option value="LOST_IN_TRANSIT">Hàng thất lạc / Mất mát</option>
              <option value="DELIVERY_EXPEDITE">Giục giao / lấy hàng gấp</option>
              <option value="ADDRESS_CHANGE">Đổi địa chỉ / SĐT người nhận</option>
              <option value="COURIER_ATTITUDE">Phản ánh bưu tá / Thái độ</option>
              <option value="COD_DISCREPANCY">Sai tiền thu hộ COD</option>
              <option value="GENERAL_INQUIRY">Hỗ trợ khẩn cấp khác</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10.5px] font-medium text-slate-600 mb-0.5">
              Họ tên người gửi/nhận
            </label>
            <input
              type="text"
              className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500"
              value={customerName}
              readOnly={Boolean(claimToken)}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="VD: Tài Trần"
            />
          </div>
          <div>
            <label className="block text-[10.5px] font-medium text-slate-600 mb-0.5">
              Số điện thoại liên hệ
            </label>
            <input
              type="text"
              className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500"
              value={customerPhone}
              readOnly={Boolean(claimToken)}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="VD: 0941283210"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
            Mô tả chi tiết sự cố hàng hóa (*)
          </label>
          <textarea
            rows={2}
            className="w-full p-2 text-xs rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 resize-none leading-relaxed"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Mô tả tình trạng ngoại quan hộp carton, chi tiết bể vỡ và yêu cầu đền bù..."
            required
          />
        </div>

        <div>
          <label className="block text-[10.5px] font-bold text-slate-600 mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <Camera className="h-3 w-3 text-slate-500" />
              Ảnh bằng chứng (JPEG, PNG, WebP)
            </span>
            <span className="text-[10px] text-slate-400 font-normal">
              {images.length} tệp đã chọn
            </span>
          </label>

          <div className="flex flex-wrap gap-2 items-center">
            {images.map((img, idx) => (
              <div
                key={idx}
                className="relative group w-14 h-14 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shadow-2xs"
              >
                <img src={img.url} alt={img.fileName} className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => handleRemoveImage(idx)}
                  className="absolute top-0.5 right-0.5 w-4 h-4 bg-black/70 hover:bg-red-600 text-white rounded-full flex items-center justify-center text-[10px]"
                  title="Xóa ảnh"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}

            <label className="w-14 h-14 rounded-lg border-2 border-dashed border-slate-300 hover:border-rose-400 bg-slate-50 hover:bg-rose-50/50 flex flex-col items-center justify-center cursor-pointer transition-colors text-slate-400 hover:text-rose-600">
              <Upload className="h-4 w-4" />
              <span className="text-[9px] font-medium mt-0.5">Tải ảnh</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleFileUpload} disabled={disabled || uploadingEvidence || images.length >= 8} />
            </label>
          </div>
        </div>
      </div>

      <div className="mt-3 pt-2.5 border-t border-rose-100 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={disabled || uploadingEvidence}
          className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100 text-xs font-medium cursor-pointer"
        >
          Hủy bỏ
        </button>
        <button
          type="submit"
          disabled={disabled || uploadingEvidence}
          className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 active:scale-95 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 cursor-pointer"
        >
          <Send className="h-3 w-3" />
          Gửi khiếu nại đến bưu cục
        </button>
      </div>
    </form>
  );
};

const WITHDRAWABLE_TICKET_STATUSES = new Set(['NEW', 'IN_PROGRESS', 'WAITING_CUSTOMER']);

const CustomerTicketsView: React.FC<{
  isLoggedIn: boolean;
  userPhone?: string | null;
  tickets: any[];
  isLoading: boolean;
  error?: string;
  onRefresh: () => void;
  onBackToChat: () => void;
  onCreateNewClaim: () => void;
  onWithdrawTicket: (id: string, reason?: string) => Promise<void>;
}> = ({
  isLoggedIn,
  userPhone,
  tickets,
  isLoading,
  error,
  onRefresh,
  onBackToChat,
  onCreateNewClaim,
  onWithdrawTicket,
}) => {
  const login = useAuthStore((state) => state.login);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState('');

  const handleConfirmWithdraw = async (ticketId: string) => {
    if (withdrawingId) return;
    setWithdrawingId(ticketId);
    setWithdrawError('');
    try {
      await onWithdrawTicket(ticketId, withdrawReason.trim() || undefined);
      setConfirmWithdrawId(null);
      setWithdrawReason('');
    } catch (err: any) {
      setWithdrawError(err?.message || 'Chưa rút được phiếu khiếu nại. Vui lòng thử lại.');
    } finally {
      setWithdrawingId(null);
    }
  };

  const handleInlineLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = loginPhone.trim();
    if (!cleanPhone) {
      setLoginError('Vui lòng nhập số điện thoại.');
      return;
    }
    if (!loginPassword.trim()) {
      setLoginError('Vui lòng nhập mật khẩu.');
      return;
    }
    setLoginBusy(true);
    setLoginError('');
    try {
      const res = await authApi.login({
        username: cleanPhone,
        password: loginPassword.trim(),
        roleGroup: 'CUSTOMER_APP',
      });
      const accessToken = res.tokens?.accessToken || res.accessToken;
      if (!accessToken) {
        throw new Error('Không nhận được mã xác thực từ máy chủ.');
      }
      login(cleanPhone, accessToken, {
        id: res.user.id,
        username: res.user.username,
        displayName: res.user.displayName || cleanPhone,
        phone: res.user.phone || cleanPhone,
        roles: res.user.roles || ['CUSTOMER'],
      });
      setLoginPassword('');
    } catch (err: any) {
      setLoginError(err?.message || 'Số điện thoại hoặc mật khẩu chưa chính xác.');
    } finally {
      setLoginBusy(false);
    }
  };

  const getStatusBadge = (status: string, resolutionSummary?: string | null) => {
    if (status === 'CLOSED' && String(resolutionSummary || '').includes('rút khiếu nại')) {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">Đã rút khiếu nại</span>;
    }
    switch (status) {
      case 'RESOLVED':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Đã giải quyết</span>;
      case 'CLOSED':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">Đã đóng</span>;
      case 'IN_PROGRESS':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">Đang xử lý</span>;
      case 'WAITING_CUSTOMER':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">Chờ khách</span>;
      case 'ESCALATED_CLAIMS':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">Bồi thường CLM</span>;
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">Mới tiếp nhận</span>;
    }
  };

  if (!isLoggedIn) {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-slate-50/70 overflow-hidden font-sans">
        <div className="min-w-0 p-3 bg-white border-b border-slate-200/80 flex items-center gap-2 shrink-0 shadow-2xs">
          <button
            type="button"
            onClick={onBackToChat}
            className="p-1 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            title="Quay lại khung chat"
          >
            <ArrowRight className="h-4 w-4 rotate-180" />
          </button>
          <span className="min-w-0 truncate font-bold text-xs text-slate-800 flex items-center gap-1.5 whitespace-nowrap">
            <ShieldAlert className="h-4 w-4 text-rose-600" />
            <span className="truncate">Phiếu khiếu nại của tôi</span>
          </span>
        </div>

        <div className="flex-1 min-h-0 p-4 overflow-y-auto flex items-center justify-center">
          <form
            onSubmit={handleInlineLogin}
            className="w-full max-w-[320px] bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm space-y-3"
          >
            <div className="text-center space-y-1">
              <div className="mx-auto w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center">
                <Lock className="h-5 w-5" />
              </div>
              <h4 className="text-sm font-extrabold text-slate-800">Đăng nhập để xem khiếu nại</h4>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Hệ thống sẽ hiển thị tất cả phiếu khiếu nại theo số điện thoại tài khoản của bạn.
              </p>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Số điện thoại
                </label>
                <div className="relative">
                  <Phone className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    placeholder="VD: 0869500573"
                    autoComplete="tel"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 focus:bg-white pl-8 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Mật khẩu
                </label>
                <div className="relative">
                  <Lock className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Nhập mật khẩu tài khoản"
                    autoComplete="current-password"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 focus:bg-white pl-8 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition"
                  />
                </div>
              </div>
            </div>

            {loginError && (
              <p role="alert" className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer"
            >
              {loginBusy ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogIn className="h-3.5 w-3.5" />
              )}
              <span>{loginBusy ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
            </button>

            <p className="text-center text-[11px] text-slate-500">
              Chưa có tài khoản?{' '}
              <Link
                to="/login?tab=register&redirect=/"
                className="font-bold text-blue-600 hover:text-blue-700 hover:underline"
              >
                Đăng ký ngay
              </Link>
            </p>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50/70 overflow-hidden font-sans">
      {/* Subheader */}
      <div className="min-w-0 p-3 bg-white border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0 shadow-2xs">
        <div className="min-w-0 flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToChat}
            className="p-1 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            title="Quay lại khung chat"
          >
            <ArrowRight className="h-4 w-4 rotate-180" />
          </button>
          <div className="min-w-0">
            <span className="min-w-0 truncate font-bold text-xs text-slate-800 flex items-center gap-1.5 whitespace-nowrap">
              <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
              <span className="truncate">Phiếu khiếu nại của tôi ({tickets.length})</span>
            </span>
            {userPhone && (
              <span className="block text-[10px] text-slate-500 font-mono truncate">
                Theo SĐT: {userPhone}
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="p-1 text-slate-500 hover:text-blue-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            title="Làm mới danh sách"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onCreateNewClaim}
            className="shrink-0 px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer whitespace-nowrap"
          >
            <span className="hidden min-[380px]:inline">+ Tạo khiếu nại</span>
            <span className="min-[380px]:hidden">+</span>
          </button>
        </div>
      </div>

      {/* Ticket List Stream */}
      <div className="flex-1 min-h-0 p-3.5 overflow-y-auto space-y-3">
        {isLoading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500" role="status">
            <RefreshCw className="h-5 w-5 text-blue-600 animate-spin" />
            <span>Đang tải phiếu khiếu nại...</span>
          </div>
        ) : error ? (
          <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2">
            <p className="font-semibold">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="px-3 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 font-bold text-[11px] hover:bg-rose-100 transition cursor-pointer"
            >
              Thử lại
            </button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center px-4">
            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-2.5">
              <FileText className="h-6 w-6" />
            </div>
            <p className="text-xs font-semibold text-slate-700">Chưa có phiếu khiếu nại nào</p>
            <p className="text-[11px] text-slate-400 mt-1 max-w-[240px]">
              Khi bạn tạo khiếu nại bể vỡ hoặc sự cố bưu gửi, phiếu hỗ trợ sẽ được hiển thị và cập nhật phản hồi tại đây.
            </p>
            <button
              type="button"
              onClick={onCreateNewClaim}
              className="mt-3.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm cursor-pointer"
            >
              Tạo khiếu nại ngay
            </button>
          </div>
        ) : (
          tickets.map((t) => (
            <div
              key={t.id || t.ticketCode}
              className="p-3.5 rounded-2xl bg-white border border-slate-200/90 shadow-sm space-y-2 hover:border-blue-300 transition-colors"
            >
              <div className="min-w-0 flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-slate-100">
                <div className="min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="font-mono font-bold text-xs text-blue-700 break-all">{t.ticketCode || t.code}</span>
                  <span className="text-[11px] text-slate-400">·</span>
                  <span className="font-mono text-[11px] font-semibold text-slate-700">
                    {t.shipmentCode}
                  </span>
                </div>
                <span className="shrink-0">{getStatusBadge(t.status, t.resolutionSummary)}</span>
              </div>

              <div>
                <h4 className="font-bold text-xs text-slate-800 leading-snug">{t.title}</h4>
                <p className="text-[11.5px] text-slate-600 mt-1 leading-relaxed">{t.description}</p>
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-slate-500 bg-slate-50 p-2 rounded-lg">
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                  <span className="truncate">{t.assignedHubName || 'Đang xác định đơn vị tiếp nhận'}</span>
                </span>
                <span className="shrink-0">{new Date(t.createdAt).toLocaleDateString('vi-VN')}</span>
              </div>

              {t.routingReason && (
                <p className="text-[10.5px] text-blue-800 bg-blue-50/70 border border-blue-100 rounded-lg px-2.5 py-1.5 leading-snug">
                  {t.routingReason}
                </p>
              )}

              {/* Attachments preview */}
              {t.attachments && t.attachments.length > 0 && (
                <div className="pt-1">
                  <span className="text-[10px] font-semibold text-slate-400 block mb-1">
                    Bằng chứng đính kèm ({t.attachments.length}):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {t.attachments.map((att: any, idx: number) => (
                      <div
                        key={att.id || idx}
                        onClick={() => setPreviewImg(att.url || att.thumbnailUrl)}
                        className="w-12 h-12 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer hover:opacity-80 transition"
                        title={att.fileName}
                      >
                        <img
                          src={att.thumbnailUrl || att.url || 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=400&q=80'}
                          alt={att.fileName}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* OPS Resolution Summary */}
              {t.resolutionSummary ? (
                <div
                  className={`mt-2 p-2.5 rounded-xl border ${
                    t.status === 'CLOSED' && String(t.resolutionSummary).includes('rút khiếu nại')
                      ? 'bg-slate-50 border-slate-200 text-slate-800'
                      : 'bg-emerald-50/90 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div
                    className={`flex items-center gap-1.5 font-bold text-[11px] ${
                      t.status === 'CLOSED' && String(t.resolutionSummary).includes('rút khiếu nại')
                        ? 'text-slate-700'
                        : 'text-emerald-800'
                    }`}
                  >
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        t.status === 'CLOSED' && String(t.resolutionSummary).includes('rút khiếu nại')
                          ? 'text-slate-500'
                          : 'text-emerald-600'
                      }`}
                    />
                    {t.status === 'CLOSED' && String(t.resolutionSummary).includes('rút khiếu nại')
                      ? 'Trạng thái đóng phiếu:'
                      : 'Phản hồi giải quyết từ Bưu cục:'}
                  </div>
                  <p className="mt-1 text-xs font-medium leading-relaxed">
                    "{t.resolutionSummary}"
                  </p>
                  {t.resolvedAt && (
                    <div className="mt-1 text-[10px] text-emerald-700">
                      Thời gian: {new Date(t.resolvedAt).toLocaleString('vi-VN')}
                    </div>
                  )}
                </div>
              ) : t.status === 'NEW' ? (
                <div className="mt-1.5 p-2 rounded-lg bg-sky-50 border border-sky-100 text-sky-800 text-[11px] flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                  <span>Đã chuyển tuyến bưu cục. Bưu cục đang kiểm tra camera & xử lý (SLA &lt; 4h).</span>
                </div>
              ) : null}

              {/* Self-service withdraw action */}
              {WITHDRAWABLE_TICKET_STATUSES.has(t.status) && (
                <div className="pt-1 border-t border-slate-100">
                  {confirmWithdrawId === t.id ? (
                    <div className="p-2.5 rounded-xl bg-rose-50/80 border border-rose-200 space-y-2">
                      <p className="text-[11px] font-semibold text-rose-900">
                        Xác nhận rút phiếu khiếu nại {t.ticketCode}? Phiếu sẽ đóng ngay và không còn xử lý tiếp.
                      </p>
                      <input
                        type="text"
                        maxLength={500}
                        value={withdrawReason}
                        onChange={(e) => setWithdrawReason(e.target.value)}
                        placeholder="Lý do rút (không bắt buộc, VD: Đã nhận được hàng)"
                        className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-800 placeholder-slate-400 outline-none focus:border-rose-400"
                      />
                      {withdrawError && (
                        <p role="alert" className="text-[10.5px] font-medium text-rose-700">
                          {withdrawError}
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={withdrawingId === t.id}
                          onClick={() => {
                            setConfirmWithdrawId(null);
                            setWithdrawReason('');
                            setWithdrawError('');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 text-[11px] font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={withdrawingId === t.id}
                          onClick={() => handleConfirmWithdraw(t.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {withdrawingId === t.id && <RefreshCw className="h-3 w-3 animate-spin" />}
                          <span>{withdrawingId === t.id ? 'Đang rút...' : 'Xác nhận rút'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmWithdrawId(t.id);
                          setWithdrawReason('');
                          setWithdrawError('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold transition cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Rút khiếu nại</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Lightbox for customer image */}
      {previewImg && (
        <div
          className="fixed inset-0 z-[10000] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPreviewImg(null)}
        >
          <div className="relative max-w-sm max-h-[80vh]" onClick={(e) => e.stopPropagation()}>
            <img src={previewImg} alt="Preview" className="rounded-xl max-h-[70vh] object-contain" />
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              className="absolute -top-3 -right-3 w-7 h-7 bg-white text-slate-800 rounded-full flex items-center justify-center shadow-lg font-bold cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const FloatingAiChatWidget: React.FC = () => {
  const { phone, user, token } = useAuthStore();
  const currentUserId = user?.id || phone || null;
  const userDisplayName = user?.displayName || phone || null;

  const [isOpen, setIsOpen] = useState(false);
  const [showCallout, setShowCallout] = useState(true);
  const [inputMessage, setInputMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'tickets'>('chat');
  const [customerTickets, setCustomerTickets] = useState<any[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);

  const [ticketsError, setTicketsError] = useState('');
  const ticketSessionKey = `${currentUserId || ''}:${token || ''}`;
  const activeTicketSession = useRef(ticketSessionKey);
  activeTicketSession.current = ticketSessionKey;
  const ticketLoadId = useRef(0);
  const loadCustomerTickets = async () => {
    const id = ++ticketLoadId.current;
    setTicketsError('');
    if (!token) {
      setCustomerTickets([]);
      setIsLoadingTickets(false);
      return;
    }
    setIsLoadingTickets(true);
    try {
      const result = await ticketsApi.list(token);
      if (id === ticketLoadId.current) setCustomerTickets(result);
    } catch (error) {
      if (id === ticketLoadId.current) {
        setCustomerTickets([]);
        setTicketsError(error instanceof Error ? error.message : 'Không tải được phiếu khiếu nại.');
      }
    } finally {
      if (id === ticketLoadId.current) setIsLoadingTickets(false);
    }
  };
  useEffect(() => {
    setCustomerTickets([]);
    setTicketsError('');
    if (isOpen && token) void loadCustomerTickets();
    return () => { ++ticketLoadId.current; };
  }, [isOpen, token, currentUserId]);

  const submitClaimTicket = async (claim: ClaimFormData): Promise<boolean> => {
    if (!token) { setTicketsError('Vui lòng đăng nhập.'); return false; }
    setIsLoading(true);
    try {
      const saved = await ticketsApi.create(token, { shipmentCode: claim.shipmentCode, category: claim.category,
        title: claim.title, description: claim.description, images: claim.images, idempotencyKey: claim.idempotencyKey || newTicketRequestId() });
      if (activeTicketSession.current !== ticketSessionKey) return false;
      setMessages((previous) => [...previous, { id: 'ticket_' + saved.id, sender: 'bot',
        text: `Đã lưu phiếu ${saved.ticketCode} và chuyển đến ${saved.assignedHubName || 'đơn vị phụ trách'}${saved.assignedHubCode ? ` (${saved.assignedHubCode})` : ''}.${saved.routingReason ? `\nLý do định tuyến: ${saved.routingReason}` : ''} Xem tiến độ tại mục Khiếu nại của tôi.`,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) }]);
      await loadCustomerTickets(); return true;
    } catch (error) {
      if (activeTicketSession.current !== ticketSessionKey) return false;
      setMessages((previous) => [...previous, { id: 'ticket_error_' + Date.now(), sender: 'bot',
        text: error instanceof Error ? error.message : 'Chưa lưu được phiếu; vui lòng thử lại.',
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) }]);
      return false;
    } finally { if (activeTicketSession.current === ticketSessionKey) setIsLoading(false); }
  };

  const withdrawCustomerTicket = async (id: string, reason?: string): Promise<void> => {
    if (!token) throw new Error('Vui lòng đăng nhập để rút khiếu nại.');
    const updated = await ticketsApi.withdraw(token, id, reason);
    if (activeTicketSession.current !== ticketSessionKey) return;
    setCustomerTickets((previous) =>
      previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
    );
  };

  const getStorageKey = (uid: string | null) => `nexus_guest_ai_chat_${uid || 'anonymous'}`;
  const getConvKey = (uid: string | null) => `nexus_guest_ai_conv_${uid || 'anonymous'}`;

  const [conversationId, setConversationId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(getConvKey(currentUserId));
    } catch {}
    return null;
  });

  const getWelcomeMessage = (uid: string | null, name: string | null): ChatMessage => ({
    id: 'welcome_' + (uid || 'guest'),
    sender: 'bot',
    text: uid
      ? `Xin chào ${name || ''}. Tôi là Trợ lý AI của Nexus Logistics. Tôi có thể hỗ trợ tạo đơn gửi hàng, dự toán cước hoặc tra cứu dịch vụ. Quý khách cần hỗ trợ thông tin gì ạ?`
      : 'Xin chào quý khách. Tôi là Trợ lý AI của Nexus Logistics. Tôi có thể hỗ trợ tạo đơn gửi hàng, tính giá cước hoặc giải đáp dịch vụ bưu chính. Quý khách cần hỗ trợ thông tin gì ạ?',
    time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  });

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const key = getStorageKey(currentUserId);
      const saved = sessionStorage.getItem(key);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [getWelcomeMessage(currentUserId, userDisplayName)];
  });

  useEffect(() => {
    try {
      const key = getStorageKey(currentUserId);
      const saved = sessionStorage.getItem(key);
      if (saved) {
        setMessages(JSON.parse(saved));
      } else {
        setMessages([getWelcomeMessage(currentUserId, userDisplayName)]);
      }
    } catch {
      setMessages([getWelcomeMessage(currentUserId, userDisplayName)]);
    }

    try {
      const convKey = getConvKey(currentUserId);
      const savedConv = sessionStorage.getItem(convKey);
      setConversationId(savedConv || null);
    } catch {
      setConversationId(null);
    }
  }, [currentUserId]);

  useEffect(() => {
    if (messages.length > 0) {
      try {
        sessionStorage.setItem(getStorageKey(currentUserId), JSON.stringify(messages));
      } catch {}
    }
  }, [messages, currentUserId]);

  const handleClearChat = () => {
    const fresh = [getWelcomeMessage(currentUserId, userDisplayName)];
    setMessages(fresh);
    setConversationId(null);
    try {
      sessionStorage.removeItem(getStorageKey(currentUserId));
      sessionStorage.removeItem(getConvKey(currentUserId));
    } catch {}
  };

  const getLastTrackedShipmentCode = (): string | undefined => {
    // 1. Kiểm tra trên URL trình duyệt (?track=... hoặc ?code=... hoặc /track/:code)
    try {
      if (typeof window !== 'undefined') {
        const searchParams = new URLSearchParams(window.location.search);
        const urlCode = searchParams.get('track') || searchParams.get('code');
        if (urlCode && /^(101\d{9}|111\d{9}|333\d{9}|222\d{9}|\d{10,15}|NX[-_]?[A-Z0-9]{4,16})$/i.test(urlCode.trim())) {
          return urlCode.trim().toUpperCase();
        }
        const pathMatch = window.location.pathname.match(/\/track\/([A-Za-z0-9_-]+)/);
        if (pathMatch && pathMatch[1]) {
          return pathMatch[1].trim().toUpperCase();
        }
      }
    } catch {}

    // 2. Kiểm tra sessionStorage lưu đơn gần nhất
    try {
      const savedCode = sessionStorage.getItem('nexus_last_tracked_code');
      if (savedCode && /^(101\d{9}|111\d{9}|333\d{9}|222\d{9}|\d{10,15}|NX[-_]?[A-Z0-9]{4,16})$/i.test(savedCode.trim())) {
        return savedCode.trim().toUpperCase();
      }
    } catch {}

    // 3. Quét lịch sử tin nhắn trong widget từ mới nhất về cũ nhất
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.shipmentCards && msg.shipmentCards.length > 0) {
        return msg.shipmentCards[0].code;
      }
      const formalMatch = msg.text.match(/\b(101\d{9}|111\d{9}|333\d{9}|222\d{9}|NX[-_]?[A-Z0-9]{4,16}|SPX[A-Z0-9]+|VN\d+[A-Z0-9]*|DH\d+)\b/i);
      if (formalMatch) return formalMatch[0].toUpperCase();

      // Chỉ match chuỗi số 10-15 chữ số nếu KHÔNG PHẢI là số điện thoại người nhận (tránh nhận nhầm SĐT thành mã đơn)
      const numMatch = msg.text.match(/\b\d{10,15}\b/);
      if (numMatch && !/^0[35789]\d{8}$/.test(numMatch[0])) {
        return numMatch[0];
      }
    }
    return undefined;
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const autoConfirmedPaymentRefsRef = useRef<Set<string>>(new Set());
  const handleSendMessageRef = useRef<typeof handleSendMessage | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      inputRef.current?.focus();
    }
  }, [isOpen, messages]);

  const handleSendMessage = async (
    textToSend?: string,
    options?: {
      action?:
        | 'OPEN_ORDER_FORM'
        | 'SUBMIT_ORDER_FORM'
        | 'CONFIRM_ORDER'
        | 'CONFIRM_ORDER_PAYMENT'
        | 'CANCEL_ORDER'
        | 'OPEN_CLAIM_FORM'
        | 'SUBMIT_CLAIM_TICKET'
        | 'CONFIRM_REDELIVERY'
        | 'CANCEL_REDELIVERY';
      paymentRef?: string;
      orderData?: OrderFormData;
      claimData?: ClaimFormData;
      redeliveryData?: RedeliverySubmitPayload;
      silentUserMessage?: boolean;
    }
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

    try {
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
        userId: currentUserId || undefined,
        userPhone: user?.phone || phone || undefined,
        userName: userDisplayName || undefined,
        senderRole: currentUserId ? 'CUSTOMER' : 'GUEST',
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      let responseData: any;
      try {
        responseData = await apiClient<any>('/api/v1/ai-assistant/message', {
          method: 'POST', accessToken: token, body: requestPayload, signal: controller.signal,
        });
      } finally { clearTimeout(timer); }

      if (responseData.conversationId) {
        setConversationId(responseData.conversationId);
        try {
          sessionStorage.setItem(getConvKey(currentUserId), responseData.conversationId);
        } catch {}
      }

      if (responseData.shipmentCards && responseData.shipmentCards.length > 0) {
        try {
          sessionStorage.setItem('nexus_last_tracked_code', responseData.shipmentCards[0].code);
        } catch {}
      }

      const botMsg: ChatMessage = {
        id: 'bot_' + Date.now(),
        sender: 'bot',
        text: responseData.answer || 'Hệ thống đã ghi nhận yêu cầu của bạn.',
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        toolsUsed: responseData.toolsUsed,
        citations: responseData.citations,
        shipmentCards: responseData.shipmentCards,
        actionChips: responseData.actionChips,
        orderFormRequested: responseData.orderFormRequested,
        orderFormData: responseData.orderFormData,
        orderConfirmation: responseData.orderConfirmation,
        orderPaymentQr: responseData.orderPaymentQr,
        claimFormRequested: responseData.claimFormRequested,
        claimFormData: responseData.claimFormData,
        redeliveryConfirmation: responseData.redeliveryConfirmation,
      };
      setMessages((prev) => [...prev, botMsg]);
      if (responseData.claimFormRequested || options?.action === 'SUBMIT_CLAIM_TICKET') {
        loadCustomerTickets();
      }
      return options?.action !== 'SUBMIT_CLAIM_TICKET' || Boolean(responseData.toolsUsed?.some((tool: string) => tool.startsWith('createClaimTicket(POST')));
    } catch {
      if (options?.action === 'SUBMIT_CLAIM_TICKET') {
        setMessages((prev) => [...prev, {
          id: 'error_' + Date.now(), sender: 'bot',
          text: 'Chưa gửi được phiếu khiếu nại tới OPS. Vui lòng thử lại.',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        }]);
        return false;
      }
      const isZaloQuery = /zalo|tác giả|xin việc|tuyển dụng|liên hệ|developer|contact|cv/i.test(query);
      const isClaimQuery = /CLM|khiếu nại|bồi thường|đền bù/i.test(query);
      const isDamageQuery = /hỏng|hư|bể|vỡ|móp|thiệt hại/i.test(query);
      const isReturnQuery = /hoàn|bom|phí hoàn/i.test(query);
      const isOrderQuery = /đơn|hàng|tra cứu|mã|gửi|vận đơn|cod|bưu/i.test(query);

      let fallbackText = '';

      if (isZaloQuery) {
        fallbackText =
          `Quý khách có thể nhắn tin trực tiếp với chuyên viên hỗ trợ qua Zalo [tại đây](https://zalo.me/0869500573) để được xử lý nhanh nhất.`;
      } else if (isDamageQuery) {
        fallbackText =
          `Với hàng hóa có dấu hiệu hư hỏng hoặc bể vỡ, quý khách lưu ý đồng kiểm cùng bưu tá và yêu cầu lập biên bản bất thường ngay lúc nhận.\n\n` +
          `- Gói Tiêu chuẩn: Bồi thường tối đa 4 lần cước vận chuyển (không quá 1.000.000 đ/đơn).\n` +
          `- Gói Bảo hiểm khai giá: Đền bù 100% giá trị tổn thất theo hóa đơn chứng từ.\n\n` +
          `Thời gian thẩm định hồ sơ trong vòng 24 đến 48 giờ làm việc.`;
      } else if (isClaimQuery) {
        fallbackText =
          `Hồ sơ khiếu nại bồi thường được thẩm định trong vòng 24 đến 48 giờ làm việc. Nếu cần xử lý khẩn, quý khách vui lòng liên hệ hotline 1900 1234.`;
      } else if (isReturnQuery) {
        fallbackText =
          `Về quy định chuyển hoàn bưu gửi: cước hoàn tiêu chuẩn là 50% cước chiều đi; khách hàng doanh nghiệp theo hợp đồng được miễn phí hoàn 100%.`;
      } else if (isOrderQuery) {
        fallbackText =
          `Hệ thống đang xử lý nhiều lượt tra cứu cùng lúc. Quý khách vui lòng thử lại sau giây lát hoặc gửi lại mã vận đơn.`;
      } else {
        fallbackText =
          `Hệ thống chưa có thông tin chi tiết cho câu hỏi này. Quý khách vui lòng liên hệ tổng đài 1900 1234 để được hỗ trợ giải đáp trực tiếp.`;
      }

      const botMsg: ChatMessage = {
        id: 'bot_' + Date.now(),
        sender: 'bot',
        text: fallbackText,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, botMsg]);
    } finally {
      setIsLoading(false);
    }
    return false;
  };

  handleSendMessageRef.current = handleSendMessage;

  // Tự động kiểm tra giao dịch VietQR từ SePay webhook:
  // ngay khi thanh toán thành công, tự động báo cho Trợ lý AI tạo đơn & trả lời khách luôn (không cần bấm nút).
  useEffect(() => {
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
        const params = new URLSearchParams({ paymentRef });
        if (amount > 0) params.set('amount', String(Math.round(amount)));
        const status = await apiClient<{ paid?: boolean }>(
          `/api/v1/ai-assistant/payment-status?${params.toString()}`,
          { method: 'GET', accessToken: token },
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
    const timer = window.setInterval(() => {
      void pollPaymentStatus();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [messages, isLoading, token]);

  return (
    <>
      {/* 1. Floating Action Dock (Modern Nexus Brand & Glowing Tech Aesthetics) */}
      <div className="fixed bottom-6 right-6 z-[9999] flex flex-col items-end gap-2.5 pointer-events-auto select-none">
        {/* Zalo Direct Button */}
        <a
          href="https://zalo.me/0869500573"
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center justify-center w-11 h-11 rounded-full border border-slate-200/90 bg-white text-slate-700 shadow-md hover:shadow-xl hover:border-blue-400 hover:scale-105 active:scale-95 transition-all duration-150 cursor-pointer"
          title="Hỗ trợ Zalo CSKH 24/7"
          aria-label="Hỗ trợ Zalo"
        >
          <ZaloIcon className="h-6 w-6 rounded-full overflow-hidden" shape="circle" />
          <span className="pointer-events-none absolute right-full mr-2.5 whitespace-nowrap bg-slate-900 px-2.5 py-1 rounded-md text-[11px] font-semibold text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 hidden sm:block">
            CSKH Zalo 24/7
          </span>
        </a>

        {/* Chat Launcher with Modern Callout Pill */}
        <div className="flex items-center gap-2 relative">
          {!isOpen && showCallout && (
            <div className="hidden sm:flex items-center gap-2 bg-white/95 backdrop-blur-md text-slate-800 shadow-[0_8px_24px_-4px_rgba(37,99,235,0.18)] border border-blue-100 pl-3 pr-2 py-1.5 rounded-full transition-all duration-200">
              <span
                className="text-xs font-semibold cursor-pointer text-slate-800 hover:text-blue-600 flex items-center gap-1.5"
                onClick={() => setIsOpen(true)}
              >
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-100 text-blue-700 flex items-center gap-1 uppercase tracking-wider">
                  <Bot className="h-3 w-3" />
                  AI BOT
                </span>
                Hỗ trợ tra cứu vận đơn 24/7
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowCallout(false);
                }}
                className="text-slate-400 hover:text-slate-700 p-0.5 rounded-full hover:bg-slate-100 transition"
                title="Đóng"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Launcher Trigger Button */}
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className={`relative group flex items-center justify-center w-14 h-14 rounded-full shadow-[0_8px_25px_-3px_rgba(37,99,235,0.45)] hover:shadow-[0_12px_32px_-2px_rgba(37,99,235,0.6)] hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer border border-white/30 ${
              isOpen
                ? 'bg-slate-900 text-white'
                : 'bg-gradient-to-br from-blue-600 via-blue-500 to-indigo-600 text-white'
            }`}
            title={isOpen ? 'Thu nhỏ chat' : 'Mở trợ lý trực tuyến Robot AI'}
            aria-label={isOpen ? 'Đóng chat' : 'Mở chat'}
          >
            {isOpen ? (
              <X className="h-6 w-6" />
            ) : (
              <>
                <Bot className="h-7 w-7 text-white" strokeWidth={2.2} />
                <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400 ring-2 ring-white" />
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 2. Modern Tech AI Assistant Window */}
      {isOpen && (
        <div className="fixed bottom-[96px] right-4 sm:right-6 z-[9999] w-[calc(100vw-32px)] sm:w-[410px] h-[610px] max-h-[calc(100vh-116px)] bg-slate-50/98 backdrop-blur-2xl border border-slate-200/90 rounded-3xl shadow-[0_20px_60px_-15px_rgba(15,23,42,0.22),0_0_0_1px_rgba(226,232,240,0.8)] flex flex-col overflow-hidden font-sans animate-chat-in">
          {/* Header with Signature Nexus Blue Gradient */}
          <header className="px-4 py-3 bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 text-white flex flex-col gap-2.5 shadow-sm relative overflow-hidden shrink-0">
            <div className="absolute -right-8 -top-8 w-28 h-28 bg-white/10 rounded-full blur-xl pointer-events-none" />

            <div className="flex items-center justify-between gap-2 relative z-10">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="h-9 w-9 shrink-0 rounded-xl bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center text-white font-bold text-sm shadow-inner">
                  <Bot className="h-5 w-5 text-white" strokeWidth={2.2} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 leading-none">
                    <h3 className="truncate text-[13px] font-bold text-white tracking-tight">Nexus AI Robot</h3>
                    <span className="flex h-2 w-2 shrink-0 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                    </span>
                  </div>
                  <p className="truncate text-[10.5px] text-blue-100 mt-1 leading-none font-normal">
                    Trợ lý robot bưu chính trực tuyến 24/7
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={handleClearChat}
                  title="Làm mới cuộc trò chuyện"
                  aria-label="Làm mới cuộc trò chuyện"
                  className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 transition rounded-lg"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title="Thu nhỏ"
                  aria-label="Thu nhỏ khung chat"
                  className="p-1.5 text-blue-100 hover:text-white hover:bg-white/15 transition rounded-lg"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-nowrap items-center gap-2 border-t border-white/15 pt-2.5 relative z-10">
              <button
                type="button"
                onClick={() => {
                  const nextTab = activeTab === 'chat' ? 'tickets' : 'chat';
                  setActiveTab(nextTab);
                  if (nextTab === 'tickets') loadCustomerTickets();
                }}
                className={`shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px] font-semibold leading-5 rounded-lg transition inline-flex flex-nowrap items-center gap-1.5 border cursor-pointer ${
                  activeTab === 'tickets'
                    ? 'bg-white text-slate-800 border-white shadow-xs'
                    : 'text-white bg-white/15 hover:bg-white/25 border-white/20'
                }`}
                title={`Khiếu nại của tôi: ${customerTickets.length.toLocaleString('vi-VN')} phiếu`}
                aria-label={`Khiếu nại của tôi: ${customerTickets.length.toLocaleString('vi-VN')} phiếu`}
                aria-pressed={activeTab === 'tickets'}
              >
                <ShieldAlert className={`h-3.5 w-3.5 shrink-0 ${activeTab === 'tickets' ? 'text-rose-600' : 'text-white'}`} />
                <span className="whitespace-nowrap">Khiếu nại</span>
                {customerTickets.length > 0 && (
                  <span aria-hidden="true" className="w-7 h-5 shrink-0 whitespace-nowrap rounded-full bg-rose-600 text-[9.5px] font-bold tabular-nums inline-flex items-center justify-center text-white">
                    {customerTickets.length > 99 ? '99+' : customerTickets.length}
                  </span>
                )}
              </button>
              <a
                href="https://zalo.me/0869500573"
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px] font-semibold leading-5 text-white bg-white/15 hover:bg-white/25 border border-white/20 rounded-lg transition"
                title="Mở Zalo CSKH"
              >
                Zalo
              </a>
            </div>
          </header>

          {activeTab === 'tickets' ? (
            <CustomerTicketsView
              isLoggedIn={Boolean(token)}
              userPhone={user?.phone || phone}
              tickets={customerTickets}
              isLoading={isLoadingTickets}
              error={ticketsError}
              onRefresh={loadCustomerTickets}
              onBackToChat={() => setActiveTab('chat')}
              onCreateNewClaim={() => {
                setActiveTab('chat');
                handleSendMessage('Mở biểu mẫu khiếu nại', {
                  action: 'OPEN_CLAIM_FORM',
                });
              }}
              onWithdrawTicket={withdrawCustomerTicket}
            />
          ) : (
            <>
              {/* Quick Suggestions (Modern Pills) */}
          <div
            className="px-3.5 py-2.5 bg-white border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto shrink-0 shadow-2xs"
            style={{ scrollbarWidth: 'none' }}
          >
            {QUICK_SUGGESTIONS.map((item, index) => (
              <button
                key={index}
                type="button"
                onClick={() => handleSendMessage(item.query)}
                disabled={isLoading}
                className="shrink-0 px-3 py-1 rounded-full bg-slate-50 hover:bg-blue-50 border border-slate-200/80 hover:border-blue-300 text-[11.5px] text-slate-700 hover:text-blue-700 font-medium transition cursor-pointer active:scale-95 disabled:opacity-50 whitespace-nowrap shadow-xs"
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Messages Stream - Card-Based Flow (No pointy classic speech bubbles) */}
          <div className="flex-1 min-h-0 p-4 overflow-y-auto space-y-4 bg-slate-50/70">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-2.5 ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.sender === 'bot' && (
                  <div className="shrink-0 h-7 w-7 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-[11px] mt-0.5 shadow-sm shadow-blue-500/25">
                    <Bot className="h-4 w-4 text-white" strokeWidth={2.2} />
                  </div>
                )}

                <div
                  className={`flex flex-col ${
                    msg.sender === 'user' ? 'items-end max-w-[85%]' : 'items-start max-w-[88%]'
                  }`}
                >
                  {msg.sender === 'user' ? (
                    /* User Inquiry: Sleek Brand Gradient Capsule */
                    <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-2xl rounded-br-sm px-4 py-2.5 text-[13px] leading-relaxed shadow-md shadow-blue-500/20 font-medium">
                      <div className="whitespace-pre-wrap">{msg.text}</div>
                    </div>
                  ) : (
                    /* Assistant Answer: Clean Structured Tech Card */
                    <div className="bg-white border border-slate-200/90 rounded-2xl p-4 text-[13px] leading-relaxed text-slate-800 shadow-[0_3px_14px_-3px_rgba(0,0,0,0.05)] w-full">
                      <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-slate-100">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-blue-50 text-blue-700 border border-blue-100/90 shadow-2xs">
                          <Bot className="h-3.5 w-3.5 text-blue-600" strokeWidth={2.2} />
                          Trợ lý Robot Nexus AI
                        </span>
                        <span className="text-[10px] font-medium text-slate-400">{msg.time}</span>
                      </div>

                      <FormattedChatMessage text={msg.text} isUser={false} />

                      {/* Interactive Order Creation Form */}
                      {msg.orderFormRequested && (
                        <OrderCreationForm
                          defaultSenderName={userDisplayName || ''}
                          defaultSenderPhone={phone || ''}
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

                      {/* Order Confirmation Card */}
                      {msg.orderConfirmation && (
                        <div className="mt-3 p-3 bg-blue-50/70 border border-blue-200/90 rounded-2xl space-y-2 text-xs shadow-xs">
                          <div className="font-semibold text-blue-900 flex items-center justify-between pb-1.5 border-b border-blue-200/60">
                            <span className="flex items-center gap-1.5">
                              <Package className="h-4 w-4 text-blue-600" />
                              Đơn hàng chờ xác nhận
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">Chưa tạo đơn</span>
                          </div>
                          <div className="text-slate-600 space-y-1.5">
                            <div>
                              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide block">Người gửi:</span>
                              <span className="font-medium text-slate-800">{msg.orderConfirmation.senderName} ({msg.orderConfirmation.senderPhone})</span>
                              <div className="text-[11px] text-slate-700">
                                {msg.orderConfirmation.senderAddress}
                                {msg.orderConfirmation.senderWard ? `, ${msg.orderConfirmation.senderWard}` : ''}
                                {msg.orderConfirmation.senderCity ? `, ${msg.orderConfirmation.senderCity}` : ''}
                              </div>
                              <div className="text-[10px] text-blue-700 font-medium mt-0.5">
                                Điều phối bưu tá: [{msg.orderConfirmation.senderHubCode || '07904W001'}] {msg.orderConfirmation.senderHubName || 'Bưu cục Phường An Nhơn'}
                              </div>
                            </div>
                            <div className="pt-1.5 border-t border-blue-100">
                              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide block">Người nhận:</span>
                              <span className="font-medium text-slate-800">{msg.orderConfirmation.receiverName} ({msg.orderConfirmation.receiverPhone})</span>
                              <div className="text-[11px] text-slate-700">
                                {msg.orderConfirmation.receiverAddress}
                                {msg.orderConfirmation.receiverWard ? `, ${msg.orderConfirmation.receiverWard}` : ''}
                                {msg.orderConfirmation.receiverCity ? `, ${msg.orderConfirmation.receiverCity}` : ''}
                              </div>
                              <div className="text-[10px] text-indigo-700 font-medium mt-0.5">
                                Bưu cục phát tuyến: [{msg.orderConfirmation.receiverHubCode || 'HUB-HN-001'}] {msg.orderConfirmation.receiverHubName || 'Bưu cục Khai thác'}
                              </div>
                            </div>
                            <div className="pt-1.5 border-t border-blue-100">
                              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide block">Hàng hóa:</span>
                              <div className="font-medium text-slate-800">
                                {msg.orderConfirmation.itemName} ({msg.orderConfirmation.weightKg} kg • {msg.orderConfirmation.lengthCm || 10}x{msg.orderConfirmation.widthCm || 10}x{msg.orderConfirmation.heightCm || 10} cm)
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                Quy đổi thể tích IATA: {Number((((msg.orderConfirmation.lengthCm || 10) * (msg.orderConfirmation.widthCm || 10) * (msg.orderConfirmation.heightCm || 10)) / 6000).toFixed(2))} kg
                              </div>
                              <div className="flex justify-between pt-1 font-semibold text-slate-800">
                                <span>Thu hộ COD: {Number(msg.orderConfirmation.codAmount || 0).toLocaleString('vi-VN')} đ</span>
                                <span className="text-blue-700">Cước tạm tính: {Number(msg.orderConfirmation.shippingFee || 21500).toLocaleString('vi-VN')} đ</span>
                              </div>
                              <div className="flex items-center justify-between pt-1 text-[11px]">
                                <span className="text-slate-500">Người trả cước:</span>
                                <span
                                  className={`font-semibold px-2 py-0.5 rounded-full text-[10px] ${
                                    msg.orderConfirmation.payer === 'SENDER'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-200/80 text-slate-700'
                                  }`}
                                >
                                  {msg.orderConfirmation.payer === 'SENDER'
                                    ? 'Người gửi trả trước (VietQR)'
                                    : 'Người nhận trả khi giao'}
                                </span>
                              </div>
                              {msg.orderConfirmation.payer === 'SENDER' && (
                                <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10.5px] text-amber-900">
                                  Đơn hàng chỉ được tạo sau khi người gửi quét mã VietQR thanh toán cước ở bước tiếp theo.
                                </div>
                              )}
                            </div>
                          </div>
                          {!msg.orderConfirmationResolved ? (
                            <div className="pt-2 flex gap-2">
                              <button
                                type="button"
                                disabled={isLoading}
                                onClick={() => {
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
                                className="flex-1 py-1.5 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 active:scale-95 text-white rounded-lg font-semibold text-center shadow-xs transition cursor-pointer"
                              >
                                {msg.orderConfirmation.payer === 'SENDER'
                                  ? 'Xác nhận & Lấy mã QR thanh toán'
                                  : 'Xác nhận tạo đơn'}
                              </button>
                              <button
                                type="button"
                                disabled={isLoading}
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((item) =>
                                      item.id === msg.id ? { ...item, orderConfirmationResolved: 'CANCELLED' } : item,
                                    ),
                                  );
                                  handleSendMessage('Hủy tạo đơn', { action: 'CANCEL_ORDER' });
                                }}
                                className="py-1.5 px-3 border border-slate-300 hover:bg-slate-100 disabled:opacity-60 active:scale-95 text-slate-700 rounded-lg font-medium text-center transition cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <div className="pt-1.5 text-[11px] font-semibold text-slate-600">
                              {msg.orderConfirmationResolved === 'CONFIRMED'
                                ? msg.orderConfirmation.payer === 'SENDER'
                                  ? 'Đã xác nhận thông tin — Đang chuyển sang bước thanh toán VietQR'
                                  : 'Đã xác nhận tạo đơn'
                                : 'Đã hủy tạo đơn'}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Mandatory Sender-Pays VietQR Payment Card */}
                      {msg.orderPaymentQr && (
                        <InlineOrderPaymentQrCard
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

                      {/* Interactive Claim Ticket Form */}
                      {msg.claimFormRequested && (
                        <ClaimTicketFormCard
                          defaultTrackingCode={msg.claimFormData?.trackingCode || ''}
                          defaultCustomerName={userDisplayName || msg.claimFormData?.customerName || ''}
                          defaultCustomerPhone={phone || msg.claimFormData?.customerPhone || ''}
                          suggestedCategory={msg.claimFormData?.category || 'DAMAGE_COMPLAINT'}
                          assignedHubCode={msg.claimFormData?.assignedHubCode || ''}
                          assignedHubName={msg.claimFormData?.assignedHubName || ''}
                          defaultRoutingReason={msg.claimFormData?.routingReason || ''}
                          defaultDescription={msg.claimFormData?.defaultDescription || ''}
                          onSubmit={submitClaimTicket}
                          disabled={isLoading}
                          onCancel={() => setMessages((prev) => prev.map((item) => item.id === msg.id ? { ...item, claimFormRequested: false } : item))}
                        />
                      )}

                      {/* Redelivery Interactive Calendar & Confirmation Form (Human-in-the-Loop) */}
                      {msg.redeliveryConfirmation && (
                        <InlineRedeliveryCalendarForm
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

                      {/* Interactive Shipment Cards */}
                      {msg.shipmentCards && msg.shipmentCards.length > 0 && (
                        <InteractiveShipmentCards
                          cards={msg.shipmentCards}
                          onSelect={(code) => handleSendMessage(`Tra cứu hành trình đơn ${code}`)}
                        />
                      )}

                      {/* Action Chips */}
                      {msg.actionChips && msg.actionChips.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap gap-1.5">
                          {msg.actionChips.map((chip, chipIdx) => (
                            <button
                              key={chipIdx}
                              type="button"
                              onClick={() => {
                                if (chip.query.endsWith('là ') || chip.query.endsWith('sđt ')) {
                                  setInputMessage(chip.query);
                                } else if (chip.label.includes('Đăng nhập')) {
                                  window.location.href = '/login';
                                } else if (chip.label === 'Tạo đơn ngay' || chip.query === 'Tạo đơn ngay') {
                                  handleSendMessage('Tạo đơn ngay', { action: 'OPEN_ORDER_FORM' });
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
                                } else if (chip.label === 'Chỉnh sửa thông tin') {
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
                                  setActiveTab('tickets');
                                  loadCustomerTickets();
                                } else {
                                  handleSendMessage(chip.query);
                                }
                              }}
                              className={`px-3 py-1 text-xs font-semibold transition rounded-full cursor-pointer shadow-xs active:scale-95 whitespace-nowrap ${
                                chip.label === 'Xác nhận tạo đơn' ||
                                chip.label === 'Xác nhận & Lấy mã QR thanh toán' ||
                                chip.label === 'Tôi đã thanh toán — Tạo đơn' ||
                                chip.label === 'Xác nhận hẹn giao lại'
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : chip.label === 'Tạo đơn ngay'
                                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                                  : chip.label === 'Tạo phiếu khiếu nại'
                                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                  : chip.label === 'Khiếu nại của tôi'
                                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                                  : chip.label === 'Hủy tạo đơn' || chip.label === 'Hủy thanh toán'
                                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                                  : 'bg-blue-50/70 hover:bg-blue-100/90 text-blue-700 border border-blue-200/80'
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {msg.sender === 'user' && (
                    <span className="text-[10px] mt-1 font-medium px-1 text-slate-400">
                      {msg.time}
                    </span>
                  )}
                </div>

                {msg.sender === 'user' && (
                  <div className="shrink-0 h-7 w-7 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center mt-0.5 border border-blue-200">
                    <User className="h-3.5 w-3.5" />
                  </div>
                )}
              </div>
            ))}

            {/* High-Tech Typing Indicator */}
            {isLoading && (
              <div className="flex gap-2.5 justify-start items-center">
                <div className="shrink-0 h-7 w-7 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-500/25">
                  <Bot className="h-4 w-4 text-white" strokeWidth={2.2} />
                </div>
                <div className="bg-white border border-slate-200/80 px-4 py-2.5 shadow-sm flex items-center gap-1.5 rounded-2xl">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">Nexus Robot đang soạn</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.3s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.15s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Composer Footer (Elevated Modern Floating Capsule) */}
          <footer className="p-3 bg-white border-t border-slate-100 shrink-0 shadow-xs">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center gap-2 bg-slate-50 focus-within:bg-white border border-slate-200 focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10 rounded-2xl pl-3.5 pr-1.5 py-1.5 transition-all shadow-xs"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder="Nhập mã vận đơn hoặc đặt câu hỏi..."
                disabled={isLoading}
                className="flex-1 bg-transparent text-xs py-1 outline-none text-slate-800 placeholder:text-slate-400 font-normal"
              />
              <button
                type="submit"
                disabled={!inputMessage.trim() || isLoading}
                className="h-8 w-8 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-30 disabled:pointer-events-none text-white shadow-md shadow-blue-500/25 flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0"
                title="Gửi"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </form>
            <div className="mt-1.5 text-center">
              <span className="text-[10px] text-slate-400 font-normal">
                Hệ thống AI tự động tra cứu vận đơn & giải đáp chính sách bưu chính 24/7
              </span>
            </div>
          </footer>
            </>
          )}
        </div>
      )}
    </>
  );
};
