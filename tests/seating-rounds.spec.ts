// Pure-logic tests (no browser page): seating waiting students and resetting
// teams for another round.
import { test, expect } from "@playwright/test";
import { planSeating } from "../src/logic/seating";
import { createInitialTeamState, resetTeamForNewRound, ROLES, TeamState } from "../src/logic/gameModel";

function fullTeam(id: string): TeamState {
  const team = createInitialTeamState(id, `Team ${id}`);
  ROLES.forEach((role, i) => {
    team.stages[role].playerId = `${id}-p${i}`;
    team.stages[role].playerName = `${id} player ${i}`;
    team.stages[role].isRobot = false;
  });
  team.humanCount = 4;
  return team;
}

const students = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, name: `Student ${i + 1}` }));

test.describe("planSeating", () => {
  test("when all 9 teams are full, latecomers get a new team instead of being refused", () => {
    const teams = Array.from({ length: 9 }, (_, i) => fullTeam(`team${i + 1}`));
    const plan = planSeating(students(2), teams);
    expect(plan.fills).toEqual([]);
    expect(plan.newTeams).toHaveLength(1);
    expect(plan.newTeams[0].teamId).toBe("team10");
    // Robots take the downstream roles, as at game start.
    expect(plan.newTeams[0].members.map((m) => m.role)).toEqual(["distributor", "factory"]);
  });

  test("robot seats are filled before any new team is formed", () => {
    const team = fullTeam("team1");
    team.stages.wholesaler.isRobot = true;
    team.stages.wholesaler.playerId = null;
    const plan = planSeating(students(1), [team, fullTeam("team2")]);
    expect(plan.fills).toEqual([
      { teamId: "team1", role: "wholesaler", player: { id: "s1", name: "Student 1" } },
    ]);
    expect(plan.newTeams).toEqual([]);
  });

  test("leftover students are spread evenly over as few new teams as possible", () => {
    const plan = planSeating(students(6), [fullTeam("team1")]);
    expect(plan.newTeams.map((t) => t.members.length)).toEqual([3, 3]);
    expect(plan.newTeams.map((t) => t.teamId)).toEqual(["team2", "team3"]);
    const seated = plan.newTeams.flatMap((t) => t.members.map((m) => m.player.id));
    expect(new Set(seated).size).toBe(6);
  });
});

test.describe("resetTeamForNewRound", () => {
  test("keeps players and robots in their roles but restarts the game state", () => {
    const team = fullTeam("team1");
    team.stages.factory.isRobot = true;
    team.stages.factory.playerId = null;
    team.stages.factory.playerName = "Beer GPT";
    team.humanCount = 3;
    team.currentWeek = 37;
    team.totalCost = 512.5;
    team.stages.retailer.inventory = 0;
    team.stages.retailer.backlog = 40;
    team.stages.retailer.history.push({
      week: 1, orderPlaced: 8, demandThisWeek: 4, shipped: 4, inventoryEnd: 8, backlogEnd: 0, cost: 4,
    });
    team.supplyChainCostHistory = [10, 20];

    const reset = resetTeamForNewRound(team);

    expect(reset.currentWeek).toBe(1);
    expect(reset.totalCost).toBe(0);
    expect(reset.supplyChainCostHistory).toEqual([]);
    expect(reset.stages.retailer.inventory).toBe(12);
    expect(reset.stages.retailer.backlog).toBe(0);
    expect(reset.stages.retailer.history).toEqual([]);
    expect(reset.stages.retailer.playerId).toBe("team1-p0");
    expect(reset.stages.factory.isRobot).toBe(true);
    expect(reset.humanCount).toBe(3);
    expect(reset.name).toBe(team.name);
  });
});
