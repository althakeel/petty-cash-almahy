function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ status: "success", message: "Almahy Petty Cash API is running" });
}

// Run in the existing project so the deployed reader keeps its URL and secret.
function connectAlmahyLedger() {
  configureAlmahyLedger_(true);
}

function connectAlmahyReadOnly() {
  configureAlmahyLedger_(false);
}

function configureAlmahyLedger_(enableEdits) {
  const id = "17b11uxEU_RRSr01oUdgq3HinADtQ3BtjfS-lQT2kZ-8";
  const gid = 1870433797;
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("GOOGLE_APPS_SCRIPT_SECRET")) throw new Error("Missing sync secret");
  const book = SpreadsheetApp.openById(id);
  const ledger = book.getSheets().find(s => s.getSheetId() === gid);
  if (!ledger) throw new Error("Ledger tab missing");
  quickHeader(ledger.getRange(1, 1, 15, 6).getDisplayValues());
  const url = "https://docs.google.com/spreadsheets/d/" + id + "/edit?gid=" + gid;
  const previous = props.getProperty("GOOGLE_SHEET_URL");
  if (!enableEdits) {
    props.setProperties({ GOOGLE_SHEET_URL: url, LEDGER_READ_ONLY: "true" });
    return;
  }
  const quick = book.getSheetByName("Quick Entry");
  if (quick && (!previous || !previous.includes("/d/" + id + "/") ||
      props.getProperty("QUICK_ENTRY_GID") !== String(quick.getSheetId()))) {
    throw new Error("Review the existing Quick Entry tab before switching");
  }
  props.setProperty("GOOGLE_SHEET_URL", url);
  try {
    setupQuickEntry();
    props.deleteProperty("LEDGER_READ_ONLY");
  } catch (error) {
    if (previous) {
      props.setProperty("GOOGLE_SHEET_URL", previous);
      installLedgerSync();
    } else {
      props.deleteProperty("GOOGLE_SHEET_URL");
    }
    throw error;
  }
}

// First-time setup uses connectAlmahyLedger. This function reinstalls the trigger.
function installLedgerSync() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("GOOGLE_SHEET_URL");
  if (!url) return connectAlmahyLedger();
  const match = url.match(/\/spreadsheets\/d\/([\w-]+)/);
  if (!match) throw new Error("Invalid GOOGLE_SHEET_URL. Run connectAlmahyLedger.");
  const id = match[1];
  if (!props.getProperty("GOOGLE_APPS_SCRIPT_SECRET")) throw new Error("Missing sync secret");
  const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "notifyLedger");
  ScriptApp.newTrigger("notifyLedger").forSpreadsheet(id).onEdit().create();
  old.forEach(t => ScriptApp.deleteTrigger(t));
}

