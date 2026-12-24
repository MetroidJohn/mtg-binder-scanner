// The camera. Its view has the shape of the binder page and is as large as the screen allows, and a photo is what the view shows,
// plus a little around it.
//
//   setShape([across, down])  gives the view and its grid the shape of the page
//   startCamera()             starts it, or says in the view that it is not available
//   stopCamera()              stops it. "Done", the phone's Back and leaving the app do that too
//   cameraOn()                whether it is on
//   grab(most)                a photo as a canvas, at most `most` pixels on its longest side, or null while there is no picture.
//                             Its `grid` is where the grid was: [x, y, width, height] in the photo's pixels
//
// While it is on, <body> has the class `live`, for which css/style.css gives the whole screen to the view and its buttons. A page of
// 4 by 3 is photographed with the phone held sideways, and has a layout of its own for that: `wide`. The other shapes look the same
// however the phone is held. When the screen turns, the picture's width and height swap, so they are looked up again each time.

const $ = id => document.getElementById(id);

// A 4:3 picture is all that a phone's camera sees, and 16:9 the same without its edges. `resizeMode` keeps the browser from making 4:3
// out of 16:9, which shows even less. The sizes are for a phone held sideways; held upright, it swaps them by itself. 2560 is enough
// for the photo that is kept, and with more than 3840 the picture on the screen may stutter.
const PICTURE = { width: { ideal: 2560, max: 3840 }, height: { ideal: 1920 }, aspectRatio: { ideal: 4 / 3 }, resizeMode: 'none' };

const POCKET_W = 67, POCKET_H = 92; // mm from one card to the next, as in recognize.js
const EDGE = .02, MORE = .04;       // as parts of the view: free around the grid in it (also in style.css), and kept around it in a photo
// The view never shows more than what fits in it from about 25 cm, where the picture's long side is 360 mm of the table. With the whole
// picture, the phone would have to be 20 cm above a page of 3 by 3 to fill the grid, and 7 cm above a single card: too close to focus,
// and in the way of the light. 25 cm is also about where our test photos were taken from, and it is the same for every shape.
const LONG_SIDE = 360;

let stream = null, starting = false, shape = [3, 3], page = [], zoom = 1, side = 0, locked = false, lit = false, back = null;
export const cameraOn = () => !!stream;

// How many times the picture has to be enlarged for that. W, H: its size in pixels, w, h: the page's in mm.
export const enlarge = (W, H, w, h) => Math.max(1, Math.min(W / w, H / h) * (1 - 2 * EDGE) * LONG_SIDE / Math.max(W, H));
// The part of a W by H picture that a photo keeps when it fills a w by h view, enlarged `zoom` times: what the view shows, and MORE of
// it on each side where the camera has that. `k` is how many of the picture's pixels go into one of the view's.
export function cut(W, H, w, h, zoom) {
  const k = Math.min(W / w, H / h) / zoom, cw = Math.min(W, w * k * (1 + 2 * MORE)), ch = Math.min(H, h * k * (1 + 2 * MORE));
  return { x: (W - cw) / 2, y: (H - ch) / 2, w: cw, h: ch, k };
}

// ---------- the view ----------
const wide = () => shape[0] > shape[1];
function fit() {
  const { videoWidth: W, videoHeight: H } = $('video');
  if (W) $('cam').style.setProperty('--zoom', zoom = enlarge(W, H, ...page));
}
function draw() {
  const [cols, rows] = side ? [shape[1], shape[0]] : shape, box = $('cam').style;
  page = side ? [cols * POCKET_H, rows * POCKET_W] : [cols * POCKET_W, rows * POCKET_H]; // as it is seen on the screen
  box.setProperty('--ratio', page[0] / page[1]); box.setProperty('--cols', cols);
  // One <i> per pocket in the page's own order, also for a page on its side: signal.js lights them up in that order.
  $('guide').replaceChildren(...Array.from({ length: cols * rows }, (_, i) => {
    const e = document.createElement('i'), col = i % shape[0], row = Math.floor(i / shape[0]);
    if (side) e.style.gridArea = side > 0 ? `${col + 1}/${shape[1] - row}` : `${shape[0] - col}/${row + 1}`;
    return e;
  }));
  document.body.classList.toggle('wide', wide()); document.body.classList.toggle('aside', !!side);
  fit();
}
export function setShape(g) { shape = g; side = 0; draw(); turnScreen(); }

// ---------- a phone held sideways, for 4 by 3 ----------
// An installed app may turn the screen itself, even with auto-rotate off. A page in the browser may not, and then nothing happens.
function turnScreen() {
  const want = !!stream && wide();
  if (want === locked) return;
  locked = want;
  try { if (want) screen.orientation.lock('landscape').catch(() => {}); else screen.orientation.unlock(); } catch { /* not on this phone */ }
}
// In the browser, the screen stays upright when auto-rotate is off or the phone lies too flat to notice that it was turned. The picture
// stays upright with it, so the page lies on its side in it, and would not be recognised. Gravity tells, as soon as the phone leans a
// little towards you: `side` is 1 when its top points to the left, -1 to the right, and 0 when all is as the screen says. The grid is
// drawn for that then, and the photo is put upright.
const pull = { x: 0, y: 0 };
function lean({ accelerationIncludingGravity: g }) {
  if (g?.x == null) return;
  for (const k in pull) pull[k] += (g[k] - pull[k]) * .1; // so that a shaky hand does not count
  const x = Math.abs(pull.x), y = Math.abs(pull.y), upright = innerHeight > innerWidth && !screen.orientation?.angle;
  const now = !wide() || !upright || (y > 1 && y > 2 * x) ? 0 : x > 1 && x > 2 * y ? Math.sign(pull.x) : side;
  if (now !== side) { side = now; draw(); }
}

