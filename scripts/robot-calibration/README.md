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
  target = calm + (stockTarget - calm) * pressure
  rule   = forecast + alpha * (target - netStock - beta * supplyLine)
  order  = smoothing * lastOrder + (1 - smoothing) * rule + randomness
```

- `calm` is the position every stage starts in (12 in stock, plus `beta` times
  the 8 units on the way), so a player who has seen nothing happen orders the
  forecast. `pressure` runs from 0 to 1 as the lowest net stock the player has
  had falls from 12 to `-PRESSURE_DEPTH`, and never goes back down. The
  persona's `stockTarget` is therefore the target *under pressure*.
- While a player is *undisturbed* (every demand signal so far the same, stock
  never below 12), the habit shares and the randomness are those measured on
  such weeks for all students together (`calmRepeat`, `calmPassThrough`,
  `calmNoise`), not the persona's own, and `noiseScale` does not apply.

- habits: each student's share of weeks ordering exactly last week's order, and
  exactly the incoming order (customer demand for the retailer). The rule is
  fitted to the remaining weeks only.

- forecast: exponential smoothing of incoming orders with weight `theta`.
- randomness: Laplace-distributed, proportional to (order + 4), because students'
  deviations grow with order size; times a global `noiseScale`, set so that a
  robot sitting in a real student's seat spreads its orders as much as that
  student did (see "Peak orders" below).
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

## Calm until the demand change arrives (2026-12-17)

- Reported from a practice game: a robot wholesaler ordered 200 almost at once.
  The data agreed that this was wrong. In weeks 1-4, 0-2% of students upstream
  of the retailer ordered 20 or more; robots did in 9-12% of games by week 4.
- Cause: each persona had one fixed stock target, fitted mostly on the weeks
  after the bullwhip had hit that student (calm weeks are mostly habit weeks,
  which the rule fit leaves out). A student who stockpiled under pressure
  became a robot that stockpiled from week 1. Habit shares and randomness were
  also the same in every week, while students who have seen nothing happen
  repeat their order far more (74% of weeks, against 36% later).
- Students' ordering depends on what they have been through: with stock never
  below 12, under 1% of orders are 20 or more; after a backlog of 8-20, 21%;
  after more than 50, 39%. See the model section for how this is built in
  (stockpiling as a response to shortage: Sterman & Dogan 2015, Journal of
  Operations Management 39-40).
- `PRESSURE_DEPTH` (40) is only weakly pinned down: the rule's total miss falls
  slowly from depth 0 to 80 (about 1.5%). `FIT_PRESSURE_DEPTH=<n> node
  scripts/robot-calibration/fit.mjs` tries another value without writing.
- After this refit, with randomness still tuned to team cost (multiplier x1.5):
  orders of 20+ in week 4 were down to 2-3% of upstream robots, but peak orders
  were still about 1.5-2x students'. That is dealt with in the next section.

## Peak orders: randomness tuned on order spread, not team cost (2026-12-17)

- Problem: robots' largest orders were about 1.5-2x students' (medians, whole
  robot teams vs the 49 standard all-student teams: retailer 30 vs 21,
  wholesaler 60 vs 40, distributor 90 vs 50, factory 140 vs 74).
- Cause: the noise multiplier. It was tuned until whole robot teams cost what
  student teams cost, which took x1.5. But the shape and size of students'
  randomness is already right at x1 (their misses are Laplace-like and
  proportional to order size at every order size), so the extra half was pure
  inflation, and it compounds from stage to stage.
- New tuning target, in `fit.mjs`: one robot takes a real student's seat while
  the other three seats replay those students' real orders; the multiplier is
  chosen so the spread (sd) of the robot's orders over the game matches the
  student's, summed over roles. This measures the decision rule alone, with no
  feedback between robots. Result: x0.8.
- Whole robot teams after the refit vs students (medians): largest order
  retailer 20 vs 21, wholesaler 40 vs 40, distributor 70 vs 50, factory 90 vs
  74; quartiles and 90th percentiles are close for all four. Order spread:
  6.0 vs 6.1, 11.3 vs 11.5, 17.9 vs 13.4, 24.3 vs 20.3. Early weeks improved
  further (orders of 20+ in week 4: 0-2% of robots; first week with 20+ within
  two weeks of students at the 10th percentile and one week at the median,
  except retailers, where the robot median is week 20 against week 16).
- Cost is now only a check, and robot teams are cheaper: median 6,280 against
  7,890 for the 49 student teams (8,090 with the four nonsense-order teams),
  below the 90% interval of the students' median. Seat for seat a robot costs
  10-20% less than the student it replaces while ordering as much and swinging
  as much, so students lose money in some way the rule does not have. Not
  found yet; adding randomness is not the answer.
- Distributors are the one role still off (spread 18 vs 13, total ordered 19%
  above the student in the same seat, at any multiplier). Distributors in
  standard 40-week games fit a gentler rule (alpha 0.2, beta 0.6) than those in
  shorter games or teams with a robot (alpha 0.4-0.47); the personas pool all
  of them, while the comparison is with the standard games only.
- `FIT_DUMP=<file>` writes every fitted student (with their session type and
  each worked-out order next to the rule's prediction) for this kind of check.