function notifyLedger(e) {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("GOOGLE_SHEET_URL");
  if (!url || props.getProperty("LEDGER_READ_ONLY") === "true") return;
  const gid = (url.match(/[?#&]gid=(\d+)/) || [])[1];
  if (e.source.getId() !== url.match(/\/spreadsheets\/d\/([\w-]+)/)[1]) return;
  const tabId = gid || String(e.source.getSheets()[0].getSheetId());
  const edited = e.range.getSheet();
  if (String(edited.getSheetId()) !== tabId) {
    if (String(edited.getSheetId()) !== props.getProperty("QUICK_ENTRY_GID")) return;
    const ledger = e.source.getSheets().find(s => String(s.getSheetId()) === tabId);
    if (!ledger || !processQuickEdit(e, edited, ledger)) return;
  } else {
    dateLedgerEdit(e, edited);
  }
  const response = UrlFetchApp.fetch("https://petty-cash-almahy.vercel.app/api/sheet/changed", {
    method: "post", followRedirects: false, muteHttpExceptions: true,
    headers: { "X-Sheet-Secret": props.getProperty("GOOGLE_APPS_SCRIPT_SECRET") },
    contentType: "application/json", payload: "{}"
  });
  if (response.getResponseCode() !== 200) throw new Error("Ledger sync HTTP " + response.getResponseCode());
}

// Stamp the edited ledger rows once, before the app reads them. Never backfill
// unrelated historical rows, replace a date formula, or undo a date-only edit.
function dateLedgerEdit(e, tab) {
  if (e.range.getLastColumn() < 2 || e.range.getColumn() > 6) return;
  const last = Math.min(e.range.getLastRow(), tab.getLastRow());
  if (last < 2) return;
  const headers = tab.getRange(1, 1, Math.min(last, 15), 6).getDisplayValues();
  let header;
  try { header = quickHeader(headers); } catch { return; } // Custom layouts still sync.
  const layout = ledgerColumns(headers[header]);
  if (![layout.desc, layout.paid, layout.received, layout.memo].some(i =>
    i != null && e.range.getColumn() <= i + 1 && e.range.getLastColumn() >= i + 1)) return;
  const first = Math.max(header + 2, e.range.getRow());
  if (first > last) return;
  const day = Utilities.formatDate(new Date(), e.source.getSpreadsheetTimeZone(), "yyyy-MM-dd");
  const rows = tab.getRange(first, 1, last - first + 1, layout.width).getValues();
  let changed = false;
  rows.forEach((row, offset) => {
    if (row[layout.date] !== "") return;
    const desc = String(row[layout.desc]).trim();
    if (!desc || /^(?:total|opening|closing balance|الإجمالي|الاجمالي|إجمالي|اجمالي|مجموع|المجموع|رصيد|الرصيد)/i.test(desc)) return;
    const hasAmount = [layout.received, layout.paid, layout.memo].some(i => {
      const value = row[i];
      const amount = quickDigits(value).replace(/AED|DHS?|درهم|د\.إ|[,\s]/gi, "");
      return /^-?\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) !== 0;
    });
    if (!hasAmount) return;
    const cell = tab.getRange(first + offset, layout.date + 1);
    if (!cell.isBlank() || cell.getFormula()) return;
    cell.setValue(day);
    if (!cell.getNote()) cell.setNote("Automatic entry date · تاريخ الإدخال التلقائي");
    changed = true;
  });
  if (changed) SpreadsheetApp.flush();
}

// Run once in the editor. The existing notifyLedger trigger handles both tabs.
function setupQuickEntry() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("GOOGLE_SHEET_URL");
  const book = SpreadsheetApp.openById(url.match(/\/spreadsheets\/d\/([\w-]+)/)[1]);
  const gid = (url.match(/[?#&]gid=(\d+)/) || [])[1];
  const ledger = gid ? book.getSheets().find(s => String(s.getSheetId()) === gid) : book.getSheets()[0];
  if (!ledger || ledger.getName() === "Quick Entry") throw new Error("Check GOOGLE_SHEET_URL");
  quickHeader(ledger.getDataRange().getValues());
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === "notifyLedger" &&
      t.getTriggerSourceId() === book.getId())) installLedgerSync();
  const existing = book.getSheetByName("Quick Entry");
  if (existing) {
    if (props.getProperty("QUICK_ENTRY_GID") === String(existing.getSheetId())) return;
    throw new Error("Quick Entry already exists. Rename that tab first to keep its data.");
  }
  const input = book.insertSheet("Quick Entry", book.getNumSheets());
  input.setTabColor("#0d9488").setFrozenRows(1);
  input.getRange("A1:K1").setValues([[
    "Quick Entry · إدخال سريع", "2", "3", "4", "5", "Status · الحالة",
    "Date · التاريخ", "Description · الوصف", "Received · مستلم", "Paid · مدفوع", "Entry date"
  ]]).setBackground("#087c73").setFontColor("#ffffff").setFontWeight("bold");
  input.setColumnWidth(1, 260).setColumnWidths(2, 4, 115).setColumnWidth(6, 320)
    .setColumnWidth(7, 130).setColumnWidth(8, 230).setColumnWidths(9, 2, 150);
  input.getRange("A2:E").setNumberFormat("@").setBackground("#f2fbf8");
  input.getRange("F2:J").setWrap(true);
  input.getRange("G2:G").setNumberFormat("@");
  input.getRange("I2:J").setNumberFormat("#,##0.00");
  input.getRange("K2:K").setNumberFormat("@");
  input.hideColumns(11);
  input.getRange("A1").setNote("One transaction per row, A–E in any order. Paid 250 for petrol / دفعت ٢٥٠ للبنزين. Edit posted transactions in the main ledger.");
  input.getRange("F1:K").protect().setWarningOnly(true);
  props.setProperty("QUICK_ENTRY_GID", String(input.getSheetId()));
}

function ledgerColumns(row) {
  const h = row.map(v => String(v).trim().toLowerCase());
  if (h[1] === "التاريخ" && h[2] === "الرصيد" && h[3] === "المبلغ المدفوع"
    && h[4] === "المبلغ المستلم" && h[5] === "الوصف") {
    return { date: 1, desc: 5, received: 4, paid: 3, width: 6 };
  }
  if (/^(التاريخ|تاريخ|date)$/.test(h[0]) && /^(الوصف|البيان|description)$/.test(h[1])
      && /^(مدين|مستلم|received|cash in|debit)(\s|$)/.test(h[2])
      && /^(دائن|مدفوع|paid|cash out|credit)(\s|$)/.test(h[3])) {
    return { date: 0, desc: 1, received: 2, paid: 3, memo: 4, width: 5 };
  }
  return null;
}

function quickHeader(rows) {
  const index = rows.slice(0, 15).findIndex(ledgerColumns);
  if (index < 0) throw new Error("Unrecognized ledger headings");
  return index;
}

function quickDigits(text) {
  return String(text).replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15))
    .replace(/٫/g, ".").replace(/٬/g, ",").replace(/[\u200e\u200f]/g, "").trim();
}

