// Practice mode: play one role against three robot partners, no session needed.
// The game runs entirely in the browser; the server only issues the random
// seed and, on submission, replays the game to score it for the leaderboard.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { startPracticeGame, submitPracticeScore, PracticeSubmitResponse } from "../api";
import { GameConfig, Role, ROLES, TeamState } from "../logic/gameModel";
import {
  formatPracticeScore,
  ordersFromTeam,
  PRACTICE_WEEKS,
  practiceConfig,
  practiceStep,
  replayPractice,
  scorePractice,
} from "../logic/practice";
import { ROBOT_PERSONAS } from "../logic/robotPersonas";
import { describeFirebaseError } from "../utils/firebaseErrors";
import { PlayerBoard } from "./PlayerView";
import PracticeLeaderboard from "./PracticeLeaderboard";
import TeamOrdersLineChart from "./charts/TeamOrdersLineChart";
import TutorialScreen from "./tutorial/Tutorial";
import BeerAvatarView from "./avatar/BeerAvatar";
import BeerBuilder from "./avatar/BeerBuilder";
import CheersClink from "./avatar/CheersClink";
import { BeerAvatar, describeAvatar, randomAvatar } from "../logic/avatar";
import { readLastAvatar, rememberAvatar } from "../utils/avatarStorage";
import { ROLE_LABELS } from "./charts/chartConstants";

const STORAGE_KEY = "beerGame_practice_run";
const NAME_KEY = "beerGame_practice_name";
const TUTORIAL_KEY = "beerGame_practice_tutorial";
/** Set (per browser tab) while the results of a finished game are on screen. */
const RESULTS_OPEN_KEY = "beerGame_practice_results_open";
/** Short pause after an order so the board shows "submitted" before the week advances. */
const ADVANCE_DELAY_MS = 500;

const ROLE_BLURBS: Record<Role, string> = {
  retailer: "Sell beer to customers. You see customer demand first-hand.",
  wholesaler: "Supply the retailer and order from the distributor.",
  distributor: "Supply the wholesaler and order from the factory.",
  factory: "Brew the beer. Production takes two weeks to arrive.",
};

interface StoredRun {
  runId: string;
  seed: number;
  role: Role;
  orders: number[];
  submitted?: PracticeSubmitResponse & { name: string };
}

interface ActiveRun {
  runId: string;
  seed: number;
  role: Role;
  config: GameConfig;
  team: TeamState;
  submitted?: StoredRun["submitted"];
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as string[]).includes(value);
}

function readStoredRun(): StoredRun | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredRun>;
    if (
      typeof data.runId !== "string" ||
      typeof data.seed !== "number" ||
      !isRole(data.role) ||
      !Array.isArray(data.orders) ||
      !data.orders.every((o) => typeof o === "number")
    ) {
      return null;
    }
    return data as StoredRun;
  } catch {
    return null;
  }
}

function writeStoredRun(run: StoredRun | null) {
  try {
    if (run) localStorage.setItem(STORAGE_KEY, JSON.stringify(run));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): the game just can't resume after a reload.
  }
}

function readResultsOpen(): string | null {
  try {
    return sessionStorage.getItem(RESULTS_OPEN_KEY);
  } catch {
    return null;
  }
}

function writeResultsOpen(runId: string | null) {
  try {
    if (runId) sessionStorage.setItem(RESULTS_OPEN_KEY, runId);
    else sessionStorage.removeItem(RESULTS_OPEN_KEY);
  } catch {
    // ignore
  }
}

/**
 * A game in progress always resumes. A finished game only comes back if its
 * results were on screen when the page reloaded and the score has not been
 * added to the leaderboard yet (so a reload cannot cost someone their score).
 * Anyone else returning to practice mode starts fresh instead of finding their
 * old results.
 */
