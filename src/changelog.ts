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
