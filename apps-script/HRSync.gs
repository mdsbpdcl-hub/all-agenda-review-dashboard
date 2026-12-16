/**
 * HR Sync – keeps the officer columns of the Location Master up to date from the HR sheet.
 *
 * Install in the DistrictWiseReviewSheet-CMDLeveDashboard spreadsheet (Extensions > Apps Script),
 * as a new file next to LocationTagger.gs. Then run installHRSync once and allow access.
 *
 * What it does every morning at about 09:30 IST (before the dashboard updater at 10:15):
 *   - reads Posts SBPDCL / Posts NBPDCL and Employees SBPDCL / Employees NBPDCL from the HR sheet;
 *   - writes ESE (Circle tab), EEE (Division tab), AEE (Subdivision tab) and JEE (Section tab):
 *     name, Employee ID, official mobile, posted since and post status;
 *   - keeps the link between each Master unit and its HR post in the "HR Link" tab. A new unit or a
 *     new post is linked automatically when the names match; you can correct any row of that tab by hand;
 *   - writes what changed, and anything it could not match, to the "HR Sync Log" tab.
 *
 * The HR sheet is never changed. Merged / closed Master rows are left alone.
 * Menu "HR Sync" (added by installHRSync): Update officers from HR now.
 */
var HRS = {
  HR_ID: '1exxTr0e4LErCmuRSrRD0_1J25zVHPoK1shOcoPPJCSk',
  DISCOMS: {SBPDCL: ['Posts SBPDCL', 'Employees SBPDCL'], NBPDCL: ['Posts NBPDCL', 'Employees NBPDCL']},
  LINK_TAB: 'HR Link',
  LOG_TAB: 'HR Sync Log',
  RUN_AT: [9, 30],
  TZ: 'Asia/Kolkata',
  VACANT: '— Vacant —'
};
var HRS_LEVELS = [
  {lvl: 'Circle', tab: 'Circle', cadre: 'ESE', unitType: 'Electric Supply Circle (ESC)', unitCol: 'Circle',
   cols: {name: 'ESE Name', emp: 'ESE Emp ID', mob: 'ESE Mobile', since: 'ESE Posted Since', st: 'ESE Post Status'}},
  {lvl: 'Division', tab: 'Division', cadre: 'EEE', unitType: 'Electric Supply Division (ESD)', unitCol: 'Division', sub: false,
   cols: {name: 'EEE Name', emp: 'EEE Emp ID', mob: 'EEE Mobile', since: 'EEE Posted Since', order: 'EEE Posting Order No.'}},
  {lvl: 'Subdivision', tab: 'Subdivision', cadre: 'AEE', unitType: 'Electric Supply Division (ESD)', unitCol: 'Sub-Division', sub: true,
   cols: {name: 'AEE Name', emp: 'AEE Emp ID', mob: 'AEE Mobile (official)', since: 'AEE Posted Since', st: 'AEE Post Status'}},
  {lvl: 'Section', tab: 'Section', cadre: 'JEE', unitType: 'Electric Supply Section (ESS)', unitCol: 'Section',
   cols: {name: 'JEE Name', emp: 'JEE Emp ID', mob: 'JEE Contact No.', since: 'JEE Posted Since', st: 'JEE Post Status'}}
];
var HRS_NAME_COLS = ['Standard Name', 'Name in HR', 'Name in Revenue', 'Name in 1912', 'Name in Contacts', 'Name in Outage', 'All variants'];

