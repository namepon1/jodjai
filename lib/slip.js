import { isoDate, toSatang } from './ledger.js';

// Turns the raw text read from a Thai bank slip into an expense.

const TH_MONTHS = [
  ['มค', 'มกราคม'], ['กพ', 'กุมภาพันธ์'], ['มีค', 'มีนาคม'], ['เมย', 'เมษายน'],
  ['พค', 'พฤษภาคม'], ['มิย', 'มิถุนายน'], ['กค', 'กรกฎาคม'], ['สค', 'สิงหาคม'],
  ['กย', 'กันยายน'], ['ตค', 'ตุลาคม'], ['พย', 'พฤศจิกายน'], ['ธค', 'ธันวาคม'],
];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const SLIP_WORDS = /สำเร็จ|เลขที่รายการ|รหัสอ้างอิง|เลขที่อ้างอิง|พร้อมเพย์|promptpay|success|completed|transaction|ref(erence)?\b/i;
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

function readRef(lines) {
  const at = lines.findIndex((l) => /เลขที่รายการ|อ้างอิง|\bref|transaction/i.test(l));
  if (at < 0) return null;
  return /(?=[a-z]*\d)[a-z0-9]{12,}/i.exec(lines.slice(at, at + 3).join('\n'))?.[0] ?? null;
}

// Slips list the sender first, then the recipient.
function readRecipient(lines) {
  const parties = lines.map((l) => PARTY.exec(l)?.[1].trim()).filter(Boolean);
  return parties[1] ?? null;
}

export function parseSlip(text, now = new Date()) {
  const lines = normalize(text);
  const { amount, certain } = readAmount(lines);
  return {
    amount,
    date: readDate(lines, now),
    ref: readRef(lines),
    recipient: readRecipient(lines),
    text: lines.join('\n'),
    confident: certain && SLIP_WORDS.test(lines.join('\n')),
  };
}

// OCR often drops the small marks above Thai letters, so compare without them.
const stripMarks = (s) => s.replace(/[็-์]/g, '');
export const recipientKey = (name) => stripMarks(name).toLowerCase();

const KEYWORDS = [
  ['bills', /ไฟฟ้า|ประปา|อินเทอร์เน็ต|ค่าเช่า|ประกัน|\bais\b|\bdtac\b|true ?move|ทรูมูฟ|3bb/i],
  ['food', /ข้าว|อาหาร|ก๋วยเตี๋ยว|กาแฟ|คาเฟ่|ชานม|หมูกระทะ|ส้มตำ|เบเกอรี่|ครัว|food|cafe|coffee|restaurant|lineman|grabfood/i],
  ['travel', /แท็กซี่|วินมอเตอร์ไซค์|รถไฟ|ทางด่วน|น้ำมัน|ปั๊ม|\bbts\b|\bmrt\b|\bgrab\b|\bbolt\b|taxi|\bptt\b/i],
  ['home', /7-?eleven|เซเว่น|โลตัส|lotus|big ?c|บิ๊กซี|แม็คโคร|makro|มินิมาร์ท|ซุปเปอร์/i],
  ['health', /โรงพยาบาล|คลินิก|ร้านยา|ขายยา|เภสัช|ทันต|hospital|clinic|pharmacy/i],
  ['shopping', /shopee|ช้อปปี้|lazada|ลาซาด้า|tiktok/i],
  ['fun', /netflix|spotify|steam|youtube|โรงภาพยนตร์|cinema|\bsf\b/i],
].map(([id, re]) => [id, new RegExp(stripMarks(re.source), re.flags)]);

export function guessCategory(slip, learned) {
  const key = slip.recipient && recipientKey(slip.recipient);
  if (key && Object.hasOwn(learned, key)) return learned[key];
  for (const source of [slip.recipient, slip.text]) {
    const hit = source && KEYWORDS.find(([, re]) => re.test(stripMarks(source)));
    if (hit) return hit[0];
  }
  return 'other';
}
