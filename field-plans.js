export const PLAN_VERSION = 1;
export const PLAN_LIMIT = 36;
export const MAP_IDS = ['bakurani', 'ozeti', 'zestafona', 'sabatulo'];
export const STORAGE_KEY = 'wardogs-field-guide:v1';
export const SIDE_METRES = 100;
const idPattern = /^[a-z0-9][a-z0-9_.:-]{0,159}$/i;
const number = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const dictionary = value => value && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && idPattern.test(value);
const boundedNumber = (value, min, max) => number(value, min, max) && Number.isInteger(value);
const string = (value, length) => typeof value === 'string' && value.length <= length && !/[\u0000-\u001f]/.test(value);
const ownEntries = value => Object.entries(value || {});

export function emptyPlan(kind, build) {
  const payload = kind === 'base' ? { map: '', anchor: null, placements: [] } : { weapons: {}, attachments: {}, stock: [], budget: 10000, cells: 24 };
  return { version: PLAN_VERSION, kind, build, name: kind === 'base' ? '新建基地' : '新建配装', payload };
}

function validateLoadout(payload) {
  if (!dictionary(payload.weapons) || !dictionary(payload.attachments) || !Array.isArray(payload.stock)) return false;
  return ownEntries(payload.weapons).every(([slot, value]) => ['primary', 'secondary'].includes(slot) && id(value)) &&
    ownEntries(payload.attachments).length <= PLAN_LIMIT &&
    ownEntries(payload.attachments).every(([slot, value]) => /^(primary|secondary):[0-9]{1,2}$/.test(slot) && id(value)) &&
    payload.stock.length <= PLAN_LIMIT && payload.stock.every(row => row && id(row.id) && boundedNumber(row.count, 1, 999)) &&
    new Set(payload.stock.map(row => row.id)).size === payload.stock.length &&
    boundedNumber(payload.budget, 0, 10000000) && boundedNumber(payload.cells, 0, 900);
}

function validateBase(payload) {
  return (payload.map === '' || MAP_IDS.includes(payload.map)) &&
    (payload.anchor === null || (payload.map && Array.isArray(payload.anchor) && payload.anchor.length === 2 &&
      payload.anchor.every(axis => number(axis, 0, 2048)))) &&
    Array.isArray(payload.placements) && payload.placements.length <= 100 &&
    payload.placements.every(row => row && id(row.id) && id(row.item) && number(row.x, 0, SIDE_METRES) &&
      number(row.y, 0, SIDE_METRES) && boundedNumber(row.rotation, 0, 359)) &&
    new Set(payload.placements.map(row => row.id)).size === payload.placements.length;
}

export function validPlan(plan) {
  return Boolean(dictionary(plan) && plan.version === PLAN_VERSION && ['loadout', 'base'].includes(plan.kind) &&
    boundedNumber(plan.build, 1, 9999999999) && string(plan.name, 64) && plan.name.trim() &&
    dictionary(plan.payload) && (plan.kind === 'base' ? validateBase(plan.payload) : validateLoadout(plan.payload)));
}

export function encodePlan(plan) {
  if (!validPlan(plan)) throw new Error('方案字段无效');
  const bytes = new TextEncoder().encode(JSON.stringify(plan));
  if (bytes.length > 40000) throw new Error('方案过大，请精简后再分享');
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodePlan(value) {
  if (typeof value !== 'string' || value.length > 54000 || !/^[a-z0-9_-]+$/i.test(value)) throw new Error('方案链接格式无效');
  let plan;
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
    plan = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('无法解码方案链接');
  }
  if (!validPlan(plan)) throw new Error('方案格式无效或版本不受支持');
  return plan;
}

export function validateFieldState(value) {
  return Boolean(dictionary(value) && Array.isArray(value.plans) && value.plans.length <= PLAN_LIMIT &&
    value.plans.every(record => record && id(record.id) && validPlan(record.plan)) &&
    new Set(value.plans.map(record => record.id)).size === value.plans.length &&
    dictionary(value.levels) && ownEntries(value.levels).every(([role, level]) =>
      ['Wardog', 'Infantry', 'Support', 'Recon', 'Medic', 'Driver', 'Pilot'].includes(role) && boundedNumber(level, 0, 999)) &&
    Array.isArray(value.unlocked) && value.unlocked.length <= 1500 && value.unlocked.every(id));
}

export function readFieldState(storage = localStorage) {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
    if (validateFieldState(value)) return value;
  } catch {}
  return { plans: [], levels: {}, unlocked: [] };
}

export function mergeFieldState(current, incoming) {
  if (!validateFieldState(incoming)) throw new Error('备份的装备、基地或职业进度格式无效');
  const plans = [...new Map([...current.plans, ...incoming.plans].map(record => [record.id, record])).values()];
  const unlocked = [...new Set([...current.unlocked, ...incoming.unlocked])];
  if (plans.length > PLAN_LIMIT || unlocked.length > 1500) throw new Error('合并后的方案或解锁记录超过容量');
  return { plans, levels: { ...current.levels, ...incoming.levels }, unlocked };
}

export const planId = () => 'wd-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));

export function mapLink(map, point, anchor) {
  const hash = new URLSearchParams({ map, ...(point ? { poi: point } : {}), ...(anchor ? { x: anchor[0].toFixed(3), y: anchor[1].toFixed(3) } : {}) });
  return 'index.html#' + hash;
}

function corners(row, size) {
  const angle = row.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
    [row.x + x * size[0] / 2 * cos - y * size[1] / 2 * sin, row.y + x * size[0] / 2 * sin + y * size[1] / 2 * cos]);
}

function intersects(one, two) {
  // Separating-axis test for the two oriented rectangular footprints.
  return [one, two].every(poly => [0, 1].every(index => {
    const normal = [poly[index + 1][1] - poly[index][1], poly[index][0] - poly[index + 1][0]];
    const project = points => points.map(point => normal[0] * point[0] + normal[1] * point[1]);
    const a = project(one), b = project(two);
    return Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b)) > 1e-6;
  }));
}

export function inspectBase(game, payload) {
  let cost = 0;
  let unknownCost = 0;
  const list = new Map();
  const invalid = new Set();
  const footprints = [];
  for (const row of payload.placements) {
    const entry = game.entries.get(row.item);
    const buildable = entry?.buildable;
    if (!buildable?.size?.slice(0, 2).every(value => number(value, 0.01, 1000))) {
      invalid.add(row.id);
      unknownCost++;
      continue;
    }
    const outline = corners(row, buildable.size);
    if (outline.some(point => point.some(axis => axis < -1e-6 || axis > SIDE_METRES + 1e-6))) invalid.add(row.id);
    footprints.push({ id: row.id, outline });
    if (number(buildable.cost, 0, 1000000)) cost += buildable.cost;
    else unknownCost++;
    list.set(row.item, (list.get(row.item) || 0) + 1);
  }
  for (let i = 0; i < footprints.length; i++) for (let j = 0; j < i; j++) {
    if (!intersects(footprints[i].outline, footprints[j].outline)) continue;
    invalid.add(footprints[i].id);
    invalid.add(footprints[j].id);
  }
  return { cost, unknownCost, list, invalid };
}
