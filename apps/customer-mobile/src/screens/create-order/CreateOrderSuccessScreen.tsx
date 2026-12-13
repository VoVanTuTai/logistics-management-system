import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { PrimaryButton } from '../../components/PrimaryButton';
import { ShippingPaymentModal } from '../../components/ShippingPaymentModal';
import type { RootStackParamList } from '../../navigation/types';
import { shipmentApi } from '../../services/api/shipment.api';
import { authStore } from '../../store/authStore';
import { colors, shadows, spacing } from '../../theme';
import type { OrderModel, ShipmentStatus } from '../../types';
import { copyToClipboard } from '../../utils/clipboard';
import { resolveOrderPayment } from '../../utils/shippingPayment';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateOrderSuccess'>;

export function CreateOrderSuccessScreen({ route, navigation }: Props): React.JSX.Element {
  const {
    orderCode,
    shippingFeeVnd = 0,
    codAmountVnd = 0,
    payerType = 'SENDER',
    shippingPaymentMethod = 'VIETQR',
  } = route.params;
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const requiresVietQrPayment =
    payerType === 'SENDER' && shippingPaymentMethod === 'VIETQR' && shippingFeeVnd > 0;
  const [showVietQrModal, setShowVietQrModal] = useState(requiresVietQrPayment);
  const [isShippingPaid, setIsShippingPaid] = useState(false);
  const isAwaitingPayment = requiresVietQrPayment && !isShippingPaid;

  // Tiếp tục tự động kiểm tra nếu khách đóng popup nhưng đã chuyển khoản trên app ngân hàng
  useEffect(() => {
    if (!isAwaitingPayment) return;
    const token = authStore.getAccessToken();
    if (!token) return;
    let active = true;

    const checkStatus = async () => {
      try {
        const shipment = await shipmentApi.getShipmentByCode(token, orderCode);
        if (!active || !shipment) return;
        const pay = resolveOrderPayment(
          (shipment.metadata as Record<string, any>) || {},
          shippingFeeVnd,
          codAmountVnd,
        );
        if (
          pay.shippingPaymentStatus === 'PAID' &&
          String(shipment.currentStatus || '').toUpperCase() !== 'AWAITING_PAYMENT'
        ) {
          setIsShippingPaid(true);
        }
      } catch {
        // Ignore transient errors
      }
    };

    const timer = setInterval(() => {
      void checkStatus();
    }, 4000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isAwaitingPayment, orderCode, shippingFeeVnd, codAmountVnd]);

  const handlePromptCancel = () => {
    Alert.alert(
      'Xác nhận hủy đơn hàng',
      `Bạn có chắc chắn muốn hủy đơn hàng #${orderCode} vừa tạo không?\n\nKiện hàng chưa bàn giao cho bưu tá nên được hủy MIỄN PHÍ 100% (0đ).`,
      [
        { text: 'Giữ lại đơn', style: 'cancel' },
        {
          text: 'Xác nhận hủy đơn',
          style: 'destructive',
          onPress: async () => {
            const accessToken = authStore.getAccessToken();
            if (!accessToken) {
              navigation.replace('MainTabs', { screen: 'OrdersTab' });
              return;
            }
            setCancelling(true);
            try {
              await shipmentApi.cancelShipment(
                accessToken,
                orderCode,
                'Khách hàng hủy ngay sau khi tạo đơn',
              );
              Alert.alert(
                'Đã hủy đơn hàng thành công',
                `Đơn hàng #${orderCode} đã được hủy trên hệ thống.`,
                [
                  {
                    text: 'Về danh sách đơn',
                    onPress: () => {
                      navigation.replace('MainTabs', { screen: 'OrdersTab' });
                    },
                  },
                ],
              );
            } catch (err: any) {
              Alert.alert('Không thể hủy đơn', err?.message || 'Có lỗi xảy ra khi hủy đơn.');
            } finally {
              setCancelling(false);
            }
          },
        },
      ],
    );
  };

  const handleViewOrder = async () => {
    const accessToken = authStore.getAccessToken();
    if (!accessToken) {
      navigation.replace('MainTabs', { screen: 'OrdersTab' });
      return;
    }

    setLoadingDetail(true);
    try {
      const shipment = await shipmentApi.getShipmentByCode(accessToken, orderCode);
      const meta = (shipment.metadata as Record<string, any>) || {};
      const sender = meta.sender || {};
      const receiver = meta.receiver || {};
      const pkg = meta.package || {};

      const senderAddressComposed =
        sender.address ||
        [sender.addressDetail, sender.ward, sender.province].filter(Boolean).join(', ') ||
        'Chưa có địa chỉ';

      const receiverAddressComposed =
        receiver.address ||
        [receiver.addressDetail, receiver.ward, receiver.province].filter(Boolean).join(', ') ||
        'Chưa có địa chỉ';

      const resolvedPay = resolveOrderPayment(
        meta,
        Number(meta.estimatedFee || meta.shippingFee || meta.pricing?.totalFee || shippingFeeVnd) || 18000,
        Number(meta.codAmount || pkg.codAmount || codAmountVnd) || 0,
      );

      const orderModel: OrderModel = {
        id: shipment.id,
        code: shipment.code,
        category: 'SENT',
        orderType: 'REGULAR',
        sender: {
          name: sender.name || 'Người gửi',
          phone: sender.phone || '',
          addressDetail: senderAddressComposed,
          composedAddress: senderAddressComposed,
          ward: sender.ward,
          district: sender.district,
          province: sender.province,
        },
        receiver: {
          name: receiver.name || 'Người nhận',
          phone: receiver.phone || '',
          addressDetail: receiverAddressComposed,
          composedAddress: receiverAddressComposed,
          ward: receiver.ward,
          district: receiver.district,
          province: receiver.province,
        },
        itemName: pkg.itemName || pkg.itemType || 'Hàng hóa bưu gửi',
        weightKg: Number(pkg.weightKg) || 0.5,
        declaredValueVnd: Number(pkg.declaredValue) || 0,
        codAmountVnd: resolvedPay.codAmount,
        shippingFeeVnd: resolvedPay.shippingFee,
        payerType: resolvedPay.payerType,
        shippingPaymentMethod: resolvedPay.shippingPaymentMethod,
        shippingPaymentStatus: isShippingPaid ? 'PAID' : resolvedPay.shippingPaymentStatus,
        receiverPayableVnd: resolvedPay.receiverPayableAmount,
        status: (shipment.currentStatus as ShipmentStatus) || 'CREATED',
        createdAt: shipment.createdAt,
        updatedAt: shipment.updatedAt,
        timeline: [],
        metadata: meta,
      };

      navigation.replace('OrderDetail', { order: orderModel });
    } catch {
      navigation.replace('MainTabs', { screen: 'OrdersTab' });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleGoHome = () => {
    navigation.replace('MainTabs', { screen: 'HomeTab' });
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.checkCircle}>
          <Ionicons
            name={isAwaitingPayment ? 'time-outline' : 'checkmark-circle'}
            size={80}
            color={isAwaitingPayment ? '#D97706' : colors.success}
          />
        </View>

        <Text style={styles.title}>
          {isAwaitingPayment ? 'Đơn hàng đang chờ thanh toán' : 'Tạo đơn hàng thành công!'}
        </Text>
        <Text style={styles.subtitle}>
          {isAwaitingPayment
            ? 'Đơn đã được lưu vào danh sách ở trạng thái Chờ thanh toán (chưa được tạo vận hành). Vui lòng quét mã VietQR để hệ thống tự động tạo đơn.'
            : 'Đơn hàng của quý khách đã được ghi nhận vào hệ thống NEXUS Express.'}
        </Text>

        <TouchableOpacity
          activeOpacity={0.8}
          style={styles.codeBox}
          onPress={() => copyToClipboard(orderCode, 'mã vận đơn')}
        >
          <Text style={styles.codeLabel}>Mã vận đơn:</Text>
          <View style={styles.codeValRow}>
            <Text style={styles.codeVal}>{orderCode}</Text>
            <Ionicons name="copy-outline" size={20} color={colors.primary} />
          </View>
          <Text style={styles.copyHint}>Bấm vào đây để sao chép mã đơn</Text>
        </TouchableOpacity>

        {payerType === 'SENDER' && shippingFeeVnd > 0 ? (
          isShippingPaid ? (
            <View style={styles.paidBadgeBox}>
              <Ionicons name="checkmark-circle" size={18} color="#047857" />
              <Text style={styles.paidBadgeText}>
                Đã thanh toán cước {shippingFeeVnd.toLocaleString('vi-VN')}đ qua VietQR
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.payNowCard}
              onPress={() => setShowVietQrModal(true)}
            >
              <View style={styles.payNowLeft}>
                <Ionicons name="qr-code" size={22} color="#1D4ED8" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.payNowTitle}>
                    Thanh toán cước VietQR ({shippingFeeVnd.toLocaleString('vi-VN')}đ)
                  </Text>
                  <Text style={styles.payNowSub}>
                    {codAmountVnd === 0
                      ? 'Người gửi trả cước — Người nhận sẽ trả 0đ khi nhận'
                      : `Người gửi trả cước — Người nhận chỉ trả ${codAmountVnd.toLocaleString('vi-VN')}đ COD`}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#1D4ED8" />
            </TouchableOpacity>
          )
        ) : null}

        <View style={styles.btnStack}>
          <PrimaryButton
            title="Xem chi tiết đơn hàng"
            onPress={handleViewOrder}
            loading={loadingDetail}
            size="lg"
          />

          <PrimaryButton
            title="Về trang chủ"
            onPress={handleGoHome}
            variant="outline"
            size="lg"
          />

          <TouchableOpacity
            style={styles.cancelLinkBtn}
            activeOpacity={0.7}
            onPress={handlePromptCancel}
            disabled={cancelling || loadingDetail}
          >
            <Ionicons name="close-circle-outline" size={17} color={colors.danger} />
            <Text style={styles.cancelLinkText}>
              {cancelling ? 'Đang xử lý hủy đơn...' : 'Hủy đơn hàng này'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ShippingPaymentModal
        visible={showVietQrModal}
        orderCode={orderCode}
        shippingFee={shippingFeeVnd}
        codAmount={codAmountVnd}
        onClose={() => setShowVietQrModal(false)}
        onPaymentConfirmed={() => setIsShippingPaid(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: spacing.xxl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    ...shadows.md,
  },
  checkCircle: {
    marginBottom: spacing.lg,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  subtitle: {
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: spacing.xl,
  },
  codeBox: {
    backgroundColor: colors.primaryLight,
    borderRadius: 14,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    width: '100%',
    marginBottom: spacing.xxl,
    borderWidth: 1,
    borderColor: 'rgba(29, 78, 216, 0.15)',
  },
  codeLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  codeValRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  codeVal: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 1,
  },
  copyHint: {
    fontSize: 11,
    color: colors.primary,
    marginTop: 4,
    fontWeight: '600',
  },
  btnStack: {
    width: '100%',
    gap: spacing.md,
  },
  cancelLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    marginTop: 4,
  },
  cancelLinkText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.danger,
  },
  payNowCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EFF6FF',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 14,
    padding: 12,
    marginBottom: spacing.lg,
    gap: 8,
  },
  payNowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  payNowTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1E3A8A',
  },
  payNowSub: {
    fontSize: 11,
    color: '#1D4ED8',
    marginTop: 2,
  },
  paidBadgeBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: spacing.lg,
  },
  paidBadgeText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#047857',
  },
});
