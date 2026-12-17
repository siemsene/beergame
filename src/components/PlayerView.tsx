// src/components/PlayerView.tsx
import React, { useEffect, useState, useRef } from "react";
import { db } from "../firebase";
import { collection, doc, onSnapshot } from "firebase/firestore";
import {
  advisorModeOf,
  avatarsEnabledOf,
  GameConfig,
  syncWeeksOf,
  Role,
  TeamState,
  ROLES,
  TutorialStatus,
  tutorialEnabledOf,
} from "../logic/gameModel";
import { BeerAvatar, randomAvatar, sanitizeAvatar } from "../logic/avatar";
import { readLastAvatar, rememberAvatar } from "../utils/avatarStorage";
import { counterSteps } from "../utils/counterSteps";
import { PLAYER_ROLE_KEY, readPlayerSession } from "../utils/playerSession";
import { inventoryPosition } from "../logic/inventoryPosition";
import { isUnusuallyLarge, maxOrderOf, OrderContext } from "../logic/orderLimits";
import { adviseOrder, explainAdvice } from "../logic/advisor";
import { effectiveConfig } from "../logic/experiment";
import { teamIsReady } from "../logic/syncWeeks";
import { heartbeatPlayer, setPlayerAvatar, setTutorialStatus, submitPlayerOrder } from "../api";
import TeamOrdersLineChart from "./charts/TeamOrdersLineChart";
import TutorialScreen from "./tutorial/Tutorial";
import BeerAvatarView from "./avatar/BeerAvatar";
import BeerBuilder from "./avatar/BeerBuilder";
import BarShelf from "./avatar/BarShelf";
import CheersClink, { CheersSeat } from "./avatar/CheersClink";
import { ROLE_LABELS } from "./charts/chartConstants";
import "./playerview.css";

const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_FAILURE_DISCONNECT_COUNT = 3;
const OVERSTOCK_THRESHOLD = 40;
interface RosterEntry {
  id: string;
  name: string;
  avatar: unknown;
  teamId: string | null;
}

interface PlayerData {
  id: string;
  name: string;
  teamId: string | null;
  role: Role | null;
  isRobot: boolean;
  teamName?: string | null;
  /** The host gave this player's seat to a robot. */
  removedByHost: boolean;
  /** Finished or skipped the tutorial; null if neither yet. */
  tutorial: TutorialStatus | null;
  /** The beer this player built, if any. */
  avatar: BeerAvatar | null;
}

type GameSessionStatus = "lobby" | "in_progress" | "ended";
type Phase = 0 | 1 | 2 | 3 | 4; // 1: receiving, 2: reveal demand, 3: shipping, 4: costs

interface PlayerViewProps {
  /** Leave the game on this device and go back to the start page. */
  onLeave?: () => void;
}

