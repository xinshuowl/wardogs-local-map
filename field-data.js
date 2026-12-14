import { publicCatalog, publicCategory, publicOffer } from './field-public-data.js';

const getJson = async path => {
  const response = await fetch(path);
  if (!response.ok) throw new Error('无法读取 ' + path + '（HTTP ' + response.status + '）');
  return response.json();
};
const key = value => String(value).toLowerCase();
const finite = value => typeof value === 'number' && Number.isFinite(value);
const collator = new Intl.Collator(['zh-CN', 'en'], { numeric: true });
const byId = rows => new Map(rows.map(row => [key(row.id), row]));

export const categories = {
  all: '全部', weapons: '武器', attachments: '配件', ammo: '弹药', armor: '护甲与头盔',
  medical: '医疗', utilities: '工具与携行', vehicles: '载具', buildables: '工事', items: '其他物品'
};
export const roleNames = {
  Wardog: '战狗', Infantry: '步兵', Support: '支援', Recon: '侦察', Medic: '医疗兵',
  Driver: '驾驶员', Pilot: '飞行员'
};
export const slotNames = {
  Sight: '瞄具', Muzzle: '枪口', Underbarrel: '下挂', Magazine: '弹匣', Stock: '枪托',
  Barrel: '枪管', Grip: '握把', Handguard: '护木', DustCover: '防尘盖', Chamber: '枪膛'
};
export const areaNames = {
  Head: '头部', Neck: '颈部', 'Torso.Upper': '上胸', 'Torso.Middle': '胸腹', 'Torso.Lower': '下腹',
  Pelvis: '骨盆', 'Arm.Upper': '上臂', 'Arm.Lower': '前臂', 'Arm.Hand': '手部',
  'Leg.Thigh': '大腿', 'Leg.Calf': '小腿', 'Leg.Foot': '脚部'
};
const aliases = {
  'id.item.bandage': '绷带', 'id.item.superbandage': '个人急救包', 'id.item.molotov': '燃烧瓶',
  'id.item.defibrillator.standard': '除颤器', 'id.item.ghilliearmor': '吉利服'
};
const glossary = [
  [/Bandage/i, '绷带'], [/First Aid|Medkit|Medical/i, '医疗 急救包'], [/Defibrillator/i, '除颤器'],
  [/Backpack|Rucksack/i, '背包 携行'], [/Chest Rig|Vest/i, '背心 携行'], [/Ghillie/i, '吉利服'],
  [/Helmet/i, '头盔'], [/Armor|Plate Carrier/i, '护甲 防弹'], [/Scope|Optic|Sight|Red Dot/i, '瞄具 倍镜 红点'],
  [/Ammo|Ammunition/i, '弹药 子弹'], [/Magazine|RND/i, '弹匣'],
  [/Suppressor|Silencer/i, '消音器 抑制器'], [/Bipod/i, '两脚架 脚架'], [/Barrel/i, '枪管'],
  [/Grenade/i, '手雷 投掷物'], [/Fuel/i, '燃油 油桶'], [/Shovel/i, '铲子'], [/Hammer/i, '锤子'],
  [/Tank|L2A6|T-72|Gepard|SPH-2/i, '坦克 装甲车'], [/Helicopter|Havoc|Blackhawk/i, '直升机'],
  [/Assault Rifle/i, '突击步枪'], [/Sniper Rifle/i, '狙击枪'], [/Machine Gun/i, '机枪'],
  [/Bag|Sandbag/i, '沙袋 掩体'], [/Wire/i, '铁丝网'], [/Ladder/i, '梯子'], [/Shelter/i, '掩体']
];

async function loadPublicSnapshot(path) {
  const match = /^metaforge-(CL-\d+)-[a-f0-9]{12}\/manifest\.json$/.exec(path);
  if (!match) throw new Error('公开数据清单路径无效');
  const manifest = await getJson('data/' + path);
  if (manifest.schema !== 1 || manifest.provider !== 'MetaForge' || manifest.build !== match[1] || !Array.isArray(manifest.files)) {
    throw new Error('公开数据版本不一致');
  }
  const directory = 'data/' + path.slice(0, path.lastIndexOf('/') + 1);
  const [database, progression, buildables] = await Promise.all(
    ['database', 'progression', 'buildables'].map(name => getJson(directory + name + '.json'))
  );
  if (![database.items, progression.roles, progression.unlocks].every(Array.isArray) || !buildables.buildables) {
    throw new Error('公开数据表格式不受支持');
  }
  return { ...manifest, directory, database, progression, buildables };
}

