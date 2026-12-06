import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type CatalogHub,
  resolveCskhTicketRouting,
  resolveOpsTicketAllowedHubCodes,
} from './cskh-routing.engine';

const MASTER_HUBS: CatalogHub[] = [
  { code: '000HQ001', name: 'Trụ sở Điều hành NEXUS Toàn quốc', level: 0, parentCode: null, zoneCode: '000' },
  { code: '001N001', name: 'Hub miền Bắc', level: 1, parentCode: '000HQ001', zoneCode: '001' },
  { code: '003S001', name: 'Hub miền Nam', level: 1, parentCode: '000HQ001', zoneCode: '003' },
  {
    code: '001001B001',
    name: 'Bưu cục Hà Nội',
    level: 2,
    parentCode: '001N001',
    zoneCode: '001',
    address: JSON.stringify({ province: 'Hà Nội', district: 'Quận Hoàn Kiếm' }),
  },
  {
    code: '003079B001',
    name: 'Bưu cục Hồ Chí Minh',
    level: 2,
    parentCode: '003S001',
    zoneCode: '003',
    address: JSON.stringify({ province: 'Hồ Chí Minh', district: 'Quận 1' }),
  },
  {
    code: '07912W001',
    name: 'Bưu cục Phường An Phú Đông - Quận 12',
    level: 3,
    parentCode: '003079B001',
    zoneCode: '003',
    district: 'Quận 12',
    ward: 'Phường An Phú Đông',
    address: JSON.stringify({ province: 'Hồ Chí Minh', district: 'Quận 12', ward: 'Phường An Phú Đông' }),
  },
  {
    code: '07904W001',
    name: 'Bưu cục Phường An Nhơn - Gò Vấp',
    level: 3,
    parentCode: '003079B001',
    zoneCode: '003',
    district: 'Quận Gò Vấp',
    ward: 'Phường An Nhơn',
    address: JSON.stringify({ province: 'Hồ Chí Minh', district: 'Quận Gò Vấp', ward: 'Phường An Nhơn' }),
  },
  {
    code: '00103W001',
    name: 'Bưu cục Phường Dịch Vọng - Cầu Giấy',
    level: 3,
    parentCode: '001001B001',
    zoneCode: '001',
    district: 'Quận Cầu Giấy',
    ward: 'Phường Dịch Vọng',
    address: JSON.stringify({ province: 'Hà Nội', district: 'Quận Cầu Giấy', ward: 'Phường Dịch Vọng' }),
  },
];

const crossProvinceShipment = (
  currentStatus: string,
  metaOverrides: Record<string, unknown> = {},
) => ({
  code: '333500436704',
  currentStatus,
  metadata: {
    originHubCode: '07912W001',
    destinationHubCode: '00103W001',
    currentHubCode: '07912W001',
    routing: { originHubCode: '07912W001', destinationHubCode: '00103W001' },
    sender: { province: 'Hồ Chí Minh', district: 'Quận 12', ward: 'Phường An Phú Đông', hubCode: '07912W001' },
    receiver: { province: 'Hà Nội', district: 'Quận Cầu Giấy', ward: 'Phường Dịch Vọng', hubCode: '00103W001' },
    ...metaOverrides,
  },
});

test('1. Pre-pickup orders (CREATED or TASK_ASSIGNED for PICKUP) ALWAYS route to origin pickup hub, never unarrived destination', () => {
  for (const category of ['DELIVERY_EXPEDITE', 'DAMAGE_COMPLAINT', 'COURIER_ATTITUDE', 'ADDRESS_CHANGE', 'LOST_IN_TRANSIT']) {
    const created = resolveCskhTicketRouting({
      shipment: crossProvinceShipment('CREATED'),
      category,
      hubCatalog: MASTER_HUBS,
    });
    assert.equal(created.custodyStage, 'PRE_PICKUP');
    assert.equal(created.routingBasis, 'ORIGIN_PICKUP_UNIT');
    assert.equal(created.assignedHubCode, '07912W001');

    const pickupAssigned = resolveCskhTicketRouting({
      shipment: crossProvinceShipment('TASK_ASSIGNED', {
        currentTaskType: 'PICKUP',
        lastAssignedTaskType: 'PICKUP',
      }),
      category,
      hubCatalog: MASTER_HUBS,
    });
    assert.equal(pickupAssigned.custodyStage, 'PRE_PICKUP');
    assert.equal(pickupAssigned.assignedHubCode, '07912W001');
  }
});

