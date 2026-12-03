import { isoDate, toSatang } from './ledger.js';

// Turns the raw text read from a Thai bank slip into an expense.

// OCR often drops the small marks above Thai letters, so compare without them.
const stripMarks = (s) => s.replace(/[็-์]/g, '');
const withoutMarks = (re) => new RegExp(stripMarks(re.source), re.flags);

const TH_MONTHS = [
  ['มค', 'มกราคม'], ['กพ', 'กุมภาพันธ์'], ['มีค', 'มีนาคม'], ['เมย', 'เมษายน'],
  ['พค', 'พฤษภาคม'], ['มิย', 'มิถุนายน'], ['กค', 'กรกฎาคม'], ['สค', 'สิงหาคม'],
  ['กย', 'กันยายน'], ['ตค', 'ตุลาคม'], ['พย', 'พฤศจิกายน'], ['ธค', 'ธันวาคม'],
];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const SLIP_WORDS = withoutMarks(/สำเร็จ|เลขที่รายการ|รหัสอ้างอิง|เลขที่อ้างอิง|พร้อมเพย์|promptpay|success|completed|transaction|ref(erence)?\b/i);
const AMOUNT_LABEL = /จำนวน|ยอดโอน|ยอดชำระ|amount/i;
const IGNORE_LABEL = /ค่าธรรมเนียม|ธรรมเนียม|คงเหลือ|ใช้ได้|fee|balance/i;
const MONEY = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{1,7})\.(\d{2})(?![\d.,]*\d)/g;
const PARTY = /^\W*((?:นาย|นางสาว|นาง|น\.ส\.|บจก|บมจ|หจก|บริษัท|ร้าน|การไฟฟ้า|การประปา|mr\.?\s|mrs\.?\s|ms\.?\s|miss\s).*)$/i;

// OCR writes ำ as two marks and puts spaces between Thai letters.
function normalize(text) {
  return text
    .replace(/ํ\s*า/g, 'ำ')
    .replace(/(?<=[฀-๿.])[ \t]+(?=[฀-๿])/g, '')
    .split('\n').map((l) => l.trim()).filter(Boolean);
}

// A label applies to numbers after it, on its own line or the lines below,
// until the next label.
function readAmount(lines) {
  const labelled = [];
  const plain = [];
  let mode = 'plain';
  for (const line of lines) {
    if (IGNORE_LABEL.test(line)) mode = 'ignore';
    else if (AMOUNT_LABEL.test(line)) mode = 'amount';
    for (const m of line.matchAll(MONEY)) {
      const value = toSatang(m[0]);
      if (value > 0 && mode !== 'ignore') (mode === 'amount' ? labelled : plain).push(value);
      mode = 'plain';
    }
  }
  const found = [...new Set(labelled.length ? labelled : plain)];
  return { amount: found[0] ?? null, certain: found.length === 1 };
}

