import { categories, compatibleAmmo, compatibleSlots, loadoutTotals, roleNames, slotNames } from './field-data.js';
import { inspectBase, mapLink, SIDE_METRES } from './field-plans.js';
import { h, n, cash, unit, facts, button, link, select, numeric, table, listOptions } from './field-ui.js';

const placementNames = {
  WithinFobBounds: '前进基地范围内', WithinLadderBounds: '梯子放置范围内', SafeZone: '安全区',
  NotInsideEnemyFobBounds: '敌方基地范围之外', Fob: '前进基地', LimitedByFOBCondition: '受前进基地条件限制'
};
const slotTitles = { primary: '主武器', secondary: '副武器' };

function planActions(ctx, kind) {
  const plan = ctx.plans[kind];
  const saved = ctx.state.plans.filter(record => record.plan.kind === kind);
  return '<div class="field-row"><label class="field-input field-grow">方案名称<input maxlength="64" data-field="plan-name" value="' + h(plan.name) + '"></label>' +
    select('已保存方案', 'plan-open', saved.map(row => [row.id, row.plan.name]), ctx.activeIds[kind], '选择方案') + '</div><div class="field-actions">' +
    button('本机保存', 'plan-save', '', 'accent') + button('分享 / 导出', 'plan-share') + button('导入 JSON', 'plan-import') +
    button('新建草案', 'plan-new') + button('删除已保存方案', 'plan-delete', '', 'danger', !ctx.activeIds[kind]) + '</div>' +
    '<p class="field-muted">方案使用的数据版本 Build ' + h(plan.build) + (plan.build !== ctx.game.build ? '。当前界面按 Build ' + h(ctx.game.build) + ' 匹配已知条目和计算汇总。' : '。') + '</p>';
}

