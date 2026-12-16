import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { releasesDir } from './lib/mobile-downloads.mjs';

const [app, version, build, source] = process.argv.slice(2);
if (!['customer', 'courier'].includes(app) || !/^\d+\.\d+\.\d+$/.test(version || '') || !/^\d+$/.test(build || '')) {
  throw new Error('Usage: node scripts/publish-mobile-download.mjs customer|courier VERSION BUILD HTTPS_EXPO_APK_URL');
}
const url = new URL(source);
if (url.protocol !== 'https:' || url.hostname !== 'expo.dev' || !url.pathname.startsWith('/artifacts/eas/') || !url.pathname.endsWith('.apk')) throw new Error('Expected a verified Expo APK artifact URL.');
fs.mkdirSync(releasesDir, { recursive: true });
const file = `nexus-${app}-${version}-${build}.apk`;
const target = path.join(releasesDir, file);
const temporary = target + '.' + process.pid + '.tmp';
const lockPath = path.join(releasesDir, 'publish.lock');
let ownsLock = false;
try {
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!response.ok || !response.body) throw new Error(`Download failed: ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temporary, { flags: 'wx' }));
  const fd = fs.openSync(temporary, 'r'); const signature = Buffer.alloc(4);
  try { fs.readSync(fd, signature, 0, 4, 0); } finally { fs.closeSync(fd); }
  if (!signature.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw new Error('The downloaded file is not an APK/ZIP.');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(temporary)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  fs.closeSync(fs.openSync(lockPath, 'wx')); ownsLock = true;
  let manifest = {};
  const manifestPath = path.join(releasesDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest[app] && Number(build) < Number(manifest[app].build)) throw new Error('Refusing to replace a release with an older build.');
  if (fs.existsSync(target)) {
    const existingHash = createHash('sha256');
    for await (const chunk of fs.createReadStream(target)) existingHash.update(chunk);
    if (existingHash.digest('hex') !== sha256) throw new Error('A different APK already exists for this version/build.');
    fs.unlinkSync(temporary);
  } else fs.renameSync(temporary, target);
  manifest[app] = { version, build, file, sha256, publishedAt: new Date().toISOString() };
  const next = manifestPath + '.' + process.pid + '.tmp';
  fs.writeFileSync(next, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(next, manifestPath);
  console.log(`Published ${app} ${version} (${build}); SHA-256 ${sha256}`);
} finally {
  if (ownsLock) fs.unlinkSync(lockPath);
  if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
}
