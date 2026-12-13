// The team's four beers clinking once at the end of a game.
import React from "react";
import { avatarOrDefault, describeAvatar } from "../../logic/avatar";
import BeerAvatarView from "./BeerAvatar";

export interface CheersSeat {
  /** Stable id for the seat (player id, or team + role for robots). */
  id: string;
  /** Name or role shown under the beer. */
  label: string;
  avatar: unknown;
}

const CheersClink: React.FC<{ seats: CheersSeat[] }> = ({ seats }) => (
  <div className="cheers cheers--play">
    <div className="cheers-row">
      {seats.map((s) => {
        const avatar = avatarOrDefault(s.avatar, s.id);
        return (
          <div key={s.id} className="cheers-beer">
            <BeerAvatarView avatar={avatar} size={96} title={`${s.label}: ${describeAvatar(avatar)}`} />
            <span>{s.label}</span>
          </div>
        );
      })}
    </div>
    <div className="cheers-word" aria-hidden>
      Cheers!
    </div>
  </div>
);

export default CheersClink;