export async function loadGame() {
  const [index, patches] = await Promise.all([getJson('data/game-index.json'), getJson('data/patches.json')]);
  if (index.schema !== 1 || !/^game-\d+\.json$/.test(index.file) || patches.schema !== 1) throw new Error('数据清单版本不受支持');
  const raw = await getJson('data/' + index.file);
  if (raw.schema !== 1 || raw.build !== index.build) throw new Error('数据包与索引的 Build ID 不一致');
  let game, snapshotError = false;
  if (index.snapshot) {
    try {
      game = indexGame(raw, patches, await loadPublicSnapshot(index.snapshot));
    } catch {
      snapshotError = true;
    }
  }
  game ??= indexGame(raw, patches);
  game.snapshotError = snapshotError;
  try {
    const sprite = await getJson('data/icons-' + raw.build + '.json');
    if (sprite.build === raw.build && sprite.image === 'field-icons-' + raw.build + '.webp' &&
        Number.isInteger(sprite.columns) && sprite.columns > 1 && Number.isInteger(sprite.rows) && sprite.rows > 1 && sprite.icons) {
      game.sprite = sprite;
    }
  } catch {}
  return game;
}

export function indexGame(raw, patches, snapshot = null) {
  const catalog = snapshot && publicCatalog(raw, snapshot);
  const items = byId(catalog?.items || raw.items);
  const rawNames = new Map(raw.items.map(item => [key(item.id), item.name]));
  const weapons = byId(raw.weapons);
  const attachments = byId(raw.attachments);
  const projectiles = byId(raw.projectiles);
  const vehicles = byId(raw.vehicles);
  const armor = byId(raw.armor);
  const buildables = byId(catalog?.buildables || raw.buildables);
  const compatibility = new Map();
  for (const [weaponId, slot, itemId, isDefault] of raw.compatibility || []) {
    if (!compatibility.has(weaponId)) compatibility.set(weaponId, new Map());
    const slots = compatibility.get(weaponId);
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push({ id: itemId, isDefault });
  }
  const patchChanges = new Map();
  for (const patch of patches.patches) for (const entry of patch.changes || []) {
    const id = key(entry.id);
    if (!patchChanges.has(id)) patchChanges.set(id, []);
    patchChanges.get(id).push({ ...entry, version: patch.version, date: patch.date, source: patch.source });
  }

  const offers = new Map();
  for (const item of items.values()) {
    for (const offer of item.vendor || []) {
      if (!finite(offer.price) || offer.price < 0 || !Number.isInteger(offer.amount) || offer.amount < 1) continue;
      const id = key(offer.tag);
      if (!offers.has(id)) offers.set(id, []);
      offers.get(id).push(offer);
    }
  }

  const ammoByItem = new Map();
  for (const projectile of projectiles.values()) for (const id of projectile.items || []) ammoByItem.set(key(id), projectile);

  const entries = new Map();
  for (const id of new Set([...items.keys(), ...weapons.keys(), ...attachments.keys(), ...vehicles.keys(), ...armor.keys(), ...buildables.keys()])) {
    const item = items.get(id);
    const weapon = weapons.get(id);
    const attachment = attachments.get(id);
    const vehicle = vehicles.get(id);
    const protection = armor.get(id);
    const buildable = buildables.get(id);
    const projectile = ammoByItem.get(id);
    const publicRecord = catalog?.records.get(id);
    const oldCategory = vehicle || item?.kind === 'vehicle' ? 'vehicles' : weapon ? 'weapons' :
      attachment ? 'attachments' : projectile || item?.tags?.includes('Item.Ammo') ? 'ammo' :
      protection ? 'armor' : buildable ? 'buildables' : item?.tags?.includes('Item.Context.Medical') ? 'medical' :
      item?.tags?.some(tag => /QuickSlot|Backpack|Tool|Utility/i.test(tag)) ? 'utilities' : 'items';
    const category = publicCategory(publicRecord) ?? oldCategory;
    const originalName = publicRecord?.name || vehicle?.name || weapon?.name || item?.name || attachment?.name || protection?.name || buildable?.name || id;
    const zh = aliases[id];
    const changes = patchChanges.get(id) || [];
    const baselineOffers = (offers.get(id) || []).map(offer => {
      const patch = changes.find(change => change.field === 'vendorPrice' && change.appliesToExport === raw.build && change.before === offer.price);
      return { amount: offer.amount, originalPrice: offer.price, price: patch?.after ?? offer.price, patch, categories: offer.categories };
    });
    const currentOffer = publicOffer(publicRecord, baselineOffers);
    const offersForItem = currentOffer ? [currentOffer] : baselineOffers;
    const announcement = offersForItem.length ? null : changes.find(change =>
      change.field === 'vendorPrice' && change.referenceQuote?.build === raw.build &&
      Number.isSafeInteger(change.referenceQuote.amount) && change.referenceQuote.amount > 0 &&
      Number.isSafeInteger(change.after) && change.after >= 0);
    const referenceOffer = announcement ? {
      amount: announcement.referenceQuote.amount, originalPrice: null, price: announcement.after,
      patch: announcement, announcementOnly: true
    } : null;
    const name = zh || originalName;
    const search = [id, name, originalName, rawNames.get(id), item?.subtitle, categories[category], ...glossary.filter(([match]) => match.test(originalName + ' ' + item?.subtitle)).map(([, word]) => word),
      ...(weapon?.calibers || []).map(caliber => caliber.replace(/^(\d)(\d{2})(mm)$/i, '$1.$2$3')),
      ...(weapon?.calibers || []), ...(item?.tags || [])].join(' ').toLowerCase();
    entries.set(id, { id, name, originalName, icon: item?.icon || buildable?.icon, search, item, weapon, attachment, vehicle, armor: protection, buildable, projectile, category, offers: offersForItem, referenceOffer, changes, publicRecord });
  }

  const sorted = [...entries.values()].sort((left, right) => collator.compare(left.name, right.name));
  const sortedVisible = sorted.filter(row => !row.item?.developer);
  const updated = catalog && { items: catalog.items, roles: catalog.roles, buildables: catalog.buildables };
  return { ...raw, ...updated, snapshot, patches, entries, sorted: sortedVisible, compatibility, patchChanges };
}

