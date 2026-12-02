/**
 * Instant-form leads from Meta's own Google Sheets connection (Business Suite > Instant forms >
 * Lead integration > Google Sheets). Meta appends one row per lead to a spreadsheet and chooses the
 * columns itself, so they are found by header, never by position. syncMetaLeads (every 10 minutes,
 * installed by setupMetaLeads) copies each new lead into "Theo dõi lead" around the formulas, like
 * LeadTabs.gs does for the web forms: one row per phone number, a later form from the same number
 * adds a note. The lead ids already handled are listed in the "Lead Meta form" tab, so a lead is
 * copied once even after staff edit or delete its row.
 *
 * Script properties:
 *   META_LEADS_SHEET_ID  the file Meta writes (the id in its URL). Without it, this file is read,
 *                        and META_LEADS_TAB is then required: the staff tabs have phone columns too.
 *   META_LEADS_TAB       optional: the tabs to read, comma-separated. Default: every tab with a phone column.
 */

var META_LOG_SHEET = 'Lead Meta form';
var META_LOG_HEAD = ['Lead ID', 'Thời gian gửi', 'Họ và tên', 'SĐT', 'Form', 'Kết quả', 'Lúc chuyển'];
// Must be one of the "Kênh" dropdown values of "Theo dõi lead".
var META_CHANNEL = 'Meta - instant form';
var META_EVERY_MINUTES = 10;
// Header (lower case, no accents, letters and digits only) -> field. Any other header is a question of the form.
var META_FIELDS = {
  id: 'id', leadid: 'id', createdtime: 'created', created: 'created', thoigiantao: 'created', thoigian: 'created',
  fullname: 'name', name: 'name', hoten: 'name', hovaten: 'name', firstname: 'first', lastname: 'last',
  phonenumber: 'phone', phone: 'phone', sodienthoai: 'phone', sdt: 'phone', email: 'email',
  formname: 'form', adname: 'ad', adsetname: 'adset', campaignname: 'campaign', isorganic: 'organic', platform: 'platform',
  adid: 'skip', adsetid: 'skip', campaignid: 'skip', formid: 'skip', leadstatus: 'skip', status: 'skip'
};

// Run once from the editor: copies what Meta has written so far, then checks every 10 minutes.
function setupMetaLeads() {
  var result = runMetaSync_(true);
  if (result.busy) throw new Error('Đang có lượt ghi khác, chạy lại sau một phút.');
  stopMetaLeads();
  ScriptApp.newTrigger('syncMetaLeads').timeBased().everyMinutes(META_EVERY_MINUTES).create();
  var text = 'Đã cài đồng bộ lead Meta mỗi ' + META_EVERY_MINUTES + ' phút (' + result.tabs + ' tab có lead). Lần đầu: thêm '
    + result.added + ' dòng vào Theo dõi lead, ' + result.known + ' lead đã có sẵn theo số điện thoại.';
  Logger.log(text);
  return text;
}

function stopMetaLeads() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncMetaLeads') ScriptApp.deleteTrigger(t);
  });
}

function syncMetaLeads() {
  return runMetaSync_(false);
}

