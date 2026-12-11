import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildShippingTransferMemo,
  buildShippingVietQrUrl,
  DEFAULT_COMPANY_BANK_INFO,
  fetchCompanyBankInfo,
  resolveOrderPayment,
  type CompanyBankInfo,
} from '../utils/shippingPayment';
import { shipmentApi } from '../services/api/shipment.api';

interface ShippingPaymentModalProps {
  isOpen: boolean;
  orderCode: string;
  shippingFee: number;
  codAmount?: number;
  accessToken?: string | null;
  onClose: () => void;
  onPaymentConfirmed?: (updatedShipment?: any) => void;
}

const POLL_INTERVAL_MS = 3000;

const formatVnd = (amount: number): string =>
  `${Math.max(0, Math.round(amount || 0)).toLocaleString('vi-VN')} đ`;

export const ShippingPaymentModal: React.FC<ShippingPaymentModalProps> = ({
  isOpen,
  orderCode,
  shippingFee,
  codAmount = 0,
  accessToken,
  onClose,
  onPaymentConfirmed,
}) => {
  const [bankInfo, setBankInfo] = useState<CompanyBankInfo>(DEFAULT_COMPANY_BANK_INFO);
  const [copiedField, setCopiedField] = useState<'acc' | 'memo' | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const onPaymentConfirmedRef = useRef(onPaymentConfirmed);
  onPaymentConfirmedRef.current = onPaymentConfirmed;

  useEffect(() => {
    if (!isOpen) return;
    setConfirmed(false);
    let mounted = true;
    fetchCompanyBankInfo().then((info) => {
      if (mounted) setBankInfo(info);
    });
    return () => {
      mounted = false;
    };
  }, [isOpen, orderCode]);

  // Tự động kiểm tra trạng thái thanh toán từ máy chủ (SePay webhook) mỗi 3 giây
  useEffect(() => {
    if (!isOpen || confirmed || !orderCode || !accessToken) return;
    let active = true;

    const checkPaymentStatus = async () => {
      try {
        const shipment = await shipmentApi.getShipmentByCode(accessToken, orderCode);
        if (!active || !shipment) return;
        const pay = resolveOrderPayment(shipment.metadata || {}, shippingFee, codAmount);
        const isPaid =
          pay.shippingPaymentStatus === 'PAID' &&
          String(shipment.currentStatus || '').toUpperCase() !== 'AWAITING_PAYMENT';
        if (isPaid) {
          setConfirmed(true);
          onPaymentConfirmedRef.current?.(shipment);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    void checkPaymentStatus();
    const timer = window.setInterval(() => {
      void checkPaymentStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isOpen, confirmed, orderCode, accessToken, shippingFee, codAmount]);

  if (!isOpen) return null;

  const memo = buildShippingTransferMemo(orderCode);
  const qrUrl = buildShippingVietQrUrl(bankInfo, shippingFee, memo);

  const handleCopy = (text: string, field: 'acc' | 'memo') => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard errors in non-HTTPS environments
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-700 to-blue-600 px-5 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
              <QrCode className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-100">
                VietQR Napas 247 — Quét mã chuyển khoản tự động
              </p>
              <h3 className="text-sm font-black tracking-tight">
                Thanh toán cước đơn #{orderCode}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {confirmed ? (
            <div className="py-6 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <h4 className="text-lg font-black text-slate-900">
                Thanh toán thành công — Đơn hàng đã được tạo!
              </h4>
              <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
                Hệ thống đã tự động nhận tiền cước{' '}
                <span className="font-bold text-emerald-700">{formatVnd(shippingFee)}</span> cho đơn hàng{' '}
                <span className="font-mono font-bold text-blue-700">#{orderCode}</span> và kích hoạt luồng vận hành.
                {codAmount === 0
                  ? ' Người nhận sẽ nhận hàng với tổng tiền thanh toán 0 đ.'
                  : ` Khi giao hàng, bưu tá chỉ thu hộ đúng ${formatVnd(codAmount)} tiền hàng COD.`}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider transition"
              >
                <Check className="w-4 h-4" />
                Hoàn tất
              </button>
            </div>
          ) : (
            <>
              {/* Live Waiting Banner */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                <div className="flex items-center gap-2 text-xs font-bold">
                  <RefreshCw className="w-4 h-4 text-amber-600 animate-spin shrink-0" />
                  <span>Đang chờ nhận tiền tự động qua VietQR...</span>
                </div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 shrink-0">
                  Chờ thanh toán
                </span>
              </div>

              {/* Amount Banner */}
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block">
                    Số tiền cước cần chuyển khoản
                  </span>
                  <span className="text-xl font-black font-mono text-blue-900">
                    {formatVnd(shippingFee)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">
                    Người nhận trả khi giao
                  </span>
                  <span className="text-xs font-black font-mono text-emerald-700">
                    {codAmount > 0 ? `${formatVnd(codAmount)} (COD)` : '0 đ (Không thu tiền)'}
                  </span>
                </div>
              </div>

              {/* QR & Bank Info */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="sm:col-span-5 flex flex-col items-center">
                  <div className="bg-white p-2 rounded-xl border border-slate-200 shadow-xs">
                    <img
                      src={qrUrl}
                      alt={`VietQR thanh toán cước ${orderCode}`}
                      className="w-44 h-44 object-contain"
                    />
                  </div>
                  <span className="text-[10px] text-slate-500 font-medium mt-1.5 text-center">
                    Mở App Ngân hàng bất kỳ để quét
                  </span>
                </div>

                <div className="sm:col-span-7 space-y-2.5 text-xs">
                  <div className="flex justify-between gap-2 pb-1.5 border-b border-slate-200">
                    <span className="text-slate-500">Ngân hàng</span>
                    <span className="font-bold text-slate-900">{bankInfo.bankName}</span>
                  </div>
                  <div className="flex justify-between items-center gap-2 pb-1.5 border-b border-slate-200">
                    <span className="text-slate-500">Số tài khoản</span>
                    <div className="flex items-center gap-1.5">
                      <code className="font-mono font-bold text-slate-900">{bankInfo.accountNumber}</code>
                      <button
                        type="button"
                        onClick={() => handleCopy(bankInfo.accountNumber, 'acc')}
                        className="p-1 rounded bg-white border border-slate-200 hover:bg-blue-50 text-slate-600 hover:text-blue-700 transition"
                        title="Sao chép số tài khoản"
                      >
                        {copiedField === 'acc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-between gap-2 pb-1.5 border-b border-slate-200">
                    <span className="text-slate-500">Chủ tài khoản</span>
                    <span className="font-bold text-slate-900 text-right">{bankInfo.accountName}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                      Nội dung chuyển khoản (giữ nguyên để tự động xác nhận)
                    </span>
                    <div className="flex items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-2.5 py-2">
                      <code className="font-mono font-extrabold text-blue-700 text-xs">{memo}</code>
                      <button
                        type="button"
                        onClick={() => handleCopy(memo, 'memo')}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 shrink-0"
                      >
                        {copiedField === 'memo' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-600">Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Chép</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Quý khách <strong>chỉ cần quét mã QR và chuyển tiền</strong>, không cần bấm xác nhận thủ công.
                  Hệ thống sẽ tự động đối soát và tạo đơn hàng ngay khi nhận được tiền.
                </span>
              </div>

              <div className="flex items-start gap-2 text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded-lg p-3">
                <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Nếu đóng màn hình hoặc thoát trang trước khi chuyển khoản, đơn hàng vẫn được lưu trong mục{' '}
                  <strong>Đơn hàng</strong> ở trạng thái <strong>Chờ thanh toán (chưa được tạo vận hành)</strong> để bạn quét lại sau.
                </span>
              </div>

              {/* Close / Pay Later Action Only */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition"
                >
                  Đóng — Để thanh toán sau
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
