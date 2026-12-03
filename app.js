import { pressKey, toSatang, formatBaht, monthSummary, dayTotal, findDuplicate, mergeBackup, shiftMonth, isoDate } from './lib/ledger.js';
import { parseSlip, recall, remember, seedMemory, readMemory, withoutCopiedNote, hasMixedName, withThaiNames } from './lib/slip.js';
import * as gallery from './gallery.js';

const { native } = gallery; // set only inside the Android app

const CATS = [
  ['food', '🍜', 'อาหาร'], ['travel', '🚗', 'เดินทาง'], ['home', '🛒', 'ของใช้'], ['bills', '🧾', 'บิล'],
  ['fun', '🎮', 'บันเทิง'], ['health', '💊', 'สุขภาพ'], ['shopping', '🛍️', 'ช้อปปิ้ง'], ['other', '📌', 'อื่นๆ'],
];
const cat = (id) => CATS.find((c) => c[0] === id) ?? CATS.at(-1);
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------- storage ----------
const load = (key, empty) => JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty;
let expenses = load('expenses', []).map(withoutCopiedNote);
let memory = seedMemory(expenses, load('learned', {})); // recipient on a slip -> { category, note }

function commit(next) {
  try {
    localStorage.setItem('expenses', JSON.stringify(next));
  } catch {
    toast('บันทึกไม่ได้ พื้นที่ในเครื่องอาจเต็ม');
    return false;
  }
  expenses = next;
  render();
  return true;
}

function add(fields) {
  const e = { id: crypto.randomUUID(), createdAt: Date.now(), note: '', date: isoDate(), ...fields };
  return commit([...expenses, e]) ? e : null;
}
const remove = (id) => commit(expenses.filter((e) => e.id !== id));

function setMemory(next) {
  memory = next;
  localStorage.setItem('learned', JSON.stringify(memory));
}
const learn = (recipient, { category, note }) => setMemory(remember(memory, recipient, category, note));

// ---------- toast ----------
let toastTimer;
function toast(message, ...buttons) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(
    el('span', { textContent: message }),
    ...buttons.map(([label, run]) => el('button', { textContent: label, onclick: () => { $('toast').hidden = true; run(); } })),
  );
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}

function savedToast(e, prefix = 'บันทึก') {
  toast(`${prefix} ${formatBaht(e.amount)} · ${cat(e.category)[2]}`,
    ['แก้ไข', () => edit(e)], ['เลิกทำ', () => remove(e.id)]);
}

// ---------- keypad ----------
let typed = '';
function showAmount() {
  $('amount').textContent = `฿${typed || '0'}`;
  $('amount').classList.toggle('empty', !typed);
  $('hint').textContent = toSatang(typed) ? 'แตะหมวดเพื่อบันทึก' : 'ใส่จำนวนเงิน แล้วแตะหมวด';
}
function press(key) { typed = pressKey(typed, key); showAmount(); }

function saveTyped(category) {
  const amount = toSatang(typed);
  if (!amount) return toast('ใส่จำนวนเงินก่อน');
  const e = add({ amount, category });
  if (!e) return;
  typed = '';
  showAmount();
  savedToast(e);
}

$('keys').append(...[...'123456789.0<'].map((k) =>
  el('button', { textContent: k === '<' ? '⌫' : k, ariaLabel: k === '<' ? 'ลบตัวเลข' : k, onclick: () => press(k) })));
$('cats').append(...CATS.map(([id, icon, name]) =>
  el('button', { onclick: () => saveTyped(id) }, el('i', { textContent: icon }), name)));
$('ed-cat').append(...CATS.map(([id, icon, name]) => el('option', { value: id, textContent: `${icon} ${name}` })));

