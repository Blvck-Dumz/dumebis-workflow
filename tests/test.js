// Tests run against the CALC block extracted from the shipped dashboard.html,
// so what is tested is exactly what ships. Run: node tests/test.js
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
const m = html.match(/const CALC = \(\(\) => \{[\s\S]*?\n\}\)\(\);/);
if (!m) { console.error('Could not find CALC block in dashboard.html'); process.exit(1); }
const C = new Function(m[0] + '; return CALC;')();

// The current rota (Mon..Sun per week), anchor Monday 2026-08-17 = W1D1
const ROTA = {
  job: 'Grace Eyre',
  anchor: '2026-08-17',
  weeks: [
    [ {start:'11:00',end:'19:00'}, {start:'09:00',end:'17:00'}, null, {start:'15:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'14:30'}, null, null ],
    [ {start:'15:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'15:00'}, null, null, null, {start:'15:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'15:00'} ],
    [ {start:'11:00',end:'19:00'}, {start:'10:00',end:'18:00'}, {start:'09:00',end:'17:00'}, null, null, {start:'14:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'15:00'} ],
    [ {start:'09:00',end:'18:00'}, {start:'11:00',end:'19:00'}, null, null, {start:'14:00',end:'23:00',sleepIn:true,provisional:true,note:'W4 hours pending team-leader confirmation'}, {start:'07:00',end:'15:00'}, null ],
    [ {start:'15:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'15:00'}, {start:'09:00',end:'17:00'}, {start:'11:00',end:'19:00'}, {start:'09:00',end:'16:00'}, null, null ],
    [ {start:'09:00',end:'17:00'}, {start:'09:00',end:'17:00'}, {start:'10:00',end:'18:00'}, {start:'15:00',end:'23:00',sleepIn:true}, {start:'07:00',end:'15:00'}, null, null ],
  ],
};

const dm = C.makeDateMath(ROTA.anchor);
let pass = 0, fail = 0;
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; } else { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}

// Commitments for a week with a generous buffer (rota only unless bank given)
function ctx(weekStart, bank = []) {
  return C.expandRota(ROTA, dm, weekStart - 3, weekStart + 10).concat(bank);
}

// --- 1-6: verified weekly waking-hour fixtures ---
const wakingWant = [31.5, 32, 41, 34, 39, 40];
for (let w = 0; w < 6; w++) {
  const st = C.weekStats(w * 7, ctx(w * 7), dm);
  eq(`W${w+1} waking`, st.waking, wakingWant[w]);
}

// --- 7: cycle total 217.5 ---
let total = 0;
for (let w = 0; w < 6; w++) total += C.weekStats(w * 7, ctx(w * 7), dm).waking;
eq('cycle total waking', total, 217.5);

// --- 8-10: occupied/free fixtures ---
eq('W1 committed', C.weekStats(0, ctx(0), dm).committed, 39.5);
eq('W1 free', C.weekStats(0, ctx(0), dm).free, 128.5);
eq('W2 committed', C.weekStats(7, ctx(7), dm).committed, 48);
eq('W2 free', C.weekStats(7, ctx(7), dm).free, 120);

// --- 11: acceptance — week of 17 Aug day-by-day ---
const wk1 = ctx(0);
const shifts1 = wk1.filter(s => C.hmToMin, true) && wk1;
const byDay = d => wk1.filter(s => dm.isoToDay(s.date) === d);
eq('Mon shift', [C.minToHM(byDay(0)[0].start), C.minToHM(byDay(0)[0].end)], ['11:00','19:00']);
eq('Tue shift', [C.minToHM(byDay(1)[0].start), C.minToHM(byDay(1)[0].end)], ['09:00','17:00']);
eq('Thu SI occupiedEnd is Fri 07:00', byDay(3)[0].occupiedEnd, 4 * C.DAY + 7 * 60);
eq('Fri shift', [C.minToHM(byDay(4)[0].start), C.minToHM(byDay(4)[0].end)], ['07:00','14:30']);

const R11 = 11 * 60; // legacy fixtures ran under the 11h rest rule
const wed = C.pickableWindow(2, wk1, R11);
eq('Wed pickable', wed.state, 'pickable');
eq('Wed free from 04:00', C.minToHM(wed.earliest), '04:00');
const sat = C.pickableWindow(5, wk1, R11);
eq('Sat pickable', sat.state, 'pickable');
eq('Sat free from 01:30', C.minToHM(sat.earliest), '01:30');
eq('Sun pickable', C.pickableWindow(6, wk1, R11).state, 'pickable');
eq('Mon working', C.pickableWindow(0, wk1, R11).state, 'working');
eq('Thu working', C.pickableWindow(3, wk1, R11).state, 'working');
eq('W1 pickable count', C.weekStats(0, wk1, dm, R11).pickableDays, 3);

// --- 12: acceptance — Fri 00:00-06:00 hard-blocked by sleep-in ---
const friNight = C.bankInstance(dm, { id:'b1', job:'Bank A', date:'2026-08-21', start:'00:00', end:'06:00' });
const v1 = C.validateBank(friNight, wk1);
eq('Fri 00-06 blocked', v1.ok, false);
eq('Fri 00-06 names sleep-in', v1.hard[0].sleepIn, true);

// --- 13: acceptance — Thu 00:00-05:00 warns 10h rest ---
const thuNight = C.bankInstance(dm, { id:'b2', job:'Bank A', date:'2026-08-20', start:'00:00', end:'05:00' });
const v2 = C.validateBank(thuNight, wk1, R11);
eq('Thu 00-05 allowed', v2.ok, true);
eq('Thu 00-05 warns', v2.warnings.length > 0, true);
eq('Thu 00-05 message', v2.warnings[0].message, 'Only 10h rest before Grace Eyre');

// --- 14: acceptance — week of 28 Sep 2026 identical to Week 1 ---
const d28 = dm.isoToDay('2026-09-28');
eq('28 Sep is a Monday week start', C.weekStartOf(d28), d28);
eq('28 Sep cycle week', C.cycleWeek(d28, 6), 0);
const wk7 = ctx(d28);
const sig = list => list.filter(s => dm.isoToDay(s.date) >= d28 && dm.isoToDay(s.date) < d28 + 7)
  .map(s => [dm.isoToDay(s.date) - d28, s.start - d28 * C.DAY, s.end - d28 * C.DAY, s.sleepIn]);
const sig1 = wk1.filter(s => dm.isoToDay(s.date) >= 0 && dm.isoToDay(s.date) < 7)
  .map(s => [dm.isoToDay(s.date), s.start, s.end, s.sleepIn]);
eq('cycle repeats', sig(wk7), sig1);

// --- 15: no shifts before the anchor ---
eq('no pre-anchor shifts', C.expandRota(ROTA, dm, -14, 0).length, 0);

// --- 16: bank shift crossing midnight ends next day ---
const cross = C.bankInstance(dm, { id:'b3', job:'Bank A', date:'2026-08-19', start:'22:00', end:'03:00' });
eq('cross-midnight end', cross.end - cross.start, 5 * 60);
eq('cross-midnight ends next day', cross.end, 3 * C.DAY + 3 * 60);

// --- 17: exactly 11h rest -> no warning ---
// Wed shift ending 04:00 Thu, Thu rota starts 15:00 -> exactly 11h
const exact = C.bankInstance(dm, { id:'b4', job:'Bank A', date:'2026-08-19', start:'20:00', end:'04:00' });
const v3 = C.validateBank(exact, wk1, R11);
eq('exactly 11h ok', v3.ok, true);
eq('exactly 11h no warning', v3.warnings.length, 0);

// --- 18: warning AFTER a commitment (sleep-in occupied end) ---
// Sat 28 Aug week? Use W1 Fri: shift ends 14:30; bank Fri 20:00-23:00 -> 5.5h after
const friEve = C.bankInstance(dm, { id:'b5', job:'Bank A', date:'2026-08-21', start:'20:00', end:'23:00' });
const v4 = C.validateBank(friEve, wk1, R11);
eq('Fri eve allowed', v4.ok, true);
eq('Fri eve warns after', v4.warnings[0].message, 'Only 5h 30m rest after Grace Eyre');

// --- 19: rest-tight day (window < 4h) ---
// Synthetic: commitments Tue until 22:00 occupied, Thu starts 05:00 ->
// Wed window = 09:00..18:00 = 9h -> pickable; tighten: Tue until 23:30, Thu 07:00
// -> Wed 10:30..20:00 = 9.5h. Make truly tight: prev occupied to Wed 00:00+... use
// prev SI ending Wed 07:00? Rota W5: Mon SI ends Tue 07:00, Tue shift 07:00-15:00.
// Synthetic commitments instead:
const tight = [
  { id:'t1', job:'X', date:'2026-08-18', start: 1*C.DAY + 20*60, end: 2*C.DAY - 60, occupiedEnd: 2*C.DAY + 10*60, sleepIn:true, provisional:false, source:'rota' },
  { id:'t2', job:'X', date:'2026-08-21', start: 3*C.DAY + 60, end: 3*C.DAY + 9*60, occupiedEnd: 3*C.DAY + 9*60, sleepIn:false, provisional:false, source:'rota' },
];
// Day 2 (Wed): waking tail 00:00-23:00? t1 waking ends 23:00 Tue (2*DAY-60) -> ok free Wed.
// earliest = max(Wed00:00, Wed10:00+11h=Wed21:00)=21:00; latest = min(Thu00:00, Thu01:00-11h=Wed14:00)=14:00 -> window<0 -> rest
eq('tight day is rest', C.pickableWindow(2, tight, R11).state, 'rest');

// --- 20: committed clipping across week boundary ---
// Bank Sun 23:00 -> Mon 03:00 (crosses into next week): W committed includes 1h, next week 3h
const sunCross = C.bankInstance(dm, { id:'b6', job:'Bank A', date:'2026-08-23', start:'23:00', end:'03:00' });
const stW1 = C.weekStats(0, ctx(0, [sunCross]), dm);
const stW2 = C.weekStats(7, ctx(7, [sunCross]), dm);
eq('W1 committed +1h', stW1.committed, 40.5);
eq('W2 committed +3h', stW2.committed, 51);
eq('W1 waking includes full cross shift', stW1.waking, 35.5);

// --- 21: SI occupied tail does not overlap the 07:00 morning shift ---
const wk2 = ctx(7);
const monSI = wk2.find(s => s.date === '2026-08-24');
const tue7 = wk2.find(s => s.date === '2026-08-25');
eq('SI tail meets 07:00 start exactly', monSI.occupiedEnd, tue7.start);

// --- 22: bank starting exactly at occupiedEnd is not an overlap ---
const at7 = C.bankInstance(dm, { id:'b7', job:'Bank A', date:'2026-08-21', start:'07:00', end:'09:00' });
// (overlaps Fri rota shift though — check against SI-only list)
const siOnly = wk1.filter(s => s.date === '2026-08-20');
eq('start at occupiedEnd ok', C.validateBank(at7, siOnly).ok, true);

// --- 23: provisional flag ---
const wk4 = ctx(21);
const st4 = C.weekStats(21, wk4, dm);
eq('W4 provisional count', st4.provisional, 1);
eq('W4 Fri provisional flagged', wk4.find(s => s.date === '2026-09-11').provisional, true);

// --- 24: pickable window clipped to day (latest end) ---
// W1 Wed latest = Thu 15:00 - 11h = Thu 04:00 -> clip to Wed 24:00
eq('Wed latest clipped to midnight', wed.latest, 3 * C.DAY);

// --- 25: rest rule OFF (restMin = 0, the new default) ---
const wed0 = C.pickableWindow(2, wk1, 0);
eq('restOff Wed pickable', wed0.state, 'pickable');
eq('restOff Wed free all day', [wed0.earliest, wed0.latest], [2 * C.DAY, 3 * C.DAY]);
const v0 = C.validateBank(thuNight, wk1, 0);
eq('restOff Thu 00-05 no warning', [v0.ok, v0.warnings.length], [true, 0]);
eq('restOff W1 pickable count', C.weekStats(0, wk1, dm, 0).pickableDays, 3);
// omitting restMin behaves as 0
eq('default restMin is 0', C.pickableWindow(2, wk1).earliest, 2 * C.DAY);
// hard overlap still detected with rule off (Aug 24 night vs W2 Mon sleep-in)
const night24 = C.bankInstance(dm, { id:'n24', job:'B&H City Council', date:'2026-08-24', start:'21:30', end:'08:30' });
const v24 = C.validateBank(night24, ctx(7), 0);
eq('Aug 24 night clashes with SI', v24.ok, false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