// firstRun: a lead whose number is already in the tab was typed in by an adviser before the connection: no note.
function runMetaSync_(firstRun) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    return { busy: true }; // a registration holds the lock; the next run picks the leads up
  }
  try {
    var book = SpreadsheetApp.getActiveSpreadsheet();
    var track = staffSheet_(book, TRACK_SHEET_ID, TRACK_SHEET);
    if (!track) throw new Error('Không thấy tab "' + TRACK_SHEET + '".');
    var leads = [];
    var tabs = 0;
    metaSources_().forEach(function (sheet) {
      var found = metaLeadsIn_(sheet);
      if (found) { tabs++; leads = leads.concat(found); }
    });
    leads.sort(function (a, b) { return (a.when ? a.when.getTime() : 0) - (b.when ? b.when.getTime() : 0); });

    var log = metaLog_(book);
    var done = {};
    log.getDataRange().getValues().slice(1).forEach(function (r) { done[clean_(r[0])] = true; });
    var rows = track.getMaxRows() - 1;
    var cols = rows > 0 ? track.getRange(2, 1, rows, 3).getValues() : [];
    var byPhone = {};
    cols.forEach(function (c, i) {
      var key = normalizePhone_(c[2]);
      if (key && !byPhone[key]) byPhone[key] = i + 2;
    });

    var result = { tabs: tabs, added: 0, noted: 0, known: 0 };
    leads.forEach(function (lead) {
      if (done[lead.id]) return;
      done[lead.id] = true;
      var key = normalizePhone_(lead.phone);
      var at = key ? byPhone[key] : 0;
      var outcome;
      if (at && firstRun) {
        outcome = 'Đã có sẵn ở dòng ' + at;
        result.known++;
      } else if (at) {
        addMetaNote_(track, at, lead);
        outcome = 'Gửi thêm, ghi chú ở dòng ' + at;
        result.noted++;
      } else {
        at = addMetaRow_(track, cols, lead);
        if (key) byPhone[key] = at;
        outcome = 'Thêm dòng ' + at;
        result.added++;
      }
      // appendRow parses its cells: the leading "'" keeps ids and phones as text (0389... must not lose its 0).
      log.appendRow(["'" + lead.id, lead.when ? metaStamp_(lead.when) : '', lead.name, "'" + lead.phone, lead.form || lead.tab, outcome, metaStamp_(new Date())]);
    });
    return result;
  } finally {
    lock.releaseLock();
  }
}

function metaSources_() {
  var props = PropertiesService.getScriptProperties();
  var id = clean_(props.getProperty('META_LEADS_SHEET_ID'));
  var names = clean_(props.getProperty('META_LEADS_TAB')).split(',').map(function (t) { return t.trim(); }).filter(Boolean);
  if (!id && !names.length) throw new Error('Chưa đặt META_LEADS_SHEET_ID (id của file Meta ghi lead) trong Script properties.');
  var book = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!names.length) return book.getSheets();
  return names.map(function (name) {
    var sheet = book.getSheetByName(name);
    if (!sheet) throw new Error('Không thấy tab "' + name + '" (META_LEADS_TAB) trong file Meta ghi lead.');
    return sheet;
  });
}

// The leads of one tab, or null when its first row has no phone column (not a lead tab).
function metaLeadsIn_(sheet) {
  var rows = sheet.getDataRange().getValues();
  var head = rows[0] || [];
  var keys = head.map(function (h) { return META_FIELDS[metaKey_(h)] || (clean_(h) ? 'question' : ''); });
  if (keys.indexOf('phone') < 0) return null;
  var leads = [];
  rows.slice(1).forEach(function (row) {
    var lead = { answers: [], tab: sheet.getName() };
    row.forEach(function (value, i) {
      var key = keys[i];
      var text = clean_(value);
      if (!key || key === 'skip' || text === '') return;
      if (key === 'created') lead.created = value;
      else if (key === 'question') { if (!/^https?:/i.test(text)) lead.answers.push(metaLabel_(head[i]) + ': ' + metaLabel_(text)); }
      else lead[key] = text;
    });
    if (!lead.name && (lead.first || lead.last)) lead.name = [lead.first, lead.last].filter(Boolean).join(' ');
    lead.name = lead.name || '';
    lead.phone = clean_(lead.phone).replace(/^p:/i, ''); // Meta writes phones as "p:+84…": keep a Vietnamese number as 09…
    if (/^0\d{9}$/.test(normalizePhone_(lead.phone))) lead.phone = normalizePhone_(lead.phone);
    lead.id = clean_(lead.id).replace(/^l:/i, '');      // and lead ids as "l:…"
    if (!lead.phone && !lead.name && !lead.id) return;
    lead.when = metaDate_(lead.created);
    // shortcut: without an id column a lead is keyed by time and phone; a sheet with neither repeats leads.
    if (!lead.id) lead.id = (lead.when ? metaStamp_(lead.when) : '') + ' ' + normalizePhone_(lead.phone);
    leads.push(lead);
  });
  return leads;
}