/* ------------------------------------------------------------------ install */
function installHRSync() {
  removeHRSync();
  ScriptApp.newTrigger('syncFromHR').timeBased().everyDays(1).atHour(HRS.RUN_AT[0]).nearMinute(HRS.RUN_AT[1]).inTimezone(HRS.TZ).create();
  ScriptApp.newTrigger('hrSyncMenu_').forSpreadsheet(SpreadsheetApp.getActive()).onOpen().create();
  hrSyncMenu_();
  syncFromHR();
}
function removeHRSync() {
  ScriptApp.getProjectTriggers().filter(function (t) { return ['syncFromHR', 'hrSyncMenu_'].indexOf(t.getHandlerFunction()) >= 0; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
function hrSyncMenu_() {
  try { SpreadsheetApp.getUi().createMenu('HR Sync').addItem('Update officers from HR now', 'syncFromHR').addToUi(); } catch (e) { /* no UI when run by a trigger */ }
}

/* ------------------------------------------------------------------ main */
function syncFromHR() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(60000)) throw new Error('Another HR sync is running.');
  try {
    var master = SpreadsheetApp.getActive();
    var res = hrsRun_(hrsReadHR_(), master);
    hrsWriteLog_(master, res);
    return res.summary;
  } finally { lock.releaseLock(); }
}

/** The whole sync on plain data, so that it can also be tested outside Apps Script. */
function hrsRun_(HR, master) {
  var now = hrsNow_(), changes = [], problems = [], summary = {};
  var links = hrsReadLinks_(master);                         // {masterId: {ref, by, on, note, row}}
  var linkRowsNew = [];
  HRS_LEVELS.forEach(function (L) {
    var sh = master.getSheetByName(L.tab);
    var data = sh.getDataRange().getDisplayValues(), hdr = data[0].map(function (h) { return String(h).trim(); });
    var ix = {}; hdr.forEach(function (h, i) { ix[h] = i; });
    var missing = Object.keys(L.cols).map(function (k) { return L.cols[k]; }).filter(function (c) { return !(c in ix); });
    if (missing.length) {                                    // add missing officer columns at the end
      missing.forEach(function (c) { hdr.push(c); ix[c] = hdr.length - 1; data[0].push(c); });
      sh.getRange(1, 1, 1, hdr.length).setValues([hdr]);
      data.forEach(function (r) { while (r.length < hdr.length) r.push(''); });
    }
    var rowsById = {}, units = [];
    for (var i = 1; i < data.length; i++) {
      var id = String(data[i][0]).trim();
      if (!id || id.indexOf('-') < 0) continue;
      var st = ix.Status != null ? String(data[i][ix.Status]) : '';
      var active = !/^(Merged into|Closed)/.test(st);
      rowsById[id] = i;
      if (active) units.push(id);
    }
    var divNames = hrsDivisionNames_(master);
    // eligible HR posts at this level
    var posts = [];
    Object.keys(HR.posts).forEach(function (ref) {
      var p = HR.posts[ref];
      if (p['Cadre'] !== L.cadre || p['Unit Type'] !== L.unitType || p['Wing / Department'] !== 'Supply') return;
      if (L.sub === true && !p['Sub-Division']) return;
      if (L.sub === false && p['Sub-Division']) return;
      posts.push(p);
    });
    var postRefs = {}; posts.forEach(function (p) { postRefs[p['Ref ID']] = true; });
    // links: keep those still valid, drop the rest
    var used = {}, linkedUnits = {};
    units.forEach(function (id) {
      var lk = links[id];
      if (!lk) return;
      if (!postRefs[lk.ref]) { problems.push([L.lvl, id, hrsUnitName_(data, ix, rowsById[id]), 'Linked HR post ' + lk.ref + ' is no longer a ' + L.cadre + ' supply post in the HR sheet; linking again']); delete links[id]; return; }
      if (used[lk.ref]) { problems.push([L.lvl, id, hrsUnitName_(data, ix, rowsById[id]), 'HR post ' + lk.ref + ' is linked to two Master units (' + used[lk.ref] + ' and ' + id + '); please correct the HR Link tab']); return; }
      used[lk.ref] = id; linkedUnits[id] = true;
    });
    // automatic links for units and posts that have none
    var cand = [];
    units.forEach(function (id) {
      if (linkedUnits[id]) return;
      var r = data[rowsById[id]];
      var names = [];
      HRS_NAME_COLS.forEach(function (c) { if (ix[c] != null && r[ix[c]]) String(r[ix[c]]).split('|').forEach(function (x) { if (x.trim()) names.push(x.trim()); }); });
      var parentNames = L.lvl === 'Division' ? names : (L.lvl === 'Circle' ? [] : (divNames[String(r[ix['Division ID']])] || []));
      var empHere = ix[L.cols.emp] != null ? String(r[ix[L.cols.emp]]).trim() : '';
      posts.forEach(function (p) {
        if (used[p['Ref ID']]) return;
        var ds = L.lvl === 'Circle' ? 1 : hrsBest_(parentNames, p['Division']);
        var e = empHere && empHere === p['Employee ID'] ? 1 : 0;
        if (L.lvl !== 'Division' && L.lvl !== 'Circle' && ds < 0.6 && !e) return;   // another division: skip early
        var ns = L.lvl === 'Division' ? ds : hrsBest_(names, p[L.unitCol]);
        var ok = L.lvl === 'Circle' ? ns >= 0.85 : (L.lvl === 'Division' ? ds >= 0.8 : ((ns >= 0.75 && ds >= 0.6) || (e && ns >= 0.5)));
        if (ok) cand.push([ns * 2 + ds + e * 1.5, id, p['Ref ID'], e]);
      });
    });
    cand.sort(function (a, b) { return b[0] - a[0]; });
    cand.forEach(function (c) {
      if (linkedUnits[c[1]] || used[c[2]]) return;
      linkedUnits[c[1]] = true; used[c[2]] = c[1];
      links[c[1]] = {ref: c[2], by: c[3] ? 'auto (Employee ID + name)' : 'auto (name)', on: now, note: ''};
      linkRowsNew.push([c[1], L.lvl, c[2], links[c[1]].by, now, '']);
    });
    units.forEach(function (id) { if (!linkedUnits[id]) problems.push([L.lvl, id, hrsUnitName_(data, ix, rowsById[id]), 'No matching ' + L.cadre + ' post in the HR sheet; officer columns left as they are']); });
    posts.forEach(function (p) { if (!used[p['Ref ID']]) problems.push([L.lvl, p['Ref ID'], [p['Division'], p[L.unitCol]].filter(String).join(' / '), 'HR post has no Master unit; add the unit to the Master or link it in the HR Link tab']); });
    // values
    var touched = {}, nChanged = 0;
    units.forEach(function (id) {
      if (!linkedUnits[id]) return;
      var p = HR.posts[links[id].ref], e = HR.emps[p['Employee ID']] || {};
      var want = hrsWant_(p, e), row = data[rowsById[id]];
      Object.keys(L.cols).forEach(function (k) {
        var col = ix[L.cols[k]], old = String(row[col] == null ? '' : row[col]), nw = want[k];
        if (k === 'mob' && !nw) return;                          // HR has no official number: keep the one we have
        if ((k === 'since' || k === 'order') && !nw && want.st !== 'Vacant') return;
        if (old === nw) return;
        row[col] = nw; touched[col] = true; nChanged++;
        changes.push([L.lvl, id, hrsUnitName_(data, ix, rowsById[id]), L.cols[k], old, nw]);
      });
    });
    Object.keys(touched).forEach(function (c) {                  // write back each changed column as plain text
      c = Number(c);
      var rng = sh.getRange(2, c + 1, data.length - 1, 1);
      rng.setNumberFormat('@');
      rng.setValues(data.slice(1).map(function (r) { return [r[c]]; }));
    });
    summary[L.lvl] = {units: units.length, linked: Object.keys(linkedUnits).length, posts: posts.length, changed: nChanged};
  });
  if (linkRowsNew.length) hrsAppendLinks_(master, linkRowsNew);
  return {when: now, summary: summary, changes: changes, problems: problems, newLinks: linkRowsNew.length};
}

/* ------------------------------------------------------------------ values for one post */
function hrsWant_(p, e) {
  var filled = p['Post Status'] === 'Filled' && p['Employee ID'];
  var st = !filled ? 'Vacant' : /Deput/i.test(e['Status'] || '') ? 'Holder Deputed Elsewhere'
    : /Additional|Look-after/i.test(p['Charge Type'] || '') ? 'Addl. Charge' : 'Filled';
  return {
    name: filled ? String(p['Officer Name (from Employees)'] || '').trim() : HRS.VACANT,
    emp: filled ? p['Employee ID'] : '',
    mob: hrsMob_(p['Directory Mobile (post)']),
    since: filled ? hrsDate_(p['Holder Since']) : '',
    order: filled ? String(p['Order No.'] || '').trim() : '',
    st: st
  };
}
function hrsMob_(v) { return String(v == null ? '' : v).replace(/\.0$/, '').trim(); }
var HRS_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function hrsDate_(v) {
  if (v === '' || v == null) return '';
  var d = null;
  if (Object.prototype.toString.call(v) === '[object Date]') d = v;
  else {
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) d = new Date(+m[3], +m[1] - 1, +m[2]);                 // M/D/YYYY
    else if ((m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{4})$/))) return ('0' + m[1]).slice(-2) + '-' + m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase() + '-' + m[3];
    else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) d = new Date(+m[1], +m[2] - 1, +m[3]);
    else if ((m = s.match(/^(\d{1,2})[.\-](\d{1,2})[.\-](\d{4})$/))) d = new Date(+m[3], +m[2] - 1, +m[1]);   // D.M.YYYY
    else return s;
  }
  if (isNaN(d.getTime())) return '';
  return ('0' + d.getDate()).slice(-2) + '-' + HRS_MON[d.getMonth()] + '-' + d.getFullYear();
}

