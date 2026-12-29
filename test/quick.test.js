import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { rowsToEntries } from '../lib/sheet.js';

const ctx = vm.createContext({
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  SpreadsheetApp: { flush() {} },
  Utilities: { formatDate: () => '2026-12-29' },
});
vm.runInContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8'), ctx);
const parse = (...cells) => ctx.parseQuickEntry(cells, '2026-12-29');

test('Arabic B–F ledger preserves the balance column and maps Quick Entry to paid and received', () => {
  const rows = [['', 'التاريخ ', 'الرصيد ', 'المبلغ المدفوع ', ' المبلغ المستلم ', 'الوصف '],
    ['', '', 400, 20, '', 'Fare']];
  const ledger = {
    getDataRange: () => ({ getValues: () => rows }),
    appendRow: row => rows.push(Array.from(row)),
    getLastRow: () => rows.length,
    getRange: (r, c) => ({
      getDisplayValues: () => rows, getValues: () => rows.slice(r - 1),
      isBlank: () => rows[r - 1][c - 1] === '', getFormula: () => '', getNote: () => 'note',
      setValue: value => { rows[r - 1][c - 1] = value; },
    }),
  };
  const event = { source: { getSpreadsheetTimeZone: () => 'Asia/Dubai' },
    range: { getRow: () => 2, getLastRow: () => 2, getColumn: () => 4, getLastColumn: () => 4 } };
  ctx.dateLedgerEdit(event, ledger);
  assert.deepEqual(rows[1], ['', '2026-12-29', 400, 20, '', 'Fare']);
  const post = text => ctx.processQuickEdit(event, {
    getLastRow: () => 2, getRange: () => ({
      getDisplayValues: () => [[text, '', '', '', '', '']], setValues() {}, setBackground() {},
    }),
  }, ledger);
  assert.equal(post('Paid 20 Fare'), false);
  assert.equal(post('Received 100 cash'), true);
  assert.equal(post('Paid 30 petrol'), true);
  assert.deepEqual(rows[2], ['', '2026-12-29', '', '', 100, 'cash']);
  assert.deepEqual(rows[3], ['', '2026-12-29', '', 30, '', 'petrol']);
  assert.deepEqual(rowsToEntries(rows).entries.map(e => e.kind), ['out', 'in', 'out']);
});

test('direct ledger edits stamp only complete undated rows and respect existing dates and formulas', () => {
  const rows = [
    ['A','B','C','D','E'], ['التاريخ','الوصف','مدين (مستلم)','دائن (مدفوع)','للعلم فقط'],
    ['', 'Historical', 12], ['', 'Petrol', '', 50], ['', 'Cash', '١٠٠ درهم'],
    ['2026-01-01', 'Old', 10], ['', 'Formula', 20], ['', 'Total', 180],
    ['', 'Unfinished'], ['bad date', 'Test', 12],
  ];
  const tab = {
    getLastRow: () => rows.length,
    getRange: (r, c, count) => ({
      getDisplayValues: () => rows.slice(r-1, r-1+count),
      getValues: () => rows.slice(r-1, r-1+count),
      isBlank: () => !rows[r-1][0], getFormula: () => r === 7 ? '=IF(...)' : '',
      setValue: v => { rows[r-1][0] = v; }, getNote: () => '', setNote() {},
    }),
  };
  const edit = col => ctx.dateLedgerEdit({
    source: { getSpreadsheetTimeZone: () => 'Asia/Dubai' },
    range: { getColumn: () => col, getLastColumn: () => col, getRow: () => 4, getLastRow: () => rows.length },
  }, tab);
  edit(1);
  assert.equal(rows[3][0], '');
  edit(2);
  assert.deepEqual(rows.slice(2).map(row => row[0]),
    ['', '2026-12-29', '2026-12-29', '2026-01-01', '', '', '', 'bad date']);
  assert.equal(rowsToEntries(rows.slice(0, 6)).entries.length, 3);
});

test('recognizes single-cell Arabic and English and out-of-order fields', () => {
  assert.deepEqual({ ...parse('Paid 250 for petrol') }, {
    date: '2026-12-29', inferred: true, description: 'petrol', kind: 'out', amount: 250,
  });
  assert.equal(parse('دفعت ٢٠٠ للبنزين').kind, 'out');
  assert.equal(parse('استلمت ٣٠٠٠ درهم').amount, 3000);
  assert.equal(parse('استلمت ٣٬٠٠٠٫٥٠ درهم نقداً').amount, 3000.5);
  assert.deepEqual({ ...parse('Petrol', 'AED 1,250.25', '28/12/2026', 'Paid') }, {
    date: '2026-12-28', inferred: false, description: 'Petrol', kind: 'out', amount: 1250.25,
  });
  assert.equal(parse('Received 5000 cash').kind, 'in');
});

test('holds ambiguous, incomplete and unsafe input for review', () => {
  for (const line of ['Lunch 150', 'paid fuel', 'paid 10 and 15 fuel', 'paid 100 received cash',
    '31/02/2026 paid 20 fuel', 'paid 1,25 fuel', 'paid -50 fuel', 'not paid 25 fuel',
    'paid 50 USD rent', 'Paid 0 lunch', 'paid 50 =SUM(A1)', 'paid 50 opening balance']) {
    assert.ok(parse(line).error, line);
  }
  assert.equal(parse(''), null);
});

test('pasted rows append once and edited posted rows cannot double charge', () => {
  const rows = [['A','B','C','D','E'], ['التاريخ','الوصف','مدين (مستلم)','دائن (مدفوع)','للعلم فقط']];
  const ledger = { getDataRange: () => ({ getValues: () => rows }), appendRow: row => rows.push(row) };
  const raw = [['Paid 100 petrol'], ['Petrol','100','paid'], ['Lunch 10'], ['Received 500 cash']];
  const data = raw.map(row => [...row, ...Array(11 - row.length).fill('')]);
  const input = { getLastRow: () => 5, getRange(r, c) {
    const row = data[r-2];
    return {
      getDisplayValues: () => [row], setBackground() {},
      setValues: ([values]) => row.splice(c-1, values.length, ...values),
      setValue: v => { row[c-1] = v; },
    };
  }};
  const event = { source: { getSpreadsheetTimeZone: () => 'Asia/Dubai' },
    range: { getRow: () => 2, getColumn: () => 1, getLastRow: () => 5 } };
  const process = () => ctx.processQuickEdit(event, input, ledger);
  assert.equal(process(), true);
  assert.match(data[1][5], /duplicate/);
  assert.match(data[2][5], /Specify/);
  assert.equal(process(), false);
  data[0][0] = 'Paid 300 petrol';
  data[2][0] = 'Paid 10 lunch';
  assert.equal(process(), true);
  assert.deepEqual(rowsToEntries(rows).entries.map(e => [e.kind, e.amount]),
    [['out',10000], ['in',50000], ['out',1000]]);
  assert.throws(() => ctx.quickHeader([['Date','Description','Paid','Received']]));
});
