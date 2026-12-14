import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { createGzip } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, extname, resolve, sep } from 'node:path';

import { createRoomHandler } from './local-rooms.mjs';
import { createSteamPlayersService } from './steam-players.mjs';
import { createPlayerLeaderboard, createPublicPlayer } from './field-tracker.mjs';
import { createCommunityHandler, createRegionalStatus, createServerList, json } from './field-online.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const gzipExtensions = new Set(['.html', '.css', '.js', '.json', '.svg']);
const versionedExtensions = new Set(['.webp', '.glb', '.bin']);
const contentHashes = new Map();
const fileStamp = details => [details.dev, details.ino, details.size, details.mtimeNs, details.ctimeNs].join(':');

async function matchesAssetVersion(file, filename, stamp, version) {
  if (!/^[a-f0-9]{64}$/.test(version)) return false;
  let record = contentHashes.get(filename);
  if (record?.stamp !== stamp) {
    const hash = (async () => {
      const checksum = createHash('sha256');
      for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) checksum.update(chunk);
      if (fileStamp(await file.stat({ bigint: true })) !== stamp) return null;
      return checksum.digest('hex');
    })();
    record = { stamp, hash };
    if (contentHashes.size >= 8192) contentHashes.delete(contentHashes.keys().next().value);
    contentHashes.set(filename, record);
  }
  try {
    return await record.hash === version;
  } catch {
    if (contentHashes.get(filename) === record) contentHashes.delete(filename);
    return false;
  }
}
const roomHandler = createRoomHandler(root);
const getSteamPlayers = createSteamPlayersService();
const getRegionalStatus = createRegionalStatus();
const getServerList = createServerList();
const getPlayerLeaderboard = createPlayerLeaderboard();
const getPublicPlayer = createPublicPlayer();
const communityHandler = createCommunityHandler(root);
const server = createServer(async (request, response) => {
  let file;
  try {
    const url = new URL(request.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.includes('\\')) { response.writeHead(403).end('Forbidden'); return; }
    if (await roomHandler(request, response, pathname) || await communityHandler(request, response, pathname)) return;
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }
    if (pathname === '/api/wardogs/regions') {
      json(response, 200, await getRegionalStatus(), request.method === 'HEAD');
      return;
    }
    if (pathname === '/api/wardogs/servers') {
      const head = request.method === 'HEAD';
      try {
        const result = await getServerList(url.searchParams);
        if (result) json(response, 200, result, head);
        else json(response, 400, { error: 'invalid' }, head);
      } catch { json(response, 503, { error: 'unavailable' }, head); }
      return;
    }
    if (pathname === '/api/wardogs/leaderboard' || pathname === '/api/wardogs/player') {
      const head = request.method === 'HEAD';
      try {
        const result = pathname.endsWith('/leaderboard')
          ? await getPlayerLeaderboard(url.searchParams)
          : await getPublicPlayer(url.searchParams.get('steamId'));
        if (result) json(response, 200, result, head);
        else json(response, 400, { error: 'invalid' }, head);
      } catch {
        json(response, 503, { error: 'unavailable' }, head);
      }
      return;
    }
    if (pathname === '/api/steam/players') {
      const content = JSON.stringify(await getSteamPlayers());
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(content), 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : content);
      return;
    }
    if (pathname === '/api/local/health') {
      const content = JSON.stringify({ app: 'wardogs-local-map', version: '3.1', backend: 'node', capabilities: ['local-rooms', 'sse', 'field-community', 'wardogs-regions', 'wardogs-servers', 'wardogs-tracker'] });
      response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(content), 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : content);
      return;
    }
    const filename = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(root + sep) || pathname.includes('\0') || pathname.split('/').some(segment => segment.startsWith('.'))) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    file = await open(filename, 'r');
    let details = await file.stat({ bigint: true });
    if (!details.isFile()) {
      response.writeHead(404).end('Not found');
      return;
    }
    const extension = extname(filename);
    const versions = url.searchParams.getAll('v');
    let immutable = false;
    if (pathname.startsWith('/assets/') && versionedExtensions.has(extension) && versions.length === 1) {
      const stamp = fileStamp(details);
      const verified = await matchesAssetVersion(file, filename, stamp, versions[0]);
      details = await file.stat({ bigint: true });
      // Serve from the handle that was checked, including after an asset is replaced by rename.
      immutable = verified && fileStamp(details) === stamp;
    }
    if (response.destroyed) return;
    const etag = immutable ? '"' + versions[0] + '"' : 'W/"' + details.size.toString(16) + '-' + details.mtimeNs.toString(16) + '"';
    const compressed = gzipExtensions.has(extension) && /(?:^|,)\s*gzip(?:\s*;|,|$)/i.test(request.headers['accept-encoding'] || '');
    const headers = { 'Content-Type': mimeTypes[extension] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff', ETag: etag, 'Last-Modified': details.mtime.toUTCString(), Vary: 'Accept-Encoding' };
    if (compressed) headers['Content-Encoding'] = 'gzip';
    const condition = request.headers['if-none-match'];
    const unchanged = condition ? condition.split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag.replace(/^W\//, '')) : request.headers['if-modified-since'] && Number(details.mtimeMs / 1000n) <= Math.floor(Date.parse(request.headers['if-modified-since']) / 1000);
    if (unchanged) { response.writeHead(304, headers).end(); return; }
    response.writeHead(200, compressed ? headers : { ...headers, 'Content-Length': details.size.toString() });
    if (request.method === 'HEAD') { response.end(); return; }
    const stream = file.createReadStream({ start: 0 });
    file = null;
    stream.on('error', error => response.destroy(error));
    response.on('close', () => stream.destroy());
    if (compressed) stream.pipe(createGzip()).pipe(response);
    else stream.pipe(response);
  } catch {
    if (!response.headersSent) response.writeHead(404);
    response.end('Not found');
  } finally {
    if (file) await file.close().catch(() => {});
  }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Set PORT to another port and retry.` : error.message);
  process.exitCode = 1;
});
server.listen(port, process.env.MAP_HOST || '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port;
  console.log('WARDOGS local map: ' + url + '\nPress Ctrl+C to stop.');
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('explorer.exe', [url], { detached: true, windowsHide: true, stdio: 'ignore' });
    browser.on('error', () => console.log('Open the local URL manually.'));
    browser.unref();
  }
});
