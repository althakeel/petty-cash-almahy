import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { almahySheet } from '../lib/sheet.js';

test('Excel sync cleans up temporary files, retries failure and skips unchanged versions', () => {
  const props = { GOOGLE_APPS_SCRIPT_SECRET: 'mock' };
  const removed = [];
  let status = 503;
  const tab = { getDataRange: () => ({ getValues: () => [['Date']] }) };
  const ctx = vm.createContext({
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k], setProperty: (k,v) => { props[k] = v; }
    }) },
    DriveApp: { getFileById: () => ({ getLastUpdated: () => new Date(1), getBlob() {} }) },
    Drive: { Files: { create: () => ({ id: 'temp' }), remove: id => removed.push(id) } },
    SpreadsheetApp: { openById: () => ({
      getSheets: () => [tab, tab], getSheetByName: n => n === 'ledger' && tab, getSpreadsheetTimeZone() {}
    }) },
    UrlFetchApp: { fetch(url, options) {
      assert.ok(almahySheet(JSON.parse(options.payload)));
      assert.equal(options.headers['X-Sheet-Secret'], 'mock');
      return { getResponseCode: () => status, getContentText: () => '{"ok":true}' };
    } }
  });
  vm.runInContext(readFileSync(new URL('../ExcelSync.gs', import.meta.url), 'utf8'), ctx);
  assert.throws(() => ctx.syncExcel(), /EXCEL_TAB_NAME/);
  props.EXCEL_TAB_NAME = 'ledger';
  assert.throws(() => ctx.syncExcel(), /503/);
  assert.equal(props.SYNCED_VERSION, undefined);
  status = 200;
  ctx.syncExcel();
  ctx.syncExcel();
  assert.deepEqual(removed, ['temp','temp','temp']);
});
