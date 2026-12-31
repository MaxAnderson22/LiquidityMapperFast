import test from 'node:test';
import assert from 'node:assert/strict';
import { DepthRecorder, COLUMN_MS as M, concentrationColumn, depthHistoryLimit, type Column } from '../src/shared/recorder.ts';
import { Engine } from '../src/shared/engine.ts';
import { BTC } from '../src/shared/coins.ts';
import type { ValuedBook } from '../src/shared/levels.ts';
import { SqliteColumnStore } from '../src/server/v2/store.mts';

const T = Date.UTC(2026, 11, 29, 14), id = 'binance:BTCUSDT';
const column = (t: number, count = 400): Column => ({ t, n: 12,
  bins: Int32Array.from({ length: count }, (_, i) => 10_000 + i),
  bid: Float32Array.from({ length: count }, (_, i) => 100_000 + i * 1_000),
  ask: Float32Array.from({ length: count }, (_, i) => 500_000 - i * 1_000) });
const book = (t: number, c: Column): ValuedBook => ({ instrumentId: id, venue: 'binance', timestamp: t, coarse: false,
  bids: { lo: Float64Array.from(c.bins), hi: Float64Array.from(c.bins), usd: Float64Array.from(c.bid) },
  asks: { lo: Float64Array.from(c.bins), hi: Float64Array.from(c.bins), usd: Float64Array.from(c.ask) } });
const value = (c: Column, bin: number, side: 'bid' | 'ask') => c[side][c.bins.indexOf(bin)] ?? 0;

test('160 per side, independent markets, observed amounts and original tracker remain exact', () => {
  const detailed = new DepthRecorder({ now: () => T }), simple = new DepthRecorder({ now: () => T, concentrationLimit: 160 });
  for (const r of [detailed, simple]) {
    r.steps.set(id, 1); r.steps.set('other', 1);
    for (let i = 0; i < 12; i++) r.sample([book(T + i * 5_000, column(T)), { ...book(T + i * 5_000, column(T)), instrumentId: 'other' }], T + i * 5_000);
    r.flush();
  }
  const a = detailed.query(id, T, T + M)[0]!, b = simple.query(id, T, T + M)[0]!;
  assert.equal(b.bid.filter(v => v > 0).length, 160);
  assert.equal(b.ask.filter(v => v > 0).length, 160);
  assert.ok(b.bins.length <= 320);
  assert.deepEqual(b.lt, a.lt); assert.equal(b.ltN, a.ltN); assert.equal(b.n, a.n);
  for (let i = 0; i < b.bins.length; i++) for (const side of ['bid', 'ask'] as const)
    if (b[side][i]! > 0) assert.equal(b[side][i], value(a, b.bins[i]!, side));
  assert.deepEqual(simple.query('other', T, T + M)[0], b);
});

test('a positive selected level survives rank loss and a fade below the admission floor; zero releases its slot', () => {
  const first = concentrationColumn(column(T), undefined, 160, 10_000);
  const bin = first.bins.find((b, i) => first.bid[i]! > 0)!;
  const next = column(T + M); next.bid.fill(10_000_000); next.bid[next.bins.indexOf(bin)] = 1;
  const held = concentrationColumn(next, first, 160, 10_000);
  assert.equal(value(held, bin, 'bid'), 1, 'the actual reduced value, never the previous amount');
  assert.equal(held.bid.filter(v => v > 0).length, 160);
  const removed = column(T + 2 * M); removed.bid.fill(10_000_000); removed.bid[removed.bins.indexOf(bin)] = 0;
  assert.equal(value(concentrationColumn(removed, held, 160, 10_000), bin, 'bid'), 0);
});

test('admission uses financial value with a bounded local-prominence bonus and deterministic ties', () => {
  const c = column(T, 30); c.bid.fill(1_000); c.ask.fill(0);
  c.bid[5] = 100_000; c.bid[20] = 110_000;
  for (let i = 11; i < 30; i++) if (i !== 20) c.bid[i] = 100_000;
  assert.equal(concentrationColumn(c, undefined, 1, 10_000).bins[0], c.bins[5]);
  const equal = column(T, 4); equal.bid.fill(20_000); equal.ask.fill(0);
  assert.deepEqual([...concentrationColumn(equal, undefined, 2, 10_000).bins], [10_000, 10_001]);
});

test('open-minute queries cannot replace an admitted concentration merely because the rank changes', () => {
  const r = new DepthRecorder({ now: () => T, concentrationLimit: 160 }); r.steps.set(id, 1);
  r.sample([book(T, column(T))], T);
  const first = r.query(id, T, T + M)[0]!;
  const changed = column(T); changed.bid.fill(50_000_000, 0, 200); changed.ask.fill(50_000_000, 200);
  r.sample([book(T + 5_000, changed)], T + 5_000);
  const second = r.query(id, T, T + M)[0]!;
  for (const side of ['bid', 'ask'] as const) for (let i = 0; i < first.bins.length; i++)
    if (first[side][i]! > 0) assert.ok(value(second, first.bins[i]!, side) > 0);
  r.flush(); assert.deepEqual(r.query(id, T, T + M)[0], second);
});

