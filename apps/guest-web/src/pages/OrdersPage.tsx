import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import {
  Package,
  Send,
  Inbox,
  Search,
  RefreshCw,
  PlusCircle,
  Clock,
  Truck,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  Eye,
  Printer,
  Copy,
  Check,
  X,
  XCircle,
  Lock,
  ShieldCheck,
  Building2,
  MapPin,
  Calendar,
  Phone,
  User,
  ExternalLink,
  ArrowRight,
  QrCode,
  FileText,
} from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { shipmentApi, type ShipmentResponse } from '../services/api/shipment.api';
import { resolveHubForAddress } from '../utils/vietnamAdministrativeData';
import { printShippingLabel } from '../utils/shippingLabelService';
import {
  resolveCourierFromShipment,
  formatCourierPhone,
} from '../utils/courierResolver';
import { resolveOrderPayment } from '../utils/shippingPayment';
import { ShippingPaymentModal } from '../components/ShippingPaymentModal';
import qrcode from 'qrcode-generator';

function formatVnd(val?: number): string {
  if (!val || val <= 0) return '0 đ';
  return new Intl.NumberFormat('vi-VN').format(val) + ' đ';
}

function formatDate(val?: string): string {
  if (!val) return 'Vừa xong';
  const d = new Date(val);
  return `${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
}

function isShipmentCancellable(status?: string): boolean {
  if (!status) return false;
  const s = status.toUpperCase();
  return !['DELIVERED', 'COMPLETED', 'RETURN_STARTED', 'RETURN_COMPLETED', 'RETURNED', 'RETURNING', 'CANCELLED', 'DELIVERING', 'OUT_FOR_DELIVERY'].includes(s);
}

interface StatusBadgeInfo {
  label: string;
  bg: string;
  dot: string;
  color: string;
}

function getStatusBadgeDetails(status?: string): StatusBadgeInfo {
  const st = (status || '').toUpperCase();
  switch (st) {
    case 'AWAITING_PAYMENT':
      return {
        label: 'Chờ thanh toán (chưa tạo)',
        bg: 'bg-orange-50 text-orange-800 border-orange-300',
        dot: 'bg-orange-500 animate-pulse',
        color: '#ea580c',
      };
    case 'CREATED':
    case 'UPDATED':
    case 'TASK_ASSIGNED':
    case 'PICKUP_REQUESTED':
    case 'PICKUP_ASSIGNED':
      return {
        label: 'Chờ lấy hàng',
        bg: 'bg-amber-50 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
        color: '#f59e0b',
      };
    case 'PICKED_UP':
    case 'PICKUP_COMPLETED':
    case 'SCAN_PICKUP':
      return {
        label: 'Đã lấy hàng',
        bg: 'bg-blue-50 text-blue-800 border-blue-200',
        dot: 'bg-blue-500',
        color: '#3b82f6',
      };
    case 'IN_TRANSIT':
    case 'SCAN_INBOUND':
    case 'SCAN_OUTBOUND':
    case 'SORTED':
    case 'ARRIVED_HUB':
    case 'ARRIVED_DEST_HUB':
      return {
        label: 'Đang vận chuyển',
        bg: 'bg-indigo-50 text-indigo-800 border-indigo-200',
        dot: 'bg-indigo-500',
        color: '#6366f1',
      };
    case 'DELIVERING':
    case 'OUT_FOR_DELIVERY':
    case 'READY_FOR_DELIVERY':
      return {
        label: 'Đang giao hàng',
        bg: 'bg-sky-50 text-sky-800 border-sky-200',
        dot: 'bg-sky-500',
        color: '#0284c7',
      };
    case 'DELIVERED':
    case 'COMPLETED':
      return {
        label: 'Giao thành công',
        bg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500',
        color: '#10b981',
      };
    case 'DELIVERY_FAILED':
    case 'NDR_CREATED':
      return {
        label: 'Sự cố giao hàng',
        bg: 'bg-rose-50 text-rose-800 border-rose-200',
        dot: 'bg-rose-500',
        color: '#ef4444',
      };
    case 'RETURNED':
    case 'RETURN_STARTED':
    case 'RETURN_COMPLETED':
    case 'RETURNING':
      return {
        label: 'Chuyển hoàn',
        bg: 'bg-purple-50 text-purple-800 border-purple-200',
        dot: 'bg-purple-500',
        color: '#a855f7',
      };
    case 'CANCELLED':
      return {
        label: 'Đã hủy',
        bg: 'bg-slate-100 text-slate-700 border-slate-300',
        dot: 'bg-slate-400',
        color: '#64748b',
      };
    default:
      return {
        label: status || 'Đang xử lý',
        bg: 'bg-slate-50 text-slate-700 border-slate-200',
        dot: 'bg-slate-400',
        color: '#94a3b8',
      };
  }
}

export function OrdersPage(): React.JSX.Element {
  const { phone, token, user } = useAuthStore();
  const navigate = useNavigate();

  const [activeCategory, setActiveCategory] = useState<'SENT' | 'RECEIVED'>('SENT');
  const [pickupTypeFilter, setPickupTypeFilter] = useState<'ALL' | 'PICKUP' | 'DROP_OFF'>('ALL');
  const [sentOrders, setSentOrders] = useState<ShipmentResponse[]>([]);
  const [receivedOrders, setReceivedOrders] = useState<ShipmentResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date>(new Date());

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [timeFilter, setTimeFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedOrderForModal, setSelectedOrderForModal] = useState<ShipmentResponse | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<ShipmentResponse | null>(null);
  const [orderToPay, setOrderToPay] = useState<{
    code: string;
    shippingFee: number;
    codAmount: number;
  } | null>(null);
  const [actionBanner, setActionBanner] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Load orders from backend (synchronized with Customer Mobile)
  const loadShipments = async (showLoading = true) => {
    if (!token) {
      setIsLoading(false);
      return;
    }
    if (showLoading) setIsLoading(true);
    try {
      const [sentRes, recRes] = await Promise.allSettled([
        shipmentApi.getShipments(token, { limit: 100, userId: user?.id }),
        shipmentApi.getReceivedShipments(token, { limit: 100, phone: phone || user?.phone }),
      ]);
      if (sentRes.status === 'fulfilled') {
        setSentOrders(sentRes.value || []);
      }
      if (recRes.status === 'fulfilled') {
        setReceivedOrders(recRes.value || []);
      }
      setLastSyncTime(new Date());
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  // Initial load
  useEffect(() => {
    loadShipments(true);
  }, [token, phone, user?.id]);

  // Real-time live polling every 10 seconds (matching customer-mobile)
  useEffect(() => {
    if (!token) return;
    const interval = setInterval(() => {
      loadShipments(false);
    }, 10000);
    return () => clearInterval(interval);
  }, [token, phone, user?.id]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    loadShipments(false);
  };

  const handleCopy = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  // Unauthenticated Guard Screen
  if (!token || !phone) {
    return (
      <div className="mx-auto flex min-h-[75vh] max-w-lg items-center justify-center px-4 py-8">
        <div className="w-full bg-white p-8 text-center border border-slate-300 shadow-xl space-y-6">
          <div className="mx-auto flex h-16 w-16 items-center justify-center bg-blue-50 text-blue-600 border border-blue-200 shadow-inner">
            <Lock className="h-8 w-8" strokeWidth={1.8} />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Đơn Hàng Của Tôi</h1>
            <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto font-medium">
              Vui lòng đăng nhập tài khoản Nexus để xem toàn bộ danh sách đơn hàng đã tạo, đồng bộ trực tiếp hai chiều với ứng dụng Customer Mobile.
            </p>
          </div>

          <div className="p-4 bg-blue-50/80 border border-blue-200 text-left text-xs space-y-2 text-blue-900 font-medium">
            <div className="flex items-center gap-2 font-bold text-blue-800">
              <ShieldCheck className="h-4 w-4 text-blue-600 shrink-0" />
              <span>Đồng bộ tài khoản Nexus:</span>
            </div>
            <p className="pl-6 text-[11px] text-blue-700 leading-relaxed">
              • Quản lý đồng thời <strong className="font-bold">Đơn đã gửi</strong> (do bạn tạo trên web hoặc app di động) và <strong className="font-bold">Đơn nhận</strong>.
            </p>
            <p className="pl-6 text-[11px] text-blue-700 leading-relaxed">
              • Cập nhật trạng thái thời gian thực từ bưu tá phân tuyến tự động.
            </p>
            <p className="pl-6 text-[11px] text-blue-700 leading-relaxed">
              • In phiếu gửi hàng A6 trực tiếp từ trình duyệt hoặc tra cứu GPS.
            </p>
          </div>

          <button
            onClick={() => navigate('/login')}
            className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 px-6 py-3.5 text-xs font-bold uppercase tracking-wider text-white shadow-md transition"
          >
            Đăng Nhập / Đăng Ký Ngay
            <ChevronRight className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      </div>
    );
  }

  const currentList = activeCategory === 'SENT' ? sentOrders : receivedOrders;

  // KPI Quick Stats
  const stats = {
    total: currentList.length,
    pendingPickup: currentList.filter((s) => {
      const st = (s.currentStatus || '').toUpperCase();
      return ['CREATED', 'UPDATED', 'TASK_ASSIGNED', 'PICKUP_REQUESTED', 'PICKUP_ASSIGNED'].includes(st);
    }).length,
    inTransit: currentList.filter((s) => {
      const st = (s.currentStatus || '').toUpperCase();
      return (
        st === 'IN_TRANSIT' ||
        st === 'SCAN_INBOUND' ||
        st === 'SCAN_OUTBOUND' ||
        st === 'SORTED' ||
        st === 'DELIVERING' ||
        st === 'OUT_FOR_DELIVERY' ||
        st === 'PICKED_UP' ||
        st === 'PICKUP_COMPLETED' ||
        st === 'ARRIVED_HUB' ||
        st === 'ARRIVED_DEST_HUB'
      );
    }).length,
    delivered: currentList.filter((s) => {
      const st = (s.currentStatus || '').toUpperCase();
      return st === 'DELIVERED' || st === 'COMPLETED';
    }).length,
    issues: currentList.filter((s) => {
      const st = (s.currentStatus || '').toUpperCase();
      return (
        st === 'DELIVERY_FAILED' ||
        st === 'NDR_CREATED' ||
        st === 'CANCELLED' ||
        st === 'RETURN_STARTED' ||
        st === 'RETURN_COMPLETED' ||
        st === 'RETURNED' ||
        st === 'RETURNING'
      );
    }).length,
  };

  // Filter Shipments
  const filteredShipments = currentList.filter((s) => {
    const meta = s.metadata || {};
    const service = meta.service || {};

    // 1. Pickup Method Filter
    if (pickupTypeFilter !== 'ALL') {
      const pType = meta.pickupType || service.pickupType || 'PICKUP';
      if (pType !== pickupTypeFilter) return false;
    }

    // 2. Status Filter
    if (statusFilter !== 'ALL') {
      const st = (s.currentStatus || '').toUpperCase();
      if (statusFilter === 'AWAITING_PAYMENT' && st !== 'AWAITING_PAYMENT') return false;
      if (
        statusFilter === 'CREATED' &&
        !['CREATED', 'UPDATED', 'TASK_ASSIGNED', 'PICKUP_REQUESTED', 'PICKUP_ASSIGNED'].includes(st)
      )
        return false;
      if (
        statusFilter === 'PICKUP_COMPLETED' &&
        !['PICKED_UP', 'PICKUP_COMPLETED', 'SCAN_PICKUP', 'ARRIVED_ORIGIN_HUB'].includes(st)
      )
        return false;
      if (
        statusFilter === 'IN_TRANSIT' &&
        !['IN_TRANSIT', 'SCAN_INBOUND', 'SCAN_OUTBOUND', 'SORTED'].includes(st)
      )
        return false;
      if (
        statusFilter === 'ARRIVED_HUB' &&
        !['ARRIVED_HUB', 'ARRIVED_DEST_HUB', 'SCAN_INBOUND'].includes(st)
      )
        return false;
      if (
        statusFilter === 'DELIVERING' &&
        !['DELIVERING', 'OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY'].includes(st)
      )
        return false;
      if (statusFilter === 'DELIVERED' && !['DELIVERED', 'COMPLETED'].includes(st)) return false;
      if (statusFilter === 'DELIVERY_FAILED' && !['DELIVERY_FAILED', 'NDR_CREATED'].includes(st))
        return false;
      if (
        statusFilter === 'RETURNED' &&
        !['RETURNED', 'RETURN_STARTED', 'RETURN_COMPLETED', 'RETURNING'].includes(st)
      )
        return false;
    }

    // 3. Time Filter
    if (timeFilter !== 'ALL' && s.createdAt) {
      const createdTime = new Date(s.createdAt).getTime();
      const now = Date.now();
      const oneDay = 24 * 60 * 60 * 1000;
      if (timeFilter === 'TODAY' && now - createdTime > oneDay) return false;
      if (timeFilter === '7DAYS' && now - createdTime > 7 * oneDay) return false;
      if (timeFilter === '30DAYS' && now - createdTime > 30 * oneDay) return false;
      if (timeFilter === 'THIS_MONTH') {
        const cDate = new Date(s.createdAt);
        const nowDate = new Date();
        if (cDate.getMonth() !== nowDate.getMonth() || cDate.getFullYear() !== nowDate.getFullYear()) {
          return false;
        }
      }
    }

    // 4. Search Query
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const code = (s.code || '').toLowerCase();
      const sName = (meta?.sender?.name || '').toLowerCase();
      const rName = (meta?.receiver?.name || '').toLowerCase();
      const rPhone = (meta?.receiver?.phone || '').toLowerCase();
      const sPhone = (meta?.sender?.phone || '').toLowerCase();
      const addr = (
        meta?.receiver?.address ||
        meta?.receiver?.addressDetail ||
        meta?.receiver?.province ||
        ''
      ).toLowerCase();
      const item = (meta?.package?.itemName || '').toLowerCase();
      const matches =
        code.includes(q) ||
        sName.includes(q) ||
        rName.includes(q) ||
        rPhone.includes(q) ||
        sPhone.includes(q) ||
        addr.includes(q) ||
        item.includes(q);
      if (!matches) return false;
    }

    return true;
  });

  return (
    <div className="space-y-6 pb-12">
      {/* 1. TOP HEADER WITH REAL-TIME CLOUD SYNC INDICATOR */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Quản Lý Đơn Hàng
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200 rounded-full">
              <span className="h-2 w-2 bg-emerald-500 rounded-full animate-pulse" />
              Đồng bộ Live Mobile
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 bg-blue-50 text-blue-700 text-xs font-bold border border-blue-200 rounded-full">
              <User className="h-3 w-3" />
              {phone}
            </span>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Xem toàn bộ đơn hàng đã tạo, tự động đồng bộ dữ liệu thời gian thực với ứng dụng Customer Mobile.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing || isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-bold rounded-lg transition shadow-sm disabled:opacity-50"
            title="Làm mới dữ liệu từ máy chủ"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-blue-600' : ''}`} />
            <span>{isRefreshing ? 'Đang tải...' : 'Làm Mới'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/create')}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold uppercase tracking-wider rounded-lg transition shadow-md"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>Tạo Vận Đơn</span>
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between text-xs font-semibold ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            )}
            <span>{actionBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="p-1 hover:bg-black/5 rounded-lg transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 2. KPI QUICK STATS CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-sm space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 font-bold">
            <span>Tổng Đơn {activeCategory === 'SENT' ? 'Gửi' : 'Nhận'}</span>
            <Package className="h-4 w-4 text-blue-600" />
          </div>
          <p className="text-2xl font-black text-slate-900 font-mono">{stats.total}</p>
          <p className="text-[10px] text-slate-400 font-medium">Toàn bộ bưu gửi</p>
        </div>

        <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-sm space-y-1">
          <div className="flex items-center justify-between text-xs text-amber-600 font-bold">
            <span>Chờ Lấy Hàng</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="text-2xl font-black text-amber-700 font-mono">{stats.pendingPickup}</p>
          <p className="text-[10px] text-amber-500 font-medium">Chờ bưu tá lấy</p>
        </div>

        <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-sm space-y-1">
          <div className="flex items-center justify-between text-xs text-indigo-600 font-bold">
            <span>Đang Vận Chuyển / Giao</span>
            <Truck className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-black text-indigo-700 font-mono">{stats.inTransit}</p>
          <p className="text-[10px] text-indigo-500 font-medium">Đang trên đường</p>
        </div>

        <div className="bg-white p-3.5 border border-slate-200 rounded-xl shadow-sm space-y-1">
          <div className="flex items-center justify-between text-xs text-emerald-600 font-bold">
            <span>Giao Thành Công</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-black text-emerald-700 font-mono">{stats.delivered}</p>
          <p className="text-[10px] text-emerald-500 font-medium">Đã giao tận tay</p>
        </div>
      </div>

      {/* 3. DUAL CATEGORY SWITCHER (SENT vs RECEIVED) */}
      <div className="bg-slate-100 p-1 flex gap-1 border border-slate-300 rounded-xl">
        <button
          type="button"
          onClick={() => setActiveCategory('SENT')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-extrabold rounded-lg transition-all duration-200 ${
            activeCategory === 'SENT'
              ? 'bg-white text-blue-700 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Send className="h-4 w-4" />
          <span>Đơn Đã Gửi (Đã tạo)</span>
          <span
            className={`px-2 py-0.5 text-[11px] font-mono font-bold border rounded-full ${
              activeCategory === 'SENT'
                ? 'bg-blue-100 text-blue-800 border-blue-200'
                : 'bg-slate-200 text-slate-700 border-slate-300'
            }`}
          >
            {sentOrders.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveCategory('RECEIVED')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-extrabold rounded-lg transition-all duration-200 ${
            activeCategory === 'RECEIVED'
              ? 'bg-white text-purple-700 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Inbox className="h-4 w-4" />
          <span>Đơn Nhận Hàng</span>
          <span
            className={`px-2 py-0.5 text-[11px] font-mono font-bold border rounded-full ${
              activeCategory === 'RECEIVED'
                ? 'bg-purple-100 text-purple-800 border-purple-200'
                : 'bg-slate-200 text-slate-700 border-slate-300'
            }`}
          >
            {receivedOrders.length}
          </span>
        </button>
      </div>

      {/* 4. FILTER TOOLBAR: SEARCH + PICKUP METHOD + STATUS + TIME */}
      <div className="bg-white p-3 border border-slate-200 rounded-xl shadow-sm space-y-2.5">
        <div className="flex flex-col md:flex-row gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo mã vận đơn #NEXUS..., tên, SĐT, địa chỉ, tên hàng..."
              className="w-full border border-slate-300 bg-slate-50 pl-10 pr-10 py-2 text-xs font-semibold text-slate-900 placeholder-slate-400 outline-none rounded-lg focus:bg-white focus:border-blue-600 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex gap-2">
            {/* Status Dropdown */}
            <div className="relative flex-1 md:w-48">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none rounded-lg focus:bg-white focus:border-blue-600"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="AWAITING_PAYMENT">Chờ thanh toán (chưa tạo)</option>
                <option value="CREATED">Chờ lấy hàng</option>
                <option value="PICKUP_COMPLETED">Đã lấy hàng</option>
                <option value="IN_TRANSIT">Đang vận chuyển</option>
                <option value="ARRIVED_HUB">Đã đến Hub</option>
                <option value="DELIVERING">Đang giao hàng</option>
                <option value="DELIVERED">Giao thành công</option>
                <option value="DELIVERY_FAILED">Sự cố / NDR</option>
                <option value="RETURNED">Chuyển hoàn</option>
              </select>
            </div>

            {/* Time Dropdown */}
            <div className="relative flex-1 md:w-40">
              <select
                value={timeFilter}
                onChange={(e) => setTimeFilter(e.target.value)}
                className="w-full border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none rounded-lg focus:bg-white focus:border-blue-600"
              >
                <option value="ALL">Tất cả thời gian</option>
                <option value="TODAY">Hôm nay</option>
                <option value="7DAYS">7 ngày qua</option>
                <option value="30DAYS">30 ngày qua</option>
                <option value="THIS_MONTH">Tháng này</option>
              </select>
            </div>
          </div>
        </div>

        {/* Pickup Method Filter Pills */}
        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100 flex-wrap">
          <span className="text-[11px] font-bold text-slate-400 uppercase mr-1">Hình thức:</span>
          <button
            type="button"
            onClick={() => setPickupTypeFilter('ALL')}
            className={`px-2.5 py-1 text-[11px] font-bold transition border rounded-md ${
              pickupTypeFilter === 'ALL'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
          >
            Tất cả
          </button>
          <button
            type="button"
            onClick={() => setPickupTypeFilter('PICKUP')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold transition border rounded-md ${
              pickupTypeFilter === 'PICKUP'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
          >
            <Truck className="h-3 w-3" />
            Lấy hàng tại nhà
          </button>
          <button
            type="button"
            onClick={() => setPickupTypeFilter('DROP_OFF')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold transition border rounded-md ${
              pickupTypeFilter === 'DROP_OFF'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
          >
            <Building2 className="h-3 w-3" />
            Gửi tại bưu cục
          </button>
        </div>
      </div>

      {/* 5. ORDERS LIST / GRID */}
      {isLoading ? (
        <div className="p-16 bg-white border border-slate-200 rounded-xl text-center space-y-3 shadow-sm">
          <RefreshCw className="h-8 w-8 text-blue-600 animate-spin mx-auto" />
          <p className="text-xs font-bold text-slate-700">Đang đồng bộ danh sách đơn hàng từ Nexus Cloud...</p>
          <p className="text-[11px] text-slate-400">Kết nối máy chủ thời gian thực</p>
        </div>
      ) : filteredShipments.length === 0 ? (
        <div className="p-16 bg-white border border-slate-200 rounded-xl text-center space-y-4 shadow-sm">
          <div className="mx-auto w-16 h-16 bg-slate-50 border border-slate-300 rounded-xl flex items-center justify-center text-slate-400 shadow-inner">
            <Package className="h-8 w-8" strokeWidth={1.75} />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-extrabold text-slate-800">
              {activeCategory === 'SENT' ? 'Chưa có đơn hàng gửi nào phù hợp.' : 'Chưa có đơn hàng nào gửi tới bạn.'}
            </p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto font-medium leading-relaxed">
              {searchQuery || statusFilter !== 'ALL' || timeFilter !== 'ALL' || pickupTypeFilter !== 'ALL'
                ? 'Thử thay đổi hoặc xóa bộ lọc trạng thái, hình thức gửi hoặc từ khóa tìm kiếm.'
                : activeCategory === 'SENT'
                ? 'Bắt đầu tạo vận đơn bưu gửi đầu tiên để trải nghiệm dịch vụ phân tuyến thông minh Nexus.'
                : 'Khi shop gửi hàng với số điện thoại của bạn, đơn sẽ tự động xuất hiện tại đây.'}
            </p>
          </div>
          {activeCategory === 'SENT' && (
            <button
              onClick={() => navigate('/create')}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-md transition inline-flex items-center gap-1.5"
            >
              <PlusCircle className="h-4 w-4" />
              Tạo Vận Đơn Mới
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredShipments.map((s) => {
            const badge = getStatusBadgeDetails(s.currentStatus);
            const meta = s.metadata || {};
            const sender = meta.sender || {};
            const receiver = meta.receiver || {};
            const pkg = meta.package || {};
            const service = meta.service || {};

            const weight = pkg.weightKg || meta.weightKg || 1;
            const pay = resolveOrderPayment(
              meta,
              Number(meta.shippingFee || meta.estimatedFee || 18000),
              Number(meta.codAmount || pkg.codAmount || 0),
            );
            const cod = pay.codAmount;
            const shippingFee = pay.shippingFee;
            const isUnpaidSenderOrder =
              activeCategory === 'SENT' &&
              pay.payerType === 'SENDER' &&
              pay.shippingPaymentStatus === 'UNPAID' &&
              s.currentStatus !== 'CANCELLED';

            const pickupType = meta.pickupType || service.pickupType || 'PICKUP';
            const isDropOff = pickupType === 'DROP_OFF';

            const senderComposed =
              sender.address ||
              [sender.addressDetail, sender.ward, sender.district, sender.province].filter(Boolean).join(', ') ||
              'Bưu cục tiếp nhận';

            const receiverComposed =
              receiver.address ||
              [receiver.addressDetail, receiver.ward, receiver.district, receiver.province].filter(Boolean).join(', ') ||
              'Địa chỉ người nhận';

            return (
              <div
                key={s.id || s.code}
                className="bg-white p-4 border border-slate-200 rounded-xl shadow-sm hover:border-blue-500 hover:shadow-md transition-all duration-200 flex flex-col justify-between space-y-3.5"
              >
                {/* Header: Code + Badges */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-black text-blue-900 bg-blue-50 px-2 py-1 border border-blue-200 rounded-md">
                        #{s.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(s.code)}
                        className="p-1 text-slate-400 hover:text-blue-600 rounded-md transition"
                        title="Sao chép mã"
                      >
                        {copiedCode === s.code ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {/* Pickup Method Badge */}
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 inline-flex items-center gap-1 border rounded-full ${
                          isDropOff
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {isDropOff ? (
                          <>
                            <Building2 className="h-3 w-3" /> Gửi bưu cục
                          </>
                        ) : (
                          <>
                            <Truck className="h-3 w-3" /> Lấy tại nhà
                          </>
                        )}
                      </span>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 text-[10px] font-extrabold px-2.5 py-1 border rounded-full ${badge.bg}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${badge.dot}`} />
                      {badge.label}
                    </span>
                  </div>

                  {/* Route Block: Sender -> Receiver */}
                  <div className="bg-slate-50 p-2.5 border border-slate-200 rounded-lg text-xs space-y-2">
                    <div className="flex items-start gap-2">
                      <div className="h-2 w-2 bg-blue-500 rounded-full shrink-0 mt-1" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-400 uppercase font-bold">Gửi từ:</span>
                          <span className="font-bold text-slate-800 truncate">{sender.name || 'Người gửi'}</span>
                          {sender.phone && (
                            <span className="text-slate-500 text-[11px] font-mono">({sender.phone})</span>
                          )}
                        </div>
                        <p className="text-slate-600 text-[11px] leading-tight line-clamp-1 mt-0.5">
                          {senderComposed}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <div className="h-2 w-2 bg-emerald-500 rounded-full shrink-0 mt-1" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-400 uppercase font-bold">Giao đến:</span>
                          <span className="font-bold text-slate-800 truncate">{receiver.name || 'Người nhận'}</span>
                          {receiver.phone && (
                            <span className="text-slate-500 text-[11px] font-mono">({receiver.phone})</span>
                          )}
                        </div>
                        <p className="text-slate-600 text-[11px] leading-tight line-clamp-1 mt-0.5">
                          {receiverComposed}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Info Chips: Weight, COD, Shipping Fee / Receiver Payment */}
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-[9px] font-bold text-slate-400 uppercase block">Khối lượng</span>
                      <span className="font-bold text-slate-800 font-mono text-[11px]">{weight} kg</span>
                    </div>
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-[9px] font-bold text-slate-400 uppercase block">Thu Hộ COD</span>
                      <span className="font-bold text-blue-700 font-mono text-[11px]">{formatVnd(cod)}</span>
                    </div>
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="text-[9px] font-bold text-slate-400 uppercase block">
                        {activeCategory === 'RECEIVED' ? 'Cần Trả Shipper' : 'Cước Phí'}
                      </span>
                      <span className="font-bold text-slate-800 font-mono text-[11px] block">
                        {activeCategory === 'RECEIVED'
                          ? (pay.receiverPayableAmount > 0 ? formatVnd(pay.receiverPayableAmount) : '0 đ (Không thu)')
                          : formatVnd(shippingFee)}
                      </span>
                      <span className={`text-[9px] font-bold block mt-0.5 ${
                        pay.payerType === 'RECEIVER'
                          ? 'text-amber-700'
                          : pay.shippingPaymentStatus === 'PAID'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }`}>
                        {pay.payerType === 'RECEIVER'
                          ? 'Người nhận trả'
                          : pay.shippingPaymentStatus === 'PAID'
                            ? 'Người gửi đã trả'
                            : 'Chờ thanh toán'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs gap-2 flex-wrap">
                  <span className="text-[10px] text-slate-400 font-mono">
                    {s.createdAt ? formatDate(s.createdAt) : ''}
                  </span>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {/* THANH TOÁN CƯỚC VIETQR */}
                    {isUnpaidSenderOrder && (
                      <button
                        type="button"
                        onClick={() =>
                          setOrderToPay({
                            code: s.code,
                            shippingFee,
                            codAmount: cod,
                          })
                        }
                        className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 transition shadow-xs"
                        title="Thanh toán cước vận chuyển qua VietQR"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        <span>Thanh toán VietQR</span>
                      </button>
                    )}

                    {/* HỦY ĐƠN */}
                    {activeCategory === 'SENT' && isShipmentCancellable(s.currentStatus) && (
                      <button
                        type="button"
                        onClick={() => setOrderToCancel(s)}
                        className="px-2.5 py-1.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-lg flex items-center gap-1 transition shadow-xs"
                        title="Hủy đơn hàng này"
                      >
                        <XCircle className="h-3.5 w-3.5 text-rose-600" />
                        <span>Hủy đơn</span>
                      </button>
                    )}

                    {/* IN VẬN ĐƠN CHUẨN — Chỉ cho in sau khi đơn đã được thanh toán & tạo chính thức */}
                    {String(s.currentStatus || '').toUpperCase() !== 'AWAITING_PAYMENT' && (
                      <button
                        type="button"
                        onClick={() => printShippingLabel(s)}
                        className="px-2.5 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-lg flex items-center gap-1 transition"
                        title="In phiếu gửi hàng chuẩn"
                      >
                        <Printer className="h-3.5 w-3.5 text-slate-600" />
                        <span>In đơn</span>
                      </button>
                    )}

                    {/* CHI TIẾT */}
                    <button
                      type="button"
                      onClick={() => setSelectedOrderForModal(s)}
                      className="px-2.5 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-lg flex items-center gap-1 transition"
                    >
                      <Eye className="h-3.5 w-3.5 text-slate-600" />
                      <span>Chi tiết</span>
                    </button>

                    {/* HÀNH TRÌNH TRA CỨU */}
                    {String(s.currentStatus || '').toUpperCase() !== 'AWAITING_PAYMENT' && (
                      <RouterLink
                        to={`/?track=${encodeURIComponent(s.code)}`}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 shadow-sm transition"
                      >
                        <span>Hành trình</span>
                        <ChevronRight className="h-3 w-3" />
                      </RouterLink>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 6. ORDER DETAIL MODAL */}
      {selectedOrderForModal && (
        <OrderDetailModal
          shipment={selectedOrderForModal}
          isReceiver={activeCategory === 'RECEIVED'}
          canCancel={activeCategory === 'SENT' && isShipmentCancellable(selectedOrderForModal.currentStatus)}
          onClose={() => setSelectedOrderForModal(null)}
          onCancel={(order) => setOrderToCancel(order)}
          onPayShipping={(order, shippingFee, codAmount) =>
            setOrderToPay({
              code: order.code,
              shippingFee,
              codAmount,
            })
          }
          onTrack={(code) => {
            setSelectedOrderForModal(null);
            navigate(`/?track=${encodeURIComponent(code)}`);
          }}
          onPrint={(order) => printShippingLabel(order)}
        />
      )}

      {/* 6B. VIETQR SHIPPING PAYMENT MODAL */}
      {orderToPay && (
        <ShippingPaymentModal
          isOpen={true}
          orderCode={orderToPay.code}
          shippingFee={orderToPay.shippingFee}
          codAmount={orderToPay.codAmount}
          accessToken={token}
          onClose={() => setOrderToPay(null)}
          onPaymentConfirmed={(updated) => {
            setActionBanner({
              type: 'success',
              message: `Đã tự động nhận tiền cước VietQR — đơn #${orderToPay.code} đã được tạo thành công!`,
            });
            if (updated && selectedOrderForModal?.code === updated.code) {
              setSelectedOrderForModal(updated);
            }
            loadShipments(false);
          }}
        />
      )}

      {/* 7. CANCEL ORDER CONFIRMATION MODAL */}
      {orderToCancel && (
        <CancelOrderModal
          shipment={orderToCancel}
          onClose={() => setOrderToCancel(null)}
          onSuccess={(updated) => {
            setOrderToCancel(null);
            if (selectedOrderForModal?.code === updated.code) {
              setSelectedOrderForModal(null);
            }
            setActionBanner({
              type: 'success',
              message: `Đơn hàng #${updated.code} đã được hủy thành công. Bưu tá phụ trách đã dừng lấy hàng.`,
            });
            loadShipments(false);
          }}
        />
      )}
    </div>
  );
}

// ==========================================
// ORDER DETAIL MODAL
// ==========================================
function OrderDetailModal({
  shipment: initialShipment,
  isReceiver = false,
  canCancel = false,
  onClose,
  onCancel,
  onPayShipping,
  onTrack,
  onPrint,
}: {
  shipment: ShipmentResponse;
  isReceiver?: boolean;
  canCancel?: boolean;
  onClose: () => void;
  onCancel?: (shipment: ShipmentResponse) => void;
  onPayShipping?: (shipment: ShipmentResponse, shippingFee: number, codAmount: number) => void;
  onTrack: (code: string) => void;
  onPrint: (shipment: ShipmentResponse) => void;
}) {
  const [shipment, setShipment] = useState(initialShipment);
  const { token } = useAuthStore();
  useEffect(() => {
    let active = true;
    let inFlight = false;
    setShipment(initialShipment);
    const refresh = async () => {
      if (!token || inFlight) return;
      inFlight = true;
      try {
        const updated = await shipmentApi.getShipmentByCode(token, initialShipment.code);
        if (active) setShipment(updated);
      } catch {
        if (active) setShipment((current) => ({ ...current, courierAssignments: { status: 'UNAVAILABLE', pickup: null, delivery: null } }));
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 15000);
    return () => { active = false; clearInterval(interval); };
  }, [initialShipment, token]);
  const [copied, setCopied] = useState(false);
  const [receiptStatus, setReceiptStatus] = useState<'UNCONFIRMED' | 'CONFIRMED' | 'REPORTED_NOT_RECEIVED'>('UNCONFIRMED');
  const meta = shipment.metadata || {};
  const sender = meta.sender || {};
  const receiver = meta.receiver || {};
  const pkg = meta.package || {};
  const service = meta.service || {};
  const badge = getStatusBadgeDetails(shipment.currentStatus);

  const courierResolution = resolveCourierFromShipment(shipment.currentStatus, meta, shipment.courierAssignments);
  const courier = courierResolution.courier;
  const activeOrFallbackCourier = courier || { name: 'Bưu tá phụ trách', phone: '' };

  const qrDataUrl = useMemo(() => {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(`${window.location.origin}/?track=${encodeURIComponent(shipment.code)}`);
      qr.make();
      return qr.createDataURL(4, 8);
    } catch {
      return '';
    }
  }, [shipment.code]);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(shipment.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const pickupType = meta.pickupType || service.pickupType || 'PICKUP';
  const isDropOff = pickupType === 'DROP_OFF';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-2xl bg-white shadow-2xl border-2 border-slate-900 rounded-2xl overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-200">
        {/* Modal Header */}
        <div className="bg-slate-900 p-5 text-white flex items-center justify-between border-b border-slate-800 rounded-t-2xl">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Package className="h-5 w-5 text-blue-400" />
              <span className="text-xs uppercase tracking-widest text-blue-300 font-black">
                Chi Tiết Vận Đơn Nexus
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xl font-black font-mono tracking-tight text-white">
                #{shipment.code}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="p-1 text-slate-300 hover:text-white bg-white/10 rounded-md transition"
                title="Sao chép mã vận đơn"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 text-xs font-black px-3 py-1 border rounded-full ${badge.bg}`}>
              <span className={`h-2 w-2 rounded-full ${badge.dot}`} />
              {badge.label}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 rounded-lg transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto text-xs">
          {/* Quick Hub Routing & QR Banner */}
          <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-xl flex items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase text-blue-800 bg-blue-100 px-2 py-0.5 border border-blue-200 rounded-full">
                  {isDropOff ? 'Gửi hàng tại bưu cục' : 'Lấy hàng tận nơi'}
                </span>
                <span className="text-[11px] text-slate-500 font-medium">
                  Tạo lúc: {formatDate(shipment.createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono font-black text-sm text-slate-800">
                <span className="px-2 py-0.5 bg-white border border-slate-300 rounded-md">
                  {sender.hubCode ||
                    meta.senderHubCode ||
                    (sender.province && sender.ward
                      ? resolveHubForAddress(sender.province, sender.ward, sender.district).hubCode
                      : 'HUB-HCM-001')}
                </span>
                <ArrowRight className="h-4 w-4 text-blue-600" />
                <span className="px-2 py-0.5 bg-white border border-slate-300 rounded-md">
                  {receiver.hubCode ||
                    meta.receiverHubCode ||
                    (receiver.province && receiver.ward
                      ? resolveHubForAddress(receiver.province, receiver.ward, receiver.district).hubCode
                      : 'HUB-HN-001')}
                </span>
              </div>
            </div>

            {qrDataUrl && (
              <div className="text-center shrink-0">
                <img src={qrDataUrl} alt="QR Code" className="w-16 h-16 border border-slate-300 bg-white p-0.5 rounded-lg" />
                <span className="text-[9px] text-slate-400 font-mono block mt-0.5">Quét tra cứu</span>
              </div>
            )}
          </div>

          {/* Sender and Receiver Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Sender */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <div className="flex items-center gap-1.5 text-blue-700 font-extrabold uppercase text-[11px]">
                <MapPin className="h-3.5 w-3.5" />
                Thông Tin Người Gửi
              </div>
              <div className="space-y-1">
                <p className="font-bold text-slate-900 text-sm">{sender.name || 'Người gửi'}</p>
                <p className="text-slate-600 font-medium font-mono">{sender.phone || 'SĐT: N/A'}</p>
                <p className="text-slate-700 leading-relaxed">
                  {sender.address ||
                    [sender.addressDetail, sender.ward, sender.district, sender.province].filter(Boolean).join(', ') ||
                    'Chưa có địa chỉ chi tiết'}
                </p>
                {sender.hubCode && (
                  <p className="text-[11px] text-blue-600 font-semibold pt-1">
                    Bưu cục phụ trách: {sender.hubCode}
                  </p>
                )}
              </div>
            </div>

            {/* Receiver */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <div className="flex items-center gap-1.5 text-emerald-700 font-extrabold uppercase text-[11px]">
                <MapPin className="h-3.5 w-3.5" />
                Thông Tin Người Nhận
              </div>
              <div className="space-y-1">
                <p className="font-bold text-slate-900 text-sm">{receiver.name || 'Người nhận'}</p>
                <p className="text-slate-600 font-medium font-mono">{receiver.phone || 'SĐT: N/A'}</p>
                <p className="text-slate-700 leading-relaxed">
                  {receiver.address ||
                    [receiver.addressDetail, receiver.ward, receiver.district, receiver.province].filter(Boolean).join(', ') ||
                    'Chưa có địa chỉ chi tiết'}
                </p>
                {receiver.hubCode && (
                  <p className="text-[11px] text-emerald-600 font-semibold pt-1">
                    Bưu cục phát: {receiver.hubCode}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Courier / In-Transit Info Card */}
          {courierResolution.isInTransit || courierResolution.isUnassigned ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center bg-blue-100 text-blue-700 font-bold rounded-xl shadow-sm shrink-0">
                <Truck className="h-5 w-5" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-slate-900 text-sm">{courierResolution.cardTitle}</span>
                  <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-bold border border-blue-200 rounded-full">
                    {courierResolution.badgeLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {courierResolution.statusDescription}
                </p>
                <p className="text-[11px] text-blue-700 font-semibold pt-0.5">
                  {courierResolution.isInTransit ? 'Bưu cục kế tiếp' : 'Bưu cục phụ trách'}: {courierResolution.hubLabel}
                </p>
              </div>
            </div>
          ) : courier ? (
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center bg-blue-600 text-white font-bold rounded-xl shadow-md">
                  <Truck className="h-5 w-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900 text-sm">{courier.name}</span>
                    <span
                      className="px-2 py-0.5 text-[10px] font-bold border rounded-full"
                      style={{
                        backgroundColor: courierResolution.badgeBg,
                        color: courierResolution.badgeTextColor,
                        borderColor: courierResolution.badgeBorder,
                      }}
                    >
                      {courierResolution.badgeLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium">
                    {courierResolution.hubLabel} • {courierResolution.isPickup ? 'Bưu cục nhận gửi' : 'Tuyến phát trọng điểm'}
                  </p>
                  <p className="text-xs font-mono font-bold text-blue-700">
                    {courier.phone ? formatCourierPhone(courier.phone) : 'Chưa có số liên hệ'}
                  </p>
                  <p className="text-xs text-slate-600">{courierResolution.statusDescription}</p>
                </div>
              </div>

              {courier.phone && <div className="flex items-center gap-2 self-end sm:self-center">
                <a
                  href={`tel:${courier.phone}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg shadow-sm transition"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>Gọi bưu tá</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(courier.phone);
                    alert(`Đã sao chép SĐT bưu tá: ${courier.phone}`);
                  }}
                  className="p-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 rounded-lg transition"
                  title="Sao chép SĐT bưu tá"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>}
            </div>
          ) : null}

          {/* Receiver Confirmation Section */}
          {isReceiver ? (
            <div className="p-4 bg-white border border-slate-300 rounded-xl shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {receiptStatus === 'CONFIRMED' ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : receiptStatus === 'REPORTED_NOT_RECEIVED' ? (
                    <AlertTriangle className="h-5 w-5 text-rose-600" />
                  ) : (
                    <Package className="h-5 w-5 text-blue-600" />
                  )}
                  <span className="text-xs font-extrabold uppercase tracking-wide text-slate-800">
                    {receiptStatus === 'CONFIRMED'
                      ? 'Đã xác nhận nhận hàng'
                      : receiptStatus === 'REPORTED_NOT_RECEIVED'
                      ? 'Báo cáo: Chưa nhận được hàng'
                      : 'Bạn đã nhận được hàng chưa?'}
                  </span>
                </div>

                {receiptStatus === 'CONFIRMED' && (
                  <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase border border-emerald-200 rounded-full">
                    Đã nhận an toàn
                  </span>
                )}
                {receiptStatus === 'REPORTED_NOT_RECEIVED' && (
                  <span className="px-2.5 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-black uppercase border border-rose-200 rounded-full">
                    Đang rà soát
                  </span>
                )}
              </div>

              {receiptStatus === 'CONFIRMED' ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>Bạn đã xác nhận nhận hàng nguyên vẹn thành công. Cảm ơn bạn đã lựa chọn Nexus Logistics!</span>
                </div>
              ) : receiptStatus === 'REPORTED_NOT_RECEIVED' ? (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-900 text-xs rounded-lg space-y-1.5">
                  <div className="font-semibold flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                    <span>Nexus đã ghi nhận phản ánh của bạn. Bưu cục phát sẽ trực tiếp đối soát hành trình với bưu tá {activeOrFallbackCourier.name}.</span>
                  </div>
                  {activeOrFallbackCourier.phone && <a
                    href={`tel:${activeOrFallbackCourier.phone}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 underline"
                  >
                    <Phone className="h-3 w-3" />
                    Bấm để gọi ngay cho shipper: {activeOrFallbackCourier.phone}
                  </a>}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Xác nhận nhận hàng giúp bảo vệ quyền lợi bưu chính và làm căn cứ giải quyết tức thì nếu có phát sinh thất lạc:
                  </p>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setReceiptStatus('CONFIRMED')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg shadow-sm transition"
                    >
                      <Check className="h-4 w-4" />
                      <span>Tôi đã nhận hàng</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptStatus('REPORTED_NOT_RECEIVED')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs rounded-lg transition"
                    >
                      <AlertTriangle className="h-4 w-4 text-rose-600" />
                      <span>Chưa nhận được</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* Package & Billing Summary */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="text-[11px] font-extrabold uppercase text-slate-700">
                {isReceiver ? 'Chi Tiết Kiện Hàng & Thanh Toán Nhận Hàng' : 'Chi Tiết Kiện Hàng & Cước Phí'}
              </span>
              <span className="font-mono text-slate-500 font-bold">
                {pkg.itemName || 'Hàng hóa thông thường'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Khối lượng</span>
                <span className="font-mono font-bold text-slate-800 text-xs">
                  {pkg.weightKg || meta.weightKg || 1} kg
                </span>
              </div>
              <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Dịch vụ</span>
                <span className="font-bold text-slate-800 text-xs uppercase">
                  {service.type || 'STANDARD'}
                </span>
              </div>
            {(() => {
              const pay = resolveOrderPayment(
                meta,
                Number(meta.shippingFee || meta.estimatedFee || 18000),
                Number(meta.codAmount || pkg.codAmount || 0),
              );

              return (
                <>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Thu hộ COD</span>
                    <span className="font-mono font-black text-blue-700 text-xs">
                      {formatVnd(pay.codAmount)}
                    </span>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Cước vận chuyển</span>
                    <span className="font-mono font-black text-slate-800 text-xs block">
                      {isReceiver && pay.payerType === 'SENDER'
                        ? 'Người gửi trả'
                        : formatVnd(pay.shippingFee)}
                    </span>
                    <span className={`text-[10px] font-bold block mt-0.5 ${
                      pay.payerType === 'RECEIVER'
                        ? 'text-amber-700'
                        : pay.shippingPaymentStatus === 'PAID'
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                    }`}>
                      {pay.payerType === 'RECEIVER'
                        ? 'Người nhận trả khi nhận'
                        : pay.shippingPaymentStatus === 'PAID'
                          ? 'Người gửi đã thanh toán'
                          : 'Chờ người gửi thanh toán'}
                    </span>
                  </div>
                </>
              );
            })()}
            </div>

            {(() => {
              const pay = resolveOrderPayment(
                meta,
                Number(meta.shippingFee || meta.estimatedFee || 18000),
                Number(meta.codAmount || pkg.codAmount || 0),
              );
              const isUnpaidSender =
                !isReceiver &&
                pay.payerType === 'SENDER' &&
                pay.shippingPaymentStatus === 'UNPAID' &&
                shipment.currentStatus !== 'CANCELLED';

              return (
                <>
                  {isUnpaidSender && onPayShipping && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-3 flex-wrap">
                      <div>
                        <span className="text-[10px] font-extrabold uppercase text-amber-800 block">
                          Chờ người gửi thanh toán cước ({formatVnd(pay.shippingFee)})
                        </span>
                        <span className="text-[11px] text-amber-900">
                          Quét mã VietQR để hoàn tất thanh toán cước trực tuyến ngay.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPayShipping(shipment, pay.shippingFee, pay.codAmount)}
                        className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-lg text-xs font-extrabold shadow-xs transition"
                      >
                        <QrCode className="h-4 w-4" />
                        <span>Thanh toán VietQR</span>
                      </button>
                    </div>
                  )}

                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-blue-900 block">
                        Tổng Tiền Người Nhận Thanh Toán Cho Shipper
                      </span>
                      <span className="text-base font-black text-blue-700 font-mono">
                        {pay.receiverPayableAmount > 0
                          ? formatVnd(pay.receiverPayableAmount)
                          : '0 đ (Không thu tiền)'}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-600 max-w-[220px] text-right leading-tight">
                      {pay.payerType === 'RECEIVER'
                        ? `Bao gồm COD (${formatVnd(pay.codAmount)}) + Cước vận chuyển (${formatVnd(pay.shippingFee)}).`
                        : pay.codAmount > 0
                          ? `Chỉ thu hộ tiền hàng COD (${formatVnd(pay.codAmount)}), người gửi chịu cước ship.`
                          : 'Người gửi thanh toán cước và không thu hộ COD.'}
                    </span>
                  </div>
                </>
              );
            })()}

            {(meta.deliveryNote || meta.notes) && (
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-[11px]">
                <strong>Ghi chú giao hàng:</strong> {meta.deliveryNote || meta.notes}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-50 p-4 border-t border-slate-200 rounded-b-2xl flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPrint(shipment)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-bold text-xs rounded-lg transition shadow-xs"
            >
              <Printer className="h-4 w-4 text-slate-600" />
              <span>In Phiếu Gửi Hàng</span>
            </button>

            {canCancel && onCancel && (
              <button
                type="button"
                onClick={() => onCancel(shipment)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-bold text-xs rounded-lg transition shadow-xs"
              >
                <XCircle className="h-4 w-4 text-rose-600" />
                <span>Hủy Đơn Hàng</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-xs rounded-lg transition"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => onTrack(shipment.code)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider rounded-lg transition shadow-md"
            >
              <span>Xem Lộ Trình GPS</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// CANCEL ORDER CONFIRMATION MODAL
// ==========================================
function CancelOrderModal({
  shipment,
  onClose,
  onSuccess,
}: {
  shipment: ShipmentResponse;
  onClose: () => void;
  onSuccess: (updated: ShipmentResponse) => void;
}) {
  const { token } = useAuthStore();
  const [reasonOption, setReasonOption] = useState('Đổi ý, không muốn gửi hàng nữa');
  const [customReason, setCustomReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reasons = [
    'Đổi ý, không muốn gửi hàng nữa',
    'Sai thông tin người nhận hoặc địa chỉ giao hàng',
    'Cần thay đổi khối lượng / kích thước kiện hàng',
    'Thời gian bưu tá đến lấy không phù hợp',
    'Khác (nhập chi tiết bên dưới)',
  ];

  const handleConfirm = async () => {
    if (!token) {
      setErrorMsg('Vui lòng đăng nhập lại để thực hiện thao tác này.');
      return;
    }
    const finalReason =
      reasonOption === 'Khác (nhập chi tiết bên dưới)'
        ? customReason.trim() || 'Khách hàng yêu cầu hủy đơn'
        : customReason.trim()
          ? `${reasonOption} (${customReason.trim()})`
          : reasonOption;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await shipmentApi.cancelShipment(token, shipment.code, finalReason);
      onSuccess(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể hủy đơn hàng lúc này. Vui lòng thử lại sau.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-rose-600 to-rose-700 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white/20 rounded-xl">
              <XCircle className="h-5 w-5 text-white" />
            </div>
            <div>
              <h3 className="font-extrabold text-base leading-tight">Xác Nhận Hủy Đơn Hàng</h3>
              <p className="text-xs text-rose-100 font-mono mt-0.5">#{shipment.code}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 hover:bg-white/20 rounded-lg transition text-white/80 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* Policy Box */}
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-amber-900">
              <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0" />
              <span>Chính sách Hủy Vận đơn Nexus:</span>
            </div>
            <p className="text-[11px] text-amber-800 leading-relaxed pl-5">
              Kiện hàng chưa bàn giao cho Shipper, quý khách được <strong className="font-extrabold text-emerald-700">HỦY MIỄN PHÍ 100% (0 VNĐ)</strong>. Bưu tá phụ trách sẽ nhận lệnh dừng lấy hàng tức thì.
            </p>
          </div>

          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 font-semibold rounded-xl flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Reason Select */}
          <div className="space-y-2">
            <label className="font-extrabold text-slate-800 uppercase tracking-wide text-[11px]">
              Vui lòng chọn lý do hủy đơn:
            </label>
            <div className="space-y-1.5">
              {reasons.map((r) => (
                <label
                  key={r}
                  className={`flex items-center gap-2.5 p-2.5 border rounded-xl cursor-pointer transition text-xs ${
                    reasonOption === r
                      ? 'border-rose-500 bg-rose-50/60 font-bold text-rose-900 shadow-xs'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="cancelReason"
                    value={r}
                    checked={reasonOption === r}
                    onChange={() => setReasonOption(r)}
                    className="h-4 w-4 text-rose-600 focus:ring-rose-500"
                  />
                  <span>{r}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Optional notes */}
          <div className="space-y-1">
            <label className="font-bold text-slate-700 text-[11px]">
              Ghi chú bổ sung (tùy chọn):
            </label>
            <textarea
              rows={2}
              value={customReason}
              onChange={(e) => setCustomReason(e.target.value)}
              placeholder="Nhập thêm chi tiết nếu cần..."
              className="w-full p-2.5 border border-slate-300 rounded-xl focus:border-rose-500 focus:ring-1 focus:ring-rose-500 text-xs text-slate-800 placeholder-slate-400"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="bg-slate-50 p-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-xs rounded-xl transition"
          >
            Giữ lại đơn
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-md transition disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Đang xử lý hủy...</span>
              </>
            ) : (
              <>
                <XCircle className="h-4 w-4" />
                <span>Xác nhận Hủy Đơn</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
