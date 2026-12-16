import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const releasesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.local/mobile-releases');

// Read the manifest on each request so publishing does not require a restart.
export function handleMobileDownload(req, res, pathname) {
  if (!pathname.startsWith('/downloads/')) return false;
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return true;
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(releasesDir, 'manifest.json'), 'utf8'));
    const app = /^\/downloads\/(customer|courier)\/?$/.exec(pathname)?.[1];
    if (app && manifest[app]) {
      res.writeHead(302, { Location: '/downloads/files/' + encodeURIComponent(manifest[app].file) });
      res.end(); return true;
    }
    const file = /^\/downloads\/files\/([^/]+\.apk)$/.exec(pathname)?.[1];
    // Only published files may be downloaded, never arbitrary paths.
    if (!file || path.basename(file) !== file || !Object.values(manifest).some(release => release.file === file)) throw new Error('Unknown release');
    const target = path.join(releasesDir, file);
    const { size } = fs.statSync(target);
    let start = 0; let end = size - 1; let status = 200;
    if (req.headers.range) {
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!range || Number(range[1]) >= size || (range[2] && Number(range[2]) < Number(range[1]))) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return true;
      }
      start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), size - 1) : end; status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.writeHead(status, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': end - start + 1,
      'Content-Disposition': `attachment; filename="${file}"`, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') res.end();
    else { const stream = fs.createReadStream(target, { start, end }); stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res); }
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Chưa có bản tải xuống. Vui lòng thử lại sau.');
  }
  return true;
}
