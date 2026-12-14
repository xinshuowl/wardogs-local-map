import { loadGame, mergePlayerProgress } from './field-data.js';
import { renderBallistics, renderCodex, refreshCatalog, renderProgress, renderUpdates } from './field-gear-ui.js';
import { decodePlan, emptyPlan, encodePlan, mapLink, PLAN_LIMIT, planId, readFieldState, SIDE_METRES, STORAGE_KEY, validPlan } from './field-plans.js';
import { renderBase, renderLoadout, rotatePlacement } from './field-plan-ui.js';
import { publishBoard, removeBoard, renderOnline, togglePostType, updateBoard, updateRegional, updateServerList } from './field-online-ui.js';
import { updateLeaderboard, updatePublicPlayer } from './field-tracker-ui.js';
import { boundedInput } from './field-ui.js';

const byId = id => document.getElementById(id);
const root = byId('field-content');
const params = new URLSearchParams(location.search);
const maps = window.WARDOGS_MAPS || {};
const map = Object.hasOwn(maps, params.get('map')) ? params.get('map') : 'bakurani';
const DRAFT_KEY = 'wardogs-field-drafts:v1';
const views = {
  codex: renderCodex, loadout: renderLoadout, ballistics: renderBallistics, progress: renderProgress,
  base: renderBase, updates: renderUpdates, community: renderOnline
};

const ctx = {
  root, maps, mapContext: params.has('map') ? map : '', view: null, game: null, state: readFieldState(),
  catalog: { query: params.get('query')?.slice(0, 100) || '', category: 'all', page: 0, item: params.get('item')?.toLowerCase(), compare: [] },
  ballistics: { weapon: '', ammo: '', body: 'Torso.Middle', distance: 100, health: 100 },
  progress: { role: 'Infantry', next: false, page: 0 },
  plans: {}, activeIds: {}, stockPicker: '', ammoPicker: {},
  base: { selected: '', buildable: '' },
  online: { postType: 'lfg', invite: '', own: {} },
  tracker: { sort: 'level', request: 0, page: 0, profile: { steamId: '', request: 0 } },
  vendorLinks() {
    const candidates = (maps[map]?.points || []).filter(item => item.kind === 'vendor');
    return candidates.map(item => ({ name: item.name, url: mapLink(map, item.id) }));
  },
  merchantLink() { return this.vendorLinks()[0]?.url || mapLink(map); },
  message(text, error = false) {
    const message = byId('field-message');
    message.textContent = text;
    message.hidden = !text;
    message.dataset.error = error ? 'true' : 'false';
  }
};

function storeState(next = ctx.state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    ctx.state = next;
    return true;
  } catch {
    ctx.message('本机保存失败，请尝试导出 JSON。', true);
    return false;
  }
}
function storeDrafts() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ plans: ctx.plans, activeIds: ctx.activeIds }));
  } catch {}
}
function setupDrafts() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch {}
  for (const view of ['loadout', 'base']) {
    const draft = saved?.plans?.[view];
    ctx.plans[view] = validPlan(draft) && draft.kind === view ? draft : emptyPlan(view, ctx.game.build);
    if (ctx.state.plans.some(row => row.plan.kind === view && row.id === saved?.activeIds?.[view])) ctx.activeIds[view] = saved.activeIds[view];
  }
  if (Object.hasOwn(maps, params.get('map')) && !ctx.plans.base.payload.map) ctx.plans.base.payload.map = map;
  const x = params.get('x'), y = params.get('y');
  if (Object.hasOwn(maps, params.get('map')) && x !== null && y !== null && [x, y].map(Number).every(value => Number.isFinite(value) && value >= 0 && value <= 2048)) {
    const anchor = [Number(x), Number(y)];
    const previous = ctx.plans.base.payload;
    if (previous.map !== map || !previous.anchor || !anchor.every((axis, index) => axis === previous.anchor[index])) {
      ctx.plans.base = emptyPlan('base', ctx.game.build);
      ctx.plans.base.payload.map = map;
      ctx.plans.base.payload.anchor = anchor;
      delete ctx.activeIds.base;
    }
  }
  try {
    const state = JSON.parse(localStorage.getItem('wardogs-community-own:v1') || '{}');
    for (const [id, token] of Object.entries(state)) if (/^[a-f0-9-]{36}$/.test(id) && typeof token === 'string' && /^[a-f0-9-]{36}$/.test(token)) ctx.online.own[id] = token;
  } catch {}
}

