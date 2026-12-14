import { publicPlayerPanel } from './field-tracker-ui.js';

function goldExchange(game) {
  const unlock = game.progression.goldExchange?.unlock;
  if (!unlock) return '';
  return '<details><summary>金币兑换</summary><p>' +
    h((roleNames[unlock.role] || unlock.role) + ' Lv.' + unlock.level + ' · 开通费用 ' + cash(unlock.cost)) +
    '</p><p>开通后可以使用游戏现金兑换金条。</p><p>' +
    ext('查看金价与历史', 'https://wardogs.tools/zh-hans/gold') + '</p></details>';
}

import { areaNames, categories, compatibleAmmo, compatibleSlots, estimateDamage, purchasePlan, roleNames, searchEntries, slotNames } from './field-data.js';
import { h, n, cash, unit, facts, button, link, ext, select, numeric, table, listOptions } from './field-ui.js';

const PAGE_SIZE = 18;
const names = rows => rows.map(row => row.name).join('、');
const itemIcon = (ctx, row, size = '') => {
  const sprite = ctx.game.sprite;
  const key = row.icon?.toLowerCase();
  const tile = key && Object.hasOwn(sprite?.icons || {}, key) ? sprite.icons[key] : null;
  if (!Array.isArray(tile) || tile.length !== 2 || !tile.every(Number.isInteger) ||
      tile[0] < 0 || tile[0] >= sprite.columns || tile[1] < 0 || tile[1] >= sprite.rows) return '';
  const position = tile[0] * 100 / (sprite.columns - 1) + '% ' + tile[1] * 100 / (sprite.rows - 1) + '%';
  const dimension = sprite.columns * 100 + '% ' + sprite.rows * 100 + '%';
  return '<span class="field-item-icon ' + size + '" aria-hidden="true" style="background-image:url(assets/' +
    sprite.image + ');background-position:' + position + ';background-size:' + dimension + '"></span>';
};
const offerLabel = row => {
  const quote = purchasePlan(row, 1);
  if (quote) {
    const quantity = quote.quantity > 1 ? ' / ' + quote.quantity : '';
    const version = quote.publicPrice ? ' · MetaForge' : quote.patch ? ' · ' + quote.patch.version : '';
    return cash(quote.price) + quantity + version + (quote.announcementOnly ? ' 公告价' : '');
  }
  const notice = row.changes.find(change => change.field === 'vendorPrice');
  return notice ? cash(notice.after) + ' · ' + notice.version + ' 公告价（仅供查阅）' : '未收录商店报价';
};
const unlockLabel = unlock => unlock ? (roleNames[unlock.role] || unlock.role) + ' Lv.' + unlock.level + ' · ' + cash(unlock.cost) : '—';

export function renderCodex(ctx) {
  ctx.root.innerHTML = '<div class="field-grid"><section class="field-panel" aria-labelledby="catalog-title"><h2 id="catalog-title">装备图鉴</h2>' +
    '<div class="field-row"><label class="field-input field-grow">搜索<input type="search" data-field="catalog-query" placeholder="例如 绷带、AK74、弹匣" value="' + h(ctx.catalog.query) + '" autocomplete="off"></label>' +
    select('分类', 'catalog-category', Object.entries(categories), ctx.catalog.category) + '</div><div id="catalog-results"></div></section>' +
    '<section class="field-panel field-detail" id="catalog-detail" tabindex="-1" aria-label="物品详情"></section></div>';
  refreshCatalog(ctx);
}

export function refreshCatalog(ctx) {
  const results = searchEntries(ctx.game, ctx.catalog.query, ctx.catalog.category);
  const maxPage = Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1);
  ctx.catalog.page = Math.min(ctx.catalog.page, maxPage);
  const page = ctx.catalog.page;
  const subset = results.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  document.querySelector('#catalog-results').innerHTML = '<div class="field-row field-result-line"><span aria-live="polite">' + results.length + ' 条结果</span><div class="field-actions">' +
    button('上一页', 'catalog-page', '-1', '', page === 0) + '<span>' + (page + 1) + ' / ' + (maxPage + 1) + '</span>' +
    button('下一页', 'catalog-page', '1', '', page === maxPage) + '</div></div>' +
    (subset.length ? '<ul class="field-result-list">' + subset.map(row =>
      '<li><button class="field-result" type="button" data-field-action="catalog-item" data-value="' + h(row.id) + '" aria-pressed="' + String(row.id === ctx.catalog.item) + '">' +
      '<span class="field-result-name">' + itemIcon(ctx, row) + h(row.name) + '</span><small>' + h(categories[row.category]) + ' · ' + h(offerLabel(row)) + '</small></button></li>').join('') + '</ul>' : '<p class="field-empty">没有符合条件的物品。</p>');
  const selected = ctx.game.entries.get(ctx.catalog.item);
  document.querySelector('#catalog-detail').innerHTML = (selected ? renderEntry(ctx, selected) : '<h2>物品详情</h2><p class="field-empty">从结果中选择一件装备。</p>') + comparison(ctx);
}

