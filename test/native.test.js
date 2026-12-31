import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('native sheet sends only the selected tab, retries errors and skips unchanged values', () => {
  const props = { GOOGLE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/newbook/edit#gid=0', GOOGLE_APPS_SCRIPT_SECRET: 'mock' };
  let status = 503, calls = 0, amount = 10;
  const ctx = vm.createContext({
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k], setProperty: (k,v) => { props[k] = v; }
    }) },
    SpreadsheetApp: { openById: () => ({
      getSheets: () => [{ getSheetId: () => 1 }, { getSheetId: () => 0, getDataRange: () => ({ getValues: () => [[amount]] }) }],
      getSpreadsheetTimeZone() {}
    }) },
    Utilities: { base64Encode: v => v, computeDigest: (_,v) => v, DigestAlgorithm: {}, Charset: {} },
    UrlFetchApp: { fetch(url, options) {
      calls++;
      assert.deepEqual(JSON.parse(options.payload), { id: 'newbook', gid: '0', rows: [[amount]] });
      return { getResponseCode: () => status, getContentText: () => '{"ok":true}' };
    } }
  });
  vm.runInContext(readFileSync(new URL('../SheetSync.gs', import.meta.url), 'utf8'), ctx);
  assert.throws(() => ctx.syncSheet(), /503/);
  status = 200;
  ctx.syncSheet();
  ctx.syncSheet();
  assert.equal(calls, 2);
  amount++;
  ctx.syncSheet();
  assert.equal(calls, 3);
});

test('CEO push uses the requested tab even with the previous sheet URL configured', async (t) => {
  const { scriptSheetUrl } = await import('../lib/google.js');
  const { dashboardSheetUrl, parseSheetUrl, almahySheet, isCeoSheet } = await import('../lib/sheet.js');
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original, GOOGLE_SHEET_MODE: 'sheet-push', GOOGLE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/1MAblXDBm7z17u5E1hVdAMSA4mhAFU8ws/edit?gid=1870433797' };
  const target = parseSheetUrl('https://docs.google.com/spreadsheets/d/1udb7tTOl1RUldVq_70dpCdiWW3LbhF-DJ8p9C8rPfFk/edit?gid=1870433797#gid=1870433797');
  assert.equal(dashboardSheetUrl(parseSheetUrl(process.env.GOOGLE_SHEET_URL)), 'https://docs.google.com/spreadsheets/d/1udb7tTOl1RUldVq_70dpCdiWW3LbhF-DJ8p9C8rPfFk/edit?gid=1870433797#gid=1870433797');
  assert.deepEqual(parseSheetUrl(scriptSheetUrl()), target);
  assert.ok(almahySheet(target));
  assert.equal(isCeoSheet({ ...target, gid: '0' }), false);
  assert.equal(isCeoSheet(parseSheetUrl(process.env.GOOGLE_SHEET_URL)), false);
});
