/**
 * Copies each form submission into the staff tabs "Theo dõi lead" and, for registrations,
 * "Học viên - Học phí", so advisers stop retyping rows from "Lead web". Staff own those tabs:
 * every row already carries formulas, checkboxes and dropdowns, so only the input columns are
 * written, only with values from their dropdown lists, and the next free row is the first one
 * whose columns A, B and C are all empty (advisers may type a Messenger lead with no time).
 * The tabs are found by id, so staff may rename them; missing tabs are skipped.
 */

var TRACK_SHEET = 'Theo dõi lead';
var FEES_SHEET = 'Học viên - Học phí';
// Sheet ids (gid) of the two tabs in the registration file; staff renamed them with step numbers.
var TRACK_SHEET_ID = 7102;
var FEES_SHEET_ID = 7103;
var LEAD_TZ = 'Asia/Ho_Chi_Minh';
var INTERESTS = ['Cả 3 khóa', 'Khóa 2: Phân tích chi phí - hiệu quả trong y tế', 'Khóa 1 + Khóa 3', 'Chưa rõ, cần tư vấn'];
var INTEREST_BY_PACKAGE = { 'Gói 1': INTERESTS[0], 'Gói 3': INTERESTS[2], 'Gói 5': INTERESTS[1] };
// The last one was added by staff to the tab's dropdown; the registration form sends it too.
var FORMATS = ['Trực tiếp tại Viện', 'Trực tuyến qua Zoom', 'Chưa quyết định', 'Linh hoạt (ONL + OFF)'];
var PACKAGES = ['Gói 1', 'Gói 2', 'Gói 3', 'Gói 4', 'Gói 5', 'Gói 6'];
// Fee tab header -> registration form field.
var FEE_DETAILS = [['Email', 'emailcontact'], ['Giới tính', 'gioi_tinh'], ['Ngày sinh', 'ngay_sinh'],
  ['Tỉnh/Thành phố', 'tinh_thanh'], ['Vị trí công tác', 'vi_tri'], ['Đơn vị công tác', 'don_vi']];
var SOURCE_BY_HEARD = {
  'Email': 'Email/Zalo của Viện', 'Zalo': 'Email/Zalo của Viện',
  'Facebook Viện Phương Nam': 'Facebook tự nhiên', 'Facebook GS.TS. Nguyễn Văn Tuấn': 'Facebook tự nhiên', 'Hội nhóm Facebook': 'Facebook tự nhiên',
  'Website Viện Phương Nam': 'Website', 'Người quen giới thiệu': 'Người quen giới thiệu', 'Khác': 'Khác'
};

