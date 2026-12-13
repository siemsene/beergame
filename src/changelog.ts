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
