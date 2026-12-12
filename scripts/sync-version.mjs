// Copies the newest version in src/changelog.ts into package.json and
// package-lock.json, so the changelog is the only place a version is written.
// Runs automatically before every build (see "prebuild" in package.json).
import { readFileSync, writeFileSync } from "node:fs";

const changelog = readFileSync(new URL("../src/changelog.ts", import.meta.url), "utf8");
const match = changelog.match(/version:\s*"(\d+)\.(\d+)"/);
if (!match) {
  console.error("sync-version: no version found in src/changelog.ts");
  process.exit(1);
}
const version = `${match[1]}.${match[2]}.0`;

for (const file of ["package.json", "package-lock.json"]) {
  const url = new URL(`../${file}`, import.meta.url);
  const text = readFileSync(url, "utf8");
  const json = JSON.parse(text);
  const root = json.packages?.[""];
  if (json.version === version && (!root || root.version === version)) continue;
  json.version = version;
  if (root) root.version = version;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(url, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`sync-version: ${file} -> ${version}`);
}