test('2. Picked-up parcel still sitting at origin hub (PICKUP_COMPLETED) routes to origin custody hub', () => {
  const decision = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('PICKUP_COMPLETED', {
      currentHubCode: '07912W001',
      movement: { hubCodes: ['07912W001'], lastEventType: 'scan.pickup_confirmed' },
    }),
    category: 'DELIVERY_EXPEDITE',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(decision.custodyStage, 'AT_ORIGIN_HUB');
  assert.equal(decision.routingBasis, 'LAST_CUSTODY_HUB');
  assert.equal(decision.assignedHubCode, '07912W001');
});

test('3. In-transit parcel not yet arrived at destination routes physical/expedite complaints to last holding/scanning hub, while ADDRESS_CHANGE intercepts at destination', () => {
  const tracking = {
    currentStatusCode: 'IN_TRANSIT',
    currentLocationCode: '003S001',
    timeline: [
      { eventTypeCode: 'scan.pickup_confirmed', locationCode: '07912W001', occurredAt: '2026-12-06T08:00:00Z' },
      { eventTypeCode: 'scan.inbound', locationCode: '003S001', occurredAt: '2026-12-06T10:00:00Z' },
      { eventTypeCode: 'scan.outbound', locationCode: '003S001', occurredAt: '2026-12-06T11:00:00Z' },
    ],
  };

  const lostOrDelay = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('IN_TRANSIT', { currentHubCode: '003S001' }),
    tracking,
    category: 'LOST_IN_TRANSIT',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(lostOrDelay.custodyStage, 'IN_TRANSIT_LINEHAUL');
  assert.equal(lostOrDelay.routingBasis, 'LAST_CUSTODY_HUB');
  assert.equal(lostOrDelay.assignedHubCode, '003S001');

  const expedite = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('IN_TRANSIT', { currentHubCode: '003S001' }),
    tracking,
    category: 'DELIVERY_EXPEDITE',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(expedite.assignedHubCode, '003S001', 'Unarrived delivery hub cannot expedite linehaul; last custody hub handles');

  const addressChange = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('IN_TRANSIT', { currentHubCode: '003S001' }),
    tracking,
    category: 'ADDRESS_CHANGE',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(addressChange.assignedHubCode, '00103W001', 'Address change in linehaul intercepts at destination for label reprint');
});

test('4. Once arrived at destination hub or out for delivery / delivered, complaints route to destination hub', () => {
  const tracking = {
    currentStatusCode: 'SCAN_INBOUND',
    currentLocationCode: '00103W001',
    timeline: [
      { eventTypeCode: 'scan.outbound', locationCode: '003S001', occurredAt: '2026-12-06T11:00:00Z' },
      { eventTypeCode: 'scan.inbound', locationCode: '00103W001', occurredAt: '2026-12-06T18:00:00Z' },
    ],
  };

  const atDest = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('SCAN_INBOUND', { currentHubCode: '00103W001' }),
    tracking,
    category: 'DAMAGE_COMPLAINT',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(atDest.custodyStage, 'AT_DESTINATION_HUB');
  assert.equal(atDest.routingBasis, 'DESTINATION_DELIVERY_UNIT');
  assert.equal(atDest.assignedHubCode, '00103W001');

  const outForDelivery = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('TASK_ASSIGNED', {
      currentHubCode: '00103W001',
      currentTaskType: 'DELIVERY',
      lastAssignedTaskType: 'DELIVERY',
    }),
    category: 'COURIER_ATTITUDE',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(outForDelivery.custodyStage, 'OUT_FOR_DELIVERY');
  assert.equal(outForDelivery.assignedHubCode, '00103W001');
});

