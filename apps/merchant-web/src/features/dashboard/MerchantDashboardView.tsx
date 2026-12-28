import React from 'react';
import type {
  HubLocationOption,
  MerchantProfile,
  MerchantProfileConfigPayload,
  MerchantSession,
  ShipmentResponse,
  ShipmentRow,
  ViewId,
} from '../../types';
import { formatCurrency, formatDate } from '../../api';

export interface DashboardStats {
  totalToday: number;
  waitingPickup: number;
  inTransit: number;
  delivered: number;
  failedOrReturn: number;
}

export interface DashboardInsights {
  dailySeries: Array<{
    key: string;
    label: string;
    shortDate: string;
    orders: number;
    fee: number;
  }>;
  maxDailyOrders: number;
  maxDailyFee: number;
  statusGroups: Array<{
    key: string;
    label: string;
    color: string;
    count: number;
  }>;
  totalFee: number;
  totalCod: number;
  deliveredCod: number;
  netBalance: number;
  isNegativeBalanceLocked: boolean;
  deliveryRate: number;
  issueRate: number;
  cashItems: Array<{
    label: string;
    value: number;
    color: string;
  }>;
  maxCashValue: number;
  donutGradient: string;
}

export interface MerchantDashboardViewProps {
  dashboardSearchCode: string;
  onDashboardSearchCodeChange: (val: string) => void;
  onQuickTrackFromDashboard: (e?: React.FormEvent<HTMLFormElement>) => void | Promise<void>;
  profile: MerchantProfile;
  merchantProfileConfig: MerchantProfileConfigPayload | null;
  lockedSenderHub: HubLocationOption | null;
  selectedAccountProvinceHub: HubLocationOption | null;
  session: MerchantSession;
  resolveRouteAndCourier: (
    shopAddress: string,
    ward?: string,
    district?: string,
    hubCode?: string,
    isPickup?: boolean,
  ) => { routeName: string; courierId: string };
  onNavigateView: (view: ViewId) => void;
  dashboardStats: DashboardStats;
  dashboardInsights: DashboardInsights;
  shipmentRows: ShipmentRow[];
  recentRows: ShipmentRow[];
  resolveShipmentStatusClass: (shipment: ShipmentResponse) => string;
  resolveShipmentStatusLabel: (shipment: ShipmentResponse) => string;
  onOpenShipmentDetail: (shipmentCode: string) => void;
}

