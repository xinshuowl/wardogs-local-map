import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const source = resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('Usage: node scripts/build_game_data.mjs <verified upstream data directory>');
const read = async (dir, path) => JSON.parse(await readFile(resolve(dir, path), 'utf8'));
const manifest = await read(source, 'MANIFEST.json');
const build = Number(manifest.provenance.gameBuild);
if (!Number.isSafeInteger(build) || build < 1) throw new Error('Invalid upstream build');

const verified = new Set();
for (const file of manifest.files) {
  if (!/^data\/[\w./-]+$/.test(file.path)) throw new Error(`Invalid upstream path: ${file.path}`);
  const filename = resolve(source, file.path.slice(5));
  const local = relative(source, filename);
  if (!local || isAbsolute(local) || local.split(sep).includes('..') || verified.has(filename)) throw new Error(`Invalid upstream path: ${file.path}`);
  const bytes = await readFile(filename);
  if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`Failed upstream checksum: ${file.path}`);
  verified.add(filename);
}

async function table(path, field) {
  if (!verified.has(resolve(source, path + '.json'))) throw new Error(`Unlisted table: ${path}`);
  const value = await read(source, path + '.json');
  if (Number(value.gameBuild) !== build) throw new Error(`Mismatched build: ${path}`);
  if (field && !Array.isArray(value[field])) throw new Error(`Missing table: ${path}.${field}`);
  return field ? value[field] : value;
}

async function compatibility() {
  const filename = resolve(source, 'csv/weapon-compatibility.csv');
  if (!verified.has(filename)) throw new Error('Missing verified weapon compatibility table');
  const [header, ...rows] = (await readFile(filename, 'utf8')).trim().split(/\r?\n/);
  if (header !== 'weapon_id,weapon_name,slot,item_id,item_name,is_default') throw new Error('Unsupported compatibility table');
  return rows.map(row => {
    const cells = row.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^,]*)/g)?.map((cell, index) => (index ? cell.slice(1) : cell).replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
    const [weapon, , slot, item, , defaultValue] = cells || [];
    if (cells?.length !== 6 || !weapon || !slot || !item || !['true', 'false'].includes(defaultValue)) throw new Error('Invalid compatibility row');
    return [weapon.toLowerCase(), slot, item.toLowerCase(), defaultValue === 'true'];
  });
}
const projectData = path => read(project, path);
const release = `https://github.com/warpuppies/wardogs-data/releases/tag/build-${build}`;
const fields = (row, keys) => Object.fromEntries(keys.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
const data = {
  schema: 1,
  build,
  source: release,
  manifestFiles: verified.size,
  items: (await table('items', 'items')).map(row => fields(row, ['id', 'kind', 'name', 'subtitle', 'description', 'icon', 'developer', 'tags', 'grid', 'maxStack', 'weight', 'durability', 'unlock', 'vendor'])),
  weapons: (await table('weapons', 'weapons')).map(row => fields(row, ['id', 'name', 'fireModes', 'rpm', 'calibers', 'muzzleVelocity', 'effectiveRange', 'damageFalloff', 'accuracy', 'randomDeviation', 'adsTime', 'zeroing', 'slots', 'damage', 'recoil'])),
  attachments: await table('attachments', 'attachments'),
  compatibility: await compatibility(),
  projectiles: (await table('ammo', 'projectiles')).map(row => fields(row, ['id', 'damage', 'damageType', 'damageContext', 'items', 'drag', 'typicalSpeed', 'penetration', 'explosive', 'propulsion', 'massKg', 'diameterMm'])),
  vehicles: (await table('vehicles', 'vehicles')).map(row => fields(row, ['id', 'name', 'maxSpeed', 'maxFuel', 'fuelEconomy', 'seats', 'weapons', 'counterMeasures', 'health', 'kmPerLiter', 'mass'])),
  buildables: (await table('buildables', 'buildables')).map(row => fields(row, ['id', 'name', 'icon', 'cost', 'maxHealth', 'size', 'tools', 'placementRules'])),
  roles: await table('roles', 'roles'),
  skills: await table('skills', 'skills'),
  armor: await table('equipment', 'armor'),
  weightClasses: await table('equipment', 'weightClasses'),
  loot: await table('loot', 'tables'),
  hitLocations: await table('damage', 'hitLocationMultipliers'),
  ammoTypes: await table('damage', 'ammoTypes'),
  progression: fields(await table('meta'), ['currentSeason', 'passiveMissions', 'achievements', 'goldExchange']),
};

const overlays = await projectData('data/patches.json');
for (const patch of overlays.patches) {
  for (const change of patch.changes || []) {
    if (change.field !== 'vendorPrice' || change.appliesToExport !== build) continue;
    const item = data.items.find(row => row.id === change.id);
    const offer = item?.vendor.find(row => row.tag === change.id);
    if (!offer || offer.price !== change.before || !Number.isSafeInteger(change.after) || change.after < 0) throw new Error(`Patch baseline mismatch: ${patch.version} ${change.id}`);
  }
}

const worlds = { bakurani: 'kavkazi', ozeti: 'europe', zestafona: 'north-america' };
const objectives = {};
const objectiveSources = {};
for (const [id, world] of Object.entries(worlds)) objectives[id] = await table(`maps/${world}/objectives`, 'configs');

for (const world of ['sabatulo', 'russia']) {
  const path = `maps/${world}/objectives`;
  if (!verified.has(resolve(source, path + '.json'))) continue;
  const configs = await table(path, 'configs');
  if (configs.length) {
    objectives.sabatulo = configs;
    break;
  }
}
if (!objectives.sabatulo) {
  const snapshot = await projectData('data/sabatulo-objectives.json');
  objectives.sabatulo = snapshot.configs;
  objectiveSources.sabatulo = snapshot.source;
}
const directory = resolve(project, 'data');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, `game-${build}.json`), JSON.stringify(data) + '\n');
await writeFile(resolve(directory, 'objectives.js'), 'window.WARDOGS_OBJECTIVES = ' + JSON.stringify({ build, maps: objectives, sources: objectiveSources }) + ';\n');
await writeFile(resolve(directory, 'game-index.json'), JSON.stringify({ schema: 1, build, file: `game-${build}.json`, source: release }, null, 2) + '\n');
console.log(`Compiled ${build} from ${verified.size} verified files: ${data.items.length} items, ${data.weapons.length} weapons, ${Object.keys(objectives).length} objective maps.`);