const PlayerView: React.FC<PlayerViewProps> = ({ onLeave }) => {
  const [storedSession] = useState(readPlayerSession);
  const hasStoredSession =
    Boolean(storedSession.gameCode) && Boolean(storedSession.playerId) && Boolean(storedSession.sessionToken);

  const gameCode = storedSession.gameCode;
  const playerId = storedSession.playerId;
  const [gameStatus, setGameStatus] = useState<GameSessionStatus | null>(null);
  const [config, setConfig] = useState<GameConfig | null>(null);
  const [round, setRound] = useState(1);
  const [player, setPlayer] = useState<PlayerData | null>(null);
  const [team, setTeam] = useState<TeamState | null>(null);
  const [error, setError] = useState<string | null>(
    hasStoredSession ? null : "No active player session found. Please rejoin from the home screen."
  );
  const sessionToken = storedSession.sessionToken;
  const [heartbeatFailureCount, setHeartbeatFailureCount] = useState(0);
  const [browserOnline, setBrowserOnline] = useState<boolean>(navigator.onLine);
  const [orderSubmitFailed, setOrderSubmitFailed] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  // The last order was refused because this seat was opened somewhere else.
  const [seatOpenedElsewhere, setSeatOpenedElsewhere] = useState(false);
  // Tutorial status saved on this device until the server copy arrives, and
  // whether the student reopened the tutorial to do it again.
  const [localTutorial, setLocalTutorial] = useState<TutorialStatus | null>(null);
  const [tutorialReopened, setTutorialReopened] = useState(false);
  // The beer saved on this device until the server copy arrives, and whether
  // the student opened the builder (again) or chose to skip it.
  const [localAvatar, setLocalAvatar] = useState<BeerAvatar | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  // Heartbeats only run in the lobby, so missed ones only count there: a
  // student whose connection dropped in the lobby must not stay locked out
  // once the game is running.
  const heartbeatActive = !gameStatus || gameStatus === "lobby";
  const isDisconnected =
    !browserOnline ||
    (heartbeatActive && heartbeatFailureCount >= HEARTBEAT_FAILURE_DISCONNECT_COUNT) ||
    orderSubmitFailed;

  // Game subscription
  useEffect(() => {
    if (!gameCode) return;
    const gameRef = doc(db, "games", gameCode);
    const unsub = onSnapshot(gameRef, (snap) => {
      if (!snap.exists()) {
        setError("Game not found. It may have been deleted.");
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      setGameStatus(toGameStatus(data.status));
      setConfig(isGameConfig(data.config) ? data.config : null);
      setRound(typeof data.round === "number" && data.round >= 1 ? data.round : 1);
    }, (err) => {
      if (import.meta.env.DEV) console.error(err);
      setError("This game is no longer available. It may have expired or been deleted.");
    });
    return unsub;
  }, [gameCode]);

  // Player subscription
  useEffect(() => {
    if (!gameCode || !playerId) return;
    const playerRef = doc(db, "games", gameCode, "players", playerId);
    const unsub = onSnapshot(playerRef, (snap) => {
      if (!snap.exists()) {
        setError("You were removed from this game by the host.");
        return;
      }
      const d = snap.data() as Record<string, unknown>;
      const p: PlayerData = {
        id: snap.id,
        name: typeof d.name === "string" ? d.name : "Player",
        teamId: typeof d.teamId === "string" ? d.teamId : null,
        role: toRole(d.role),
        isRobot: d.isRobot === true,
        teamName: typeof d.teamName === "string" ? d.teamName : null,
        removedByHost: Boolean(d.removedAt),
        tutorial: d.tutorial === "done" || d.tutorial === "skipped" ? d.tutorial : null,
        avatar: sanitizeAvatar(d.avatar),
      };
      setPlayer(p);
      if (p.role) {
        sessionStorage.setItem(PLAYER_ROLE_KEY, p.role);
      }
    });
    return unsub;
  }, [gameCode, playerId]);

  // Everyone in the session, for the bar shelf (lobby, waiting for a seat)
  // and the team's clink at game over. Not needed while playing.
  const teamFinished = !!team && !!config && team.currentWeek > config.nWeeks;
  const rosterWanted =
    gameStatus === "lobby" ||
    gameStatus === "ended" ||
    teamFinished ||
    (gameStatus === "in_progress" && !!player && !player.teamId);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  useEffect(() => {
    if (!gameCode || !rosterWanted) return;
    return onSnapshot(collection(db, "games", gameCode, "players"), (snap) => {
      setRoster(
        snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              name: typeof data.name === "string" ? data.name : "Player",
              avatar: data.avatar ?? null,
              teamId: typeof data.teamId === "string" ? data.teamId : null,
              removed: Boolean(data.removedAt),
              createdAtMs:
                (data.createdAt as { toMillis?: () => number } | null)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER,
            };
          })
          .filter((p) => !p.removed)
          .sort((a, b) => a.createdAtMs - b.createdAtMs)
      );
    });
  }, [gameCode, rosterWanted]);

  // Team subscription
  useEffect(() => {
    if (!gameCode || !player?.teamId) return;
    const teamRef = doc(db, "games", gameCode, "teams", player.teamId);
    const unsub = onSnapshot(teamRef, (snap) => {
      if (!snap.exists()) {
        setTeam(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      setTeam({
        ...(data as unknown as TeamState),
        id: typeof data.id === "string" ? data.id : snap.id,
      });
    });
    return unsub;
  }, [gameCode, player?.teamId]);

  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      // Back online: let the student try a failed order again.
      setOrderSubmitFailed(false);
      setOrderError(null);
    };
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!gameCode || !playerId || !sessionToken) return;
    if (gameStatus && gameStatus !== "lobby") return;

    let cancelled = false;
    const ping = async () => {
      try {
        await heartbeatPlayer({ gameCode, playerId, sessionToken });
        if (!cancelled) {
          setHeartbeatFailureCount(0);
        }
      } catch (err) {
        if (import.meta.env.DEV) console.error("heartbeat failed", err);
        if (!cancelled) {
          setHeartbeatFailureCount((prev) => prev + 1);
        }
      }
    };

    void ping();
    const id = window.setInterval(ping, HEARTBEAT_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [gameCode, playerId, sessionToken, gameStatus]);

  const handleSubmitOrder = async (order: number, meta: SubmitMeta = {}) => {
    if (!gameCode || !playerId || !sessionToken || !player?.teamId || !player.role) return;
    if (!team) return;
    if (isDisconnected) return;
    if (team.ordersSubmitted && team.ordersSubmitted[player.role]) {
      return; // already submitted
    }

    try {
      await submitPlayerOrder({
        gameCode,
        playerId,
        sessionToken,
        order,
        source: meta.source ?? "own",
        ...(typeof meta.decisionMs === "number" ? { decisionMs: meta.decisionMs } : {}),
      });
      setHeartbeatFailureCount(0);
      setOrderSubmitFailed(false);
      setOrderError(null);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code ?? "";
      setOrderSubmitFailed(true);
      setSeatOpenedElsewhere(code.includes("permission-denied"));
      setOrderError(
        code.includes("permission-denied")
          ? "Your order was not sent: this seat was opened in another tab or on another device. Continue there, or leave this game and join again with the same name."
          : code.includes("resource-exhausted")
            ? "Your order was not sent: too many tries in a short time. Wait a few seconds, then try again."
            : "Your order was not sent. Check your connection and try again."
      );
    }
  };

  const retryAfterFailedOrder = () => {
    setOrderSubmitFailed(false);
    setOrderError(null);
  };

  const leaveLink = (confirmText?: string) =>
    onLeave ? (
      <p className="pv-leave">
        <button
          type="button"
          className="btn-link"
          onClick={() => {
            if (!confirmText || window.confirm(confirmText)) onLeave();
          }}
        >
          Leave this game
        </button>
      </p>
    ) : null;

  if (error) {
    return (
      <div className="pv-error" role="alert">
        <p className="alert alert-error">{error}</p>
        {onLeave && (
          <button type="button" className="btn-primary" onClick={onLeave}>
            Back to the start page
          </button>
        )}
      </div>
    );
  }

  if (!player || !gameCode || !gameStatus || !config) {
    return (
      <div className="pv-loading" role="status">
        <span className="pv-spinner" aria-hidden="true" />
        Getting your game ready…
      </div>
    );
  }

  const hasCompletedAllWeeks =
    !!team && team.currentWeek > (config?.nWeeks ?? Number.MAX_SAFE_INTEGER);
  const isGameOverForPlayer = gameStatus === "ended" || hasCompletedAllWeeks;

  const tutorialStatus = player.tutorial === "done" ? "done" : localTutorial ?? player.tutorial;
  const waitingForSeat =
    gameStatus === "in_progress" && (!player.teamId || !player.role) && !player.removedByHost;
  const tutorialOffered = tutorialEnabledOf(config) && (gameStatus === "lobby" || waitingForSeat);

  const closeTutorial = (status: TutorialStatus) => {
    // Skipping a tutorial you already finished still counts as finished.
    const next: TutorialStatus = status === "skipped" && tutorialStatus === "done" ? "done" : status;
    setLocalTutorial(next);
    setTutorialReopened(false);
    if (!sessionToken) return;
    setTutorialStatus({ gameCode, playerId: player.id, sessionToken, status: next }).catch((err) => {
      if (import.meta.env.DEV) console.error("setTutorialStatus failed", err);
    });
  };

  const builtAvatar = localAvatar ?? player.avatar;
  const myAvatar = builtAvatar ?? randomAvatar(player.id);
  const builderOffered = avatarsEnabledOf(config) && (gameStatus === "lobby" || waitingForSeat);

  const saveAvatar = (avatar: BeerAvatar) => {
    setLocalAvatar(avatar);
    setBuilderOpen(false);
    rememberAvatar(avatar);
    if (!sessionToken) return;
    setPlayerAvatar({ gameCode, playerId: player.id, sessionToken, avatar }).catch((err) => {
      if (import.meta.env.DEV) console.error("setPlayerAvatar failed", err);
    });
  };

  if (builderOffered && (builderOpen || !builtAvatar)) {
    return (
      <div className="pv-builder-screen">
        <BeerBuilder
          initial={builtAvatar ?? readLastAvatar() ?? myAvatar}
          heading={builtAvatar ? "Edit your beer" : `Build your beer, ${player.name}`}
          doneLabel={builtAvatar ? "Save" : "Pour it!"}
          onDone={saveAvatar}
          onCancel={builtAvatar ? () => setBuilderOpen(false) : undefined}
        />
        <p className="pv-builder-note">
          Your beer is how your classmates see you in the lobby. Pick anything, or press Surprise me.
        </p>
      </div>
    );
  }

  if (tutorialOffered && (tutorialReopened || !tutorialStatus)) {
    return (
      <TutorialScreen
        playerName={player.name}
        avatar={myAvatar}
        note="your instructor will start the game soon"
        inventoryCost={config.inventoryCost}
        backlogCost={config.backlogCost}
        onDone={() => closeTutorial("done")}
        onSkip={() => closeTutorial("skipped")}
      />
    );
  }

  const shelfEntries = roster.filter((p) => gameStatus === "lobby" || !p.teamId);
  const lobbyBeer = (
    <div className="pv-lobby-me">
      <BeerAvatarView avatar={myAvatar} size={120} />
      {builderOffered && (
        <button type="button" className="btn-link" onClick={() => setBuilderOpen(true)}>
          Edit my beer
        </button>
      )}
    </div>
  );
  const shelf =
    shelfEntries.length > 0 ? (
      <div className="pv-lobby-shelf">
        <h3>
          {gameStatus === "lobby" ? "Who's here" : "Also waiting"} ({shelfEntries.length})
        </h3>
        <BarShelf entries={shelfEntries} meId={player.id} beerSize={56} />
      </div>
    ) : null;

  const waitingArt = (
    <img
      className="pv-waiting-art"
      src="/assets/waiting-truck-cat.webp"
      width={1163}
      height={474}
      alt="A parked delivery truck beside a stack of beer crates, with a cat asleep on top"
    />
  );

  const tutorialLine = tutorialOffered ? (
    <p className="pv-tutorial-line">
      {tutorialStatus === "done" ? "✔ You finished the tutorial. " : "You skipped the tutorial. "}
      <button type="button" className="btn-link" onClick={() => setTutorialReopened(true)}>
        {tutorialStatus === "done" ? "Do it again" : "Take the tutorial"}
      </button>
    </p>
  ) : null;

  if (gameStatus === "lobby") {
    return (
      <div className="pv-waiting-screen">
        {lobbyBeer}
        <h2>You&apos;re in, {player.name}!</h2>
        <p>
          You have joined session <strong className="pv-code">{gameCode}</strong>. Keep this page
          open: when your instructor starts the game, it switches to your team and role by itself.
        </p>
        {tutorialLine}
        {shelf}
        {waitingArt}
        {leaveLink(
          "Leave this game? Your name stays taken in this session, so you would need a different name to join it again."
        )}
      </div>
    );
  }

  if (gameStatus === "in_progress" && (!player.teamId || !player.role)) {
    return (
      <div className="pv-waiting-screen">
        {player.removedByHost ? (
          <>
            <h2>You are not on a team right now</h2>
            <p>
              Your instructor gave your role to a robot player. If you want to keep
              playing, ask your instructor, then sign in again with the same name.
            </p>
          </>
        ) : (
          <>
            {lobbyBeer}
            <h2>Waiting for a seat…</h2>
            <p>
              Hi <strong>{player.name}</strong>, the game has already started. Your
              instructor will place you on a team shortly. Keep this page open;
              it will switch to your team automatically.
            </p>
            {tutorialLine}
            {shelf}
          </>
        )}
        {waitingArt}
        {leaveLink()}
      </div>
    );
  }

  if (isGameOverForPlayer) {
    // The team's four beers: students' own, robots get a stable random beer.
    const seats: CheersSeat[] | null = team
      ? ROLES.map((role) => {
          const seat = team.stages[role];
          const mate = seat.playerId ? roster.find((p) => p.id === seat.playerId) : undefined;
          if (seat.isRobot || !seat.playerId) {
            return { id: `${team.id}-${role}`, label: `Robot ${ROLE_LABELS[role].toLowerCase()}`, avatar: null };
          }
          const isMe = seat.playerId === player.id;
          return {
            id: seat.playerId,
            label: isMe ? "You" : mate?.name ?? seat.playerName ?? ROLE_LABELS[role],
            avatar: isMe ? myAvatar : mate?.avatar ?? null,
          };
        })
      : null;
    return (
      <div className="pv-game-over">
        {seats && <CheersClink seats={seats} />}
        <h2>{round > 1 ? `Round ${round} over` : "Game over"}</h2>
        <p>
          Thank you for playing, <strong>{player.name}</strong>.
        </p>
        {player.teamName && (
          <p>
            Your team was <strong>{player.teamName}</strong>.
          </p>
        )}
        {team && (
          <>
            <p>
              Your supply chain&apos;s total cost was{" "}
              <strong>${team.totalCost.toFixed(2)}</strong>.
            </p>
            <div className="pv-game-over-chart">
              <h3>Orders over time (your team)</h3>
              <p>
                Each line shows the orders placed by one supply chain stage in
                each week.
              </p>
              <TeamOrdersLineChart team={team} />
            </div>
          </>
        )}
        <p style={{ marginTop: "1rem" }}>
          If your instructor starts another round, keep this page open: it will
          switch to the new round automatically.
        </p>
        {leaveLink()}
      </div>
    );
  }

  if (!team || !player.role) {
    return (
      <div className="pv-loading" role="status">
        <span className="pv-spinner" aria-hidden="true" />
        Finding your team…
      </div>
    );
  }

  const myRole = player.role;
  const myOrderSubmitted =
    !!team.ordersSubmitted && !!team.ordersSubmitted[myRole];

  return (
    <PlayerBoard
      // Remount for each round so no animation state carries over from the last one.
      key={round}
      team={team}
      role={myRole}
      playerName={player.name}
      // The team's own settings: with an experiment, its arm decides what it sees.
      config={effectiveConfig(config, team)}
      onSubmitOrder={handleSubmitOrder}
      orderAlreadySubmitted={myOrderSubmitted}
      connectionHealthy={!isDisconnected}
      showDisconnectOverlay={isDisconnected}
      orderError={orderError}
      onRetryConnection={browserOnline && orderSubmitFailed ? retryAfterFailedOrder : undefined}
      onLeave={seatOpenedElsewhere ? onLeave : undefined}
      avatar={myAvatar}
    />
  );
};

