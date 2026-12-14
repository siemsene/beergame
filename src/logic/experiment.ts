// src/logic/experiment.ts
// Experiment mode: the instructor defines treatment arms and teams are
// randomised to them. Arms change only what students see (the order advisor,
// inventory position, upstream backorders), never the rules or costs, so team
// costs stay comparable across arms.
import {
  AdviceChoice,
  ADVISOR_MODES,
  AdvisorMode,
  ExperimentArm,
  ExperimentConfig,
  GameConfig,
  TeamState,
} from "./gameModel";
import { hashString, mulberry32 } from "./random";

export const MIN_ARMS = 2;
export const MAX_ARMS = 4;
const ARM_NAME_MAX = 40;

export function defaultArms(): ExperimentArm[] {
  return [
    { id: "A", name: "Control", advisor: "off", showInventoryPosition: false, displayUpstreamBackorders: false },
    { id: "B", name: "Advisor", advisor: "recommend", showInventoryPosition: false, displayUpstreamBackorders: false },
  ];
}

/** Whether the session runs as an experiment with at least two arms. */
export function experimentOn(config: Pick<GameConfig, "experiment"> | null | undefined): boolean {
  return config?.experiment?.enabled === true && (config.experiment.arms?.length ?? 0) >= MIN_ARMS;
}

/** Cleans arms coming from the settings form (or an old session). */
export function sanitizeExperiment(input: unknown): ExperimentConfig {
  const raw = (input ?? {}) as Partial<ExperimentConfig>;
  const rawArms = Array.isArray(raw.arms) ? raw.arms.slice(0, MAX_ARMS) : [];
  const usedIds = new Set<string>();
  const arms: ExperimentArm[] = rawArms.map((arm, i) => {
    let id = typeof arm?.id === "string" && arm.id.trim() ? arm.id.trim().slice(0, 8) : String.fromCharCode(65 + i);
    while (usedIds.has(id)) id = `${id}${i}`;
    usedIds.add(id);
    const name = typeof arm?.name === "string" ? arm.name.trim().slice(0, ARM_NAME_MAX) : "";
    return {
      id,
      name: name || `Arm ${String.fromCharCode(65 + i)}`,
      advisor: ADVISOR_MODES.includes(arm?.advisor as AdvisorMode) ? (arm.advisor as AdvisorMode) : "off",
      showInventoryPosition: Boolean(arm?.showInventoryPosition),
      displayUpstreamBackorders: Boolean(arm?.displayUpstreamBackorders),
    };
  });
  return { enabled: Boolean(raw.enabled) && arms.length >= MIN_ARMS, arms };
}

export function armOf(config: GameConfig | null | undefined, team: Pick<TeamState, "armId"> | null | undefined) {
  if (!config || !experimentOn(config) || !team?.armId) return null;
  return config.experiment!.arms.find((arm) => arm.id === team.armId) ?? null;
}

/** The settings a team plays with: the session's, with its arm's overrides applied. */
export function effectiveConfig(config: GameConfig, team: Pick<TeamState, "armId"> | null | undefined): GameConfig {
  const arm = armOf(config, team);
  if (!arm) return config;
  return {
    ...config,
    advisor: arm.advisor,
    showInventoryPosition: arm.showInventoryPosition,
    displayUpstreamBackorders: arm.displayUpstreamBackorders,
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Block randomisation: teams are shuffled and dealt to arms in turn (the arm
 * order is shuffled too), so arm sizes differ by at most one.
 */
export function assignArms(teamIds: string[], arms: ExperimentArm[], seed: string): Record<string, string> {
  const rand = mulberry32(hashString(`arms|${seed}`));
  const shuffledArms = shuffle(arms, rand);
  const shuffledTeams = shuffle(teamIds, rand);
  const result: Record<string, string> = {};
  shuffledTeams.forEach((teamId, i) => {
    result[teamId] = shuffledArms[i % shuffledArms.length].id;
  });
  return result;
}

/** Arm for a team formed after the start: the arm with the fewest teams (ties broken at random). */
export function armForNewTeam(
  existing: Pick<TeamState, "armId">[],
  arms: ExperimentArm[],
  seed: string
): string {
  const counts = new Map(arms.map((arm) => [arm.id, 0]));
  for (const team of existing) {
    if (team.armId && counts.has(team.armId)) counts.set(team.armId, counts.get(team.armId)! + 1);
  }
  const fewest = Math.min(...counts.values());
  const candidates = arms.filter((arm) => counts.get(arm.id) === fewest);
  const rand = mulberry32(hashString(`newarm|${seed}`));
  return candidates[Math.floor(rand() * candidates.length)].id;
}

export const ADVISOR_LABELS: Record<AdvisorMode, string> = {
  off: "No advisor",
  delegate: "Delegation",
  recommend: "Recommendation",
  explain: "Recommendation + explanation",
};

export const ADVICE_CHOICE_LABELS: Record<AdviceChoice, string> = {
  delegated: "Let advisor decide",
  accepted: "Followed advice",
  adjusted: "Changed advice",
  own: "Own decision",
};

/** Short description of what an arm's students see, for the host. */
export function describeArm(arm: ExperimentArm): string {
  const parts = [ADVISOR_LABELS[arm.advisor]];
  if (arm.showInventoryPosition) parts.push("inventory position");
  if (arm.displayUpstreamBackorders) parts.push("upstream backorders");
  return parts.join(" · ");
}
