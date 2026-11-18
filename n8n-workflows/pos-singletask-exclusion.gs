/**
 * Apps Script web app เขียนแถว exclude ลงชีต Recon-Exclusion ให้ n8n ProActive
 *   - "ProActive - POS SingleTask Check"         -> แท็บ POS-SingleTask (ไม่ต้องส่ง tab)
 *   - "ProActive - POS/NEST StockMovement Check" -> แท็บ SM-NEST vs POS (ส่ง tab: "SM-NEST vs POS")
 *
 * Body: {"key":"SUP-123","tab":"SM-NEST vs POS","rows":[{"nest_ref_no":"RC23-...","comment":"[SUP-123] ..."}]}
 *   ชื่อ field ของแต่ละแถว = ชื่อคอลัมน์ในแถวหัวตาราง (ดู TABS ด้านล่าง)
 *
 * เช็ก RC กับชีต TD TimeSwing Loging (อ่านอย่างเดียว ไม่เขียนอะไร) ให้ StockMovement:
 *   Body: {"key":"timeswing","action":"timeswing","rcs":["RC23-TH007697-037081", ...]}
 *   ตอบ:  {"ok":true,"found":{"RC23-TH007697-037081":["All Items","TimeSwing Log"]}} -- RC ที่ไม่เจอจะไม่อยู่ใน found
 *   เทียบเลข RC แบบตรงตัวทั้งค่า (ตัดช่องว่าง ไม่สนตัวพิมพ์เล็ก/ใหญ่) ในคอลัมน์ตาม TS_TABS เท่านั้น
 *
 * เป็น standalone project ในบัญชีของนัทเอง ไม่ต้องเพิ่ม script ลงในชีต Recon-Exclusion (ชีตของทีม)
 * Apps Script เขียนชีตเองจะไม่ trigger onEdit ของชีต จึงเติม Last Mod By / Last Mod Date ให้ในนี้
 *
 * ตั้งค่าครั้งเดียว:
 *   1. script.google.com > New project > วางโค้ดนี้แทนของเดิม > Save
 *   2. Project Settings (รูปเฟือง) > Script Properties > Add property: SECRET = <รหัสลับที่ตั้งเอง>
 *   3. เลือกฟังก์ชัน authorize ที่แถบด้านบน > Run > Review permissions > Allow (สิทธิ์ Google Sheets)
 *      ต้องรัน authorize ไม่ใช่ doPost เพราะ doPost ที่รันเปล่าๆ จบที่ 'bad json' ก่อนเปิดชีต จึงไม่ขอสิทธิ์
 *      ถ้าข้ามข้อนี้ web app จะตอบ HTML "คุณไม่ได้รับอนุญาตให้เรียกใช้ SpreadsheetApp.openById"
 *   4. Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone > Deploy
 *      > copy "Web app URL" (แก้โค้ดภายหลัง: Manage deployments > แก้ไข > New version จะได้ URL เดิม)
 *   5. ใน n8n node "Write Exclusion Rows": ใส่ URL ที่ copy มา และใช้ credential แบบ Query Auth
 *      Name = secret, Value = SECRET เดียวกับข้อ 2
 *
 * ทดสอบว่า web app พร้อมใช้: curl -L -d '{"key":"probe","rows":[]}' '<Web app URL>'
 *   ต้องได้ {"ok":false,"v":3,"key":"probe","error":"unauthorized"} (อย่าใส่ -X POST เพราะ curl จะ POST ซ้ำหลัง redirect แล้วได้ 405)
 *   ถ้า "v" ไม่ใช่เลขล่าสุด = ยังเป็นโค้ดเวอร์ชันเก่า (ยังไม่ได้ New version) -- StockMovement ต้องการ v3 ขึ้นไป
 *   ถ้าได้ HTML "ไม่พบฟังก์ชันของสคริปต์: doPost" = deploy โค้ดผิดตัว / ยังไม่ได้ New version
 *   ถ้าได้ 401 "ไม่พบเพจ" = Who has access ยังไม่ใช่ Anyone
 */
var VERSION = 3;
var SHEET_ID = '1kDpi-2UyotQj79Vl749XOt78qE2mPe2wtVyRajOoSXA';
var HEADER_ROW = 2; // แถว 1 เป็นชื่อหัวข้อ เช่น "NEST : Recon - POS SingleTask"
var DEFAULT_TAB = 'POS-SingleTask';

// คอลัมน์ของแต่ละแท็บ ตรงกับแถวหัวตาราง (แถว 2) -- Last Mod By / Last Mod Date ต้องเป็น 2 คอลัมน์สุดท้าย script เติมให้เอง
// keyCols = จำนวนคอลัมน์แรกที่ใช้กันแถวซ้ำ (n8n รันซ้ำทุกวันจนกว่าการ์ดจะปิด)
var TABS = {
  'POS-SingleTask': { header: ['store_code', 'instance', 'pre_instance', 'comment', 'Last Mod By', 'Last Mod Date'], keyCols: 3 },
  'SM-NEST vs POS': { header: ['nest_ref_no', 'comment', 'Last Mod By', 'Last Mod Date'], keyCols: 1 }
};

