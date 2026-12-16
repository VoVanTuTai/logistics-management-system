import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { shipmentApi } from '../services/api/shipment.api';
import { authStore } from '../store/authStore';
import { colors, shadows, spacing } from '../theme';
import { copyToClipboard } from '../utils/clipboard';
import {
  buildShippingTransferMemo,
  buildShippingVietQrUrl,
  DEFAULT_COMPANY_BANK_INFO,
  fetchCompanyBankInfo,
  resolveOrderPayment,
  type CompanyBankInfo,
} from '../utils/shippingPayment';

interface ShippingPaymentModalProps {
  visible: boolean;
  orderCode: string;
  shippingFee: number;
  codAmount?: number;
  onClose: () => void;
  onPaymentConfirmed?: (updatedShipment?: any) => void;
}

const POLL_INTERVAL_MS = 3000;

function formatVnd(amount: number): string {
  return `${Math.max(0, Math.round(amount || 0)).toLocaleString('vi-VN')}đ`;
}

export function ShippingPaymentModal({
  visible,
  orderCode,
  shippingFee,
  codAmount = 0,
  onClose,
  onPaymentConfirmed,
}: ShippingPaymentModalProps): React.JSX.Element {
  const [bankInfo, setBankInfo] = useState<CompanyBankInfo>(DEFAULT_COMPANY_BANK_INFO);
  const [confirmed, setConfirmed] = useState(false);
  const onPaymentConfirmedRef = useRef(onPaymentConfirmed);
  onPaymentConfirmedRef.current = onPaymentConfirmed;

  useEffect(() => {
    if (!visible) return;
    setConfirmed(false);
    let mounted = true;
    fetchCompanyBankInfo().then((info) => {
      if (mounted) setBankInfo(info);
    });
    return () => {
      mounted = false;
    };
  }, [visible, orderCode]);

  // Tự động kiểm tra trạng thái thanh toán từ máy chủ (SePay webhook) mỗi 3 giây
  useEffect(() => {
    if (!visible || confirmed || !orderCode) return;
    const token = authStore.getAccessToken();
    if (!token) return;
    let active = true;

    const checkPaymentStatus = async () => {
      try {
        const shipment = await shipmentApi.getShipmentByCode(token, orderCode);
        if (!active || !shipment) return;
        const pay = resolveOrderPayment(
          (shipment.metadata as Record<string, any>) || {},
          shippingFee,
          codAmount,
        );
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
    const timer = setInterval(() => {
      void checkPaymentStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [visible, confirmed, orderCode, shippingFee, codAmount]);

  const memo = buildShippingTransferMemo(orderCode);
  const qrUrl = buildShippingVietQrUrl(bankInfo, shippingFee, memo);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.headerIconBox}>
                <Ionicons name="qr-code" size={20} color="#FFFFFF" />
              </View>
              <View>
                <Text style={styles.headerSub}>VIETQR NAPAS 247 — TỰ ĐỘNG XÁC NHẬN</Text>
                <Text style={styles.headerTitle}>Thanh toán đơn #{orderCode}</Text>
              </View>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {confirmed ? (
              <View style={styles.successBox}>
                <View style={styles.successIcon}>
                  <Ionicons name="checkmark-circle" size={64} color={colors.success} />
                </View>
                <Text style={styles.successTitle}>Thanh toán thành công — Đơn đã được tạo!</Text>
                <Text style={styles.successDesc}>
                  Hệ thống đã tự động nhận tiền cước {formatVnd(shippingFee)} cho đơn hàng #{orderCode} và kích hoạt vận hành.
                  {codAmount === 0
                    ? ' Người nhận sẽ nhận hàng với tổng tiền 0đ.'
                    : ` Khi giao hàng, bưu tá chỉ thu hộ ${formatVnd(codAmount)} tiền hàng COD.`}
                </Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={onClose}>
                  <Text style={styles.primaryBtnText}>Hoàn tất</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {/* Live Auto-Check Banner */}
                <View style={styles.waitingBanner}>
                  <ActivityIndicator size="small" color="#D97706" />
                  <Text style={styles.waitingBannerText}>
                    Đang chờ nhận tiền tự động qua VietQR...
                  </Text>
                </View>

                {/* Amount Summary */}
                <View style={styles.amountCard}>
                  <View>
                    <Text style={styles.amountLabel}>CƯỚC CẦN CHUYỂN KHOẢN</Text>
                    <Text style={styles.amountValue}>{formatVnd(shippingFee)}</Text>
                  </View>
                  <View style={styles.amountRight}>
                    <Text style={styles.amountRightLabel}>Người nhận trả</Text>
                    <Text style={styles.amountRightVal}>
                      {codAmount > 0 ? `${formatVnd(codAmount)} (COD)` : '0đ (Không thu)'}
                    </Text>
                  </View>
                </View>

                {/* QR Code Image */}
                <View style={styles.qrWrapper}>
                  <Image
                    source={{ uri: qrUrl }}
                    style={styles.qrImage}
                    resizeMode="contain"
                  />
                  <Text style={styles.qrHint}>
                    Quét bằng bất kỳ ứng dụng ngân hàng nào (tự điền số tiền & nội dung)
                  </Text>
                </View>

                {/* Bank Info Rows */}
                <View style={styles.infoCard}>
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Ngân hàng</Text>
                    <Text style={styles.infoVal}>{bankInfo.bankName}</Text>
                  </View>
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Số tài khoản</Text>
                    <TouchableOpacity
                      style={styles.copyRow}
                      onPress={() => copyToClipboard(bankInfo.accountNumber, 'số tài khoản')}
                    >
                      <Text style={styles.infoValMono}>{bankInfo.accountNumber}</Text>
                      <Ionicons name="copy-outline" size={15} color={colors.primary} />
                    </TouchableOpacity>
                  </View>
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>Chủ tài khoản</Text>
                    <Text style={styles.infoVal}>{bankInfo.accountName}</Text>
                  </View>
                  <View style={styles.memoBox}>
                    <Text style={styles.memoLabel}>NỘI DUNG CHUYỂN KHOẢN (GIỮ NGUYÊN)</Text>
                    <TouchableOpacity
                      style={styles.memoCopyRow}
                      onPress={() => copyToClipboard(memo, 'nội dung chuyển khoản')}
                    >
                      <Text style={styles.memoVal}>{memo}</Text>
                      <View style={styles.copyPill}>
                        <Ionicons name="copy-outline" size={13} color={colors.primary} />
                        <Text style={styles.copyPillText}>Chép</Text>
                      </View>
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Auto-Confirm & Exit Notice */}
                <View style={styles.autoInfoBox}>
                  <Ionicons name="shield-checkmark-outline" size={16} color="#047857" />
                  <Text style={styles.autoInfoText}>
                    Chỉ cần quét mã QR và chuyển tiền, không cần bấm xác nhận. Hệ thống sẽ tự động đối soát và tạo đơn ngay khi tiền về tài khoản.
                  </Text>
                </View>

                <View style={styles.exitNoticeBox}>
                  <Ionicons name="time-outline" size={16} color="#B45309" />
                  <Text style={styles.exitNoticeText}>
                    Nếu bạn đóng hoặc thoát ứng dụng lúc này, đơn sẽ được lưu trong mục Đơn hàng với trạng thái Chờ thanh toán (chưa được tạo vận hành).
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={onClose}
                >
                  <Text style={styles.secondaryBtnText}>Đóng — Để thanh toán sau</Text>
                </TouchableOpacity>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    overflow: 'hidden',
    ...shadows.md,
  },
  header: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSub: {
    fontSize: 9,
    fontWeight: '800',
    color: '#DBEAFE',
    letterSpacing: 0.5,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: 14,
  },
  amountCard: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  amountLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.primary,
  },
  amountValue: {
    fontSize: 22,
    fontWeight: '900',
    color: '#1E3A8A',
    marginTop: 2,
  },
  amountRight: {
    alignItems: 'flex-end',
  },
  amountRightLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textMuted,
  },
  amountRightVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#047857',
    marginTop: 2,
  },
  qrWrapper: {
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: 16,
  },
  qrImage: {
    width: 210,
    height: 210,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
  },
  qrHint: {
    fontSize: 11,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 8,
  },
  infoCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: 14,
    gap: 10,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  infoVal: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  infoValMono: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  memoBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  memoLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: colors.textMuted,
    marginBottom: 4,
  },
  memoCopyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  memoVal: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.primary,
  },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  copyPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  waitingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  waitingBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#92400E',
  },
  autoInfoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 10,
  },
  autoInfoText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 17,
    color: '#065F46',
  },
  exitNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 10,
  },
  exitNoticeText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 17,
    color: '#92400E',
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  secondaryBtnText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  successBox: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
    gap: 12,
  },
  successIcon: {
    marginBottom: 4,
  },
  successTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  successDesc: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 8,
  },
});