function entryFacts(row) {
  const { item, weapon, vehicle, buildable, projectile } = row;
  const base = [['参考价', offerLabel(row)], ['重量', unit(item?.weight, 'kg')], ['背包尺寸', item?.grid ? item.grid.join(' × ') : '—']];
  if (item?.maxStack > 1) base.push(['单组堆叠上限', n(item.maxStack)]);
  if (weapon) base.push(['游戏射速', unit(weapon.rpm, '发/分')], ['口径标签', weapon.calibers?.join(' / ') || '—'], ['参考射程', unit(weapon.effectiveRange, 'm')], ['开镜时间', unit(weapon.adsTime, 's')]);
  if (vehicle) base.push(['载员', n(vehicle.seats)], ['速度（导出值）', n(vehicle.maxSpeed)], ['油箱容量（导出值）', n(vehicle.maxFuel)], ['生命值', n(vehicle.health?.initial)]);
  if (buildable) base.push(['尺寸', buildable.size?.join(' × ') + ' m'], ['耐久', n(buildable.maxHealth)]);
  if (projectile) base.push(['基础游戏伤害', n(projectile.damage)], ['伤害类别', projectile.damageType?.split('.').slice(2).join(' · ')]);
  return base;
}

function renderEntry(ctx, row) {
  const { item, attachment, weapon, armor, vehicle, buildable, publicRecord } = row;
  let more = '';
  if (row.offers.length) more += '<details><summary>商店价格与数量</summary>' + table(['包数', '导出原价', '参考价', '版本来源'], row.offers.map(offer =>
    [offer.amount, cash(offer.originalPrice), cash(offer.price), offer.publicPrice ? 'MetaForge ' + ctx.game.snapshot.build : offer.patch ? '公告 ' + offer.patch.version : 'Build ' + ctx.game.build])) + '</details>';
  const reticles = [...new Set((publicRecord?.sight?.modes || []).map(mode => mode.reticle).filter(Boolean))];
  if (reticles.length) more += '<p>公开瞄具分划　' + h(reticles.join(' / ')) + '</p>';
  if (row.changes.length) more += '<h3>公告变更</h3><ul>' + row.changes.map(change => '<li>' + h(change.field === 'vendorPrice' ? cash(change.before) + ' → ' + cash(change.after) : '等级 ' + change.before + ' → ' + change.after) + ' · ' +
    ext(change.version + ' 公告', change.source) + '</li>').join('') + '</ul>';
  if (weapon) {
    const slots = compatibleSlots(ctx.game, weapon);
    const ammunition = compatibleAmmo(ctx.game, weapon);
    more += '<details><summary>原始配件槽与兼容弹药</summary><p>' + h(ammunition.length ? names(ammunition) : '导出表没有匹配的弹药物品。') + '</p>' +
      table(['槽位', '兼容记录'], slots.map(slot => [slotNames[slot.slot] || slot.slot, names(slot.options)])) + '</details>';
  }
  const modifiers = [...(attachment?.modifiers || []), ...(attachment?.characterModifiers || []), ...(armor?.modifiers || [])];
  if (modifiers.length) more += '<details><summary>游戏属性修正</summary>' + table(['属性', '操作', '值'], modifiers.map(row => [row.attribute, row.op, n(row.value)])) + '</details>';
  if (armor?.coveredLocations?.length) more += '<p>覆盖部位　' + h(armor.coveredLocations.map(id => areaNames[id] || id).join('、')) + '</p>';
  if (vehicle?.weapons?.length) more += '<p>游戏载具武装　' + h(vehicle.weapons.join('、')) + '</p>';
  if (buildable?.placementRules?.length) more += '<p>放置规则标签　' + h(buildable.placementRules.join('、')) + '</p>';
  const loot = ctx.game.loot.filter(table => table.items?.some(entry => entry.item?.toLowerCase() === row.id));
  if (loot.length) more += '<details><summary>关联掉落表</summary><p>' + h(loot.map(table => table.id).join('、')) + '</p></details>';

  return '<div class="field-item-heading">' + itemIcon(ctx, row, 'large') + '<div><h2>' + h(row.name) + '</h2><p class="field-code">' +
    h(row.originalName !== row.name ? row.originalName + ' · ' + row.id : row.id) + '</p></div></div>' +
    (publicRecord?.wip ? '<p class="field-muted">MetaForge 将此条目标记为开发中。</p>' : '') +
    (item?.description ? '<p class="field-description">' + h(item.description).replace(/\n/g, '<br>') + '</p>' : '') + facts(entryFacts(row)) +
    (item?.unlock ? '<p>解锁条件　' + h((item.unlockTracks || [item.unlock]).map(unlockLabel).join(' 或 ')) + '</p>' : '') + more +
    '<div class="field-actions">' +
    button(ctx.catalog.compare.includes(row.id) ? '从对比移除' : '加入对比', 'compare', row.id) +
    (buildable ? button('添加到基地规划', 'plan-buildable', row.id, 'accent') :
      row.category !== 'vehicles' ? button('添加到配装', 'plan-item', row.id, 'accent') : '') +
    (weapon ? button('查看游戏内弹道', 'ballistics-item', row.id) : '') +
    (row.offers.length ? link('在地图查看商人', ctx.merchantLink()) : '') + '</div>';
}