export function MerchantDashboardView({
  dashboardSearchCode,
  onDashboardSearchCodeChange,
  onQuickTrackFromDashboard,
  profile,
  merchantProfileConfig,
  lockedSenderHub,
  selectedAccountProvinceHub,
  session,
  resolveRouteAndCourier,
  onNavigateView,
  dashboardStats,
  dashboardInsights,
  shipmentRows,
  recentRows,
  resolveShipmentStatusClass,
  resolveShipmentStatusLabel,
  onOpenShipmentDetail,
}: MerchantDashboardViewProps): React.JSX.Element {
  const regShopAddress =
    profile.defaultPickupAddressDetail ||
    profile.defaultPickupAddress ||
    merchantProfileConfig?.defaultSenderAddress ||
    'Chưa cấu hình địa chỉ kho';

  const regProvince =
    profile.defaultPickupProvince || merchantProfileConfig?.regionLabel || 'Toàn quốc';

  const defaultHub = lockedSenderHub ?? selectedAccountProvinceHub;
  const regHubName =
    defaultHub?.hubName || merchantProfileConfig?.defaultHubName || 'Bưu cục phụ trách';

  const regHubCode =
    defaultHub?.hubCode || merchantProfileConfig?.defaultHubCode || 'HUB_DEFAULT';

  const regLat = profile.latitude ?? merchantProfileConfig?.latitude ?? defaultHub?.latitude;
  const regLng = profile.longitude ?? merchantProfileConfig?.longitude ?? defaultHub?.longitude;

  const regRoute = resolveRouteAndCourier(
    regShopAddress,
    defaultHub?.ward,
    undefined,
    regHubCode,
    true,
  );

  return (
    <section className="dashboard-layout">
      {/* Compact Toolbar: Quick Track + Pickup Info */}
      <div className="dashboard-compact-bar">
        <div className="dashboard-compact-meta">
          <span>
            <strong>Kho lấy:</strong> {regShopAddress} ({regProvince})
          </span>
          <span className="dashboard-compact-sep">·</span>
          <span>
            <strong>Hub:</strong> {regHubCode} ({regHubName})
          </span>
          <span className="dashboard-compact-sep">·</span>
          <span>
            <strong>Tuyến:</strong> {regRoute.routeName} ({regRoute.courierId})
          </span>
          {regLat && regLng ? (
            <>
              <span className="dashboard-compact-sep">·</span>
              <span className="muted">
                GPS: {regLat.toFixed(4)}, {regLng.toFixed(4)}
              </span>
            </>
          ) : null}
        </div>
        <form
          className="dashboard-compact-search"
          onSubmit={(e) => {
            void onQuickTrackFromDashboard(e);
          }}
        >
          <input
            className="input"
            value={dashboardSearchCode}
            onChange={(e) => onDashboardSearchCodeChange(e.target.value)}
            placeholder="Tra cứu nhanh mã vận đơn..."
            aria-label="Nhập mã vận đơn cần tra cứu"
          />
          <button className="btn btn-primary" type="submit">
            Tra cứu
          </button>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => onNavigateView('finance')}
          >
            Đối soát COD
          </button>
        </form>
      </div>

      <div className="metric-grid dashboard-metrics">
        <div className="metric dashboard-metric">
          <div className="metric-title">Đơn hôm nay</div>
          <div className="metric-value">{dashboardStats.totalToday}</div>
          <div className="dashboard-metric__hint">Tạo mới trong ngày</div>
        </div>
        <div className="metric dashboard-metric">
          <div className="metric-title">Chờ lấy hàng</div>
          <div className="metric-value">{dashboardStats.waitingPickup}</div>
          <div className="dashboard-metric__hint">Chờ shipper đến kho</div>
        </div>
        <div className="metric dashboard-metric">
          <div className="metric-title">Đang giao</div>
          <div className="metric-value">{dashboardStats.inTransit}</div>
          <div className="dashboard-metric__hint">Đang luân chuyển / phát</div>
        </div>
        <div className="metric dashboard-metric">
          <div className="metric-title">Giao thành công</div>
          <div className="metric-value">{dashboardStats.delivered}</div>
          <div className="dashboard-metric__hint">
            {dashboardInsights.deliveryRate}% tổng đơn
          </div>
        </div>
        <div className="metric dashboard-metric">
          <div className="metric-title">Thất bại / hoàn</div>
          <div className="metric-value">{dashboardStats.failedOrReturn}</div>
          <div className="dashboard-metric__hint">
            {dashboardInsights.issueRate}% cần xử lý
          </div>
        </div>
      </div>

      <div className="dashboard-chart-grid">
        <section className="card dashboard-chart-card dashboard-chart-card--wide">
          <div className="dashboard-card-header">
            <div>
              <p className="login-kicker">7 ngày gần nhất</p>
              <h3>Đơn hàng & phí vận chuyển</h3>
              <p className="dashboard-card-note">
                Thống kê số lượng đơn tạo mới và tổng cước vận chuyển phát sinh theo từng ngày.
              </p>
            </div>
            <span className="badge">
              {formatCurrency(dashboardInsights.totalFee)} tổng cước
            </span>
          </div>
          <div className="dashboard-bars" aria-label="Biểu đồ đơn hàng 7 ngày gần nhất">
            {dashboardInsights.dailySeries.map((item) => (
              <div className="dashboard-bar-item" key={item.key}>
                <div className="dashboard-bar-stack">
                  <span
                    className="dashboard-bar dashboard-bar--fee"
                    style={{
                      height: `${Math.max(
                        8,
                        (item.fee / dashboardInsights.maxDailyFee) * 100,
                      )}%`,
                    }}
                    title={`${formatCurrency(item.fee)} phí ước tính`}
                  />
                  <span
                    className="dashboard-bar dashboard-bar--orders"
                    style={{
                      height: `${Math.max(
                        8,
                        (item.orders / dashboardInsights.maxDailyOrders) * 100,
                      )}%`,
                    }}
                    title={`${item.orders} đơn`}
                  />
                </div>
                <strong>{item.orders}</strong>
                <span>{item.label}</span>
                <small>{item.shortDate}</small>
              </div>
            ))}
          </div>
          <div className="dashboard-legend">
            <span>
              <i className="dashboard-dot dashboard-dot--orders" /> Số đơn
            </span>
            <span>
              <i className="dashboard-dot dashboard-dot--fee" /> Cước vận chuyển
            </span>
          </div>
        </section>

        <section className="card dashboard-chart-card">
          <div className="dashboard-card-header">
            <div>
              <p className="login-kicker">Tỷ trọng</p>
              <h3>Trạng thái đơn</h3>
              <p className="dashboard-card-note">
                Phân bổ toàn bộ đơn hàng hiện có theo 4 nhóm trạng thái xử lý chính.
              </p>
            </div>
          </div>
          <div className="dashboard-status-chart">
            <div
              className="dashboard-donut"
              style={{ background: dashboardInsights.donutGradient }}
            >
              <div>
                <strong>{shipmentRows.length}</strong>
                <span>đơn</span>
              </div>
            </div>
            <div className="dashboard-status-list">
              {dashboardInsights.statusGroups.map((item) => (
                <div className="dashboard-status-row" key={item.key}>
                  <span>
                    <i style={{ background: item.color }} />
                    {item.label}
                  </span>
                  <strong>{item.count}</strong>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className="dashboard-bottom-grid">
        <section className="card dashboard-chart-card">
          <div className="dashboard-card-header">
            <div>
              <p className="login-kicker">Dòng tiền</p>
              <h3>COD & phí</h3>
              <p className="dashboard-card-note">
                So sánh tổng tiền thu hộ (COD), COD đã giao thành công, tổng cước và tiền thực nhận (COD đã giao − Cước).
              </p>
            </div>
          </div>
          <div className="dashboard-cash-list">
            {dashboardInsights.cashItems.map((item) => (
              <div className="dashboard-cash-row" key={item.label}>
                <div className="dashboard-cash-row__head">
                  <span>{item.label}</span>
                  <strong>{formatCurrency(item.value)}</strong>
                </div>
                <div className="dashboard-cash-bar">
                  <span
                    style={{
                      width: `${Math.max(
                        4,
                        (item.value / dashboardInsights.maxCashValue) * 100,
                      )}%`,
                      background: item.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card dashboard-recent-card">
          <div className="dashboard-card-header">
            <div>
              <p className="login-kicker">Gần đây</p>
              <h3>Đơn mới tạo</h3>
            </div>
            <span className="badge">{recentRows.length} đơn</span>
          </div>
          {recentRows.length === 0 ? (
            <div className="empty">Chưa có đơn hàng.</div>
          ) : (
            <div className="table-wrap dashboard-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Mã</th>
                    <th>Người nhận</th>
                    <th>SĐT</th>
                    <th>Trạng thái</th>
                    <th>Ngày tạo</th>
                    <th>Xem</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRows.map((row) => (
                    <tr key={row.shipment.id}>
                      <td>{row.shipment.code}</td>
                      <td>{row.receiverName}</td>
                      <td>{row.receiverPhone}</td>
                      <td>
                        <span className={resolveShipmentStatusClass(row.shipment)}>
                          {resolveShipmentStatusLabel(row.shipment)}
                        </span>
                      </td>
                      <td>{formatDate(row.shipment.createdAt)}</td>
                      <td>
                        <button
                          className="btn btn-ghost"
                          onClick={() => {
                            void onOpenShipmentDetail(row.shipment.code);
                          }}
                        >
                          Xem
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
