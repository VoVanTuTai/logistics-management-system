import React, { Suspense, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { useAdminUsersQuery } from '../../features/auth/auth.api';
import type { AdminUserDto } from '../../features/auth/auth.types';
import {
  useConfigsQuery,
  useHubsQuery,
  useNdrReasonsQuery,
  useRegionalHierarchyQuery,
  useZonesQuery,
} from '../../features/masterdata/masterdata.api';
import { routePaths } from '../../navigation/routes';
import { getErrorMessage } from '../../services/api/errors';
import { useAuthStore } from '../../store/authStore';
import { BusinessOperationsSection } from './components/BusinessOperationsSection';

interface DashboardStat {
  label: string;
  value: string;
  description: string;
  icon: string;
  badge: string;
  color: string;
}

export interface RoleMixChartPoint {
  name: string;
  value: number;
}

export interface UserStatusChartPoint {
  name: string;
  value: number;
}

export interface MasterdataHealthChartPoint {
  name: string;
  active: number;
  inactive: number;
}

const AdminDashboardCharts = React.lazy(() =>
  import('./AdminDashboardCharts').then((module) => ({
    default: module.AdminDashboardCharts,
  })),
);

interface DashboardChartsErrorBoundaryProps {
  children: React.ReactNode;
}

interface DashboardChartsErrorBoundaryState {
  hasError: boolean;
}

class DashboardChartsErrorBoundary extends React.Component<
  DashboardChartsErrorBoundaryProps,
  DashboardChartsErrorBoundaryState
> {
  state: DashboardChartsErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError(): DashboardChartsErrorBoundaryState {
    return {
      hasError: true,
    };
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <section className="admin-dashboard-status admin-dashboard-status-warning">
          Biểu đồ phân tích đang gặp lỗi tải thư viện, các số liệu KPI vẫn hiển thị bình thường.
        </section>
      );
    }

    return this.props.children;
  }
}

function uniqueUsersById(users: AdminUserDto[]): AdminUserDto[] {
  return Array.from(new Map(users.map((user) => [user.id, user])).values());
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(value);
}

