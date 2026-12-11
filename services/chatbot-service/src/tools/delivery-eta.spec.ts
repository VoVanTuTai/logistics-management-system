import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { calculateDeliveryEta, classifyTransitRoute, formatVnCurrentDateTimeBanner } from './delivery-eta.util';

test('exact reported case: old TASK_ASSIGNED order (27/11/2026, Hub 07904W001 HCM -> Hà Nội) on real date 09/12/2026 never outputs past date 28/11/2026', () => {
  const realToday = new Date('2026-12-09T11:37:00+07:00');
  const res = calculateDeliveryEta({
    status: 'TASK_ASSIGNED',
    serviceType: 'STANDARD',
    originHubCode: '07904W001',
    destinationAddress: '25 Tràng Tiền, Phường Tràng Tiền, Quận Hoàn Kiếm, TP. Hà Nội',
    createdAt: '2026-11-27T19:28:45+07:00',
    lastEventAt: '2026-11-27T19:28:46+07:00',
    now: realToday,
  });

  assert.equal(res.routeZone, 'NORTH_SOUTH_TRUNK');
  assert.equal(res.slaMinDays, 2);
  assert.equal(res.slaMaxDays, 3);
  assert.equal(res.isStalled, true);
  assert.equal(res.stalledDays, 12);
  assert.equal(res.etaStartDateVi, '11/12/2026');
  assert.equal(res.etaEndDateVi, '12/12/2026');
  assert.ok(!res.estimatedDelivery.includes('28/11/2026'), 'Must NEVER return past date 28/11/2026');
  assert.match(res.estimatedDelivery, /chưa được quét lấy hàng/i);
  assert.match(res.estimatedDelivery, /12 ngày/);
  assert.match(res.estimatedDelivery, /11\/12\/2026/);
  assert.match(res.estimatedDelivery, /12\/12\/2026/);
});

test('route classification distinguishes intra-province, same-region, north-south trunk, central trunk, cross-region far, and remote islands', () => {
  const intra = classifyTransitRoute({ originProvince: 'TP. Hồ Chí Minh', destinationProvince: 'TP.HCM' });
  assert.equal(intra.routeZone, 'INTRA_PROVINCE');
  assert.equal(intra.slaMinDays, 1);
  assert.equal(intra.slaMaxDays, 1);

  const sameRegion = classifyTransitRoute({ originProvince: 'TP. Hồ Chí Minh', destinationProvince: 'Cần Thơ' });
  assert.equal(sameRegion.routeZone, 'SAME_REGION_INTERPROVINCE');
  assert.equal(sameRegion.slaMinDays, 1);
  assert.equal(sameRegion.slaMaxDays, 2);

  const trunk = classifyTransitRoute({ originHubCode: '07904W001', destinationProvince: 'Hà Nội' });
  assert.equal(trunk.routeZone, 'NORTH_SOUTH_TRUNK');
  assert.equal(trunk.slaMinDays, 2);
  assert.equal(trunk.slaMaxDays, 3);

  const central = classifyTransitRoute({ originProvince: 'Hà Nội', destinationProvince: 'Đà Nẵng' });
  assert.equal(central.routeZone, 'CENTRAL_TRUNK');
  assert.equal(central.slaMinDays, 2);
  assert.equal(central.slaMaxDays, 2);

  const far = classifyTransitRoute({ originProvince: 'Cà Mau', destinationProvince: 'Lào Cai' });
  assert.equal(far.routeZone, 'CROSS_REGION_FAR');
  assert.equal(far.slaMinDays, 3);
  assert.equal(far.slaMaxDays, 4);

  const island = classifyTransitRoute({
    originProvince: 'TP. Hồ Chí Minh',
    destinationAddress: 'Phường Dương Đông, TP. Phú Quốc, Kiên Giang',
  });
  assert.equal(island.routeZone, 'REMOTE_ISLAND');
  assert.equal(island.slaMinDays, 3);
  assert.equal(island.slaMaxDays, 4);
});

test('standard transit skips Sundays when calculating real calendar delivery dates', () => {
  // Saturday 12/12/2026 + 2 business days (skipping Sunday 13/12) => Tuesday 15/12/2026
  const saturday = new Date('2026-12-12T10:00:00+07:00');
  const res = calculateDeliveryEta({
    status: 'PICKED_UP',
    serviceType: 'STANDARD',
    originProvince: 'TP. Hồ Chí Minh',
    destinationProvince: 'Hà Nội',
    pickedUpAt: saturday,
    now: saturday,
  });

  assert.equal(res.etaStartDateVi, '15/12/2026');
  assert.equal(res.etaEndDateVi, '16/12/2026');
});

test('overdue IN_TRANSIT shipment flags SLA delay and projects realistic remaining ETA from real today', () => {
  const realToday = new Date('2026-12-09T10:00:00+07:00');
  const res = calculateDeliveryEta({
    status: 'IN_TRANSIT',
    serviceType: 'STANDARD',
    originProvince: 'TP. Hồ Chí Minh',
    destinationProvince: 'Hà Nội',
    pickedUpAt: '2026-12-01T09:00:00+07:00',
    lastEventAt: '2026-12-02T18:00:00+07:00',
    now: realToday,
  });

  assert.equal(res.isStalled, true);
  assert.match(res.estimatedDelivery, /chậm so với toàn trình cam kết/i);
  assert.equal(res.etaStartDateVi, '10/12/2026');
  assert.equal(res.etaEndDateVi, '11/12/2026');
});

test('formatVnCurrentDateTimeBanner formats real Vietnam date cleanly', () => {
  const banner = formatVnCurrentDateTimeBanner(new Date('2026-12-09T11:37:00+07:00'));
  assert.match(banner, /Thứ 4, ngày 09\/12\/2026 \(11:37 giờ Việt Nam\)/);
});

test('24h express applies ONLY to inner-city routes; HN <-> HCM remains road-only Linehaul (2-3 business days)', () => {
  const innerExpress = classifyTransitRoute({
    originProvince: 'TP. Hồ Chí Minh',
    destinationProvince: 'TP. Hồ Chí Minh',
    serviceType: 'EXPRESS',
  });
  assert.equal(innerExpress.routeZone, 'INTRA_PROVINCE');
  assert.equal(innerExpress.slaMinDays, 0);
  assert.equal(innerExpress.slaMaxDays, 1);
  assert.match(innerExpress.routeLabel, /Hỏa tốc 24h Nội thành/);

  const interProvinceExpress = classifyTransitRoute({
    originProvince: 'TP. Hồ Chí Minh',
    destinationProvince: 'Hà Nội',
    serviceType: 'EXPRESS',
  });
  assert.equal(interProvinceExpress.routeZone, 'NORTH_SOUTH_TRUNK');
  assert.equal(interProvinceExpress.slaMinDays, 2);
  assert.equal(interProvinceExpress.slaMaxDays, 3);
  assert.match(interProvinceExpress.routeLabel, /Linehaul/);
});
