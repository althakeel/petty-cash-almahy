// Standalone project. Enable the Drive API v3 service before running setupExcelSync.
function setupExcelSync() {
  syncExcel_(true);
  const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'syncExcel');
  ScriptApp.newTrigger('syncExcel').timeBased().everyMinutes(5).create();
  old.forEach(t => ScriptApp.deleteTrigger(t));
}

function syncExcel() {
  syncExcel_(false);
}

function syncExcel_(force) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('GOOGLE_APPS_SCRIPT_SECRET');
    if (!secret) throw Error('Set GOOGLE_APPS_SCRIPT_SECRET in Script Properties.');
    const id = '1MAblXDBm7z17u5E1hVdAMSA4mhAFU8ws';
    const gid = '1870433797';
    const source = DriveApp.getFileById(id);
    const tabName = props.getProperty('EXCEL_TAB_NAME');
    const version = JSON.stringify([id, source.getLastUpdated().getTime(), tabName]);
    if (!force && version === props.getProperty('SYNCED_VERSION')) return;
    const copy = Drive.Files.create({
      name: 'Temporary ledger import',
      mimeType: 'application/vnd.google-apps.spreadsheet'
    }, source.getBlob(), { fields: 'id' });
    let rows;
    try {
      const book = SpreadsheetApp.openById(copy.id);
      const tabs = book.getSheets();
      const tab = tabName ? book.getSheetByName(tabName) : tabs.length === 1 && tabs[0];
      if (!tab) throw Error('Set EXCEL_TAB_NAME to the exact ledger tab title in Script Properties and rerun setupExcelSync.');
      const zone = book.getSpreadsheetTimeZone();
      rows = tab.getDataRange().getValues().map(row => row.map(cell =>
        cell instanceof Date ? Utilities.formatDate(cell, zone, 'yyyy-MM-dd') : cell));
    } finally {
      Drive.Files.remove(copy.id);
    }
    const response = UrlFetchApp.fetch('https://petty-cash-almahy.vercel.app/api/sheet/changed', {
      method: 'post', followRedirects: false, muteHttpExceptions: true,
      headers: { 'X-Sheet-Secret': secret }, contentType: 'application/json',
      payload: JSON.stringify({ id, gid, rows })
    });
    if (response.getResponseCode() !== 200 || !JSON.parse(response.getContentText()).ok) {
      throw Error('Excel sync failed. HTTP ' + response.getResponseCode() + ' ' + response.getContentText().slice(0, 200));
    }
    props.setProperty('SYNCED_VERSION', version);
  } finally {
    lock.releaseLock();
  }
}