/* ------------------------------------------------------------------ names */
var HRS_KEY = {};
function hrsKey_(s0) {
  s0 = String(s0 || '');
  if (s0 in HRS_KEY) return HRS_KEY[s0];
  var s = s0.toUpperCase().replace(/&/g, ' AND ');
  s = s.replace(/\bESSD\b|\bESS\b|\bESD\b|\bSECTION\b|\bSUB ?DIVISION\b|\bDIVISION\b|_NEW\b/g, '');
  s = s.replace(/URBAN/g, 'U').replace(/RURAL/g, 'R').replace(/TOWN/g, 'U');
  s = s.replace(/[()\-._,\/]/g, ' ').replace(/\bII\b/g, '2').replace(/\bI\b/g, '1');
  return (HRS_KEY[s0] = s.replace(/\s+/g, ''));
}
var HRS_SIM = {};
function hrsSim_(a, b) {                                     // same as Python's difflib ratio for short names
  a = hrsKey_(a); b = hrsKey_(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  var k = a + '|' + b;
  if (!(k in HRS_SIM)) HRS_SIM[k] = 2 * hrsMatch_(a, b) / (a.length + b.length);
  return HRS_SIM[k];
}
function hrsMatch_(a, b) {
  if (!a.length || !b.length) return 0;
  var best = 0, bi = 0, bj = 0;
  for (var i = 0; i < a.length; i++) for (var j = 0; j < b.length; j++) {
    var k = 0; while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
    if (k > best) { best = k; bi = i; bj = j; }
  }
  if (!best) return 0;
  return best + hrsMatch_(a.slice(0, bi), b.slice(0, bj)) + hrsMatch_(a.slice(bi + best), b.slice(bj + best));
}
function hrsBest_(names, x) { var b = 0; names.forEach(function (n) { var s = hrsSim_(n, x); if (s > b) b = s; }); return b; }
function hrsDivisionNames_(master) {
  if (hrsDivisionNames_.cache) return hrsDivisionNames_.cache;
  var v = master.getSheetByName('Division').getDataRange().getDisplayValues(), h = v[0], out = {};
  for (var i = 1; i < v.length; i++) {
    var names = [];
    HRS_NAME_COLS.forEach(function (c) { var j = h.indexOf(c); if (j >= 0 && v[i][j]) String(v[i][j]).split('|').forEach(function (x) { if (x.trim()) names.push(x.trim()); }); });
    out[v[i][0]] = names;
  }
  return (hrsDivisionNames_.cache = out);
}
function hrsUnitName_(data, ix, i) {
  var r = data[i];
  return [ix['Division'] != null && ix['Standard Name'] !== ix['Division'] ? r[ix['Division']] : '', r[ix['Standard Name']]].filter(String).join(' / ');
}

/* ------------------------------------------------------------------ HR sheet */
function hrsReadHR_() {
  var ss = SpreadsheetApp.openById(HRS.HR_ID), posts = {}, emps = {};
  Object.keys(HRS.DISCOMS).forEach(function (d) {
    hrsRows_(ss.getSheetByName(HRS.DISCOMS[d][0])).forEach(function (r) { if (r['Ref ID']) { r._d = d; posts[r['Ref ID']] = r; } });
    hrsRows_(ss.getSheetByName(HRS.DISCOMS[d][1])).forEach(function (r) { if (r['Employee ID']) emps[r['Employee ID']] = r; });
  });
  return {posts: posts, emps: emps};
}
function hrsRows_(sh) {
  if (!sh) throw new Error('HR tab not found');
  var v = sh.getDataRange().getValues(), h = v[0].map(function (x) { return String(x).trim(); });
  return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i] instanceof Date ? r[i] : String(r[i] == null ? '' : r[i]).trim(); }); return o; });
}

