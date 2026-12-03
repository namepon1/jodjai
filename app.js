import { pressKey, toSatang, formatBaht, monthSummary, dayTotal, findDuplicate, mergeBackup, mergeCategories, dropCategory, shiftMonth, isoDate } from './lib/ledger.js';
import { parseSlip, recall, remember, seedMemory, readMemory, withoutCopiedNote, hasMixedName, withThaiNames, slipKeys, isUnsure, autoDecision, senderIs, rememberPayer } from './lib/slip.js';
import * as gallery from './gallery.js';

const { native } = gallery; // set only inside the Android app

const CATS = [
  ['food', '🍜', 'อาหาร'], ['travel', '🚗', 'เดินทาง'], ['home', '🛒', 'ของใช้'], ['bills', '🧾', 'บิล'],
  ['fun', '🎮', 'บันเทิง'], ['health', '💊', 'สุขภาพ'], ['shopping', '🛍️', 'ช้อปปิ้ง'], ['other', '📌', 'อื่นๆ'],
];
const ICONS = [...'🐱🐶👶🎁💝🎓📚💻📱☕🍰🍺🏠🔧👕💇💄🏋✈⛽🏍🌱🙏💰'];
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------- storage ----------
const load = (key, empty) => JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty;
let expenses = load('expenses', []).map(withoutCopiedNote);
let ownCats = load('categories', []); // made by the user
const allCats = () => [...CATS, ...ownCats.map((c) => [c.id, c.icon, c.name])];
const cat = (id) => allCats().find((c) => c[0] === id) ?? CATS.at(-1);
// Slips the user skipped or deleted; the gallery must not bring them back.
let dismissed = load('dismissed', []);
function dismiss(keyLists) {
  if (!keyLists.length) return;
  dismissed = [...dismissed, ...keyLists.map((keys) => ({ slipKeys: keys }))].slice(-500);
  localStorage.setItem('dismissed', JSON.stringify(dismissed));
}
let memory = seedMemory(expenses, load('learned', {})); // recipient on a slip -> { category, note }

