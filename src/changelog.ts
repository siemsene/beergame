// Release history shown to instructors in the "What's New" tab.
//
// This file is the single source of truth for the app version: APP_VERSION is
// the newest entry's version. To release a change:
//   1. Add a new entry at the TOP of CHANGELOG (newest first).
//   2. Bump "version" in package.json to match.
// Use MAJOR.MINOR: bump MINOR for improvements and fixes, MAJOR for changes
// that alter how a session is run or scored.

export type ChangeKind = "new" | "improved" | "fixed";

export interface ChangelogEntry {
  version: string;
  /** ISO date (YYYY-MM-DD) the version went live. */
  date: string;
  /** Optional one-line headline for the release. */
  summary?: string;
  changes: { kind: ChangeKind; text: string }[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "2.0",
    date: "2026-12-14",
    summary: "Follow any team live, keep the class on the same week, an optional order advisor, and an experiment mode with a statistical debrief.",
    changes: [
      {
        kind: "new",
        text: "Follow any team live. While a game runs, click a team or a student's name in the team table to see where each seat stands (stock, backlog, what is on order, this week's order) and every order week by week, with charts of orders and stock. It updates as students play and is also available on the results page for the debrief.",
      },
      {
        kind: "new",
        text: "A new session setting, \"Keep all teams on the same week\", holds every team until all teams have placed their orders, so the whole class moves through the weeks together. Teams that are done see that they are waiting for the other teams, and the team table shows how many teams are ready. Leave it off for online classes so each team plays at its own pace. You can switch it at any time.",
      },
      {
        kind: "new",
        text: "An optional order advisor suggests how much to order, using a standard inventory rule on the same numbers the student sees (it is not an AI chatbot and costs nothing to run). Choose how students work with it: Delegation (each week they can let the advisor decide), Recommendation (they see its suggestion and can take it or change it), or Recommendation with explanation (they also see a few sentences on how it got there). The live team view, the downloaded data and the results page show the advice each week and whether students followed it. Off by default.",
      },
      {
        kind: "new",
        text: "Experiment mode: set up two to four conditions that differ in the order advisor, the inventory position display or the upstream backorders display, and teams are randomly and evenly assigned to them when the game starts. Students do not see which condition they are in, and costs and rules are the same for everyone. The results page compares the conditions with a statistical test (team costs, bullwhip, and how often students followed the advisor), explained in plain words, with a chart and warnings when there are too few teams to tell. Downloaded data includes each team's condition.",
      },
    ],
  },
  {
    version: "1.5",
    date: "2026-12-13",
    summary: "Robot players that order more like real students, an optional inventory position display, and faster counters.",
    changes: [
      {
        kind: "improved",
        text: "Robot players now order more like real students. Looking again at past sessions showed that students mostly repeat last week's order or simply pass on what they were asked for, and only now and then change course, sometimes in a panic. The robots now do the same. Robot retailers in particular are much calmer than before; the bullwhip still builds up the chain. Robot teams still cost about as much as student teams. Practice-mode scores are measured against these new robots.",
      },
      {
        kind: "new",
        text: "A new session setting, \"Show inventory position\", shows each student their stock minus backlog plus everything they have on order but not yet received. Students who can see what is already on its way tend to over-order less, so it works well as a change for a second round to compare in the debrief. It is off by default.",
      },
      {
        kind: "improved",
        text: "The numbers on the game screen count up or down quickly even when they are large, instead of ticking one unit at a time, so they are always settled before students place their order.",
      },
    ],
  },
  {
    version: "1.4",
    date: "2026-12-13",
    summary: "Beer avatars, a hands-on tutorial for students, and a practice mode anyone can play without a session.",
    changes: [
      {
        kind: "new",
        text: "Beer avatars. Right after joining a session, students build their own beer: the glass (from a pint to Das Boot), the beer style (Pilsner to Stout and Kriek), haze, foam, how full it is and the bubbles. Or they press \"Surprise me\". They can change it any time while they wait. It only takes a few seconds and is entirely optional: students who skip it get a random beer.",
      },
      {
        kind: "new",
        text: "Bar shelf in the lobby. Everyone's beers line up on a shelf with their names as students join, both on students' waiting screens and in your lobby panel (nice on the projector). Each student's beer also appears next to their team name during the game, and when a team finishes, its four beers clink together: \"Cheers!\" Robot players get a beer too.",
      },
      {
        kind: "new",
        text: "A new session setting, \"Let students build a beer avatar\", turns the beer builder off; everyone then gets a random beer. It is on by default.",
      },
      {
        kind: "new",
        text: "Student tutorial. While students wait in the lobby (or for a seat), they get a short hands-on tour of the game screen on a practice board: what each part shows, how costs work, and placing an order. It explains the screen and the rules only, with no tips on how much to order, so it doesn't give away the lesson of the game. Students can skip it, and can take it again from the waiting screen.",
      },
      {
        kind: "new",
        text: "In the lobby, a new Tutorial column shows whether each student has finished it, skipped it, or not yet, with a count at the top. Students waiting for a seat show their tutorial status too. If you start the game while some students are still in the tutorial, you are asked to confirm first. The tutorial status is also included in the players file of the session download.",
      },
      {
        kind: "new",
        text: "A new session setting, \"Offer students a tutorial\", turns the tutorial off. It is on by default, including for sessions you already created.",
      },
      {
        kind: "new",
        text: "Practice game on the home page. Anyone can play right away, with no session code and no sign-up: they choose to be the retailer, wholesaler, distributor or factory, and robot players who order like typical students run the other three stages. A practice game lasts 30 weeks with the usual costs ($0.50 per unit in stock, $1.00 per unit on backlog). Useful for students to warm up before class or to replay the game afterwards. The practice page offers the same tutorial as class sessions.",
      },
      {
        kind: "new",
        text: "Customer demand in practice games is different every time: it starts at 4 a week, then jumps to a new level (6 to 12) somewhere in weeks 5 to 8, sometimes shifts again later, and varies a little from week to week. Players only see the full demand pattern at the end.",
      },
      {
        kind: "new",
        text: "Practice leaderboard, one per role. Because demand differs between games, players are ranked by how much cheaper their whole supply chain was than a typical student team facing the same demand, not by raw cost. Players can add their name, and their beer, at the end of a game. Admins can remove entries from the leaderboard.",
      },
    ],
  },
  {
    version: "1.3",
    date: "2026-12-13",
    summary: "Customer demand now rises in week 5, as in the classic Beer Game.",
    changes: [
      {
        kind: "fixed",
        text: "Customer demand rose from 4 to 8 one week early, in week 4 instead of week 5. In week 4 the retailer's screen showed a demand of 4, but 8 units were taken from inventory. Demand now stays at 4 through week 4 and rises in week 5, and the retailer's screen always shows the demand that is actually served. Results from earlier sessions had the jump one week early. Thanks to the instructor who reported this.",
      },
    ],
  },
  {
    version: "1.2",
    date: "2026-12-12",
    summary: "Robot players now play like typical students, so robot seats are no longer an advantage.",
    changes: [
      {
        kind: "improved",
        text: "Robots that fill empty seats now order the way students typically do: they chase the latest orders, lose track of what is already on the way, stick with big orders once they panic, and type round numbers. Their behavior is based on about 360 students in past sessions and on published Beer Game research. Each robot has its own style. Until now, teams with a robot finished with less than half the cost of all-student teams; with the new robots, all-robot teams cost about the same as all-student teams in our tests.",
      },
      {
        kind: "new",
        text: "A \"Robot players\" setting lets you choose \"Like a typical student\" (the default) or \"Steady\", the previous behavior that passes on the order it receives. You can change it between rounds, and the data download records which one each round used.",
      },
      {
        kind: "new",
        text: "Orders are now capped at 200 per week for students and robots, so a single runaway order can no longer knock a team out of the game. In past sessions, some students entered orders of 10,000 or more. You can change the cap under \"Largest order per week\" in the session settings.",
      },
      {
        kind: "improved",
        text: "The \"are you sure?\" check for large orders now appears only when an order looks out of line, for example 100 when the incoming order is 8, instead of for every order above 50. It shows the student their incoming order, backlog and last order so a typo is easy to spot. Students clearing a real backlog are no longer interrupted.",
      },
    ],
  },
  {
    version: "1.1",
    date: "2026-12-12",
    summary: "Play several rounds in one session, and no student is left without a seat.",
    changes: [
      {
        kind: "new",
        text: "Start another round with the same teams and session code. After a round ends, change the settings (for example, turn on the extra order delay or show upstream backorders) and click \"Start round 2\". Students move to week 1 automatically.",
      },
      {
        kind: "new",
        text: "Results of earlier rounds stay available: pick a round on the results screen, and the data download includes every round.",
      },
      {
        kind: "fixed",
        text: "Students who arrive after every seat is taken are no longer turned away. They appear in a waiting list on your dashboard, and \"Seat waiting students\" fills robot seats first, then forms new teams.",
      },
      {
        kind: "fixed",
        text: "Students who joined in the moment the game was starting could be stuck on \"Assigning teams\". They are now seated automatically.",
      },
      {
        kind: "improved",
        text: "Students whose role you give to a robot now see a clear message, and can rejoin the waiting list by signing in again with the same name.",
      },
    ],
  },
  {
    version: "1.0",
    date: "2026-12-12",
    summary:
      "First numbered release. Future improvements requested by instructors will be listed here.",
    changes: [
      { kind: "new", text: "Version number and this change log, visible from the instructor dashboard." },
      { kind: "new", text: "Multiple sessions can run in parallel, each with its own join code." },
      { kind: "new", text: "Optional extra order delay (orders arrive upstream at t+2 instead of t+1)." },
      { kind: "new", text: "Optional backlog visibility, so downstream partners can see upstream backorders." },
      { kind: "new", text: "Robot players can replace absent or duplicate players, and late joiners can take over a robot seat." },
      { kind: "new", text: "End-of-game leaderboard, charts, and PDF/CSV downloads of session results." },
      { kind: "improved", text: "Mobile and tablet support for players." },
      { kind: "improved", text: "Instructor registration with email verification and admin approval." },
      { kind: "improved", text: "Order safeguards: negative orders become 0, and orders above 50 ask for confirmation." },
    ],
  },
];

export const APP_VERSION = CHANGELOG[0].version;
