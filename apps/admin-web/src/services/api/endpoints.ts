export const opsEndpoints = {
  admin: {
    auditLogs: '/ops/admin/audit-logs',
    auditLogsExport: '/ops/admin/audit-logs/export',
    aiModelsMonitoring: '/ops/admin/ai-models/monitoring',
  },
  auth: {
    // Gateway route pattern is /{group}/{service}/..., auth-service routes are /auth/*
    login: '/ops/auth/auth/login',
    refresh: '/ops/auth/auth/refresh',
    logout: '/ops/auth/auth/logout',
    users: '/ops/auth/auth/users',
    userDetail: (userId: string) => `/ops/auth/auth/users/${userId}`,
    adminAuditLogs: '/ops/auth/auth/admin-audit-logs',
    mobilePermissionMatrix: '/ops/auth/auth/mobile-permissions/matrix',
    mobilePermissionUserEffective: (userId: string) =>
      `/ops/auth/auth/mobile-permissions/users/${userId}/effective`,
    mobilePermissionUserOverride: (userId: string) =>
      `/ops/auth/auth/mobile-permissions/users/${userId}`,
  },
  dashboard: {
    kpis: '/ops/reporting/reports/ops-dashboard',
    dailyMetrics: '/ops/reporting/reports/daily',
    monthlyMetrics: '/ops/reporting/reports/monthly',
    networkOverview: '/ops/reporting/reports/network-overview',
    regionalSummary: '/ops/reporting/reports/regional-summary',
  },
  shipments: {
    list: '/ops/shipment/shipments',
    detail: (shipmentId: string) => `/ops/shipment/shipments/${shipmentId}`,
  },
  pickups: {
    list: '/ops/pickup/pickups',
    detail: (pickupId: string) => `/ops/pickup/pickups/${pickupId}`,
    approve: (pickupId: string) => `/ops/pickup/pickups/${pickupId}/approve`,
    complete: (pickupId: string) => `/ops/pickup/pickups/${pickupId}/complete`,
    reject: (pickupId: string) => `/ops/pickup/pickups/${pickupId}/cancel`,
  },
  tasks: {
    list: '/ops/dispatch/tasks',
    couriers: '/ops/dispatch/tasks/couriers',
    detail: (taskId: string) => `/ops/dispatch/tasks/${taskId}`,
    assign: (taskId: string) => `/ops/dispatch/tasks/${taskId}/assign`,
    reassign: (taskId: string) => `/ops/dispatch/tasks/${taskId}/reassign`,
  },
  manifests: {
    list: '/ops/manifest/manifests',
    create: '/ops/manifest/manifests',
    detail: (manifestId: string) => `/ops/manifest/manifests/${manifestId}`,
    addShipment: (manifestId: string) => `/ops/manifest/manifests/${manifestId}/shipments/add`,
    removeShipment: (manifestId: string) => `/ops/manifest/manifests/${manifestId}/shipments/remove`,
    seal: (manifestId: string) => `/ops/manifest/manifests/${manifestId}/seal`,
    receive: (manifestId: string) => `/ops/manifest/manifests/${manifestId}/receive`,
  },
  scans: {
    pickup: '/ops/scan/scans/pickup',
    inbound: '/ops/scan/scans/inbound',
    outbound: '/ops/scan/scans/outbound',
    location: (shipmentCode: string) => `/ops/scan/locations/${encodeURIComponent(shipmentCode)}`,
  },
  ndr: {
    list: '/ops/delivery/ndr',
    detail: (ndrId: string) => `/ops/delivery/ndr/${ndrId}`,
    reschedule: (ndrId: string) => `/ops/delivery/ndr/${ndrId}/reschedule`,
    returnDecision: (ndrId: string) => `/ops/delivery/ndr/${ndrId}/return-decision`,
  },
  tracking: {
    current: (shipmentCode: string) => `/ops/tracking/tracking/${shipmentCode}/current`,
    timeline: (shipmentCode: string) => `/ops/tracking/tracking/${shipmentCode}/timeline`,
  },
  masterdata: {
    hubs: '/ops/masterdata/hubs',
    hubDetail: (hubId: string) => `/ops/masterdata/hubs/${hubId}`,
    zones: '/ops/masterdata/zones',
    zoneDetail: (zoneId: string) => `/ops/masterdata/zones/${zoneId}`,
    ndrReasons: '/ops/masterdata/ndr-reasons',
    ndrReasonDetail: (reasonId: string) => `/ops/masterdata/ndr-reasons/${reasonId}`,
    configs: '/ops/masterdata/configs',
    configDetail: (configId: string) => `/ops/masterdata/configs/${configId}`,
    merchantProfiles: '/ops/masterdata/merchant-profiles',
    merchantProfileByUsername: (username: string) =>
      `/ops/masterdata/merchant-profiles/by-username/${encodeURIComponent(username)}`,
    merchantProfileDetail: (profileId: string) =>
      `/ops/masterdata/merchant-profiles/${profileId}`,
    adminAuditLogs: '/ops/masterdata/admin-audit-logs',
    courierAreaAssignments: '/ops/masterdata/courier-area-assignments',
    courierAreaAssignmentDetail: (id: string) =>
      `/ops/masterdata/courier-area-assignments/${id}`,
    policies: '/ops/masterdata/admin/policies',
    policyDetail: (id: string) => `/ops/masterdata/admin/policies/${id}`,
    policyPublish: (id: string) => `/ops/masterdata/admin/policies/${id}/publish`,
    policyArchive: (id: string) => `/ops/masterdata/admin/policies/${id}/archive`,
    policyRestore: (id: string) => `/ops/masterdata/admin/policies/${id}/restore`,
  },
} as const;