function restoreRun(): ActiveRun | null {
  const stored = readStoredRun();
  if (!stored) return null;
  const config = practiceConfig(stored.seed);
  const finished = stored.orders.length >= config.nWeeks;
  if (finished && (stored.submitted || readResultsOpen() !== stored.runId)) {
    writeStoredRun(null);
    return null;
  }
  return {
    runId: stored.runId,
    seed: stored.seed,
    role: stored.role,
    config,
    team: replayPractice(stored.runId, stored.seed, stored.role, stored.orders),
    submitted: stored.submitted,
  };
}

function readTutorialSeen(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === "1";
  } catch {
    return false;
  }
}

function readStoredName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

interface PracticeModeProps {
  isAdmin?: boolean;
}

const PracticeMode: React.FC<PracticeModeProps> = ({ isAdmin = false }) => {
  const [run, setRun] = useState<ActiveRun | null>(restoreRun);
  const [starting, setStarting] = useState<Role | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialSeen, setTutorialSeen] = useState(readTutorialSeen);
  const [beer, setBeer] = useState<BeerAvatar>(() => readLastAvatar() ?? randomAvatar());
  const [builderOpen, setBuilderOpen] = useState(false);
  const advanceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
    };
  }, []);

  // Remember that the results are on screen, so a reload keeps them; leaving
  // practice mode forgets it, so the next visit starts with a new game.
  const finishedRunId = run && run.team.currentWeek > run.config.nWeeks ? run.runId : null;
  useEffect(() => {
    if (!finishedRunId) return;
    writeResultsOpen(finishedRunId);
    return () => writeResultsOpen(null);
  }, [finishedRunId]);

  const onStart = async (role: Role) => {
    setStarting(role);
    setStartError(null);
    try {
      const started = await startPracticeGame({ role });
      const next: ActiveRun = {
        runId: started.runId,
        seed: started.seed,
        role,
        config: practiceConfig(started.seed),
        team: replayPractice(started.runId, started.seed, role, []),
      };
      writeStoredRun({ runId: next.runId, seed: next.seed, role, orders: [] });
      setRun(next);
    } catch (err) {
      console.error("startPracticeGame failed", err);
      setStartError(describeFirebaseError(err, "Unable to start a practice game. Try again in a moment."));
    } finally {
      setStarting(null);
    }
  };

  const onSubmitOrder = (order: number) => {
    if (!run || run.team.ordersSubmitted?.[run.role]) return;
    const before = run.team;
    // Show the order as submitted, then play the week.
    setRun({ ...run, team: { ...before, ordersSubmitted: { [run.role]: true } } });
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      const team = practiceStep(before, run.config, run.role, order);
      writeStoredRun({
        runId: run.runId,
        seed: run.seed,
        role: run.role,
        orders: ordersFromTeam(team, run.role),
      });
      setRun({ ...run, team });
    }, ADVANCE_DELAY_MS);
  };

  const onQuit = () => {
    if (!window.confirm("Quit this practice game? Your progress will be lost.")) return;
    if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
    writeStoredRun(null);
    setRun(null);
  };

  const onPlayAgain = () => {
    writeStoredRun(null);
    setRun(null);
  };

  if (!run && tutorialOpen) {
    const close = () => {
      setTutorialOpen(false);
      setTutorialSeen(true);
      try {
        localStorage.setItem(TUTORIAL_KEY, "1");
      } catch {
        // ignore
      }
    };
    return (
      <TutorialScreen
        playerName="You"
        avatar={beer}
        onDone={close}
        onSkip={close}
        finalText={
          <>
            That&apos;s all there is to it. Now choose a role and play a full {PRACTICE_WEEKS}-week
            practice game.
          </>
        }
      />
    );
  }

  if (!run && builderOpen) {
    return (
      <BeerBuilder
        initial={beer}
        heading="Your beer"
        doneLabel="Save"
        onCancel={() => setBuilderOpen(false)}
        onDone={(next) => {
          setBeer(next);
          rememberAvatar(next);
          setBuilderOpen(false);
        }}
      />
    );
  }

  if (!run) {
    return (
      <PracticeSetup
        beer={beer}
        onEditBeer={() => setBuilderOpen(true)}
        starting={starting}
        error={startError}
        onStart={onStart}
        isAdmin={isAdmin}
        tutorialSeen={tutorialSeen}
        onOpenTutorial={() => setTutorialOpen(true)}
      />
    );
  }

  if (run.team.currentWeek > run.config.nWeeks) {
    return (
      <PracticeResults
        run={run}
        beer={beer}
        isAdmin={isAdmin}
        onSubmitted={(submitted) => {
          const updated = { ...run, submitted };
          setRun(updated);
          writeStoredRun({
            runId: run.runId,
            seed: run.seed,
            role: run.role,
            orders: ordersFromTeam(run.team, run.role),
            submitted,
          });
        }}
        onPlayAgain={onPlayAgain}
      />
    );
  }

  return (
    <div className="dashboard-stack">
      <div className="practice-play-bar">
        <span className="text-muted">
          Practice game · week {run.team.currentWeek} of {run.config.nWeeks}
        </span>
        <button type="button" className="btn-subtle" onClick={onQuit}>
          Quit practice game
        </button>
      </div>
      <PlayerBoard
        key={run.runId}
        team={run.team}
        role={run.role}
        playerName="You"
        config={run.config}
        onSubmitOrder={onSubmitOrder}
        orderAlreadySubmitted={!!run.team.ordersSubmitted?.[run.role]}
        connectionHealthy
        showDisconnectOverlay={false}
        avatar={beer}
      />
    </div>
  );
};

