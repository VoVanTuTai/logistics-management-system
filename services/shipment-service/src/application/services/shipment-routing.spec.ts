import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { enrichShipmentMetadataCoordinates } from './shipments.service';

const input = () => ({
  sender: { province: 'Thành phố Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12', hubCode: '07904W001' },
  receiver: { province: 'Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy', hubCode: '00104W001' },
  originHubCode: '07904W001', destinationHubCode: 'HUB-HN-001',
  routing: { originHubCode: '07904W001', destinationHubCode: '001001B001' },
  package: { itemName: 'Giày', weightKg: 3 }, codAmount: 450000,
});
function assertConsistent(meta: any) {
  assert.equal(meta.sender.hubCode, '07912W001');
  assert.equal(meta.originHubCode, meta.sender.hubCode);
  assert.equal(meta.senderHubCode, meta.sender.hubCode);
  assert.equal(meta.routing.originHubCode, meta.sender.hubCode);
  assert.match(meta.sender.resolvedHubName, /An Phú Đông/);
  assert.equal(meta.originHubName, meta.sender.resolvedHubName);
  assert.equal(meta.receiver.hubCode, '00103W001');
  assert.equal(meta.destinationHubCode, meta.receiver.hubCode);
  assert.equal(meta.receiverHubCode, meta.receiver.hubCode);
  assert.equal(meta.routing.destinationHubCode, meta.receiver.hubCode);
  assert.match(meta.receiver.resolvedHubName, /Dịch Vọng/);
  assert.equal(meta.destinationHubName, meta.receiver.resolvedHubName);
}

test('ward selection corrects stale branch codes and aligns nested, routing and detail metadata', () => {
  const original = input();
  const snapshot = JSON.stringify(original);
  const meta: any = enrichShipmentMetadataCoordinates(original);
  assertConsistent(meta);
  assert.equal(meta.sender.latitude, 10.867);
  assert.equal(meta.receiver.latitude, 21.0336);
  assert.deepEqual(meta.package, original.package);
  assert.equal(meta.codAmount, 450000);
  assert.equal(JSON.stringify(original), snapshot);
});

test('missing codes use the named ward rather than provincial centre coordinates', () => {
  const meta = input();
  delete (meta.sender as any).hubCode;
  delete (meta.receiver as any).hubCode;
  assertConsistent(enrichShipmentMetadataCoordinates(meta));
});

test('district-qualified ward names resolve consistently for mobile addresses', () => {
  const meta = input();
  meta.sender.ward += ' (Quận 12)';
  meta.receiver.ward += ' (Quận Cầu Giấy)';
  delete (meta.sender as any).district;
  delete (meta.receiver as any).district;
  assertConsistent(enrichShipmentMetadataCoordinates(meta));
});

test('lowercase unaccented ward names and TP.HCM abbreviation resolve correctly', () => {
  const meta = input();
  Object.assign(meta.sender, { province: 'TP.HCM', ward: 'phuong an phu dong', district: 'quan 12' });
  Object.assign(meta.receiver, { province: 'ha noi', ward: 'phuong dich vong', district: 'quan cau giay' });
  assertConsistent(enrichShipmentMetadataCoordinates(meta));
});

test('counter drop-off preserves the selected branch instead of the sender residence branch', () => {
  const meta: any = enrichShipmentMetadataCoordinates({ ...input(), pickupType: 'DROP_OFF' });
  assert.equal(meta.sender.hubCode, '07904W001');
  assert.equal(meta.receiver.hubCode, '00103W001');
});

test('real coordinates remain intact while routing follows the selected ward', () => {
  const meta: any = enrichShipmentMetadataCoordinates(input(), { pickupLatitude: 10.861, pickupLongitude: 106.697, deliveryLatitude: 21.03, deliveryLongitude: 105.79 });
  assertConsistent(meta);
  assert.equal(meta.sender.latitude, 10.861);
  assert.equal(meta.receiver.latitude, 21.03);
});

test('numeric wards in different districts retain their distinct branches', () => {
  for (const [district, code] of [['Quận 3', '07903W001'], ['Quận Tân Bình', '07913W001']]) {
    const meta: any = enrichShipmentMetadataCoordinates({ sender: { province: 'Hồ Chí Minh', ward: 'Phường 13', district } });
    assert.equal(meta.sender.hubCode, code);
  }
});

test('Phường An Nhơn routes to 07904W001 even if a client sends stale district TP. Thủ Đức and provincial hubCode', () => {
  const meta: any = enrichShipmentMetadataCoordinates({
    sender: {
      province: 'Thành phố Hồ Chí Minh',
      ward: 'Phường An Nhơn',
      district: 'TP. Thủ Đức',
      address: '123 Dương Quảng Hàm, Phường An Nhơn, Thành phố Hồ Chí Minh',
      hubCode: '003079B001',
    },
    receiver: {
      province: 'Thành phố Hồ Chí Minh',
      ward: 'Phường An Nhơn',
      district: 'TP. Thủ Đức',
      address: '456 Dương Quảng Hàm, Phường An Nhơn, Thành phố Hồ Chí Minh',
      hubCode: '003079B001',
    },
    originHubCode: '003079B001',
    destinationHubCode: '003079B001',
    routing: { originHubCode: '003079B001', destinationHubCode: '003079B001' },
  });
  assert.equal(meta.sender.hubCode, '07904W001');
  assert.equal(meta.receiver.hubCode, '07904W001');
  assert.equal(meta.originHubCode, '07904W001');
  assert.equal(meta.destinationHubCode, '07904W001');
  assert.equal(meta.routing.originHubCode, '07904W001');
  assert.equal(meta.routing.destinationHubCode, '07904W001');
  assert.equal(meta.sender.latitude, 10.84);
  assert.equal(meta.sender.longitude, 106.68);
});

