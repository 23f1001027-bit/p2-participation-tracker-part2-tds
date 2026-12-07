'use strict';
// Forecast of how many students will have answered by the deadline.
//
// A small, transparent model in three steps (no training, no hidden parameters):
//   1. Anchor:     the course's official count at the Saturday checkpoint (set by the site owner).
//   2. Growth:     how much this tracker's sign-ins have grown since that moment. If the share of
//                  players who sign in here stays roughly steady, the real count grew by the same
//                  factor. (In Part 1 that share stayed between 55% and 59% for the whole last day.)
//   3. Time left:  what share of Part 1's players had answered with the same time left. Dividing the
//                  step-2 estimate by that share projects it to the deadline.
// The range widens the two weakest links: the growth step (+/- NOWCAST_MARGIN) and the assumption
// that Part 2 keeps Part 1's pace (the still-to-come share is scaled by PACE_LOW..PACE_HIGH).
//
// Pure functions only: the server and the backtest script use this same file.

const NOWCAST_MARGIN = 0.05;   // the step-2 estimate was within 4.2% of the truth at every check in the Part 1 replay
const PACE_LOW = 0.65;         // Part 2's players could leave it less late than Part 1's...
const PACE_HIGH = 1.35;        // ...or more late
const MIN_TRACKER_AT_CP = 30;  // below this, sign-in growth is too noisy to use
const MAX_GROWTH = 3;          // a cap, so a burst of sign-ins can't run away with the estimate

function paceShare(pace, hoursLeft) {
  if (hoursLeft <= 0) return 1;
  const i = hoursLeft / pace.stepHours;
  const a = pace.share;
  if (i >= a.length - 1) return 0;
  const lo = Math.floor(i), t = i - lo;
  return a[lo] + (a[lo + 1] - a[lo]) * t;
}

const round10 = (x) => Math.round(x / 10) * 10;

/**
 * @param {object} p
 * @param {object} p.pace            Part 1 pace curve ({ stepHours, share[] })
 * @param {number} p.official        official count at the checkpoint
 * @param {number} p.trackerAtCp     this tracker's count at the checkpoint
 * @param {number} p.trackerNow      this tracker's count now (or at the deadline, once closed)
 * @param {number} p.hoursLeft       hours from now until tracking closes (0 once closed)
 * @param {number} p.hoursLeftAtCp   hours from the checkpoint until tracking closes
 */
function forecast({ pace, official, trackerAtCp, trackerNow, hoursLeft, hoursLeftAtCp }) {
  if (!pace || !(official > 0)) return null;
  hoursLeft = Math.max(0, hoursLeft);
  const useGrowth = trackerAtCp >= MIN_TRACKER_AT_CP && trackerNow >= 0;
  const rawGrowth = useGrowth ? trackerNow / trackerAtCp : 1;
  const growth = Math.min(MAX_GROWTH, Math.max(1, rawGrowth)); // the real count can't go down
  const nowcast = official * growth;
  // Without usable sign-in data, fall back to the checkpoint: time is still measured from there.
  const h = useGrowth ? hoursLeft : hoursLeftAtCp;
  const share = paceShare(pace, h);
  if (!(share > 0.2)) return null; // too early in Part 1's curve to project from
  const toCome = 1 - share;
  const center = nowcast / share;
  const low = Math.max(nowcast * (1 - NOWCAST_MARGIN), (nowcast * (1 - NOWCAST_MARGIN)) / (1 - PACE_LOW * toCome));
  const high = (nowcast * (1 + NOWCAST_MARGIN)) / Math.max(0.2, 1 - PACE_HIGH * toCome);
  return {
    center: round10(center),
    low: Math.max(official, round10(low)),
    high: round10(high),
    nowcast: Math.round(nowcast),
    growth: Math.round(growth * 1000) / 1000,
    growthCapped: rawGrowth > MAX_GROWTH,
    usedSignIns: useGrowth,
    shareByNow: Math.round(share * 1000) / 1000,
    hoursLeft: Math.round(h * 100) / 100,
  };
}

module.exports = { forecast, paceShare, NOWCAST_MARGIN, PACE_LOW, PACE_HIGH, MIN_TRACKER_AT_CP, MAX_GROWTH };
