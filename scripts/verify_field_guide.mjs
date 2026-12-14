import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { compatibleAmmo, compatibleSlots, estimateDamage, indexGame, loadoutTotals, mergePlayerProgress, purchasePlan, searchEntries } from '../field-data.js';
import { decodePlan, emptyPlan, encodePlan, inspectBase, mergeFieldState, validPlan } from '../field-plans.js';
import { createCommunityHandler, createRegionalStatus, createServerList } from '../field-online.mjs';
import { createPlayerLeaderboard, createPublicPlayer } from '../field-tracker.mjs';
import { decodeShare, encodeShare } from '../map-workspace.js';
import { validShape } from '../tactical-drawing.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const json = async path => JSON.parse(await read(path));
const index = await json('data/game-index.json');
const raw = await json('data/' + index.file);
const patches = await json('data/patches.json');
const game = indexGame(raw, patches);
const icons = await json('data/icons-26615518.json');
const atlas = await readFile(new URL('../assets/' + icons.image, import.meta.url));
assert.equal(createHash('sha256').update(atlas).digest('hex'), icons.imageSha256);
assert.equal(Object.keys(icons.icons).length, 408);
const bandage = game.entries.get('id.item.bandage');
assert.ok(icons.icons[bandage.icon.toLowerCase()]);
assert.equal(game.compatibility.size, 40);
assert.ok(searchEntries(game, '绷带', 'medical').includes(bandage));
assert.equal(bandage.offers[0].originalPrice, 200);
assert.equal(bandage.offers[0].price, 180);
assert.equal(bandage.offers[0].patch.version, '0.31');
assert.equal(purchasePlan(game.entries.get('id.item.50cal'), 6).price, 400);
const m249 = game.entries.get('id.item.m249');
assert.equal(m249.offers.length, 0);
const m249Quote = purchasePlan(m249, 2);
assert.equal(m249Quote.price, 5600);
assert.equal(m249Quote.quantity, 2);
assert.equal(m249Quote.originalPrice, null);
assert.equal(m249Quote.announcementOnly, true);
assert.equal(purchasePlan(indexGame({ ...raw, build: raw.build + 1 }, patches).entries.get(m249.id), 1), null);
const withVendor = { ...raw, items: raw.items.map(item => item === m249.item ? {
  ...item, vendor: [{ tag: item.id, price: 2900, amount: 1, categories: [] }]
} : item) };
const vendorQuote = purchasePlan(indexGame(withVendor, patches).entries.get(m249.id), 1);
assert.equal(vendorQuote.price, 2900);
assert.ok(!vendorQuote.announcementOnly);
assert.equal(game.entries.get('vehicle.variant.land.tracked.tnk_01.heavy').item.unlock.level, 200);
assert.equal(game.entries.get('vehicle.variant.land.tracked.tnk_01.heavy').changes[0].after, 45);

const primary = game.entries.get('id.item.ak74m');
assert.equal(primary.changes.find(change => change.field === 'vendorPrice').after, 800);
assert.equal(purchasePlan(primary, 1), null);
const magazine = game.entries.get('id.item.ak74mmagazine');
const slots = compatibleSlots(game, primary.weapon);
assert.ok(slots.some(slot => slot.slot === 'Magazine' && slot.options.includes(magazine)));
assert.ok(!slots.some(slot => slot.options.some(row => row.id === 'id.item.m249magazine')));
const ammo = game.entries.get('id.item.545mm');
assert.ok(compatibleAmmo(game, primary.weapon).includes(ammo));
assert.ok(!compatibleAmmo(game, primary.weapon).some(row => row.id === 'id.item.556mm'));
assert.ok(estimateDamage(game, primary, ammo, 'Torso.Middle', 100, 100).damage >
  estimateDamage(game, primary, ammo, 'Torso.Middle', 1200, 100).damage);
const plan = emptyPlan('loadout', game.build);
plan.name = '小队配装';
plan.payload.weapons.primary = primary.id;
plan.payload.stock.push({ id: bandage.id, count: 6 });
const totals = loadoutTotals(game, plan.payload);
assert.equal(totals.cost, 1080);
assert.equal(totals.cells, 2);
assert.ok(totals.missingCost.includes(primary.name));
const totalsWithM249 = loadoutTotals(game, { ...plan.payload, weapons: { primary: m249.id } });
assert.equal(totalsWithM249.cost, 3880);
assert.deepEqual(totalsWithM249.missingCost, []);
assert.deepEqual(decodePlan(encodePlan(plan)), plan);
assert.throws(() => decodePlan('bad!!'));
assert.equal(validPlan({ ...plan, payload: { ...plan.payload, cells: -1 } }), false);
assert.equal(mergeFieldState({ plans: [], levels: {}, unlocked: [] }, { plans: [{ id: 'test', plan }], levels: { Recon: 8 }, unlocked: [] }).levels.Recon, 8);

