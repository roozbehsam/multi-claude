import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, next, onSeen, titleSays, readScreen, newerLimit, limitNow, nextIndex } from '../src/state.mjs';
import { layout } from '../src/layout.mjs';
const R = '─'.repeat(40), box = [R, '❯ ', R, '  ⏸ manual mode on'];
const go = (steps, seen = false, s = initial) => steps.reduce((s, [now, o]) => next(s, { running: true, raw: true, ...o }, seen, now), s);
const busy = { title: 'busy' }, ready = { title: 'ready' };

test('titles', () => {
  assert.deepEqual(['◐ Claude Code', '⠂ task', '✳ Claude Code', 'me@pc: ~', ''].map(titleSays), ['busy', 'busy', 'ready', null, null]);
});
test('Claude: works, finishes, asks, fails', () => {
  assert.equal(go([[1, ready]]).state, 'idle');
  assert.equal(go([[1, busy]]).state, 'working');
  const d = go([[1, busy], [2, ready]]); assert.equal(d.state, 'done'); assert.equal(onSeen(d, 3).state, 'idle');
  assert.equal(go([[1, busy], [2, ready]], true).state, 'idle');
  assert.equal(go([[1, busy], [2, { ...ready, menu: true }]]).state, 'waiting');
  assert.equal(go([[1, busy], [2, { ...ready, menu: true }], [3, busy]]).state, 'working');
  assert.equal(go([[1, ready], [2, { ...ready, menu: true }]]).state, 'idle'); // a menu you opened yourself
  assert.equal(go([[1, busy], [2, { ...ready, error: 'API error' }], [3, { ...ready, error: 'API error' }]]).label, 'API error');
  const r = go([[1, busy], [2, { ...busy, retry: { net: true, n: 4, of: 10 } }]]); assert.equal(r.label, 'disconnected, retry 4 of 10'); assert.ok(r.retrying);
  assert.equal(go([[3, busy]], false, r).state, 'working');
});
test('ordinary commands', () => {
  const cmd = { raw: false };
  assert.equal(go([[1, cmd]]).state, 'working');
  assert.equal(go([[1, cmd], [9000, { running: false }]]).state, 'done');
  assert.equal(go([[1, cmd], [1500, { running: false }]]).state, 'idle');
  assert.equal(go([[1, { raw: true }]]).state, 'idle');
  assert.equal(go([[1, { raw: false, secret: true }]]).label, 'needs a password');
});
test('reads the real screens', () => {
  const ask = ['❯ tool', '● Making a file', R, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and switch to auto mode', '   4. No', ' tab to amend · esc to cancel'];
  assert.equal(readScreen(ask).menu, true);
  assert.equal(readScreen(['❯ 1. first do this', '● ok', ...box]).menu, false);
  assert.equal(readScreen(['● ok', R, '❯ 1. typing a list', R]).menu, false);
  assert.deepEqual(readScreen(['❯ drop', '✻ Connection dropped (ECONNRESET) · retrying', '  in 5s · attempt 4/10', ...box]).retry, { net: true, n: 4, of: 10 });
  assert.equal(readScreen(['❯ x', '✻ 529 overloaded_error · retrying in 1s · attempt 2/2', ...box]).retry.net, false);
  assert.equal(readScreen(['❯ bad', '∷ API Error: 400', '  invalid_request_error', ...box]).error, 'API error');
  assert.equal(readScreen(['❯ bad', '∷ API Error: 400', '❯ again', '● fine', ...box]).error, null);
});
test('account limits keep the newest value', () => {
  const l = (used_percentage, resets_at) => ({ used_percentage, resets_at });
  assert.equal(newerLimit(l(40, 100), l(35, 100)).used_percentage, 40);
  assert.equal(newerLimit(l(90, 100), l(2, 200)).used_percentage, 2);
  assert.equal(newerLimit(l(40, 100), undefined).used_percentage, 40);
  assert.equal(limitNow(l(40, 100), 99000), 40); assert.equal(limitNow(l(40, 100), 101000), null); assert.equal(limitNow(undefined, 1), null);
});
test('jump order is waiting, error, finished', () => {
  const s = ['done', 'error', 'waiting', 'idle'].map(state => ({ state }));
  assert.equal(nextIndex(s, 3), 2); assert.equal(nextIndex(s, 2), 1); assert.equal(nextIndex([{ state: 'idle' }], 0), -1);
});
test('layouts fill the screen without overlap and the focused window is biggest', () => {
  for (const mode of ['inplace', 'rail']) for (let n = 1; n <= 16; n++) for (let f = 0; f < n; f++) {
    const r = layout(mode, n, f, 1920, 1000), area = r.map(a => a.w * a.h);
    assert.equal(r.length, n); assert.ok(Math.abs(area.reduce((a, b) => a + b) - 1920000) < 1);
    assert.equal(area.indexOf(Math.max(...area)), n === 1 ? 0 : f);
    for (const a of r) assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w < 1920.01 && a.y + a.h < 1000.01);
  }
});