function metaKey_(header) {
  return String(header).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Meta writes questions and choices in snake_case ("dược_sĩ_/_nhân_sự_ngành_dược").
function metaLabel_(text) {
  return String(text).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

// A date cell, "2026-12-02T14:07:33+0700" (no zone: Vietnam time) or "02/12/2026 14:07(:33)"; null otherwise.
function metaDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return isNaN(value.getTime()) ? null : value;
  var text = clean_(value);
  var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(text);
  var zone = m && m[7];
  if (!m) {
    var d = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (!d) return null;
    m = [d[0], d[3], d[2], d[1], d[4], d[5], d[6]];
  }
  var minutes = 7 * 60;
  if (zone) minutes = zone.toUpperCase() === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.substr(1, 2)) * 60 + Number(zone.slice(-2)));
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - minutes * 60000);
}

function metaStamp_(date) {
  return Utilities.formatDate(date, LEAD_TZ, 'dd/MM/yyyy HH:mm:ss');
}

// The ad group code (the codes of leadGroup_) as a word in the form, campaign, ad set or ad name: "FORM_G4_K2" -> K2.
function metaGroup_(names) {
  var text = names.filter(Boolean).join(' ').toLowerCase();
  var has = function (code) { return new RegExp('(^|[^a-z0-9])' + code + '(?![a-z])').test(text); };
  if (has('k1k3')) return 'K1K3';
  if (has('k2')) return 'K2';
  if (has('gen')) return 'GEN';
  return '';
}

function addMetaRow_(track, cols, lead) {
  var organic = /^(true|1|yes)$/i.test(clean_(lead.organic));
  var group = organic ? '' : metaGroup_([lead.form, lead.campaign, lead.adset, lead.ad]);
  var interest = { K2: INTERESTS[1], K1K3: INTERESTS[2] }[group] || INTERESTS[3];
  var row = freeRow_(track, cols);
  cols[row - 2] = ['meta', lead.name, lead.phone]; // the next lead of this run must not take the same row
  // D, E, Q and T hold formulas: write around them. N to P, R and V are written too: freeRow_ may have copied a row.
  track.getRange(row, 3).setNumberFormat('@');
  track.getRange(row, 1, 1, 3).setValues([[metaStamp_(lead.when || new Date()), textCell_(lead.name), textCell_(lead.phone)]]);
  track.getRange(row, 6, 1, 11).setValues([[
    META_CHANNEL, organic ? 'Facebook tự nhiên' : 'Quảng cáo Meta', group, '', interest, '', 'Chờ kiểm', 'Mới', false, '', ''
  ]]);
  var note = ['Instant form Meta' + (lead.form ? ' ' + lead.form : '')].concat(lead.answers, lead.email ? ['Email: ' + lead.email] : []).join('. ');
  track.getRange(row, 18, 1, 2).setValues([['', textCell_(note)]]);
  track.getRange(row, 21, 1, 2).setValues([[textCell_(metaBasis_(lead)), '']]);
  return row;
}

function addMetaNote_(track, row, lead) {
  var note = track.getRange(row, 19);
  var line = Utilities.formatDate(lead.when || new Date(), LEAD_TZ, 'dd/MM HH:mm') + ': gửi thêm instant form Meta' + (lead.form ? ' ' + lead.form : '');
  note.setValue(note.getValue() ? note.getValue() + '\n' + line : line);
}

// For "Căn cứ nguồn": which form and ad, and the lead id to find it again in Meta.
function metaBasis_(lead) {
  return [lead.form && 'Form: ' + lead.form, lead.campaign && 'Chiến dịch: ' + lead.campaign, lead.adset && 'Nhóm QC: ' + lead.adset,
    lead.ad && 'QC: ' + lead.ad, lead.platform && 'Nền tảng: ' + lead.platform, 'Lead ID: ' + lead.id].filter(Boolean).join(' | ');
}

function metaLog_(book) {
  var log = book.getSheetByName(META_LOG_SHEET);
  if (log) return log;
  log = book.insertSheet(META_LOG_SHEET);
  // Text format: long lead ids and phone numbers must not turn into numbers.
  log.getRange(1, 1, log.getMaxRows(), 1).setNumberFormat('@');
  log.getRange(1, 4, log.getMaxRows(), 1).setNumberFormat('@');
  log.getRange(1, 1, 1, META_LOG_HEAD.length).setValues([META_LOG_HEAD]).setFontWeight('bold');
  log.setFrozenRows(1);
  return log;
}