function comparison(ctx) {
  const chosen = ctx.catalog.compare.map(id => ctx.game.entries.get(id)).filter(Boolean);
  if (!chosen.length) return '';
  const rows = chosen.map(row => new Map(entryFacts(row)));
  const fields = [...new Set(rows.flatMap(row => [...row.keys()]))];
  return '<h3>并排对比</h3>' + table(['属性', ...chosen.map(row => row.name)], fields.map(field => [field, ...rows.map(row => row.get(field) || '—')])) +
    '<div class="field-actions">' + button('清空对比', 'compare-clear') + '</div>';
}

function lineChart(results, range) {
  const max = Math.max(1, ...results.map(result => result.damage || 0));
  const points = results.map(row => [28 + row.distance / range * 300, 112 - row.damage / max * 90].map(v => v.toFixed(1)).join(',')).join(' ');
  return '<svg class="field-chart" viewBox="0 0 350 145" role="img" aria-label="射程内各距离的游戏伤害走势"><path d="M28 16v96h300 M28 64h300" stroke="#5b6655" fill="none"/>' +
    '<polyline points="' + points + '" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>' +
    '<g fill="#afbba4" font-size="10"><text x="28" y="130">0 m</text><text x="328" y="130" text-anchor="end">' + h(range) + ' m</text><text x="4" y="27">' + h(n(max)) + '</text></g></svg>';
}

export function renderBallistics(ctx) {
  const state = ctx.ballistics;
  const entries = ctx.game.sorted.filter(row => row.weapon && compatibleAmmo(ctx.game, row.weapon).some(ammo => ammo.projectile.damageType?.startsWith('Meta.Damage.Bullet.')));
  if (!entries.some(row => row.id === state.weapon)) state.weapon = entries.find(row => row.id === 'id.item.ak74m')?.id || entries[0]?.id;
  const weapon = ctx.game.entries.get(state.weapon);
  if (!weapon) { ctx.root.innerHTML = '<p class="field-empty">当前数据没有可计算的武器。</p>'; return; }
  const choices = compatibleAmmo(ctx.game, weapon.weapon).filter(ammo => ammo.projectile.damageType?.startsWith('Meta.Damage.Bullet.'));
  if (!choices.some(row => row.id === state.ammo)) state.ammo = choices[0]?.id;
  const ammo = ctx.game.entries.get(state.ammo);
  const result = estimateDamage(ctx.game, weapon, ammo, state.body, state.distance, state.health);
  const range = Math.min(2000, Math.max(100, state.distance, ...(result?.falloff.map(row => row.distance) || [])));
  const curve = result ? Array.from({ length: 41 }, (_, index) => index / 40 * range).map(distance =>
    ({ distance, damage: estimateDamage(ctx.game, weapon, ammo, state.body, distance, state.health).damage })) : [];
  const points = [...new Set([0, 25, 100, 300, 600, state.distance])].sort((a, b) => a - b);
  ctx.root.innerHTML = '<div class="field-grid"><section class="field-panel"><h2>游戏内弹道</h2><div class="field-row">' +
    select('武器', 'ballistic-weapon', listOptions(entries), state.weapon) + select('弹药', 'ballistic-ammo', listOptions(choices), state.ammo) +
    '</div><div class="field-row">' + select('命中部位', 'ballistic-body', Object.entries(areaNames), state.body) +
    numeric('距离（m）', 'ballistic-distance', state.distance, 0, 2000) + numeric('目标生命', 'ballistic-health', state.health, 1, 1000) + '</div>' +
    '<p class="field-muted">按 Build ' + h(ctx.game.build) + ' 的基础伤害、弹种、部位和距离衰减计算。目标采用无护甲模型。飞行时间使用游戏导出的枪口速度作定速估算。</p>' +
    (result ? facts([['游戏单发伤害', n(result.damage)], ['预计命中次数', n(result.shots)], ['全自动理论时间', unit(result.seconds, 's')], ['定速飞行估算', unit(result.timeAtConstantSpeed, 's')]]) :
      '<p class="field-warn">该组合缺少可核实的伤害或衰减字段。</p>') + '</section><section class="field-panel"><h2>游戏伤害曲线</h2>' +
    (result ? lineChart(curve, range) + table(['距离', '单发伤害', '衰减系数'], points.map(distance => {
      const estimate = estimateDamage(ctx.game, weapon, ammo, state.body, distance, state.health);
      return [unit(distance, 'm'), n(estimate.damage), n(estimate.distanceMultiplier)];
    })) : '<p class="field-empty">没有可绘制的曲线。</p>') +
    '<p class="field-muted">曲线用于游戏配装比较。护甲、穿透、真实游戏阻力积分与服务器判定未计入。</p></section></div>';
}

