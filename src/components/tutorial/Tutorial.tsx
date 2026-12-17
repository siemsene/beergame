// A hands-on guided tour on a practice board. A dimmed backdrop leaves the
// current part of the board lit up, with a callout explaining it. "Do it" steps
// wait until the player has actually done the thing (placed an order, watched
// the week play out).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultConfig, GameConfig, TeamState } from "../../logic/gameModel";
import type { BeerAvatar } from "../../logic/avatar";
import { createPracticeTeam, practiceStep } from "../../logic/practice";
import { PlayerBoard } from "../PlayerView";
import { TUTORIAL_ROLE, TUTORIAL_STEPS, TutorialCosts, TutorialProgress } from "./tutorialSteps";
import "./tutorial.css";

/** Short pause after an order so the board shows "submitted" before the week advances. */
const ADVANCE_DELAY_MS = 500;

function tutorialConfig(costs: Partial<TutorialCosts>): GameConfig {
  const base = defaultConfig();
  return {
    ...base,
    inventoryCost: costs.inventoryCost ?? base.inventoryCost,
    backlogCost: costs.backlogCost ?? base.backlogCost,
    displayUpstreamBackorders: false,
    extraOrderDelay: false,
  };
}

function tutorialTeam(): TeamState {
  const team = createPracticeTeam("tutorial", TUTORIAL_ROLE);
  team.name = "Tutorial";
  return team;
}

interface TutorialScreenProps {
  playerName: string;
  onDone: () => void;
  onSkip: () => void;
  /** A line shown in the top bar, e.g. "Your instructor will start the game soon". */
  note?: string;
  /** Replaces the text of the last step. */
  finalText?: React.ReactNode;
  /** The player's beer, shown on the practice board. */
  avatar?: BeerAvatar | null;
  /** The session's weekly costs per unit (the standard $0.50 and $1.00 if not given). */
  inventoryCost?: number;
  backlogCost?: number;
}

export const TutorialScreen: React.FC<TutorialScreenProps> = ({
  playerName,
  onDone,
  onSkip,
  note,
  finalText,
  avatar = null,
  inventoryCost,
  backlogCost,
}) => {
  const config = useMemo(() => tutorialConfig({ inventoryCost, backlogCost }), [inventoryCost, backlogCost]);
  const [team, setTeam] = useState<TeamState>(tutorialTeam);
  const [readyWeek, setReadyWeek] = useState(0);
  const [index, setIndex] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const onSubmitOrder = (order: number) => {
    if (team.ordersSubmitted?.[TUTORIAL_ROLE]) return;
    const before = team;
    setTeam({ ...before, ordersSubmitted: { [TUTORIAL_ROLE]: true } });
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setTeam(practiceStep(before, config, TUTORIAL_ROLE, order));
    }, ADVANCE_DELAY_MS);
  };

  const progress: TutorialProgress = { week: team.currentWeek, readyWeek };
  const step = TUTORIAL_STEPS[index];
  const last = index === TUTORIAL_STEPS.length - 1;
  const done = step.waitFor ? step.waitFor(progress) : true;
  const stepBody = typeof step.body === "function" ? step.body(config) : step.body;
  const body = last && finalText ? finalText : stepBody;

  return (
    <div className="tut-screen">
      <div className="tut-topbar">
        <span>
          <strong>Tutorial</strong> · practice board, nothing here counts
          {note ? ` · ${note}` : ""}
        </span>
        <button type="button" className="btn-subtle" onClick={onSkip}>
          Skip tutorial
        </button>
      </div>
      <PlayerBoard
        team={team}
        role={TUTORIAL_ROLE}
        playerName={playerName}
        config={config}
        onSubmitOrder={onSubmitOrder}
        orderAlreadySubmitted={!!team.ordersSubmitted?.[TUTORIAL_ROLE]}
        connectionHealthy
        showDisconnectOverlay={false}
        onReadyToOrder={(week) => setReadyWeek((prev) => Math.max(prev, week))}
        avatar={avatar}
      />
      <Coach
        key={index}
        target={step.target}
        title={step.title}
        body={body}
        todo={step.todo}
        done={done}
        index={index}
        total={TUTORIAL_STEPS.length}
        onBack={index > 0 ? () => setIndex(index - 1) : undefined}
        onNext={() => (last ? onDone() : setIndex(index + 1))}
        nextLabel={last ? "Finish" : "Next"}
        onSkip={onSkip}
      />
    </div>
  );
};