export function AdminDashboardPage(): React.JSX.Element {
  const session = useAuthStore((state) => state.session);
  const accessToken = session?.tokens.accessToken ?? null;

  const opsUsersQuery = useAdminUsersQuery(accessToken, { roleGroup: 'OPS' });
  const shipperUsersQuery = useAdminUsersQuery(accessToken, { roleGroup: 'SHIPPER' });
  const merchantUsersQuery = useAdminUsersQuery(accessToken, { roleGroup: 'MERCHANT' });
  const customerUsersQuery = useAdminUsersQuery(accessToken, { roleGroup: 'CUSTOMER' });
  const hubsQuery = useHubsQuery(accessToken, {});
  const zonesQuery = useZonesQuery(accessToken, {});
  const ndrReasonsQuery = useNdrReasonsQuery(accessToken, {});
  const configsQuery = useConfigsQuery(accessToken, {});
  const regionalHierarchyQuery = useRegionalHierarchyQuery(accessToken);

  const queryStates = [
    opsUsersQuery,
    shipperUsersQuery,
    merchantUsersQuery,
    customerUsersQuery,
    hubsQuery,
    zonesQuery,
    ndrReasonsQuery,
    configsQuery,
    regionalHierarchyQuery,
  ];

  const isLoading = queryStates.some((query) => query.isLoading);
  const isFetching = queryStates.some((query) => query.isFetching);
  const errors = queryStates
    .filter((query) => query.isError)
    .map((query) => getErrorMessage(query.error));

  const stats = useMemo<DashboardStat[]>(() => {
    const opsUsers = opsUsersQuery.data ?? [];
    const shipperUsers = shipperUsersQuery.data ?? [];
    const merchantUsers = merchantUsersQuery.data ?? [];
    const customerUsers = customerUsersQuery.data ?? [];
    const allUsers = uniqueUsersById([
      ...opsUsers,
      ...shipperUsers,
      ...merchantUsers,
      ...customerUsers,
    ]);
    const activeUsers = allUsers.filter((user) => user.status === 'ACTIVE').length;
    const disabledUsers = allUsers.filter((user) => user.status === 'DISABLED').length;

    const hubs = hubsQuery.data ?? [];
    const activeHubs = hubs.filter((hub) => hub.isActive).length;
    const inactiveHubs = hubs.length - activeHubs;

    const zones = zonesQuery.data ?? [];
    const activeZones = zones.filter((zone) => zone.isActive).length;

    const ndrReasons = ndrReasonsQuery.data ?? [];
    const activeNdrReasons = ndrReasons.filter((reason) => reason.isActive).length;

    const configs = configsQuery.data ?? [];

    return [
      {
        label: 'Tổng người dùng',
        value: formatCount(allUsers.length),
        description: `${formatCount(activeUsers)} Hoạt động / ${formatCount(disabledUsers)} Vô hiệu`,
        icon: 'group',
        badge: 'Hệ thống RBAC',
        color: '#4f46e5',
      },
      {
        label: 'Tài khoản Ops',
        value: formatCount(opsUsers.length),
        description: 'Nhóm vận hành nội bộ',
        icon: 'admin_panel_settings',
        badge: 'Vận hành',
        color: '#0284c7',
      },
      {
        label: 'Tài khoản Shipper',
        value: formatCount(shipperUsers.length),
        description: 'Nhân sự giao nhận / Courier',
        icon: 'local_shipping',
        badge: 'Giao nhận',
        color: '#059669',
      },
      {
        label: 'Tài khoản Merchant',
        value: formatCount(merchantUsers.length),
        description: 'Khách hàng / Đối tác gửi đơn',
        icon: 'storefront',
        badge: 'Shop kinh doanh',
        color: '#d97706',
      },
      {
        label: 'Tài khoản Khách lẻ Mobile',
        value: formatCount(customerUsers.length),
        description: 'Người dùng Customer Mobile App',
        icon: 'person',
        badge: 'Mobile App',
        color: '#0284c7',
      },
      {
        label: 'Hub',
        value: formatCount(hubs.length),
        description: `${formatCount(activeHubs)} Hoạt động / ${formatCount(inactiveHubs)} Tắt`,
        icon: 'hub',
        badge: 'Bưu cục',
        color: '#7c3aed',
      },
      {
        label: 'Zone Hoạt động',
        value: formatCount(activeZones),
        description: `${formatCount(zones.length)} Zone phân vùng toàn quốc`,
        icon: 'map',
        badge: 'Khu vực',
        color: '#0d9488',
      },
      {
        label: 'Lý do NDR Active',
        value: formatCount(activeNdrReasons),
        description: `${formatCount(ndrReasons.length)} lý do không giao được`,
        icon: 'report_problem',
        badge: 'Sự cố đơn',
        color: '#ea580c',
      },
      {
        label: 'Cấu hình Masterdata',
        value: formatCount(configs.length),
        description: 'Tham số hệ thống dùng chung',
        icon: 'settings_suggest',
        badge: 'Cấu hình',
        color: '#475569',
      },
    ];
  }, [
    configsQuery.data,
    hubsQuery.data,
    merchantUsersQuery.data,
    ndrReasonsQuery.data,
    opsUsersQuery.data,
    shipperUsersQuery.data,
    zonesQuery.data,
  ]);
  const charts = useMemo(() => {
    const opsUsers = opsUsersQuery.data ?? [];
    const shipperUsers = shipperUsersQuery.data ?? [];
    const merchantUsers = merchantUsersQuery.data ?? [];
    const allUsers = uniqueUsersById([
      ...opsUsers,
      ...shipperUsers,
      ...merchantUsers,
    ]);

    const hubs = hubsQuery.data ?? [];
    const zones = zonesQuery.data ?? [];
    const ndrReasons = ndrReasonsQuery.data ?? [];
    const configs = configsQuery.data ?? [];

    const activeUsers = allUsers.filter((user) => user.status === 'ACTIVE').length;
    const disabledUsers = allUsers.filter((user) => user.status === 'DISABLED').length;

    const roleMix = [
      { name: 'Ops', value: opsUsers.length },
      { name: 'Shipper', value: shipperUsers.length },
      { name: 'Merchant', value: merchantUsers.length },
    ];

    const userStatus = [
      { name: 'ACTIVE', value: activeUsers },
      { name: 'DISABLED', value: disabledUsers },
    ];

    const masterdataHealth = [
      {
        name: 'Hub',
        active: hubs.filter((hub) => hub.isActive).length,
        inactive: hubs.filter((hub) => !hub.isActive).length,
      },
      {
        name: 'Zone',
        active: zones.filter((zone) => zone.isActive).length,
        inactive: zones.filter((zone) => !zone.isActive).length,
      },
      {
        name: 'NDR',
        active: ndrReasons.filter((reason) => reason.isActive).length,
        inactive: ndrReasons.filter((reason) => !reason.isActive).length,
      },
      {
        name: 'Config',
        active: configs.length,
        inactive: 0,
      },
    ];

    return {
      roleMix,
      userStatus,
      masterdataHealth,
    };
  }, [
    configsQuery.data,
    hubsQuery.data,
    merchantUsersQuery.data,
    ndrReasonsQuery.data,
    opsUsersQuery.data,
    shipperUsersQuery.data,
    zonesQuery.data,
  ]);
  const hasAnyMetricData = stats.some((item) => item.value !== '0');
  const hasUserData = charts.roleMix.some((item) => item.value > 0);
  const hasStatusData = charts.userStatus.some((item) => item.value > 0);
  const hasMasterdataData = charts.masterdataHealth.some(
    (item) => item.active > 0 || item.inactive > 0,
  );
  const statusMessage = (() => {
    if (isLoading) {
      return 'Đang tải số liệu dashboard...';
    }

    if (errors.length > 0) {
      return `Không tải được một phần số liệu: ${Array.from(new Set(errors)).join('; ')}`;
    }

    if (!hasAnyMetricData) {
      return 'Chưa có dữ liệu người dùng hoặc masterdata để thống kê.';
    }

    if (isFetching) {
      return 'Đang đồng bộ số liệu mới...';
    }

    return 'Số liệu được lấy từ API người dùng và masterdata hiện có.';
  })();

  return (
    <div className="admin-dashboard">
      <section className="admin-dashboard-hero" style={{ padding: '12px 16px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '18px' }}>Tổng quan admin</h2>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }} aria-live="polite">
            {statusMessage}
          </p>
        </div>
        <div className="admin-user-summary" style={{ padding: '6px 12px', fontSize: '12px' }}>
          <strong>{session?.user.username ?? 'Không có'}</strong>
          <small>{(session?.user.roles ?? []).join(', ') || 'Không có'}</small>
        </div>
      </section>

      <section
        className="admin-stats-grid"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}
      >
        {stats.map((item) => (
          <article
            key={item.label}
            className="admin-stat-card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              padding: '10px 12px',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              backgroundColor: '#ffffff',
            }}
          >
            <small style={{ fontWeight: 600, color: '#64748b', fontSize: '12px' }}>{item.label}</small>
            <strong style={{ fontSize: '20px', fontWeight: 700, color: '#0f172a', margin: '3px 0' }}>
              {isLoading ? '...' : item.value}
            </strong>
            <span style={{ fontSize: '11.5px', color: '#64748b' }}>
              {isLoading ? 'Đang tải...' : item.description}
            </span>
          </article>
        ))}
      </section>

      {/* Báo cáo Mạng lưới Hub 3 Miền Toàn quốc */}
      <section style={{ backgroundColor: '#ffffff', borderRadius: '8px', border: '1px solid #e2e8f0', padding: '14px 16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <h3 style={{ fontSize: '14.5px', fontWeight: 700, color: '#0f172a', margin: 0 }}>
            Mạng lưới Hub 3 Miền (Bắc · Trung · Nam)
          </h3>
          <Link
            to={routePaths.masterdataHubs}
            style={{ fontSize: '12px', fontWeight: 600, color: '#334155', textDecoration: 'none', padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
          >
            Quản lý Bưu cục
          </Link>
        </div>

        {regionalHierarchyQuery.isLoading ? <p style={{ margin: 0, fontSize: '12.5px' }}>Đang tải báo cáo 3 miền...</p> : null}
        {regionalHierarchyQuery.isSuccess && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '10px' }}>
            {(regionalHierarchyQuery.data ?? []).map((region) => (
              <div
                key={region.regionKey}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: '6px',
                  padding: '10px 12px',
                  backgroundColor: '#f8fafc',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>{region.regionName}</strong>
                  <span style={{ fontSize: '11px', color: '#475569' }}>{region.zoneCode}</span>
                </div>
                <div style={{ fontSize: '12px', color: '#475569' }}>
                  {region.regionalHub?.name ?? 'Hub Khu vực'} ({region.regionalHub?.code ?? 'N/A'})
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '6px', paddingTop: '6px', borderTop: '1px solid #e2e8f0', color: '#334155' }}>
                  <span>{region.provincesCount} Tỉnh/Thành</span>
                  <span>{region.branchHubsCount} Hub</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <DashboardChartsErrorBoundary>
        <Suspense
          fallback={
            <section className="admin-dashboard-status">
              Đang tải biểu đồ phân tích...
            </section>
          }
        >
          <AdminDashboardCharts
            roleMix={charts.roleMix}
            userStatus={charts.userStatus}
            masterdataHealth={charts.masterdataHealth}
            hasUserData={hasUserData}
            hasStatusData={hasStatusData}
            hasMasterdataData={hasMasterdataData}
            formatCount={formatCount}
          />
        </Suspense>
      </DashboardChartsErrorBoundary>

      <BusinessOperationsSection
        hubs={hubsQuery.data ?? []}
        ndrReasons={ndrReasonsQuery.data ?? []}
      />
    </div>
  );
}