const base = emptyPlan('base', game.build);
base.payload.map = 'sabatulo';
base.payload.anchor = [0, 2048];
const buildable = [...game.entries.values()].find(row => row.id === 'id.buildable.airraidshelter');
base.payload.placements = [50, 51, 90].map((x, i) => ({ x, y: 50, item: buildable.id, rotation: i * 15, id: 'base-' + i }));
assert.equal(inspectBase(game, base.payload).invalid.size, 2);
assert.equal(inspectBase(game, base.payload).cost, 600);
assert.deepEqual(decodePlan(encodePlan(base)), base);

const sandbox = { window: {} };
for (const script of ['map-data.js', 'data/objectives.js', 'map-objectives.js']) runInNewContext(await read(script), sandbox);
assert.equal(sandbox.window.WARDOGS_MAPS.sabatulo.points.length, 57);
assert.equal(sandbox.window.WARDOGS_MAPS.zestafona.control.length, 5);
assert.equal(sandbox.window.WARDOGS_MAPS.ozeti.control[1].weight, 0);
const route = { map: 'sabatulo', layers: { towers: true }, route: [[10, 20], [30, 40]] };
assert.deepEqual(decodeShare(encodeShare(route)), route);
assert.throws(() => decodeShare(encodeShare({ ...route, route: [[-1, 0], [0, 0]] })));
assert.ok(validShape({ id: 'shape-new', mapId: 'sabatulo', type: 'line', width: 1, color: '#d5ed79', points: route.route, text: '' }));
console.log('PASS: exported vs patched values, catalog search, compatible items, burden, damage curve, bases, plan links and map sharing');

let clock = Date.UTC(2026, 11, 4);
const fallback = { fetched_at: 0, regions: [] };
let captured = { data: [], meta: { fetchedAt: new Date(clock).toISOString() } };
const getStatus = createRegionalStatus({
  now: () => clock, fetcher: async url => ({ ok: true, json: async () => url.includes('wardogservers') ? captured : fallback })
});
assert.equal((await getStatus()).state, 'upstream-no-coverage');
clock += 60000;
captured = { meta: { fetchedAt: new Date(clock).toISOString(), complete: false, stale: false }, data: [
  { region: 'eu-central', observed: true, playerCount: 0, serverCount: 1 },
  { region: 'asia-east', observed: false, playerCount: 0, serverCount: 0 }
] };
const live = await getStatus();
assert.equal(live.state, 'live');
assert.equal(live.source, 'Wardog Servers');
assert.equal(live.incomplete, true);
assert.equal(live.regions[0].players, 0);
assert.equal(live.regions[1].players, null);
clock += 130000;
captured = { data: [], meta: {} };
assert.equal((await getStatus()).state, 'stale');
clock += 800000;
assert.equal((await getStatus()).updatedAt, null);

let upstream;
const servers = createServerList({ now: () => clock, fetcher: async url => {
  upstream = new URL(url);
  return { ok: true, json: async () => ({
    data: [{ name: 'QA', type: 'official', serverId: '001234', players: 0, maxPlayers: 100, observedAt: new Date(clock).toISOString() }],
    meta: { fetchedAt: new Date(clock).toISOString(), stale: false, complete: true }, pagination: { hasMore: true }
  }) };
}});
assert.equal(await servers(new URLSearchParams({ page: '101' })), null);
const browser = await servers(new URLSearchParams({ region: 'eu-central', type: 'official', page: '2', hideFull: 'true' }));
assert.equal(browser.rows[0].code, '001234');
assert.equal(browser.rows[0].players, 0);
assert.equal(upstream.searchParams.get('offset'), '30');
assert.equal(upstream.searchParams.get('hideFull'), 'true');

const steamId = '76561198000000001';
let trackerClock = Date.UTC(2026, 11, 3);
let trackerRequests = 0;
let trackerFailed = false;
const playerRow = { steamId, rank: 1, name: 'QA', wardogLevel: 20, careerXp: 900, cash: 0, gold: 0, unlocks: 2,
  syncedAt: '2026-12-02T12:00:00Z' };
