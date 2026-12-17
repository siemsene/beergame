// The guided tutorial script. Each step points at a part of the real game board
// (a `data-tour` anchor in PlayerBoard) and either explains it (Next) or asks
// the player to do something, detected from the tutorial game's state.
//
// The tutorial explains the screen and the rules only. It deliberately gives
// no ordering advice: discovering the bullwhip effect is the point of the game
// and of the instructor's debrief.
import type { ReactNode } from "react";
import type { Role } from "../../logic/gameModel";

/** The role played in the tutorial: it shows both a supplier and a customer. */
export const TUTORIAL_ROLE: Role = "wholesaler";

export interface TutorialProgress {
  /** The tutorial game's current week (1 before the first order). */
  week: number;
  /** The latest week whose animation has finished, so an order can be placed. */
  readyWeek: number;
}

/** The session's weekly costs per unit, so the tutorial quotes the real ones. */
export interface TutorialCosts {
  inventoryCost: number;
  backlogCost: number;
}

const dollars = (x: number) => `$${x.toFixed(2)}`;

export interface TutorialStep {
  title: string;
  body: ReactNode | ((costs: TutorialCosts) => ReactNode);
  /** CSS selector of the element to highlight; none = a centred card. */
  target?: string;
  /** "Do it" steps: what to do, shown as the call to action. */
  todo?: string;
  /** "Do it" steps: done once this is true. */
  waitFor?: (p: TutorialProgress) => boolean;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: "Welcome to the Beer Game",
    body: (
      <>
        Four companies make one beer supply chain: <b>Retailer → Wholesaler → Distributor → Factory</b>.
        Customers buy beer from the retailer; each company orders from the next one up, and the factory
        brews it. This short tour uses a practice board where you play the <b>wholesaler</b>. Your role in
        the real game may be different, and nothing you do here counts.
      </>
    ),
  },
  {
    title: "Your team and role",
    target: '[data-tour="identity"]',
    body: (
      <>
        Your team name and the role you play. The other three roles are played by classmates, or by robot
        players if there are not enough students. You see only your own part of the supply chain.
      </>
    ),
  },
  {
    title: "Incoming order",
    target: '[data-tour="incoming"]',
    body: (
      <>
        What your customer ordered from you this week. As the wholesaler, your customer is the
        retailer. You ship what they ask for, as far as your stock allows.
      </>
    ),
  },
  {
    title: "Inventory and backlog",
    target: '[data-tour="inventory"]',
    body: (costs) => (
      <>
        <b>Inventory</b> is the beer in your warehouse. If you can&apos;t ship everything that was
        ordered, the rest becomes <b>backlog</b>: you still owe it and ship it as soon as beer arrives.
        Every week, each unit in stock costs <b>{dollars(costs.inventoryCost)}</b> and each unit of
        backlog costs <b>{dollars(costs.backlogCost)}</b>.
      </>
    ),
  },
  {
    title: "Beer on its way to you",
    target: '[data-tour="pipeline"]',
    body: (
      <>
        Beer your supplier has already shipped to you. Shipping takes two weeks: each week it moves
        from <b>Delay 2</b> to <b>Delay 1</b>, then into your inventory. So beer you order now arrives in
        about two weeks, if your supplier has it in stock. (At the factory, this is beer being brewed.)
      </>
    ),
  },
  {
    title: "Beer on its way to your customer",
    target: '[data-tour="outgoing"]',
    body: (
      <>
        Beer you have shipped to your customer that has not arrived yet. It takes them the same two
        weeks to receive it.
      </>
    ),
  },
  {
    title: "Costs",
    target: '[data-tour="costs"]',
    body: (
      <>
        Your own costs so far, and the <b>total cost of the whole supply chain</b>. Your team wins by
        keeping that total low, not just your own part of it.
      </>
    ),
  },
  {
    title: "Team decisions",
    target: '[data-tour="meter"]',
    body: (
      <>
        Everyone orders at the same time. When all four roles have placed their order, the game moves
        on to the next week. This bar shows how many have ordered so far.
      </>
    ),
  },
  {
    title: "Your turn: place an order",
    target: '[data-tour="order"]',
    todo: "Type how many units to order from your supplier, then press Submit order.",
    body: (
      <>
        Each week you decide one number: how much beer to order from your supplier. Any amount is fine
        here; this is only practice.
      </>
    ),
    waitFor: (p) => p.week >= 2,
  },
  {
    title: "Watch the week play out",
    target: '[data-tour="board"]',
    todo: "Watch the board until the order box opens again.",
    body: (
      <>
        After everyone has ordered, each week runs in four steps: beer <b>arrives</b> from your
        supplier, the new <b>order is revealed</b>, you <b>ship</b> to your customer, and the week&apos;s{" "}
        <b>costs</b> are added up. Then you can order again.
      </>
    ),
    waitFor: (p) => p.readyWeek >= 2,
  },
  {
    title: "Your turn again",
    target: '[data-tour="order"]',
    todo: "Place one more order.",
    body: (
      <>
        Every week works the same way: look at the incoming order, your inventory or backlog, and what
        is already on its way to you, then decide how much to order.
      </>
    ),
    waitFor: (p) => p.week >= 3,
  },
  {
    title: "You're ready",
    body: (
      <>
        That&apos;s all there is to it. The real game runs for many weeks, and your instructor will tell
        you how long. When your instructor starts the game, your own board appears automatically.
      </>
    ),
  },
];