function commit(next) {
  try {
    localStorage.setItem('expenses', JSON.stringify(next));
  } catch {
    toast('บันทึกไม่ได้ พื้นที่ในเครื่องอาจเต็ม');
    return false;
  }
  const kept = new Set(next.map((e) => e.id));
  const gone = expenses.filter((e) => e.slipKeys && !kept.has(e.id));
  expenses = next;
  render();
  dismiss(gone.map((e) => e.slipKeys));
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
function showCats() {
  const list = allCats();
  $('cats').classList.toggle('many', list.length > 8);
  $('cats').replaceChildren(...list.map(([id, icon, name]) =>
    el('button', { onclick: () => saveTyped(id) }, el('i', { textContent: icon }), name)));
  $('ed-cat').replaceChildren(...list.map(([id, icon, name]) => el('option', { value: id, textContent: `${icon} ${name}` })),
    el('option', { value: 'new', textContent: '＋ สร้างหมวดใหม่…' }));
}
showCats();

addEventListener('keydown', (ev) => {
  if ($('editor').open || $('cat-editor').open || $('view-add').hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (/^[\d.]$/.test(ev.key)) press(ev.key);
  if (ev.key === 'Backspace') press('<');
});

// ---------- the user's own categories ----------
function setCats(next) {
  ownCats = next;
  localStorage.setItem('categories', JSON.stringify(ownCats));
  showCats();
  render();
}

function removeCat(c) {
  const before = { expenses, memory, ownCats };
  const moved = dropCategory(c.id, expenses, memory);
  if (!commit(moved.expenses)) return;
  setMemory(moved.memory);
  setCats(ownCats.filter((x) => x.id !== c.id));
  const n = before.expenses.filter((e) => e.category === c.id).length;
  toast(`ลบหมวด ${c.name} แล้ว${n ? ` ย้าย ${n} รายการไป อื่นๆ` : ''}`, ['เลิกทำ', () => {
    const ids = new Set(before.expenses.filter((e) => e.category === c.id).map((e) => e.id));
    if (!commit(expenses.map((e) => (ids.has(e.id) ? { ...e, category: c.id } : e)))) return;
    setMemory({ ...memory, ...Object.fromEntries(Object.entries(before.memory).filter(([, v]) => (v.category ?? v) === c.id)) });
    setCats([...ownCats, c]);
  }]);
}

// Resolves to the id of the saved category, or null. With `manage`, existing ones can be changed too.
function openCatEditor(manage) {
  let chosen = null; // the category being changed; null when making a new one
  let icon = ICONS[0];
  const showIcons = () => {
    const list = ICONS.includes(icon) ? ICONS : [icon, ...ICONS];
    $('ce-icons').replaceChildren(...list.map((i) =>
      el('button', { type: 'button', textContent: i, ariaPressed: String(i === icon), onclick: () => { icon = i; showIcons(); } })));
  };
  const choose = (c) => {
    chosen = c;
    icon = c?.icon ?? ICONS[0];
    $('ce-title').textContent = c ? 'แก้หมวด' : 'สร้างหมวดใหม่';
    $('ce-name').value = c?.name ?? '';
    $('ce-error').textContent = '';
    $('ce-delete').hidden = !c;
    $('ce-mine').replaceChildren(...(manage && ownCats.length ? [null, ...ownCats] : []).map((x) =>
      el('button', { type: 'button', textContent: x ? `${x.icon} ${x.name}` : '＋ ใหม่', ariaPressed: String(x === c), onclick: () => choose(x) })));
    showIcons();
  };
  choose(null);
  return new Promise((resolve) => {
    let result = null;
    $('ce-cancel').onclick = () => $('cat-editor').close();
    $('ce-delete').onclick = () => { $('cat-editor').close(); removeCat(chosen); };
    $('cat-editor').querySelector('form').onsubmit = (ev) => {
      ev.preventDefault();
      const name = $('ce-name').value.trim();
      if (!name) { $('ce-error').textContent = 'ใส่ชื่อหมวด'; return; }
      if (allCats().some((c) => c[2] === name && c[0] !== chosen?.id)) { $('ce-error').textContent = 'มีหมวดชื่อนี้แล้ว'; return; }
      const c = { id: chosen?.id ?? `c-${crypto.randomUUID()}`, icon, name };
      setCats(chosen ? ownCats.map((x) => (x.id === c.id ? c : x)) : [...ownCats, c]);
      result = c.id;
      $('cat-editor').close();
    };
    $('cat-editor').onclose = () => resolve(result);
    $('toast').hidden = true;
    $('cat-editor').showModal();
  });
}
$('cats-btn').onclick = () => openCatEditor(true);

// ---------- editor ----------
// Resolves to the saved fields, 'delete', null when cancelled, or undefined when left with the Back button.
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
  let category = cat(values.category)[0];
  $('ed-cat').value = category;
  $('ed-cat').onchange = async () => {
    if ($('ed-cat').value === 'new') {
      $('ed-cat').value = category;
      category = (await openCatEditor(false)) ?? category;
      $('ed-cat').value = category;
    }
    category = $('ed-cat').value;
  };
  $('ed-date').value = values.date;
  $('ed-date').max = isoDate();
  $('ed-note').value = values.note ?? '';
  $('ed-delete').hidden = !canDelete;
  const url = image && URL.createObjectURL(image);
  $('ed-img').hidden = !url;
  if (url) $('ed-img').src = url;
  $('toast').hidden = true;

  return new Promise((resolve) => {
    let result;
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
  } else if (r && commit(expenses.map((x) => (x.id === e.id ? { ...x, ...r, unsure: undefined } : x)))) {
    if (r.category !== e.category || r.note !== e.note) learn(e.recipient, r);
  }
}

// ---------- slips ----------
const queue = [];
let reading = false;

async function readSlips(files) {
  queue.push(...files);
  if (reading || scanning || checking || !queue.length) return;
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
  if (saved.length === 1 && !dup) savedToast(saved[0], saved[0].unsure ? 'อ่านไม่ชัด แต่บันทึกให้แล้ว' : 'อ่านสลิปแล้ว');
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
  return { keys: [...keys, ...slipKeys(slip)], slip };
}

// `taken` is when the picture was saved, in ms: the best guess when the date is unreadable.
function slipFields({ slip, keys }, taken = Date.now()) {
  return {
    amount: slip.amount, date: slip.date ?? isoDate(new Date(Math.min(taken, Date.now()))), ...recall(slip, memory),
    slipKeys: keys, ...(isUnsure(slip) && { unsure: true }), ...(slip.recipient && { recipient: slip.recipient }),
  };
}

// A slip the user handed over: save it, or ask when the amount cannot be read.
// `review` is set for a slip the gallery scan could not decide on.
async function readSlip(file, review) {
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
  const { slip } = result;
  const values = slipFields(result, review?.added ? review.added * 1000 : file.lastModified);
  if (slip.amount && !review) return add(values);

  const { me, payers } = gallery.getState();
  if (review) {
    // A name learned since the scan, or a newer version of the app, may have settled it.
    const decision = autoDecision(slip, me, payers);
    if (decision === 'save') return add(values);
    if (decision === 'skip') return null;
  }
  const stranger = Boolean(review && senderIs(slip, me, payers) === 'stranger');
  if (stranger) why = `ผู้จ่ายในสลิปคือ "${slip.sender}" ถ้าเป็นคุณ กดบันทึก ครั้งหน้าแอพจะไม่ถามชื่อนี้อีก`;
  else if (slip.amount) why = 'ตรวจว่าเป็นรายจ่ายของคุณ แล้วกดบันทึก';
  const checked = await openEditor({ title: 'ตรวจสลิป', why, image: file, values, cancel: stranger ? 'ไม่ใช่ของฉัน' : 'ข้ามใบนี้' });
  if (checked === undefined && review) return 'later';
  if (stranger) gallery.update({ payers: rememberPayer(gallery.getState().payers, slip.sender, Boolean(checked)) });
  if (!checked) {
    dismiss([result.keys]);
    return null;
  }
  delete values.unsure;
  if (findDuplicate(expenses, result.keys)) return 'duplicate'; // saved elsewhere while this was open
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

let taking = false;
async function takeNativeShares() {
  if (taking) return;
  taking = true;
  const files = [];
  try {
    const count = native.sharedCount();
    for (let i = 0; i < count; i++) {
      const res = await fetch(`shared/${i}`);
      if (res.ok) files.push(await res.blob());
    }
    if (count) native.clearShared(count);
  } finally {
    taking = false;
  }
  readSlips(files);
}

// ---------- gallery (Android app only) ----------
let scanning = false;
let checking = false;

function showGallery(message, button, run) {
  $('auto').hidden = false;
  $('auto').querySelector('span').textContent = message;
  $('auto-btn').hidden = !button;
  $('auto-btn').textContent = button ?? '';
  $('auto-btn').onclick = run;
}

function showGalleryStatus() {
  if (checking) return;
  const { on, review } = gallery.getState();
  const access = native.access();
  if (!on || access === 'none') {
    showGallery('ให้แอพหาสลิปในแกลเลอรีเอง', 'เปิด', () => { gallery.update({ on: true }); native.requestAccess(); });
  } else if (review.length) showGallery(`มีสลิปรอตรวจ ${review.length} ใบ`, 'ตรวจ', checkReviews);
  else if (access === 'some') showGallery('แอพเห็นแค่บางรูป เลือก "อนุญาตทั้งหมด"', 'แก้', () => native.requestAccess());
  else showGallery('หาสลิปใหม่ให้ทุกครั้งที่เปิดแอพ', 'ปิด', () => { gallery.update({ on: false }); showGalleryStatus(); });
}

async function scanGallery() {
  if (scanning || reading || checking) return;
  if (!gallery.getState().on || native.access() === 'none') return showGalleryStatus();
  scanning = true;
  let failed = false;
  const before = new Set(expenses.map((e) => e.id));
  try {
    await gallery.scan({
      read: readImage,
      isDuplicate: (keys) => findDuplicate([...expenses, ...dismissed, ...gallery.getState().review], keys),
      record: (result, image) => add(slipFields(result, image.added * 1000)),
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
  if (checking || scanning || reading) return;
  checking = true; // one at a time, or the same slip would be asked about twice
  try {
    const list = gallery.getState().review;
    for (const [i, item] of list.entries()) {
      showGallery(`กำลังเปิดสลิป ${i + 1}/${list.length}…`);
      const file = await gallery.fetchImage(item.id);
      if (file && await readSlip(file, item) === 'later') break;
      gallery.update({ review: gallery.getState().review.filter((x) => x.id !== item.id) });
    }
  } finally {
    checking = false;
    showGalleryStatus();
  }
  readSlips([]); // anything shared in the meantime
}

if (native) {
  $('me-label').hidden = false;
  $('me').value = gallery.getState().me;
  $('me').onchange = () => gallery.update({ me: $('me').value.trim(), payers: {} });
  window.onNativeResume = async () => { render(); await takeNativeShares(); scanGallery(); };
  window.onNativeBack = () => {
    if ($('cat-editor').open) { $('cat-editor').close(); return true; }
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

// Version 1.1 could save one picture twice. Returns the ids of the later copies.
function copies() {
  const first = new Map();
  const ids = new Set();
  for (const e of expenses) {
    for (const k of e.slipKeys ?? []) {
      if (!k.startsWith('img:')) continue;
      if (first.has(k)) ids.add(e.id);
      else first.set(k, e.id);
    }
  }
  return ids;
}

function dayGroup(d, today, copied) {
  const name = d.date === today ? 'วันนี้' : thaiDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' });
  return el('div', { className: 'day' },
    el('h2', {}, el('span', { textContent: name }), el('span', { textContent: formatBaht(d.total) })),
    ...d.items.map((e) => el('button', { className: 'item', onclick: () => edit(e) },
      el('span', { textContent: cat(e.category)[1] }),
      el('span', { className: 'what' }, cat(e.category)[2], ...(e.note || e.recipient ? [el('small', { textContent: [e.note, e.recipient].filter(Boolean).join(' · ') })] : []),
        ...(copied.has(e.id) ? [el('small', { className: 'look', textContent: 'สลิปนี้ถูกบันทึกซ้ำ แตะเพื่อลบ' })] : []),
        ...(e.unsure ? [el('small', { className: 'look', textContent: 'สลิปอ่านไม่ชัด แตะเพื่อดู' })] : [])),
      el('b', { textContent: formatBaht(e.amount) }))));
}

function render() {
  const today = isoDate();
  $('today-total').textContent = formatBaht(dayTotal(expenses, today));
  const s = monthSummary(expenses, month);
  const copied = copies();
  $('month-name').textContent = thaiDate(`${month}-01`, { month: 'long', year: 'numeric' });
  $('next').disabled = month >= today.slice(0, 7);
  $('month-total').textContent = formatBaht(s.total);
  $('bars').replaceChildren(...s.categories.map((c) => categoryBar(c, s)));
  $('days').replaceChildren(...(s.days.length
    ? s.days.map((d) => dayGroup(d, today, copied))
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
  const data = JSON.stringify({ app: 'expense-app', version: 1, expenses, learned: memory, categories: ownCats }, null, 1);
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
    setCats(mergeCategories(ownCats, backup.categories));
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