test('5. EXCEPTION at origin hub stays at origin hub and legacy destination shorthand is canonicalized from Masterdata', () => {
  const exceptionAtOrigin = resolveCskhTicketRouting({
    shipment: {
      code: '333736282213',
      currentStatus: 'EXCEPTION',
      metadata: {
        originHubCode: '07912W001',
        currentHubCode: '07912W001',
        destinationHubCode: 'HUB-HN-001',
        lastAssignedTaskType: 'PICKUP',
        movement: { hubCodes: ['07912W001'], lastEventType: 'scan.pickup_confirmed' },
      },
    },
    category: 'DAMAGE_COMPLAINT',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(exceptionAtOrigin.custodyStage, 'AT_ORIGIN_HUB');
  assert.equal(exceptionAtOrigin.assignedHubCode, '07912W001');
  assert.equal(exceptionAtOrigin.destinationHub?.hubCode, '001001B001');
});

test('6. Return workflow routes to holding hub in progress and origin hub when completed', () => {
  const returning = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('RETURN_STARTED', {
      currentHubCode: '003S001',
      returnWorkflow: { status: 'STARTED', blocksOps: true },
    }),
    category: 'GENERAL_INQUIRY',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(returning.custodyStage, 'RETURN_IN_PROGRESS');
  assert.equal(returning.assignedHubCode, '003S001');

  const returned = resolveCskhTicketRouting({
    shipment: crossProvinceShipment('RETURN_COMPLETED', {
      currentHubCode: '07912W001',
    }),
    category: 'COD_DISCREPANCY',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(returned.custodyStage, 'RETURNED');
  assert.equal(returned.routingBasis, 'ORIGIN_RETURN_UNIT');
  assert.equal(returned.assignedHubCode, '07912W001');
});

test('7. Unknown shipment falls back to HQ triage from Masterdata without fake hub hardcoding', () => {
  const unknown = resolveCskhTicketRouting({
    shipment: null,
    category: 'GENERAL_INQUIRY',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(unknown.custodyStage, 'UNKNOWN_SHIPMENT');
  assert.equal(unknown.routingBasis, 'HQ_CSKH_TRIAGE');
  assert.equal(unknown.assignedHubCode, '000HQ001');
  assert.equal(unknown.assignedHubName, 'Trụ sở Điều hành NEXUS Toàn quốc');
});

test('8. OPS ticket hub scope isolates ward operators while expanding provincial, regional and HQ hierarchies via Masterdata', () => {
  const wardScope = resolveOpsTicketAllowedHubCodes({
    assignedHubCodes: ['07912W001', '003079B001'],
    roles: ['HUB_OPS', 'OPS_VIEWER'],
    username: '20002011',
    hubCatalog: MASTER_HUBS,
  });
  assert.deepEqual(wardScope, ['07912W001']);

  const provincialScope = resolveOpsTicketAllowedHubCodes({
    assignedHubCodes: ['003079B001', 'HCM-001'],
    roles: ['PROVINCIAL_OPS'],
    username: '20000079',
    hubCatalog: MASTER_HUBS,
  });
  assert.ok(provincialScope?.includes('003079B001'));
  assert.ok(provincialScope?.includes('07912W001'));
  assert.ok(provincialScope?.includes('07904W001'));
  assert.ok(!provincialScope?.includes('00103W001'));

  const regionalScope = resolveOpsTicketAllowedHubCodes({
    assignedHubCodes: ['003S001'],
    roles: ['REGIONAL_OPS', 'OPS_ADMIN'],
    username: '20000003',
    hubCatalog: MASTER_HUBS,
  });
  assert.ok(regionalScope?.includes('003S001'));
  assert.ok(regionalScope?.includes('003079B001'));
  assert.ok(regionalScope?.includes('07912W001'));
  assert.ok(!regionalScope?.includes('00103W001'));

  const hqScope = resolveOpsTicketAllowedHubCodes({
    assignedHubCodes: ['000HQ001'],
    roles: ['HQ_OPS', 'OPS_ADMIN'],
    username: '20000000',
    hubCatalog: MASTER_HUBS,
  });
  assert.equal(hqScope, null);
});
