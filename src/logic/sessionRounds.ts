// Host-side Firestore operations for seating waiting students and starting
// another round in the same session. Kept out of HostLobby so they can be
// tested against the Firestore emulator.
import {
  collection,
  doc,
  Firestore,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { createInitialTeamState, GameConfig, resetTeamForNewRound, ROLES, TeamState } from "./gameModel";
import { armForNewTeam, assignArms, experimentOn } from "./experiment";
import { planSeating, SeatCandidate } from "./seating";
import { pickTeamName } from "./teamNames";

/**
 * Seats players who are in the session but have no team (they joined while
 * every seat was taken, or while the game was starting): robot seats first,
 * then new teams. Players the host moved out of a team are skipped. Returns
 * how many players were seated.
 */
export async function seatWaitingPlayers(db: Firestore, gameCode: string): Promise<number> {
  const gameRef = doc(db, "games", gameCode);
  const [waitingSnap, teamsSnap] = await Promise.all([
    getDocs(query(collection(gameRef, "players"), where("teamId", "==", null))),
    getDocs(collection(gameRef, "teams")),
  ]);
  const candidateIds = waitingSnap.docs
    .filter((d) => !(d.data() as Record<string, unknown>).removedAt)
    .map((d) => d.id);
  if (candidateIds.length === 0) return 0;

  return runTransaction(db, async (tx) => {
    const gameSnap = await tx.get(gameRef);
    const sessionConfig = (gameSnap.data()?.config ?? null) as GameConfig | null;
    const teamSnaps = await Promise.all(teamsSnap.docs.map((d) => tx.get(d.ref)));
    const playerSnaps = await Promise.all(
      candidateIds.map((id) => tx.get(doc(gameRef, "players", id)))
    );
    const waiting: SeatCandidate[] = [];
    for (const snap of playerSnaps) {
      if (!snap.exists()) continue;
      const data = snap.data() as Record<string, unknown>;
      if (typeof data.teamId === "string" || data.removedAt) continue;
      waiting.push({ id: snap.id, name: typeof data.name === "string" ? data.name : "Player" });
    }
    if (waiting.length === 0) return 0;

    const liveTeams: TeamState[] = teamSnaps
      .filter((snap) => snap.exists())
      .map((snap) => ({ ...(snap.data() as TeamState), id: snap.id }));
    const plan = planSeating(waiting, liveTeams);
    const teamsById = new Map(liveTeams.map((t) => [t.id, t]));

    const addedHumans = new Map<string, number>();
    for (const fill of plan.fills) {
      const team = teamsById.get(fill.teamId)!;
      const added = (addedHumans.get(fill.teamId) ?? 0) + 1;
      addedHumans.set(fill.teamId, added);
      tx.update(doc(gameRef, "teams", fill.teamId), {
        [`stages.${fill.role}.playerId`]: fill.player.id,
        [`stages.${fill.role}.playerName`]: fill.player.name,
        [`stages.${fill.role}.isRobot`]: false,
        humanCount: (team.humanCount ?? 0) + added,
      });
      tx.update(doc(gameRef, "players", fill.player.id), {
        teamId: fill.teamId,
        teamName: team.name,
        role: fill.role,
        isRobot: false,
      });
    }

    const usedNames = new Set(liveTeams.map((t) => t.name));
    // In an experiment, a team formed now joins the condition with the fewest teams.
    const armed: Pick<TeamState, "armId">[] = [...liveTeams];
    plan.newTeams.forEach((planned, index) => {
      const team = createInitialTeamState(
        planned.teamId,
        pickTeamName(liveTeams.length + index, usedNames)
      );
      if (sessionConfig && experimentOn(sessionConfig)) {
        team.armId = armForNewTeam(armed, sessionConfig.experiment!.arms, `${gameCode}|${planned.teamId}`);
        armed.push(team);
      }
      for (const role of ROLES) {
        team.stages[role].isRobot = true;
        team.stages[role].playerName = "Beer GPT";
      }
      for (const member of planned.members) {
        team.stages[member.role].playerId = member.player.id;
        team.stages[member.role].playerName = member.player.name;
        team.stages[member.role].isRobot = false;
        team.humanCount += 1;
        tx.update(doc(gameRef, "players", member.player.id), {
          teamId: team.id,
          teamName: team.name,
          role: member.role,
          isRobot: false,
        });
      }
      tx.set(doc(gameRef, "teams", team.id), team);
    });

    return waiting.length;
  });
}

/**
 * Archives the finished round's teams under games/{code}/rounds/{round} and
 * restarts every team at week 1 with the same players, using `nextConfig`.
 */
export async function startNextRound(
  db: Firestore,
  gameCode: string,
  params: { round: number; config: GameConfig; nextConfig: GameConfig; notes: string }
): Promise<void> {
  const gameRef = doc(db, "games", gameCode);
  const teamsSnap = await getDocs(collection(gameRef, "teams"));
  const roundRef = doc(gameRef, "rounds", String(params.round));
  const batch = writeBatch(db);
  // Teams keep their condition; if the experiment is new (or its conditions
  // changed) and a team has no valid condition, every team is randomised again.
  const teams = teamsSnap.docs.map((d) => ({ ...(d.data() as TeamState), id: d.id }));
  let newArms: Record<string, string> | null = null;
  if (experimentOn(params.nextConfig)) {
    const armIds = new Set(params.nextConfig.experiment!.arms.map((a) => a.id));
    if (teams.some((t) => !t.armId || !armIds.has(t.armId))) {
      newArms = assignArms(
        teams.map((t) => t.id),
        params.nextConfig.experiment!.arms,
        `${gameCode}|round${params.round + 1}`
      );
    }
  }
  batch.set(roundRef, {
    round: params.round,
    config: params.config,
    endedAt: serverTimestamp(),
    teamCount: teamsSnap.size,
  });
  teamsSnap.docs.forEach((teamDoc) => {
    const team = { ...(teamDoc.data() as TeamState), id: teamDoc.id };
    batch.set(doc(roundRef, "teams", teamDoc.id), team);
    const fresh = resetTeamForNewRound(team);
    if (newArms) fresh.armId = newArms[team.id];
    if (!experimentOn(params.nextConfig)) delete fresh.armId;
    batch.set(teamDoc.ref, fresh);
  });
  batch.update(gameRef, {
    status: "in_progress",
    round: params.round + 1,
    config: params.nextConfig,
    notes: params.notes,
  });
  await batch.commit();
}
