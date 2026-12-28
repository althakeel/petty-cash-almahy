function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ status: "success", message: "Almahy Petty Cash API is running" });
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
