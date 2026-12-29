import test from 'node:test';
import assert from 'node:assert/strict';
import { translate, english } from '../lib/english.js';
import { KINDS, ACTIONS, monthLabel } from '../lib/ledger.js';
import { parseCsv, rowsToEntries } from '../lib/sheet.js';

test('ledger terms, month names and transaction counts switch languages', () => {
  for (const label of Object.values({ ...KINDS, ...ACTIONS })) {
    assert.equal(translate(false, label), label);
    assert.doesNotMatch(translate(true, label), /\p{Script=Arabic}/u);
  }
  assert.equal(translate(true, 'عملية', 1), 'transaction');
  assert.equal(translate(true, 'عملية', 11), 'transactions');
  assert.equal(monthLabel('2026-12', true), 'December 2026');
  assert.equal(translate(true, '{} (للعلم فقط: {})', 'مكتب', '150.00'), 'مكتب (Memo: 150.00)');
});

test('both spreadsheet templates produce identical amounts and dates', () => {
  const template = Object.keys(english).find(k => k.includes('01/12/2026'));
  for (const en of [false, true]) {
    const { entries } = rowsToEntries(parseCsv(translate(en, template)));
    assert.deepEqual(entries.map(e => [e.kind, e.amount, e.date]), [
      ['in', 100000, '2026-12-01'], ['out', 15000, '2026-12-02'],
    ]);
  }
});
