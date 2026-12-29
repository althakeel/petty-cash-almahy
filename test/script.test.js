import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fetchSheetRows, SheetError } from '../lib/google.js';

test('read-only setup validates headers and ignores edits without creating a tab or trigger', () => {
  const values = { GOOGLE_APPS_SCRIPT_SECRET: 'mock' };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => values[key], setProperties: data => Object.assign(values, data),
    }) },
    SpreadsheetApp: { openById: () => ({ getSheets: () => [{
      getSheetId: () => 1870433797,
      getRange: () => ({ getDisplayValues: () => [['Date', 'Description', 'Received', 'Paid']] }),
    }] }) },
  });
  vm.runInContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8'), ctx);
  ctx.connectAlmahyReadOnly();
  assert.match(values.GOOGLE_SHEET_URL, /gid=1870433797$/);
  ctx.notifyLedger({});
});

test('first trigger installation starts setup and checks the secret before accessing Sheets', () => {
  const install = vm.runInNewContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8') + '\ninstallLedgerSync', {
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
  });
  assert.throws(install, /Missing sync secret/);
});

test('edit trigger sends only a refresh signal for the configured sheet and tab', () => {
  const sent = [];
  const notify = vm.runInNewContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8') + '\nnotifyLedger', {
    PropertiesService: { getScriptProperties: () => ({ getProperty: key =>
      key === 'GOOGLE_SHEET_URL' ? 'https://docs.google.com/spreadsheets/d/test/edit#gid=0' : 'mock' }) },
    UrlFetchApp: { fetch: (url, options) => {
      sent.push({ url, options });
      return { getResponseCode: () => 200 };
    } },
  });
  const edit = (id, gid) => notify({
    source: { getId: () => id }, range: { getSheet: () => ({ getSheetId: () => gid }), getLastColumn: () => 1 },
  });
  edit('other', 0);
  edit('test', 2);
  edit('test', 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].options.payload, '{}');
  assert.equal(sent[0].options.headers['X-Sheet-Secret'], 'mock');
  assert.equal(sent[0].options.followRedirects, false);
});

test('Apps Script only returns the configured tab with the shared secret', async (t) => {
  const id = 'abcdefghijklmnopqrstuv';
  const config = {
    GOOGLE_APPS_SCRIPT_SECRET: 'test-only',
    GOOGLE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/mock/exec',
    GOOGLE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=0',
  };
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(config)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  Object.assign(process.env, config);
  const rows = [['date', 'amount'], ['2026-12-01', 120]];
  const script = vm.runInNewContext(readFileSync(new URL('../Code.gs', import.meta.url), 'utf8') + '\ndoPost', {
    ContentService: { MimeType: {}, createTextOutput: json => ({ setMimeType: () => json }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => config[k] }) },
    SpreadsheetApp: { openById: () => ({
      getSpreadsheetTimeZone: () => 'Asia/Dubai',
      getSheets: () => [{ getSheetId: () => 0, getDataRange: () => ({ getValues: () => rows }) }],
    }) },
  });
  t.mock.method(globalThis, 'fetch', async (_, options) =>
    new Response(script({ postData: { contents: options.body } })));
  const sheet = { id, gid: '0' };
  assert.deepEqual(await fetchSheetRows(sheet), rows);
  await assert.rejects(fetchSheetRows({ id, gid: '1' }), SheetError);
  process.env.GOOGLE_APPS_SCRIPT_SECRET = 'wrong';
  await assert.rejects(fetchSheetRows(sheet), SheetError);
  globalThis.fetch.mock.mockImplementation(async () =>
    new Response('تعذر العثور على دالة النص البرمجي: doPost', { headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(fetchSheetRows(sheet), /doPost/);
});
