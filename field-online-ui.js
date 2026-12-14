import { encodePlan } from './field-plans.js';
import { button, ext, facts, h, link, n, onlineFetch, options, table } from './field-ui.js';
import { leaderboardPanel, showLeaderboard } from './field-tracker-ui.js';

const regionalSource = 'https://wardogservers.com';
const regionNames = {
  'asia-central': '中亚', 'asia-east': '东亚', 'asia-se': '东南亚', 'asia-west': '西亚',
  'eu-central': '中欧', 'eu-east': '东欧', 'eu-south': '南欧', 'eu-west': '西欧',
  'na-central': '北美中部', 'na-east': '北美东部', 'na-north': '北美北部', 'na-west': '北美西部',
  'oceania': '大洋洲', 'south-africa': '南非', 'south-america': '南美洲'
};

const worldNames = { Kavkazi: 'Bakurani', Europe: 'Ozeti', NorthAmerica: 'Zestafona', Russia: 'Sabatulo' };

export function apiBoard(key, method = 'GET', payload) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (payload) headers['Content-Type'] = 'application/json';
  return onlineFetch('/api/local/community', { method, headers, body: payload ? JSON.stringify(payload) : undefined });
}

export function renderOnline(ctx) {
  ctx.root.innerHTML = '<div class="field-grid"><section class="field-panel"><h2>Steam 在线与分区服况</h2><div id="field-server-status"><p class="field-empty">正在读取服况…</p></div>' +
    '<div class="field-actions">' + button('刷新服况', 'status-refresh') + '</div>' +
    '<details id="field-server-browser"><summary>查看服务器列表</summary><form id="field-server-filters"><div class="field-row">' +
    '<label class="field-input">分区<select name="region">' + options(Object.entries(regionNames), '', '全部分区') + '</select></label>' +
    '<label class="field-input">服务器类型<select name="type">' + options([['all', '全部'], ['official', '官方'], ['community', '社区']], 'all') + '</select></label>' +
    '<label class="field-check"><input type="checkbox" name="hideFull">隐藏满员</label><button class="field-button" type="submit">查询</button></div></form>' +
    '<div id="field-servers" aria-live="polite"><p class="field-muted">选择分区与类型后查询。</p></div></details>' +
    '<p>' + ext('Wardog Servers 服况来源', regionalSource) + '</p></section>' +
    '<section class="field-panel"><h2>社区配装与找队友</h2><p class="field-muted">同一台地图服务器内共享，帖子保存 7 天。</p>' +
    '<div class="field-row"><label class="field-input field-grow">社区邀请码<input type="password" id="community-invite" autocomplete="off" maxlength="450" placeholder="同机使用时通常留空"></label>' +
    button('加载帖子', 'board-refresh') + '</div><p id="field-board-status" class="field-muted" role="status"></p><div id="community-content"></div></section>' + leaderboardPanel(ctx) + '</div>';
  document.querySelector('#community-invite').value = ctx.online.invite;
  showRegional(ctx);
  showBoard(ctx);
  showLeaderboard(ctx);
}

export function showRegional(ctx) {
  const target = document.querySelector('#field-server-status');
  if (!target) return;
  const { regions, players, statusLoading } = ctx.online;
  if (statusLoading) { target.innerHTML = '<p class="field-muted">正在读取服况…</p>'; return; }
  const steamTitle = players?.stale ? 'Steam 最近在线' : 'Steam 在线';
  const summary = facts([[steamTitle, n(players?.playerCount)], ['统计时间', players?.updatedAt ? new Date(players.updatedAt).toLocaleString('zh-CN') : '—']]);
  if (!regions?.regions?.length) {
    target.innerHTML = summary + '<p class="field-muted">' +
      (regions?.state === 'upstream-no-coverage' ? '数据源当前没有分区样本。' : '分区信息暂时无法获取。') + '</p>';
    return;
  }
  const hasCapacity = regions.regions.some(row => row.capacity !== null);
  const byPlayers = [...regions.regions].sort((a, b) => (b.players ?? -1) - (a.players ?? -1));
  target.innerHTML = summary + '<p class="field-muted">' + (regions.state === 'stale' ? '最近样本 · ' : '上游更新 · ') +
    h(regions.source + ' · ' + new Date(regions.updatedAt).toLocaleString('zh-CN')) + '</p>' +
    (regions.incomplete ? '<p class="field-warn">部分分区的服务器样本仍在补齐。</p>' : '') +
    table(['分区', '玩家', '服务器', ...(hasCapacity ? ['总容量'] : [])], byPlayers.map(row => [
      regionNames[row.name] || row.name, n(row.players), n(row.servers), ...(hasCapacity ? [n(row.capacity)] : [])
    ]));
}

