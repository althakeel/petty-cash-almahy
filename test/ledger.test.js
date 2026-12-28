import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLedger, filterRows, formatAmount, parseAmount, periodRange, summarize, validateEntry } from '../lib/ledger.js';

test('parses amounts including Arabic digits', () => {
  assert.equal(parseAmount('1,250.50'), 125050);
  assert.equal(parseAmount('١٢٥٫٥'), 12550);
  assert.equal(parseAmount('-20'), -2000);
  assert.ok(Number.isNaN(parseAmount('abc')));
  assert.equal(formatAmount(125050), '1,250.50');
});

test('computes running balance and period totals', () => {
  const entries = [
    { id: 'b', kind: 'out', amount: 3000, description: 'وقود', date: '2026-12-02', createdAt: 2 },
    { id: 'a', kind: 'in', amount: 10000, description: 'استلام', date: '2026-11-20', createdAt: 1 },
    { id: 'c', kind: 'memo', amount: 5000, description: 'ملاحظة', date: '2026-12-03', createdAt: 3 },
  ];
  const { rows, balance } = buildLedger(entries, 1000);
  assert.equal(balance, 8000);
  assert.deepEqual(rows.map((r) => r.balance), [11000, 8000, 8000]);
  const s = summarize(rows, 1000, periodRange('2026-12'));
  assert.deepEqual([s.opening, s.received, s.paid, s.closing], [11000, 0, 3000, 8000]);
  assert.equal(filterRows(rows, '', 'ملاحظه').length, 1);
  assert.equal(filterRows(rows, 'out', '30').length, 1);
});

test('validates entries', () => {
  assert.ok(validateEntry({ kind: 'in', amount: 0, description: 'x', date: '2026-12-01' }).error);
  assert.ok(validateEntry({ kind: 'in', amount: 100, description: 'x', date: '2026-02-30' }).error);
  assert.ok(validateEntry({ kind: 'in', amount: 100, description: ' x ', date: '2026-12-01' }).value);
});
