// Run after EAS finishes: node scripts/publish-latest-mobile.mjs customer|courier|both
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const choice = process.argv[2];
if (!['customer', 'courier', 'both'].includes(choice)) throw new Error('Choose customer, courier, or both.');
for (const app of choice === 'both' ? ['customer', 'courier'] : [choice]) {
  const cwd = path.join(root, 'apps', app + '-mobile');
  const result = execFileSync(path.join(cwd, 'node_modules/.bin/eas'), [
    'build:list', '--platform', 'android', '--status', 'finished', '--distribution', 'internal', '--limit', '10', '--json', '--non-interactive',
  ], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 60000 });
  const expected = 'com.nexuslogistics.' + app + 'mobile';
  const build = JSON.parse(result).find(value => value.appIdentifier === expected && value.artifacts?.applicationArchiveUrl?.endsWith('.apk'));
  if (!build) throw new Error(`No finished ${app} APK found.`);
  execFileSync(process.execPath, [path.join(root, 'scripts/publish-mobile-download.mjs'), app, build.appVersion, build.appBuildVersion, build.artifacts.applicationArchiveUrl], {
    cwd: root, stdio: 'inherit', timeout: 360000,
  });
}