// ---------- on and off ----------
const end = s => s.getTracks().forEach(t => t.stop()), track = () => stream.getVideoTracks()[0];
async function open() {
  const media = navigator.mediaDevices, ask = (id, size) => media.getUserMedia({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: 'environment' }), ...size } });
  // With several lenses at the back, the browser may take the wide one. Camera 0 is the main one on Android, but the names only show
  // after you have allowed the camera, so the very first time it may have to be opened again.
  const main = async () => (await media.enumerateDevices().catch(() => [])).find(d => / 0, facing back/.test(d.label))?.deviceId, id = await main();
  const s = await ask(id, PICTURE).catch(e => { if (e.name === 'NotAllowedError') throw e; return ask(null, { width: { ideal: 1920 } }); }), better = id ? null : await main();
  if (!better || better === s.getVideoTracks()[0].getSettings().deviceId) return s;
  end(s);
  return ask(better, PICTURE);
}
function show(on) {
  $('video').hidden = $('guide').hidden = !on; $('camMsg').hidden = on; $('shoot').disabled = !on;
  // Not without a way back: "Done" is missing for a few minutes after an update, if the phone still holds the old page.
  if ($('camStop')) { $('camStop').hidden = !on; document.body.classList.toggle('live', on); }
  if ($('light') && !on) $('light').hidden = true;
  turnScreen();
}
export async function startCamera() {
  if (stream || starting) return;
  starting = $('camStart').disabled = true;
  try {
    stream = await open();
    const v = $('video');
    v.srcObject = stream; await v.play();
    if (document.hidden || !$('cam').offsetWidth) return stopCamera(); // the app or this tab was left meanwhile
    v.onresize = fit; fit(); show(true); scrollTo(0, 0); $('shoot').focus({ preventScroll: true });
    if ($('camStop')) $('camStop').onclick = done;
    if ($('light')) { findLight(); setTimeout(findLight, 1000); } // some phones only know of their light a little later
    if (window.CloseWatcher) { back = new CloseWatcher(); back.onclose = done; } // the phone's Back
    track().onended = stopCamera; // taken away, for instance by a call
    document.addEventListener('visibilitychange', leave); addEventListener('devicemotion', lean);
  } catch { stopCamera(); $('camText').textContent = 'The camera is not available. Allow camera access in your browser settings, or use From photos.'; } finally { starting = $('camStart').disabled = false; }
}
export function stopCamera() {
  if (stream) end(stream);
  stream = null; back?.destroy(); back = null;
  removeEventListener('devicemotion', lean); pull.x = pull.y = 0; if (side) { side = 0; draw(); }
  show(false);
}
const done = () => { stopCamera(); $('camStart').focus(); }, leave = () => { if (document.hidden && stream) stopCamera(); };

// ---------- the flashlight ----------
// The phone's own light sits next to its lens, so the shadows it throws are out of sight, and it brightens the one of the phone.
function findLight() {
  const b = $('light');
  if (!stream || !b.hidden || !track().getCapabilities?.().torch) return;
  b.hidden = false; b.onclick = () => light(!lit); if (lit) light(true); // on again if it was on before
}
async function light(on) {
  try { await track().applyConstraints({ advanced: [{ torch: on }] }); lit = on; } catch { /* stays as it was */ }
  $('light').classList.toggle('on', lit); $('light').setAttribute('aria-pressed', lit);
}

// ---------- a photo ----------
export function grab(most = 2200) {
  const v = $('video'), W = v.videoWidth, H = v.videoHeight, view = $('cam').getBoundingClientRect();
  if (!stream || !W || !view.width) return null;
  const { x, y, w, h, k } = cut(W, H, view.width, view.height, zoom), s = Math.min(1, most / Math.max(w, h)), upright = (a, b) => side ? [b, a] : [a, b];
  const pw = Math.round(w * s), ph = Math.round(h * s), [width, height] = upright(pw, ph), photo = Object.assign(document.createElement('canvas'), { width, height }), c = photo.getContext('2d', { willReadFrequently: true });
  c.translate(width / 2, height / 2); c.rotate(-side * Math.PI / 2); c.drawImage(v, x, y, w, h, -pw / 2, -ph / 2, pw, ph);
  const inner = k * s * (1 - 2 * EDGE), [gw, gh] = upright(view.width * inner, view.height * inner);
  photo.grid = [(width - gw) / 2, (height - gh) / 2, gw, gh];
  v.classList.remove('flash'); void v.offsetWidth; v.classList.add('flash');
  return photo;
}
