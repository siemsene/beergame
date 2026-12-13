import { strToU8, zipSync } from "fflate";
import { EndgameLeaderboardRow, TeamRoleStdDevRow } from "../logic/endgameAnalytics";
import { ROLES, TeamState } from "../logic/gameModel";
import { downloadBlob, toCsv, toIsoString } from "./csv";

export interface RoundExport {
  round: number;
  /** The settings the round was played with. */
  config: Record<string, unknown>;
  teams: TeamState[];
  leaderboardRows: EndgameLeaderboardRow[];
  stdDevRows: TeamRoleStdDevRow[];
}

interface SessionCsvExportInput {
  gameCode: string;
  sessionData: Record<string, unknown>;
  /** Every round played in the session, oldest first. */
  rounds: RoundExport[];
  players: Array<{ id: string; data: Record<string, unknown> }>;
}

// One row per round, since settings can change between rounds.
function buildSessionCsv(input: SessionCsvExportInput): string {
  const rows: unknown[][] = [
    [
      "game_code",
      "round",
      "status",
      "created_at",
      "expires_at",
      "owner_instructor_id",
      "owner_instructor_email",
      "human_join_count",
      "notes",
      "config_n_weeks",
      "config_inventory_cost",
      "config_backlog_cost",
      "config_extra_order_delay",
      "config_display_upstream_backorders",
      "config_robot_style",
      "config_max_order",
      "config_customer_demand",
    ],
  ];
  input.rounds.forEach(({ round, config }) => {
    rows.push([
      input.gameCode,
      round,
      input.sessionData.status ?? "",
      toIsoString(input.sessionData.createdAt),
      toIsoString(input.sessionData.expiresAt),
      input.sessionData.ownerInstructorId ?? "",
      input.sessionData.ownerInstructorEmail ?? "",
      input.sessionData.humanJoinCount ?? "",
      input.sessionData.notes ?? "",
      config.nWeeks ?? "",
      config.inventoryCost ?? "",
      config.backlogCost ?? "",
      config.extraOrderDelay ?? "",
      config.displayUpstreamBackorders ?? "",
      config.robotStyle ?? "",
      config.maxOrder ?? "",
      Array.isArray(config.customerDemand) ? config.customerDemand.join(";") : "",
    ]);
  });
  return toCsv(rows);
}

function buildLeaderboardCsv(rounds: RoundExport[]): string {
  const table: unknown[][] = [
    ["round", "rank", "team_id", "team_name", "total_cost", "robot_count", "bullwhip"],
  ];
  rounds.forEach(({ round, leaderboardRows }) => leaderboardRows.forEach((row) => {
    table.push([
      round,
      row.rank,
      row.teamId,
      row.teamName,
      row.totalCost.toFixed(2),
      row.robotCount,
      row.bullwhip === null ? "N/A" : row.bullwhip.toFixed(6),
    ]);
  }));
  return toCsv(table);
}

function buildStdDevCsv(rounds: RoundExport[]): string {
  const table: unknown[][] = [
    [
      "round",
      "team_id",
      "team_name",
      "retailer_stddev",
      "wholesaler_stddev",
      "distributor_stddev",
      "factory_stddev",
    ],
  ];
  rounds.forEach(({ round, stdDevRows }) => stdDevRows.forEach((row) => {
    table.push([
      round,
      row.teamId,
      row.teamName,
      row.retailerStdDev.toFixed(6),
      row.wholesalerStdDev.toFixed(6),
      row.distributorStdDev.toFixed(6),
      row.factoryStdDev.toFixed(6),
    ]);
  }));
  return toCsv(table);
}

function buildTeamOrdersCsv(rounds: RoundExport[]): string {
  const table: unknown[][] = [
    [
      "round",
      "team_id",
      "team_name",
      "role",
      "week",
      "order_placed",
      "demand_this_week",
      "shipped",
      "inventory_end",
      "backlog_end",
      "cost",
    ],
  ];

  rounds.forEach(({ round, teams }) => teams.forEach((team) => {
    ROLES.forEach((role) => {
      team.stages[role].history.forEach((record) => {
        table.push([
          round,
          team.id,
          team.name,
          role,
          record.week,
          record.orderPlaced,
          record.demandThisWeek,
          record.shipped,
          record.inventoryEnd,
          record.backlogEnd,
          record.cost.toFixed(6),
        ]);
      });
    });
  }));

  return toCsv(table);
}

function buildPlayersCsv(players: Array<{ id: string; data: Record<string, unknown> }>): string {
  const table: unknown[][] = [
    [
      "player_id",
      "name",
      "normalized_name",
      "team_id",
      "team_name",
      "role",
      "is_robot",
      "created_at",
      "last_heartbeat_at",
      "removed_at",
      "removed_by",
      "tutorial",
      "tutorial_at",
    ],
  ];

  players.forEach(({ id, data }) => {
    table.push([
      id,
      data.name ?? "",
      data.normalizedName ?? "",
      data.teamId ?? "",
      data.teamName ?? "",
      data.role ?? "",
      data.isRobot === true,
      toIsoString(data.createdAt),
      toIsoString(data.lastHeartbeatAt),
      toIsoString(data.removedAt),
      data.removedBy ?? "",
      data.tutorial ?? "",
      toIsoString(data.tutorialAt),
    ]);
  });

  return toCsv(table);
}

export function downloadSessionCsvBundle(input: SessionCsvExportInput): void {
  const files: Record<string, Uint8Array> = {
    "session.csv": strToU8(buildSessionCsv(input)),
    "leaderboard.csv": strToU8(buildLeaderboardCsv(input.rounds)),
    "team_role_stddev.csv": strToU8(buildStdDevCsv(input.rounds)),
    "team_orders.csv": strToU8(buildTeamOrdersCsv(input.rounds)),
    "players.csv": strToU8(buildPlayersCsv(input.players)),
  };

  const zipBytes = zipSync(files, { level: 6 });
  const blobBytes = new Uint8Array(zipBytes.byteLength);
  blobBytes.set(zipBytes);
  const blob = new Blob([blobBytes], { type: "application/zip" });
  downloadBlob(blob, `${input.gameCode}-session-data.zip`);
}