/** Extra details sent with an order: who decided it and how long it took. */
export interface SubmitMeta {
  /** "advisor": the student let the advisor place the order (delegation). */
  source?: "own" | "advisor";
  decisionMs?: number;
}

interface PlayerBoardProps {
  team: TeamState;
  role: Role;
  playerName: string;
  config: GameConfig;
  onSubmitOrder: (order: number, meta?: SubmitMeta) => void;
  orderAlreadySubmitted: boolean;
  connectionHealthy: boolean;
  showDisconnectOverlay: boolean;
  orderError?: string | null;
  /** Lets the student close the "connection lost" message after a failed order and try again. */
  onRetryConnection?: () => void;
  /** Leave the game on this device (offered when the seat was opened somewhere else). */
  onLeave?: () => void;
  /** Called each time the week's animation finishes and an order can be placed (tutorial). */
  onReadyToOrder?: (week: number) => void;
  /** The player's beer, shown next to the team name. */
  avatar?: BeerAvatar | null;
}

export const PlayerBoard: React.FC<PlayerBoardProps> = ({
  team,
  role,
  playerName,
  config,
  onSubmitOrder,
  orderAlreadySubmitted,
  connectionHealthy,
  showDisconnectOverlay,
  orderError,
  onRetryConnection,
  onLeave,
  onReadyToOrder,
  avatar = null,
}) => {
  const me = team.stages[role];
  const week = team.currentWeek;
  const isFactory = role === "factory";

  const lastRecord =
    me.history.length > 0 ? me.history[me.history.length - 1] : null;

  // Downstream partner (whose pipeline you see on the left)
  const partnerDownstream =
    role === "factory"
      ? team.stages["distributor"]
      : role === "distributor"
      ? team.stages["wholesaler"]
      : role === "wholesaler"
      ? team.stages["retailer"]
      : null;
  const partnerUpstream =
    role === "retailer"
      ? team.stages["wholesaler"]
      : role === "wholesaler"
      ? team.stages["distributor"]
      : role === "distributor"
      ? team.stages["factory"]
      : null;

  const [phase, setPhase] = useState<Phase>(0);
  const [canOrder, setCanOrder] = useState(false);

  // Incoming order card visibility
  const [showIncomingOrder, setShowIncomingOrder] = useState(false);

  // Blinking banner
  const [blinkOn, setBlinkOn] = useState(true);
  const [meterBlinkOn, setMeterBlinkOn] = useState(true);

  const robotCount = ROLES.filter((r) => team.stages[r].isRobot).length;
  const submittedHumans = ROLES.filter(
    (r) => !team.stages[r].isRobot && !!team.ordersSubmitted?.[r]
  ).length;
  const progressNumerator = robotCount + submittedHumans;
  const progressDenominator = ROLES.length;
  const humanRoles = ROLES.filter((r) => !team.stages[r].isRobot);
  const undecidedHumans = humanRoles.filter((r) => !team.ordersSubmitted?.[r]);
  const isLastUndecidedHuman =
    humanRoles.length > 1 &&
    undecidedHumans.length === 1 &&
    undecidedHumans[0] === role &&
    !orderAlreadySubmitted;

  // Truck animation
  const [truckPhase, setTruckPhase] = useState<"receiving" | "shipping" | null>(
    null
  );
  const [truckProgress, setTruckProgress] = useState(0); // 0 -> 1

  // Displayed (animated) values
  const [displayInventory, setDisplayInventory] = useState<number>(
    me.inventory
  );
  const [displayBacklog, setDisplayBacklog] = useState<number>(me.backlog);
  const [displayInvCost, setDisplayInvCost] = useState<number>(0);
  const [displayBacklogCost, setDisplayBacklogCost] = useState<number>(0);

  const [displayInDelay1, setDisplayInDelay1] = useState<number>(me.delay1);
  const [displayInDelay2, setDisplayInDelay2] = useState<number>(me.delay2);
  const [displayDownDelay1, setDisplayDownDelay1] = useState<number>(
    partnerDownstream ? partnerDownstream.delay1 : 0
  );
  const [displayDownDelay2, setDisplayDownDelay2] = useState<number>(
    partnerDownstream ? partnerDownstream.delay2 : 0
  );

  // Order input — clear each week (no previous order bias)
  const [orderInput, setOrderInput] = useState<string>("");
  const [showClampedNotice, setShowClampedNotice] = useState(false);
  const [pendingHighOrder, setPendingHighOrder] = useState<number | null>(null);
  const [overCapOrder, setOverCapOrder] = useState<number | null>(null);
  const maxOrder = maxOrderOf(config);

  // Store previous week's values so we can animate from them
  const prevRef = useRef({
    inventory: me.inventory,
    backlog: me.backlog,
    inDelay1: me.delay1,
    inDelay2: me.delay2,
    downDelay1: partnerDownstream ? partnerDownstream.delay1 : 0,
    downDelay2: partnerDownstream ? partnerDownstream.delay2 : 0,
  });

  // On a laptop the cursor goes straight to the order box when ordering opens,
  // so a week can be played from the keyboard. Not on phones (it would pop up
  // the keyboard over the board) and not under the tutorial's coach.
  const orderInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!canOrder || orderAlreadySubmitted || !connectionHealthy) return;
    if (typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: fine)").matches) return;
    if (document.querySelector('[role="dialog"]')) return;
    orderInputRef.current?.focus({ preventScroll: true });
  }, [canOrder, orderAlreadySubmitted, connectionHealthy, week]);

  // When ordering opened this week, to report how long the decision took.
  const orderingOpenedAtRef = useRef<number | null>(null);
  useEffect(() => {
    orderingOpenedAtRef.current = canOrder ? performance.now() : null;
  }, [canOrder, week]);
  const decisionMs = () =>
    orderingOpenedAtRef.current === null ? undefined : Math.round(performance.now() - orderingOpenedAtRef.current);
  const submitOwn = (order: number) => onSubmitOrder(order, { source: "own", decisionMs: decisionMs() });

  // Told when this week's animation has finished and ordering opens (tutorial).
  const onReadyToOrderRef = useRef(onReadyToOrder);
  useEffect(() => {
    onReadyToOrderRef.current = onReadyToOrder;
  }, [onReadyToOrder]);

  // Animations are disabled in the very first round (week 1)
  const animationsEnabled = week > 1;

  // Helper: animate integers in visible steps
  const animateInt = (
    from: number,
    to: number,
    stepMs: number,
    setter: (val: number) => void,
    handles: number[]
  ) => {
    const values = counterSteps(from, to);
    if (values.length === 0) {
      setter(to);
      return;
    }
    setter(from);
    let i = 0;
    const id = window.setInterval(() => {
      setter(values[i]);
      i += 1;
      if (i >= values.length) window.clearInterval(id);
    }, stepMs);
    handles.push(id);
  };

  // Helper: smooth animation for costs
  const animateNumber = (
    from: number,
    to: number,
    durationMs: number,
    setter: (val: number) => void
  ) => {
    if (durationMs <= 0 || from === to) {
      setter(to);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      const val = from + (to - from) * t;
      setter(val);
      if (t < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  };

  // Blinking banner effect
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!animationsEnabled) {
      setBlinkOn(true);
      return;
    }

    if (phase === 1 || phase === 2 || phase === 3) {
      setBlinkOn(true);
      const id = window.setInterval(() => {
        setBlinkOn((prev) => !prev);
      }, 500);
      return () => window.clearInterval(id);
    } else {
      setBlinkOn(true);
    }
  }, [phase, animationsEnabled]);

  useEffect(() => {
    if (!isLastUndecidedHuman) {
      setMeterBlinkOn(true);
      return;
    }
    const id = window.setInterval(() => {
      setMeterBlinkOn((prev) => !prev);
    }, 450);
    return () => window.clearInterval(id);
  }, [isLastUndecidedHuman]);

  // Truck animation (2 seconds) for receiving (phase 1) and shipping (phase 3, non-retailer)
  useEffect(() => {
    if (!animationsEnabled) {
      setTruckPhase(null);
      setTruckProgress(0);
      return;
    }

    let animId: number | undefined;
    if (phase === 1) {
      setTruckPhase("receiving");
      setTruckProgress(0);
      const start = performance.now();
      const duration = 2000;
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        setTruckProgress(t);
        if (t < 1) {
          animId = requestAnimationFrame(step);
        }
      };
      animId = requestAnimationFrame(step);
    } else if (phase === 3 && role !== "retailer") {
      setTruckPhase("shipping");
      setTruckProgress(0);
      const start = performance.now();
      const duration = 2000;
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        setTruckProgress(t);
        if (t < 1) {
          animId = requestAnimationFrame(step);
        }
      };
      animId = requestAnimationFrame(step);
    } else {
      setTruckPhase(null);
      setTruckProgress(0);
    }

    return () => {
      if (animId !== undefined) {
        cancelAnimationFrame(animId);
      }
    };
  }, [phase, role, animationsEnabled]);

  // Animation sequence: 1) supplies arrive, 2) reveal demand,
  // 3) shipments and downstream pipeline, 4) costs + enable order.
  useEffect(() => {
    const prev = prevRef.current;
    const target = {
      inventory: me.inventory,
      backlog: me.backlog,
      inDelay1: me.delay1,
      inDelay2: me.delay2,
      downDelay1: partnerDownstream
        ? partnerDownstream.delay1
        : prev.downDelay1,
      downDelay2: partnerDownstream
        ? partnerDownstream.delay2
        : prev.downDelay2,
    };

    // First round: no animations, show everything immediately
    if (!animationsEnabled) {
      setDisplayInventory(target.inventory);
      setDisplayBacklog(target.backlog);
      setDisplayInDelay1(target.inDelay1);
      setDisplayInDelay2(target.inDelay2);
      setDisplayDownDelay1(target.downDelay1);
      setDisplayDownDelay2(target.downDelay2);

      const targetInvCost = target.inventory * config.inventoryCost;
      const targetBacklogCost = target.backlog * config.backlogCost;
      setDisplayInvCost(targetInvCost);
      setDisplayBacklogCost(targetBacklogCost);

      setPhase(0);
      setCanOrder(true);
      onReadyToOrderRef.current?.(week);
      setOrderInput("");
      setShowIncomingOrder(true);
      setTruckPhase(null);
      setTruckProgress(0);

      // Initialize previous for the next (animated) week
      prevRef.current = {
        inventory: target.inventory,
        backlog: target.backlog,
        inDelay1: target.inDelay1,
        inDelay2: target.inDelay2,
        downDelay1: target.downDelay1,
        downDelay2: target.downDelay2,
      };

      return;
    }

    // "Supplies arrive": inventory increases by prev.inDelay1,
    // pipeline shifts: Delay1 <- Delay2, Delay2 -> 0.
    const arrivalInventory = prev.inventory + prev.inDelay1;
    const arrivalInDelay1 = prev.inDelay2;
    const arrivalInDelay2 = 0;

    // Initial visual state: previous week's end state, costs zero, orders hidden
    setDisplayInventory(prev.inventory);
    setDisplayBacklog(prev.backlog);
    setDisplayInDelay1(prev.inDelay1);
    setDisplayInDelay2(prev.inDelay2);
    setDisplayDownDelay1(prev.downDelay1);
    setDisplayDownDelay2(prev.downDelay2);
    setDisplayInvCost(0);
    setDisplayBacklogCost(0);
    setPhase(0);
    setCanOrder(false);
    setOrderInput("");
    setShowIncomingOrder(false);
    setTruckPhase(null);
    setTruckProgress(0);

    const phaseDuration = 1200; // ~1.2 seconds per main step
    const handles: number[] = [];

    const schedulePhase = (p: Phase, index: number) => {
      const t = window.setTimeout(() => {
        setPhase(p);

        if (p === 1) {
          // 1) Supplies arrive: pipeline -> inventory
          animateInt(
            prev.inDelay1,
            arrivalInDelay1,
            120,
            setDisplayInDelay1,
            handles
          );
          animateInt(
            prev.inDelay2,
            arrivalInDelay2,
            120,
            setDisplayInDelay2,
            handles
          );
          animateInt(
            prev.inventory,
            arrivalInventory,
            120,
            setDisplayInventory,
            handles
          );
        }

        if (p === 2) {
          // 2) Reveal demand / incoming orders
          setShowIncomingOrder(true);
        }

        if (p === 3) {
          // 3) Shipments and downstream pipeline
          // Inventory drops from arrival inventory to final inventory
          animateInt(
            arrivalInventory,
            target.inventory,
            120,
            setDisplayInventory,
            handles
          );
          // Backlog updates from previous backlog to final backlog
          animateInt(
            prev.backlog,
            target.backlog,
            120,
            setDisplayBacklog,
            handles
          );
          // Downstream shipping pipeline (your shipments to partner)
          animateInt(
            prev.downDelay1,
            target.downDelay1,
            120,
            setDisplayDownDelay1,
            handles
          );
          animateInt(
            prev.downDelay2,
            target.downDelay2,
            120,
            setDisplayDownDelay2,
            handles
          );
          // Incoming pipeline for you (new shipments entering delay2 then 1)
          animateInt(
            arrivalInDelay1,
            target.inDelay1,
            120,
            setDisplayInDelay1,
            handles
          );
          animateInt(
            arrivalInDelay2,
            target.inDelay2,
            120,
            setDisplayInDelay2,
            handles
          );
        }

        if (p === 4) {
          // 4) Costs reveal + enable ordering
          const targetInvCost = target.inventory * config.inventoryCost;
          const targetBacklogCost = target.backlog * config.backlogCost;
          animateNumber(0, targetInvCost, 500, setDisplayInvCost);
          animateNumber(0, targetBacklogCost, 500, setDisplayBacklogCost);
          setCanOrder(true);
          onReadyToOrderRef.current?.(week);
        }
      }, phaseDuration * index);
      handles.push(t);
    };

    const sequence: Phase[] = [1, 2, 3, 4];
    sequence.forEach((p, idx) => schedulePhase(p, idx));

    // Update previous values for next week
    prevRef.current = {
      inventory: target.inventory,
      backlog: target.backlog,
      inDelay1: target.inDelay1,
      inDelay2: target.inDelay2,
      downDelay1: target.downDelay1,
      downDelay2: target.downDelay2,
    };

    return () => {
      handles.forEach((id) => {
        window.clearTimeout(id);
        window.clearInterval(id);
      });
    };
    // Only depend on week so that partner decisions within the same week
    // don't retrigger your animations, but also on animationsEnabled so we
    // switch from static week 1 to animated week 2 correctly.
  }, [week, animationsEnabled]); // eslint-disable-line react-hooks/exhaustive-deps
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleSubmit = () => {
    if (orderAlreadySubmitted || !canOrder || !connectionHealthy) return;

    const raw = Number(orderInput);
    if (!Number.isFinite(raw)) {
      return;
    }

    const normalized = Math.round(raw);

    if (normalized < 0) {
      const clamped = 0;
      setOrderInput(clamped.toString());
      setShowClampedNotice(true);
      submitOwn(clamped);
      return;
    }

    if (normalized > maxOrder) {
      setOverCapOrder(normalized);
      return;
    }

    if (isUnusuallyLarge(normalized, orderContext)) {
      setPendingHighOrder(normalized);
      return;
    }

    setOrderInput(normalized.toString());
    submitOwn(normalized);
  };

  const supplyChainCostSoFar = team.totalCost;
  const myCumulativeCost = me.history.reduce((sum, h) => sum + h.cost, 0);

  // Incoming Orders / Demand card:
  //  - Retailer: exogenous customer demand THIS week
  //  - Others: engine's incomingOrder for THIS week
  const incomingLabel =
    role === "retailer"
      ? "Customer demand this week"
      : getIncomingFromLabel(role);

  const incomingValue =
    me.incomingOrder ??
    (role === "retailer"
      ? (() => {
          const demandIndex = Math.min(
            week - 1,
            config.customerDemand.length - 1
          );
          return config.customerDemand[demandIndex];
        })()
      : 0);

  // What the player sees this week, for judging whether an order looks like a typo.
  const lastOrder = me.history.length ? me.history[me.history.length - 1].orderPlaced : 4;
  const orderContext: OrderContext = {
    incoming: incomingValue ?? 0,
    lastOrder,
    backlog: me.backlog ?? 0,
  };

  // Once submitted, show the order as stored (it may have been placed by the advisor).
  const submittedOrder = team.pendingOrders?.[role];
  const postItOrderValue =
    orderAlreadySubmitted && typeof submittedOrder === "number"
      ? submittedOrder
      : orderInput.trim() === "" ? undefined : parseInt(orderInput, 10);
  const hidePostItOrder = postItOrderValue === undefined || Number.isNaN(postItOrderValue);

  const outgoingPartner = getOutgoingPartnerLabel(role);
  const incomingPartner = getIncomingPartnerLabel(role);
  const upstreamPartnerName = getUpstreamPartnerName(role);
  const upstreamBacklog =
    partnerUpstream && partnerUpstream.backlog > 0
      ? partnerUpstream.backlog
      : 0;
  const showUpstreamBackorders =
    !!config.displayUpstreamBackorders && upstreamBacklog > 0;

  // Inventory position, if the instructor turned it on. Revealed with the
  // costs once the week's animation is done, so it never runs ahead of the board.
  const position = config.showInventoryPosition ? inventoryPosition(team, role, config) : null;

  // The order advisor (an inventory rule), if this team has one. Shown once the
  // week's animation is done, like the inventory position.
  const advisorMode = advisorModeOf(config);
  const advice = advisorMode !== "off" ? adviseOrder(team, role, config) : null;
  const adviceLines = advice && advisorMode === "explain" ? explainAdvice(advice, role) : [];
  const delegateToAdvisor = () => {
    if (orderAlreadySubmitted || !canOrder || !connectionHealthy || !advice) return;
    onSubmitOrder(advice.order, { source: "advisor", decisionMs: decisionMs() });
  };
  const acceptAdvice = () => {
    if (orderAlreadySubmitted || !canOrder || !connectionHealthy || !advice) return;
    setOrderInput(advice.order.toString());
    submitOwn(advice.order);
  };
  // With synchronized weeks, a team that is done waits for the other teams.
  const waitingForOtherTeams = syncWeeksOf(config) && teamIsReady(team);

  const hasBacklog = displayBacklog > 0;
  const isOverstocked = displayInventory > OVERSTOCK_THRESHOLD;
  const hasValidOrder = orderInput.trim() !== "" && !Number.isNaN(Number(orderInput));
  const submitDisabled = orderAlreadySubmitted || !canOrder || !connectionHealthy || !hasValidOrder;

  // Banner text per phase
  let bannerText: string | null = null;
  if (phase === 1) {
    bannerText = "Receiving Inventory";
  } else if (phase === 2) {
    bannerText = "Revealing Demand";
  } else if (phase === 3) {
    bannerText = "Shipping Inventory";
  }

  return (
    <div className="pv-board">
      <header className="pv-header">
        <div data-tour="identity">
          <div className="pv-header-subtitle">Beer Distribution Game</div>
          <h2 className="pv-header-team">
            {avatar ? (
              <BeerAvatarView avatar={avatar} size={44} className="pv-header-avatar" />
            ) : (
              "🍺"
            )}{" "}
            Team <span className="pv-header-team-name">{team.name}</span>
          </h2>
          <div className="pv-header-role">
            You are the <strong>{role}</strong>
          </div>
          <div className="pv-header-player">
            Player: <strong>{playerName}</strong>
          </div>
        </div>
        <section data-tour="meter" className={`pv-meter${meterBlinkOn && isLastUndecidedHuman ? " pv-meter--urgent" : ""}`}>
          <div className="pv-meter-title">Team decisions this week</div>
          <div className="pv-meter-count">
            {progressNumerator}/{progressDenominator} submitted
          </div>
          <div className="pv-meter-track">
            <div
              className={`pv-meter-fill${isLastUndecidedHuman ? " pv-meter-fill--urgent" : ""}`}
              style={{ width: `${(progressNumerator / Math.max(1, progressDenominator)) * 100}%` }}
            />
          </div>
          {isLastUndecidedHuman && (
            <div className="pv-meter-warning">
              You are the last undecided teammate.
            </div>
          )}
          {waitingForOtherTeams && (
            <div className="pv-meter-sync" role="status">
              Your team is ready. Waiting for the other teams to finish week {week}.
            </div>
          )}
        </section>
        <div className="pv-costs" data-tour="costs">
          <div>
            <strong>Your cumulative cost up to this week:</strong>{" "}
            ${myCumulativeCost.toFixed(2)}
          </div>
          <div>
            <strong>Total supply chain cost up to this week:</strong>{" "}
            ${supplyChainCostSoFar.toFixed(2)}
          </div>
          {lastRecord && (
            <div className="pv-costs-last">
              <strong>Cost in last completed week:</strong> $
              {lastRecord.cost.toFixed(2)}
            </div>
          )}
        </div>
      </header>

      <div className="pv-week-banner" data-tour="week">Week {week}</div>

      <main className="pv-main" data-tour="board">
        <section className="pv-board-section">
          {/* Top row: orders */}
          <div className="pv-board-row">
            <div className="pv-card" data-tour="incoming">
              <div className="pv-card-label">Incoming Orders / Demand</div>
              <PostIt
                label={incomingLabel}
                value={incomingValue}
                hidden={!showIncomingOrder}
              />
            </div>
            <div className="pv-card">
              <div className="pv-card-label">
                {isFactory
                  ? "Production request (this week)"
                  : "Order you place (this week)"}
              </div>
              <PostIt
                label="Your new order"
                value={hidePostItOrder ? undefined : postItOrderValue}
                hidden={hidePostItOrder}
              />
            </div>
            <div className="pv-order-card" data-tour="order">
              <label className="pv-order-card-label" htmlFor="pv-order-input">
                {isFactory ? "How much do you brew" : "Place your order"} for week {week}
              </label>
              <input
                id="pv-order-input"
                ref={orderInputRef}
                className="pv-order-input"
                type="number"
                inputMode="numeric"
                min={0}
                max={maxOrder}
                step={1}
                placeholder={canOrder && !orderAlreadySubmitted ? "Number of units" : ""}
                value={orderInput}
                onChange={(e) => setOrderInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!submitDisabled) handleSubmit();
                  }
                }}
                disabled={orderAlreadySubmitted || !canOrder || !connectionHealthy}
              />
              <button
                type="button"
                className="pv-order-btn"
                onClick={handleSubmit}
                disabled={submitDisabled}
              >
                {orderAlreadySubmitted
                  ? waitingForOtherTeams
                    ? "Team ready – waiting for other teams"
                    : "Order submitted – waiting for team"
                  : !connectionHealthy
                  ? "Reconnect to submit"
                  : canOrder
                  ? "Submit order"
                  : "Deliveries arriving…"}
              </button>
            </div>
          </div>

          {advice && canOrder && !orderAlreadySubmitted && (
            <AdvisorBox
              mode={advisorMode}
              order={advice.order}
              lines={adviceLines}
              disabled={!connectionHealthy}
              onDelegate={delegateToAdvisor}
              onAccept={acceptAdvice}
              isFactory={isFactory}
            />
          )}

          {/* Middle: inventory with left & right pipelines */}
          <div className="pv-board-row pv-board-row--middle">
            {/* LEFT COLUMN: outgoing / downstream pipeline */}
            <div className="pv-pipeline-col" data-tour="outgoing">
              {role !== "retailer" && (
                <>
                  <span className="pv-pipeline-title">Outgoing shipments</span>
                  {outgoingPartner && (
                    <span className="pv-pipeline-subtitle">{outgoingPartner}</span>
                  )}
                </>
              )}
              {partnerDownstream && (
                <>
                  <div className="pv-pipeline-delays" style={role !== "retailer" ? undefined : { marginTop: 0 }}>
                    <DelayBox label="Delay 1" value={displayDownDelay1} highlight={phase === 3} />
                    <span className="pv-pipeline-arrow">⬅️</span>
                    <DelayBox label="Delay 2" value={displayDownDelay2} highlight={phase === 3} />
                  </div>
                  <TruckLane progress={truckProgress} visible={truckPhase === "shipping" && role !== "retailer"} />
                </>
              )}
            </div>

            {/* CENTER: inventory */}
            <div data-tour="inventory" className={`pv-inventory${phase === 1 || phase === 3 || phase === 4 ? " pv-inventory--active" : ""}`}>
              <div className="pv-inventory-label">Inventory</div>
              <div className="pv-inventory-value">
                <span className="pv-inventory-icon">
                  {isOverstocked ? "🏭" : "🍺"}
                </span>
                <span className="pv-inventory-number">
                  {Math.round(displayInventory)}
                </span>
              </div>
              <div className="pv-backlog-row" style={{ visibility: hasBacklog ? "visible" : "hidden" }}>
                <span className="pv-backlog-icon">😡</span>
                <span>Backlog: {Math.round(displayBacklog)}</span>
              </div>
              <div className="pv-inventory-costs">
                <div>Inventory cost: ${displayInvCost.toFixed(2)}</div>
                <div>Backlog cost: ${displayBacklogCost.toFixed(2)}</div>
              </div>
            </div>

            {/* RIGHT COLUMN: incoming pipeline */}
            <div className="pv-pipeline-col" data-tour="pipeline">
              <span className="pv-pipeline-title">
                {isFactory ? "Production pipeline" : "Incoming shipments"}
              </span>
              {isFactory ? (
                <span className="pv-pipeline-subtitle">from your own brewery</span>
              ) : (
                incomingPartner && (
                  <span className="pv-pipeline-subtitle">{incomingPartner}</span>
                )
              )}
              <div className="pv-pipeline-delays">
                <DelayBox label="Delay 1" value={displayInDelay1} highlight={phase === 1 || phase === 3} />
                <span className="pv-pipeline-arrow">⬅️</span>
                <DelayBox label="Delay 2" value={displayInDelay2} highlight={phase === 1 || phase === 3} />
              </div>
              <TruckLane progress={truckProgress} visible={truckPhase === "receiving"} />
            </div>
          </div>

          {position && (
            <div className="pv-inventory-position" data-tour="position" aria-live="polite">
              <div className="pv-inventory-position-title">Your inventory position</div>
              {canOrder ? (
                <>
                  <div className="pv-inventory-position-value">{position.position}</div>
                  <div className="pv-inventory-position-formula">
                    {position.inventory} in stock − {position.backlog} backlog + {position.onOrder}{" "}
                    {isFactory ? "being brewed" : "on order"}
                  </div>
                  <div className="pv-inventory-position-note">
                    {isFactory
                      ? "Being brewed: beer you asked your brewery for that is not in stock yet."
                      : "On order: everything you ordered that has not arrived yet, including what your supplier still owes you."}
                  </div>
                </>
              ) : (
                <div className="pv-inventory-position-value">…</div>
              )}
            </div>
          )}

          {showUpstreamBackorders && partnerUpstream && (
            <div className="pv-upstream-backorder">
              <div className="pv-upstream-backorder-title">
                Units on backorder with your{" "}
                {upstreamPartnerName ? upstreamPartnerName : "supplier"}
              </div>
              <div className="pv-upstream-backorder-value">
                <span className="pv-upstream-backorder-number">{upstreamBacklog}</span>
                <span className="pv-upstream-backorder-unit">units</span>
              </div>
              <div className="pv-upstream-backorder-note">
                Your upstream partner is currently behind on fulfilling shipments.
              </div>
            </div>
          )}
        </section>
      </main>

      <div
        data-tour="banner"
        className="pv-banner"
        style={{ opacity: bannerText ? (blinkOn ? 1 : 0.25) : 0 }}
      >
        {bannerText || "\u00A0"}
      </div>

      {showDisconnectOverlay && (
        <OverlayCard
          title={orderError ? "Order not sent" : "Connection lost"}
          actions={
            onRetryConnection
              ? [
                  { label: "Try again", variant: "primary" as const, onClick: onRetryConnection },
                  ...(onLeave ? [{ label: "Leave this game", onClick: onLeave }] : []),
                ]
              : []
          }
        >
          {orderError || "Your connection to Firebase appears offline. Reconnect to continue and submit orders."}
        </OverlayCard>
      )}

      {/* Order clamped notice */}
      {showClampedNotice && (
        <OverlayCard
          title="Order adjusted to 0"
          onClose={() => setShowClampedNotice(false)}
          actions={[
            {
              label: "Got it",
              onClick: () => setShowClampedNotice(false),
              variant: "primary",
            },
          ]}
        >
          Your order cannot be negative. We set your order to 0 for this week.
        </OverlayCard>
      )}

      {/* High order confirmation */}
      {pendingHighOrder !== null && (
        <OverlayCard
          title="Is this order right?"
          onClose={() => setPendingHighOrder(null)}
          actions={[
            {
              label: `Yes, order ${pendingHighOrder}`,
              variant: "primary",
              onClick: () => {
                if (pendingHighOrder === null) return;
                setOrderInput(pendingHighOrder.toString());
                submitOwn(pendingHighOrder);
                setPendingHighOrder(null);
              },
            },
            {
              label: "Revise order",
              onClick: () => setPendingHighOrder(null),
            },
          ]}
        >
          You entered <strong>{pendingHighOrder}</strong>. This week your{" "}
          {role === "retailer" ? "customer demand" : "incoming order"} is{" "}
          <strong>{orderContext.incoming}</strong>, your backlog is{" "}
          <strong>{orderContext.backlog}</strong> and you last ordered{" "}
          <strong>{orderContext.lastOrder}</strong>. Do you want to order{" "}
          {pendingHighOrder}?
        </OverlayCard>
      )}

      {/* Order above the session's weekly cap */}
      {overCapOrder !== null && (
        <OverlayCard
          title="Order too large"
          onClose={() => setOverCapOrder(null)}
          actions={[
            {
              label: `Order ${maxOrder}`,
              variant: "primary",
              onClick: () => {
                setOrderInput(maxOrder.toString());
                submitOwn(maxOrder);
                setOverCapOrder(null);
              },
            },
            {
              label: "Revise order",
              onClick: () => setOverCapOrder(null),
            },
          ]}
        >
          You entered <strong>{overCapOrder}</strong>, but the most you can order
          in one week is <strong>{maxOrder}</strong>.
        </OverlayCard>
      )}
    </div>
  );
};