export function renderProgress(ctx) {
  const { game, state, progress } = ctx;
  const role = game.roles.find(row => row.id === progress.role);
  const level = state.levels[progress.role] ?? 0;
  const track = game.sorted.map(row => ({
    row, unlock: (row.item?.unlockTracks || [row.item?.unlock]).find(entry => entry?.role === progress.role),
  })).filter(entry => entry.unlock)
    .sort((a, b) => a.unlock.level - b.unlock.level || a.row.name.localeCompare(b.row.name, 'zh-CN'));
  const filtered = track.filter(({ row, unlock }) => !progress.next || unlock.level >= level && !state.unlocked.includes(row.id));
  const page = Math.min(Math.floor(Math.max(0, filtered.length - 1) / 18), progress.page);
  progress.page = page;
  const xp = role?.levels.find(row => row.level === level)?.xp;
  const next = role?.levels.find(row => row.level === level + 1)?.xp;
  const skills = game.skills.filter(row => row.role === progress.role);
  ctx.root.innerHTML = '<div class="field-grid wide-left"><section class="field-panel"><h2>解锁记录</h2><div class="field-row">' +
    select('职业', 'progress-role', Object.entries(roleNames), progress.role) + numeric('我的等级', 'progress-level', level, 0, 999) + '</div>' +
    '<div class="field-row"><label class="field-check"><input type="checkbox" data-field="progress-next"' + (progress.next ? ' checked' : '') + '>显示当前等级及以后仍未记录的物品</label></div>' +
    (filtered.length ? '<ul class="field-result-list">' + filtered.slice(page * 18, page * 18 + 18).map(({ row, unlock }) =>
      '<li class="field-progress-item"><label class="field-check"><input type="checkbox" aria-label="已解锁 ' + h(row.name) + '" data-field="progress-unlock" value="' + h(row.id) + '"' +
      (state.unlocked.includes(row.id) ? ' checked' : '') + '>已解锁</label> <a href="?view=codex&amp;item=' + encodeURIComponent(row.id) + '">' + h(row.name) + '</a><small>' +
      'Lv.' + h(unlock.level) + ' · ' + h(cash(unlock.cost)) + '</small></li>').join('') + '</ul>' : '<p class="field-empty">此轨道没有符合条件的解锁项。</p>') +
    '<div class="field-row">' + button('上一页', 'progress-page', '-1', '', page === 0) + '<span>' + filtered.length + ' 条</span>' +
    button('下一页', 'progress-page', '1', '', (page + 1) * 18 >= filtered.length) + '</div></section>' +
    '<section class="field-panel"><h2>职业等级与技能</h2>' + facts([['当前等级', n(level)], ['当前等级累计经验', n(xp)], ['下一级累计经验', n(next)],
      ['已记录的解锁', state.unlocked.filter(id => track.some(({ row }) => row.id === id)).length + ' / ' + track.length]]) +
    '<p class="field-muted">手动记录保存在本机。' + (game.snapshot
      ? '职业经验与公开解锁来自 MetaForge ' + h(game.snapshot.progression.generatedAt) + '，技能引用基础导出。'
      : '等级和经验使用公开导出 Build ' + h(game.build) + '。') + '</p>' +
    (skills.length ? '<details><summary>职业技能（' + skills.length + ' 项）</summary>' + skills.map(skill =>
      '<details><summary>' + h(skill.name) + '</summary><p>' + h(skill.description) + '</p>' +
      table(['属性', '等级曲线'], (skill.effects || []).map(effect => [effect.attribute, (effect.levels || []).map(row => 'Lv.' + row.level + ' = ' + n(row.value)).join(' · ')])) + '</details>').join('') + '</details>' : '') +
    '<details><summary>通用任务与成就</summary><ul>' + (game.progression.achievements || []).map(item => '<li>' + h(item.name + ' · ' + item.description) + '</li>').join('') +
    '</ul>' + (game.progression.passiveMissions || []).map(row => '<details><summary>' + h(row.challenges?.[0]?.name || row.id) + '</summary>' +
      table(['目标', '需求', '奖励'], (row.challenges || []).map(item => [item.name, n(item.target), n(item.reward?.amount) + ' ' + (item.reward?.currency || '')])) + '</details>').join('') + '</details>' +
    goldExchange(game) + '</section>' + publicPlayerPanel(ctx) + '</div>';
}