/* ------------------------------------------------------------------ link tab and log */
function hrsReadLinks_(master) {
  var sh = master.getSheetByName(HRS.LINK_TAB), out = {};
  if (!sh) {
    sh = master.insertSheet(HRS.LINK_TAB);
  }
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, 6).setValues([['Master ID', 'Level', 'HR Ref ID', 'Linked by', 'Linked on', 'Note']]);
    sh.setFrozenRows(1);
    return out;
  }
  var v = sh.getDataRange().getDisplayValues();
  for (var i = 1; i < v.length; i++) if (v[i][0] && v[i][2]) out[String(v[i][0]).trim()] = {ref: String(v[i][2]).trim(), by: v[i][3], on: v[i][4], note: v[i][5], row: i + 1};
  return out;
}
function hrsAppendLinks_(master, rows) {
  var sh = master.getSheetByName(HRS.LINK_TAB);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setNumberFormat('@').setValues(rows);
}
function hrsWriteLog_(master, res) {
  var sh = master.getSheetByName(HRS.LOG_TAB) || master.insertSheet(HRS.LOG_TAB);
  sh.clear();
  var out = [['HR Sync – last run ' + res.when, '', '', '', '', '']];
  out.push(['Level', 'Master units', 'Linked to an HR post', 'HR posts', 'Cells changed', '']);
  Object.keys(res.summary).forEach(function (k) { var s = res.summary[k]; out.push([k, s.units, s.linked, s.posts, s.changed, '']); });
  out.push(['New links made today: ' + res.newLinks, '', '', '', '', '']);
  out.push(['', '', '', '', '', '']);
  out.push(['Changes (' + res.changes.length + ')', '', '', '', '', '']);
  out.push(['Level', 'Master ID / HR Ref', 'Unit', 'Field', 'Was', 'Now']);
  res.changes.forEach(function (c) { out.push(c); });
  out.push(['', '', '', '', '', '']);
  out.push(['To look at (' + res.problems.length + ')', '', '', '', '', '']);
  out.push(['Level', 'Master ID / HR Ref', 'Unit', 'What', '', '']);
  res.problems.forEach(function (p) { out.push([p[0], p[1], p[2], p[3], '', '']); });
  sh.getRange(1, 1, out.length, 6).setNumberFormat('@').setValues(out.map(function (r) { return r.map(String); }));
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(12);
  sh.setFrozenRows(2);
}
function hrsNow_() { return Utilities.formatDate(new Date(), HRS.TZ, 'dd-MMM-yyyy HH:mm'); }