// ---- setup ------------------------------------------------------------------

interface PracticeSetupProps {
  starting: Role | null;
  error: string | null;
  onStart: (role: Role) => void;
  isAdmin: boolean;
  tutorialSeen: boolean;
  onOpenTutorial: () => void;
  beer: BeerAvatar;
  onEditBeer: () => void;
}

const PracticeSetup: React.FC<PracticeSetupProps> = ({
  starting,
  error,
  onStart,
  isAdmin,
  tutorialSeen,
  onOpenTutorial,
  beer,
  onEditBeer,
}) => (
  <div className="dashboard-stack">
    <div className="panel dashboard-stack">
      <div className="section-header">
        <div>
          <h2>Practice game</h2>
          <p>Play the Beer Game on your own. No session code or sign-up needed.</p>
        </div>
      </div>
      <ul className="practice-rules">
        <li>
          You run one stage of a four-stage beer supply chain for <strong>{PRACTICE_WEEKS} weeks</strong>.
          Robot players, who order the way typical students do, run the other three stages.
        </li>
        <li>
          Each week you see your incoming order and decide how much to order from your supplier.
          Shipments take <strong>two weeks</strong> to arrive.
        </li>
        <li>
          Every unit in stock costs <strong>$0.50</strong> a week; every unit on backlog (ordered but
          not delivered) costs <strong>$1.00</strong> a week.
        </li>
        <li>
          Customer demand changes during the game, and it is different every time. Nobody in the
          chain knows it in advance.
        </li>
        <li>
          Your goal: the lowest <strong>total cost of the whole supply chain</strong>. At the end you
          are compared with a typical student team facing the same customer demand.
        </li>
      </ul>

      <div className={`practice-tutorial-cta${tutorialSeen ? " practice-tutorial-cta--seen" : ""}`}>
        <span>
          {tutorialSeen
            ? "Want a refresher on the game screen?"
            : "New to the Beer Game? A short hands-on tour shows you how the game screen works."}
        </span>
        <button type="button" className={tutorialSeen ? "btn-subtle" : "btn-primary"} onClick={onOpenTutorial}>
          {tutorialSeen ? "Take the tutorial again" : "Take the tutorial"}
        </button>
      </div>

      <div className="practice-beer-card">
        <BeerAvatarView avatar={beer} size={84} />
        <div>
          <strong>Your beer</strong>
          <p className="text-muted">{describeAvatar(beer)}. It shows on your game screen and next to your name on the leaderboard.</p>
          <button type="button" className="btn-subtle" onClick={onEditBeer}>
            Build my beer
          </button>
        </div>
      </div>

      <h3 className="practice-subheading">Choose your role</h3>
      <div className="practice-role-grid">
        {ROLES.map((role) => (
          <article key={role} className="landing-role-card">
            <div>
              <h3>{ROLE_LABELS[role]}</h3>
              <p>{ROLE_BLURBS[role]}</p>
            </div>
            <div className="landing-role-action">
              <button
                type="button"
                className="btn-primary"
                disabled={starting !== null}
                onClick={() => onStart(role)}
              >
                {starting === role ? "Starting…" : `Play as ${ROLE_LABELS[role].toLowerCase()}`}
              </button>
            </div>
          </article>
        ))}
      </div>
      {error && <div className="alert alert-error">{error}</div>}
    </div>

    <div className="panel">
      <div className="section-header">
        <div>
          <h2>Leaderboard</h2>
          <p>How much cheaper each player&apos;s supply chain was than a typical student team.</p>
        </div>
      </div>
      <PracticeLeaderboard isAdmin={isAdmin} />
    </div>
  </div>
);

