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