export function renderLoadout(ctx) {
  const payload = ctx.plans.loadout.payload;
  const gear = ctx.game.sorted.filter(row => row.weapon);
  const weapons = Object.keys(slotTitles).map(type => {
    const selected = ctx.game.entries.get(payload.weapons[type]);
    const options = gear.filter(row => row.item?.tags?.includes('Inventory.Slot.' + (type === 'primary' ? 'Primary' : 'Secondary')) ||
      type === 'primary' && !row.item?.tags?.some(tag => /^Inventory\.Slot\.(Primary|Secondary)$/.test(tag)) || row.id === selected?.id);
    if (payload.weapons[type] && !selected?.weapon) {
      options.push({ id: payload.weapons[type], name: payload.weapons[type] + '（当前版本缺少）' });
    }
    const slots = compatibleSlots(ctx.game, selected?.weapon);
    const ammunition = compatibleAmmo(ctx.game, selected?.weapon);
    return '<h3>' + h(slotTitles[type]) + '</h3><div class="field-row">' + select(slotTitles[type], 'weapon-' + type, listOptions(options), selected?.id || payload.weapons[type], '不装备') + '</div>' +
      (selected ? '<p class="field-muted">' + h([selected.weapon?.calibers?.join(' / '), unit(selected.weapon?.rpm, '发/分')].filter(Boolean).join(' · ')) + '</p>' : '') +
      (slots.length ? '<details' + (Object.keys(payload.attachments).some(key => key.startsWith(type + ':')) ? ' open' : '') +
      '><summary>槽位配件（' + slots.length + ' 类）</summary><p class="field-muted">仅选择要额外采购的配件。空白项沿用游戏自带配置。</p><div class="field-row">' +
      slots.map(slot => select(slotNames[slot.slot] || slot.slot, 'attachment-' + type + ':' + slot.index,
        listOptions(slot.options), payload.attachments[type + ':' + slot.index], slot.default ?
          '沿用默认：' + (ctx.game.entries.get(slot.default.toLowerCase())?.name || slot.default) : '沿用默认')).join('') +
      '</div></details>' : '') +
      (ammunition.length ? '<div class="field-row">' + select('兼容弹药', 'ammo-' + type, listOptions(ammunition), ctx.ammoPicker[type], '选择弹药') +
        button('加入背包', 'add-ammo', type, '', !ctx.ammoPicker[type]) + '</div>' : '');
  }).join('');
  const totals = loadoutTotals(ctx.game, payload);
  const noQuotes = totals.missingCost.length > 0 && totals.missingCost.length === totals.entries.length;
  const missing = Object.entries({ '缺少报价（未计入）': totals.missingCost, '未计重量': totals.missingWeight, '未计格数': totals.missingGrid })
    .filter(([, entries]) => entries.length);
  const inventory = ctx.game.sorted.filter(row => !['vehicles', 'buildables'].includes(row.category));
  const sources = ctx.vendorLinks();
  const weightClass = !totals.missingWeight.length ? [...ctx.game.weightClasses].sort((a, b) => b.minWeightKg - a.minWeightKg)
    .find(weight => totals.kg >= weight.minWeightKg) : null;
  const unrecognizedItems = [...payload.stock.map(entry => entry.id), ...Object.values(payload.weapons), ...Object.values(payload.attachments)]
    .filter(id => !ctx.game.entries.has(id));
  const shortages = totals.entries.filter(({ entry }) => {
    const unlock = entry.item?.unlock;
    return unlock && !ctx.state.unlocked.includes(entry.id) && (ctx.state.levels[unlock.role] ?? 0) < unlock.level;
  });
  ctx.root.innerHTML = '<div class="field-grid wide-left"><section class="field-panel"><h2>配装编辑</h2>' + planActions(ctx, 'loadout') + weapons +
    '<h3>背包清单</h3><div class="field-row">' + select('添加装备', 'stock-picker', inventory.map(row => [row.id, row.name + ' · ' + categories[row.category]]), ctx.stockPicker, '选择物品') +
    button('添加', 'stock-add', '', '', !ctx.stockPicker) + '</div><div class="field-stock-list">' +
    (payload.stock.map(({ id, count }) => {
      const row = ctx.game.entries.get(id);
      return '<div class="field-stock-row"><a href="?view=codex&amp;item=' + encodeURIComponent(id) + '">' + h(row?.name || id) + '</a>' +
        numeric('数量', 'stock-count:' + id, count, 1, 999) + button('移除', 'stock-remove', id) + '</div>';
    }).join('') || '<p class="field-empty">背包中没有装备。</p>') +
    '</div></section><section class="field-panel"><h2>预算、负重与空间</h2><div class="field-row">' +
    numeric('预算（$）', 'loadout-budget', payload.budget, 0, 10000000) +
    numeric('背包可用格数', 'loadout-cells', payload.cells, 0, 900) + '</div>' +
    facts([['参考采购小计', noQuotes ? '未收录报价' : cash(totals.cost)], ['已知负重', unit(totals.kg, 'kg')], ['背包已占格数', n(totals.cells) + ' / ' + n(payload.cells)],
      ['导出负重级别', weightClass?.name || '待补全']]) +
    (totals.cost > payload.budget ? '<p class="field-warn">参考采购小计已超过预算。</p>' : '') +
    (totals.cells > payload.cells ? '<p class="field-warn">背包格数已超出设定上限。</p>' : '') +
    (missing.length ? '<ul class="field-muted">' + missing.map(([field, rows]) => '<li>' + h(field + ' · ' + rows.join('、')) + '</li>').join('') + '</ul>' : '') +
    (unrecognizedItems.length ? '<p class="field-warn">当前数据版本缺少 ' + h(unrecognizedItems.join('、')) + '</p>' : '') +
    (shortages.length ? '<p class="field-warn">按本机职业记录仍缺等级　' + h(shortages.map(({ entry }) =>
      entry.name + ' [' + (roleNames[entry.item.unlock.role] || entry.item.unlock.role) + ' Lv.' + entry.item.unlock.level + ']').join('、')) + '</p>' : '') +
    (totals.entries.length ? table(['装备', '计划数量', '购买数量', '参考金额'], totals.entries.map(({ entry, count, price }) => {
      let cost = price ? cash(price.price) : '未收录报价';
      if (price?.announcementOnly) cost += ' · ' + price.patch.version + ' 公告价';
      return [entry.name, n(count), n(price?.quantity), cost];
    })) : '') +
    '<p class="field-muted">报价按商店每包数量向上取整。背包格数按物品堆叠上限相加。背包装填形状和默认配件重量有待游戏内核对。</p>' +
    '<h3>地图商人</h3>' + (sources.length ? '<div class="field-actions">' + sources.map(({ name, url }) => link(name, url)).join('') + '</div>' :
      '<p class="field-muted">当前战场缺少已标注的商人。</p>') +
    '<p class="field-muted">地图标注可用于规划补给路线。实际库存与价格依游戏版本和模式而异。</p></section></div>';
}

const footprintTitle = (entry, row) => entry.name + ' · X ' + n(row.x) + ' / Y ' + n(row.y);
const rotation = angle => ((angle % 360) + 360) % 360;
export function rotatePlacement(placement, angle) { placement.rotation = rotation(placement.rotation + angle); }

