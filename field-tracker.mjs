const api = 'https://wardogstracker.gg/api/v1';
const sorts = ['level', 'xp', 'cash', 'gold', 'unlocks'];
const roles = { assault: 'Infantry', medic: 'Medic', recon: 'Recon', support: 'Support', driver: 'Driver', pilot: 'Pilot' };
const pageSize = 15;
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const steamId64 = value => typeof value === 'string' && /^\d{17}$/.test(value);
const label = value => typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value)
  ? value.trim().slice(0, 100) : null;

function syncedTime(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function cachedRequest(now, load) {
  const entries = new Map();
  const pending = new Map();

  return key => {
    const cached = entries.get(key);
    if (cached && now() - cached.time < 90000) return Promise.resolve(cached.result);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 16) return Promise.reject(new Error('Tracker busy'));

    const request = load(key).then(sample => {
      const time = now();
      const result = { ...sample, checkedAt: new Date(time).toISOString(), stale: false };
      entries.delete(key);
      if (entries.size >= 64) entries.delete(entries.keys().next().value);
      entries.set(key, { result, time });
      return result;
    }).catch(error => {
      if (cached && now() - cached.time < 900000) return { ...cached.result, stale: true };
      throw error;
    }).finally(() => pending.delete(key));

    pending.set(key, request);
    return request;
  };
}

function trackerRequest(fetcher, path) {
  return fetcher(api + path, { signal: AbortSignal.timeout(3500), headers: { Accept: 'application/json' } });
}

function playerStats(stats) {
  return {
    level: number(stats.wardogLevel),
    xp: number(stats.careerXp),
    cash: number(stats.cash),
    gold: number(stats.gold),
    unlocks: number(stats.unlocks),
    syncedAt: syncedTime(stats.syncedAt)
  };
}

export function createPlayerLeaderboard({ fetcher = fetch, now = Date.now } = {}) {
  const loadPage = cachedRequest(now, async queryString => {
    const response = await trackerRequest(fetcher, '/leaderboard?' + queryString);
    if (!response.ok) throw new Error('Leaderboard unavailable');

    const body = await response.json();
    const query = new URLSearchParams(queryString);
    const offset = Number(query.get('offset'));
    const total = number(body.total);
    if (total === null || body.sort !== query.get('sort') || body.offset !== offset || !Array.isArray(body.players)) {
      throw new Error('Invalid leaderboard response');
    }

    const rows = [];
    for (const row of body.players.slice(0, pageSize)) {
      const name = label(row?.name);
      const rank = number(row?.rank);
      if (!steamId64(row?.steamId) || !name || !rank) continue;
      rows.push({ steamId: row.steamId, name, rank, ...playerStats(row) });
    }
    if (body.players.length && !rows.length) throw new Error('No usable leaderboard rows');

    const nextOffset = offset + pageSize;
    return { rows, total, hasMore: nextOffset < total && nextOffset <= 10000 };
  });

  return async params => {
    const sort = params.get('sort') ?? 'level';
    const page = params.get('page') ?? '0';
    if (!sorts.includes(sort) || !/^\d{1,3}$/.test(page)) return null;
    const offset = Number(page) * pageSize;
    if (offset > 10000) return null;
    return loadPage(new URLSearchParams({ sort, limit: String(pageSize), offset: String(offset) }).toString());
  };
}

async function unlocksFromTracker(fetcher, steamId) {
  try {
    const response = await trackerRequest(fetcher, '/players/' + steamId + '/unlocks');
    if (!response.ok) return null;
    const body = await response.json();
    if (body.steamId !== steamId || !Array.isArray(body.unlocks?.items)) return null;
    const ids = body.unlocks.items.slice(0, 2000).map(row => row?.gameId)
      .filter(id => typeof id === 'string' && /^[a-z0-9._-]{1,100}$/i.test(id))
      .map(id => id.toLowerCase());
    return [...new Set(ids)];
  } catch {
    return null;
  }
}

export function createPublicPlayer({ fetcher = fetch, now = Date.now } = {}) {
  const loadPlayer = cachedRequest(now, async steamId => {
    const response = await trackerRequest(fetcher, '/players/' + steamId);
    if (response.status === 404) return { found: false };
    if (!response.ok) throw new Error('Player profile unavailable');
    const { player } = await response.json();
    const name = label(player?.name);
    if (player?.steamId !== steamId || !name || !player.stats) throw new Error('Invalid player response');

    const stats = playerStats(player.stats);
    const levels = {};
    if (stats.level !== null) levels.Wardog = stats.level;
    for (const [source, role] of Object.entries(roles)) {
      const level = number(player.stats.roles?.[source]?.level);
      if (level !== null) levels[role] = level;
    }
    const unlockIds = stats.unlocks === 0 ? [] : await unlocksFromTracker(fetcher, steamId);
    return { found: true, player: { steamId, name, levels, unlockIds, ...stats } };
  });
  return async steamId => steamId64(steamId) ? loadPlayer(steamId) : null;
}