interface CoachProps {
  target?: string;
  title: string;
  body: React.ReactNode;
  todo?: string;
  done: boolean;
  index: number;
  total: number;
  onBack?: () => void;
  onNext: () => void;
  nextLabel: string;
  onSkip: () => void;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 6;
const BUBBLE_W = 360;

/** Highlight frame (its huge shadow dims the rest; clicks pass through) plus the callout. */
const Coach: React.FC<CoachProps> = ({
  target,
  title,
  body,
  todo,
  done,
  index,
  total,
  onBack,
  onNext,
  nextLabel,
  onSkip,
}) => {
  const [box, setBox] = useState<Box | null>(null);
  const [vw, setVw] = useState(() => window.innerWidth);
  const [vh, setVh] = useState(() => window.innerHeight);
  // The bubble's real height decides whether it fits below or above the target.
  const bubbleRef = useRef<HTMLElement>(null);
  const [bh, setBh] = useState(240);

  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBh(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure the target now, and again on resize, scroll and as the board animates.
  useLayoutEffect(() => {
    const measure = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
      const el = target ? document.querySelector<HTMLElement>(target) : null;
      if (!el) {
        setBox(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    const t = window.setInterval(measure, 400);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.clearInterval(t);
    };
  }, [target]);

  // Bring the target into view once per step.
  useEffect(() => {
    const el = target ? document.querySelector<HTMLElement>(target) : null;
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [target]);

  // Place the bubble below the target, else above, else beside it; centred without a target.
  const w = Math.min(BUBBLE_W, vw - 24);
  let pos: React.CSSProperties;
  if (!box) {
    pos = { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  } else {
    const left = Math.max(12, Math.min(vw - w - 12, box.left + box.width / 2 - w / 2));
    const below = vh - (box.top + box.height);
    if (below > bh + 24) pos = { top: box.top + box.height + 12, left };
    else if (box.top > bh + 24) pos = { bottom: vh - box.top + 12, left };
    else {
      const side =
        box.left + box.width + 12 + w < vw ? box.left + box.width + 12 : Math.max(12, box.left - w - 12);
      // Tall targets (the whole board): sit beside it, at the bottom of the screen.
      pos = { bottom: 12, left: side };
    }
  }

  return (
    <>
      {box ? <div className="tut-frame" style={box} aria-hidden /> : <div className="tut-dim" aria-hidden />}
      <section
        ref={bubbleRef}
        className="tut-bubble"
        role="dialog"
        aria-live="polite"
        aria-label={`Tutorial step ${index + 1} of ${total}: ${title}`}
        style={{ ...pos, width: w }}
      >
        <header className="tut-bubble-head">
          <small>
            Tutorial · step {index + 1} of {total}
          </small>
          <button type="button" className="btn-link tut-skip" onClick={onSkip}>
            Skip tutorial
          </button>
        </header>
        <h3>{title}</h3>
        <p>{body}</p>
        {todo && (
          <p className={`tut-todo${done ? " tut-todo--done" : ""}`}>
            {done ? "✔ Nice! That's it." : `👉 ${todo}`}
          </p>
        )}
        <footer className="tut-bubble-foot">
          {onBack ? (
            <button type="button" className="btn-subtle" onClick={onBack}>
              ← Back
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn-primary" onClick={onNext} disabled={!done}>
            {nextLabel} →
          </button>
        </footer>
      </section>
    </>
  );
};

export default TutorialScreen;