export function matchPlayerUnlocks(game, player) {
  return (player.unlockIds || []).filter(id => game.entries.get(id)?.item?.unlock);
}

export function mergePlayerProgress(game, state, player) {
  const levels = { ...state.levels };
  for (const [role, level] of Object.entries(player.levels)) {
    if (!Object.hasOwn(roleNames, role) || !Number.isInteger(level) || level < 0 || level > 999) continue;
    levels[role] = Math.max(level, levels[role] ?? 0);
  }
  const unlocked = [...new Set([...state.unlocked, ...matchPlayerUnlocks(game, player)])];
  if (unlocked.length > 1500) throw new Error('解锁记录已达到本机容量上限。');
  return { ...state, levels, unlocked };
}

export function searchEntries(game, query, category = 'all') {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return game.sorted.filter(entry => (category === 'all' || entry.category === category) && terms.every(term => entry.search.includes(term)));
}

export function compatibleSlots(game, weapon) {
  if (!weapon) return [];
  const published = game.compatibility.get(key(weapon.id));
  return (weapon.slots || []).filter(slot => slot.slot !== 'Chamber').map((slot, index) => {
    const matches = published?.get(slot.slot) || [];
    const ids = [...new Set(matches.map(record => record.id))];
    const options = ids.map(id => game.entries.get(id)).filter(entry => entry && !entry.item?.developer)
      .sort((left, right) => collator.compare(left.name, right.name));
    return { ...slot, default: matches.find(record => record.isDefault)?.id || slot.default, index, options };
  }).filter(slot => slot.options.length);
}

export function compatibleAmmo(game, weapon) {
  if (!weapon) return [];
  const matches = game.compatibility.get(key(weapon.id))?.get('Chamber') || [];
  const ids = [...new Set(matches.map(record => record.id))];
  return ids.map(id => game.entries.get(id)).filter(entry => entry?.projectile && !entry.item?.developer);
}

export function purchasePlan(entry, count) {
  if (entry.buildable && finite(entry.buildable.cost)) return { price: entry.buildable.cost * count, originalPrice: entry.buildable.cost * count, quantity: count };
  const offers = entry.offers.length || !entry.referenceOffer ? entry.offers : [entry.referenceOffer];
  const candidates = offers.map(offer => {
    const batches = Math.ceil(count / offer.amount);
    const originalPrice = offer.originalPrice === null ? null : offer.originalPrice * batches;
    return { ...offer, price: offer.price * batches, originalPrice, quantity: offer.amount * batches };
  });
  return candidates.sort((left, right) => left.price - right.price || left.quantity - right.quantity)[0] || null;
}