test('other wards in districts with a branch hub route to that district hub (and never fall back to HCM central)', () => {
  const cases: Array<[Record<string, any>, string]> = [
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Hạnh Thông', district: 'Quận Gò Vấp', hubCode: '003079B001' }, '07904W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường 10', district: 'Quận Gò Vấp', hubCode: 'HUB-HCM-001' }, '07904W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Thới An', district: 'Quận 12' }, '07912W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Tân Định', district: 'Quận 1' }, '07901W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Xuân Hoà', district: 'Quận 3' }, '07903W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Chợ Lớn', district: 'Quận 5' }, '07905W001'],
    [{ province: 'Thành phố Hồ Chí Minh', ward: 'Phường Tân Sơn Nhất', district: 'Quận Tân Bình' }, '07913W001'],
    [{ province: 'Thành phố Hà Nội', ward: 'Phường Ô Chợ Dừa', district: 'Quận Đống Đa' }, '00104W001'],
    [{ province: 'Thành phố Đà Nẵng', ward: 'Phường Thanh Bình', district: 'Quận Hải Châu' }, '04801W002'],
    [{ province: 'Thành phố Đà Nẵng', ward: 'Phường Phước Mỹ', district: 'Quận Sơn Trà' }, '04802W001'],
  ];
  for (const [sender, expectedHub] of cases) {
    const meta: any = enrichShipmentMetadataCoordinates({ sender });
    assert.equal(meta.sender.hubCode, expectedHub, `Failed for ${JSON.stringify(sender)}`);
  }
});

test('districts without a ward hub route cleanly to their provincial hub (never misrouted by province-center coords or stale ward codes)', () => {
  const q7: any = enrichShipmentMetadataCoordinates({
    sender: { province: 'Thành phố Hồ Chí Minh', ward: 'Phường Tân Phong', district: 'Quận 7', hubCode: '07904W001' },
  });
  assert.equal(q7.sender.hubCode, '003079B001');

  const q10Ward13: any = enrichShipmentMetadataCoordinates({
    sender: { province: 'Thành phố Hồ Chí Minh', ward: 'Phường 13', district: 'Quận 10' },
  });
  assert.equal(q10Ward13.sender.hubCode, '003079B001');

  const haDong: any = enrichShipmentMetadataCoordinates({
    sender: { province: 'Thành phố Hà Nội', ward: 'Phường Quang Trung', district: 'Quận Hà Đông' },
  });
  assert.equal(haDong.sender.hubCode, '001001B001');
});

test('free-text addresses without separate ward/district fields still resolve to the exact branch hub', () => {
  const meta: any = enrichShipmentMetadataCoordinates({
    sender: { province: 'TP.HCM', address: '123 Quang Trung, P.10, Q. Gò Vấp, TP.HCM' },
    receiver: { province: 'Đà Nẵng', address: '45 Nguyễn Tất Thành, Phường Thanh Bình, Q. Hải Châu, Đà Nẵng' },
  });
  assert.equal(meta.sender.hubCode, '07904W001');
  assert.equal(meta.receiver.hubCode, '04801W002');
});

test('all provinces and 63-to-34 legacy province names resolve to their own provincial hub (never HCM)', () => {
  const cases: Array<[string, string]> = [
    ['Thành phố Cần Thơ', '003092B001'],
    ['Thành phố Hải Phòng', '001031B001'],
    ['Tỉnh Đồng Nai', '003075B001'],
    ['Tỉnh Thừa Thiên Huế', '002046B001'],
    ['Tỉnh Quảng Nam', '002048B001'],
    ['Tỉnh Hải Dương', '001031B001'],
    ['Tỉnh Long An', '003080B001'],
    ['Tỉnh Kiên Giang', '003091B001'],
    ['Tỉnh Bình Dương', '003079B001'],
  ];
  for (const [province, expectedHub] of cases) {
    const meta: any = enrichShipmentMetadataCoordinates({
      sender: { province, ward: 'Phường Trung Tâm' },
    });
    assert.equal(meta.sender.hubCode, expectedHub, `Province "${province}" should resolve to ${expectedHub}`);
  }
});

test('dynamic live masterdata ward hubs are honored automatically without hardcoded entries', () => {
  const meta: any = enrichShipmentMetadataCoordinates(
    { sender: { province: 'Thành phố Hồ Chí Minh', ward: 'Phường Tân Phong', district: 'Quận 7' } },
    undefined,
    [
      {
        code: '07907W001',
        name: 'Bưu cục Phường Tân Phong - Quận 7',
        level: 3,
        province: 'Thành phố Hồ Chí Minh',
        district: 'Quận 7',
        ward: 'Phường Tân Phong',
        latitude: 10.7295,
        longitude: 106.7058,
        isActive: true,
      },
    ],
  );
  assert.equal(meta.sender.hubCode, '07907W001');
  assert.equal(meta.sender.latitude, 10.7295);
});