// Visitor text lands in staff cells that are not text-formatted: a leading = + - @ would make it a formula.
function textCell_(value) {
  var text = clean_(value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

// The name to keep when a form brings newName for a row that has oldName. A name typed again without
// accents, in capitals or with other spacing is the same name: the spelling with more accents stays.
function keptName_(oldName, newName) {
  var bare = function (s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim(); };
  var accents = function (s) { return (s.normalize('NFD').match(/[̀-ͯđĐ]/g) || []).length; };
  if (!newName) return oldName;
  if (bare(oldName) !== bare(newName)) return newName;
  return accents(newName) > accents(oldName) ? newName : oldName;
}

// Same rule as the tabs' "SĐT chuẩn" formula.
function normalizePhone_(value) {
  var digits = String(value === undefined || value === null ? '' : value).replace(/\D/g, '');
  if (/^84\d{9}$/.test(digits)) return '0' + digits.slice(2);
  if (/^[1-9]\d{8}$/.test(digits)) return '0' + digits;
  return digits;
}

// The form, never the medium: the Messenger label stays in "Lead web", where the Dashboard counts it.
function leadChannel_(isConsult) {
  return isConsult ? 'Web - form tư vấn' : 'Web - form đăng ký';
}

// Messenger leads read Chưa rõ: only the adviser can tell an ad conversation from an organic one.
function leadSource_(isConsult, data) {
  var source = clean_(data.utm_source).toLowerCase();
  var medium = clean_(data.utm_medium).toLowerCase();
  if (medium === 'messenger') return 'Chưa rõ';
  if (source === 'meta' && medium === 'paid_social') return 'Quảng cáo Meta';
  if (source === 'google' && (medium === 'cpc' || medium === 'display')) return 'Quảng cáo Google';
  if (isConsult) return 'Chưa rõ';
  return SOURCE_BY_HEARD[clean_(data.biet_qua)] || 'Chưa rõ';
}

// k1k3 first: "k1k301" also starts with "k1".
function leadGroup_(content) {
  var c = clean_(content).toLowerCase();
  if (c.indexOf('k1k3') === 0) return 'K1K3';
  if (c.indexOf('k2') === 0) return 'K2';
  if (c.indexOf('gen') === 0) return 'GEN';
  if (/^gg-(r|gv|dl|k2|k3|rmk|lv|yt|kt|gd)$/.test(c)) return c.toUpperCase(); // Google ad groups: utm_content is the whole code (dl: before 01/12)
  return '';
}

function leadInterest_(isConsult, data) {
  if (!isConsult) return INTEREST_BY_PACKAGE[clean_(data.package_id)] || '';
  var dashes = function (s) { return s.replace(/\s*[-–—]\s*/g, ' - '); };
  var wanted = dashes(clean_(data.huong_quan_tam));
  for (var i = 0; i < INTERESTS.length; i++) if (dashes(INTERESTS[i]) === wanted) return INTERESTS[i];
  return '';
}

// For the "Ghi chú" of "Theo dõi lead": that the assistant was part of it, and for a number left
// through it, what the learner told the assistant, so the adviser who calls back knows.
function leadChatNote_(isConsult, data) {
  if (!leadChatSession_(data)) return '';
  if (!isConsult) return 'Đã trò chuyện với trợ lý AI';
  var said = clean_(data.chat_note);
  return 'Để lại số qua trợ lý AI' + (said ? ': ' + said : '');
}

function fillLeadTabs_(isConsult, data, when) {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var quick = data.form_type === 'dang_ky_nhanh';
  var lead = {
    isConsult: isConsult,
    quick: quick,
    // A quick registration is a registration with no package yet: staff add it after the call.
    registers: !isConsult || quick,
    name: isConsult ? clean_(data.ho_ten) : (clean_(data.ho_lot) + ' ' + clean_(data.ten)).trim(),
    phone: clean_(isConsult ? data.so_dien_thoai : data.phoneregister),
    pkg: PACKAGES.indexOf(clean_(data.package_id)) >= 0 ? clean_(data.package_id) : '',
    stamp: Utilities.formatDate(when, LEAD_TZ, 'dd/MM/yyyy HH:mm:ss'),
    short: Utilities.formatDate(when, LEAD_TZ, 'dd/MM HH:mm'),
    code: 'DK-' + Utilities.formatDate(when, LEAD_TZ, 'yyMMdd-HHmmss'),
    // The form's "Hình thức học" when it is one of the dropdown values; anything else is left out.
    format: FORMATS.indexOf(clean_(data.hinh_thuc_hoc)) >= 0 ? clean_(data.hinh_thuc_hoc) : '',
    // The "Ghi chú": a quick registration's email (this tab has no email column), then the assistant's part.
    chat: [quick ? 'Đăng ký nhanh, email: ' + clean_(data.emailcontact) : '', leadChatNote_(isConsult, data)].filter(Boolean).join('. ')
  };
  lead.key = normalizePhone_(lead.phone);
  var track = staffSheet_(book, TRACK_SHEET_ID, TRACK_SHEET);
  var fees = staffSheet_(book, FEES_SHEET_ID, FEES_SHEET);
  // A number's first registration gives the lead row the full name: it may hold a Facebook name.
  // A later one with that number may be someone else (a spouse filled in for), so it renames nothing;
  // the full form after a quick one still does, since the quick row has no package yet.
  var pkgs = fees ? feePackages_(fees, lead.key) : null;
  lead.rename = !!pkgs && (quick ? !pkgs.length : !isConsult && !!lead.pkg && !pkgs.some(Boolean));
  if (track) upsertTrackRow_(track, lead, data);
  if (fees && (quick || (!isConsult && lead.pkg))) addFeeRow_(fees, lead, data);
}

// The "Gói" of each fee row with this number ('' on a quick registration's row).
function feePackages_(fees, key) {
  var rows = fees.getMaxRows() - 1;
  if (!key || rows < 1) return [];
  return fees.getRange(2, 2, rows, 3).getValues()
    .filter(function (r) { return normalizePhone_(r[0]) === key; })
    .map(function (r) { return clean_(r[2]); });
}

// The tab with this id, else the one with the old name.
function staffSheet_(book, id, name) {
  var sheets = book.getSheets();
  for (var i = 0; i < sheets.length; i++) if (sheets[i].getSheetId() === id) return sheets[i];
  return book.getSheetByName(name);
}

// The first row from 2 whose A, B and C are empty (getLastRow() counts the pre-filled checkboxes and
// formulas); a full tab grows by one row copied from the last.
function freeRow_(sheet, cols) {
  var blank = function (v) { return v === '' || v === null; };
  for (var i = 0; i < cols.length; i++) if (blank(cols[i][0]) && blank(cols[i][1]) && blank(cols[i][2])) return i + 2;
  var last = sheet.getMaxRows();
  sheet.insertRowsAfter(last, 1);
  sheet.getRange(last, 1, 1, sheet.getLastColumn()).copyTo(sheet.getRange(last + 1, 1));
  return last + 1;
}

function upsertTrackRow_(track, lead, data) {
  var format = lead.format;
  var rows = track.getMaxRows() - 1;
  var cols = rows > 0 ? track.getRange(2, 1, rows, 3).getValues() : [];
  for (var i = 0; lead.key && i < cols.length; i++) {
    if (normalizePhone_(cols[i][2]) !== lead.key) continue;
    var at = i + 2;
    var note = track.getRange(at, 19);
    var oldName = clean_(cols[i][1]);
    var name = keptName_(oldName, lead.name);
    var renamed = lead.rename && name !== oldName;
    if (renamed) track.getRange(at, 2).setValue(textCell_(name));
    // The fee row gets the row's spelling when the form only dropped its accents.
    if (name === oldName) lead.name = oldName;
    var line = lead.short + ': gửi thêm ' + (lead.quick ? 'form đăng ký nhanh' : lead.isConsult ? 'form tư vấn' : 'form đăng ký ' + lead.pkg).trim() +
      (renamed && oldName ? '. Tên trước khi đăng ký: ' + oldName : '') + (lead.chat ? '. ' + lead.chat : '');
    note.setValue(note.getValue() ? note.getValue() + '\n' + line : line);
    if (lead.registers && track.getRange(at, 13).getValue() !== 'Đã thanh toán') track.getRange(at, 13).setValue('Đã đăng ký');
    if (lead.pkg && !track.getRange(at, 18).getValue()) track.getRange(at, 18).setValue(lead.pkg);
    if (format && !track.getRange(at, 11).getValue()) track.getRange(at, 11).setValue(format);
    return;
  }
  var row = freeRow_(track, cols);
  var source = leadSource_(lead.isConsult, data);
  // D, E, N, Q and T hold formulas or the checkbox: write around them.
  track.getRange(row, 3).setNumberFormat('@');
  track.getRange(row, 1, 1, 3).setValues([[lead.stamp, textCell_(lead.name), textCell_(lead.phone)]]);
  track.getRange(row, 6, 1, 8).setValues([[
    leadChannel_(!lead.registers), source, source.indexOf('Quảng cáo ') === 0 ? leadGroup_(data.utm_content) : '', textCell_(data.utm_content),
    leadInterest_(lead.isConsult, data), format, 'Chờ kiểm', lead.registers ? 'Đã đăng ký' : 'Mới'
  ]]);
  if (lead.pkg) track.getRange(row, 18).setValue(lead.pkg);
  if (lead.chat) track.getRange(row, 19).setValue(textCell_(lead.chat));
}

// A registration gets one fee row per number and package. A quick registration gets a row with no
// package unless the number has one already; the full form then fills that row instead of adding one.
// A row with the same number and package (staff often add it by hand before the learner sends the form)
// gets only the details it still lacks.
function addFeeRow_(fees, lead, data) {
  var rows = fees.getMaxRows() - 1;
  var cols = rows > 0 ? fees.getRange(2, 1, rows, 4).getValues() : [];
  var codes = {};
  var waiting = 0;
  var same = 0;
  for (var i = 0; i < cols.length && !same; i++) {
    codes[cols[i][0]] = true;
    if (!lead.key || normalizePhone_(cols[i][1]) !== lead.key) continue;
    if (!lead.pkg) return;
    if (clean_(cols[i][3]) === lead.pkg) same = i + 2;
    if (!clean_(cols[i][3]) && !waiting) waiting = i + 2;
  }
  var head = fees.getRange(1, 1, 1, Math.max(1, fees.getLastColumn())).getValues()[0].map(function (h) { return String(h).trim(); });
  if (same) {
    if (writeFeeDetails_(fees, same, head, lead, data, true, true)) addFeeNote_(fees, same, lead.short + ': form đăng ký ' + lead.pkg + ' điền thông tin còn trống');
    return;
  }
  if (waiting) {
    fees.getRange(waiting, 3, 1, 2).setValues([[textCell_(keptName_(clean_(cols[waiting - 2][2]), lead.name)), lead.pkg]]);
    addFeeNote_(fees, waiting, lead.short + ': gửi thêm form đăng ký ' + lead.pkg);
    writeFeeDetails_(fees, waiting, head, lead, data, true);
    return;
  }
  var code = lead.code;
  for (var n = 2; codes[code]; n++) code = lead.code + '-' + n;
  var row = freeRow_(fees, cols);
  // A to D and O here, "Hình thức" and the details below: the rest are formulas, checkboxes or for the accountant.
  fees.getRange(row, 2).setNumberFormat('@');
  fees.getRange(row, 1, 1, 4).setValues([[code, textCell_(lead.phone), textCell_(lead.name), lead.pkg]]);
  fees.getRange(row, 15).setValue('Tự thêm từ form đăng ký ' + (lead.quick ? 'nhanh ' : '') + lead.short);
  writeFeeDetails_(fees, row, head, lead, data);
}

// "Hình thức" and the learner's details (P to U) are found by their headers, not by position: a tab that does
// not have a column yet gets nothing. Written even when empty: a row that freeRow_ copied from the last learner
// must not keep that learner's answers; filling a quick row (keep) leaves what the form did not give, and
// filling a row of the same package (blanks) also leaves every cell that has a value. Returns the cells written.
// Text format keeps "03/01/1998" a text, not a date.
function writeFeeDetails_(fees, row, head, lead, data, keep, blanks) {
  var written = 0;
  var put = function (name, value, text) {
    var col = head.indexOf(name) + 1;
    if (!col || (keep && !value)) return;
    var cell = fees.getRange(row, col);
    if (blanks && cell.getValue() !== '') return;
    if (text) cell.setNumberFormat('@');
    cell.setValue(value);
    written++;
  };
  put('Hình thức', lead.format);
  FEE_DETAILS.forEach(function (pair) { put(pair[0], textCell_(data[pair[1]]), true); });
  return written;
}

// Adds a line to the fee row's "Ghi chú" (O).
function addFeeNote_(fees, row, line) {
  var note = fees.getRange(row, 15);
  note.setValue(note.getValue() ? note.getValue() + '. ' + line : line);
}

// The management file (DS CHÍNH) reads A1:V601 of the fee tab through IMPORTRANGE in its hidden tab
// "Nguồn - Học viên", which Google reloads only every 30 to 60 minutes; writing the same formula again
// reloads it at once. Its id is the script property MANAGE_SHEET_ID, not code: this repository is public.
var MANAGE_SOURCE_TAB = 'Nguồn - Học viên';
var MANAGE_IMPORT_ROWS = 601;
var MANAGE_IMPORT_COLS = 22;

function refreshManageFile_() {
  var id = clean_(PropertiesService.getScriptProperties().getProperty('MANAGE_SHEET_ID'));
  if (!id) throw new Error('Chưa đặt MANAGE_SHEET_ID (id file DS CHÍNH) trong Script properties.');
  var tab = SpreadsheetApp.openById(id).getSheetByName(MANAGE_SOURCE_TAB);
  if (!tab) throw new Error('Không thấy tab "' + MANAGE_SOURCE_TAB + '" trong file DS CHÍNH.');
  var cell = tab.getRange(1, 1);
  var formula = cell.getFormula();
  if (!formula) throw new Error('Ô A1 của tab "' + MANAGE_SOURCE_TAB + '" không còn công thức IMPORTRANGE.');
  cell.setFormula(formula);
}

// Installable edit trigger (installManageRefresh): staff edits inside the imported range reach DS CHÍNH in
// seconds. Rows the web form writes fire no edit trigger and still wait for Google. Never throws at the editor.
function onFeeEdit(e) {
  try {
    var range = e && e.range;
    if (!range || range.getSheet().getSheetId() !== FEES_SHEET_ID) return;
    if (range.getRow() > MANAGE_IMPORT_ROWS || range.getColumn() > MANAGE_IMPORT_COLS) return;
    refreshManageFile_();
  } catch (err) {
    Logger.log('onFeeEdit: ' + err);
  }
}

// Run once from the editor, as the Sheet's owner, after setting MANAGE_SHEET_ID. A wrong id or tab fails here, not silently later.
function installManageRefresh() {
  refreshManageFile_();
  var have = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'onFeeEdit'; });
  if (!have) ScriptApp.newTrigger('onFeeEdit').forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onEdit().create();
  var text = have ? 'Làm mới DS CHÍNH đã bật từ trước.' : 'Đã bật: sửa tab Học viên - Học phí thì DS CHÍNH cập nhật trong vài giây.';
  Logger.log(text);
  return text;
}

