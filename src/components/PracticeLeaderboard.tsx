import React, { useEffect, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "../firebase";
import { ensurePlayerAuth } from "../api";
import { Role, ROLES } from "../logic/gameModel";
import { formatPracticeScore } from "../logic/practice";
import { avatarOrDefault } from "../logic/avatar";
import BeerAvatarView from "./avatar/BeerAvatar";
import { ROLE_LABELS } from "./charts/chartConstants";
import { describeFirebaseError } from "../utils/firebaseErrors";

const TOP_N = 20;

interface ScoreRow {
  id: string;
  name: string;
  score: number;
  chainCost: number;
  benchmarkCost: number;
  createdAtMs: number | null;
  avatar: unknown;
}

interface PracticeLeaderboardProps {
  /** Role tab to show first. */
  initialRole?: Role;
  /** Entry to highlight (the player's own, just submitted). */
  highlightId?: string | null;
  /** Admins see a remove button on each entry. */
  isAdmin?: boolean;
}

const PracticeLeaderboard: React.FC<PracticeLeaderboardProps> = ({
  initialRole = "retailer",
  highlightId = null,
  isAdmin = false,
}) => {
  const [role, setRole] = useState<Role>(initialRole);
  // Tagged with the role they belong to, so switching tabs shows "loading"
  // until the new role's entries arrive.
  const [loaded, setLoaded] = useState<{ role: Role; rows: ScoreRow[] } | null>(null);
  const [loadError, setLoadError] = useState<{ role: Role; message: string } | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const rows = loaded?.role === role ? loaded.rows : null;
  const error = (loadError?.role === role ? loadError.message : null) ?? removeError;

  useEffect(() => {
    let unsub: (() => void) | null = null;
    let cancelled = false;
    ensurePlayerAuth()
      .then(() => {
        if (cancelled) return;
        const q = query(
          collection(db, "practiceScores"),
          where("role", "==", role),
          orderBy("score", "desc"),
          orderBy("createdAt", "asc"),
          limit(TOP_N)
        );
        unsub = onSnapshot(
          q,
          (snap) => {
            setLoaded({
              role,
              rows: snap.docs.map((d) => {
                const data = d.data() as Record<string, unknown>;
                const created = data.createdAt as { toMillis?: () => number } | null | undefined;
                return {
                  id: d.id,
                  name: typeof data.name === "string" ? data.name : "",
                  score: Number(data.score) || 0,
                  chainCost: Number(data.chainCost) || 0,
                  benchmarkCost: Number(data.benchmarkCost) || 0,
                  createdAtMs: created?.toMillis ? created.toMillis() : null,
                  avatar: data.avatar ?? null,
                };
              }),
            });
          },
          (err) => {
            console.error("practice leaderboard failed", err);
            setLoadError({
              role,
              message: describeFirebaseError(err, "Unable to load the leaderboard right now."),
            });
          }
        );
      })
      .catch((err) => {
        console.error("anonymous sign-in failed", err);
        if (!cancelled) {
          setLoadError({
            role,
            message: describeFirebaseError(err, "Unable to load the leaderboard right now."),
          });
        }
      });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [role]);

  const onRemove = async (row: ScoreRow) => {
    if (!window.confirm(`Remove "${row.name}" from the leaderboard?`)) return;
    try {
      setRemoveError(null);
      await deleteDoc(doc(db, "practiceScores", row.id));
    } catch (err) {
      setRemoveError(describeFirebaseError(err, "Unable to remove that entry."));
    }
  };

  return (
    <div className="practice-leaderboard">
      <div className="tab-row" role="tablist" aria-label="Leaderboard by role">
        {ROLES.map((r) => (
          <button
            key={r}
            type="button"
            className="tab-btn"
            role="tab"
            aria-selected={role === r}
            onClick={() => setRole(r)}
          >
            {ROLE_LABELS[r]}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {!error && rows === null && <p className="text-muted">Loading leaderboard…</p>}

      {!error && rows !== null && rows.length === 0 && (
        <div className="empty-state" style={{ marginTop: "0.75rem" }}>
          No {ROLE_LABELS[role].toLowerCase()} scores yet. Be the first!
        </div>
      )}

      {!error && rows !== null && rows.length > 0 && (
        <div className="table-wrap">
          <table className="data-table practice-leaderboard-table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Name</th>
                <th className="num">vs. typical team</th>
                <th className="num">Chain cost</th>
                <th className="num">Typical team</th>
                <th>Date</th>
                {isAdmin && <th aria-label="Remove" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id} className={row.id === highlightId ? "practice-row-mine" : undefined}>
                  <td className="num">{i + 1}</td>
                  <td>
                    <span className="practice-name-cell">
                      <BeerAvatarView avatar={avatarOrDefault(row.avatar, row.id)} size={32} />
                      {row.name}
                    </span>
                  </td>
                  <td className="num">{formatPracticeScore(row.score)}</td>
                  <td className="num">${row.chainCost.toFixed(2)}</td>
                  <td className="num">${row.benchmarkCost.toFixed(2)}</td>
                  <td>{row.createdAtMs ? new Date(row.createdAtMs).toLocaleDateString() : ""}</td>
                  {isAdmin && (
                    <td>
                      <button type="button" className="btn-danger" onClick={() => onRemove(row)}>
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default PracticeLeaderboard;
