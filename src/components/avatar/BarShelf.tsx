// Everyone's beers lined up on wooden shelves, names underneath. Used in the
// lobby by students and the instructor (it fills up live as people join).
import React from "react";
import { avatarOrDefault, describeAvatar } from "../../logic/avatar";
import BeerAvatarView from "./BeerAvatar";

export interface ShelfEntry {
  id: string;
  name: string;
  /** Stored avatar (validated here; a seeded random beer if missing). */
  avatar: unknown;
}

interface BarShelfProps {
  entries: ShelfEntry[];
  /** Highlight this player's beer. */
  meId?: string | null;
  /** Height of each beer in px. */
  beerSize?: number;
}

const BarShelf: React.FC<BarShelfProps> = ({ entries, meId = null, beerSize = 64 }) => {
  if (entries.length === 0) return null;
  const rowHeight = beerSize + 40;
  return (
    <ul
      className="bar-shelf"
      aria-label="Everyone's beers"
      style={{ "--shelf-row": `${rowHeight}px`, listStyle: "none", margin: 0 } as React.CSSProperties}
    >
      {entries.map((e) => {
        const avatar = avatarOrDefault(e.avatar, e.id);
        return (
          <li key={e.id} className={`bar-shelf-item${e.id === meId ? " bar-shelf-item--me" : ""}`}>
            <BeerAvatarView avatar={avatar} size={beerSize} title={`${e.name}: ${describeAvatar(avatar)}`} />
            <span className="bar-shelf-name">{e.id === meId ? `${e.name} (you)` : e.name}</span>
          </li>
        );
      })}
    </ul>
  );
};

export default BarShelf;