export function renderBase(ctx) {
  const plan = ctx.plans.base;
  const payload = plan.payload;
  const inventory = ctx.game.sorted.filter(row => row.buildable);
  const selected = payload.placements.find(row => row.id === ctx.base.selected);
  const lookup = payload.map && ctx.maps[payload.map];
  const leaving = lookup ? mapLink(payload.map, null, payload.anchor) : '';
  const inspected = inspectBase(ctx.game, payload);
  const names = payload.placements.map(row => [row.id, ctx.game.entries.has(row.item) ? footprintTitle(ctx.game.entries.get(row.item), row) : row.item]);
  const previewId = selected?.item || ctx.base.buildable;
  const preview = ctx.game.entries.get(previewId)?.buildable;
  const position = payload.anchor && lookup ? payload.anchor.map((axis, index) => (lookup.bounds[index] + axis / 2048 * lookup.bounds[2]) / 100) : null;
  const board = payload.placements.map((row, index) => {
    const entry = ctx.game.entries.get(row.item);
    if (!entry?.buildable?.size) return '';
    const styles = ['width:' + entry.buildable.size[0] / SIDE_METRES * 100 + '%', 'height:' + entry.buildable.size[1] / SIDE_METRES * 100 + '%',
      'x:' + row.x / SIDE_METRES * 100 + '%', 'y:' + row.y / SIDE_METRES * 100 + '%', 'angle:' + row.rotation + 'deg'].map(text => '--foot-' + text).join(';');
    const classes = ['footprint', selected?.id === row.id ? 'selected' : '', inspected.invalid.has(row.id) ? 'conflict' : ''].join(' ');
    return '<button type="button" class="' + classes + '" style="' + h(styles) + '" data-field-action="base-select" data-value="' + h(row.id) +
      '" aria-label="' + h(footprintTitle(entry, row)) + '"><span aria-hidden="true">' + (index + 1) + '</span></button>';
  }).join('');
  ctx.root.innerHTML = '<div class="field-grid wide-left"><section class="field-panel"><h2>基地规划</h2>' + planActions(ctx, 'base') +
    '<div class="field-row">' + select('战场', 'base-map', Object.values(ctx.maps).map(row => [row.id, row.zh]), payload.map, '未关联战场') +
    select('工事库', 'base-buildable', listOptions(inventory), ctx.base.buildable, '选择工事') + '</div>' +
    '<p class="field-muted">100 × 100 m 平面 · 10 m 网格。选择工事后点击画板，或用下方按钮放在中央。' +
    (position ? ' 地图锚点 X ' + h(n(position[0])) + ' / Y ' + h(n(position[1])) + ' m。' : '') + '</p>' +
    '<div class="field-board' + (ctx.base.buildable ? ' placing' : '') + '" id="field-board" aria-label="基地平面图">' + board + '</div>' +
    '<div class="field-actions">' + button('放到中央', 'base-place-center', '', '', !ctx.base.buildable) +
    (leaving ? link(position ? '定位地图锚点' : '打开战场地图', leaving) : '') + '</div>' +
    '<div class="field-row">' + select('已放置工事', 'base-selected', names, selected?.id, '选择要编辑的工事') + '</div>' +
    (selected ? '<div class="field-row">' + numeric('X（m）', 'base-x', selected.x, 0, 100, .5) + numeric('Y（m）', 'base-y', selected.y, 0, 100, .5) +
      numeric('旋转角度', 'base-rotation', selected.rotation, 0, 359) + '</div><div class="field-actions">' +
      button('旋转 15°', 'base-turn') + button('复制工事', 'base-duplicate') + button('移除工事', 'base-remove', '', 'danger') + '</div>' : '') +
    '</section><aside class="field-panel"><h2>建筑清单</h2>' +
    facts([['工事数', n(payload.placements.length)], ['已知成本', cash(inspected.cost)], ['重叠或越界', n(inspected.invalid.size)]]) +
    (inspected.unknownCost ? '<p class="field-warn">有 ' + n(inspected.unknownCost) + ' 项缺少成本或尺寸。</p>' : '') +
    (inspected.invalid.size ? '<p class="field-warn">请检查画板上标红的工事。尺寸按导出的平面外框估算。</p>' : '') +
    (inspected.list.size ? table(['工事', '数量', '参考成本'], [...inspected.list].map(([id, count]) => {
      const buildable = ctx.game.entries.get(id).buildable;
      return [buildable.name, n(count), cash(Number.isFinite(buildable.cost) ? buildable.cost * count : undefined)];
    })) : '<p class="field-empty">选择工事开始布局。</p>') +
    (preview ? '<h3>' + h(preview.name) + '</h3>' + facts([['尺寸', preview.size.join(' × ') + ' m'], ['成本', cash(preview.cost)], ['耐久', n(preview.maxHealth)]]) +
      '<p>放置标签　' + h(preview.placementRules?.map(rule => placementNames[rule] || rule).join('、') || '—') + '</p>' +
      '<p>游戏工具　' + h(preview.tools?.join('、') || '—') + '</p>' : '') +
    '<p class="field-muted">画板检查平面空间，地图锚点用于在游戏地图找回位置。游戏中的基地权限、坡度和障碍物需要在放置时确认。</p></aside></div>';
}