test('missing and stale minutes stay absent, counts stay observed, and no old value crosses a gap', () => {
  const r = new DepthRecorder({ now: () => T + 5 * M, concentrationLimit: 160 }); r.steps.set(id, 1);
  r.sample([book(T, column(T))], T);
  r.sample([book(T, column(T))], T + M); // stale
  const after = column(T + 3 * M); after.bid.fill(0); after.ask.fill(0);
  r.sample([book(T + 3 * M, after)], T + 3 * M); r.flush();
  assert.deepEqual(r.query(id, T, T + 4 * M).map(c => [c.t, c.n]), [[T, 1], [T + 3 * M, 1]]);
  assert.equal(r.query(id, T + 3 * M, T + 4 * M)[0]!.bins.length, 0);
  assert.equal(r.samples(id, T, T + 4 * M).has(T + M), false);
});

test('SQLite restart restores selection, preserves old rows, and reads across the hot/cold boundary', () => {
  const store = new SqliteColumnStore(':memory:');
  const old = column(T - 25 * 3_600_000); store.save(id, old, 1);
  const open = (at: number, limit = 160) => new DepthRecorder({ store, now: () => at, concentrationLimit: limit,
    memoryMs: 24 * 3_600_000, retentionMs: 48 * 3_600_000 });
  try {
    const before = open(T); before.sample([book(T, column(T))], T); before.flush();
    const saved = before.query(id, T, T + M)[0]!;
    const resumed = open(T + M), next = column(T + M); next.bid.fill(10_000_000);
    const bin = saved.bins.find((b, i) => saved.bid[i]! > 0)!; next.bid[next.bins.indexOf(bin)] = 2;
    resumed.sample([book(T + M, next)], T + M); resumed.flush();
    assert.equal(value(resumed.query(id, T + M, T + 2 * M)[0]!, bin, 'bid'), 2);
    assert.deepEqual(resumed.query(id, old.t, T + 2 * M).map(c => c.t), [old.t, T, T + M]);
    assert.deepEqual(store.range(id, old.t, old.t + M)[0], old);
    const detailed = open(T + 2 * M, 0); detailed.sample([book(T + 2 * M, column(T + 2 * M))], T + 2 * M); detailed.flush();
    assert.equal(detailed.query(id, T + 2 * M, T + 3 * M)[0]!.bins.length, 400, 'one configured mode at a time');
    assert.deepEqual(store.range(id, T, T + M)[0], saved, 'switching modes does not rewrite existing minutes');
  } finally { store.close(); }
});

test('restart within an open minute retains selected levels and sample counts', () => {
  const store = new SqliteColumnStore(':memory:');
  try {
    const a = new DepthRecorder({ store, now: () => T, concentrationLimit: 160 }); a.steps.set(id, 1);
    a.sample([book(T, column(T))], T); a.flush();
    const saved = a.query(id, T, T + M)[0]!;
    const b = new DepthRecorder({ store, now: () => T + 5_000, concentrationLimit: 160 });
    b.sample([book(T + 5_000, column(T))], T + 5_000); b.flush();
    const reopened = b.query(id, T, T + M)[0]!;
    assert.equal(reopened.n, 2); assert.deepEqual(reopened.bins, saved.bins);
    for (const side of ['bid', 'ask'] as const) for (let i = 0; i < saved.bins.length; i++)
      if (saved[side][i]! > 0) assert.equal(reopened[side][i], saved[side][i]);
  } finally { store.close(); }
});

test('configuration is opt-in, rejects mistakes, and cannot change other coin engines', () => {
  assert.equal(depthHistoryLimit(undefined), 0); assert.equal(depthHistoryLimit('detailed'), 0);
  for (const coin of ['BTC', 'ETH', 'SOL']) assert.equal(depthHistoryLimit('concentrations', coin), 160);
  assert.equal(depthHistoryLimit('concentrations', 'XRP'), 0);
  assert.throws(() => depthHistoryLimit('typo'));
  assert.throws(() => new DepthRecorder({ concentrationLimit: 161 }));
  const engine = new Engine({ coin: { ...BTC, coin: 'XRP' }, venues: [], depthConcentrationLimit: 160, now: () => T });
  engine.recorder.steps.set(id, 1); engine.recorder.sample([book(T, column(T))], T); engine.recorder.flush();
  assert.equal(engine.recorder.query(id, T, T + M)[0]!.bins.length, 400);
});
