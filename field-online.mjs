import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validPlan } from './field-plans.js';

const regionalUrl = 'https://api.wardogservers.com/v1/regions';
const fallbackRegionalUrl = 'https://metaforge.app/api/wardogs/server-status?summary=1';
const freshFor = 240000;
const keepFor = 600000;
const boardTtl = 7 * 86400000;
const maxBody = 48000;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const shortText = (value, size) => typeof value === 'string' && value.trim().length > 0 &&
  value.trim().length <= size && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null;

export function createRegionalStatus({ fetcher = fetch, now = Date.now } = {}) {
  let cached = null;
  let pending = null;
  let nextAttempt = 0;
  let failure = null;

  async function sample(url, fromDirectSource) {
    const response = await fetcher(url, { signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('upstream');
    const body = await response.json();
    const time = fromDirectSource ? Date.parse(body.meta?.fetchedAt) : body.fetched_at;
    if (!Number.isSafeInteger(time) || time <= 0 || now() - time > keepFor || time > now() + 60000) return null;
    const items = fromDirectSource ? body.data : body.regions;
    const regions = (Array.isArray(items) ? items : Object.values(items || {})).flatMap(row => {
      const name = shortText(row?.name || row?.region || row?.id || row?.code, 50);
      const observed = !fromDirectSource || row?.observed === true;
      const players = observed ? count(row?.players ?? row?.playerCount) : null;
      const capacity = observed ? count(row?.capacity ?? row?.slots) : null;
      const servers = observed ? count(row?.servers ?? row?.serverCount) : null;
      return name ? [{ name, observed, players, capacity, servers }] : [];
    });
    if (!regions.some(row => row.players !== null || row.servers !== null)) return null;
    return {
      updatedAt: new Date(time).toISOString(), time, regions,
      source: fromDirectSource ? 'Wardog Servers' : 'MetaForge',
      incomplete: fromDirectSource && body.meta?.complete !== true,
      upstreamStale: fromDirectSource && body.meta?.stale !== false
    };
  }

  return async () => {
    if (!pending && now() >= nextAttempt) {
      pending = Promise.resolve().then(async () => {
        try {
          const direct = await sample(regionalUrl, true).catch(() => undefined);
          const fallback = direct && !direct.upstreamStale ? null : await sample(fallbackRegionalUrl, false).catch(() => undefined);
          const value = [direct, fallback].filter(Boolean).sort((a, b) => Number(a.upstreamStale) - Number(b.upstreamStale) || b.time - a.time)[0];
          if (value) {
            if (!cached || value.time >= cached.time || cached.upstreamStale && !value.upstreamStale) cached = value;
            failure = null;
          } else failure = direct === null || fallback === null ? 'upstream-no-coverage' : 'unavailable';
        } finally {
          nextAttempt = now() + 60000;
          pending = null;
        }
      });
    }
    if (pending) await pending;
    const age = cached ? now() - cached.time : Infinity;
    if (age > keepFor) return { state: failure || 'unavailable', regions: [], updatedAt: null };
    const { regions, updatedAt, source, incomplete, upstreamStale } = cached;
    return { state: failure || upstreamStale || age > freshFor ? 'stale' : 'live', regions, updatedAt, source, incomplete };
  };
}

export function createServerList({ fetcher = fetch, now = Date.now } = {}) {
  const cache = new Map();
  return async params => {
    const types = ['all', 'official', 'community'];
    const region = params.get('region') || '';
    const type = params.get('type') || 'all';
    const page = Number(params.get('page') || 0);
    const hideFull = params.get('hideFull') === 'true';
    if ((region && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/.test(region)) ||
        !types.includes(type) || !Number.isInteger(page) || page < 0 || page > 100) return null;
    const query = new URLSearchParams({ type, hideFull: String(hideFull), sort: '-players', limit: '15', offset: String(page * 15) });
    if (region) query.set('region', region);
    const key = query.toString();
    const cached = cache.get(key);
    if (cached && now() - cached.cachedAt < 25000) return cached.result;
    const response = await fetcher('https://api.wardogservers.com/v1/servers?' + query, {
      signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('Server list unavailable');
    const body = await response.json();
    const timestamp = Date.parse(body.meta?.fetchedAt);
    if (!Number.isFinite(timestamp) || now() - timestamp > keepFor || timestamp > now() + 60000 || !Array.isArray(body.data)) throw new Error('Server list unavailable');
    const rows = body.data.slice(0, 15).map(row => ({
      name: shortText(row.name, 100) || row.type === 'official' && 'Official' || '—',
      type: types.includes(row.type) ? row.type : null,
      region: shortText(row.region, 50),
      world: shortText(row.map?.base, 32),
      players: count(row.players),
      capacity: count(row.maxPlayers),
      code: typeof row.serverId === 'string' && /^(?:[0-9]{1,64}|[a-f0-9-]{36})$/i.test(row.serverId) ? row.serverId : null,
      passwordProtected: row.passwordProtected === true,
      carried: Date.parse(row.observedAt) < timestamp - 60000
    }));
    const result = { updatedAt: new Date(timestamp).toISOString(), rows, page, hasMore: page < 100 && body.pagination?.hasMore === true,
      complete: body.meta?.complete === true, stale: body.meta?.stale !== false || now() - timestamp > freshFor };
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(key, { cachedAt: now(), result });
    return result;
  };
}

export function json(response, status, value, head = false) {
  const content = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(head ? undefined : content);
}

function sanitizePost(data) {
  if (!data || !['loadout', 'lfg'].includes(data.type)) return null;
  const title = shortText(data.title, 64);
  const author = shortText(data.author, 32);
  const note = typeof data.note === 'string' && data.note.length <= 300 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data.note)
    ? data.note.replace(/\r\n?/g, '\n').trim() : null;
  if (!title || !author || note === null || data.note === undefined) return null;
  if (data.type === 'loadout') {
    if (!validPlan(data.plan) || data.plan.kind !== 'loadout') return null;
    const { weapons, attachments, stock, budget, cells } = data.plan.payload;
    const { version, kind, build, name } = data.plan;
    return { type: data.type, title, author, note, plan: { version, kind, build, name, payload: { weapons, attachments, stock: stock.map(({ id, count }) => ({ id, count })), budget, cells } } };
  }
  const region = shortText(data.region, 32);
  const contact = shortText(data.contact, 64);
  return region && contact ? { type: data.type, title, author, note, region, contact } : null;
}

function tokenDigest(key) { return createHash('sha256').update(key).digest(); }

export function createCommunityHandler(root, { invite = process.env.MAP_COMMUNITY_KEY || '', now = Date.now } = {}) {
  const directory = join(root, '.local-data');
  const file = join(directory, 'field-community.json');
  const configuredDigest = invite ? tokenDigest(invite) : null;
  let queue = Promise.resolve();
  const lastPublication = new Map();

  function authorized(request) {
    if (!configuredDigest) return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress) && !request.headers['x-forwarded-for'];
    const header = request.headers.authorization || '';
    if (!header.startsWith('Bearer ') || header.length > 500) return false;
    return timingSafeEqual(configuredDigest, tokenDigest(header.slice(7)));
  }
  function sameOrigin(request) {
    const origin = request.headers.origin;
    if (!origin || request.headers['sec-fetch-site'] === 'cross-site') return false;
    try { return new URL(origin).host.toLowerCase() === request.headers.host?.toLowerCase(); } catch { return false; }
  }
  async function rows() {
    try {
      const value = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(value)) throw new Error('invalid board file');
      return value.filter(row => Number.isSafeInteger(row?.postedAt) && now() - row.postedAt < boardTtl && sanitizePost(row)).slice(0, 160);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  async function write(data) {
    await mkdir(directory, { recursive: true });
    const temporary = file + '.part';
    await writeFile(temporary, JSON.stringify(data));
    await rename(temporary, file);
  }
  function serialized(action) {
    const pending = queue.then(action);
    queue = pending.catch(() => {});
    return pending;
  }

  return async function community(request, response, pathname) {
    if (pathname !== '/api/local/community') return false;
    if (!['GET', 'POST', 'DELETE'].includes(request.method)) {
      json(response, 405, { error: 'method' });
      return true;
    }
    if (!authorized(request) || request.method !== 'GET' && !sameOrigin(request)) {
      json(response, 401, { error: configuredDigest ? 'invite-required' : 'local-only' });
      return true;
    }
    try {
      if (request.method === 'GET') {
        const list = (await rows()).map(({ editToken, ...row }) => row);
        json(response, 200, { rows: list, retentionDays: 7 });
        return true;
      }
      if (!/^application\/json\b/i.test(request.headers['content-type'] || '')) {
        json(response, 415, { error: 'content-type' });
        return true;
      }
      if (Number(request.headers['content-length']) > maxBody) {
        json(response, 413, { error: 'size' });
        return true;
      }
      let length = 0;
      const chunks = [];
      for await (const chunk of request) {
        length += chunk.length;
        if (length <= maxBody) chunks.push(chunk);
      }
      if (length > maxBody) {
        json(response, 413, { error: 'size' });
        return true;
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
      if (request.method === 'DELETE') {
        if (typeof data?.editToken !== 'string' || typeof data?.id !== 'string') {
          json(response, 400, { error: 'invalid' });
          return true;
        }
        await serialized(async () => {
          const list = await rows();
          const index = list.findIndex(row => row.id === data.id && row.editToken === data.editToken);
          if (index === -1) { json(response, 404, { error: 'not-found' }); return; }
          list.splice(index, 1);
          await write(list);
          json(response, 200, { removed: true });
        });
        return true;
      }
      const safe = sanitizePost(data);
      if (!safe) {
        json(response, 400, { error: 'invalid' });
        return true;
      }
      await serialized(async () => {
        const address = request.socket.remoteAddress || '';
        for (const [ip, time] of lastPublication) if (now() - time >= 1500) lastPublication.delete(ip);
        if (lastPublication.has(address)) { json(response, 429, { error: 'rate-limit' }); return; }
        const row = { ...safe, id: randomUUID(), postedAt: now(), editToken: randomUUID() };
        await write([row, ...(await rows())].slice(0, 160));
        lastPublication.set(address, now());
        json(response, 201, { id: row.id, editToken: row.editToken });
      });
    } catch {
      json(response, 503, { error: 'storage' });
    }
    return true;
  };
}
