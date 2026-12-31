# The Beer Game

This is an open-source implementation of the classic beer game by Jay Forrester. The beer game is an excellent introduction to supply chain management and illustrates the bullwhip effect to students.

## What the Game Offers

* **Sessions with a code.** Instructors create a session and share its four-character code; students join with the code and a name, with no account.
* **Automatic teams.** Students are assigned to teams and roles at random. Empty seats are filled by robot players ("Beer GPT"), which by default order like typical students, mistakes included, so teams with robots have no built-in advantage. A "steady" robot that passes orders through is available as a setting.
* **Late joiners and drop-outs.** Students who join after the start take over robot seats or wait until the instructor seats them (in a new team if needed). The instructor can replace any student with a robot, for example when someone leaves early.
* **Live monitoring.** The instructor sees which students have ordered, and can open any team or student to follow their stock, backlog and orders week by week.
* **Session settings.** Number of weeks, inventory and backlog cost, the largest order allowed per week, an extra order delay, showing upstream backorders, showing each student their inventory position, and keeping all teams on the same week.
* **Order advisor (optional).** A standard inventory rule (not an AI chatbot) suggests an order. Students can delegate to it, see its recommendation, or see the recommendation with an explanation; the data record whether they followed it.
* **Experiment mode (optional).** Teams are randomly assigned to two to four conditions that differ in what students see, and the debrief compares the conditions with a permutation test.
* **Several rounds.** After a round ends, the instructor can start another round with the same teams and changed settings, and compare the rounds.
* **Debrief material.** A leaderboard with the bullwhip ratio, order charts for every team, a PDF report, and a download of the complete data as CSV files.
* **For students.** A short hands-on tutorial while they wait, a beer avatar they build themselves, and a check that catches typos such as an order of 1,000.
* **Practice mode.** Anyone can play a 30-week game alone against robots from the start page, without a session code, and put a name on a leaderboard.

## Versions and Change Log

Starting with version 1.0, releases are numbered and every change is logged. Instructors can read the log in the **What's New** tab of the instructor dashboard, and the current version is shown at the bottom of the landing page.

To release a change, add a new entry at the top of `src/changelog.ts`. The version shown in the app comes from the newest entry, and every build copies it into `package.json` (`scripts/sync-version.mjs`). When Claude Code makes a user-visible change, it adds the entry itself (see `CLAUDE.md`). Bump the minor number (1.0 → 1.1) for improvements and fixes, and the major number for changes to how a session is run or scored.

## Hosting

I host this version of the game at [beergame.edutool.org](https://beergame.edutool.org). I added a guide on how to set up hosting yourself [here](https://github.com/siemsene/beergame/blob/main/Howtohost.md). Firebase's pay-as-you-go plan is required, but typical classroom use stays within its free limits.

The hosted game runs on cloud services (Firebase). These services are free only up to certain daily usage limits. Above those limits, I incur out-of-pocket costs.

- The hosted game is **free to use** for typical classroom and workshop sizes.
- As a rough guideline, up to about **200 players per day in total across all hosts** fits comfortably within the free tier.
- Above that level, I may incur additional costs for database reads/writes, bandwidth, and related hosting resources.

I reserve the right to:

- Limit or throttle access (for example, limiting new games if daily usage is very high), and/or
- Ask heavy users to share in the actual hosting costs their sessions generate.

## Other Beer Games

You can buy the original beer game materials from the [System Dynamics Society](https://systemdynamics.org/product/supply-chain-game-the-beer-game-complete-game-set/). There are other free online versions of the beer game available, such as those at [Transentis](https://beergame.transentis.com/) or [MA Systems](https://beergame.masystem.se/). There are also paid versions at [HB Online](https://hbsp.harvard.edu/product/7908-HTM-ENG), [Zensimu](https://zensimu.com/p/beer-game/), and [FathomD](https://www.fathomd.com/bdg).

## License

This version of the beer game is open source and has a [Creative Commons license](https://creativecommons.org/licenses/by-sa/4.0/). You can use it for free, and you can modify the code as you see fit; but anything you build on this code has to fall under the same license.

## How to Start a Session

I am currently hosting a version of this code [here](https://beer-game-f65a8.web.app/). You can use it for teaching if you like.

To host a game, you first need an instructor account: click "Request Instructor Access", register, and verify your email address. Once your application is approved you can sign in and create a new session. The session gets a four-character code. The dashboard shows the code in large letters for the projector, plus a join link you can copy that fills the code in. Students join with the code (or the link) and a name. This can be any name, but they should remember it: if they get disconnected after the game has started, they can come back with the same code and name. A student who only reloads the page returns to the game automatically.

You can test this out yourself with multiple browser tabs.

While students join, you can watch the lobby and remove players. Students can take a short tutorial and build a beer avatar while they wait. Review the session settings, then start the game. The app assigns students to teams and roles at random and fills the remaining seats with robot players (called Beer GPT) if the number of students is not divisible by 4.

Keep the instructor dashboard open on the session while the game runs: your browser is what moves each team to its next week once all of its students have ordered. If you close it, teams wait until you open it again.

You can end a round at any time. Sessions and their data are deleted automatically 30 days after they are created, so download what you want to keep.

## Game Rules

The game uses the standard beer game demand and cost data: customers buy 4 units a week for the first four weeks and 8 units a week from week 5 on, every stage starts with 12 units in stock, holding a unit costs $0.50 a week and a unit of backlog costs $1.00 a week. Shipping lead time is 2 weeks, but order lead time is only 1: upstream partners see the order placed in the prior week. With the extra order delay turned on, they see it a week later.

The game lasts 40 weeks unless you change the setting, and can be ended at any time in the instructor dashboard. Upon completion, the instructor sees a leaderboard and order graphs for all supply chains. Each team sees its own total cost and a graph of all orders in its supply chain.

Orders cannot be negative and cannot exceed the largest order per week set for the session (200 unless changed). An order that is far out of line with what the student has seen so far triggers a "did you mean it?" check first.

By default, Beer GPT players order like typical students: they are modelled on the orders of students in past sessions. With the "steady" setting they pass on the order they receive, plus or minus 1.

## Feedback

Provide any general feedback about the game at [this Google doc](https://docs.google.com/document/d/1HgR_ZYDW3X7Hj-f2chM5Yn7ay8UJtEKwUhdIEUQ4YoE/edit?usp=sharing).
