import { matchPlayerUnlocks, roleNames } from './field-data.js';
import { button, cash, ext, facts, h, n, onlineFetch, options, table } from './field-ui.js';

const tracker = 'https://wardogstracker.gg';
const reference = 'https://wardogs.tools/zh-hans';
const sortOptions = [['level', '战狗等级'], ['xp', '生涯经验'], ['cash', '现金'], ['gold', '金币'], ['unlocks', '已解锁']];
const formatTime = value => value ? new Date(value).toLocaleString('zh-CN') : '—';

function playerLink(steamId, map) {
  const search = new URLSearchParams({ view: 'progress', player: steamId });
  if (map) search.set('map', map);
  return '?' + search + '#public-player';
}

export function leaderboardPanel(ctx) {
  return '<section class="field-panel field-wide"><h2>玩家排行榜</h2>' +
    '<form id="field-leaderboard-filters" class="field-row"><label class="field-input">排序<select name="sort">' +
    options(sortOptions, ctx.tracker.sort) + '</select></label><button class="field-button" type="submit">查询榜单</button></form>' +
    '<div id="field-leaderboard" aria-live="polite"></div>' +
    '<p class="field-muted">仅含 WARDOGS Tracker 已同步的公开玩家，资料按玩家独立更新。</p><p class="field-source-links">' +
    [ext('WARDOGS Tracker', tracker), ext('小队榜', reference + '/leaderboards/squads'),
      ext('近期涨幅', reference + '/leaderboards/gainers'), ext('里程碑', reference + '/leaderboards/milestones'),
      ext('玩家群体洞察', reference + '/playerbase')].join(' · ') + '</p></section>';
}

const leaderboardTable = (rows, map) => '<div class="field-table-wrap" tabindex="0" aria-label="可横向滚动的玩家排行榜">' +
  '<table class="field-table field-leaderboard-table"><thead><tr>' +
  ['名次', '玩家', '战狗等级', '生涯经验', '现金', '金币', '解锁', '同步时间'].map(text => '<th scope="col">' + h(text) + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(row => '<tr><td>' + h(n(row.rank)) + '</td><th scope="row"><a href="' +
    h(playerLink(row.steamId, map)) + '">' + h(row.name) + '</a></th>' +
    [n(row.level), n(row.xp), cash(row.cash), n(row.gold), n(row.unlocks), formatTime(row.syncedAt)]
      .map(value => '<td>' + h(value) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';

export function showLeaderboard(ctx) {
  const target = document.querySelector('#field-leaderboard');
  if (!target) return;
  const { page, result, loading, failed } = ctx.tracker;
  if (loading) {
    target.innerHTML = '<p class="field-muted">正在读取玩家榜…</p>';
    return;
  }
  if (!result) {
    target.innerHTML = '<p class="field-muted">' + (failed ? '站内榜单暂时不可用，请稍后查询或打开数据来源。' : '选择排序后查询榜单。') + '</p>';
    return;
  }
  target.innerHTML = '<p class="field-muted">' + h((result.stale ? '缓存 · ' : '查询时间 · ') + formatTime(result.checkedAt) +
    ' · ' + n(result.total) + ' 位已同步玩家') + '</p>' +
    (result.rows.length ? leaderboardTable(result.rows, ctx.mapContext) : '<p class="field-muted">此页没有可显示的玩家。</p>') +
    '<div class="field-row">' + button('上一页', 'leaderboard-page', String(page - 1), '', page === 0) +
    '<span>第 ' + (page + 1) + ' 页</span>' + button('下一页', 'leaderboard-page', String(page + 1), '', !result.hasMore) + '</div>';
}

export async function updateLeaderboard(ctx, page = 0) {
  const state = ctx.tracker;
  state.sort = document.querySelector('#field-leaderboard-filters select')?.value || state.sort;
  state.page = page;
  state.loading = true;
  const request = ++state.request;
  showLeaderboard(ctx);

  try {
    const search = new URLSearchParams({ sort: state.sort, page });
    const result = await onlineFetch('/api/wardogs/leaderboard?' + search);
    if (request !== state.request) return;
    state.result = result;
    state.failed = false;
  } catch {
    if (request !== state.request) return;
    state.result = null;
    state.failed = true;
  } finally {
    if (request === state.request) {
      state.loading = false;
      showLeaderboard(ctx);
    }
  }
}

function playerResult(ctx) {
  const { result, loading, failed } = ctx.tracker.profile;
  if (loading) return '<p class="field-muted">正在读取公开玩家资料…</p>';
  if (failed) return '<p class="field-muted">玩家资料暂时无法读取，请稍后重试。</p>';
  if (!result) return '';
  if (!result.found) return '<p class="field-muted">该 SteamID64 暂无公开资料。</p>';
  const { player, stale } = result;
  const levels = Object.entries(player.levels).map(([role, level]) => [roleNames[role], n(level)]);
  const known = matchPlayerUnlocks(ctx.game, player).length;
  const importable = levels.length || known;
  return '<h3>' + h(player.name) + '</h3><p class="field-muted">' +
    h((stale ? '缓存 · ' : '') + '玩家同步 · ' + formatTime(player.syncedAt)) + '</p>' +
    facts([['经验', n(player.xp)], ['现金', cash(player.cash)], ['金币', n(player.gold)], ['解锁总数', n(player.unlocks)]]) +
    (levels.length ? table(['职业', '等级'], levels) : '') +
    '<p class="field-muted">' + (player.unlockIds === null ? '暂无解锁明细，可合并已同步的职业等级。' :
      '有 ' + n(known) + ' 项解锁可匹配到当前手册。') + '</p>' +
    '<div class="field-actions">' + (importable ? button('合并到本机进度', 'progress-merge-public') : '') +
    ext('查看公开资料', tracker + '/profile/' + player.steamId) + '</div>';
}

export function publicPlayerPanel(ctx) {
  return '<section class="field-panel field-wide" id="public-player"><h2>公开玩家资料</h2>' +
    '<p class="field-muted">使用 SteamID64 查询 WARDOGS Tracker 已同步的资料。合并时会保留本机较高的等级和已有的解锁记录。</p>' +
    '<form id="field-player-form" class="field-row"><label class="field-input">SteamID64' +
    '<input name="steamId" inputmode="numeric" autocomplete="off" spellcheck="false" required pattern="[0-9]{17}" maxlength="17" ' +
    'placeholder="17 位 SteamID64" value="' + h(ctx.tracker.profile.steamId) + '"></label><button class="field-button" type="submit">查询玩家</button></form>' +
    '<div id="field-player-result" aria-live="polite">' + playerResult(ctx) + '</div></section>';
}

export async function updatePublicPlayer(ctx, steamId) {
  if (!/^\d{17}$/.test(steamId)) return;
  const state = ctx.tracker.profile;
  state.steamId = steamId;
  state.loading = true;
  const request = ++state.request;
  function updateView() {
    const target = document.querySelector('#field-player-result');
    if (target) target.innerHTML = playerResult(ctx);
  }
  updateView();
  try {
    const result = await onlineFetch('/api/wardogs/player?' + new URLSearchParams({ steamId }));
    if (request !== state.request) return;
    state.result = result;
    state.failed = false;
  } catch {
    if (request !== state.request) return;
    state.result = null;
    state.failed = true;
  } finally {
    if (request === state.request) {
      state.loading = false;
      updateView();
    }
  }
}
