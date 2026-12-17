import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  updateDoc,
  where,
  writeBatch,
  deleteField,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import { createSession, deleteSession } from "../api";
import {
  defaultConfig,
  GameConfig,
  Role,
  ROLES,
  TeamState,
  TutorialStatus,
  createInitialTeamState,
  tutorialEnabledOf,
  avatarsEnabledOf,
  advisorModeOf,
  syncWeeksOf,
  ADVISOR_MODES,
  AdvisorMode,
} from "../logic/gameModel";
import BarShelf from "./avatar/BarShelf";
import { robotStyleOf } from "../logic/robotOrders";
import { DEFAULT_MAX_ORDER, maxOrderOf } from "../logic/orderLimits";
import { classWeek, playTeamWeek, teamIsReady, teamsToAdvance, weekProgress } from "../logic/syncWeeks";
import { joinLinkFor } from "../utils/joinCode";
import {
  ADVISOR_LABELS,
  armOf,
  assignArms,
  experimentOn,
  sanitizeExperiment,
} from "../logic/experiment";
import TeamDetailPanel from "./TeamDetailPanel";
import ExperimentSettings from "./ExperimentSettings";
import ExperimentResults from "./ExperimentResults";
import { pickTeamName } from "../logic/teamNames";
import {
  seatWaitingPlayers,
  startNextRound as startNextRoundOp,
} from "../logic/sessionRounds";
import TeamOrdersLineChart from "./charts/TeamOrdersLineChart";
import TeamRoleStdDevGroupedBarChart from "./charts/TeamRoleStdDevGroupedBarChart";
import { buildLeaderboardRows, buildStdDevRows } from "../logic/endgameAnalytics";
import { downloadSessionCsvBundle } from "../utils/sessionCsvExport";
import { exportElementToPdf } from "../utils/exportPdf";

const HOST_GAME_CODE_KEY = "beerGame_host_gameCode";
const ONLINE_THRESHOLD_MS = 90_000;

interface Props {
  userUid: string;
  instructorEmail: string;
  isAdmin: boolean;
  /** Told whenever a game that needs this dashboard open starts or stops. */
  onGameActiveChange?: (active: boolean) => void;
}

interface LobbyPlayer {
  id: string;
  name: string;
  normalizedName: string;
  lastHeartbeatAtMs: number | null;
  teamId: string | null;
  /** Moved out of a team by the host (replaced by a robot). */
  removed: boolean;
  /** Finished or skipped the tutorial; null if neither yet. */
  tutorial: TutorialStatus | null;
  /** The beer the student built (validated when drawn). */
  avatar: unknown;
}

interface ArchivedRound {
  round: number;
  config: GameConfig | null;
}

interface SessionLite {
  id: string;
  status: "lobby" | "in_progress" | "ended";
  createdAtMs: number;
  ownerInstructorEmail?: string;
}

type SessionStatusFilter = "all" | SessionLite["status"];
type FeedbackTone = "success" | "error";

