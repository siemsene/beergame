import React, { useState } from "react";
import { FirebaseError } from "firebase/app";
import { joinOrResumePlayer } from "../api";

import {
  PLAYER_GAME_CODE_KEY,
  PLAYER_ID_KEY,
  PLAYER_ROLE_KEY,
  PLAYER_TOKEN_KEY,
} from "../utils/playerSession";
import { lookalikeCharsIn, normalizeJoinCode } from "../utils/joinCode";

interface PlayerJoinProps {
  /** Code from a join link or typed on the start page. */
  initialCode?: string;
  onJoined: () => void;
}

const PlayerJoin: React.FC<PlayerJoinProps> = ({ initialCode = "", onJoined }) => {
  const [gameCode, setGameCode] = useState(() => normalizeJoinCode(initialCode));
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const codePreview = gameCode.trim().toUpperCase();
  const namePreview = name.trim();
  const lookalikes = lookalikeCharsIn(codePreview);
  const codeTooShort = codePreview.length > 0 && codePreview.length < 4;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const code = gameCode.trim().toUpperCase();
    const trimmedName = name.trim();
    if (!code) {
      setError("Please enter a session code.");
      return;
    }
    if (!trimmedName) {
      setError("Please enter your name.");
      return;
    }

    setLoading(true);
    try {
      const payload = await joinOrResumePlayer({ gameCode: code, name: trimmedName });
      sessionStorage.setItem(PLAYER_GAME_CODE_KEY, code);
      sessionStorage.setItem(PLAYER_ID_KEY, payload.playerId);
      sessionStorage.setItem(PLAYER_ROLE_KEY, payload.role ? payload.role : "pending");
      sessionStorage.setItem(PLAYER_TOKEN_KEY, payload.sessionToken);
      onJoined();
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      const fbErr = err as FirebaseError;
      const code = fbErr?.code ?? "";
      if (fbErr?.message?.includes("NAME_TAKEN") || code.includes("already-exists")) {
        setError("This name is already in use for this session. Please choose a different name.");
      } else if (code.includes("resource-exhausted")) {
        setError("Too many tries in a short time. Wait a minute, check the session code, and try again.");
      } else if (code.includes("failed-precondition")) {
        setError("This session has ended, so nobody can join it any more. Ask your instructor for the current code.");
      } else if (code.includes("invalid-argument") && /name/i.test(fbErr?.message ?? "")) {
        setError("That name cannot be used. Try a shorter one with plain letters and numbers.");
      } else if (code.includes("not-found") || code.includes("invalid-argument")) {
        setError(
          `There is no session with the code ${codePreview}. Check it against the code your instructor is showing.`
        );
      } else if (code.includes("unavailable") || code.includes("deadline-exceeded") || code.includes("internal")) {
        setError("Could not reach the game. Check your internet connection and try again.");
      } else {
        setError("Could not join the session. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCodeChange = (nextValue: string) => {
    setGameCode(normalizeJoinCode(nextValue));
    setError(null);
  };

  return (
    <section className="panel join-portal">
      <div className="join-layout">
        <aside className="join-intro">
          <h2>Join a Game</h2>
          <p>
            Enter the session code shared by your instructor and the name you want your teammates
            to see.
          </p>
          <div className="join-steps">
            <div className="join-step">
              <span className="chip chip-neutral">Step 1</span>
              <span>Get the session code from your instructor.</span>
            </div>
            <div className="join-step">
              <span className="chip chip-neutral">Step 2</span>
              <span>Pick a name. Use the same one if you ever need to rejoin.</span>
            </div>
            <div className="join-step">
              <span className="chip chip-neutral">Step 3</span>
              <span>Wait in the lobby until your instructor starts the game.</span>
            </div>
          </div>
        </aside>

        <div className="join-form-panel">
          <form onSubmit={handleSubmit} className="join-form">
            <div className="field">
              <label htmlFor="join-session-code">Session code</label>
              <input
                id="join-session-code"
                className="input join-code-input"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                autoFocus={!gameCode}
                value={gameCode}
                onChange={(e) => handleCodeChange(e.target.value)}
                placeholder="ABCD"
                aria-describedby="join-session-code-help"
                required
              />
              <p className="field-help" id="join-session-code-help" aria-live="polite">
                {lookalikes.length > 0 ? (
                  <span className="field-help-warning">
                    Session codes never contain {lookalikes.map((c) => (c === "0" ? "the digit 0" : c === "1" ? "the digit 1" : `the letter ${c}`)).join(" or ")}.
                    Look again: it may be a similar-looking character.
                  </span>
                ) : (
                  "Four letters or digits, shown on your instructor's screen. Capitals are filled in for you."
                )}
              </p>
            </div>

            <div className="field">
              <label htmlFor="join-player-name">Your name</label>
              <input
                id="join-player-name"
                className="input"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                autoFocus={Boolean(gameCode)}
                placeholder="Ava"
                autoComplete="nickname"
                maxLength={32}
                required
              />
            </div>

            <button
              className="btn-primary join-submit-btn"
              type="submit"
              disabled={loading || !codePreview || !namePreview || codeTooShort}
            >
              {loading ? "Joining..." : "Join Game"}
            </button>
          </form>

          <div aria-live="polite">
            {error && <div className="alert alert-error">{error}</div>}
          </div>
        </div>
      </div>
    </section>
  );
};

export default PlayerJoin;
