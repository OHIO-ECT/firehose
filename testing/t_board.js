// P7: the faculty board. Pasted lines become rows and the rest is skipped or
// named with a reason; every column sorts on its own and nothing adds marks
// together; the CSV keeps a name with a comma whole and opens a cell that
// looks like a formula with an apostrophe; the board is drawn with a sort
// button on every column and an open button on every environment.
//
// The completion code itself (its check, its refusals, the report line) is
// t_cases.js's job; this reads codes the real encoder made.
//
// Run: /c/Python314/python jsrun.py t_board.js
var NS = window.Firehose, C = NS.codes, K = NS.cases, B = NS.board;
var out = { fails: [], notes: [] };
function ok(n, c, x) { if (!c) out.fails.push(n + (x ? ' :: ' + x : '')); }
function eq(n, got, want) { ok(n, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }
var DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

function codeFor(sc, seed) {
  return C.mintCode({ scaleIdx: sc, familyIdx: 0, faultCountIdx: 0, transportIdx: 1, cases: true }, seed);
}
var w1 = NS.world.build(codeFor(1, 101)), w2 = NS.world.build(codeFor(0, 202));
function done(w, fill) {
  var list = K.build(w);
  var p = list.map(function (c) { return { st: 'solved', q: 1, miss: 0, qs: [c.query] }; });
  if (fill) fill(p);
  return K.completionCode(w, list, p, K.badges(w, list, p));
}
var clean = done(w1);
var messy = done(w1, function (p) {
  p[0] = { st: 'solved', q: 4, miss: 2, qs: [] };
  p[2] = { st: 'revealed', q: 0, miss: 3, qs: [] };
});
var single = done(w2, function (p) { p[4] = { st: 'revealed', q: 2, miss: 0, qs: [] }; });
var typo = clean.slice(0, 10) + (clean.charAt(10) === 'A' ? 'B' : 'A') + clean.slice(11);

var text = [
  'Jordan Lee\t' + clean,
  'Completion  : ' + messy,
  'Lee, Sam,' + single,
  '',
  'notes from the lab',
  'Casey Kim ' + typo,
  'Pat Doe ' + clean,
  'FHC-ABC123',
  'Two Codes ' + messy + ' ' + single,
  '=SUM(1) ' + single
].join('\r\n');
var rd = B.read(text);

// --- reading a paste ------------------------------------------------------------
eq('a row for every line with a good code', rd.rows.map(function (r) { return r.line; }).join(), '1,2,3,7,9,10');
eq('the rest of the line names the row', rd.rows[0].label, 'Jordan Lee');
eq('the report\'s Completion lead is not a name', rd.rows[1].label, 'Line 2');
eq('a name with a comma keeps it', rd.rows[2].label, 'Lee, Sam');
eq('a line with no code is skipped and counted', rd.skipped.join(), '5');
function problem(name, re) { ok(name, rd.problems.some(function (p) { return re.test(p); }), rd.problems.join(' | ')); }
problem('a mistyped code is named, with the student', /^Line 6 \(Casey Kim\): the check characters do not match/);
problem('a code handed in twice is named', /^Lines 1 and 7 hold the same completion code\.$/);
problem('something that only looks like a code is named', /^Line 8: a completion code is FHC- and 22/);
problem('a second code on a line is named', /^Line 9 \(Two Codes\) holds 2 codes; only the first was read\.$/);
eq('and nothing else', rd.problems.length, 6);

var m = rd.rows[1];
ok('the marks come from the code', m.solved === 4 && m.onPar === 3 && m.misses === 5 && m.revealed === 1 && m.queries === 7,
  JSON.stringify(m));
eq('with the environment it was earned in', m.env, w1.code);
eq('and its tier', rd.rows[2].tier, 'Single');

// --- sorting, one mark at a time --------------------------------------------------
B.COLUMNS.forEach(function (col) {
  ok(col.key + ' is not a sum of marks', ['score', 'total', 'points'].indexOf(col.key) < 0);
  [1, -1].forEach(function (dir) {
    var s = B.sorted(rd.rows, col.key, dir), bad = 0;
    for (var i = 1; i < s.length; i++) {
      var a = col.key === 'label' ? s[i - 1].label.toLowerCase() : col.key === 'tier' ? s[i - 1].scaleIdx
        : col.key === 'badges' ? s[i - 1].badges.length : s[i - 1][col.key];
      var b = col.key === 'label' ? s[i].label.toLowerCase() : col.key === 'tier' ? s[i].scaleIdx
        : col.key === 'badges' ? s[i].badges.length : s[i][col.key];
      if ((dir > 0 && a > b) || (dir < 0 && a < b)) bad++;
    }
    eq(col.key + (dir > 0 ? ' up' : ' down') + ' is in order', bad, 0);
  });
});
eq('most solved first, ties by name', B.sorted(rd.rows, 'solved', -1).slice(0, 2).map(function (r) { return r.label; }).join(),
  'Jordan Lee,Pat Doe');
eq('solved sorts down first, misses up', [B.firstDir('solved'), B.firstDir('misses'), B.firstDir('label')].join(), '-1,1,1');
eq('an unknown column sorts by student', B.sorted(rd.rows, 'nope', 1)[0].label, '=SUM(1)');

// --- CSV --------------------------------------------------------------------------
var csv = B.csv(B.sorted(rd.rows, 'label', 1));
var lines = csv.split('\r\n');
eq('a header and a line a student', lines.length - 1, rd.rows.length + 1);
ok('the header names every mark', lines[0].indexOf('Solved,On par,Misses,Revealed,Queries,Badges') >= 0, lines[0]);
ok('a comma in a name is quoted', csv.indexOf('"Lee, Sam",') >= 0);
ok('a formula is opened with an apostrophe', csv.indexOf("'=SUM(1),") >= 0, csv);
ok('every row carries its completion code', rd.rows.every(function (r) { return csv.indexOf(r.code) >= 0; }));

// --- the board as drawn ----------------------------------------------------------
var box = document.createElement('div');
box.appendChild(B.render({ read: rd, key: 'misses', dir: -1 }));
var ths = box.querySelectorAll('thead th');
eq('a column per mark, and the environment', ths.length, B.COLUMNS.length + 1);
eq('a sort button on every mark', box.querySelectorAll('[data-board-sort]').length, B.COLUMNS.length);
var active = box.querySelector('th[aria-sort]');
ok('the sorted column says so', !!active && active.getAttribute('aria-sort') === 'descending'
  && /Misses/.test(active.textContent), active && active.outerHTML);
eq('a row a student', box.querySelectorAll('tbody tr').length, rd.rows.length);
eq('an open button on every environment', box.querySelectorAll('[data-board-open]').length, rd.rows.length);
eq('the rows in the order asked for', box.querySelector('tbody tr').getAttribute('data-board-row'), '2');
eq('every problem listed', box.querySelectorAll('.fh-board-problems li').length, rd.problems.length);
ok('the skipped line counted', /1 line with no completion code was skipped: 5\./.test(box.textContent), box.textContent.slice(-300));
var a = box.querySelector('a[download]');
ok('a CSV download', !!a && a.getAttribute('download') === 'firehose-board.csv' && /^data:text\/csv/.test(a.getAttribute('href')));
ok('no dashes on the board', !DASHES.test(box.textContent) && !DASHES.test(csv));

var empty = document.createElement('div');
empty.appendChild(B.render({ read: B.read(''), key: 'label', dir: 1 }));
ok('an empty board says what to do', /Paste codes above/.test(empty.textContent));
var prose = document.createElement('div');
prose.appendChild(B.render({ read: B.read('a whole report\nwith no code in it'), key: 'label', dir: 1 }));
ok('a paste with no codes says so', /2 lines read, none holding one/.test(prose.textContent), prose.textContent);

out.notes.push(out.fails.length ? (out.fails.length + ' FAILED') : 'ALL PASS');
return out;
