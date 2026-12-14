const key = value => value.toLowerCase();
const count = value => Number.isSafeInteger(value) && value >= 0;
const roles = new Map([
  ['career', 'Wardog'], ['wardog', 'Wardog'], ['driver', 'Driver'], ['infantry', 'Infantry'],
  ['medic', 'Medic'], ['pilot', 'Pilot'], ['recon', 'Recon'], ['support', 'Support'],
]);
const roleId = id => typeof id === 'string' ? roles.get(key(id)) : undefined;

function unlockTracks(record, progression, previous) {
  const tracks = new Map();
  for (const entry of [record?.unlock, ...(record?.unlocks || []), ...progression]) {
    const role = roleId(entry?.role);
    if (!role || !count(entry.level) || tracks.has(role)) continue;
    const fallback = previous?.role === role && previous.level === entry.level ? previous.cost : null;
    tracks.set(role, { role, level: entry.level, cost: count(entry.cash) ? entry.cash : fallback });
  }
  if (!tracks.size && previous && record?.unlock?.level !== 0) tracks.set(previous.role, previous);
  return [...tracks.values()];
}

export function publicOffer(record, previous) {
  if (!record || !count(record.price) || !record.vendorCategories?.length) return null;
  const amount = record.amount ?? 1;
  if (!count(amount) || amount === 0) return null;
  const baseline = previous.find(offer => offer.amount === amount);
  const confirmedAmmoPack = record.tab === 'ammunition' && record.amount && baseline;
  if (record.inVendor !== true && !confirmedAmmoPack) return null;
  return { amount, price: record.price, originalPrice: baseline?.originalPrice ?? null, categories: record.vendorCategories, publicPrice: true };
}

export function publicCatalog(raw, snapshot) {
  const records = new Map(snapshot.database.items.map(record => [key(record.id), record]));
  const unlocks = new Map();
  for (const entry of snapshot.progression.unlocks) {
    const id = key(entry.id);
    if (!unlocks.has(id)) unlocks.set(id, []);
    unlocks.get(id).push(entry);
  }
  for (const tracks of unlocks.values()) tracks.push(...tracks.flatMap(track => track.otherTracks || []));
  const items = new Map(raw.items.map(item => [key(item.id), item]));
  for (const [id, record] of records) {
    const previous = items.get(id);
    const tracks = unlockTracks(record, unlocks.get(id) || [], previous?.unlock);
    items.set(id, {
      ...previous, id: previous?.id || record.id, name: record.name,
      kind: previous?.kind || (record.tab === 'vehicles' ? 'vehicle' : 'item'),
      subtitle: record.subtitle ?? previous?.subtitle, description: record.description ?? previous?.description,
      weight: record.weight ?? previous?.weight, grid: record.gridSize ?? previous?.grid,
      maxStack: record.maxStack ?? previous?.maxStack, unlock: tracks[0] ?? null, unlockTracks: tracks,
    });
  }
  for (const [id, item] of items) {
    if (records.has(id) || !unlocks.has(id)) continue;
    const tracks = unlockTracks(null, unlocks.get(id), item.unlock);
    items.set(id, { ...item, unlock: tracks[0] ?? null, unlockTracks: tracks });
  }
  const roleCurves = new Map(snapshot.progression.roles.map(role => [roleId(role.id), role.levels]));
  const roles = raw.roles.map(role => roleCurves.has(role.id) ? {
    ...role, levels: roleCurves.get(role.id).map(level => ({ level: level.level, xp: level.totalXp })),
  } : role);
  const buildables = raw.buildables.map(buildable => {
    const slug = records.get(key(buildable.id))?.slug;
    const record = slug && Object.hasOwn(snapshot.buildables.buildables, slug) ? snapshot.buildables.buildables[slug] : null;
    return record ? { ...buildable, cost: record.cost ?? buildable.cost, maxHealth: record.hitPoints ?? buildable.maxHealth } : buildable;
  });
  return { items: [...items.values()], roles, buildables, records };
}

export function publicCategory(item) {
  if (!item) return null;
  if (item.tab === 'equipment') return item.subcategorySlug === 'medical' ? 'medical' : 'utilities';
  if (['deployables', 'storage', 'throwables'].includes(item.tab)) return 'utilities';
  if (item.tab === 'ammunition') return 'ammo';
  if (['weapons', 'attachments', 'armor', 'vehicles', 'buildables'].includes(item.tab)) return item.tab;
  return null;
}
