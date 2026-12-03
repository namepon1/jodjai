// Finds new slips in the phone's gallery. Only the Android app provides window.Android.
import { autoDecision } from './lib/slip.js';

export const native = window.Android ?? null;

const load = () => JSON.parse(localStorage.getItem('gallery') ?? 'null');
const save = (state) => localStorage.setItem('gallery', JSON.stringify(state));

// The first scan covers the current month.
function startOfMonth() {
  const now = new Date();
  return Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000) - 1;
}

export const getState = () => load() ?? { on: false, added: startOfMonth(), id: 0, review: [], me: '' };
export const update = (change) => save({ ...getState(), ...change });

// Slips are upright pictures; unknown sizes (0) are read to be safe.
const couldBeSlip = (image) => !image.width || !image.height || image.height >= image.width * 0.9;

export async function fetchImage(id) {
  const res = await fetch(`media/${id}`);
  return res.ok ? res.blob() : null;
}

// Reads every new picture, oldest first. Progress is stored after each one, so closing
// the app halfway loses nothing. Returns the expenses that were saved.
export async function scan({ read, isDuplicate, record, onProgress }) {
  const saved = [];
  for (;;) {
    const { added, id } = getState();
    const images = JSON.parse(native.listImages(added, id));
    if (!images.length) return saved;
    for (const [i, image] of images.entries()) {
      if (!getState().on) return saved;
      let outcome = 'skip';
      if (couldBeSlip(image)) {
        onProgress(i + 1, images.length);
        const file = await fetchImage(image.id);
        const result = file && await read(file);
        if (result && !isDuplicate(result.keys)) {
          outcome = autoDecision(result.slip, getState().me);
          if (outcome === 'save') {
            const e = record(result);
            if (!e) return saved; // storage is full: try this picture again next time
            saved.push(e);
          }
        }
      }
      const { review } = getState();
      update({ added: image.added, id: image.id, review: outcome === 'review' ? [...review, image.id] : review });
    }
  }
}