addEventListener('keydown', (ev) => {
  if ($('editor').open || $('view-add').hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (/^[\d.]$/.test(ev.key)) press(ev.key);
  if (ev.key === 'Backspace') press('<');
});

// ---------- editor ----------
// Resolves to the saved fields, 'delete', or null when cancelled.
// Requests wait their turn, so a slip needing a check never replaces an open edit.
let editorTurn = Promise.resolve();
function openEditor(options) {
  editorTurn = editorTurn.then(() => showEditor(options));
  return editorTurn;
}

function showEditor({ title, why = '', image, values, canDelete, cancel = 'ยกเลิก' }) {
  $('ed-cancel').textContent = cancel;
  $('ed-who').textContent = values.recipient ? `ผู้รับ: ${values.recipient} (แอพจะจำโน้ตและหมวดไว้ใช้กับชื่อนี้)` : '';
  $('ed-title').textContent = title;
  $('ed-why').textContent = why;
  $('ed-error').textContent = '';
  $('ed-amount').value = values.amount ? (values.amount / 100).toFixed(2) : '';
  $('ed-cat').value = cat(values.category)[0];
  $('ed-date').value = values.date;
  $('ed-date').max = isoDate();
  $('ed-note').value = values.note ?? '';
  $('ed-delete').hidden = !canDelete;
  const url = image && URL.createObjectURL(image);
  $('ed-img').hidden = !url;
  if (url) $('ed-img').src = url;
  $('toast').hidden = true;

  return new Promise((resolve) => {
    let result = null;
    const close = (value) => { result = value; $('editor').close(); };
    $('ed-cancel').onclick = () => close(null);
    $('ed-delete').onclick = () => close('delete');
    $('editor').querySelector('form').onsubmit = (ev) => {
      ev.preventDefault();
      const amount = toSatang($('ed-amount').value);
      const date = $('ed-date').value;
      if (!amount) { $('ed-error').textContent = 'ใส่จำนวนเงินเป็นตัวเลข เช่น 60 หรือ 60.50'; return; }
      if (!date) { $('ed-error').textContent = 'เลือกวันที่'; return; }
      close({ amount, date, category: $('ed-cat').value, note: $('ed-note').value.trim() });
    };
    $('editor').onclose = () => { if (url) URL.revokeObjectURL(url); resolve(result); };
    $('editor').showModal();
  });
}

async function edit(e) {
  const r = await openEditor({ title: 'แก้ไขรายการ', values: e, canDelete: true });
  if (r === 'delete') {
    if (remove(e.id)) toast('ลบรายการแล้ว', ['เลิกทำ', () => commit([...expenses, e])]);
  } else if (r && commit(expenses.map((x) => (x.id === e.id ? { ...x, ...r } : x)))) {
    if (r.category !== e.category || r.note !== e.note) learn(e.recipient, r);
  }
}

// ---------- slips ----------
const queue = [];
let reading = false;

async function readSlips(files) {
  queue.push(...files);
  if (reading || scanning || !queue.length) return;
  reading = true;
  $('slip-btn').disabled = true;
  const label = $('slip-btn').querySelector('span');
  const idle = label.textContent;
  const saved = [];
  let duplicates = 0;
  while (queue.length) {
    label.textContent = queue.length > 1 ? `กำลังอ่าน… เหลือ ${queue.length} รูป` : 'กำลังอ่าน…';
    const result = await readSlip(queue.shift());
    if (result === 'duplicate') duplicates++;
    else if (result) saved.push(result);
  }
  label.textContent = idle;
  $('slip-btn').disabled = false;
  reading = false;

  const dup = duplicates ? `ข้ามสลิปที่เคยบันทึกแล้ว ${duplicates} รูป` : '';
  if (saved.length === 1 && !dup) savedToast(saved[0], 'อ่านสลิปแล้ว');
  else if (saved.length) {
    const ids = saved.map((e) => e.id);
    const total = formatBaht(saved.reduce((t, e) => t + e.amount, 0));
    toast(`บันทึก ${saved.length} สลิป รวม ${total}${dup && ` · ${dup}`}`,
      ['เลิกทำ', () => commit(expenses.filter((e) => !ids.includes(e.id)))]);
  } else if (dup) toast(dup);
  if (native) scanGallery();
}

// Returns null when the picture cannot be opened; throws when the reader itself fails.
async function readImage(file) {
  const ocr = await import('./ocr.js');
  const keys = await ocr.imageKeys(file);
  if (findDuplicate(expenses, keys)) return { keys, slip: null };
  const text = await ocr.readText(file);
  if (text === null) return null;
  let slip = parseSlip(text);
  if (hasMixedName(slip)) slip = withThaiNames(slip, parseSlip(await ocr.readText(file, 'tha')));
  if (slip.ref) keys.push(`ref:${slip.ref}`);
  return { keys, slip };
}

function slipFields({ slip, keys }) {
  return {
    amount: slip.amount, date: slip.date ?? isoDate(), ...recall(slip, memory),
    slipKeys: keys, ...(slip.recipient && { recipient: slip.recipient }),
  };
}

// A slip the user handed over: save it, or open it for checking when unclear.
async function readSlip(file, alwaysCheck = false) {
  let result = null;
  let why = 'อ่านยอดจากรูปนี้ได้ไม่ชัด ช่วยตรวจก่อนบันทึก';
  try {
    result = await readImage(file);
  } catch (err) {
    console.error(err);
  }
  if (!result) {
    why = 'เปิดอ่านรูปนี้ไม่ได้ ใส่ยอดเองได้เลย';
    result = { keys: [], slip: parseSlip('') };
  }
  if (findDuplicate(expenses, result.keys)) return 'duplicate';
  const values = slipFields(result);
  const clear = result.slip.confident && result.slip.date;
  if (clear && !alwaysCheck) return add(values);

  if (clear) why = 'ตรวจว่าเป็นรายจ่ายของคุณ แล้วกดบันทึก';
  else if (result.slip.confident) why = 'อ่านวันที่ในสลิปไม่ออก ช่วยตรวจก่อนบันทึก';
  const checked = await openEditor({ title: 'ตรวจสลิป', why, image: file, values, cancel: 'ข้ามใบนี้' });
  if (!checked) return null;
  if (checked.category !== values.category || checked.note !== values.note) learn(values.recipient, checked);
  return add({ ...values, ...checked });
}

$('slip-btn').onclick = () => $('slip-input').click();
$('slip-input').onchange = (ev) => {
  const files = [...ev.target.files];
  ev.target.value = '';
  readSlips(files);
};

// Slips sent with Android's Share button are parked in a cache by sw.js.
async function takeSharedSlips() {
  if (native) return takeNativeShares();
  if (!('caches' in window)) return;
  const cache = await caches.open('shared-slips');
  const files = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (res) files.push(await res.blob());
    await cache.delete(req);
  }
  if (location.search) history.replaceState(null, '', location.pathname);
  readSlips(files);
}

