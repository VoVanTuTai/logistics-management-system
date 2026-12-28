import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';

import { Card } from '../../components/ui/Card';
import { useAuthStore } from '../../features/auth/auth.store';
import { canAccessCourierFeature } from '../../features/permissions/courier-permissions';
import { Screen } from '../../components/ui/Screen';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useShipmentDetailQuery } from '../../features/shipment/shipment.queries';
import type { ShipmentMetadata } from '../../features/shipment/shipment.types';
import { useTaskDetailQuery } from '../../features/tasks/tasks.queries';
import type { AppNavigatorParamList } from '../../navigation/types';
import { useAppStore } from '../../store/appStore';
import { theme } from '../../theme';
import {
  EXPRESS_PRIORITY_COLORS,
  formatServiceTypeVi,
  isExpress24hOrder,
} from '../../utils/expressFlag';
import {
  openGoogleMapsDirections,
  resolveShipmentNavigationDestination,
} from '../../utils/directions';
import { resolveDeliveryFinancials } from '../../utils/codFinancials';

type Props = NativeStackScreenProps<AppNavigatorParamList, 'TaskDetail'>;

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString('vi-VN');
}

function formatCurrency(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'N/A';
  }

  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}

function readMetadataPath(
  metadata: ShipmentMetadata | null,
  path: string,
): unknown {
  if (!metadata) {
    return null;
  }

  const keys = path.split('.');
  let current: unknown = metadata;

  for (const key of keys) {
    if (!current || typeof current !== 'object' || !(key in current)) {
      return null;
    }

    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function readMetadataString(
  metadata: ShipmentMetadata | null,
  paths: string[],
): string | null {
  for (const path of paths) {
    const value = readMetadataPath(metadata, path);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function readMetadataNumber(
  metadata: ShipmentMetadata | null,
  paths: string[],
): number | null {
  for (const path of paths) {
    const value = readMetadataPath(metadata, path);
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string') {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

function toShipmentStatusLabelVi(status: string | null | undefined): string {
  if (!status) {
    return 'N/A';
  }

  const labels: Record<string, string> = {
    CANCELLED: 'Đã hủy',
    CREATED: 'Mới tạo',
    DELIVERED: 'Giao thành công',
    DELIVERY_FAILED: 'Giao thất bại',
    EXCEPTION: 'Kiện vấn đề',
    MANIFEST_RECEIVED: 'Đã nhận bao',
    MANIFEST_SEALED: 'Đã niêm phong bao',
    MANIFEST_UNSEALED: 'Đã gỡ bao',
    NDR_CREATED: 'Cần xử lý giao thất bại',
    PICKUP_COMPLETED: 'Nhận hàng',
    IN_TRANSIT: 'Đang luân chuyển',
    RETURN_COMPLETED: 'Hoàn hàng thành công',
    RETURN_STARTED: 'Bắt đầu hoàn hàng',
    SEND_GOODS: 'Đã gửi hàng',
    INVENTORY_CHECK: 'Kiểm tra hàng tồn',
    SCAN_INBOUND: 'Hàng đến',
    SCAN_OUTBOUND: 'Đã quét xuất hub',
    TASK_ASSIGNED: 'Đã phân công',
    UPDATED: 'Đã cập nhật',
  };

  return labels[status] ?? status;
}

function toTaskTypeLabelVi(taskType: string): string {
  const labels: Record<string, string> = {
    DELIVERY: 'Giao hàng',
    PICKUP: 'Nhận hàng',
    RETURN: 'Hoàn hàng',
  };

  return labels[taskType] ?? taskType;
}

function toTaskStatusLabelVi(status: string): string {
  const labels: Record<string, string> = {
    ASSIGNED: 'Đã phân công',
    CANCELLED: 'Đã hủy',
    COMPLETED: 'Hoàn tất',
    CREATED: 'Mới tạo',
  };

  return labels[status] ?? status;
}

function getInspectionPolicyBadge(policy: string | null | undefined) {
  const norm = (policy ?? 'VIEW_ONLY').toUpperCase();
  if (norm === 'NONE' || norm === 'KHONG_CHO_XEM') {
    return {
      title: 'KHÔNG CHO XEM HÀNG',
      desc: 'Bắt buộc thu tiền COD trước khi giao. Tuyệt đối không cho bóc seal ngoài.',
      color: '#DC2626',
      bg: '#FEF2F2',
      border: '#FCA5A5',
      icon: 'alert-circle-outline' as const,
    };
  }
  if (norm === 'TRY_ON' || norm === 'CHO_THU_HANG') {
    return {
      title: 'CHO THỬ HÀNG',
      desc: 'Cho phép người nhận mặc thử đồ hoặc cắm điện kiểm tra nhanh (5 phút).',
      color: '#16A34A',
      bg: '#F0FDF4',
      border: '#86EFAC',
      icon: 'checkmark-circle-outline' as const,
    };
  }
  return {
    title: 'CHO XEM KHÔNG CHO THỬ',
    desc: 'Mở hộp kiểm tra ngoại quan. CẤM xé tem seal sản phẩm, CẤM thử đồ/cắm điện.',
    color: '#D97706',
    bg: '#FFFBEB',
    border: '#FDE68A',
    icon: 'eye-outline' as const,
  };
}

export function TaskDetailScreen({ navigation, route }: Props): React.JSX.Element {
  const session = useAppStore((state) => state.session);
  const refreshMobilePermissions = useAuthStore(
    (state) => state.refreshMobilePermissions,
  );

  useFocusEffect(
    React.useCallback(() => {
      void refreshMobilePermissions();
    }, [refreshMobilePermissions]),
  );

  const taskQuery = useTaskDetailQuery({
    accessToken: session?.tokens.accessToken ?? null,
    taskId: route.params.taskId,
  });
  const [callOptionsVisible, setCallOptionsVisible] = React.useState(false);

  const task = taskQuery.data;
  const shipmentQuery = useShipmentDetailQuery({
    accessToken: session?.tokens.accessToken ?? null,
    shipmentCode: task?.shipmentCode ?? null,
  });
  const shipmentMetadata = shipmentQuery.data?.metadata ?? null;
  const senderName =
    readMetadataString(shipmentMetadata, ['senderName', 'sender.name']) ?? 'N/A';
  const senderPhone =
    readMetadataString(shipmentMetadata, [
      'senderPhone',
      'sender.phone',
      'shipperPhone',
    ]) ?? null;
  const pickupAddress =
    readMetadataString(shipmentMetadata, [
      'pickupAddress',
      'pickup.address',
      'pickup.location.address',
      'senderAddress',
      'sender.address',
      'merchant.address',
      'origin.address',
    ]) ?? 'N/A';
  const receiverName =
    readMetadataString(shipmentMetadata, ['receiverName', 'receiver.name']) ?? 'N/A';
  const receiverPhone =
    readMetadataString(shipmentMetadata, [
      'receiverPhone',
      'receiver.phone',
      'recipientPhone',
      'recipient.phone',
    ]) ?? null;
  const deliveryAddress =
    readMetadataString(shipmentMetadata, [
      'deliveryAddress',
      'receiverAddress',
      'recipientAddress',
      'receiver.address',
      'recipient.address',
      'address',
    ]) ?? 'N/A';
  const shipmentNote =
    readMetadataString(shipmentMetadata, [
      'note',
      'shipmentNote',
      'deliveryNote',
      'notes',
      'package.note',
      'parcel.note',
    ]) ?? 'Không có ghi chú';
  const parcelItemsRaw = readMetadataPath(shipmentMetadata, 'parcel.items');
  const parcelFirstItemName =
    Array.isArray(parcelItemsRaw) && parcelItemsRaw.length > 0
      ? parcelItemsRaw
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const rec = item as Record<string, unknown>;
            return typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : null;
          })
          .filter((v): v is string => Boolean(v))
          .join(', ') || null
      : null;
  const itemType =
    readMetadataString(shipmentMetadata, [
      'itemType',
      'package.itemType',
      'package.itemName',
      'itemName',
      'goodsName',
      'productName',
    ]) ??
    parcelFirstItemName ??
    'Hàng tiêu chuẩn';
  const serviceType =
    readMetadataString(shipmentMetadata, ['service.type', 'serviceType', 'pricing.serviceType']) ?? 'STANDARD';
  const isExpress24h = isExpress24hOrder({
    shipment: shipmentQuery.data ?? null,
    metadata: shipmentMetadata,
    serviceType,
    taskNote: task?.note,
  });
  const serviceTypeLabel = formatServiceTypeVi(serviceType, isExpress24h);
  const inspectionPolicyRaw = readMetadataString(shipmentMetadata, [
    'inspectionPolicy',
    'package.inspectionPolicy',
    'service.inspectionPolicy',
  ]);
  const inspectionBadge = getInspectionPolicyBadge(inspectionPolicyRaw);
  const parcelWeightGram = readMetadataNumber(shipmentMetadata, ['parcel.weightGram']);
  const pricingWeightKg = readMetadataNumber(shipmentMetadata, ['pricing.actualWeightKg']);
  const weightKg =
    readMetadataNumber(shipmentMetadata, ['weightKg', 'package.weightKg']) ??
    (parcelWeightGram !== null && parcelWeightGram > 0
      ? Number((parcelWeightGram / 1000).toFixed(2))
      : null) ??
    (pricingWeightKg !== null && pricingWeightKg > 0 ? pricingWeightKg : null);
  const lengthCm = readMetadataNumber(shipmentMetadata, [
    'lengthCm',
    'package.dimensionsCm.length',
    'parcel.lengthCm',
  ]);
  const widthCm = readMetadataNumber(shipmentMetadata, [
    'widthCm',
    'package.dimensionsCm.width',
    'parcel.widthCm',
  ]);
  const heightCm = readMetadataNumber(shipmentMetadata, [
    'heightCm',
    'package.dimensionsCm.height',
    'parcel.heightCm',
  ]);
  const financials = React.useMemo(
    () =>
      resolveDeliveryFinancials({
        shipmentCodAmount: shipmentQuery.data?.codAmount ?? null,
        metadata: shipmentMetadata,
      }),
    [shipmentMetadata, shipmentQuery.data?.codAmount],
  );
  const rawPayerType = financials.payerType;
  const codAmount = financials.goodsCodAmount;
  const receiverTotalAmount =
    rawPayerType === 'RECEIVER' ? financials.totalAmountDue : codAmount;
  const declaredValue =
    readMetadataNumber(shipmentMetadata, [
      'declaredValue',
      'package.declaredValue',
      'parcel.declaredValue',
    ]) ?? 0;
  const orderShippingFee = financials.shippingFee;
  const rawShippingPaymentStatus = String(
    (shipmentMetadata?.shippingPaymentStatus as string | undefined) ??
      ((shipmentMetadata?.payment as Record<string, unknown> | undefined)
        ?.shippingPaymentStatus as string | undefined) ??
      '',
  ).toUpperCase();
  const payerStatusLabel =
    rawPayerType === 'RECEIVER'
      ? 'Người nhận trả cước khi nhận'
      : rawShippingPaymentStatus === 'UNPAID'
        ? 'Người gửi trả (Chờ thanh toán)'
        : 'Người gửi đã thanh toán';
  const dimensionText =
    lengthCm !== null || widthCm !== null || heightCm !== null
      ? `${lengthCm ?? '-'}x${widthCm ?? '-'}x${heightCm ?? '-'} cm`
      : 'Chưa cập nhật';

  const issueReason = readMetadataString(shipmentMetadata, ['issueReason', 'exceptionReason', 'ndrReason', 'ndrCase.issueType']);
  const issueEmployeeName = readMetadataString(shipmentMetadata, ['issueEmployeeName', 'exceptionEmployeeName', 'ndrCase.reportedByName', 'reportedBy']);
  const issueEmployeeCode = readMetadataString(shipmentMetadata, ['issueEmployeeCode', 'exceptionEmployeeCode', 'ndrCase.reportedById', 'reportedById']);
  const issueHubCode = readMetadataString(shipmentMetadata, ['issueHubCode', 'exceptionHubCode', 'ndrCase.reportedHubCode', 'reportedHubCode']);
  const issueNoteFull = readMetadataString(shipmentMetadata, ['issueNote', 'exceptionNote', 'ndrCase.note', 'note']);
  const navigationDestination = React.useMemo(
    () =>
      task
        ? resolveShipmentNavigationDestination({
            taskType: task.taskType,
            metadata: shipmentMetadata,
          })
        : null,
    [shipmentMetadata, task],
  );
  const handleOpenDirections = React.useCallback(async () => {
    await openGoogleMapsDirections(navigationDestination);
  }, [navigationDestination]);

  let displayStatus = toShipmentStatusLabelVi(shipmentQuery.data?.currentStatus);
  if (shipmentQuery.data?.currentStatus === 'EXCEPTION') {
    const reasonText = issueReason ?? 'Không rõ lý do';
    displayStatus = `${displayStatus} (Lý do: ${reasonText})`;
    if (issueEmployeeName || issueEmployeeCode || issueHubCode) {
      displayStatus += `\nNV: ${issueEmployeeName || 'N/A'} (${issueEmployeeCode || 'N/A'}) - Hub: ${issueHubCode || 'N/A'}`;
    } else if (issueNoteFull) {
      displayStatus += `\nGhi chú: ${issueNoteFull}`;
    }
  }

  const handleReloadStatus = React.useCallback(async () => {
    const requests: Array<Promise<unknown>> = [taskQuery.refetch()];

    if (task?.shipmentCode) {
      requests.push(shipmentQuery.refetch());
    }

    await Promise.all(requests);
  }, [shipmentQuery, task?.shipmentCode, taskQuery]);

  const handleContactAction = React.useCallback(
    async (kind: 'call' | 'sms', rawPhone: string | null) => {
      setCallOptionsVisible(false);

      if (!rawPhone) {
        Alert.alert('Không có số điện thoại', 'Đơn hàng chưa có thông tin số liên hệ.');
        return;
      }

      const phone = normalizePhone(rawPhone);
      if (!phone) {
        Alert.alert('Không có số điện thoại', 'Số liên hệ của đơn hàng không hợp lệ.');
        return;
      }

      const targetUrl = kind === 'sms' ? `sms:${phone}` : `tel:${phone}`;

      try {
        await Linking.openURL(targetUrl);
      } catch (error) {
        Alert.alert(
          'Thao tác thất bại',
          error instanceof Error ? error.message : 'Không thể mở liên kết gọi điện.',
        );
      }
    },
    [],
  );

  if (taskQuery.isLoading) {
    return (
      <Screen scroll={false}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={styles.centeredText}>Đang tải chi tiết nhiệm vụ...</Text>
        </View>
      </Screen>
    );
  }

  if (taskQuery.isError) {
    return (
      <Screen scroll={false}>
        <View style={styles.centered}>
          <Text style={styles.errorText}>
            {taskQuery.error instanceof Error
              ? taskQuery.error.message
              : 'Tải chi tiết nhiệm vụ thất bại.'}
          </Text>
          <Pressable onPress={() => void taskQuery.refetch()} style={styles.retryButton}>
            <Text style={styles.retryButtonText}>Thử lại</Text>
          </Pressable>
        </View>
      </Screen>
    );
  }

  if (!task) {
    return (
      <Screen scroll={false}>
        <View style={styles.centered}>
          <Text style={styles.errorText}>Không tìm thấy nhiệm vụ.</Text>
        </View>
      </Screen>
    );
  }

  const hasShipmentCode = Boolean(task.shipmentCode);
  const isPickupTask = task.taskType === 'PICKUP';
  const addressLabel =
    task.taskType === 'PICKUP'
      ? 'Địa chỉ lấy'
      : task.taskType === 'RETURN'
        ? 'Địa chỉ hoàn'
        : 'Địa chỉ giao';
  const taskAddress =
    navigationDestination?.address ?? (isPickupTask ? pickupAddress : deliveryAddress);
  const isReloadingStatus = taskQuery.isRefetching || shipmentQuery.isRefetching;
  const isReturnTask = task.taskType === 'RETURN';
  const isClosedTask = task.status === 'COMPLETED' || task.status === 'CANCELLED';
  const canRunPrimaryAction =
    !isClosedTask &&
    (isPickupTask
      ? canAccessCourierFeature(session?.user, 'scan.pickup')
      : isReturnTask
        ? canAccessCourierFeature(session?.user, 'scan.return-sign')
        : canAccessCourierFeature(session?.user, 'scan.delivery-sign') ||
          canAccessCourierFeature(session?.user, 'scan.delivery'));
  const canReportIssue =
    !isClosedTask && canAccessCourierFeature(session?.user, 'scan.issue');

  return (
    <Screen scroll={false}>
      <View style={styles.layout}>
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <Card style={[styles.heroCard, isExpress24h && styles.expressHeroCard]}>
            {isExpress24h ? (
              <View style={styles.expressPriorityBanner}>
                <Ionicons name="flame" size={15} color={EXPRESS_PRIORITY_COLORS.cardLeftAccent} />
                <Text style={styles.expressPriorityBannerText}>
                  HỎA TỐC 24H • ƯU TIÊN GIAO TRONG NGÀY (NỘI THÀNH)
                </Text>
              </View>
            ) : null}
            <View style={styles.heroTopRow}>
              <View style={styles.heroTitleGroup}>
                <Text style={styles.heroEyebrow}>{toTaskTypeLabelVi(task.taskType)}</Text>
                <Text style={styles.shipmentCodeText}>
                  {task.shipmentCode ?? 'Chưa có mã đơn'}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  void handleReloadStatus();
                }}
                disabled={isReloadingStatus}
                style={[styles.reloadButton, isReloadingStatus && styles.reloadButtonDisabled]}
              >
                {isReloadingStatus ? (
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                ) : (
                  <Ionicons name="refresh-outline" size={14} color={theme.colors.primary} />
                )}
                <Text style={styles.reloadButtonText}>
                  {isReloadingStatus ? 'Reloading...' : 'Reload'}
                </Text>
              </Pressable>
            </View>
            <View style={styles.heroMetaRow}>
              <StatusBadge label={toTaskStatusLabelVi(task.status)} variant="info" />
              <StatusBadge label={displayStatus} variant="neutral" />
            </View>
            {task.note &&
            (task.note.toLowerCase().includes('hẹn') ||
              task.note.toLowerCase().includes('reschedule') ||
              task.note.toLowerCase().includes('giao lại') ||
              task.note.toLowerCase().includes('chatbot')) ? (
              <View style={styles.rescheduleNoticeBanner}>
                <View style={styles.rescheduleNoticeHeader}>
                  <Ionicons name="calendar-outline" size={16} color="#7C3AED" />
                  <Text style={styles.rescheduleNoticeTitle}>KHÁCH HẸN GIAO LẠI (CHATBOT AI)</Text>
                </View>
                <Text style={styles.rescheduleNoticeDesc}>{task.note}</Text>
              </View>
            ) : null}
            <Text style={styles.shipmentText}>Cập nhật {formatDateTime(task.updatedAt)}</Text>
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>Đơn hàng</Text>
            {shipmentQuery.isLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={theme.colors.primary} />
                <Text style={styles.loadingText}>Đang tải thông tin đơn hàng...</Text>
              </View>
            ) : null}

            {shipmentQuery.isError ? (
              <Text style={styles.errorInlineText}>
                {shipmentQuery.error instanceof Error
                  ? shipmentQuery.error.message
                  : 'Không tải được thông tin đơn hàng.'}
              </Text>
            ) : null}

            {!shipmentQuery.isLoading && !shipmentQuery.isError && !shipmentQuery.data ? (
              <View style={styles.loadingRow}>
                <Text style={styles.loadingText}>
                  Chưa có dữ liệu đơn hàng (vui lòng kiểm tra mạng và bấm Reload).
                </Text>
              </View>
            ) : null}

            {!shipmentQuery.isLoading && !shipmentQuery.isError && Boolean(shipmentQuery.data) ? (
              <>
                <View
                  style={[
                    styles.inspectionBanner,
                    { backgroundColor: inspectionBadge.bg, borderColor: inspectionBadge.border },
                  ]}
                >
                  <View style={styles.inspectionBadgeHeader}>
                    <Ionicons name={inspectionBadge.icon} size={18} color={inspectionBadge.color} />
                    <Text style={[styles.inspectionTitle, { color: inspectionBadge.color }]}>
                      {inspectionBadge.title}
                    </Text>
                  </View>
                  <Text style={styles.inspectionDesc}>{inspectionBadge.desc}</Text>
                </View>

                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Loại hàng</Text>
                  <Text style={styles.infoValue}>{itemType}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Dịch vụ</Text>
                  <Text style={[styles.infoValue, isExpress24h && styles.expressServiceValue]}>
                    {serviceTypeLabel}
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>
                    {rawPayerType === 'RECEIVER' ? 'Tổng thu người nhận (COD + Cước)' : 'Thu hộ COD'}
                  </Text>
                  <Text style={styles.infoValueStrong}>{formatCurrency(receiverTotalAmount)}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Thanh toán cước</Text>
                  <Text style={styles.infoValue}>{payerStatusLabel}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Giá trị khai báo</Text>
                  <Text style={styles.infoValue}>{formatCurrency(declaredValue)}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Phí vận chuyển</Text>
                  <Text style={styles.infoValue}>{formatCurrency(orderShippingFee)}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Khối lượng</Text>
                  <Text style={styles.infoValue}>
                    {weightKg !== null ? `${weightKg} kg` : 'N/A'}
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Kích thước</Text>
                  <Text style={styles.infoValue}>{dimensionText}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Người gửi</Text>
                  <Text style={styles.infoValue}>{senderName}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Số điện thoại gửi</Text>
                  <Text style={styles.infoValue}>{senderPhone ?? 'N/A'}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Người nhận</Text>
                  <Text style={styles.infoValue}>{receiverName}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Số điện thoại nhận</Text>
                  <Text style={styles.infoValue}>{receiverPhone ?? 'N/A'}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>{addressLabel}</Text>
                  <Text style={styles.infoValue}>{taskAddress}</Text>
                </View>
                <Pressable
                  onPress={() => {
                    void handleOpenDirections();
                  }}
                  style={({ pressed }) => [
                    styles.directionsButton,
                    !navigationDestination && styles.directionsButtonDisabled,
                    pressed && styles.directionsButtonPressed,
                  ]}
                >
                  <Ionicons name="navigate-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.directionsButtonText}>Chỉ đường</Text>
                </Pressable>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Ghi chú</Text>
                  <Text style={styles.infoValue}>{shipmentNote}</Text>
                </View>
              </>
            ) : null}
          </Card>
        </ScrollView>

        <View style={styles.bottomActionBar}>
          <Pressable
            onPress={() => setCallOptionsVisible(true)}
            style={[styles.actionButton, styles.callActionButton]}
          >
            <Ionicons name="call-outline" size={18} color="#FFFFFF" />
            <Text style={styles.actionButtonText}>gọi</Text>
          </Pressable>

          {canRunPrimaryAction ? (
            <Pressable
              disabled={!hasShipmentCode}
              onPress={() => {
                if (isPickupTask) {
                  navigation.navigate('PickupScan', {
                    taskId: task.id,
                    shipmentCode: task.shipmentCode ?? undefined,
                  });
                  return;
                }

                if (isReturnTask) {
                  navigation.navigate('ReturnRegistration', {
                    shipmentCode: task.shipmentCode ?? undefined,
                  });
                  return;
                }

                navigation.navigate('DeliveryProof', {
                  taskId: task.id,
                  taskCode: task.taskCode,
                  shipmentCode: task.shipmentCode ?? undefined,
                });
              }}
              style={[
                styles.actionButton,
                styles.midActionButton,
                !hasShipmentCode && styles.actionButtonDisabled,
              ]}
            >
              <Ionicons
                name={
                  isPickupTask
                    ? 'cube-outline'
                    : isReturnTask
                      ? 'return-up-back-outline'
                      : 'document-text-outline'
                }
                size={18}
                color="#FFFFFF"
              />
              <Text style={styles.actionButtonText}>
                {isPickupTask ? 'Nhận hàng' : isReturnTask ? 'Ký hoàn' : 'Ký nhận'}
              </Text>
            </Pressable>
          ) : null}

          {canReportIssue ? (
            <Pressable
              disabled={!hasShipmentCode}
              onPress={() =>
                navigation.navigate('TaskIssue', {
                  taskId: task.id,
                  taskCode: task.taskCode,
                  shipmentCode: task.shipmentCode ?? undefined,
                })
              }
              style={[
                styles.actionButton,
                styles.issueActionButton,
                !hasShipmentCode && styles.actionButtonDisabled,
              ]}
            >
              <Ionicons name="alert-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Vấn đề</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Modal
        visible={callOptionsVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCallOptionsVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setCallOptionsVisible(false)}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Thao tác liên hệ</Text>
            <Pressable
              onPress={() => {
                void handleContactAction('call', receiverPhone);
              }}
              style={styles.modalAction}
            >
              <Ionicons name="call-outline" size={18} color={theme.colors.primary} />
              <Text style={styles.modalActionText}>Gọi người nhận</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void handleContactAction('call', senderPhone);
              }}
              style={styles.modalAction}
            >
              <Ionicons name="person-outline" size={18} color={theme.colors.primary} />
              <Text style={styles.modalActionText}>Gọi người gửi</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void handleContactAction('sms', receiverPhone);
              }}
              style={styles.modalAction}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={theme.colors.primary} />
              <Text style={styles.modalActionText}>Nhắn tin người nhận</Text>
            </Pressable>
            <Pressable
              onPress={() => setCallOptionsVisible(false)}
              style={styles.modalCancel}
            >
              <Text style={styles.modalCancelText}>Đóng</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  layout: {
    flex: 1,
  },
  content: {
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.lg,
    paddingBottom: 120,
    gap: theme.spacing.md,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
  },
  centeredText: {
    marginTop: theme.spacing.sm,
    color: theme.colors.textMuted,
  },
  heroCard: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    gap: theme.spacing.sm,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  heroTitleGroup: {
    flex: 1,
    gap: 4,
  },
  heroEyebrow: {
    ...theme.typography.caption.md,
    color: theme.colors.textMuted,
    fontWeight: '700',
  },
  shipmentCodeText: {
    ...theme.typography.title.lg,
    color: theme.colors.primary,
  },
  reloadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: theme.radius.md,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 6,
    minWidth: 92,
    justifyContent: 'center',
  },
  reloadButtonDisabled: {
    opacity: 0.7,
  },
  reloadButtonText: {
    ...theme.typography.caption.md,
    color: theme.colors.primary,
    fontWeight: '700',
  },
  heroMetaRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  shipmentText: {
    ...theme.typography.body.md,
    color: theme.colors.textSecondary,
  },
  sectionTitle: {
    ...theme.typography.subtitle.lg,
    color: theme.colors.textPrimary,
    marginBottom: theme.spacing.sm,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.sm,
  },
  infoLabel: {
    ...theme.typography.caption.md,
    color: theme.colors.textMuted,
    flex: 1,
  },
  infoValue: {
    ...theme.typography.body.sm,
    color: theme.colors.textSecondary,
    flex: 2,
    textAlign: 'right',
  },
  infoValueStrong: {
    ...theme.typography.body.sm,
    color: theme.colors.primary,
    flex: 2,
    fontWeight: '800',
    textAlign: 'right',
  },
  directionsButton: {
    minHeight: 42,
    borderRadius: theme.radius.md,
    backgroundColor: '#2563EB',
    marginBottom: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
  },
  directionsButtonDisabled: {
    opacity: 0.55,
  },
  directionsButtonPressed: {
    opacity: 0.88,
  },
  directionsButtonText: {
    ...theme.typography.caption.md,
    color: '#FFFFFF',
    fontWeight: '800',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  loadingText: {
    ...theme.typography.caption.md,
    color: theme.colors.textMuted,
  },
  bottomActionBar: {
    position: 'absolute',
    left: theme.spacing.lg,
    right: theme.spacing.lg,
    bottom: theme.spacing.lg,
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  actionButton: {
    flex: 1,
    borderRadius: theme.radius.lg,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    ...theme.shadow.md,
  },
  actionButtonText: {
    ...theme.typography.caption.md,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  callActionButton: {
    backgroundColor: '#1D4ED8',
  },
  midActionButton: {
    backgroundColor: '#0F766E',
  },
  issueActionButton: {
    backgroundColor: '#B45309',
  },
  actionButtonDisabled: {
    opacity: 0.45,
  },
  errorText: {
    color: theme.colors.danger,
    textAlign: 'center',
  },
  errorInlineText: {
    ...theme.typography.caption.md,
    color: theme.colors.danger,
    marginBottom: theme.spacing.sm,
  },
  retryButton: {
    marginTop: theme.spacing.md,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(2, 6, 23, 0.5)',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.lg,
    paddingBottom: theme.spacing.xl,
    gap: theme.spacing.sm,
  },
  modalTitle: {
    ...theme.typography.subtitle.lg,
    color: theme.colors.textPrimary,
    marginBottom: theme.spacing.xs,
  },
  modalAction: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingVertical: 12,
    paddingHorizontal: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  modalActionText: {
    ...theme.typography.body.md,
    color: theme.colors.textPrimary,
    fontWeight: '600',
  },
  modalCancel: {
    marginTop: theme.spacing.xs,
    alignItems: 'center',
    paddingVertical: 10,
  },
  modalCancelText: {
    ...theme.typography.body.md,
    color: theme.colors.textMuted,
    fontWeight: '600',
  },
  inspectionBanner: {
    borderWidth: 1,
    borderRadius: theme.radius.md,
    padding: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  inspectionBadgeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  inspectionTitle: {
    ...theme.typography.caption.md,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  inspectionDesc: {
    ...theme.typography.caption.sm,
    color: '#475569',
    lineHeight: 18,
  },
  rescheduleNoticeBanner: {
    backgroundColor: '#FAF5FF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderLeftWidth: 4,
    borderLeftColor: '#7C3AED',
    borderRadius: theme.radius.md,
    padding: theme.spacing.sm,
    marginTop: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
  },
  rescheduleNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  rescheduleNoticeTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#7C3AED',
    letterSpacing: 0.3,
  },
  rescheduleNoticeDesc: {
    fontSize: 12.5,
    color: '#4C1D95',
    lineHeight: 18,
  },
  expressHeroCard: {
    backgroundColor: EXPRESS_PRIORITY_COLORS.cardBackground,
    borderColor: EXPRESS_PRIORITY_COLORS.cardBorder,
    borderWidth: 1.5,
    borderLeftWidth: 4,
    borderLeftColor: EXPRESS_PRIORITY_COLORS.cardLeftAccent,
  },
  expressPriorityBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radius.md,
    backgroundColor: EXPRESS_PRIORITY_COLORS.badgeBackground,
    borderWidth: 1,
    borderColor: EXPRESS_PRIORITY_COLORS.badgeBorder,
    marginBottom: theme.spacing.sm,
  },
  expressPriorityBannerText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '800',
    color: EXPRESS_PRIORITY_COLORS.badgeText,
    letterSpacing: 0.3,
  },
  expressServiceValue: {
    color: EXPRESS_PRIORITY_COLORS.badgeText,
    fontWeight: '800',
  },
});
