# Robot calibration

Fits the "Like a typical student" robots to how real students ordered in past
sessions, and regenerates `src/logic/robotPersonas.ts`.

## Model

`src/logic/robotOrders.ts`. Sterman's (1989) anchoring-and-adjustment rule plus
order smoothing:

```
with chance repeat:       order = lastOrder                 (habit: same as last week)
with chance passThrough:  order = newest demand signal      (habit: pass it on)
otherwise:
  rule  = forecast + alpha * (stockTarget - netStock - beta * supplyLine)
  order = smoothing * lastOrder + (1 - smoothing) * rule + randomness
```

- habits: each student's share of weeks ordering exactly last week's order, and
  exactly the incoming order (customer demand for the retailer). The rule is
  fitted to the remaining weeks only.

- forecast: exponential smoothing of incoming orders with weight `theta`.
- randomness: Laplace-distributed, proportional to (order + 4), because students'
  deviations grow with order size; times a global `noiseScale`.
- orders of 20+ are rounded to 5s, 50+ to 10s (88% / 76% of real orders are).
- each robot seat plays one fitted student ("persona") for the whole round,
  shrunk toward the typical student for its role. All randomness is seeded from
  team, role, round and week, so re-processing a week gives the same order.

## Steps

```powershell
# 1. Read-only export from Firestore (needs a service-account key; keep it outside the repo)
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\dev\keys\beer-game-admin.json"
node scripts/robot-calibration/export.mjs     # -> scripts/robot-calibration/data/ (git-ignored, anonymised)

# 2. Fit and regenerate src/logic/robotPersonas.ts (~2 minutes)
node scripts/robot-calibration/fit.mjs

# 3. Compare robot teams with real human teams (cost, order swings, zeros, backlogs, persistence)
node scripts/robot-calibration/simulate.mjs
```

Sessions are deleted 30 days after creation, so export soon after a teaching
term. To pool terms, merge the `rounds` arrays of the exported files.

## Notes from the first calibration (2026-12-12, 109 teams, 357 students)

- Teams where anyone ordered more than 1,000 units (13 teams; up to 1e294) are
  left out of the fit; their costs still count in the human benchmark.
- Fitting uses least absolute deviations; least squares was dominated by a few
  panic orders and fitted nothing useful.
- The fitted randomness alone gives robot teams ~5,100 median cost vs 8,090 for
  students, so `fit.mjs` scales randomness (x2.23) until the medians match.
  About x1.3 of that is the known in-sample underestimate (checked by refitting
  synthetic players with known parameters); the rest stands in for behavior the
  rule doesn't capture. Result: robots swing their orders ~1.5-2x more than
  students do, but team costs match across the distribution.
- Since version 1.2 orders are capped (200 per week by default), for robots too.
  The students in this calibration played without a cap. With the cap, robot
  teams' median is ~7,650 (still inside the students' 90% interval), and
  capped students should drop by a similar amount, so the tuning was not redone.
  Recalibrate once there are capped sessions to export.
- Robots are only tuned against the standard setup (40 weeks, 0.5 / 1.0 costs,
  demand 4 then 8, no extra order delay).

## Recalibration with habits (2026-12-13)

- Before, robots had no habits and a noise multiplier of x2.23. Robot retailers
  changed their order by a median 3 units a week (students: 1), passed demand
  through in 5% of weeks (students: 20%), ordered zero twice as often, and their
  late-game orders wandered around 4.5 instead of settling near demand (8).
- Students repeat last week's order in ~40% of weeks and pass on the incoming
  order in ~10% more. With these habits the noise multiplier drops to x1.38, and
  robot retailers match students on pass-through (20% / 20%), big jumps (18% /
  15%), zeros (17% / 13%) and persistence (0.66 / 0.68).
- Upstream robots still swing about 1.5-2x more than students (order sd, peak
  orders); team costs match at the median.
- The exported games were played before version 1.3, when the engine read customer
  demand one week early and used 4 in the last week; `fit.mjs` shifts the
  schedule so the replay reproduces them exactly (all 109 teams replay).
- Tuning uses 4,000 simulated teams: with 1,000, the robot median still varies by
  about +-8% between seed sets.