async function takeNativeShares() {
  const count = native.sharedCount();
  const files = [];
  for (let i = 0; i < count; i++) {
    const res = await fetch(`shared/${i}`);
    if (res.ok) files.push(await res.blob());
  }
  if (count) native.clearShared(count);
  readSlips(files);
}

// ---------- gallery (Android app only) ----------
let scanning = false;

function showGallery(message, button, run) {
  $('auto').hidden = false;
  $('auto').querySelector('span').textContent = message;
  $('auto-btn').hidden = !button;
  $('auto-btn').textContent = button ?? '';
  $('auto-btn').onclick = run;
}

function showGalleryStatus() {
  const { on, review } = gallery.getState();
  const access = native.access();
  if (!on || access === 'none') {
    showGallery('ให้แอพหาสลิปในแกลเลอรีเอง', 'เปิด', () => { gallery.update({ on: true }); native.requestAccess(); });
  } else if (review.length) showGallery(`มีสลิปรอตรวจ ${review.length} ใบ`, 'ตรวจ', checkReviews);
  else if (access === 'some') showGallery('แอพเห็นแค่บางรูป เลือก "อนุญาตทั้งหมด"', 'แก้', () => native.requestAccess());
  else showGallery('หาสลิปใหม่ให้ทุกครั้งที่เปิดแอพ', 'ปิด', () => { gallery.update({ on: false }); showGalleryStatus(); });
}

async function scanGallery() {
  if (scanning || reading) return;
  if (!gallery.getState().on || native.access() === 'none') return showGalleryStatus();
  scanning = true;
  let failed = false;
  const before = new Set(expenses.map((e) => e.id));
  try {
    await gallery.scan({
      read: readImage,
      isDuplicate: (keys) => findDuplicate(expenses, keys),
      record: (result) => add(slipFields(result)),
      onProgress: (n, total) => showGallery(`กำลังดูรูปใหม่ ${n}/${total}`, 'หยุด', () => { gallery.update({ on: false }); showGallery('กำลังหยุด รอรูปนี้อ่านเสร็จ…'); }),
    });
  } catch (err) {
    console.error(err);
    failed = true;
  }
  scanning = false;
  showGalleryStatus();
  const saved = expenses.filter((e) => !before.has(e.id) && e.slipKeys);
  if (failed) toast('อ่านแกลเลอรีไม่สำเร็จ จะลองใหม่เมื่อเปิดแอพครั้งหน้า');
  else if (saved.length === 1) savedToast(saved[0], 'พบสลิปใหม่');
  else if (saved.length) {
    const ids = saved.map((e) => e.id);
    toast(`พบสลิปใหม่ ${saved.length} ใบ รวม ${formatBaht(saved.reduce((t, e) => t + e.amount, 0))}`,
      ['เลิกทำ', () => commit(expenses.filter((e) => !ids.includes(e.id)))]);
  }
  readSlips([]); // anything shared while the gallery was being read
}

async function checkReviews() {
  for (const id of gallery.getState().review) {
    const file = await gallery.fetchImage(id);
    if (file) await readSlip(file, true);
    gallery.update({ review: gallery.getState().review.filter((x) => x !== id) });
  }
  showGalleryStatus();
}