export async function updateRegional(ctx) {
  if (ctx.online.statusLoading) return;
  ctx.online.statusLoading = true;
  showRegional(ctx);
  const [players, regions] = await Promise.allSettled([onlineFetch('/api/steam/players'), onlineFetch('/api/wardogs/regions')]);
  ctx.online.players = players.status === 'fulfilled' ? players.value : null;
  ctx.online.regions = regions.status === 'fulfilled' ? regions.value : null;
  ctx.online.statusLoading = false;
  showRegional(ctx);
}

export async function updateServerList(ctx, page = 0) {
  const target = document.querySelector('#field-servers');
  const form = document.querySelector('#field-server-filters');
  if (!target || !form) return;
  const values = new FormData(form);
  const search = new URLSearchParams({ type: values.get('type'), page, hideFull: String(values.has('hideFull')) });
  if (values.get('region')) search.set('region', values.get('region'));
  const request = (ctx.online.serverRequest || 0) + 1;
  ctx.online.serverRequest = request;
  target.innerHTML = '<p class="field-muted">正在读取服务器列表…</p>';
  try {
    const result = await onlineFetch('/api/wardogs/servers?' + search);
    if (ctx.online.serverRequest !== request || !target.isConnected) return;
    target.innerHTML = '<p class="field-muted">' + h((result.stale ? '最近样本 · ' : '上游更新 · ') +
      new Date(result.updatedAt).toLocaleString('zh-CN') + (result.complete ? '' : ' · 部分样本')) + '</p>' +
      (result.rows.length ? table(['服务器', '战场', '玩家', '游戏内编号'], result.rows.map(row => [
        row.name + (row.passwordProtected ? ' · 有密码' : '') + (row.carried ? ' · 缓存' : ''),
        worldNames[row.world] || row.world || '—', n(row.players) + ' / ' + n(row.capacity), row.code || '—'
      ])) : '<p class="field-muted">没有符合筛选条件的服务器。</p>') +
      '<div class="field-row">' + button('上一页', 'servers-page', String(page - 1), '', page <= 0) +
      '<span>第 ' + (page + 1) + ' 页</span>' + button('下一页', 'servers-page', String(page + 1), '', !result.hasMore) + '</div>';
  } catch {
    if (ctx.online.serverRequest === request && target.isConnected) target.textContent = '服务器列表暂时无法读取。';
  }
}

const errors = { 'invite-required': '请输入地图服务器配置的邀请码。', 'local-only': '此服务仅允许本机访问，管理员可配置社区邀请码。',
  unavailable: '社区服务需要 Node 地图服务器。', 'rate-limit': '发布间隔过短，请稍后再试。', invalid: '请检查标题、昵称和内容。', storage: '帖子暂时无法保存。' };

