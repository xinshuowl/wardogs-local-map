export const h = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
export const n = value => Number.isFinite(value) ? decimal.format(value) : '—';
export const cash = value => Number.isFinite(value) ? '$' + integer.format(value) : '—';
export const unit = (value, suffix) => Number.isFinite(value) ? n(value) + ' ' + suffix : '—';
export const options = (rows, selected, placeholder) => (placeholder === undefined ? '' : '<option value="">' + h(placeholder) + '</option>') +
  rows.map(([value, title]) => '<option value="' + h(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + h(title) + '</option>').join('');
export const select = (label, name, items, selected, placeholder) =>
  '<label class="field-input">' + h(label) + '<select data-field="' + h(name) + '">' + options(items, selected, placeholder) + '</select></label>';
export const numeric = (label, name, value, min, max, step = 1) =>
  '<label class="field-input">' + h(label) + '<input type="number" inputmode="' + (step === 1 ? 'numeric' : 'decimal') + '" data-field="' + h(name) + '" value="' + h(value) + '" min="' + min + '" max="' + max + '" step="' + step + '"></label>';
export const button = (title, action, value = '', style = '', disabled = false) =>
  '<button type="button" class="field-button ' + style + '" data-field-action="' + action + '" data-value="' + h(value) + '"' + (disabled ? ' disabled' : '') + '>' + h(title) + '</button>';
export const link = (title, url, style = '') => '<a class="field-button ' + style + '" href="' + h(url) + '">' + h(title) + '</a>';
export const ext = (title, url) => '<a href="' + h(url) + '" target="_blank" rel="noopener noreferrer">' + h(title) + ' ↗</a>';
export const facts = rows => '<dl class="field-facts">' + rows.map(([name, value]) => '<div><dt>' + h(name) + '</dt><dd>' + h(value) + '</dd></div>').join('') + '</dl>';
export const listOptions = rows => rows.map(row => [row.id, row.name]);
export const table = (headers, cells) => '<div class="field-table-wrap"><table class="field-table"><thead><tr>' + headers.map(text => '<th scope="col">' + h(text) + '</th>').join('') + '</tr></thead><tbody>' +
  cells.map(row => '<tr>' + row.map((cell, i) => (i === 0 ? '<th scope="row">' + h(cell) + '</th>' : '<td>' + h(cell) + '</td>')).join('') + '</tr>').join('') + '</tbody></table></div>';
export function boundedInput(input, min, max, fallback, whole = true) {
  const value = Number(input.value);
  if (input.value === '' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, whole ? Math.round(value) : value));
}
export async function onlineFetch(url, params) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), ...params });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const error = new Error(body?.error || 'unavailable');
    error.code = body?.error || 'unavailable';
    throw error;
  }
  return body;
}
export function focusAfterUpdate(selector, within = document) {
  within.querySelector(selector)?.focus({ preventScroll: true });
}