if (native) {
  $('me-label').hidden = false;
  $('me').value = gallery.getState().me;
  $('me').onchange = () => gallery.update({ me: $('me').value.trim() });
  window.onNativeResume = async () => { render(); await takeNativeShares(); scanGallery(); };
  window.onNativeBack = () => {
    if ($('editor').open) { $('editor').close(); return true; }
    if (!$('view-summary').hidden) { tabs[0].click(); return true; }
    return false;
  };
}

// ---------- summary ----------
let month = isoDate().slice(0, 7);
const thaiDate = (iso, options) => new Date(`${iso}T00:00`).toLocaleDateString('th-TH', options);

function categoryBar({ id, total }, s) {
  const fill = el('span', { className: 'fill' });
  fill.style.width = `${(total / s.categories[0].total) * 100}%`;
  return el('div', { className: 'bar' },
    el('div', {},
      el('span', { textContent: `${cat(id)[1]} ${cat(id)[2]}` }),
      el('span', { textContent: `${formatBaht(total)} · ${Math.round((total / s.total) * 100)}%` })),
    el('span', { className: 'track' }, fill));
}

function dayGroup(d, today) {
  const name = d.date === today ? 'วันนี้' : thaiDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' });
  return el('div', { className: 'day' },
    el('h2', {}, el('span', { textContent: name }), el('span', { textContent: formatBaht(d.total) })),
    ...d.items.map((e) => el('button', { className: 'item', onclick: () => edit(e) },
      el('span', { textContent: cat(e.category)[1] }),
      el('span', { className: 'what' }, cat(e.category)[2], ...(e.note || e.recipient ? [el('small', { textContent: [e.note, e.recipient].filter(Boolean).join(' · ') })] : [])),
      el('b', { textContent: formatBaht(e.amount) }))));
}

function render() {
  const today = isoDate();
  $('today-total').textContent = formatBaht(dayTotal(expenses, today));
  const s = monthSummary(expenses, month);
  $('month-name').textContent = thaiDate(`${month}-01`, { month: 'long', year: 'numeric' });
  $('next').disabled = month >= today.slice(0, 7);
  $('month-total').textContent = formatBaht(s.total);
  $('bars').replaceChildren(...s.categories.map((c) => categoryBar(c, s)));
  $('days').replaceChildren(...(s.days.length
    ? s.days.map((d) => dayGroup(d, today))
    : [el('p', { className: 'empty-note', textContent: 'เดือนนี้ยังไม่มีรายการ' })]));
}

$('prev').onclick = () => { month = shiftMonth(month, -1); render(); };
$('next').onclick = () => { month = shiftMonth(month, 1); render(); };

const tabs = [...document.querySelectorAll('nav button')];
for (const tab of tabs) {
  tab.onclick = () => {
    for (const t of tabs) {
      if (t === tab) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
      $(`view-${t.dataset.view}`).hidden = t !== tab;
    }
    render();
  };
}

// ---------- backup ----------
$('export').onclick = () => {
  const data = JSON.stringify({ app: 'expense-app', version: 1, expenses, learned: memory }, null, 1);
  if (native) return native.saveText(`expenses-${isoDate()}.json`, data);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  el('a', { href: url, download: `expenses-${isoDate()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('import').onclick = () => $('import-input').click();
$('import-input').onchange = async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    const { expenses: merged, added } = mergeBackup(expenses, backup);
    if (!commit(merged)) return;
    commit(expenses.map(withoutCopiedNote));
    setMemory(seedMemory(expenses, { ...readMemory(backup.learned), ...memory }));
    toast(added ? `กู้คืน ${added} รายการ` : 'รายการในไฟล์นี้มีอยู่ครบแล้ว');
  } catch {
    toast('ไฟล์นี้ไม่ใช่ไฟล์สำรองของแอพ');
  }
};

// ---------- start ----------
showAmount();
render();
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
takeSharedSlips().then(() => native && scanGallery());
navigator.storage?.persist?.();

async function prepareOffline() {
  await navigator.serviceWorker.register('sw.js');
  await navigator.serviceWorker.ready;
  // Fetch the slip reader (about 8 MB, once) so that it also works offline.
  const { OCR_FILES } = await import('./ocr.js');
  const cache = await caches.open('ocr-v1');
  for (const url of OCR_FILES) if (!(await cache.match(url))) await cache.add(url);
}
if (!native && 'serviceWorker' in navigator) prepareOffline().catch((err) => console.warn('offline setup incomplete', err));
