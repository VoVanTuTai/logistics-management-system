import React, { useEffect, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import type { MainTabParamList, RootStackParamList } from '../../navigation/types';
import { shipmentApi, type ShipmentResponse } from '../../services/api/shipment.api';
import { authStore, useAuthSession } from '../../store/authStore';
import { colors, shadows, spacing } from '../../theme';
import type { OrderModel, ShipmentStatus } from '../../types';

import { HomeHeader } from './components/HomeHeader';
import { QuickActionsGrid } from './components/QuickActionsGrid';
import { PromoBanner } from './components/PromoBanner';
import { RateCalculatorCard } from './components/RateCalculatorCard';
import { RecentOrdersSection } from './components/RecentOrdersSection';
import { NewsAndHighlightsSection } from './components/NewsAndHighlightsSection';
import { FloatingAiChatModal } from '../../components/FloatingAiChatModal';
import { NotificationModal } from '../../components/NotificationModal';
import { playCustomerNotificationSound } from '../../utils/notificationSound';

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'HomeTab'>,
  NativeStackScreenProps<RootStackParamList>
>;

function mapShipmentToOrderModel(s: ShipmentResponse, targetCategory: 'SENT' | 'RECEIVED' = 'SENT'): OrderModel {
  const meta = (s.metadata as Record<string, any>) || {};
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

  return {
    id: s.id,
    code: s.code,
    category: targetCategory,
    orderType: 'REGULAR',
    sender: {
      name: sender.name || 'Người gửi',
      phone: sender.phone || '',
      addressDetail: senderAddressComposed,
      composedAddress: senderAddressComposed,
      ward: sender.ward,
      district: sender.district,
      province: sender.province,
      hubCode: sender.hubCode,
    },
    receiver: {
      name: receiver.name || 'Người nhận',
      phone: receiver.phone || '',
      addressDetail: receiverAddressComposed,
      composedAddress: receiverAddressComposed,
      ward: receiver.ward,
      district: receiver.district,
      province: receiver.province,
      hubCode: receiver.hubCode,
    },
    itemName: pkg.itemName || pkg.itemType || 'Hàng hóa bưu gửi',
    weightKg: Number(pkg.weightKg) || 0.5,
    declaredValueVnd: Number(pkg.declaredValue) || 0,
    codAmountVnd: Number(meta.codAmount || pkg.codAmount) || 0,
    shippingFeeVnd:
      Number(
        meta.estimatedFee ||
          meta.shippingFee ||
          meta.service?.fee ||
          meta.pricing?.totalFee
      ) || 18000,
    status: (s.currentStatus as ShipmentStatus) || 'CREATED',
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    timeline: [],
    courierId: meta.assignedCourier || meta.assignedCourierId || meta.courierId || meta.courier?.id || undefined,
    metadata: meta,
    courierAssignments: s.courierAssignments,
  };
}

export function HomeScreen({ navigation }: Props): React.JSX.Element {
  const session = useAuthSession();
  const user = session?.user;

  const [recentOrders, setRecentOrders] = useState<OrderModel[]>([]);
  const [receivedShipments, setReceivedShipments] = useState<ShipmentResponse[]>([]);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [showNotifModal, setShowNotifModal] = useState<boolean>(false);

  const fetchRecentShipments = async (showLoading = true) => {
    const token = authStore.getAccessToken();
    const currentUser = authStore.getUser();
    if (!token) return;

    if (showLoading) setLoadingOrders(true);
    try {
      const [sentRes, recRes] = await Promise.allSettled([
        shipmentApi.getShipments(token, { limit: 5, userId: currentUser?.id }),
        shipmentApi.getReceivedShipments(token, { limit: 10, phone: currentUser?.phone }),
      ]);

      if (sentRes.status === 'fulfilled') {
        const rawItems: ShipmentResponse[] = Array.isArray(sentRes.value)
          ? sentRes.value
          : sentRes.value?.items || [];
        setRecentOrders(rawItems.map((s) => mapShipmentToOrderModel(s, 'SENT')));
      }

      if (recRes.status === 'fulfilled') {
        const rawRec: ShipmentResponse[] = Array.isArray(recRes.value)
          ? recRes.value
          : recRes.value?.items || [];
        setReceivedShipments(rawRec);
      }
    } catch {
      setRecentOrders([]);
    } finally {
      setLoadingOrders(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    void authStore.waitForInit().then((loaded) => {
      if (mounted && !loaded && !authStore.getSession()) {
        setIsChatOpen(false);
        navigation.replace('Login');
      }
    });
    return () => {
      mounted = false;
    };
  }, [session, navigation]);

  useEffect(() => {
    fetchRecentShipments(true);
    const interval = setInterval(() => {
      fetchRecentShipments(false);
    }, 15000);

    return () => clearInterval(interval);
  }, [session]);

  useFocusEffect(
    React.useCallback(() => {
      fetchRecentShipments(false);
    }, [session])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchRecentShipments(false);
  };

  const handleOrderClick = (order: OrderModel) => {
    navigation.navigate('OrderDetail', { order });
  };

  const handleCreateOrder = () => {
    navigation.navigate('CreateOrder');
  };

  const handleMyOrders = () => {
    navigation.navigate('OrdersTab');
  };

  const handleTracking = () => {
    navigation.navigate('TrackingTab');
  };

  const handleRateCalculator = () => {
    navigation.navigate('PriceCalculator');
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.primary]}
          />
        }
      >
        {/* A. HEADER & HERO WITH SEARCH CARD */}
        <HomeHeader
          userName={user?.displayName || user?.username || 'Khách hàng'}
          notificationCount={receivedShipments.length}
          onPressNotification={() => {
            playCustomerNotificationSound();
            setShowNotifModal(true);
          }}
          onPressSearch={handleTracking}
          onPressCreateOrder={handleCreateOrder}
          onPressChat={() => setIsChatOpen(true)}
        />

        {/* B. KHU VỰC THAO TÁC NHANH (TÍNH NĂNG) */}
        <QuickActionsGrid
          onPressCreateOrder={handleCreateOrder}
          onPressMyOrders={handleMyOrders}
          onPressTracking={handleTracking}
          onPressRateCalculator={handleRateCalculator}
        />

        {/* C. PROMOTION BANNER CAROUSEL */}
        <PromoBanner onPressPromo={handleCreateOrder} />

        {/* D. TRA CỨU CƯỚC NHANH */}
        <RateCalculatorCard onPressCalculate={handleRateCalculator} />

        {/* E. ĐƠN HÀNG GẦN ĐÂY */}
        <RecentOrdersSection
          recentOrders={recentOrders}
          loading={loadingOrders}
          onSeeAll={handleMyOrders}
          onPressOrder={handleOrderClick}
          onCreateFirstOrder={handleCreateOrder}
        />

        {/* F. TIN TỨC & DỊCH VỤ NỔI BẬT */}
        <NewsAndHighlightsSection onPressCreateOrder={handleCreateOrder} />
      </ScrollView>

      {/* FLOATING LOGISTICS AI CHATBOT CTA BUTTON (SYNC WITH WEB TRACKING) */}
      <View style={styles.floatingContainer}>
        {!isChatOpen && (
          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.floatingTag}
            onPress={() => setIsChatOpen(true)}
          >
            <View style={styles.tagBadge}>
              <MaterialCommunityIcons name="robot" size={12} color="#1D4ED8" />
              <Text style={styles.tagBadgeText}>AI BOT</Text>
            </View>
            <Text style={styles.floatingTagText}>Hỗ trợ tra cứu vận đơn 24/7</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          activeOpacity={0.88}
          style={styles.floatingBtn}
          onPress={() => setIsChatOpen(true)}
        >
          <View style={styles.botIconWrapper}>
            <MaterialCommunityIcons name="robot" size={20} color="#FFFFFF" />
          </View>
          <Text style={styles.floatingBtnText}>Nexus AI Robot</Text>
          <View style={styles.onlineBadge}>
            <View style={styles.onlineDot} />
          </View>
        </TouchableOpacity>
      </View>

      {/* AI CHATBOT POPUP MODAL */}
      <FloatingAiChatModal
        visible={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        onRequireLogin={() => {
          setIsChatOpen(false);
          navigation.replace('Login');
        }}
      />

      {/* NOTIFICATION MODAL (RECEIVED SHIPMENTS & COURIER ALERT) */}
      <NotificationModal
        visible={showNotifModal}
        onClose={() => setShowNotifModal(false)}
        receivedShipments={receivedShipments}
        onSelectShipment={(s) => {
          const ord = mapShipmentToOrderModel(s, 'RECEIVED');
          navigation.navigate('OrderDetail', { order: ord });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingBottom: 95,
  },
  floatingContainer: {
    position: 'absolute',
    bottom: 20,
    right: 16,
    alignItems: 'flex-end',
    gap: 6,
  },
  floatingTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    gap: 6,
    ...shadows.md,
  },
  tagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 3,
  },
  tagBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#1D4ED8',
    letterSpacing: 0.5,
  },
  floatingTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#334155',
  },
  floatingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1D4ED8',
    paddingLeft: 8,
    paddingRight: 16,
    paddingVertical: 8,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    ...shadows.lg,
    position: 'relative',
  },
  botIconWrapper: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  sparkleBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#F59E0B',
    borderRadius: 10,
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkleBadgeText: {
    fontSize: 9,
  },
  floatingBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginLeft: 8,
  },
});