function navigate(view, { historyUpdate = true } = {}) {
  if (!Object.hasOwn(views, view)) view = 'codex';
  if (historyUpdate) {
    const search = new URLSearchParams({ view });
    if (params.has('map')) search.set('map', map);
    history.pushState(null, '', '?' + search);
  }
  ctx.view = view;
  for (const link of document.querySelectorAll('#field-nav a')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  views[view](ctx);
  if (view === 'community') {
    updateRegional(ctx);
    updateBoard(ctx);
    if (!ctx.tracker.loading && !ctx.tracker.result) updateLeaderboard(ctx);
  }
}

function rerender(control) {
  const variant = control?.dataset.field || control?.dataset.fieldAction;
  const attr = control?.dataset.field ? 'data-field' : 'data-field-action';
  const selector = variant ? '[' + attr + '="' + CSS.escape(variant) + '"]' : null;
  const panel = control?.closest('details');
  views[ctx.view](ctx);
  if (selector) {
    const replacement = root.querySelector(selector);
    if (panel && replacement?.closest('details')) replacement.closest('details').open = true;
    replacement?.focus({ preventScroll: true });
  }
}

function setImported(plan, persist = true) {
  delete ctx.activeIds[plan.kind];
  ctx.plans[plan.kind] = structuredClone(plan);
  ctx.base.selected = '';
  ctx.ammoPicker = {};
  if (persist) storeDrafts();
}

function restoreUrl() {
  let view = new URLSearchParams(location.search).get('view') || 'codex';
  const encoded = new URLSearchParams(location.hash.slice(1)).get('plan');
  if (encoded) {
    try {
      const plan = decodePlan(encoded);
      setImported(plan, false);
      view = plan.kind;
      ctx.message('已打开分享方案「' + plan.name + '」。');
    } catch (error) { ctx.message(error.message, true); }
  }
  const playerId = new URLSearchParams(location.search).get('player');
  if (view === 'progress' && /^\d{17}$/.test(playerId) && ctx.tracker.profile.steamId !== playerId) {
    ctx.tracker.profile.steamId = playerId;
    ctx.tracker.profile.result = null;
    navigate(view, { historyUpdate: false });
    updatePublicPlayer(ctx, playerId);
  } else navigate(view, { historyUpdate: false });
}

function flashDetail() {
  const detail = byId('catalog-detail');
  if (!detail) return;
  detail.focus({ preventScroll: true });
  if (matchMedia('(max-width: 730px)').matches) detail.scrollIntoView({ block: 'start' });
}

function addStock(id) {
  const rows = ctx.plans.loadout.payload.stock;
  if (!ctx.game.entries.has(id)) return false;
  const row = rows.find(row => row.id === id);
  if (row) row.count = Math.min(999, row.count + 1);
  else if (rows.length < PLAN_LIMIT) rows.push({ id, count: 1 });
  else { ctx.message('背包清单已达到 ' + PLAN_LIMIT + ' 种物品的上限。', true); return false; }
  storeDrafts();
  return true;
}

function resetAttachments(payload, weaponType) {
  for (const slot of Object.keys(payload.attachments)) if (slot.startsWith(weaponType + ':')) delete payload.attachments[slot];
  delete ctx.ammoPicker[weaponType];
}

function addCodexItem(entry) {
  const plan = ctx.plans.loadout.payload;
  if (entry.weapon) {
    const canUsePrimary = entry.item?.tags?.includes('Inventory.Slot.Primary') || !entry.item?.tags?.includes('Inventory.Slot.Secondary');
    const slot = canUsePrimary ? 'primary' : 'secondary';
    if (plan.weapons[slot] && plan.weapons[slot] !== entry.id && !confirm('替换当前' + (slot === 'primary' ? '主武器' : '副武器') + '？')) return;
    if (plan.weapons[slot] !== entry.id) resetAttachments(plan, slot);
    plan.weapons[slot] = entry.id;
    storeDrafts();
  } else if (!addStock(entry.id)) return;
  navigate('loadout');
  ctx.message('已加入配装 · ' + entry.name);
}

function addPlacement(x, y, source = null) {
  const { placements } = ctx.plans.base.payload;
  const item = source?.item || ctx.base.buildable;
  if (!ctx.game.entries.get(item)?.buildable || ![x, y].every(Number.isFinite)) return false;
  if (placements.length >= 100) { ctx.message('每个方案最多放置 100 件工事。', true); return false; }
  const snap = value => Math.max(0, Math.min(SIDE_METRES, Math.round(value * 2) / 2));
  const placement = { id: planId(), item, x: snap(x), y: snap(y), rotation: source?.rotation || 0 };
  placements.push(placement);
  ctx.base.selected = placement.id;
  storeDrafts();
  return true;
}

function currentPlan() {
  const plan = ctx.plans[ctx.view];
  const name = root.querySelector('[data-field="plan-name"]')?.value.trim();
  if (name) plan.name = name;
  if (!name || !validPlan(plan)) {
    ctx.message('请填写 1 到 64 字的方案名称。', true);
    return null;
  }
  return plan;
}

let sharing = null;
function showShare(plan) {
  const url = new URL(location.href);
  url.search = new URLSearchParams({ view: plan.kind });
  url.hash = 'plan=' + encodePlan(plan);
  sharing = structuredClone(plan);
  byId('field-share-url').value = url.href;
  byId('field-share-status').textContent = '';
  byId('field-share').showModal();
}

function handleAction(control) {
  const { fieldAction: action, value } = control.dataset;
  if (action === 'catalog-page') {
    ctx.catalog.page += Number(value);
    refreshCatalog(ctx);
    root.querySelector('[data-field-action="catalog-page"]:not(:disabled)')?.focus();
  } else if (action === 'catalog-item') {
    ctx.catalog.item = value;
    refreshCatalog(ctx);
    flashDetail();
  } else if (action === 'compare' || action === 'compare-clear') {
    const pair = ctx.catalog.compare;
    ctx.catalog.compare = action === 'compare-clear' ? [] : pair.includes(value) ? pair.filter(id => id !== value) : [...pair.slice(-1), value];
    refreshCatalog(ctx);
    flashDetail();
  } else if (action === 'plan-buildable') {
    ctx.base.buildable = value;
    navigate('base');
    ctx.message('已选择工事。点击画板放置。');
  } else if (action === 'plan-item') {
    addCodexItem(ctx.game.entries.get(value));
  } else if (action === 'ballistics-item') {
    ctx.ballistics.weapon = value;
    navigate('ballistics');
  } else if (action === 'plan-save') {
    const plan = currentPlan();
    if (!plan) return;
    const id = ctx.activeIds[plan.kind] || planId();
    if (!ctx.activeIds[plan.kind] && ctx.state.plans.length >= PLAN_LIMIT) { ctx.message('已达到 ' + PLAN_LIMIT + ' 个保存方案的上限。', true); return; }
    const records = [...ctx.state.plans.filter(row => row.id !== id), { id, plan: structuredClone(plan) }];
    if (storeState({ ...ctx.state, plans: records })) {
      ctx.activeIds[plan.kind] = id;
      storeDrafts();
      ctx.message('已保存「' + plan.name + '」。');
      rerender(control);
    }
  } else if (action === 'plan-new') {
    const kind = ctx.view;
    ctx.plans[kind] = emptyPlan(kind, ctx.game.build);
    delete ctx.activeIds[kind];
    ctx.base.selected = '';
    ctx.ammoPicker = {};
    storeDrafts();
    rerender(control);
  } else if (action === 'plan-delete') {
    const kind = ctx.view;
    const recordId = ctx.activeIds[kind];
    if (recordId && confirm('删除本机保存的这个方案？') &&
        storeState({ ...ctx.state, plans: ctx.state.plans.filter(row => row.id !== recordId) })) {
      delete ctx.activeIds[kind];
      storeDrafts();
      rerender(control);
      ctx.message('已删除保存记录，编辑区仍可另存。');
    }
  } else if (action === 'plan-share') {
    const plan = currentPlan();
    if (plan) showShare(plan);
  } else if (action === 'plan-import') {
    byId('field-import').click();
  } else if (action === 'add-ammo' || action === 'stock-add') {
    if (addStock(action === 'add-ammo' ? ctx.ammoPicker[value] : ctx.stockPicker)) rerender(control);
  } else if (action === 'stock-remove') {
    const payload = ctx.plans.loadout.payload;
    payload.stock = payload.stock.filter(row => row.id !== value);
    storeDrafts();
    rerender(control);
  } else if (action === 'progress-page') {
    ctx.progress.page = Math.max(0, ctx.progress.page + Number(value));
    rerender(control);
  } else if (action === 'base-place-center') {
    if (addPlacement(50, 50)) rerender(control);
  } else if (action === 'base-select') {
    ctx.base.selected = value;
    rerender(control);
    root.querySelector('[data-field="base-selected"]')?.focus({ preventScroll: true });
  } else if (action === 'base-turn' || action === 'base-duplicate' || action === 'base-remove') {
    const payload = ctx.plans.base.payload;
    const selected = payload.placements.find(row => row.id === ctx.base.selected);
    if (!selected) return;
    if (action === 'base-turn') rotatePlacement(selected, 15);
    else if (action === 'base-duplicate') addPlacement(selected.x + 1, selected.y + 1, selected);
    else {
      payload.placements = payload.placements.filter(row => row.id !== selected.id);
      ctx.base.selected = '';
    }
    storeDrafts();
    rerender(control);
  } else if (action === 'status-refresh') {
    updateRegional(ctx);
  } else if (action === 'servers-page') {
    updateServerList(ctx, Number(value));
  } else if (action === 'leaderboard-page') {
    updateLeaderboard(ctx, Number(value));
  } else if (action === 'progress-merge-public') {
    const player = ctx.tracker.profile.result?.player;
    if (!player) return;
    let next;
    try { next = mergePlayerProgress(ctx.game, ctx.state, player); }
    catch (error) { ctx.message(error.message, true); return; }
    if (storeState(next)) {
      rerender(control);
      ctx.message('已将「' + player.name + '」的公开资料合并到本机进度。');
    }
  } else if (action === 'board-refresh') {
    ctx.online.invite = byId('community-invite').value.trim();
    updateBoard(ctx);
  } else if (action === 'board-delete') {
    removeBoard(ctx, value);
  }
}

function handleChange(input) {
  const name = input.dataset.field;
  if (!name) return;
  const value = input.value;
  const payload = ctx.plans.loadout.payload;
  if (name === 'catalog-category') {
    ctx.catalog.category = value;
    ctx.catalog.page = 0;
    refreshCatalog(ctx);
    return;
  }
  if (name === 'plan-name') {
    if (value.trim()) {
      ctx.plans[ctx.view].name = value.trim();
      storeDrafts();
    }
    return;
  }
  if (name === 'plan-open') {
    const record = ctx.state.plans.find(row => row.id === value && row.plan.kind === ctx.view);
    if (!record) return;
    setImported(record.plan);
    ctx.activeIds[record.plan.kind] = record.id;
  } else if (name.startsWith('weapon-')) {
    const slot = name.slice(7);
    resetAttachments(payload, slot);
    if (value) payload.weapons[slot] = value;
    else delete payload.weapons[slot];
  } else if (name.startsWith('attachment-')) {
    const slot = name.slice(11);
    if (value) payload.attachments[slot] = value;
    else delete payload.attachments[slot];
  } else if (name.startsWith('ammo-')) {
    ctx.ammoPicker[name.slice(5)] = value;
  } else if (name === 'stock-picker') {
    ctx.stockPicker = value;
  } else if (name.startsWith('stock-count:')) {
    const row = payload.stock.find(row => row.id === name.slice(12));
    if (row) row.count = boundedInput(input, 1, 999, row.count);
  } else if (name === 'loadout-budget') {
    payload.budget = boundedInput(input, 0, 10000000, payload.budget);
  } else if (name === 'loadout-cells') {
    payload.cells = boundedInput(input, 0, 900, payload.cells);
  } else if (name.startsWith('ballistic-')) {
    const key = name.slice(10);
    if (key === 'health' || key === 'distance') ctx.ballistics[key] = boundedInput(input, Number(input.min), Number(input.max), ctx.ballistics[key]);
    else ctx.ballistics[key] = value;
  } else if (name === 'progress-role') {
    ctx.progress.role = value;
    ctx.progress.page = 0;
  } else if (name === 'progress-level') {
    storeState({ ...ctx.state, levels: { ...ctx.state.levels, [ctx.progress.role]: boundedInput(input, 0, 999, 0) } });
    ctx.progress.page = 0;
  } else if (name === 'progress-unlock') {
    const entries = new Set(ctx.state.unlocked);
    if (input.checked) entries.add(value);
    else entries.delete(value);
    storeState({ ...ctx.state, unlocked: [...entries] });
  } else if (name === 'progress-next') {
    ctx.progress.next = input.checked;
    ctx.progress.page = 0;
  } else if (name === 'base-map') {
    const plan = ctx.plans.base.payload;
    if (plan.map !== value) plan.anchor = null;
    plan.map = value;
  } else if (name === 'base-buildable') {
    ctx.base.buildable = value;
    ctx.base.selected = '';
  } else if (name === 'base-selected') {
    ctx.base.selected = value;
  } else if (['base-x', 'base-y', 'base-rotation'].includes(name)) {
    const placement = ctx.plans.base.payload.placements.find(row => row.id === ctx.base.selected);
    if (!placement) return;
    const axis = name.slice(5);
    placement[axis] = boundedInput(input, Number(input.min), Number(input.max), placement[axis], axis === 'rotation');
  } else return;
  if (ctx.view === 'base' || ctx.view === 'loadout') storeDrafts();
  rerender(input);
}

byId('field-nav').addEventListener('click', event => {
  const target = event.target.closest('a[data-view]');
  if (!ctx.game || !target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  ctx.message('');
  navigate(target.dataset.view);
});
root.addEventListener('input', event => {
  if (event.target.dataset.field !== 'catalog-query') return;
  ctx.catalog.query = event.target.value.slice(0, 100);
  ctx.catalog.page = 0;
  refreshCatalog(ctx);
});
root.addEventListener('change', event => {
  const input = event.target;
  if (input.name === 'type' && input.form?.id === 'community-post') {
    ctx.online.postType = input.value;
    togglePostType(input.form, input.value);
  } else handleChange(input);
});
root.addEventListener('click', event => {
  const control = event.target.closest('[data-field-action]');
  if (control) return handleAction(control);
  const board = event.target.closest('#field-board');
  if (!board || !ctx.base.buildable) return;
  const bounds = board.getBoundingClientRect();
  if (addPlacement((event.clientX - bounds.left) / bounds.width * SIDE_METRES, (event.clientY - bounds.top) / bounds.height * SIDE_METRES)) rerender();
});
root.addEventListener('submit', event => {
  if (event.target.id === 'field-server-filters') {
    event.preventDefault();
    updateServerList(ctx);
  } else if (event.target.id === 'field-leaderboard-filters') {
    event.preventDefault();
    updateLeaderboard(ctx);
  } else if (event.target.id === 'field-player-form') {
    event.preventDefault();
    updatePublicPlayer(ctx, new FormData(event.target).get('steamId'));
  } else if (event.target.id === 'community-post') {
    event.preventDefault();
    publishBoard(ctx, event.target);
  }
});
byId('field-import').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 48000) throw new Error('方案文件超出容量。');
    const plan = JSON.parse(await file.text());
    if (!validPlan(plan)) throw new Error('方案 JSON 格式不受支持。');
    setImported(plan);
    navigate(plan.kind);
    ctx.message('已导入方案「' + plan.name + '」。');
  } catch (error) { ctx.message(error instanceof SyntaxError ? '请导入有效的方案 JSON 文件。' : error.message, true); }
});
byId('field-copy').addEventListener('click', async () => {
  const control = byId('field-share-url');
  try {
    await navigator.clipboard.writeText(control.value);
    byId('field-share-status').textContent = '链接已复制。';
  } catch {
    control.focus();
    control.select();
    byId('field-share-status').textContent = '请复制选中的链接。';
  }
});
byId('field-download').addEventListener('click', () => {
  if (!sharing) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(sharing, null, 2)], { type: 'application/json' }));
  const file = Object.assign(document.createElement('a'), { href: url, download: 'wardogs-' + sharing.kind + '.json' });
  file.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