export function loadoutTotals(game, payload) {
  const roster = new Map();
  function add(id, count, inventory) {
    if (!game.entries.has(id)) return;
    if (!roster.has(id)) roster.set(id, { count: 0, inventory: 0 });
    const row = roster.get(id);
    row.count += count;
    if (inventory) row.inventory += count;
  }
  payload.stock.forEach(row => add(row.id, row.count, true));
  for (const [weaponType, weaponId] of Object.entries(payload.weapons)) {
    const weapon = game.entries.get(weaponId)?.weapon;
    if (!weapon) continue;
    add(weaponId, 1, false);
    for (const slot of compatibleSlots(game, weapon)) {
      const selection = payload.attachments[weaponType + ':' + slot.index];
      if (slot.options.some(row => row.id === selection)) add(selection, 1, false);
    }
  }
  const totals = { cost: 0, kg: 0, cells: 0, missingCost: [], missingWeight: [], missingGrid: [], entries: [] };
  for (const [id, { count, inventory }] of roster) {
    const entry = game.entries.get(id);
    const price = purchasePlan(entry, count);
    const itemWeight = entry.item?.weight;
    const grid = entry.item?.grid;
    totals.entries.push({ entry, count, inventory, price });
    if (price) totals.cost += price.price;
    else totals.missingCost.push(entry.name);
    if (finite(itemWeight)) totals.kg += itemWeight * count;
    else totals.missingWeight.push(entry.name);
    if (inventory) {
      if (grid?.length === 2 && grid.every(finite)) {
        const stack = Math.max(1, entry.item.maxStack || 1);
        totals.cells += Math.ceil(inventory / stack) * grid[0] * grid[1];
      } else totals.missingGrid.push(entry.name);
    }
  }
  return totals;
}

export function estimateDamage(game, weaponEntry, ammo, bodyArea, distance, health) {
  const weapon = weaponEntry?.weapon;
  const projectile = ammo?.projectile;
  if (!weapon || !projectile || !projectile.damageType?.startsWith('Meta.Damage.Bullet.') || !finite(projectile.damage) ||
      !compatibleAmmo(game, weapon).includes(ammo) || !finite(distance) || distance < 0 || !finite(health) || health <= 0) return null;
  const falloff = [...(weapon.damageFalloff || [])].filter(point => finite(point.distance) && finite(point.multiplier)).sort((a, b) => a.distance - b.distance);
  if (!falloff.length) return null;
  const next = falloff.findIndex(point => point.distance >= distance);
  let distanceMultiplier = falloff.at(-1).multiplier;
  if (next === 0) distanceMultiplier = falloff[0].multiplier;
  if (next > 0) {
    const low = falloff[next - 1], high = falloff[next];
    distanceMultiplier = low.multiplier + (high.multiplier - low.multiplier) * (distance - low.distance) / (high.distance - low.distance);
  }
  const weaponClass = weaponEntry.item?.tags?.find(tag => tag.startsWith('Item.Archetype.'))?.replace('Item.Archetype.', 'Weapon.');
  const locations = game.hitLocations.find(item => item.weaponClass === weaponClass)?.multipliers;
  const universal = game.hitLocations.find(item => item.weaponClass === 'Universal')?.multipliers;
  const hitMultiplier = locations?.[bodyArea] ?? universal?.[bodyArea];
  if (!finite(hitMultiplier)) return null;
  const tags = ammo.item?.tags || [];
  const ammoType = tags.find(tag => tag.startsWith('Item.Ammo.Type.'))?.slice('Item.Ammo.Type.'.length);
  const variant = ammoType === 'FMJ.Tracer' ? 'Tracer' : ammoType;
  const adjustment = game.ammoTypes.find(type => type.ammoType === variant);
  const damageClass = projectile.damageContext?.find(tag => tag.startsWith('Meta.Damage.Arms.'))?.split('.').at(-1);
  const ammoMultiplier = adjustment?.byArmsClass?.[damageClass] ?? adjustment?.modifier ?? 1;
  const damage = projectile.damage * distanceMultiplier * hitMultiplier * ammoMultiplier;
  const shots = damage > 0 ? Math.ceil(health / damage) : null;
  return { damage, shots, seconds: shots !== null && weapon.fireModes.includes('Automatic') && weapon.rpm > 0 ? (shots - 1) * 60 / weapon.rpm : null,
    falloff, ammoMultiplier, hitMultiplier, distanceMultiplier,
    timeAtConstantSpeed: weapon.muzzleVelocity > 0 ? distance / weapon.muzzleVelocity : null };
}
