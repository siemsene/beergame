// Beer avatars: validation and randomness (pure), and the builder in the
// browser through the practice page (no Firebase needed).
import { test, expect } from "@playwright/test";
import {
  BUBBLES,
  describeAvatar,
  FOAMS,
  GLASSES,
  randomAvatar,
  sanitizeAvatar,
  STYLES,
  BeerAvatar,
} from "../src/logic/avatar";

const base: BeerAvatar = { glass: "pint", style: "ipa", haze: false, foam: "classic", fill: 80, bubbles: "some" };

test.describe("avatar model", () => {
  test("accepts every option and rejects anything else", () => {
    for (const g of GLASSES) expect(sanitizeAvatar({ ...base, glass: g.id })).not.toBeNull();
    for (const s of STYLES) expect(sanitizeAvatar({ ...base, style: s.id })).not.toBeNull();
    for (const f of FOAMS) expect(sanitizeAvatar({ ...base, foam: f.id })).not.toBeNull();
    for (const b of BUBBLES) expect(sanitizeAvatar({ ...base, bubbles: b.id })).not.toBeNull();
    for (let fill = 25; fill <= 100; fill += 5) expect(sanitizeAvatar({ ...base, fill })).not.toBeNull();

    const bad: unknown[] = [
      null,
      "pint",
      [],
      { ...base, glass: "bucket" },
      { ...base, style: "<script>" },
      { ...base, foam: "huge" },
      { ...base, bubbles: 3 },
      { ...base, haze: "yes" },
      { ...base, fill: 20 },
      { ...base, fill: 105 },
      { ...base, fill: 72 },
      { ...base, fill: "80" },
    ];
    for (const b of bad) expect(sanitizeAvatar(b), JSON.stringify(b)).toBeNull();
  });

  test("drops unknown extra fields", () => {
    expect(sanitizeAvatar({ ...base, name: "anything" })).toEqual(base);
  });

  test("random beers are valid, and the same for the same seed", () => {
    for (let i = 0; i < 300; i++) {
      expect(sanitizeAvatar(randomAvatar(`player-${i}`))).not.toBeNull();
      expect(sanitizeAvatar(randomAvatar())).not.toBeNull();
    }
    expect(randomAvatar("abc")).toEqual(randomAvatar("abc"));
    const looks = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(randomAvatar(`p${i}`))));
    expect(looks.size).toBeGreaterThan(25);
  });

  test("every beer has a readable description", () => {
    expect(describeAvatar({ ...base, glass: "mug", bubbles: "none" })).toBe(
      "An IPA in a stein, three-quarters full, with a classic head"
    );
    expect(describeAvatar(base)).toBe("An IPA in a pint glass, three-quarters full, with a classic head, gently bubbling");
    expect(describeAvatar({ ...base, glass: "boot", style: "stout", haze: true, fill: 100, foam: "overflowing" })).toBe(
      "A hazy Stout in Das Boot, filled to the brim, with foam overflowing down the side, gently bubbling"
    );
  });
});

test("a practice player can build a beer and it shows on the practice page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play Practice Game" }).click();
  await page.getByRole("button", { name: "Build my beer" }).click();

  const preview = page.locator(".beer-builder-stage svg");
  await page.getByRole("button", { name: /Das Boot/ }).click();
  await page.getByRole("button", { name: "Stout" }).click();
  // The starting beer is random and may be hazy.
  await page.getByLabel(/Hazy/).uncheck();
  await page.getByRole("button", { name: /Towering/ }).click();
  await page.getByRole("button", { name: "Lots" }).click();
  await page.getByLabel("How full the glass is").fill("50");
  await expect(preview).toHaveAttribute(
    "aria-label",
    "A Stout in Das Boot, half full, with a towering head, fizzing"
  );
  await expect(page.getByRole("button", { name: /Das Boot/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".practice-beer-card")).toContainText(
    "A Stout in Das Boot, half full, with a towering head, fizzing"
  );

  // Surprise me always gives a valid beer, and cancelling keeps the saved one.
  await page.getByRole("button", { name: "Build my beer" }).click();
  await page.getByRole("button", { name: /Surprise me/ }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".practice-beer-card")).toContainText("A Stout in Das Boot");

  // Remembered after a reload.
  await page.reload();
  await page.getByRole("button", { name: "Play Practice Game" }).click();
  await expect(page.locator(".practice-beer-card")).toContainText("A Stout in Das Boot");
});
