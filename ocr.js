// Reads text from a slip on this device. The image is never uploaded.
import Tesseract from './vendor/tesseract.esm.min.js';

const at = (p) => new URL(`./vendor/${p}`, import.meta.url).href;
export const OCR_FILES = [
  'tesseract.esm.min.js', 'worker.min.js', 'tesseract-core-simd-lstm.wasm.js',
  'tha.traineddata.gz', 'eng.traineddata.gz',
].map(at);

const workers = {};
function getWorker(languages) {
  workers[languages] ??= Tesseract.createWorker(languages.split('+'), 1, {
    workerPath: at('worker.min.js'),
    corePath: at('tesseract-core-simd-lstm.wasm.js'),
    langPath: at('').replace(/\/$/, ''),
    workerBlobURL: false,
  }).catch((e) => { delete workers[languages]; throw e; });
  return workers[languages];
}

async function prepare(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(Math.max(1200 / bmp.width, 0.5), 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.filter = 'grayscale(1)';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas;
}

// Returns null when the file is not a picture this device can open.
export async function readText(file, languages = 'tha+eng') {
  const canvas = await prepare(file).catch(() => null);
  if (!canvas) return null;
  const w = await getWorker(languages);
  return (await w.recognize(canvas)).data.text;
}

async function hash(data) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...bytes.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Android may change the hidden details in a file it hands over, so the visible picture counts too.
async function pixelHash(file) {
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 300;
  canvas.height = Math.max(1, Math.min(1500, Math.round((bmp.height / bmp.width) * 300)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return hash(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
}

// Identifies a slip so that the same one is not saved twice.
export async function imageKeys(file) {
  const keys = [`img:${await hash(await file.arrayBuffer())}`];
  try {
    keys.push(`px:${await pixelHash(file)}`);
  } catch { /* not a picture this device can open */ }
  try {
    // Some phones never answer, so do not wait for long.
    const codes = await Promise.race([
      new BarcodeDetector({ formats: ['qr_code'] }).detect(await createImageBitmap(file)),
      new Promise((resolve) => { setTimeout(resolve, 3000, []); }),
    ]);
    // Short codes or links may be adverts that appear on many slips.
    for (const c of codes) if (c.rawValue.length >= 30 && !/^https?:/i.test(c.rawValue)) keys.push(`qr:${c.rawValue}`);
  } catch { /* this browser cannot read QR codes; the other keys still work */ }
  return keys;
}
