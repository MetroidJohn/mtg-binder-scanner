// node --test test/signal.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { samples, kind } from '../js/signal.js';

const RATE = 48000, NAMES = ['shot', 'good', 'look', 'none'], top = d => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
// How strongly a sound rings at a pitch, and which of a few pitches is its strongest
const at = (d, hz) => { let a = 0, b = 0; d.forEach((v, i) => { a += v * Math.cos(2 * Math.PI * hz * i / RATE); b += v * Math.sin(2 * Math.PI * hz * i / RATE); }); return Math.hypot(a, b); };
const pitch = d => [262, 523, 659, 1568, 3136].reduce((a, b) => at(d, b) > at(d, a) ? b : a);

test('the sounds are short, not silent, far from clipping, and start and end without a crack', () => {
  for (const rate of [44100, RATE]) for (const n of NAMES) {
    const d = samples(n, rate), high = top(d);
    assert.ok(d.length / rate < .5, `${n}: ${d.length / rate} s`); assert.ok(high > .05 && high < .5, `${n}: ${high}`);
    assert.ok(d[0] === 0 && top(d.slice(0, rate / 1e4)) < high / 5, `${n}: sudden start`); assert.ok(d.at(-1) === 0 && top(d.slice(-rate / 500)) < high / 100, `${n}: sudden stop`);
  }
});
test('the ping is high, the other two are lower, and the click is much softer than all', () => {
  const [shot, good, look, none] = NAMES.map(n => samples(n, RATE)), first = look.slice(0, .14 * RATE), second = look.slice(.16 * RATE);
  assert.equal(pitch(good), 1568); assert.equal(pitch(first), 659); assert.equal(pitch(second), 523); assert.ok(at(none, 262) > 5 * at(none, 659)); assert.ok(at(none, 1568) < .1 * at(none, 262));
  for (const d of [good, look, none]) assert.ok(top(shot) < top(d) / 3);
});
test('the answer', () => {
  const page = (...s) => s.map(status => ({ status }));
  assert.equal(kind(page('sure', 'empty', 'behind')), 'good'); assert.equal(kind(page('sure', 'check', 'empty')), 'look'); assert.equal(kind(page('check')), 'look');
  for (const nothing of [page('empty', 'behind'), page(), null, undefined]) assert.equal(kind(nothing), 'none');
});