function validDate(y, m, d, now) {
  if (y < 100) y += y >= 50 ? 2500 : 2000;
  if (y > 2400) y -= 543;
  const date = new Date(y, m - 1, d);
  if (date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date <= now && y >= now.getFullYear() - 5 ? isoDate(date) : null;
}

function readDate(lines, now) {
  for (const line of lines) {
    let m = /(\d{1,2})\s*([ก-๙][ก-๙.\s]*?)\s*(\d{4}|\d{2})(?!\d)/.exec(line);
    if (m) {
      const name = m[2].replace(/[.\s]/g, '');
      const month = TH_MONTHS.findIndex((names) => names.includes(name)) + 1;
      if (month) return validDate(+m[3], month, +m[1], now);
    }
    m = /(\d{1,2})\s*([a-z]{3})[a-z]*\.?,?\s*(\d{4}|\d{2})(?!\d)/i.exec(line);
    if (m) {
      const month = EN_MONTHS.indexOf(m[2].toLowerCase()) + 1;
      if (month) return validDate(+m[3], month, +m[1], now);
    }
    m = /(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/.exec(line);
    if (m) return validDate(+m[3], +m[2], +m[1], now);
  }
  return null;
}

function readTime(lines) {
  const m = /(?<![\d:])([01]?\d|2[0-3])\s?:\s?([0-5]\d)(?!\d)/.exec(lines.join('\n'));
  return m && `${m[1].padStart(2, '0')}:${m[2]}`;
}

function readRef(lines) {
  const at = lines.findIndex((l) => /เลขที่รายการ|อ้างอิง|\bref|transaction/i.test(l));
  if (at < 0) return null;
  return /(?=[a-z]*\d)[a-z0-9]{12,}/i.exec(lines.slice(at, at + 3).join('\n'))?.[0] ?? null;
}

const ACCOUNT = /(?:[x*\d]+-){2,}[x*\d]+|[x*]{3,}\d+|^\S{2,5}-\S{1,2}-\S{4,7}-\S{1,2}$/i; // the last form is a masked number misread by OCR
const BANK = /^\W*(?:ธ\.|ธนาคาร|พร้อมเพย์|bank\b|promptpay)/i;
const isName = (line) => line && /[a-zก-ฮ]{2}/i.test(line) && !ACCOUNT.test(line) && !BANK.test(line) && !AMOUNT_LABEL.test(line);

function afterLabel(lines, label) {
  const at = lines.findIndex((l) => label.test(l));
  if (at < 0) return null;
  const inline = lines[at].replace(label, '').trim();
  return [inline, lines[at + 1]].find(isName) ?? null;
}

// Slips list the sender first, then the recipient. Names may follow a label,
// start with a title, or sit above the account number.
function readParties(lines) {
  const titled = lines.map((l) => PARTY.exec(l)?.[1].trim()).filter(Boolean);
  const aboveAccounts = lines.flatMap((l, i) => (ACCOUNT.test(l) ? [lines.slice(Math.max(0, i - 2), i).reverse().find(isName) ?? null] : []));
  return {
    sender: afterLabel(lines, /^\W*(?:จาก|from\b)\s*:?/i) ?? titled[0] ?? aboveAccounts[0] ?? null,
    recipient: afterLabel(lines, /^\W*(?:ไปยัง|ไปที่|to\b)\s*:?/i) ?? titled[1] ?? aboveAccounts[1] ?? null,
  };
}

export function parseSlip(text, now = new Date()) {
  const lines = normalize(text);
  const { amount, certain } = readAmount(lines);
  return {
    amount,
    date: readDate(lines, now),
    time: readTime(lines),
    ref: readRef(lines),
    ...readParties(lines),
    text: lines.join('\n'),
    confident: certain && SLIP_WORDS.test(stripMarks(lines.join('\n'))),
  };
}

// Identify a transfer, so that another copy of the same slip is recognised.
export const slipKeys = (slip) => [
  ...(slip.ref ? [`ref:${slip.ref}`] : []),
  ...(slip.amount && slip.date && slip.time ? [`tx:${slip.date} ${slip.time} ${slip.amount}`] : []),
];

const recipientKey = (name) => stripMarks(name).toLowerCase().replace(/[\s.,*'"()_-]/g, '');

// Reading Thai and English together sometimes turns a Thai word into English letters
// ("นาย LAN สมมติ"), so such names are read again in Thai only.
const count = (s, re) => (s?.match(re) ?? []).length;
const isMixed = (name) => count(name, /[ก-ฮ]/g) > 0 && count(name, /[a-z]/gi) > 0;
export const hasMixedName = (slip) => isMixed(slip.sender) || isMixed(slip.recipient);

export function withThaiNames(slip, thaiSlip) {
  const pick = (name, thai) => {
    const gained = count(thai, /[ก-๙]/g) - count(name, /[ก-๙]/g);
    return isMixed(name) && gained >= count(name, /[a-z]/gi) / 2 ? thai : name;
  };
  return { ...slip, sender: pick(slip.sender, thaiSlip.sender), recipient: pick(slip.recipient, thaiSlip.recipient) };
}

const KEYWORDS = [
  ['bills', /ไฟฟ้า|ประปา|อินเทอร์เน็ต|ค่าเช่า|ประกัน|\bais\b|\bdtac\b|true ?move|ทรูมูฟ|3bb/i],
  ['food', /ข้าว|อาหาร|ก๋วยเตี๋ยว|กาแฟ|คาเฟ่|ชานม|หมูกระทะ|ส้มตำ|เบเกอรี่|ครัว|food|cafe|coffee|restaurant|lineman|grabfood/i],
  ['travel', /แท็กซี่|วินมอเตอร์ไซค์|รถไฟ|ทางด่วน|น้ำมัน|ปั๊ม|\bbts\b|\bmrt\b|\bgrab\b|\bbolt\b|taxi|\bptt\b/i],
  ['home', /7-?eleven|เซเว่น|โลตัส|lotus|big ?c|บิ๊กซี|แม็คโคร|makro|มินิมาร์ท|ซุปเปอร์/i],
  ['health', /โรงพยาบาล|คลินิก|ร้านยา|ขายยา|เภสัช|ทันต|hospital|clinic|pharmacy/i],
  ['shopping', /shopee|ช้อปปี้|lazada|ลาซาด้า|tiktok/i],
  ['fun', /netflix|spotify|steam|youtube|โรงภาพยนตร์|cinema|\bsf\b/i],
].map(([id, re]) => [id, withoutMarks(re)]);

function keywordCategory(slip) {
  for (const source of [slip.recipient, slip.text]) {
    const hit = source && KEYWORDS.find(([, re]) => re.test(stripMarks(source)));
    if (hit) return hit[0];
  }
  return 'other';
}

// ---------- memory: recipient -> the category and note the user gave ----------

// The first version stored only the category, as a string.
const asMemory = (v) => (typeof v === 'string' ? { category: v, note: '' } : v);

function oneLetterApart(a, b) {
  if (Math.min(a.length, b.length) < 10 || Math.abs(a.length - b.length) > 1) return false;
  if (a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

function findByName(name, known) {
  const key = name && recipientKey(name);
  if (!key) return undefined;
  if (Object.hasOwn(known, key)) return known[key];
  const near = Object.keys(known).filter((k) => oneLetterApart(k, key));
  return near.length === 1 ? known[near[0]] : undefined;
}
const findMemory = (recipient, memory) => asMemory(findByName(recipient, memory));

export function recall(slip, memory) {
  const known = findMemory(slip.recipient, memory);
  return { category: known?.category ?? keywordCategory(slip), note: known?.note ?? '' };
}

export function remember(memory, recipient, category, note) {
  const key = recipient && recipientKey(recipient);
  return key ? { ...memory, [key]: { category, note } } : memory;
}

// The first version copied the recipient into the note; that is not a user's note.
export const withoutCopiedNote = (e) => (e.recipient && e.note === e.recipient ? { ...e, note: '' } : e);

// Keeps only well-formed entries from a backup file.
export function readMemory(data) {
  return Object.fromEntries(Object.entries(data ?? {})
    .map(([who, v]) => [who, asMemory(v)])
    .filter(([, v]) => typeof v?.category === 'string' && typeof v.note === 'string'));
}

export function seedMemory(expenses, memory) {
  let next = memory;
  for (const e of [...expenses].sort((a, b) => b.createdAt - a.createdAt).map(withoutCopiedNote)) {
    if (e.recipient && e.note && !findMemory(e.recipient, next)?.note) next = remember(next, e.recipient, e.category, e.note);
  }
  return next;
}

// ---------- pictures found in the gallery ----------

const PAID = withoutMarks(/(?:โอนเงิน|โอน|จ่ายเงิน|จ่ายบิล|เติมเงิน|สแกนจ่าย|(?<!ยกเลิก)รายการ|ชำระ[ก-๙]{0,15})สำเร็จ|(?:transfer|payment|transaction|top.?up)\s+(?:is\s+)?(?:success|complete)/i);
const INCOMING = withoutMarks(/เงินเข้า|รับเงินสำเร็จ|ได้รับเงิน|money received/i);
const isPaid = (slip) => PAID.test(stripMarks(slip.text));

const TITLE = /^(?:นางสาว|นาง|นาย|นส|mrs|mr|miss|ms)/;
const nameKey = (name) => recipientKey(name).replace(TITLE, '');
const isThai = (s) => /[ก-ฮ]/.test(s);

// 'me', 'other' (the user said so), 'stranger' (not my name), or 'unknown'.
// Slips often shorten the surname, so my first name is enough.
export function senderIs(slip, myName, payers) {
  if (!slip.sender) return 'unknown';
  const known = findByName(slip.sender, payers);
  if (known !== undefined) return known ? 'me' : 'other';
  const first = myName.trim().split(/\s+/).map(nameKey).find(Boolean);
  if (!first) return 'unknown';
  const sender = nameKey(slip.sender);
  if (sender.includes(first)) return 'me';
  return isThai(sender) === isThai(first) ? 'stranger' : 'unknown';
}

export const rememberPayer = (payers, sender, isMe) => ({ ...payers, [recipientKey(sender)]: isMe });

// Saved, but part of it was guessed: worth a look when the user has time.
export const isUnsure = (slip) => !(slip.confident && slip.date);

// 'save' whenever the amount is known; 'review' when only the user can tell.
export function autoDecision(slip, myName, payers = {}) {
  const me = nameKey(myName);
  const toSelf = slip.sender && slip.recipient && recipientKey(slip.sender) === recipientKey(slip.recipient);
  if (INCOMING.test(stripMarks(slip.text)) || toSelf || (me && slip.recipient && nameKey(slip.recipient).includes(me))) return 'skip';
  const paid = isPaid(slip);
  if (!paid && !(slip.ref && slip.amount)) return 'skip';
  const sender = senderIs(slip, myName, payers);
  if (sender === 'other') return 'skip';
  if (sender === 'stranger' || !slip.amount) return 'review';
  return paid || (slip.sender && slip.recipient) ? 'save' : 'review';
}