interface AdvisorBoxProps {
  mode: ReturnType<typeof advisorModeOf>;
  order: number;
  lines: string[];
  disabled: boolean;
  onDelegate: () => void;
  onAccept: () => void;
  isFactory: boolean;
}

/** The order advisor's strip under the order row. */
const AdvisorBox: React.FC<AdvisorBoxProps> = ({ mode, order, lines, disabled, onDelegate, onAccept, isFactory }) => {
  const what = isFactory ? "production request" : "order";
  if (mode === "delegate") {
    return (
      <div className="pv-advisor" aria-live="polite">
        <div className="pv-advisor-main">
          <div className="pv-advisor-title">🤖 Order advisor</div>
          <button className="pv-advisor-btn" onClick={onDelegate} disabled={disabled}>
            Let the advisor decide this week
          </button>
        </div>
        <p className="pv-advisor-text">
          Type your own {what} above, or let the advisor decide your {what} for you this week. You will
          see its number once it is placed.
        </p>
      </div>
    );
  }
  return (
    <div className="pv-advisor" aria-live="polite">
      <div className="pv-advisor-main">
        <div className="pv-advisor-title">🤖 Order advisor</div>
        <div className="pv-advisor-suggestion">
          Suggested {what}: <strong>{order}</strong>
        </div>
        <button className="pv-advisor-btn" onClick={onAccept} disabled={disabled}>
          Order {order}
        </button>
        <p className="pv-advisor-text">Or type a different number above.</p>
      </div>
      {lines.length > 0 && (
        <ul className="pv-advisor-why" aria-label="Why the advisor suggests this">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
};

interface DelayBoxProps {
  label: string;
  value: number;
  highlight?: boolean;
}

const DelayBox: React.FC<DelayBoxProps> = ({ label, value, highlight }) => (
  <div className={`pv-delay-box${highlight ? " pv-delay-box--highlight" : ""}`}>
    <div className="pv-delay-box-label">{label}</div>
    <div className="pv-delay-box-value">
      <span className="pv-delay-box-icon">🍺</span>
      <span className="pv-delay-box-number">{value}</span>
    </div>
  </div>
);

interface PostItProps {
  label: string;
  value?: number;
  hidden: boolean;
}

const PostIt: React.FC<PostItProps> = ({ label, value, hidden }) => (
  <div className="pv-postit">
    <div className="pv-postit-label">{label}</div>
    <div className="pv-postit-value">{hidden ? "❓" : value}</div>
  </div>
);

interface OverlayAction {
  label: string;
  onClick: () => void;
  variant?: "primary" | "secondary";
}

interface OverlayCardProps {
  title: string;
  onClose?: () => void;
  actions: OverlayAction[];
  children: React.ReactNode;
}

const OverlayCard: React.FC<OverlayCardProps> = ({
  title,
  onClose,
  actions,
  children,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    overlayRef.current?.focus();
    return () => { document.body.style.overflow = prev; };
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && onClose) {
      onClose();
    }
  };

  return (
    <div ref={overlayRef} tabIndex={-1} onKeyDown={handleKeyDown} className="pv-overlay">
      <div className="pv-overlay-card">
        <div className="pv-overlay-header">
          <h3 className="pv-overlay-title">{title}</h3>
          {onClose && (
            <button onClick={onClose} className="pv-overlay-close">Close</button>
          )}
        </div>
        <div className="pv-overlay-body">{children}</div>
        <div className="pv-overlay-actions">
          {actions.map((action) => (
            <button
              key={action.label}
              onClick={action.onClick}
              className={`pv-overlay-btn${action.variant === "primary" ? " pv-overlay-btn--primary" : ""}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

interface TruckLaneProps {
  progress: number; // 0 -> 1
  visible?: boolean;
}

/**
 * A simple horizontal truck lane: truck moves from right to left
 * across the lane over 2 seconds (driven by progress).
 */
const TruckLane: React.FC<TruckLaneProps> = ({ progress, visible = true }) => (
  <div className="pv-truck-lane">
    <span
      className="pv-truck-lane-emoji"
      style={{ left: `${(1 - progress) * 80}%`, opacity: visible ? 1 : 0 }}
    >
      🚚
    </span>
  </div>
);

// Label where incoming orders come from (for non-retailer)
function getIncomingFromLabel(role: Role): string {
  switch (role) {
    case "wholesaler":
      return "Orders from your Retailer";
    case "distributor":
      return "Orders from your Wholesaler";
    case "factory":
      return "Orders from your Distributor";
    default:
      return "Orders from your customer";
  }
}

// Text under "Outgoing shipments"
function getOutgoingPartnerLabel(role: Role): string | null {
  switch (role) {
    case "wholesaler":
      return "to your Retailer";
    case "distributor":
      return "to your Wholesaler";
    case "factory":
      return "to your Distributor";
    default:
      return null;
  }
}

// Text under "Incoming shipments" (retailer/wholesaler/distributor only)
function getIncomingPartnerLabel(role: Role): string | null {
  switch (role) {
    case "retailer":
      return "from your Wholesaler";
    case "wholesaler":
      return "from your Distributor";
    case "distributor":
      return "from your Factory";
    default:
      return null; // factory has production pipeline instead
  }
}

// Name of the upstream supplier (for the backorder display)
function getUpstreamPartnerName(role: Role): string | null {
  switch (role) {
    case "retailer":
      return "Wholesaler";
    case "wholesaler":
      return "Distributor";
    case "distributor":
      return "Factory";
    default:
      return null;
  }
}

function toGameStatus(value: unknown): GameSessionStatus | null {
  if (value === "lobby" || value === "in_progress" || value === "ended") {
    return value;
  }
  return null;
}

function toRole(value: unknown): Role | null {
  if (value === "retailer" || value === "wholesaler" || value === "distributor" || value === "factory") {
    return value;
  }
  return null;
}

function isGameConfig(value: unknown): value is GameConfig {
  if (!value || typeof value !== "object") {
    return false;
  }
  const cfg = value as Partial<GameConfig>;
  return (
    typeof cfg.nWeeks === "number" &&
    typeof cfg.inventoryCost === "number" &&
    typeof cfg.backlogCost === "number" &&
    Array.isArray(cfg.customerDemand) &&
    typeof cfg.extraOrderDelay === "boolean"
  );
}

export default PlayerView;
