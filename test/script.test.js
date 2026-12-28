import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fetchSheetRows, SheetError } from '../lib/google.js';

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
