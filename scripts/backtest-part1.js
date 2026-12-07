'use strict';
// Replays Part 1 through forecast.js to see how the forecast would have done.
//
//   node scripts/backtest-part1.js
//
// Truth: when each of Part 1's 606 players first answered (data/part1-pace.json, from the course's
// published data). Tracker: the Part 1 tracker's sign-ins per 6-hour block (from its final export;
// gross sign-ins, so the level is a little high, but the model only uses growth ratios).
// Part 1 had no official checkpoint, so we pretend the course announced the true count with
// 24 hours left (Sat 5 Dec, midnight), exactly like this time.
//
// Caveat: step 3 (time left) uses Part 1's own pace, so on Part 1 it is right by construction.
// This replay really tests steps 1-2 (growth since the checkpoint) and the range around them.

const path = require('path');
const pace = require(path.join(__dirname, '..', 'data', 'part1-pace.json'));
const { forecast, paceShare } = require(path.join(__dirname, '..', 'forecast.js'));

const FINAL = 606;
// Part 1 tracker sign-ins per 6-hour block, Thu 3 Dec 12:00 IST to Mon 7 Dec 00:00 IST
const blocks = [15, 48, 2, 8, 27, 41, 2, 23, 14, 44, 4, 13, 37, 55];
const cum = [0];
for (const b of blocks) cum.push(cum[cum.length - 1] + b);
const hoursLeftAt = (i) => (blocks.length - i) * 6; // boundary i is 6*i hours after Thu 12:00
const trackerAtHoursLeft = (h) => {
  const x = (blocks.length * 6 - h) / 6; // boundary index, may be fractional
  const lo = Math.floor(x), t = x - lo;
  return lo >= cum.length - 1 ? cum[cum.length - 1] : cum[lo] + (cum[lo + 1] - cum[lo]) * t;
};
const truthAt = (h) => Math.round(FINAL * paceShare(pace, h));

const CP = 24; // hours left at the checkpoint
const official = truthAt(CP);
const trackerAtCp = trackerAtHoursLeft(CP);

console.log(`Checkpoint (24 h left): official ${official}, tracker ${trackerAtCp}\n`);
console.log('time left | true now | step-2 est. (err) | forecast  range       | 606 in range?');
let worst = 0, allIn = true;
for (const h of [24, 18, 12, 8.5, 6, 3, 0]) {
  const trackerNow = trackerAtHoursLeft(h);
  const f = forecast({ pace, official, trackerAtCp, trackerNow, hoursLeft: h, hoursLeftAtCp: CP });
  const truth = truthAt(h);
  const err = (f.nowcast - truth) / truth;
  worst = Math.max(worst, Math.abs(err));
  const inRange = f.low <= FINAL && FINAL <= f.high;
  allIn = allIn && inRange;
  console.log(`${String(h).padStart(5)} h   | ${String(truth).padStart(6)}   | ${String(f.nowcast).padStart(5)} (${(err * 100).toFixed(1).padStart(5)}%)    | ${String(f.center).padStart(5)}  ${String(f.low).padStart(4)}–${String(f.high).padEnd(4)}   | ${inRange ? 'yes' : 'NO'}`);
}
console.log(`\nStep 2 (growth since the checkpoint): worst error ${(worst * 100).toFixed(1)}%.`);
console.log(`The range contained the real answer (606) at every check: ${allIn ? 'yes' : 'no'}.`);

// What a naive "steady pace" projection would have said, for comparison (no Part 1 curve):
const naive = (h) => {
  const trackerNow = trackerAtHoursLeft(h);
  const nowcast = official * trackerNow / trackerAtCp;
  const elapsed = CP - h;
  return elapsed > 0 ? Math.round(nowcast + ((nowcast - official) / elapsed) * h) : null;
};
console.log(`\nFor comparison, straight-line extrapolation from the checkpoint (no Part 1 curve) would have said:`);
for (const h of [18, 12, 6, 3]) console.log(`  ${h} h left: ${naive(h)}`);
