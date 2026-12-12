// Pure-logic tests (no browser page): the weekly order cap and the
// "is this order right?" check.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig, ROLES } from "../src/logic/gameModel";
import { computeOrdersForWeek } from "../src/logic/robotOrders";
import { clampOrder, DEFAULT_MAX_ORDER, isUnusuallyLarge, maxOrderOf } from "../src/logic/orderLimits";

test.describe("order cap", () => {
  test("new sessions cap orders at 200; older sessions without the setting get the same", () => {
    expect(defaultConfig().maxOrder).toBe(200);
    expect(maxOrderOf({})).toBe(DEFAULT_MAX_ORDER);
    expect(maxOrderOf({ maxOrder: 0 })).toBe(DEFAULT_MAX_ORDER);
    expect(maxOrderOf({ maxOrder: 500 })).toBe(500);
  });

  test("absurd orders are cut to the cap, and negative ones to zero", () => {
    expect(clampOrder(1e294, {})).toBe(200);
    expect(clampOrder(Infinity, {})).toBe(200);
    expect(clampOrder(-5, {})).toBe(0);
    expect(clampOrder(12.6, { maxOrder: 100 })).toBe(13);
  });

  test("the cap applies to students and robots when a week is processed", () => {
    const team = createInitialTeamState("t", "t");
    for (const role of ROLES) team.stages[role].isRobot = role !== "retailer";
    team.stages.wholesaler.incomingOrder = 5000; // a steady robot would pass this on
    const cfg = { ...defaultConfig(), robotStyle: "steady" as const, maxOrder: 150 };
    const orders = computeOrdersForWeek(team, cfg, { retailer: 100000 });
    expect(orders.retailer).toBe(150);
    expect(orders.wholesaler).toBe(150);
  });
});

test.describe("is this order right?", () => {
  const calm = { incoming: 8, lastOrder: 8, backlog: 0 };

  test("asks about orders far out of line with the situation", () => {
    expect(isUnusuallyLarge(100, calm)).toBe(true); // extra zero on 10
    expect(isUnusuallyLarge(80, calm)).toBe(true);
  });

  test("leaves ordinary and moderately large orders alone", () => {
    expect(isUnusuallyLarge(12, calm)).toBe(false);
    expect(isUnusuallyLarge(24, calm)).toBe(false);
    expect(isUnusuallyLarge(39, { incoming: 4, lastOrder: 4, backlog: 0 })).toBe(false);
  });

  test("does not nag students who are clearing a real backlog", () => {
    expect(isUnusuallyLarge(150, { incoming: 20, lastOrder: 60, backlog: 120 })).toBe(false);
    expect(isUnusuallyLarge(200, { incoming: 8, lastOrder: 50, backlog: 90 })).toBe(false);
  });
});