const getLeaderboard = createPlayerLeaderboard({
  now: () => trackerClock,
  async fetcher(url) {
    trackerRequests++;
    const request = new URL(url);
    if (trackerFailed) return { ok: false };
    assert.equal(request.origin, 'https://wardogstracker.gg');
    assert.equal(request.searchParams.get('limit'), '15');
    return { ok: true, json: async () => ({
      sort: request.searchParams.get('sort'), offset: Number(request.searchParams.get('offset')), total: 24,
      players: [playerRow, { ...playerRow, steamId: '2' }]
    }) };
  }
});
assert.equal(await getLeaderboard(new URLSearchParams({ sort: 'name' })), null);
assert.equal(await getLeaderboard(new URLSearchParams({ page: '999' })), null);
const xp = new URLSearchParams({ sort: 'xp' });
const [page1, concurrent] = await Promise.all([getLeaderboard(xp), getLeaderboard(xp)]);
assert.equal(trackerRequests, 1);
assert.equal(page1, concurrent);
assert.equal(page1.rows.length, 1);
assert.equal(page1.rows[0].cash, 0);
assert.equal(page1.rows[0].syncedAt, '2026-12-02T12:00:00.000Z');
assert.equal(page1.hasMore, true);
assert.equal((await getLeaderboard(new URLSearchParams({ page: '1' }))).hasMore, false);

trackerClock += 90001;
trackerFailed = true;
const stale = await getLeaderboard(xp);
assert.equal(stale.stale, true);
assert.equal(stale.checkedAt, page1.checkedAt);
trackerClock += 900000;
await assert.rejects(getLeaderboard(xp));

let unlockAvailable = true;
const unlockedItem = game.items.find(item => item.unlock && item.unlock.role === 'Infantry');
assert.ok(unlockedItem);
const getPlayer = createPublicPlayer({ now: () => trackerClock, fetcher: async url => {
  if (url.endsWith('00002')) return { ok: false, status: 404 };
  if (url.endsWith('/unlocks')) return unlockAvailable ? { ok: true, json: async () => ({
    steamId, unlocks: { items: [{ gameId: unlockedItem.id }, { gameId: unlockedItem.id }, { gameId: '../secret' }] }
  }) } : { ok: false };
  return { ok: true, json: async () => ({
    player: { steamId, name: 'QA', stats: { ...playerRow, roles: { assault: { level: 5 }, recon: { level: 7 } } } }
  }) };
} });
assert.equal(await getPlayer('../profile'), null);
assert.equal((await getPlayer('76561198000000002')).found, false);
const profile = await getPlayer(steamId);
assert.deepEqual(profile.player.levels, { Wardog: 20, Infantry: 5, Recon: 7 });
assert.deepEqual(profile.player.unlockIds, [unlockedItem.id.toLowerCase()]);
const localProgress = { levels: { Infantry: 9 }, plans: [{ id: 'keep-plan', plan }], unlocked: ['id.item.ak74m'] };
const mergedProgress = mergePlayerProgress(game, localProgress, profile.player);
assert.deepEqual(mergedProgress.levels, { Wardog: 20, Infantry: 9, Recon: 7 });
assert.ok(mergedProgress.unlocked.includes(unlockedItem.id.toLowerCase()));
assert.ok(mergedProgress.unlocked.includes('id.item.ak74m'));
assert.equal(mergedProgress.plans, localProgress.plans);
trackerClock += 90001;
unlockAvailable = false;
assert.equal((await getPlayer(steamId)).player.unlockIds, null);
console.log('PASS: tracker paging, source timestamps, concurrent cache, expired fallback, private profiles and local progress merge');

const directory = await mkdtemp(join(tmpdir(), 'wardogs-field-test-'));
const handle = createCommunityHandler(directory, { invite: 'qa-fixture', now: () => clock });
const server = createServer(async (req, res) => {
  if (!await handle(req, res, '/api/local/community')) res.writeHead(404).end();
});
try {
  await new Promise(ready => server.listen(0, '127.0.0.1', ready));
  const url = 'http://127.0.0.1:' + server.address().port;
  const auth = { authorization: 'Bearer qa-fixture', origin: url, 'content-type': 'application/json' };
  const retrieve = () => fetch(url, { headers: auth }).then(response => response.json());
  assert.equal((await fetch(url)).status, 401);
  const request = post => ({ method: 'POST', headers: auth, body: JSON.stringify(post) });
  const payload = { type: 'loadout', title: '测试方案', author: 'QA', note: '公开给同一服务器', plan };
  assert.equal((await fetch(url, { ...request(payload), headers: { ...auth, origin: 'http://elsewhere.invalid' } })).status, 401);
  const created = await fetch(url, request(payload));
  assert.equal(created.status, 201);
  const { id, editToken } = await created.json();
  const listing = await retrieve();
  assert.equal(listing.rows[0].id, id);
  assert.equal(listing.rows[0].editToken, undefined);
  assert.equal((await fetch(url, request(payload))).status, 429);
  assert.equal((await fetch(url, { method: 'DELETE', headers: auth, body: JSON.stringify({ id, editToken }) })).status, 200);
  assert.deepEqual((await retrieve()).rows, []);
  console.log('PASS: regional cache freshness, community authorization, same-origin, post limits, owner removal');
} finally {
  await new Promise(done => server.close(done));
  if (dirname(resolve(directory)) === resolve(tmpdir())) await rm(directory, { recursive: true, force: true });
}
