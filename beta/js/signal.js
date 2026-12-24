// Tells how a photo turned out, by a sound and by lighting up the grid over the camera: while you hold the phone over the binder, you
// cannot see the list of pages below, and you may already be turning to the next one.
//
//   start(toast, settings)  puts the button for the sound into the camera view. Once, when the app starts
//   photo(read)             a photo was just taken with the camera: a soft click now, and the answer once it has been read
//   batch(reads)            several pictures were chosen: one answer for all, by sound only, once the last has been read
//
// `read` is a promise of the page's pockets, as a scan keeps them, or of nothing if there was no page to keep. The answers:
//   good  all cards were recognized: a ping, and their pockets light up green
//   look  some pockets need a tap: two lower, softer notes, and those pockets light up orange
//   none  no page or no card was found: one short low note
const $ = id => document.getElementById(id), wait = ms => new Promise(ok => setTimeout(ok, ms));

// ---------- the sounds ----------
// Made of struck notes, as on a glockenspiel: [starts at, pitch in Hz, loudness, dies away in], times in seconds.
const NOTES = {
  shot: [[0, 2400, .13, .003], [.04, 1700, .13, .004]],
  good: [[0, 1568, .25, .09], [0, 3136, .08, .05], [0, 4328, .03, .012]],
  look: [[0, 659, .22, .07], [.15, 523, .26, .08]],
  none: [[0, 262, .2, .06], [0, 523, .24, .05], [0, 785, .16, .035]], // the higher two are for small speakers, which hardly play the lowest
};
// One of them as samples, less than half a second. A note swells for three swings, and the end fades out: a sudden start or stop cracks.
export function samples(name, rate) {
  const notes = NOTES[name], out = new Float32Array(rate * Math.min(.48, Math.max(...notes.map(([at, , , fade]) => at + 6 * fade)))), last = out.length - 1;
  for (const [at, hz, loud, fade] of notes) for (let i = Math.ceil(at * rate); i < last; i++) { const t = i / rate - at; out[i] += loud * Math.min(1, t * hz / 3) * Math.exp(-t / fade) * Math.sin(2 * Math.PI * hz * t); }
  return out.map((v, i) => v * Math.min(1, (last - i) / last * 5));
}

// ---------- playing them ----------
// What the button goes through. The clip is a joke that can take the place of the ping, and of no other sound. It is only there while
// the file is, so to be rid of it, delete the file. It is about as loud as the ping when played at CLIP_GAIN.
const CLIP = 'sounds/own.wav', CLIP_GAIN = .85, SPEAKER = '<path d="M4 9v6h4l5 4V5L8 9z"/>';
const CHOICES = {
  own: { name: 'joke ping', next: 'ping', icon: '<circle cx="12" cy="12" r="9"/><path d="M9 8.5v1M15 8.5v1M7 13h10a5 5 0 0 1-10 0z"/>' },
  ping: { name: 'normal ping', next: 'off', icon: SPEAKER + '<path d="M16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>' },
  off: { name: 'off', next: 'own', icon: SPEAKER + '<path d="M17 9.5l5 5M22 9.5l-5 5"/>' },
};
let choice = 'ping', audio = null, idle = 0, last = null, clip = null, loading = null;
const made = {};

// Phones allow sound only from a tap on, so this has to run in one. It ends when there is sound: maybe never, or with an error.
async function wake() {
  if (!audio) {
    if (navigator.audioSession) navigator.audioSession.type = 'ambient'; // iPhone: play along with your music instead of stopping it
    audio = new AudioContext();
  }
  clearTimeout(idle); idle = setTimeout(rest, 6e4); // ready to play costs battery
  await audio.resume();
}
const tryWake = () => { wake().catch(() => {}); };
const hush = () => { last?.gain.setTargetAtTime(0, audio.currentTime, .01); last = null; };
function rest() { last?.disconnect(); last = null; audio?.suspend().catch(() => {}); }

async function play(name) {
  if (choice === 'off' || document.hidden) return;
  const asked = Date.now();
  try {
    await wake();
    if (Date.now() - asked > 1000) return; // the phone did not allow it until now, and by now it would only confuse
    const own = name === 'good' && choice === 'own' && clip, node = audio.createBufferSource(), loud = audio.createGain();
    if (!own && !made[name]) { const s = samples(name, audio.sampleRate); made[name] = audio.createBuffer(1, s.length, audio.sampleRate); made[name].getChannelData(0).set(s); }
    if (name !== 'shot') { hush(); last = loud; } // a clip that is still playing makes way
    node.buffer = own || made[name]; loud.gain.value = own ? CLIP_GAIN : 1;
    node.connect(loud).connect(audio.destination); node.start(0, 0, 2);
  } catch { /* no sound on this phone, or not now */ }
}
// Fetched once, when it may be needed. Until it is here there is the normal ping, and for good if it is not one that can be played.
const load = () => loading ||= (async () => {
  try {
    const r = await fetch(CLIP, { signal: AbortSignal.timeout(5000) });
    if (r.ok) clip = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await r.arrayBuffer());
  } catch { /* offline, or not a sound */ }
  if (!clip && choice === 'own') { choice = 'ping'; draw(); }
})();

// ---------- the button ----------
function draw() { const c = CHOICES[choice], b = $('sound'); b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${c.icon}</svg>`; b.ariaLabel = `Sound: ${c.name}`; }
export function start(toast, settings) {
  if (!window.AudioContext) return; // light only
  const kept = settings.get('sound'), b = Object.assign(document.createElement('button'), { id: 'sound', className: 'sound' });
  if (CHOICES[kept]) choice = kept;
  $('cam').append(b); draw();
  b.onclick = async () => {
    let { next } = CHOICES[choice];
    if (next === 'off') load(); else tryWake(); // before anything else, while the tap counts
    if (next === 'own') { await load(); if (!clip) next = 'ping'; }
    choice = next; draw(); toast(b.ariaLabel);
    if (next === 'off') hush(); else play('good');
    try { settings.set('sound', next); } catch { /* storage full: until the app is closed */ }
  };
  for (const id of ['camStart', 'shoot', 'pick']) $(id).addEventListener('click', () => { if (choice !== 'off') tryWake(); if (choice === 'own') load(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) rest(); else if (audio && choice !== 'off') tryWake(); });
}

// ---------- the answers ----------
let dim = 0, turn = Promise.resolve();
// The grid has one <i> for each pocket, in the order of the page. Its shape may have been changed since the photo.
function light(pockets = []) {
  const grid = [...$('guide').children], fits = grid.length === pockets.length;
  clearTimeout(dim); grid.forEach((cell, i) => { cell.className = fits ? pockets[i].status : ''; });
  if (fits) dim = setTimeout(light, 1500);
}
export function kind(pockets) {
  const has = status => pockets?.some(x => x.status === status);
  return has('check') ? 'look' : has('sure') ? 'good' : 'none';
}
// One after the other, in the order the photos were taken, and each with half a second to itself.
const answer = (reads, inView) => turn = turn.then(async () => {
  const pages = await Promise.all(reads), kinds = pages.map(kind), worst = ['none', 'look', 'good'].find(k => kinds.includes(k));
  if (!worst) return;
  play(worst); if (inView) light(pages[0]);
  await wait(500);
}).catch(() => {});
export function photo(read) { light(); play('shot'); answer([read], true); }
export const batch = reads => { answer(reads, false); };