function quickDate(text) {
  const parts = text.split(/[-/.]/);
  if (parts[0].length !== 4) parts.reverse();
  const iso = parts.map(p => p.padStart(2, "0")).join("-");
  const d = new Date(iso + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : "";
}

function parseQuickEntry(cells, today) {
  const fields = cells.map(quickDigits).filter(Boolean);
  if (!fields.length) return null;
  const dates = [];
  let text = fields.join(" ").replace(/\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\b/g, value => {
    dates.push(quickDate(value));
    return " ";
  });
  const result = { date: dates[0] || today, inferred: !dates.length };
  if (dates.length > 1 || (dates.length && !dates[0])) return { error: "Check date · راجع التاريخ" };
  if (/\b(?:usd|eur|gbp|sar|inr)\b|[$€£₹%]|ريال|دولار|[=<>]|\d\s*[/:-]\s*\d/i.test(text)) {
    return { error: "Check entry and currency · راجع البيانات والعملة" };
  }
  text = text.replace(/AED|DHS?\b|درهم|د\.إ\.?/gi, " ");
  const numbers = text.match(/[+-]?(?:\d[\d,.]*|\.\d+)/g) || [];
  if (numbers.length !== 1) return { error: numbers.length ? "Multiple amounts · أكثر من مبلغ" : "Missing amount · أدخل المبلغ" };
  const raw = numbers[0];
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw) || /[-−(]\s*\d|[#]\s*\d|[a-z]\d|\d[a-z]/i.test(text)) {
    return { error: "Check amount · راجع المبلغ" };
  }
  result.amount = Number(raw.replace(/,/g, ""));
  if (!(result.amount > 0 && result.amount <= 1e11)) return { error: "Check amount · راجع المبلغ" };
  const words = text.replace(raw, " ").replace(/[،,;:]/g, " ").split(/\s+/).filter(Boolean);
  const receive = /^(received|income|مستلم|استلمت|استلام|قبضت|قبض|مدين|وارد)$/i;
  const pay = /^(paid|spent|expense|مدفوع|دفعت|دفع|صرفت|مصروف|دائن|صادر)$/i;
  const incoming = words.some(w => receive.test(w));
  const outgoing = words.some(w => pay.test(w));
  if (incoming === outgoing || /\b(not|never|unpaid|pending|due|cancelled|refund|to pay)\b|(?:^|\s)(لم|لن|لا|غير|ملغي|مرتجع)(?:\s|$)/i.test(text)) {
    return { error: "Specify Paid or Received · حدد مدفوع أو مستلم" };
  }
  result.kind = incoming ? "in" : "out";
  const desc = words.filter(w => !receive.test(w) && !pay.test(w)).join(" ").replace(/^for\s+/i, "")
    || (fields.length === 1 ? words.join(" ") : "");
  if (!desc || desc.length > 400 || /^[=+@-]|^(?:total|opening|closing balance|اجمالي|إجمالي|الاجمالي|الإجمالي|المجموع|مجموع|رصيد|الرصيد)/i.test(desc)) {
    return { error: "Check description · راجع الوصف" };
  }
  result.description = desc;
  return result;
}

function quickDuplicate(rows, item, zone) {
  const norm = v => quickDigits(v).toLowerCase().replace(/\s+/g, " ");
  return rows.some(row => {
    const date = row[0] instanceof Date ? Utilities.formatDate(row[0], zone, "yyyy-MM-dd") : quickDate(quickDigits(row[0]));
    const amount = Number(quickDigits(row[item.kind === "in" ? 2 : 3]).replace(/,/g, ""));
    return date === item.date && amount === item.amount && norm(row[1]) === norm(item.description);
  });
}

function processQuickEdit(e, input, ledger) {
  const first = Math.max(2, e.range.getRow());
  if (e.range.getColumn() > 5 || first > e.range.getLastRow()) return false;
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const zone = e.source.getSpreadsheetTimeZone();
    const today = Utilities.formatDate(new Date(), zone, "yyyy-MM-dd");
    const rows = ledger.getDataRange().getValues();
    const header = quickHeader(rows);
    const layout = ledgerColumns(rows[header]);
    const order = [layout.date, layout.desc, layout.received, layout.paid];
    const existing = rows.slice(header + 1).map(row => order.map(i => row[i]));
    let changed = false;
    const last = Math.min(e.range.getLastRow(), input.getLastRow());
    for (let r = first; r <= last; r++) {
      const data = input.getRange(r, 1, 1, 11).getDisplayValues()[0];
      const status = input.getRange(r, 6);
      if (data[5].startsWith("Posted")) {
        status.setValue("Posted · Edit in main ledger / عدّل في الدفتر الرئيسي");
        continue;
      }
      const output = input.getRange(r, 6, 1, 6);
      const day = data[10] || today;
      const item = parseQuickEntry(data.slice(0, 5), day);
      if (!item) { output.clearContent(); status.setBackground(null); continue; }
      if (item.error) {
        output.setValues([[item.error, "", "", "", "", day]]);
        status.setBackground("#ffe7e0");
        continue;
      }
      const entry = [item.date, item.description, item.kind === "in" ? item.amount : "", item.kind === "out" ? item.amount : ""];
      if (quickDuplicate(existing, item, zone)) {
        output.setValues([["Possible duplicate · مكرر محتمل", ...entry, day]]);
        status.setBackground("#fff1c7");
        continue;
      }
      const target = Array(Math.max(...order) + 1).fill("");
      order.forEach((column, i) => { target[column] = entry[i]; });
      ledger.appendRow(target);
      existing.push(entry);
      changed = true;
      const message = item.inferred ? "Posted · Date inferred / تم استخدام تاريخ الإدخال" : "Posted · تم التسجيل";
      output.setValues([[message, ...entry, day]]);
      status.setBackground("#dcf7ea");
    }
    return changed;
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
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
