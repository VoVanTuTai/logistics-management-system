const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../../services/chatbot-service/node_modules/typescript');

function loadModule(relativePath) {
  const filename = path.resolve(__dirname, '../..', relativePath);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports }, { filename });
  return exports;
}
// Deliberately shuffled: the wrong wards come first, matching the original bug.
const hubs = [
  { code: '07904W001', name: 'Bưu cục Phường An Nhơn', province: 'Thành phố Hồ Chí Minh', ward: 'Phường An Nhơn', district: 'Quận Gò Vấp' },
  { code: '00104W001', name: 'Bưu cục Phường Trung Liệt', province: 'Thành phố Hà Nội', ward: 'Phường Trung Liệt', district: 'Quận Đống Đa' },
  { code: '001001B001', name: 'Bưu cục Hà Nội', province: 'Thành phố Hà Nội' },
  { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Thành phố Hồ Chí Minh' },
  { code: '07912W001', name: 'Bưu cục Phường An Phú Đông', province: 'Thành phố Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12' },
  { code: '00103W001', name: 'Bưu cục Phường Dịch Vọng', province: 'Thành phố Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy' },
];
for (const [app, dataFile] of [['guest-web', 'vietnamAdministrativeData.ts'], ['customer-mobile', 'vietnamProvincesData.ts']]) {
  const { findHubForAddress } = loadModule(`apps/${app}/src/utils/hubMatching.ts`);
  const data = loadModule(`apps/${app}/src/utils/${dataFile}`);
  test(`${app}: An Phú Đông and Dịch Vọng resolve by ward, regardless of catalog ordering`, () => {
    for (const list of [hubs, [...hubs].reverse()]) {
      assert.equal(findHubForAddress(list, 'TP.HCM', 'Phường An Phú Đông (Quận 12)').code, '07912W001');
      assert.equal(findHubForAddress(list, 'Hà Nội', 'Phường Dịch Vọng (Quận Cầu Giấy)').code, '00103W001');
    }
  });
  test(`${app}: changing the selected ward changes the branch in both directions`, () => {
    assert.equal(findHubForAddress(hubs, 'Hồ Chí Minh', 'Phường An Nhơn', 'Quận Gò Vấp').code, '07904W001');
    assert.equal(findHubForAddress(hubs, 'Hồ Chí Minh', 'Phường An Phú Đông', 'Quận 12').code, '07912W001');
    assert.equal(findHubForAddress(hubs, 'Hà Nội', 'Phường Trung Liệt', 'Quận Đống Đa').code, '00104W001');
    assert.equal(findHubForAddress(hubs, 'Hà Nội', 'Phường Dịch Vọng', 'Quận Cầu Giấy').code, '00103W001');
  });
  test(`${app}: unknown ward never silently chooses a different province or the first ward`, () => {
    assert.equal(findHubForAddress(hubs, 'Hà Nội', 'Phường chưa khai báo').code, '001001B001');
    assert.equal(findHubForAddress(hubs, 'Đà Nẵng', 'Phường An Phú Đông'), null);
    assert.equal(findHubForAddress(hubs.filter(h => h.code !== '001001B001'), 'Hà Nội', 'Phường chưa khai báo'), null);
  });
  test(`${app}: inactive exact ward branch is excluded`, () => {
    const list = hubs.map(h => h.code === '00103W001' ? { ...h, isActive: false } : h);
    assert.notEqual(findHubForAddress(list, 'Hà Nội', 'Phường Dịch Vọng').code, '00103W001');
  });
  test(`${app}: AI fallback resolver agrees with actual ward codes`, () => {
    assert.equal(data.resolveHubForAddress('TP. Hồ Chí Minh', 'Phường An Phú Đông', 'Quận 12').hubCode, '07912W001');
    assert.equal(data.resolveHubForAddress('Hà Nội', 'Phường Dịch Vọng', 'Quận Cầu Giấy').hubCode, '00103W001');
  });
  test(`${app}: plain and district-qualified AI ward names are equivalent`, () => {
    const normalize = loadModule(`apps/${app}/src/utils/hubMatching.ts`).normalizeLocation;
    assert.equal(normalize('Phường An Phú Đông'), normalize('Phường An Phú Đông (Quận 12)'));
    assert.equal(normalize('Phường Dịch Vọng'), normalize('Phường Dịch Vọng (Quận Cầu Giấy)'));
    assert.notEqual(normalize('Phường Dịch Vọng'), normalize('Phường Dịch Vọng Hậu'));
  });
  test(`${app}: Phường An Nhơn resolves to 07904W001 (Quận Gò Vấp) even with stale district or provincial hub overlap`, () => {
    const liveLikeHubs = [
      { code: '003S001', name: 'Hub miền Nam', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', district: '' },
      { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', district: '' },
      { code: '07901W001', name: 'Bưu cục Phường Bến Thành', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', district: 'Quận 1' },
      ...hubs,
    ];
    assert.equal(findHubForAddress(liveLikeHubs, 'Thành phố Hồ Chí Minh', 'Phường An Nhơn', 'Quận Gò Vấp').code, '07904W001');
    assert.equal(findHubForAddress(liveLikeHubs, 'Thành phố Hồ Chí Minh', 'Phường An Nhơn', 'TP. Thủ Đức').code, '07904W001');
    assert.equal(findHubForAddress(liveLikeHubs, 'Thành phố Hồ Chí Minh', 'Phường Bến Thành', 'Quận 1').code, '07901W001');
    const hcm = (data.VIETNAM_ADMINISTRATIVE_DATA || data.FALLBACK_VIETNAM_PROVINCES)
      .find((p) => p.name.includes('Hồ Chí Minh'));
    const anNhon = hcm.wards.find((w) => String(w.code) === '26876');
    assert.equal(anNhon.district, 'Quận Gò Vấp');
  });
  test(`${app}: other districts, compound districts, and 63-to-34 legacy provinces resolve accurately`, () => {
    const fullHubs = [
      ...hubs,
      { code: '07903W001', name: 'Bưu cục Phường 13 - Quận 3', province: 'Thành phố Hồ Chí Minh', ward: 'Phường 13', district: 'Quận 3' },
      { code: '07913W001', name: 'Bưu cục Phường 13 - Tân Bình', province: 'Thành phố Hồ Chí Minh', ward: 'Phường 13', district: 'Quận Tân Bình' },
      { code: '07905W001', name: 'Bưu cục Phường 2 - Quận 5', province: 'Thành phố Hồ Chí Minh', ward: 'Phường 2', district: 'Quận 5' },
      { code: '002048B001', name: 'Bưu cục Đà Nẵng', province: 'Thành phố Đà Nẵng' },
      { code: '001031B001', name: 'Bưu cục Hải Phòng', province: 'Thành phố Hải Phòng' },
      { code: '003092B001', name: 'Bưu cục Cần Thơ', province: 'Thành phố Cần Thơ' },
    ];
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường Hạnh Thông', 'Quận Gò Vấp').code, '07904W001');
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường Hạnh Thông', 'Gò Vấp - Bình Thạnh').code, '07904W001');
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường Thới An', 'Quận 12').code, '07912W001');
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường 13', 'Quận 3').code, '07903W001');
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường 13', 'Quận Tân Bình').code, '07913W001');
    assert.equal(findHubForAddress(fullHubs, 'TP.HCM', 'Phường 13', 'Quận 10').code, '003079B001');
    assert.equal(findHubForAddress(fullHubs, 'Tỉnh Quảng Nam', 'Phường Minh An').code, '002048B001');
    assert.equal(findHubForAddress(fullHubs, 'Tỉnh Hải Dương', 'Phường Trần Hưng Đạo').code, '001031B001');
    assert.equal(findHubForAddress(fullHubs, 'Tỉnh Sóc Trăng', 'Phường 1').code, '003092B001');
  });
}