export function showBoard(ctx) {
  const target = document.querySelector('#community-content');
  const status = document.querySelector('#field-board-status');
  if (!target || !status) return;
  status.textContent = ctx.online.boardLoading ? '正在读取社区帖子…' : errors[ctx.online.boardError] || '';
  if (!ctx.online.posts) { target.innerHTML = ''; return; }
  target.innerHTML = '<form class="field-post" id="community-post"><div class="field-row"><label class="field-input">类型<select name="type">' +
    options([['lfg', '找队友'], ['loadout', '社区配装']], ctx.online.postType) + '</select></label><label class="field-input">昵称<input name="author" maxlength="32" required></label>' +
    '<label class="field-input field-grow">标题<input name="title" maxlength="64" required></label></div>' +
    '<div class="field-row" data-lfg-fields><label class="field-input">时段 / 分区<input name="region" maxlength="32" placeholder="例如 周末晚上 · 亚洲"></label>' +
    '<label class="field-input">游戏内昵称 / 群号<input name="contact" maxlength="64"></label></div><div class="field-row" data-loadout-fields hidden>' +
    '<label class="field-input">配装方案<select name="saved">' + options(ctx.state.plans.filter(row => row.plan.kind === 'loadout').map(row => [row.id, row.plan.name]), '', '当前配装草案') +
    '</select></label></div><label class="field-input">补充说明<textarea name="note" maxlength="300"></textarea></label><div class="field-actions"><button type="submit" class="field-button accent">发布到此服务器</button></div></form>' +
    '<h3>最近帖子</h3><div class="field-stack">' +
    (ctx.online.posts.length ? ctx.online.posts.map(post => {
      let url = '';
      if (post.type === 'loadout') {
        try { url = '?view=loadout#plan=' + encodePlan(post.plan); } catch {}
      }
      return '<article><h3>' + h(post.title) + '</h3><p class="field-muted">' + h((post.type === 'loadout' ? '配装 · ' : '找队友 · ') + post.author +
        ' · ' + new Date(post.postedAt).toLocaleString('zh-CN')) + '</p>' +
        (post.note ? '<p class="field-post-note">' + h(post.note) + '</p>' : '') + (post.contact ? '<p>' + h(post.region + ' · ' + post.contact) + '</p>' : '') +
        '<div class="field-actions">' + (url ? link('打开配装', url) : '') + (Object.hasOwn(ctx.online.own, post.id) ? button('撤回', 'board-delete', post.id, 'danger') : '') + '</div></article>';
    }).join('') : '<p class="field-empty">还没有帖子。</p>') + '</div>';
  togglePostType(document.querySelector('#community-post'), ctx.online.postType);
}

export function togglePostType(form, type) {
  if (!form) return;
  form.querySelector('[data-lfg-fields]').hidden = type !== 'lfg';
  form.querySelector('[data-loadout-fields]').hidden = type !== 'loadout';
  form.elements.region.required = form.elements.contact.required = type === 'lfg';
}

export async function updateBoard(ctx) {
  if (ctx.online.boardLoading) return;
  ctx.online.boardLoading = true;
  showBoard(ctx);
  try {
    const result = await apiBoard(ctx.online.invite);
    ctx.online.posts = result.rows;
    ctx.online.boardError = null;
  } catch (error) {
    ctx.online.boardError = error.code;
    ctx.online.posts = null;
  } finally {
    ctx.online.boardLoading = false;
    showBoard(ctx);
  }
}

export async function publishBoard(ctx, form) {
  const submit = form.querySelector('[type="submit"]');
  const data = Object.fromEntries(new FormData(form));
  if (data.type === 'loadout') {
    data.plan = ctx.state.plans.find(row => row.id === data.saved)?.plan || ctx.plans.loadout;
    if (!Object.keys(data.plan.payload.weapons).length && !data.plan.payload.stock.length) {
      ctx.message('请先添加装备或选择已有配装方案。', true);
      return;
    }
  }
  try {
    submit.disabled = true;
    const result = await apiBoard(ctx.online.invite, 'POST', data);
    ctx.online.own[result.id] = result.editToken;
    localStorage.setItem('wardogs-community-own:v1', JSON.stringify(ctx.online.own));
    ctx.message('已发布到此地图服务器。');
    await updateBoard(ctx);
  } catch (error) {
    ctx.message(errors[error.code] || '帖子暂时无法发布。', true);
  } finally { submit.disabled = false; }
}

export async function removeBoard(ctx, id) {
  if (!Object.hasOwn(ctx.online.own, id)) return;
  try {
    await apiBoard(ctx.online.invite, 'DELETE', { id, editToken: ctx.online.own[id] });
    delete ctx.online.own[id];
    localStorage.setItem('wardogs-community-own:v1', JSON.stringify(ctx.online.own));
    ctx.message('已撤回帖子。');
    await updateBoard(ctx);
  } catch (error) {
    ctx.message(errors[error.code] || '帖子暂时无法撤回。', true);
  }
}
