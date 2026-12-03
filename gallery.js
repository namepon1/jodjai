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

// review: pictures only the user can judge. payers: name on a slip -> whether it is the user.
export function getState() {
  const state = { on: false, added: startOfMonth(), id: 0, me: '', payers: {}, review: [], ...load() };
  // Version 1.1 stored only the picture's id.
  return { ...state, review: state.review.map((r) => (typeof r === 'number' ? { id: r } : r)) };
}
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
      let keys;
      if (couldBeSlip(image)) {
        onProgress(i + 1, images.length);
        const file = await fetchImage(image.id);
        const result = file && await read(file);
        keys = result?.keys;
        if (result?.slip && !isDuplicate(keys)) {
          const { me, payers } = getState();
          outcome = autoDecision(result.slip, me, payers);
          if (outcome === 'save') {
            const e = record(result, image);
            if (!e) return saved; // storage is full: try this picture again next time
            saved.push(e);
          }
        }
      }
      const { review } = getState();
      update({ added: image.added, id: image.id, review: outcome === 'review' ? [...review, { id: image.id, added: image.added, slipKeys: keys }] : review });
    }
  }
}