// ---- results ----------------------------------------------------------------

interface PracticeResultsProps {
  run: ActiveRun;
  beer: BeerAvatar;
  isAdmin: boolean;
  onSubmitted: (submitted: NonNullable<StoredRun["submitted"]>) => void;
  onPlayAgain: () => void;
}

const PracticeResults: React.FC<PracticeResultsProps> = ({ run, beer, isAdmin, onSubmitted, onPlayAgain }) => {
  const orders = useMemo(() => ordersFromTeam(run.team, run.role), [run.team, run.role]);
  // Same calculation the server does when the score is submitted.
  const result = useMemo(
    () => scorePractice(run.runId, run.seed, run.role, orders),
    [run.runId, run.seed, run.role, orders]
  );
  const [name, setName] = useState(readStoredName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chartMax = Math.max(
    25,
    ...ROLES.flatMap((r) => run.team.stages[r].history.map((h) => h.orderPlaced))
  );
  const personaCount = (ROBOT_PERSONAS[run.role]?.length || ROBOT_PERSONAS.all.length);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Please enter a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await submitPracticeScore({ runId: run.runId, orders, name: trimmed, avatar: beer });
      try {
        localStorage.setItem(NAME_KEY, trimmed);
      } catch {
        // ignore
      }
      onSubmitted({ ...response, name: trimmed });
    } catch (err) {
      console.error("submitPracticeScore failed", err);
      setError(describeFirebaseError(err, "Unable to add your score. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  };

  const verdict =
    result.score > 0
      ? `Your supply chain was ${result.score.toFixed(1)}% cheaper than a typical student team facing the same customer demand.`
      : result.score < 0
      ? `Your supply chain was ${Math.abs(result.score).toFixed(1)}% more expensive than a typical student team facing the same customer demand.`
      : "Your supply chain cost the same as a typical student team facing the same customer demand.";

  return (
    <div className="dashboard-stack">
      <div className="panel dashboard-stack">
        <div className="section-header">
          <div>
            <h2>Practice game over</h2>
            <p>You played the {ROLE_LABELS[run.role].toLowerCase()} for {run.config.nWeeks} weeks.</p>
          </div>
          <button type="button" className="btn-primary" onClick={onPlayAgain}>
            Play again
          </button>
        </div>

        <CheersClink
          seats={ROLES.map((role) => ({
            id: role === run.role ? "you" : `${run.runId}-${role}`,
            label: role === run.role ? "You" : `Robot ${ROLE_LABELS[role].toLowerCase()}`,
            avatar: role === run.role ? beer : null,
          }))}
        />
        <p className="practice-verdict">{verdict}</p>

        <div className="metric-grid">
          <div className="metric-card">
            <span className="metric-label">Your supply chain&apos;s cost</span>
            <strong>${result.chainCost.toFixed(2)}</strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">Typical student team</span>
            <strong>${result.benchmarkCost.toFixed(2)}</strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">Your score</span>
            <strong>{formatPracticeScore(result.score)}</strong>
          </div>
          <div className="metric-card">
            <span className="metric-label">Cost at your own stage</span>
            <strong>${result.ownCost.toFixed(2)}</strong>
          </div>
        </div>
        <p className="field-help">
          The typical team is the median of {personaCount} robot players, each modelled on a real
          student, playing your role with the same partners and the same customer demand.
        </p>

        <div className="practice-chart-grid">
          <div>
            <h3 className="practice-subheading">Orders placed each week</h3>
            <TeamOrdersLineChart team={run.team} maxY={chartMax} width={480} height={200} />
          </div>
          <div>
            <h3 className="practice-subheading">Customer demand this game</h3>
            <DemandBars demand={run.config.customerDemand} />
          </div>
        </div>
      </div>

      <div className="panel dashboard-stack">
        <div className="section-header">
          <h2>Leaderboard</h2>
        </div>
        {run.submitted ? (
          <div className="alert alert-success">
            Added as <strong>{run.submitted.name}</strong>: rank {run.submitted.rank} of{" "}
            {run.submitted.totalForRole} {ROLE_LABELS[run.role].toLowerCase()} scores.
          </div>
        ) : (
          <form className="practice-name-form" onSubmit={onSubmit}>
            <label htmlFor="practice-name">Name to show on the leaderboard</label>
            <div className="practice-name-row">
              <input
                id="practice-name"
                className="input"
                maxLength={20}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Alex R."
                disabled={busy}
              />
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? "Adding…" : "Add to leaderboard"}
              </button>
            </div>
            <p className="field-help">Up to 20 letters or numbers. It is shown publicly, so skip your full name if you prefer.</p>
            {error && <div className="alert alert-error">{error}</div>}
          </form>
        )}
        <PracticeLeaderboard
          key={run.submitted ? "after-submit" : "before-submit"}
          initialRole={run.role}
          highlightId={run.submitted ? run.runId : null}
          isAdmin={isAdmin}
        />
      </div>
    </div>
  );
};

const DemandBars: React.FC<{ demand: number[] }> = ({ demand }) => {
  const width = 480;
  const height = 200;
  const pad = { left: 28, right: 8, top: 10, bottom: 22 };
  const maxY = Math.max(4, ...demand);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const barW = plotW / demand.length;
  const ticks = [0, Math.round(maxY / 2), maxY];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="practice-demand-chart"
      role="img"
      aria-label={`Customer demand by week: ${demand.join(", ")}`}
    >
      {ticks.map((t) => {
        const y = pad.top + plotH - (t / maxY) * plotH;
        return (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e4eaf4" />
            <text x={pad.left - 6} y={y + 4} textAnchor="end" fontSize="11" fill="#4a5a75">
              {t}
            </text>
          </g>
        );
      })}
      {demand.map((d, i) => {
        const h = (d / maxY) * plotH;
        return (
          <rect
            key={i}
            x={pad.left + i * barW + 1}
            y={pad.top + plotH - h}
            width={Math.max(1, barW - 2)}
            height={h}
            fill="#d73027"
            opacity={0.8}
          >
            <title>{`Week ${i + 1}: ${d}`}</title>
          </rect>
        );
      })}
      {[1, 10, 20, 30].filter((w) => w <= demand.length).map((w) => (
        <text
          key={w}
          x={pad.left + (w - 0.5) * barW}
          y={height - 6}
          textAnchor="middle"
          fontSize="11"
          fill="#4a5a75"
        >
          {w}
        </text>
      ))}
    </svg>
  );
};

export default PracticeMode;
