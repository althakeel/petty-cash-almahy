function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ status: "success", message: "Almahy Petty Cash API is running" });
}

// Run once from the Apps Script editor, and again after switching workbooks.
function installLedgerSync() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty("GOOGLE_SHEET_URL").match(/\/spreadsheets\/d\/([\w-]+)/)[1];
  if (!props.getProperty("GOOGLE_APPS_SCRIPT_SECRET")) throw new Error("Missing sync secret");
  const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "notifyLedger");
  ScriptApp.newTrigger("notifyLedger").forSpreadsheet(id).onEdit().create();
  old.forEach(t => ScriptApp.deleteTrigger(t));
}

function notifyLedger(e) {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("GOOGLE_SHEET_URL");
  const gid = (url.match(/[?#&]gid=(\d+)/) || [])[1];
  if (e.source.getId() !== url.match(/\/spreadsheets\/d\/([\w-]+)/)[1]) return;
  const tabId = gid || String(e.source.getSheets()[0].getSheetId());
  if (String(e.range.getSheet().getSheetId()) !== tabId) return;
  const response = UrlFetchApp.fetch("https://petty-cash-almahy.vercel.app/api/sheet/changed", {
    method: "post", followRedirects: false, muteHttpExceptions: true,
    headers: { "X-Sheet-Secret": props.getProperty("GOOGLE_APPS_SCRIPT_SECRET") },
    contentType: "application/json", payload: "{}"
  });
  if (response.getResponseCode() !== 200) throw new Error("Ledger sync HTTP " + response.getResponseCode());
}

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty("GOOGLE_APPS_SCRIPT_SECRET");
    const input = JSON.parse(e.postData.contents);
    if (!secret || input.secret !== secret) return jsonResponse({status: "denied"});
    const url = props.getProperty("GOOGLE_SHEET_URL");
    const id = url.match(/\/spreadsheets\/d\/([\w-]+)/)[1];
    const gid = (url.match(/[?#&]gid=(\d+)/) || [])[1] || "";
    if (input.id !== id || input.gid !== gid) return jsonResponse({status: "mismatch"});
    const book = SpreadsheetApp.openById(id);
    const tab = gid ? book.getSheets().find(s => String(s.getSheetId()) === gid) : book.getSheets()[0];
    const zone = book.getSpreadsheetTimeZone();
    const rows = tab.getDataRange().getValues().map(row => row.map(cell =>
      cell instanceof Date ? Utilities.formatDate(cell, zone, "yyyy-MM-dd") : cell));
    return jsonResponse({status: "success", rows});
  } catch (err) {
    return jsonResponse({status: "error"});
  }
}
