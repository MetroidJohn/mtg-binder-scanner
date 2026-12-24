import { buildIndex, recognizePage, cornersToMap } from './recognize.js';
let index = null, code = null;
onmessage = ({ data: m }) => {
  if (m.entries) { index = buildIndex(m.entries); code = m.code; return; }
  try {
    if (m.code !== code) throw new Error('Set not loaded');
    const img = { data: new Uint8ClampedArray(m.pixels), width: m.width, height: m.height };
    postMessage({ id: m.id, result: recognizePage(img, index, { start: m.start ?? undefined, next: m.next, grid: m.grid, map: m.corners && cornersToMap(m.corners) }) });
  } catch (e) { postMessage({ id: m.id, error: e.message }); }
};
