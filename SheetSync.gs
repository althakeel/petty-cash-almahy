// Standalone Apps Script. No advanced services or web deployment required.
function setupSheetSync() {
  sendSheet_(true);
  const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'syncSheet');
  ScriptApp.newTrigger('syncSheet').timeBased().everyMinutes(1).create();
  old.forEach(t => ScriptApp.deleteTrigger(t));
}

function syncSheet() {
  sendSheet_(false);
}

function sendSheet_(force) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty('GOOGLE_APPS_SCRIPT_SECRET');
    const url = props.getProperty('GOOGLE_SHEET_URL') || '';
    const id = (url.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/) || [])[1];
    const gid = (url.match(/[?#&]gid=(\d+)/) || [])[1];
    if (!secret || !id || !gid) throw Error('Set GOOGLE_APPS_SCRIPT_SECRET and GOOGLE_SHEET_URL including gid in Script Properties.');
    const book = SpreadsheetApp.openById(id);
    const tab = book.getSheets().find(s => String(s.getSheetId()) === gid);
    if (!tab) throw Error('Ledger tab missing. Check the new Google Sheet URL.');
    const zone = book.getSpreadsheetTimeZone();
    const rows = tab.getDataRange().getValues().map(row => row.map(cell =>
      cell instanceof Date ? Utilities.formatDate(cell, zone, 'yyyy-MM-dd') : cell));
    const payload = JSON.stringify({ id, gid, rows });
    const digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload, Utilities.Charset.UTF_8));
    if (!force && digest === props.getProperty('SHEET_DIGEST')) return;
    const response = UrlFetchApp.fetch('https://petty-cash-almahy.vercel.app/api/sheet/changed', {
      method: 'post', followRedirects: false, muteHttpExceptions: true,
      headers: { 'X-Sheet-Secret': secret }, contentType: 'application/json', payload
    });
    if (response.getResponseCode() !== 200 || !JSON.parse(response.getContentText()).ok) {
      throw Error('Sheet sync failed. HTTP ' + response.getResponseCode() + ' ' + response.getContentText().slice(0, 200));
    }
    props.setProperty('SHEET_DIGEST', digest);
  } finally {
    lock.releaseLock();
  }
}