// Run once from the editor, after the user agreed: copies the registrations made before this file existed.
function backfillFromRegistrations() {
  var wanted = ['07/11/2026 11:20:44', '10/11/2026 08:39:05'];
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var rows = getSheet_().getDataRange().getValues();
    var head = rows[0].map(String);
    var at = function (row, name) { return row[head.indexOf(name)]; };
    var done = [];
    rows.slice(1).forEach(function (row) {
      var stamp = clean_(row[0]);
      if (wanted.indexOf(stamp) < 0) return;
      var data = attributionFromPage_(clean_(at(row, 'Trang gửi')));
      data.package_id = at(row, 'Mã gói');
      data.ho_lot = at(row, 'Họ và chữ lót');
      data.ten = at(row, 'Tên');
      data.phoneregister = at(row, 'Số điện thoại');
      data.biet_qua = at(row, 'Biết đến qua');
      fillLeadTabs_(false, data, parseStamp_(stamp));
      done.push(stamp);
    });
    Logger.log('Đã thêm: ' + done.join(', '));
    return done;
  } finally {
    lock.releaseLock();
  }
}

function attributionFromPage_(page) {
  var data = {};
  (page.split('#')[0].split('?')[1] || '').split('&').forEach(function (pair) {
    var parts = pair.split('=');
    if (ATTRIBUTION_FIELDS.indexOf(parts[0]) >= 0) data[parts[0]] = decodeURIComponent((parts[1] || '').replace(/\+/g, ' '));
  });
  return data;
}

// "dd/MM/yyyy HH:mm:ss" in Vietnam time (UTC+7, no daylight saving).
function parseStamp_(stamp) {
  var m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(stamp);
  return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4] - 7, +m[5], +m[6]));
}
