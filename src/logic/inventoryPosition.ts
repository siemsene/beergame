// src/logic/inventoryPosition.ts
// Inventory position = inventory - backlog + on order. "On order" is everything
// this stage ordered that has not arrived yet: beer in transit (or being
// brewed), what the supplier still owes (its backlog), and, with the extra
// order delay, last week's order the supplier has not seen yet. A student could
// work this out from their own records, so showing it reveals nothing hidden.
import { GameConfig, Role, TeamState } from "./gameModel";
import { orderFeatures } from "./robotOrders";

export interface InventoryPosition {
  inventory: number;
  backlog: number;
  onOrder: number;
  position: number;
}

export function inventoryPosition(team: TeamState, role: Role, config: GameConfig): InventoryPosition {
  const stage = team.stages[role];
  const { supplyLine } = orderFeatures(team, role, config);
  const inventory = stage.inventory ?? 0;
  const backlog = stage.backlog ?? 0;
  return { inventory, backlog, onOrder: supplyLine, position: inventory - backlog + supplyLine };
}