const HostLobby: React.FC<Props> = ({ userUid, instructorEmail, isAdmin, onGameActiveChange }) => {
  const [gameCode, setGameCode] = useState<string | null>(null);
  const [gameStatus, setGameStatus] = useState<"lobby" | "in_progress" | "ended" | null>(null);
  const [config, setConfig] = useState<GameConfig | null>(null);
  const [configDraft, setConfigDraft] = useState(defaultConfig());
  const [savedNotes, setSavedNotes] = useState("");
  const [players, setPlayers] = useState<LobbyPlayer[]>([]);
  const [teams, setTeams] = useState<TeamState[]>([]);
  const [sessions, setSessions] = useState<SessionLite[]>([]);
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<{ tone: FeedbackTone; message: string } | null>(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const [sessionFilter, setSessionFilter] = useState<SessionStatusFilter>("all");
  const [kickingRoleKey, setKickingRoleKey] = useState<string | null>(null);
  const [csvExporting, setCsvExporting] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [round, setRound] = useState(1);
  const [archivedRounds, setArchivedRounds] = useState<ArchivedRound[]>([]);
  const [viewRound, setViewRound] = useState<number | null>(null);
  const [archived, setArchived] = useState<{ key: string; teams: TeamState[] } | null>(null);
  const [seatingBusy, setSeatingBusy] = useState(false);
  const [roundBusy, setRoundBusy] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  /** Team (and role) open in the live detail panel. */
  const [detail, setDetail] = useState<{ teamId: string; role: Role | null } | null>(null);
  const advancingTeamsRef = useRef<Set<string>>(new Set());
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const advanceRetryTimerRef = useRef<number | null>(null);
  const [advanceRetry, setAdvanceRetry] = useState(0);
  const [startBusy, setStartBusy] = useState(false);
  const reportRef = useRef<HTMLDivElement | null>(null);

  // While teams are playing, this page is what moves them to the next week:
  // tell the app, and have the browser ask before the tab is closed.
  const gameIsRunning = Boolean(gameCode) && gameStatus === "in_progress";
  useEffect(() => {
    onGameActiveChange?.(gameIsRunning);
    if (!gameIsRunning) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onGameActiveChange?.(false);
    };
  }, [gameIsRunning, onGameActiveChange]);

  // Confirmation messages show as a toast; successes clear themselves.
  useEffect(() => {
    if (!feedback || feedback.tone === "error") return;
    const id = window.setTimeout(() => setFeedback(null), 6000);
    return () => window.clearTimeout(id);
  }, [feedback]);

  const [linkCopied, setLinkCopied] = useState(false);
  const copyJoinLink = async () => {
    if (!gameCode) return;
    try {
      await navigator.clipboard.writeText(joinLinkFor(gameCode));
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      setFeedback({ tone: "error", message: "Could not copy the link. Select it and copy it by hand." });
    }
  };

  useEffect(() => {
    const stored = localStorage.getItem(HOST_GAME_CODE_KEY);
    if (stored) setGameCode(stored);
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const gamesRef = collection(db, "games");
    const q = isAdmin
      ? query(gamesRef, orderBy("createdAt", "desc"), limit(50))
      : query(gamesRef, where("ownerInstructorId", "==", userUid), orderBy("createdAt", "desc"));
    return onSnapshot(
      q,
      (snap) => {
        setSessions(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              status: toSessionStatus(data.status),
              createdAtMs: toMillis(data.createdAt) ?? 0,
              ownerInstructorEmail:
                typeof data.ownerInstructorEmail === "string"
                  ? data.ownerInstructorEmail
                  : undefined,
            };
          })
        );
      },
      (err) => {
        if (import.meta.env.DEV) console.error(err);
        setFeedback({ tone: "error", message: "Failed to load sessions." });
      }
    );
  }, [isAdmin, userUid]);

  useEffect(() => {
    if (!gameCode) {
      setGameStatus(null);
      setConfig(null);
      return;
    }
    // The session document also changes whenever a student joins. Only take
    // over the settings and notes when they really changed on the server, so
    // edits the instructor has not saved yet are not wiped by a student joining.
    let seenConfigJson: string | null = null;
    let seenNotes: string | null = null;
    return onSnapshot(doc(db, "games", gameCode), (snap) => {
      if (!snap.exists()) {
        setGameCode(null);
        localStorage.removeItem(HOST_GAME_CODE_KEY);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      setGameStatus(toSessionStatus(data.status));
      setRound(typeof data.round === "number" && data.round >= 1 ? data.round : 1);
      const nextCfg = isGameConfig(data.config) ? data.config : defaultConfig();
      const nextCfgJson = JSON.stringify(nextCfg);
      if (nextCfgJson !== seenConfigJson) {
        seenConfigJson = nextCfgJson;
        setConfig(nextCfg);
        setConfigDraft(nextCfg);
      }
      const nextNotes = typeof data.notes === "string" ? data.notes : "";
      if (nextNotes !== seenNotes) {
        seenNotes = nextNotes;
        setNotes(nextNotes);
        setSavedNotes(nextNotes);
      }
    });
  }, [gameCode]);

  useEffect(() => {
    if (!gameCode) return;
    return onSnapshot(collection(db, "games", gameCode, "rounds"), (snap) => {
      setArchivedRounds(
        snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              round: typeof data.round === "number" ? data.round : Number(d.id),
              config: isGameConfig(data.config) ? data.config : null,
            };
          })
          .filter((r) => Number.isFinite(r.round))
          .sort((a, b) => a.round - b.round)
      );
    });
  }, [gameCode]);

  useEffect(() => {
    if (!gameCode || viewRound === null) return;
    let cancelled = false;
    getDocs(collection(db, "games", gameCode, "rounds", String(viewRound), "teams"))
      .then((snap) => {
        if (cancelled) return;
        setArchived({
          key: `${gameCode}:${viewRound}`,
          teams: snap.docs.map((d) => ({ ...(d.data() as TeamState), id: d.id })),
        });
      })
      .catch((err) => {
        if (import.meta.env.DEV) console.error(err);
        if (!cancelled) setFeedback({ tone: "error", message: `Unable to load round ${viewRound}.` });
      });
    return () => {
      cancelled = true;
    };
  }, [gameCode, viewRound]);

  useEffect(() => {
    if (!gameCode || !gameStatus) {
      setPlayers([]);
      return;
    }
    const q = query(collection(db, "games", gameCode, "players"), orderBy("createdAt", "asc"));
    return onSnapshot(q, (snap) => {
      setPlayers(
        snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            name: typeof data.name === "string" ? data.name : "",
            normalizedName: typeof data.normalizedName === "string" ? data.normalizedName : "",
            lastHeartbeatAtMs: toMillis(data.lastHeartbeatAt),
            teamId: typeof data.teamId === "string" ? data.teamId : null,
            removed: Boolean(data.removedAt),
            tutorial: data.tutorial === "done" || data.tutorial === "skipped" ? data.tutorial : null,
            avatar: data.avatar ?? null,
          };
        })
      );
    });
  }, [gameCode, gameStatus]);

  useEffect(() => {
    if (!gameCode || !config || gameStatus === "lobby" || !gameStatus) {
      setTeams([]);
      return;
    }
    return onSnapshot(collection(db, "games", gameCode, "teams"), (snap) => {
      setTeams(
        snap.docs.map((d) => ({
          ...(d.data() as TeamState),
          id: d.id,
        }))
      );
    });
  }, [gameCode, gameStatus, config]);

  useEffect(() => {
    if (!gameCode || !config || gameStatus !== "in_progress") return;
    let cancelled = false;
    const advanceTeam = async (team: TeamState): Promise<boolean> => {
      advancingTeamsRef.current.add(team.id);
      try {
        const teamRef = doc(db, "games", gameCode, "teams", team.id);
        // Played from the team as stored right now, not from the copy on this
        // screen: a student may have just taken a robot seat, and a second open
        // dashboard may already have played this week.
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(teamRef);
          if (!snap.exists()) return;
          const live = { ...(snap.data() as TeamState), id: snap.id };
          if (live.currentWeek !== team.currentWeek || !teamIsReady(live)) return;
          tx.update(teamRef, playTeamWeek(live, config, round) as unknown as Record<string, unknown>);
        });
        return true;
      } catch (err) {
        if (import.meta.env.DEV) console.error(err);
        return false;
      } finally {
        advancingTeamsRef.current.delete(team.id);
      }
    };
    const run = async () => {
      // With synchronized weeks, teams on the same week only move on together.
      const ready = new Set(teamsToAdvance(teams, config));
      const due = teams.filter((team) => ready.has(team.id) && !advancingTeamsRef.current.has(team.id));
      const results = await Promise.all(due.map(advanceTeam));
      // A week that could not be saved (connection dropped) is tried again shortly.
      if (!cancelled && results.includes(false)) {
        advanceRetryTimerRef.current = window.setTimeout(() => {
          advanceRetryTimerRef.current = null;
          setAdvanceRetry((n) => n + 1);
        }, 3000);
      }
    };
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      void run();
    }, 300);
    return () => {
      cancelled = true;
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (advanceRetryTimerRef.current !== null) {
        window.clearTimeout(advanceRetryTimerRef.current);
        advanceRetryTimerRef.current = null;
      }
    };
  }, [gameCode, config, gameStatus, teams, round, advanceRetry]);

  const sanitizeConfig = (cfg: GameConfig): GameConfig => {
    const nWeeks = Math.max(1, Math.round(cfg.nWeeks));
    return {
      ...cfg,
      nWeeks,
      inventoryCost: Math.max(0, Number(cfg.inventoryCost) || 0),
      backlogCost: Math.max(0, Number(cfg.backlogCost) || 0),
      customerDemand: Array.isArray(cfg.customerDemand) && cfg.customerDemand.length === nWeeks
        ? cfg.customerDemand
        : Array.from({ length: nWeeks }, (_, i) => cfg.customerDemand?.[i] ?? (i < 4 ? 4 : 8)),
      extraOrderDelay: Boolean(cfg.extraOrderDelay),
      displayUpstreamBackorders: Boolean(cfg.displayUpstreamBackorders),
      showInventoryPosition: Boolean(cfg.showInventoryPosition),
      robotStyle: robotStyleOf(cfg),
      maxOrder: maxOrderOf(cfg),
      tutorial: tutorialEnabledOf(cfg),
      avatars: avatarsEnabledOf(cfg),
      syncWeeks: syncWeeksOf(cfg),
      advisor: advisorModeOf(cfg),
      experiment: sanitizeExperiment(cfg.experiment),
    };
  };

  const startNew = async () => {
    try {
      const created = await createSession({ notes: "", config: sanitizeConfig(defaultConfig()) });
      switchSession(created.gameCode);
      localStorage.setItem(HOST_GAME_CODE_KEY, created.gameCode);
      setFeedback({ tone: "success", message: `Session ${created.gameCode} created.` });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Failed to create session." });
    }
  };

  const switchSession = (code: string) => {
    setGameCode(code);
    setViewRound(null);
    setArchivedRounds([]);
  };

  const selectSession = (code: string) => {
    switchSession(code);
    localStorage.setItem(HOST_GAME_CODE_KEY, code);
    setFeedback({ tone: "success", message: `Managing session ${code}.` });
  };

  const removePlayer = async (p: LobbyPlayer) => {
    if (!gameCode) return;
    if (!window.confirm(`Remove ${p.name || "this player"} from session ${gameCode}?`)) {
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, "games", gameCode, "players", p.id));
      if (p.normalizedName) batch.delete(doc(db, "games", gameCode, "playerNames", p.normalizedName));
      await batch.commit();
      setFeedback({ tone: "success", message: `${p.name || "Player"} removed from the session.` });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to remove player." });
    }
  };

  const saveConfig = async () => {
    if (!gameCode) return;
    try {
      const clean = sanitizeConfig(configDraft);
      await updateDoc(doc(db, "games", gameCode), { config: clean, notes });
      setConfig(clean);
      setSavedNotes(notes);
      setFeedback({ tone: "success", message: "Session settings saved." });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to save session settings." });
    }
  };

  const startGame = async () => {
    if (!gameCode || !config || players.length === 0 || startBusy) return;
    const stillInTutorial = tutorialEnabledOf(config) ? players.filter((p) => !p.tutorial).length : 0;
    if (
      stillInTutorial > 0 &&
      !window.confirm(
        `${stillInTutorial} student${stillInTutorial === 1 ? " has" : "s have"} not finished the tutorial yet. ` +
          "Starting the game closes it for them. Start anyway?"
      )
    ) {
      return;
    }
    setStartBusy(true);
    try {
      await saveConfig();
      const gameRef = doc(db, "games", gameCode);
      const snap = await getDocs(collection(gameRef, "players"));
      const allPlayers = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          name: typeof data.name === "string" ? data.name : "Player",
        };
      });
      if (allPlayers.length === 0) return;

      const shuffled = [...allPlayers].sort(() => Math.random() - 0.5);
      const numTeams = Math.ceil(shuffled.length / 4);
      const baseHumans = Math.floor(shuffled.length / numTeams);
      const rem = shuffled.length % numTeams;
      const batch = writeBatch(db);
      const used = new Set<string>();
      let playerIdx = 0;
      const startCfg = sanitizeConfig(configDraft);
      const armByTeam = experimentOn(startCfg)
        ? assignArms(
            Array.from({ length: numTeams }, (_, i) => `team${i + 1}`),
            startCfg.experiment!.arms,
            `${gameCode}|${Date.now()}`
          )
        : {};

      for (let i = 0; i < numTeams; i += 1) {
        const teamId = `team${i + 1}`;
        const teamName = pickTeamName(i, used);
        const team = createInitialTeamState(teamId, teamName);
        if (armByTeam[teamId]) team.armId = armByTeam[teamId];
        const humans = baseHumans + (i < rem ? 1 : 0);
        const robots = Math.max(0, ROLES.length - humans);
        const teamPlayers = shuffled.slice(playerIdx, playerIdx + humans);
        playerIdx += humans;
        const robotRoles = ROLES.slice(0, robots);
        const humanRoles = ROLES.filter((r) => !robotRoles.includes(r));

        [...teamPlayers].sort(() => Math.random() - 0.5).forEach((player, idx) => {
          const role = humanRoles[idx];
          if (!role) return;
          team.stages[role].playerId = player.id;
          team.stages[role].playerName = player.name;
          team.stages[role].isRobot = false;
          team.humanCount += 1;
          batch.update(doc(db, "games", gameCode, "players", player.id), {
            teamId,
            teamName,
            role,
            isRobot: false,
          });
        });

        robotRoles.forEach((role) => {
          team.stages[role].playerId = null;
          team.stages[role].playerName = "Beer GPT";
          team.stages[role].isRobot = true;
        });

        batch.set(doc(db, "games", gameCode, "teams", teamId), team);
      }

      batch.update(gameRef, { status: "in_progress" });
      await batch.commit();
      // Seat anyone who joined while the teams above were being saved.
      const latecomers = await seatWaitingPlayers(db, gameCode);
      setFeedback({
        tone: "success",
        message:
          latecomers > 0
            ? `Game started. ${latecomers} student(s) who joined during the start were also seated.`
            : "Game started successfully.",
      });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to start game." });
    } finally {
      setStartBusy(false);
    }
  };

  const seatWaiting = async () => {
    setSeatingBusy(true);
    try {
      const seated = gameCode ? await seatWaitingPlayers(db, gameCode) : 0;
      setFeedback({
        tone: "success",
        message: seated > 0 ? `${seated} waiting student(s) seated.` : "No students are waiting.",
      });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to seat waiting students. Please try again." });
    } finally {
      setSeatingBusy(false);
    }
  };

  const startNextRound = async () => {
    if (!gameCode || !config) return;
    const nextRound = round + 1;
    if (
      !window.confirm(
        `Start round ${nextRound} of session ${gameCode}?\n\n` +
          "Every team keeps its players and roles and restarts at week 1 with the settings " +
          `shown on this page. Round ${round} results stay available below.`
      )
    ) {
      return;
    }
    setRoundBusy(true);
    try {
      await startNextRoundOp(db, gameCode, {
        round,
        config,
        nextConfig: sanitizeConfig(configDraft),
        notes,
      });
      setViewRound(null);
      const seated = gameCode ? await seatWaitingPlayers(db, gameCode) : 0;
      setFeedback({
        tone: "success",
        message:
          `Round ${nextRound} started.` +
          (seated > 0 ? ` ${seated} waiting student(s) were also seated.` : ""),
      });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: `Unable to start round ${nextRound}.` });
    } finally {
      setRoundBusy(false);
    }
  };

  const endSession = async () => {
    if (!gameCode) return;
    if (
      gameStatus === "in_progress" &&
      !window.confirm(
        `End round ${round} of session ${gameCode} now?\n\n` +
          "Every team stops at the week it is on and students see the final screen. " +
          "A round that has ended cannot be continued."
      )
    ) {
      return;
    }
    try {
      await updateDoc(doc(db, "games", gameCode), { status: "ended" });
      setFeedback({
        tone: "success",
        message:
          gameStatus === "lobby"
            ? `Session ${gameCode} ended.`
            : `Round ${round} of session ${gameCode} ended.`,
      });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to end session." });
    }
  };

  const removeSession = async (code: string) => {
    if (
      !window.confirm(
        `Delete session ${code}? This permanently removes game state, teams, and player data.`
      )
    ) {
      return;
    }
    try {
      await deleteSession({ gameCode: code });
      if (code === gameCode) {
        setGameCode(null);
        localStorage.removeItem(HOST_GAME_CODE_KEY);
      }
      setFeedback({ tone: "success", message: `Session ${code} deleted.` });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: `Unable to delete session ${code}.` });
    }
  };

  const kickToRobot = async (team: TeamState, role: Role) => {
    if (!gameCode) return;
    const stage = team.stages[role];
    if (!stage || stage.isRobot) return;

    const roleLabel = role[0].toUpperCase() + role.slice(1);
    if (
      !window.confirm(
        `Replace ${stage.playerName ?? "this player"} (${roleLabel}) with Beer GPT for session ${gameCode}?`
      )
    ) {
      return;
    }

    const opKey = `${team.id}:${role}`;
    setKickingRoleKey(opKey);
    try {
      await runTransaction(db, async (tx) => {
        const teamRef = doc(db, "games", gameCode, "teams", team.id);
        const teamSnap = await tx.get(teamRef);
        if (!teamSnap.exists()) return;
        const teamData = teamSnap.data() as Record<string, unknown>;
        const stages = (teamData.stages ?? {}) as Partial<Record<Role, Record<string, unknown>>>;
        const liveStage = stages[role];
        if (!liveStage || liveStage.isRobot === true) return;

        const playerId = typeof liveStage.playerId === "string" ? liveStage.playerId : null;
        const liveHumanCount = typeof teamData.humanCount === "number" ? teamData.humanCount : team.humanCount;

        tx.update(teamRef, {
          [`stages.${role}.playerId`]: null,
          [`stages.${role}.playerName`]: "Beer GPT",
          [`stages.${role}.isRobot`]: true,
          [`pendingOrders.${role}`]: deleteField(),
          [`ordersSubmitted.${role}`]: deleteField(),
          humanCount: Math.max(0, liveHumanCount - 1),
        });

        if (playerId) {
          const playerRef = doc(db, "games", gameCode, "players", playerId);
          tx.update(playerRef, {
            teamId: null,
            teamName: null,
            role: null,
            isRobot: false,
            // Keeps them off the waiting list unless they sign back in.
            removedAt: serverTimestamp(),
            removedBy: "host",
          });
        }
      });
      setFeedback({
        tone: "success",
        message: `${roleLabel} was switched to Beer GPT for team ${team.name}.`,
      });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({
        tone: "error",
        message: "Unable to kick player to robot. Please try again.",
      });
    } finally {
      setKickingRoleKey(null);
    }
  };

  const filteredSessions = useMemo(() => {
    const queryText = sessionSearch.trim().toLowerCase();
    return sessions.filter((session) => {
      const statusOk = sessionFilter === "all" || session.status === sessionFilter;
      if (!statusOk) {
        return false;
      }
      if (!queryText) {
        return true;
      }
      return [session.id, session.ownerInstructorEmail ?? ""].join(" ").toLowerCase().includes(queryText);
    });
  }, [sessionFilter, sessionSearch, sessions]);

  const presenceSummary = useMemo(() => {
    const onlineCount = players.filter(
      (player) => player.lastHeartbeatAtMs !== null && nowMs - player.lastHeartbeatAtMs <= ONLINE_THRESHOLD_MS
    ).length;
    return {
      onlineCount,
      offlineCount: Math.max(0, players.length - onlineCount),
    };
  }, [nowMs, players]);

  const tutorialOn = tutorialEnabledOf(config);
  const tutorialSummary = useMemo(
    () => ({
      done: players.filter((p) => p.tutorial === "done").length,
      skipped: players.filter((p) => p.tutorial === "skipped").length,
    }),
    [players]
  );

  const configIsDirty = useMemo(() => {
    if (!config) {
      return false;
    }
    const cleanDraft = sanitizeConfig(configDraft);
    const cleanConfig = sanitizeConfig(config);
    return JSON.stringify(cleanDraft) !== JSON.stringify(cleanConfig) || notes !== savedNotes;
  }, [config, configDraft, notes, savedNotes]);

  const inProgressSummary = useMemo(() => {
    let waitingRoles = 0;
    let submittedRoles = 0;
    let waitingTeams = 0;

    for (const team of teams) {
      let teamWaiting = 0;
      for (const role of ROLES) {
        const stage = team.stages[role];
        if (stage.isRobot) continue;
        if (team.ordersSubmitted?.[role]) {
          submittedRoles += 1;
        } else {
          waitingRoles += 1;
          teamWaiting += 1;
        }
      }
      if (teamWaiting > 0) waitingTeams += 1;
    }

    return { waitingRoles, submittedRoles, waitingTeams };
  }, [teams]);

  const waitingPlayers = useMemo(
    () => (gameStatus === "in_progress" ? players.filter((p) => !p.teamId && !p.removed) : []),
    [gameStatus, players]
  );

  // The endgame report shows the current round unless an earlier one is picked.
  const shownRound = viewRound ?? round;
  const reportTeams = useMemo(
    () =>
      viewRound === null
        ? teams
        : archived?.key === `${gameCode}:${viewRound}`
          ? archived.teams
          : [],
    [archived, gameCode, teams, viewRound]
  );
  const shownRoundConfig =
    viewRound === null ? config : archivedRounds.find((r) => r.round === viewRound)?.config ?? null;
  const leaderboardRows = useMemo(() => buildLeaderboardRows(reportTeams), [reportTeams]);
  const stdDevRows = useMemo(() => buildStdDevRows(reportTeams), [reportTeams]);
  const orderedTeamsForReport = useMemo(() => {
    const byId = new Map(reportTeams.map((team) => [team.id, team]));
    return leaderboardRows
      .map((row) => byId.get(row.teamId))
      .filter((team): team is TeamState => Boolean(team));
  }, [reportTeams, leaderboardRows]);

  const toggleDetail = (teamId: string, role: Role | null) =>
    setDetail((d) => (d?.teamId === teamId && d.role === role ? null : { teamId, role }));
  const detailTeam = detail ? teams.find((t) => t.id === detail.teamId) ?? null : null;
  const reportDetailTeam = detail ? reportTeams.find((t) => t.id === detail.teamId) ?? null : null;
  const experimentActive = experimentOn(config);
  const reportExperiment = experimentOn(shownRoundConfig);
  const syncInfo = useMemo(() => {
    if (!config || !syncWeeksOf(config) || gameStatus !== "in_progress") return null;
    const week = classWeek(teams, config);
    return week === null ? null : { week, ...weekProgress(teams, config, week) };
  }, [config, gameStatus, teams]);

  const downloadCompleteData = async () => {
    if (!gameCode) return;
    setCsvExporting(true);
    try {
      const gameRef = doc(db, "games", gameCode);
      const [gameSnap, teamsSnap, playersSnap, roundsSnap] = await Promise.all([
        getDoc(gameRef),
        getDocs(collection(gameRef, "teams")),
        getDocs(collection(gameRef, "players")),
        getDocs(collection(gameRef, "rounds")),
      ]);

      if (!gameSnap.exists()) {
        throw new Error("Session not found.");
      }

      const toTeams = (docs: typeof teamsSnap.docs): TeamState[] =>
        docs.map((teamDoc) => ({ ...(teamDoc.data() as TeamState), id: teamDoc.id }));
      const sessionData = gameSnap.data() as Record<string, unknown>;
      const currentRound =
        typeof sessionData.round === "number" && sessionData.round >= 1 ? sessionData.round : 1;

      const pastRounds = await Promise.all(
        roundsSnap.docs.map(async (roundDoc) => {
          const data = roundDoc.data() as Record<string, unknown>;
          const roundTeams = toTeams((await getDocs(collection(roundDoc.ref, "teams"))).docs);
          return {
            round: typeof data.round === "number" ? data.round : Number(roundDoc.id),
            config: isRecord(data.config) ? data.config : {},
            teams: roundTeams,
          };
        })
      );
      const allRounds = [
        ...pastRounds.filter((r) => r.round !== currentRound),
        {
          round: currentRound,
          config: isRecord(sessionData.config) ? sessionData.config : {},
          teams: toTeams(teamsSnap.docs),
        },
      ]
        .sort((a, b) => a.round - b.round)
        .map((r) => ({
          ...r,
          leaderboardRows: buildLeaderboardRows(r.teams),
          stdDevRows: buildStdDevRows(r.teams),
        }));

      downloadSessionCsvBundle({
        gameCode,
        sessionData,
        rounds: allRounds,
        players: playersSnap.docs.map((playerDoc) => ({
          id: playerDoc.id,
          data: playerDoc.data() as Record<string, unknown>,
        })),
      });

      setFeedback({ tone: "success", message: "Session data downloaded." });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to download session data." });
    } finally {
      setCsvExporting(false);
    }
  };

  const exportReportPdf = async () => {
    if (!gameCode || !reportRef.current) return;
    setPdfExporting(true);
    try {
      await exportElementToPdf({
        element: reportRef.current,
        fileName:
          round > 1 || archivedRounds.length > 0
            ? `${gameCode}-round${shownRound}-endgame-report.pdf`
            : `${gameCode}-endgame-report.pdf`,
      });
      setFeedback({ tone: "success", message: "PDF report exported." });
    } catch (err) {
      if (import.meta.env.DEV) console.error(err);
      setFeedback({ tone: "error", message: "Unable to export PDF report." });
    } finally {
      setPdfExporting(false);
    }
  };

  return (
    <div className="dashboard-stack">
      <section className="panel">
        <div className="section-header">
          <div>
            <h2>{isAdmin ? "Instructor Console (Admin)" : "Instructor Console"}</h2>
            <p>Launch and manage Beer Game sessions for your class roster.</p>
            <p className="text-muted">
              Sessions are automatically deleted 30 days after they are created. Download any data
              you need to keep before then.
            </p>
          </div>
          <span className="chip chip-neutral">{instructorEmail}</span>
        </div>

        <div className="toolbar">
          <div className="toolbar-field">
            <label htmlFor="session-search">Search sessions</label>
            <input
              id="session-search"
              className="input"
              type="text"
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
              placeholder="Session code or owner email"
            />
          </div>
          <div className="toolbar-field">
            <label htmlFor="session-filter">Status filter</label>
            <select
              id="session-filter"
              className="select"
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value as SessionStatusFilter)}
            >
              <option value="all">All sessions</option>
              <option value="lobby">Lobby</option>
              <option value="in_progress">In progress</option>
              <option value="ended">Ended</option>
            </select>
          </div>
          <div className="toolbar-field">
            <button className="btn-primary" onClick={startNew}>
              Create new session
            </button>
          </div>
        </div>

        {filteredSessions.length === 0 ? (
          <div className="empty-state" style={{ marginTop: "0.9rem" }}>
            No sessions match your current filters.
          </div>
        ) : (
          <div className="card-grid" style={{ marginTop: "0.9rem" }}>
            {filteredSessions.map((s) => (
              <article key={s.id} className="item-card">
                <h4>{s.id}</h4>
                <p className="item-card-meta">
                  Status: <span className={`chip chip-${s.status}`}>{s.status.replace("_", " ")}</span>
                </p>
                <p className="item-card-meta">
                  Created {new Date(s.createdAtMs || Date.now()).toLocaleString()}
                </p>
                {isAdmin && s.ownerInstructorEmail && (
                  <p className="item-card-meta">Owner: {s.ownerInstructorEmail}</p>
                )}
                <div className="actions-row">
                  <button
                    className={gameCode === s.id ? "btn-subtle" : "btn-primary"}
                    disabled={gameCode === s.id}
                    onClick={() => selectSession(s.id)}
                  >
                    {gameCode === s.id ? "Managing" : "Manage"}
                  </button>
                  <button className="btn-danger" onClick={() => removeSession(s.id)}>
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {gameCode && config && (
        <section className="panel panel-muted">
          <div className="section-header">
            <div>
              <h3>Active Session</h3>
              <p>
                Session <strong>{gameCode}</strong>
                {round > 1 ? <> · round <strong>{round}</strong></> : null} is currently{" "}
                <span className={`chip chip-${gameStatus ?? "neutral"}`}>
                  {(gameStatus ?? "unknown").replace("_", " ")}
                </span>
              </p>
            </div>
          </div>

          {gameStatus !== "ended" && (
            <div className="join-card">
              <div>
                <div className="join-card-label">
                  {gameStatus === "lobby" ? "Students join with this code" : "Latecomers can still join with this code"}
                </div>
                <div className="join-card-code" aria-label={`Session code ${gameCode.split("").join(" ")}`}>
                  {gameCode.split("").map((ch, i) => (
                    <span key={i} aria-hidden="true">
                      {ch}
                    </span>
                  ))}
                </div>
              </div>
              <div className="join-card-link">
                <p>
                  Show this on the projector. Students open <strong>{window.location.host}</strong>, press
                  Join Game and type the code. Or share the link, which fills the code in for them:
                </p>
                <div className="join-card-link-row">
                  <code>{joinLinkFor(gameCode)}</code>
                  <button type="button" className="btn-subtle" onClick={copyJoinLink}>
                    {linkCopied ? "Copied" : "Copy link"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label htmlFor="cfg-weeks">Total weeks</label>
              <input
                id="cfg-weeks"
                className="input"
                type="number"
                min={1}
                value={configDraft.nWeeks}
                onChange={(e) =>
                  setConfigDraft((p) => ({ ...p, nWeeks: parseInt(e.target.value, 10) || 1 }))
                }
              />
              <p className="field-help">Number of simulated weeks in this session.</p>
            </div>
            <div className="field">
              <label htmlFor="cfg-inventory-cost">Inventory cost</label>
              <input
                id="cfg-inventory-cost"
                className="input"
                type="number"
                min={0}
                step="0.1"
                value={configDraft.inventoryCost}
                onChange={(e) =>
                  setConfigDraft((p) => ({ ...p, inventoryCost: parseFloat(e.target.value) || 0 }))
                }
              />
              <p className="field-help">Weekly cost per unit of inventory held.</p>
            </div>
            <div className="field">
              <label htmlFor="cfg-backlog-cost">Backlog cost</label>
              <input
                id="cfg-backlog-cost"
                className="input"
                type="number"
                min={0}
                step="0.1"
                value={configDraft.backlogCost}
                onChange={(e) =>
                  setConfigDraft((p) => ({ ...p, backlogCost: parseFloat(e.target.value) || 0 }))
                }
              />
              <p className="field-help">Weekly penalty per unit of unmet demand.</p>
            </div>
            <div className="field">
              <label htmlFor="cfg-max-order">Largest order per week</label>
              <input
                id="cfg-max-order"
                className="input"
                type="number"
                min={10}
                step="10"
                value={configDraft.maxOrder ?? DEFAULT_MAX_ORDER}
                onChange={(e) =>
                  setConfigDraft((p) => ({ ...p, maxOrder: parseInt(e.target.value, 10) || DEFAULT_MAX_ORDER }))
                }
              />
              <p className="field-help">
                Keeps one runaway order from knocking a team out of the game. Applies to students and robots.
              </p>
            </div>
          </div>

          <div className="option-list">
            <div className="option-item">
              <label className="checkbox-control" htmlFor="cfg-extra-order-delay">
                <input
                  id="cfg-extra-order-delay"
                  type="checkbox"
                  checked={Boolean(configDraft.extraOrderDelay)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, extraOrderDelay: e.target.checked }))}
                />
                Use extra order delay
              </label>
              <p className="field-help">Orders take one more week to reach the supplier, which makes the chain harder to manage.</p>
            </div>
            <div className="option-item">
              <label className="checkbox-control" htmlFor="cfg-show-upstream-backorders">
                <input
                  id="cfg-show-upstream-backorders"
                  type="checkbox"
                  checked={Boolean(configDraft.displayUpstreamBackorders)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, displayUpstreamBackorders: e.target.checked }))}
                />
                Show upstream backorders
              </label>
              <p className="field-help">Students see how many units their supplier still owes them.</p>
            </div>
            <div className="option-item">
              <label className="checkbox-control" htmlFor="cfg-inventory-position">
                <input
                  id="cfg-inventory-position"
                  type="checkbox"
                  checked={Boolean(configDraft.showInventoryPosition)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, showInventoryPosition: e.target.checked }))}
                />
                Show inventory position
              </label>
              <p className="field-help">Students see stock minus backlog plus everything on order. Losing track of what is on its way is a big cause of the bullwhip effect, so this works well as the change for a second round.</p>
            </div>
            <div className="option-item">
              <label className="checkbox-control" htmlFor="cfg-tutorial">
                <input
                  id="cfg-tutorial"
                  type="checkbox"
                  checked={tutorialEnabledOf(configDraft)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, tutorial: e.target.checked }))}
                />
                Offer students a tutorial
              </label>
              <p className="field-help">A short hands-on tour of the game screen while students wait. It explains the screen and the rules only, with no tips on how much to order, and they can skip it.</p>
            </div>
            <div className="option-item">
              <label className="checkbox-control" htmlFor="cfg-avatars">
                <input
                  id="cfg-avatars"
                  type="checkbox"
                  checked={avatarsEnabledOf(configDraft)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, avatars: e.target.checked }))}
                />
                Let students build a beer avatar
              </label>
              <p className="field-help">Students pick a glass, beer, foam and fill level, shown on the lobby&apos;s bar shelf. When off, everyone gets a random beer.</p>
            </div>
          </div>

          <div className="field" style={{ marginTop: "0.9rem" }}>
            <label htmlFor="cfg-robot-style">Robot players</label>
            <select
              id="cfg-robot-style"
              className="select"
              value={robotStyleOf(configDraft)}
              onChange={(e) =>
                setConfigDraft((p) => ({ ...p, robotStyle: e.target.value === "steady" ? "steady" : "human" }))
              }
            >
              <option value="human">Like a typical student</option>
              <option value="steady">Steady (pass orders through)</option>
            </select>
            <p className="field-help">
              How robots fill empty seats. &quot;Like a typical student&quot; orders the way past
              students did, mistakes included, so teams with robots have no built-in advantage.
              &quot;Steady&quot; passes on the order it receives and usually beats human players.
            </p>
          </div>

          <div className="checkbox-row checkbox-row--strong" style={{ marginTop: "0.9rem" }}>
            <label className="checkbox-control" htmlFor="cfg-sync-weeks">
              <input
                id="cfg-sync-weeks"
                type="checkbox"
                checked={syncWeeksOf(configDraft)}
                onChange={(e) => setConfigDraft((p) => ({ ...p, syncWeeks: e.target.checked }))}
              />
              Keep all teams on the same week
            </label>
          </div>
          <p className="field-help">
            On: no team starts the next week until every team has placed its orders, so the whole class
            moves together. Good in a classroom; a team that is done sees &quot;waiting for the other
            teams&quot;. Off: every team plays at its own pace, which suits online and asynchronous classes.
            Teams formed after the start play at their own pace until they catch up with the class. You can
            switch this at any time.
          </p>

          <div className="field" style={{ marginTop: "0.9rem" }}>
            <label htmlFor="cfg-advisor">Order advisor</label>
            <select
              id="cfg-advisor"
              className="select"
              value={advisorModeOf(configDraft)}
              disabled={experimentOn(configDraft)}
              onChange={(e) => setConfigDraft((p) => ({ ...p, advisor: e.target.value as AdvisorMode }))}
            >
              {ADVISOR_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {ADVISOR_LABELS[mode]}
                </option>
              ))}
            </select>
            <p className="field-help">
              An automated advisor that suggests how much to order, worked out from the same numbers the
              student sees with a standard inventory rule (no AI chatbot, no extra cost). Delegation: each week
              students can type their own order or let the advisor decide without seeing its number first.
              Recommendation: students see the suggested order and can take it or type a different one. With
              explanation: they also see a few sentences on how the advisor got there. Good for discussing
              trust in algorithms: you can see each week who followed the advice. Robots never use it.
              {experimentOn(configDraft) ? " In an experiment, each condition below sets its own advisor." : ""}
            </p>
          </div>

          <div className="field" style={{ marginTop: "0.9rem" }}>
            <ExperimentSettings
              draft={configDraft}
              setDraft={setConfigDraft}
              locked={gameStatus === "in_progress"}
            />
          </div>

          <div className="field" style={{ marginTop: "0.9rem" }}>
            <label htmlFor="cfg-notes">Session notes</label>
            <textarea
              id="cfg-notes"
              className="textarea"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <p className="field-help">
              Shared context for students or facilitators. Saved with session settings.
            </p>
          </div>

          <div className="actions-row">
            <button
              className={gameStatus === "lobby" ? "btn-subtle" : "btn-primary"}
              onClick={saveConfig}
              disabled={!configIsDirty}
            >
              {configIsDirty ? "Save settings" : "Settings saved"}
            </button>
            {gameStatus === "lobby" && (
              <button
                className="btn-primary btn-start"
                onClick={startGame}
                disabled={players.length === 0 || startBusy}
                title={players.length === 0 ? "Wait until at least one student has joined" : undefined}
              >
                {startBusy
                  ? "Starting…"
                  : players.length === 0
                    ? "Start game (no students yet)"
                    : `Start game with ${players.length} student${players.length === 1 ? "" : "s"}`}
              </button>
            )}
            {gameStatus === "ended" && (
              <button className="btn-primary" onClick={startNextRound} disabled={roundBusy}>
                {roundBusy ? "Starting…" : `Start round ${round + 1} with the same teams`}
              </button>
            )}
            {gameStatus !== "ended" && (
              <button className="btn-danger" onClick={endSession}>
                {gameStatus === "lobby" ? "End session" : `End round ${round}`}
              </button>
            )}
          </div>
          {gameStatus === "ended" && (
            <p className="field-help" style={{ marginTop: "0.6rem" }}>
              To play again with the same session code, change any settings above (for example, turn
              on the extra order delay), then start the next round. Students stay on their screens and
              are moved to week 1 automatically. Earlier rounds stay available in the results below.
            </p>
          )}
          {configIsDirty && (
            <p className="field-help field-help-warning" style={{ marginTop: "0.6rem" }} role="status">
              You have unsaved changes.
              {gameStatus === "lobby" ? " Starting the game saves them too." : ""}
            </p>
          )}
        </section>
      )}

      {gameCode && gameStatus === "lobby" && (
        <section className="panel">
          <div className="section-header">
            <div>
              <h3>Students in the lobby ({players.length})</h3>
              <p>Everyone who has joined so far. Start the game once the class is in.</p>
            </div>
            <div className="tab-row">
              <span className="chip chip-online">{presenceSummary.onlineCount} online</span>
              <span className="chip chip-offline">{presenceSummary.offlineCount} offline</span>
              {tutorialOn && players.length > 0 && (
                <span className="chip chip-neutral">
                  {tutorialSummary.done}/{players.length} finished tutorial
                  {tutorialSummary.skipped > 0 ? ` · ${tutorialSummary.skipped} skipped` : ""}
                </span>
              )}
            </div>
          </div>

          {players.length > 0 && (
            <div className="host-bar-shelf">
              <BarShelf entries={players} beerSize={64} />
            </div>
          )}

          {players.length === 0 ? (
            <div className="empty-state">
              Nobody has joined yet. Students appear here as soon as they enter the code {gameCode}.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Last seen</th>
                    {tutorialOn && <th>Tutorial</th>}
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => {
                    const online =
                      p.lastHeartbeatAtMs !== null &&
                      nowMs - p.lastHeartbeatAtMs <= ONLINE_THRESHOLD_MS;
                    const seen =
                      p.lastHeartbeatAtMs === null
                        ? "No heartbeat yet"
                        : `${Math.max(0, Math.floor((nowMs - p.lastHeartbeatAtMs) / 1000))}s ago`;
                    return (
                      <tr key={p.id} className={online ? "" : "row-offline"}>
                        <td>{p.name}</td>
                        <td>
                          <span className={`chip ${online ? "chip-online" : "chip-offline"}`}>
                            {online ? "online" : "offline"}
                          </span>
                        </td>
                        <td>{seen}</td>
                        {tutorialOn && (
                          <td>
                            <TutorialChip status={p.tutorial} />
                          </td>
                        )}
                        <td>
                          <button className="btn-danger" onClick={() => removePlayer(p)}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {gameCode && gameStatus === "in_progress" && (
        <section className="panel">
          <div className="section-header">
            <div>
              <h3>In-Progress Teams</h3>
              <p>
                Track role-level progress and unblock stuck decisions in real time. Click a team or a student
                to follow their decisions week by week. Keep this page open while teams play: it is what
                moves each team on to its next week.
              </p>
            </div>
            <div className="tab-row">
              <span className="chip chip-success">{inProgressSummary.submittedRoles} submitted</span>
              <span className="chip chip-pending">{inProgressSummary.waitingRoles} waiting</span>
              <span className="chip chip-neutral">{inProgressSummary.waitingTeams} teams waiting</span>
              {syncInfo && (
                <span className="chip chip-pending" title="All teams are kept on the same week">
                  Week {syncInfo.week}: {syncInfo.ready}/{syncInfo.total} teams ready
                </span>
              )}
            </div>
          </div>

          {waitingPlayers.length > 0 && (
            <div className="alert alert-warning waiting-seat-alert" role="status">
              <div>
                <strong>
                  {waitingPlayers.length} student{waitingPlayers.length === 1 ? " is" : "s are"} waiting
                  for a seat:
                </strong>{" "}
                {waitingPlayers
                  .map((p) =>
                    tutorialOn
                      ? `${p.name} (tutorial ${p.tutorial === "done" ? "finished" : p.tutorial === "skipped" ? "skipped" : "not yet"})`
                      : p.name
                  )
                  .join(", ")}
                <p className="field-help">
                  Seating fills robot seats first, then forms new teams (up to four students each,
                  with robots in any empty roles). New teams start at week 1.
                </p>
              </div>
              <div className="actions-row">
                <button className="btn-primary" onClick={seatWaiting} disabled={seatingBusy}>
                  {seatingBusy ? "Seating…" : "Seat waiting students"}
                </button>
                {waitingPlayers.map((p) => (
                  <button key={p.id} className="btn-subtle" onClick={() => removePlayer(p)}>
                    Remove {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {teams.length === 0 ? (
            <div className="empty-state">Waiting for teams to initialize...</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table teams-compact-table">
                <colgroup>
                  <col className="teams-col-team" />
                  {experimentActive && <col className="teams-col-arm" />}
                  <col className="teams-col-week" />
                  <col className="teams-col-cost" />
                  <col className="teams-col-role" />
                  <col className="teams-col-role" />
                  <col className="teams-col-role" />
                  <col className="teams-col-role" />
                  <col className="teams-col-waiting" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Team</th>
                    {experimentActive && <th>Condition</th>}
                    <th className="num teams-col-center">Week</th>
                    <th className="num teams-col-center">Cost</th>
                    <th>Retailer</th>
                    <th>Wholesaler</th>
                    <th>Distributor</th>
                    <th>Factory</th>
                    <th className="num">Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {teams.map((team) => {
                    const waitingCount = ROLES.filter(
                      (role) => !team.stages[role].isRobot && !team.ordersSubmitted?.[role]
                    ).length;
                    return (
                      <tr
                        key={team.id}
                        className={`${waitingCount > 0 ? "row-waiting" : ""}${detail?.teamId === team.id ? " row-selected" : ""}`}
                      >
                        <td>
                          <button
                            className="btn-link team-open-btn"
                            aria-expanded={detail?.teamId === team.id}
                            onClick={() => toggleDetail(team.id, null)}
                          >
                            <strong>{team.name}</strong>
                          </button>
                        </td>
                        {experimentActive && <td>{armOf(config, team)?.name ?? "–"}</td>}
                        <td className="num teams-col-center">
                          {team.currentWeek}
                          {config ? `/${config.nWeeks}` : ""}
                        </td>
                        <td className="num teams-col-center">${(team.totalCost || 0).toFixed(2)}</td>
                        {ROLES.map((role) => {
                          const stage = team.stages[role];
                          const isHuman = !stage.isRobot;
                          const hasSubmitted = Boolean(team.ordersSubmitted?.[role]);
                          const opKey = `${team.id}:${role}`;
                          return (
                            <td key={role}>
                                <div className="team-role-cell">
                                  <div className="team-role-main">
                                    <button
                                      className="btn-link team-open-btn"
                                      onClick={() => toggleDetail(team.id, role)}
                                    >
                                      {stage.playerName ?? "Beer GPT"}
                                    </button>
                                  </div>
                                  <div className="team-role-sub">
                                    <RoleTypeIcon isHuman={isHuman} />
                                    {isHuman ? (
                                      <RoleDecisionIcon isSubmitted={hasSubmitted} />
                                    ) : (
                                      <span className="team-role-status-placeholder" aria-hidden="true" />
                                    )}
                                    {isHuman ? (
                                      <button
                                        className="btn-link btn-kick-icon"
                                        aria-label="Kick player and replace with robot"
                                        title="Kick player and replace with robot"
                                        disabled={kickingRoleKey === opKey}
                                        onClick={() => kickToRobot(team, role)}
                                      >
                                        {kickingRoleKey === opKey ? "…" : "↺"}
                                      </button>
                                    ) : (
                                      <span className="team-role-action-placeholder" aria-hidden="true" />
                                    )}
                                </div>
                              </div>
                            </td>
                          );
                        })}
                        <td className="num">
                          <strong>{waitingCount}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {detailTeam && config && (
            <TeamDetailPanel
              team={detailTeam}
              config={config}
              selectedRole={detail?.role ?? null}
              onSelectRole={(role) => setDetail((d) => (d ? { ...d, role } : d))}
              onClose={() => setDetail(null)}
              live
            />
          )}
        </section>
      )}

      {gameCode && gameStatus === "ended" && (
        <section className="panel endgame-panel">
          <div className="section-header">
            <div>
              <h3>Endgame Statistics</h3>
              <p>Session results, bullwhip metrics, and order variability by team.</p>
            </div>
            <span className="chip chip-ended">
              {round > 1 ? `Round ${round} ended` : "Session ended"}
            </span>
          </div>

          {archivedRounds.length > 0 && (
            <div className="toolbar-field round-picker">
              <label htmlFor="endgame-round">Show results for</label>
              <select
                id="endgame-round"
                className="select"
                value={shownRound}
                onChange={(e) => {
                  const picked = Number(e.target.value);
                  setViewRound(picked === round ? null : picked);
                }}
              >
                {archivedRounds
                  .filter((r) => r.round !== round)
                  .map((r) => (
                    <option key={r.round} value={r.round}>
                      Round {r.round}
                    </option>
                  ))}
                <option value={round}>Round {round} (latest)</option>
              </select>
              {shownRoundConfig && (
                <p className="field-help">
                  {describeRoundSettings(shownRoundConfig)}
                </p>
              )}
            </div>
          )}

          <div className="actions-row export-actions">
            <button className="btn-subtle" onClick={downloadCompleteData} disabled={csvExporting}>
              {csvExporting
                ? "Preparing CSV bundle..."
                : archivedRounds.length > 0
                  ? "Download complete data (all rounds)"
                  : "Download complete data"}
            </button>
            <button className="btn-primary" onClick={exportReportPdf} disabled={pdfExporting}>
              {pdfExporting ? "Building PDF..." : "Export leaderboard + charts (PDF)"}
            </button>
          </div>

          <div className="endgame-report" ref={reportRef}>
            <section className="endgame-block">
              <div className="section-header">
                <div>
                  <h4>{archivedRounds.length > 0 ? `Leaderboard: round ${shownRound}` : "Leaderboard"}</h4>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="num">Rank</th>
                      <th>Team</th>
                      {reportExperiment && <th>Condition</th>}
                      <th className="num">Total cost</th>
                      <th className="num">Robot players</th>
                      <th className="num">Bullwhip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboardRows.map((row) => (
                      <tr key={row.teamId}>
                        <td className="num">{row.rank}</td>
                        <td>
                          <button
                            className="btn-link team-open-btn"
                            aria-expanded={detail?.teamId === row.teamId}
                            onClick={() => toggleDetail(row.teamId, null)}
                          >
                            {row.teamName}
                          </button>
                        </td>
                        {reportExperiment && shownRoundConfig && (
                          <td>{armOf(shownRoundConfig, reportTeams.find((t) => t.id === row.teamId))?.name ?? "–"}</td>
                        )}
                        <td className="num">${row.totalCost.toFixed(2)}</td>
                        <td className="num">{row.robotCount}</td>
                        <td className="num">{formatBullwhip(row.bullwhip)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="field-help">Click a team to see its decisions week by week.</p>
              {reportDetailTeam && shownRoundConfig && (
                <TeamDetailPanel
                  team={reportDetailTeam}
                  config={shownRoundConfig}
                  selectedRole={detail?.role ?? null}
                  onSelectRole={(role) => setDetail((d) => (d ? { ...d, role } : d))}
                  onClose={() => setDetail(null)}
                  live={false}
                />
              )}
            </section>

            {reportExperiment && shownRoundConfig && (
              <ExperimentResults
                teams={reportTeams}
                config={shownRoundConfig}
                seed={`${gameCode}|${shownRound}`}
              />
            )}

            <section className="endgame-block">
              <div className="section-header">
                <div>
                  <h4>Orders Over Time (All Teams)</h4>
                </div>
              </div>
              <div className="endgame-chart-grid">
                {orderedTeamsForReport.map((team) => (
                  <article key={team.id} className="endgame-chart-card">
                    <h5>{team.name}</h5>
                    <TeamOrdersLineChart team={team} />
                  </article>
                ))}
              </div>
            </section>

            <section className="endgame-block">
              <div className="section-header">
                <div>
                  <h4>Order Standard Deviation by Team and Role</h4>
                </div>
              </div>
              <TeamRoleStdDevGroupedBarChart rows={stdDevRows} />
            </section>
          </div>
        </section>
      )}

      <div aria-live="polite" className="toast-region">
        {feedback && (
          <div className={`alert toast ${feedback.tone === "error" ? "alert-error" : "alert-success"}`}>
            <span>{feedback.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="Dismiss message"
              onClick={() => setFeedback(null)}
            >
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

function RoleTypeIcon({ isHuman }: { isHuman: boolean }) {
  return (
    <span
      className="team-role-icon"
      aria-label={isHuman ? "Human" : "Robot"}
      title={isHuman ? "Human" : "Robot"}
    >
      <span className="team-role-icon-emoji" aria-hidden="true">
        {isHuman ? "👤" : "🤖"}
      </span>
    </span>
  );
}

function RoleDecisionIcon({ isSubmitted }: { isSubmitted: boolean }) {
  return (
    <span
      className={`team-role-status-icon ${isSubmitted ? "is-submitted" : "is-waiting"}`}
      aria-label={isSubmitted ? "Submitted" : "Waiting"}
      title={isSubmitted ? "Submitted" : "Waiting"}
    >
      <span aria-hidden="true">{isSubmitted ? "✓" : "⌛"}</span>
    </span>
  );
}

function TutorialChip({ status }: { status: TutorialStatus | null }) {
  if (status === "done") return <span className="chip chip-success">finished</span>;
  if (status === "skipped") return <span className="chip chip-neutral">skipped</span>;
  return <span className="chip chip-pending">not yet</span>;
}

function describeRoundSettings(cfg: GameConfig): string {
  return [
    `${cfg.nWeeks} weeks`,
    cfg.extraOrderDelay ? "extra order delay on" : "no extra order delay",
    cfg.displayUpstreamBackorders ? "upstream backorders shown" : "upstream backorders hidden",
    cfg.showInventoryPosition ? "inventory position shown" : "inventory position hidden",
    robotStyleOf(cfg) === "steady" ? "steady robots" : "student-like robots",
    `orders up to ${maxOrderOf(cfg)} per week`,
    syncWeeksOf(cfg) ? "teams kept on the same week" : "teams at their own pace",
    experimentOn(cfg)
      ? `experiment: ${cfg.experiment!.arms.map((a) => a.name).join(" vs ")}`
      : advisorModeOf(cfg) !== "off"
        ? `advisor: ${ADVISOR_LABELS[advisorModeOf(cfg)].toLowerCase()}`
        : "no advisor",
  ].join(" · ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toSessionStatus(value: unknown): SessionLite["status"] {
  if (value === "lobby" || value === "in_progress" || value === "ended") {
    return value;
  }
  return "lobby";
}

function toMillis(value: unknown): number | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const timestamp = value as { toMillis?: () => number; seconds?: number };
  if (typeof timestamp.toMillis === "function") {
    return timestamp.toMillis();
  }
  if (typeof timestamp.seconds === "number") {
    return timestamp.seconds * 1000;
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

function formatBullwhip(value: number | null): string {
  if (value === null) return "N/A";
  return value.toFixed(3);
}

export default HostLobby;
