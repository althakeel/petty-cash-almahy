import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLedger, periodRange, summarize, validateEntry } from '../lib/ledger.js';
import { diffEntries, parseCsv, parseSheetDate, parseSheetUrl, retainIncompleteRows, rowsToEntries } from '../lib/sheet.js';

test('full history distinguishes bank memos, cash, subtotals and the remaining cash checkpoint', () => {
  const rows = [[], [], ['', 'التاريخ', 'الرصيد', 'المبلغ المدفوع', 'المبلغ المستلم', 'الوصف'],
    ['', '2026-01-01', 100, '', 100, 'Cash'],
    ['', '', 100, '', '', 'الرصيد '],
    ['', '', '', '', 60, 'Bank'],
    ['', '', '', '', 60, 'اجماالي الايداعات '],
    ['', '', '', '', 20, 'Refund'],
    ['', '', '', '', 20, 'إجمالي المرتجع'],
    ['', '', 120.17, '', '', 'المتبقي النقدي '],
    ['', '', 110.17, 10, '', 'Fare'],
    ['', '', 110.17, '', '', 'الرصيد']];
  const parse = () => rowsToEntries(rows, { fullHistory: true, firstRow: '52' });
  const result = parse();
  assert.equal(result.opening, 0);
  assert.deepEqual(result.reconciliation, { row: 10, amount: 17 });
  assert.deepEqual(result.entries.map(e => e.kind), ['in', 'memo', 'in', 'out']);
  assert.deepEqual(result.skipped, []);
  const ledger = buildLedger(result.entries, result.opening, result.reconciliation);
  assert.deepEqual(ledger.rows.map(r => r.balance), [10000,10000,12000,11017]);
  assert.equal(ledger.balance, 11017);
  const summary = p => summarize(ledger.rows, result.opening, periodRange(p));
  assert.equal(summary('all').items.length, 4);
  assert.equal(summary('all').closing, 11017);
  const manual = { id: 'test', amount: 15000, kind: 'in', date: '2026-01-02' };
  const mixed = [manual, ...result.entries.slice().reverse()];
  assert.equal(buildLedger(mixed, 0, result.reconciliation).balance, 11017);
  assert.equal(buildLedger(mixed, 0, result.reconciliation, true).balance, 26017);
  assert.equal(summary('undated').items.length, 3);
  assert.equal(summary('2026-01').items.length, 1);
  assert.ok(validateEntry(result.entries[1]).error);
  assert.ok(validateEntry(result.entries[1], { allowUndated: true }).value);
  rows[7][5] = 'Edited return';
  rows[10][3] = 12;
  rows[10][1] = '2026-02-03';
  const edited = parse();
  assert.equal(edited.entries[2].description, 'Edited return');
  assert.equal(edited.entries[3].date, '2026-02-03');
  assert.equal(buildLedger(edited.entries, edited.opening, edited.reconciliation).balance, 10817);
  rows[10][1] = 'invalid';
  assert.deepEqual(parse().invalidDates, [11]);
  rows[9][2] = '';
  assert.ok(parse().error);
});

test('Arabic ledger can start after a numeric balance without renumbering source rows', () => {
  const rows = [[], [], ['', 'التاريخ ', 'الرصيد ', 'المبلغ المدفوع ', ' المبلغ المستلم ', 'الوصف '],
    ['', '', 123.45, '', 123.45, 'Historical'],
    ['', '28.09.2026', 143.45, '', 20, 'Deposit'],
    ['', '29.09.2026', 140.45, 3, '', 'Taxi'],
    ['', '', 140.45, '', '', 'الرصيد']];
  const result = rowsToEntries(rows, { firstRow: '5' });
  assert.equal(result.opening, 12345);
  assert.deepEqual(result.entries.map(e => [e.kind, e.amount, e.createdAt]), [['in', 2000, 4], ['out', 300, 5]]);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(rowsToEntries(rows).invalidDates, [4]);
  rows[3][2] = '';
  assert.ok(rowsToEntries(rows, { firstRow: 5 }).error);
});

test('a missing date does not block other rows or remove a previously imported payment', () => {
  const rows = [['Date', 'Description', 'Cash in', 'Cash out'],
    ['29/12/2026', 'Fare', '', 23], ['29/12/2026', 'Deposit', 100]];
  const previous = rowsToEntries(rows).entries;
  rows[1][0] = '';
  rows.push(['29/12/2026', 'Fuel', '', 50]);
  const partial = rowsToEntries(rows);
  assert.deepEqual(partial.invalidDates, [2]);
  assert.equal(retainIncompleteRows(partial, []).length, 2);
  const kept = retainIncompleteRows(partial, previous);
  assert.deepEqual(diffEntries(previous, kept).map(c => c.action), ['add']);
  rows[1][0] = '29/12/2026';
  const fixed = rowsToEntries(rows);
  assert.deepEqual(fixed.skipped, []);
  assert.equal(retainIncompleteRows(fixed, kept).length, 3);
  assert.deepEqual(diffEntries(kept, fixed.entries), []);
});

test('parses sheet links', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
  assert.deepEqual(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=42`), { id, gid: '42' });
  assert.equal(parseSheetUrl('https://example.com/spreadsheets/d/' + id), null);
});

test('parses dates', () => {
  assert.equal(parseSheetDate('05/12/2026'), '2026-12-05');
  assert.equal(parseSheetDate('12/05/2026', true), '2026-12-05');
  assert.equal(parseSheetDate('2026-12-05'), '2026-12-05');
  assert.equal(parseSheetDate(46361), '2026-12-05');
});

test('converts rows into entries', () => {
  const rows = parseCsv('التاريخ,الوصف,مدين (مستلم),دائن (مدفوع),الرصيد\n,رصيد أول المدة,,,500\n01/12/2026,"عهدة, أولى","1,000.00",,1500\n02/12/2026,وقود,,250,1250\nxx,خطأ,,10,\n,الإجمالي,1000,250,1250\n');
  const { entries, skipped, opening } = rowsToEntries(rows);
  assert.equal(opening, 50000);
  assert.deepEqual(entries.map((e) => [e.kind, e.amount, e.description]), [['in', 100000, 'عهدة, أولى'], ['out', 25000, 'وقود']]);
  assert.deepEqual(skipped, [5]);

  const changed = rowsToEntries(parseCsv('التاريخ,الوصف,مدين,دائن\n\n01/12/2026,"عهدة, أولى",1000,\n02/12/2026,وقود,,300\n03/12/2026,جديد,,5\n')).entries;
  assert.deepEqual(diffEntries(entries, changed).map((c) => c.action), ['edit', 'add']);
});

test('supports amount and type columns', () => {
  const { entries } = rowsToEntries([['Date', 'Description', 'Type', 'Amount'], ['2026-12-01', 'x', 'expense', 20]]);
  assert.equal(entries[0].kind, 'out');
  assert.ok(rowsToEntries([['a', 'b']]).error);
});
