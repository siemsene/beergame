import React from "react";
import { CHANGELOG, ChangeKind } from "../changelog";

const KIND_LABEL: Record<ChangeKind, string> = {
  new: "New",
  improved: "Improved",
  fixed: "Fixed",
};

const KIND_CHIP: Record<ChangeKind, string> = {
  new: "chip-success",
  improved: "chip-lobby",
  fixed: "chip-neutral",
};

function formatDate(iso: string): string {
  const parsed = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

const ChangelogPanel: React.FC = () => (
  <section className="panel changelog" aria-labelledby="changelog-title">
    <h2 id="changelog-title">What's New</h2>
    <p className="text-muted">
      Changes to the Beer Game, newest first. Have a request? Contact the site admin.
    </p>
    {CHANGELOG.map((entry) => (
      <article key={entry.version} className="changelog-entry">
        <header className="changelog-entry-header">
          <h3>Version {entry.version}</h3>
          <time className="text-muted" dateTime={entry.date}>
            {formatDate(entry.date)}
          </time>
        </header>
        {entry.summary && <p>{entry.summary}</p>}
        <ul className="changelog-list">
          {entry.changes.map((change) => (
            <li key={change.text}>
              <span className={`chip ${KIND_CHIP[change.kind]}`}>{KIND_LABEL[change.kind]}</span>
              <span>{change.text}</span>
            </li>
          ))}
        </ul>
      </article>
    ))}
  </section>
);

export default ChangelogPanel;