// ชีต TD TimeSwing Loging: แท็บ + ชื่อหัวคอลัมน์เลขใบเสร็จ (หัวตารางอยู่แถว 1) -- หาไม่เจอ = error ไม่เดาคอลัมน์
var TS_SHEET_ID = '1ZYZQUm7jsrA_i_JR2VHJBybGkVYx309OCyHEhhK5Ls0';
var TS_HEADER_ROW = 1;
var TS_TABS = [
  { tab: 'All Items', header: 'เลขที่ใบเสร็จ' },
  { tab: 'TimeSwing Log', header: 'receiptNo' }
];

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, v: VERSION, error: 'bad json' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || e.parameter.secret !== secret) return json_({ ok: false, v: VERSION, key: body.key, error: 'unauthorized' });

  if (body.action === 'timeswing') return lookupTimeSwing_(body);

  var tabName = body.tab || DEFAULT_TAB;
  var reply = function (obj) {
    obj.v = VERSION;
    obj.key = body.key;
    obj.tab = tabName;
    return json_(obj);
  };
  var cfg = TABS[tabName];
  if (!cfg) return reply({ ok: false, error: 'unknown tab: ' + tabName });

  var rows = body.rows || [];
  if (!rows.length) return reply({ ok: true, added: 0, skipped: 0 });

  // field ที่ส่งมาได้ = ทุกคอลัมน์ยกเว้น Last Mod By / Last Mod Date และคอลัมน์ key ต้องมีค่า กันเขียนแถวว่าง
  var fields = cfg.header.slice(0, -2);
  for (var i = 0; i < rows.length; i++) {
    for (var k = 0; k < cfg.keyCols; k++) {
      if (!str_(rows[i][fields[k]])) return reply({ ok: false, error: 'row ' + i + ' missing ' + fields[k] });
    }
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(tabName);
    if (!sheet) return reply({ ok: false, error: 'tab not found' });

    // ถ้ามีคนสลับ/เพิ่มคอลัมน์ ให้หยุดก่อน ไม่เขียนผิดช่อง
    var header = sheet.getRange(HEADER_ROW, 1, 1, cfg.header.length).getValues()[0];
    for (var h = 0; h < cfg.header.length; h++) {
      if (String(header[h]).trim() !== cfg.header[h]) {
        return reply({ ok: false, error: 'header changed: ' + header.join(',') });
      }
    }

    var lastRow = sheet.getLastRow();
    var existing = {};
    if (lastRow > HEADER_ROW) {
      sheet.getRange(HEADER_ROW + 1, 1, lastRow - HEADER_ROW, cfg.keyCols).getValues().forEach(function (r) {
        existing[keyOf_(r)] = true;
      });
    }

    var modBy = Session.getEffectiveUser().getEmail();
    var modDate = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy/MM/dd HH:mm:ss') + '+07';
    var toAdd = [];
    var skipped = 0;
    rows.forEach(function (r) {
      var values = fields.map(function (f) { return r[f] == null ? '' : r[f]; });
      var k = keyOf_(values.slice(0, cfg.keyCols));
      if (existing[k]) { skipped++; return; }
      existing[k] = true;
      toAdd.push(values.concat([modBy, modDate]));
    });
    if (toAdd.length) sheet.getRange(lastRow + 1, 1, toAdd.length, cfg.header.length).setValues(toAdd);

    return reply({ ok: true, added: toAdd.length, skipped: skipped });
  } finally {
    lock.releaseLock();
  }
}

function lookupTimeSwing_(body) {
  var reply = function (obj) {
    obj.v = VERSION;
    obj.key = body.key;
    return json_(obj);
  };
  var rcs = body.rcs;
  if (!Array.isArray(rcs)) return reply({ ok: false, error: 'rcs must be an array' });
  var want = {};
  rcs.forEach(function (rc) { if (str_(rc)) want[str_(rc).toUpperCase()] = []; });
  var wanted = Object.keys(want);
  if (!wanted.length) return reply({ ok: true, found: {}, checked: 0 });

  var ss = SpreadsheetApp.openById(TS_SHEET_ID);
  for (var t = 0; t < TS_TABS.length; t++) {
    var cfg = TS_TABS[t];
    var sheet = ss.getSheetByName(cfg.tab);
    if (!sheet) return reply({ ok: false, error: 'timeswing tab not found: ' + cfg.tab });
    var lastCol = sheet.getLastColumn();
    var header = sheet.getRange(TS_HEADER_ROW, 1, 1, lastCol).getValues()[0].map(str_);
    var col = header.indexOf(cfg.header);
    if (col < 0 || header.indexOf(cfg.header, col + 1) >= 0) {
      return reply({ ok: false, error: 'timeswing header not found or duplicated: ' + cfg.tab + '!' + cfg.header });
    }
    var lastRow = sheet.getLastRow();
    if (lastRow <= TS_HEADER_ROW) continue;
    sheet.getRange(TS_HEADER_ROW + 1, col + 1, lastRow - TS_HEADER_ROW, 1).getValues().forEach(function (r) {
      var rc = str_(r[0]).toUpperCase();
      if (want[rc] && want[rc].indexOf(cfg.tab) < 0) want[rc].push(cfg.tab);
    });
  }

  var found = {};
  wanted.forEach(function (rc) { if (want[rc].length) found[rc] = want[rc]; });
  return reply({ ok: true, found: found, checked: wanted.length });
}

function str_(x) {
  return x == null ? '' : String(x).trim();
}

function keyOf_(values) {
  return values.map(function (x) { return str_(x).toLowerCase(); }).join('|');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// รันครั้งเดียวจาก editor เพื่อขอสิทธิ์ Google Sheets (ดูขั้นตอนที่ 3 ด้านบน) -- log ต้องขึ้น ok ทุกแท็บ
function authorize() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  Object.keys(TABS).forEach(function (t) {
    Logger.log(t + ': ' + (ss.getSheetByName(t) ? 'ok' : 'ไม่พบแท็บ'));
  });
  var ts = SpreadsheetApp.openById(TS_SHEET_ID);
  TS_TABS.forEach(function (c) {
    Logger.log('TimeSwing ' + c.tab + ': ' + (ts.getSheetByName(c.tab) ? 'ok' : 'ไม่พบแท็บ'));
  });
}