addEventListener('popstate', () => ctx.game && restoreUrl());
const refreshVisibleRegions = () => {
  if (ctx.view === 'community' && !document.hidden) updateRegional(ctx);
};
document.addEventListener('visibilitychange', refreshVisibleRegions);
setInterval(refreshVisibleRegions, 180000);
addEventListener('storage', event => {
  if (event.key === STORAGE_KEY) ctx.state = readFieldState();
});

try {
  ctx.game = await loadGame();
  setupDrafts();
  const snapshot = ctx.game.snapshot;
  byId('field-data-source').href = snapshot ? snapshot.directory + 'manifest.json' : ctx.game.source;
  byId('field-data-source').textContent = snapshot ? 'MetaForge 数据来源 ↗' : 'wardogs-data 数据来源 ↗';
  byId('field-version').textContent = snapshot ? snapshot.patch + ' · ' + snapshot.build : 'Build ' + ctx.game.build;
  byId('field-map-link').href = mapLink(map);
  if (params.has('map') && maps[map]) byId('field-context').textContent = '当前战场 · ' + maps[map].zh;
  for (const anchor of document.querySelectorAll('#field-nav a')) {
    if (params.has('map')) anchor.href = '?view=' + anchor.dataset.view + '&map=' + encodeURIComponent(map);
  }
  restoreUrl();
} catch (error) {
  root.innerHTML = '<p class="field-empty">作战手册暂时无法读取。请通过地图服务器启动项目。</p>';
  ctx.message(error.message, true);
} finally { root.setAttribute('aria-busy', 'false'); }
