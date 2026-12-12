// Seating plan for players who are in a running session but have no seat:
// students who joined while all seats were taken, or who joined in the moment
// the game was starting.
import { Role, ROLES, TeamState } from "./gameModel";

export interface SeatCandidate {
  id: string;
  name: string;
}

export interface SeatPlan {
  /** Robot seats in existing teams that a waiting player takes over. */
  fills: { teamId: string; role: Role; player: SeatCandidate }[];
  /** New teams for players left over once every robot seat is filled. */
  newTeams: { teamId: string; members: { role: Role; player: SeatCandidate }[] }[];
}

function teamNumber(id: string): number {
  const match = /^team(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

/**
 * Fills robot seats first (lowest team number, retailer first), then groups
 * the rest into as few new teams as possible, spread evenly. As at game start,
 * robots in a short-handed team take the downstream roles.
 */
export function planSeating(waiting: SeatCandidate[], teams: TeamState[]): SeatPlan {
  const plan: SeatPlan = { fills: [], newTeams: [] };
  const queue = [...waiting];
  const sorted = [...teams].sort((a, b) => teamNumber(a.id) - teamNumber(b.id));

  for (const team of sorted) {
    for (const role of ROLES) {
      if (queue.length === 0) break;
      if (team.stages[role]?.isRobot) {
        plan.fills.push({ teamId: team.id, role, player: queue.shift()! });
      }
    }
  }

  if (queue.length === 0) return plan;

  const teamCount = Math.ceil(queue.length / ROLES.length);
  const base = Math.floor(queue.length / teamCount);
  const extra = queue.length % teamCount;
  let nextNumber = Math.max(0, ...teams.map((t) => teamNumber(t.id))) + 1;

  for (let i = 0; i < teamCount; i += 1) {
    const humans = base + (i < extra ? 1 : 0);
    const humanRoles = ROLES.slice(ROLES.length - humans);
    plan.newTeams.push({
      teamId: `team${nextNumber}`,
      members: humanRoles.map((role) => ({ role, player: queue.shift()! })),
    });
    nextNumber += 1;
  }

  return plan;
}