const snapshotLabels = {
  'database.json': '装备库', 'progression.json': '职业与解锁', 'buildables.json': '工事', 'vehicles.json': '载具',
  'attachment-stats.json': '配件属性', 'ballistics.json': '弹道参考', 'armour.json': '装甲',
  'economy.json': '经济', 'skins.json': '外观', 'changelog.json': '数据改动', 'patch-notes.json': '补丁索引',
  'map-bakurani.json': 'Bakurani', 'map-ozeti.json': 'Ozeti', 'map-zestafona.json': 'Zestafona', 'map-sabatulo.json': 'Sabatulo',
};

function snapshotPanel(snapshot) {
  if (!snapshot) return '';
  return '<h3>MetaForge 公开快照</h3>' + facts([
    ['装备变更版本', snapshot.patch + ' / ' + snapshot.build], ['装备表生成日', snapshot.database.generatedAt],
    ['公开数据文件', n(snapshot.files.length)],
  ]) + '<details><summary>查看本地 JSON 和各表日期</summary><ul>' + snapshot.files.map(file => {
    if (!Object.hasOwn(snapshotLabels, file.file)) return '';
    const stamp = file.generatedAt || file.terrainVersions?.join(' / ');
    return '<li>' + ext(snapshotLabels[file.file], snapshot.directory + file.file) + (stamp ? ' · ' + h(stamp) : '') + '</li>';
  }).join('') + '</ul><p>' + ext('来源与 SHA-256', snapshot.directory + 'manifest.json') + '</p></details>';
}

export function renderUpdates(ctx) {
  const { game } = ctx;
  ctx.root.innerHTML = '<div class="field-grid wide-left"><section class="field-panel field-stack"><h2>官方补丁</h2>' + game.patches.patches.map(patch =>
    '<article><h3>' + h(patch.version + ' · ' + patch.title) + '</h3><p class="field-muted">' + h('公告 ' + patch.date + (patch.effectiveDate ? ' · 维护 ' + patch.effectiveDate : '')) + '</p>' +
    '<ul>' + patch.notes.map(note => '<li>' + h(note) + '</li>').join('') + '</ul>' +
    (patch.changes?.length ? table(['物品', '公告前', '公告后'], patch.changes.map(change =>
      change.field === 'vendorPrice' ? [change.name, cash(change.before), cash(change.after)] : [change.name, 'Lv.' + change.before, 'Lv.' + change.after])) : '') +
    '<p>' + ext('Steam 官方公告', patch.source) + '</p></article>').join('') +
    '</section><aside class="field-panel"><h2>已安装数据</h2>' + snapshotPanel(game.snapshot) + facts([['基础导出 Build', String(game.build)], ['基础校验文件', n(game.manifestFiles)], [game.snapshot ? '合并物品' : '物品', n(game.items.length)],
      ['武器', n(game.weapons.length)], ['配件', n(game.attachments.length)], ['弹丸', n(game.projectiles.length)], ['载具', n(game.vehicles.length)], ['工事', n(game.buildables.length)]]) +
    (game.snapshot
      ? '<p>配装使用已核对的公开报价。配件兼容与游戏内弹道计算使用基础导出。</p>'
      : '<p>配装采用与导出原价匹配的官方调价和参考价。</p>') +
    (game.snapshotError ? '<p class="field-warn">公开快照暂时无法读取，当前显示基础导出。</p>' : '') +
    '<p class="field-muted">最近核对公告 ' + h(game.patches.checkedAt) + '</p><p>' + ext('查看导出版本', game.source) + ' · ' + ext('Steam 新闻中心', game.patches.news) + '</p></aside></div>';
}
