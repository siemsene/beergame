// The hands-on tutorial, driven through the practice page (it runs entirely in
// the browser, so no Firebase is needed), plus a check that every step points
// at a part of the game board that exists.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { TUTORIAL_STEPS } from "../src/components/tutorial/tutorialSteps";

test("every tutorial step highlights a part of the game board that exists", () => {
  const board = readFileSync(new URL("../src/components/PlayerView.tsx", import.meta.url), "utf8");
  const anchors = new Set([...board.matchAll(/data-tour="([a-z-]+)"/g)].map((m) => m[1]));
  for (const step of TUTORIAL_STEPS) {
    if (!step.target) continue;
    const name = step.target.match(/data-tour="([a-z-]+)"/)?.[1];
    expect(name && anchors.has(name), `${step.title}: ${step.target}`).toBe(true);
  }
});

test("a player can go through the whole tutorial from the practice page", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Play Practice Game" }).click();
  await page.getByRole("button", { name: "Take the tutorial", exact: true }).click();

  const coach = page.getByRole("dialog");
  const next = coach.getByRole("button", { name: /^(Next|Finish)/ });
  const total = TUTORIAL_STEPS.length;

  for (let i = 0; i < total; i++) {
    const step = TUTORIAL_STEPS[i];
    await expect(coach.getByRole("heading", { name: step.title })).toBeVisible();
    await expect(coach).toContainText(`step ${i + 1} of ${total}`);

    if (step.waitFor) {
      // "Do it" steps can't be passed until the player has done the thing.
      await expect(next).toBeDisabled();
      if (step.todo?.includes("order")) {
        const submit = page.getByRole("button", { name: "Submit order" });
        await expect(page.locator(".pv-order-input")).toBeEnabled({ timeout: 15_000 });
        await page.locator(".pv-order-input").fill("6");
        await submit.click();
      }
      await expect(coach).toContainText("Nice!", { timeout: 15_000 });
    }
    await expect(next).toBeEnabled();
    await next.click();
  }

  // Finishing returns to the practice page, which now offers the tutorial again.
  await expect(page.getByRole("button", { name: "Take the tutorial again" })).toBeVisible();
});

test("the tutorial can be skipped at any time", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play Practice Game" }).click();
  await page.getByRole("button", { name: "Take the tutorial", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Skip tutorial" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choose your role" })).toBeVisible();
});
