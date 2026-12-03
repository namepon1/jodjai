// Money is kept as whole satang; dates as local YYYY-MM-DD strings.

export function isoDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function pressKey(current, key) {
  if (key === '<') return current.slice(0, -1);
  if (key === '.') return current.includes('.') ? current : `${current || '0'}.`;
  const [whole, decimals] = current.split('.');
  if (decimals !== undefined) return decimals.length < 2 ? current + key : current;
  if (current === '0') return key;
  return whole.length < 7 ? current + key : current;
}

export function toSatang(text) {
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(String(text).replace(/,/g, '').trim());
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : 0;
}

export function formatBaht(satang) {
  const digits = satang % 100 ? 2 : 0;
  return `฿${(satang / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

const sum = (list) => list.reduce((t, e) => t + e.amount, 0);

export const dayTotal = (expenses, date) => sum(expenses.filter((e) => e.date === date));

function groupBy(list, key) {
  const groups = new Map();
  for (const item of list) {
    if (!groups.has(item[key])) groups.set(item[key], []);
    groups.get(item[key]).push(item);
  }
  return [...groups];
}

export function monthSummary(expenses, month) {
  const list = expenses.filter((e) => e.date.startsWith(month));
  return {
    total: sum(list),
    categories: groupBy(list, 'category')
      .map(([id, items]) => ({ id, total: sum(items) }))
      .sort((a, b) => b.total - a.total),
    days: groupBy(list, 'date')
      .map(([date, items]) => ({ date, total: sum(items), items: items.sort((a, b) => b.createdAt - a.createdAt) }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number);
  return isoDate(new Date(y, m - 1 + by, 1)).slice(0, 7);
}

export const findDuplicate = (expenses, keys) =>
  expenses.find((e) => e.slipKeys?.some((k) => keys.includes(k)));

const isExpense = (e) =>
  e && typeof e.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
  Number.isInteger(e.amount) && e.amount > 0 && typeof e.category === 'string';

export function mergeBackup(current, backup) {
  if (!Array.isArray(backup?.expenses)) throw new Error('not a backup file');
  const ids = new Set(current.map((e) => e.id));
  const added = [];
  for (const e of backup.expenses) {
    if (!isExpense(e) || ids.has(e.id)) continue;
    if (Array.isArray(e.slipKeys) && findDuplicate(current, e.slipKeys)) continue;
    ids.add(e.id);
    added.push({
      id: e.id, date: e.date, amount: e.amount, category: e.category,
      note: typeof e.note === 'string' ? e.note : '',
      createdAt: Number(e.createdAt) || 0,
      ...(Array.isArray(e.slipKeys) && { slipKeys: e.slipKeys.map(String) }),
      ...(typeof e.recipient === 'string' && { recipient: e.recipient }),
    });
  }
  return { expenses: [...current, ...added], added: added.length };
}
