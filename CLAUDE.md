# Beer Game — project notes for Claude

## Changelog and version (required for every user-visible change)

Instructors read `src/changelog.ts` in the dashboard's **What's New** tab. Whenever a
change alters what instructors or players see or experience (features, UI, game rules,
fixes to bugs they could hit), update it in the same piece of work, without being asked:

- Add a new entry at the TOP of `CHANGELOG` with the next version and today's date.
  Bump MINOR (1.0 → 1.1) for improvements and fixes; bump MAJOR (1.x → 2.0) only for
  changes to how a session is run or scored.
- All changes made for one request go into ONE entry. If the top entry was created
  earlier in the same conversation and hasn't been committed, add to it instead of
  creating another version.
- Write each line for instructors, not developers: what changed for them, in plain
  words, tagged `new`, `improved` or `fixed`. No file names, function names or jargon.
- Skip the changelog for changes nobody using the app would notice: refactors, tests,
  lint, docs, dependency bumps, build or deploy tooling.
- Don't edit the version in `package.json` by hand: `scripts/sync-version.mjs` copies it
  from the changelog before every build.
- Mention the new version number in your summary to the user.
