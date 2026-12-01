// COCONUT batch form ("Send N to COCONUT"), tagged @mocked: each row starts with the name its
// card shows (bug: the batch form started every name empty) and shows the structure's 2D
// drawing above the SMILES that is sent. axe: 0 serious or critical violations.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { collectCspViolations, expectNoA11yViolations } from "./helpers";
import { PID, paper, routeApi } from "./mockedApi";

test.describe("COCONUT batch form", { tag: "@mocked" }, () => {
  test("rows start with the cards' names and show the 2D drawing", async ({ page }) => {
    const csp = collectCspViolations(page);
    await routeApi(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    // two accepted structures with a structure: one named in the paper, one by its ID only
    const named = structuredClone(paper) as unknown as {
      segments: { id: string; curation: unknown; compound_id?: string; compound_name?: string; predictions: unknown[] }[];
    };
    const [first, second] = named.segments.filter((s) => s.predictions.length > 0);
    const accepted = { status: "accepted", smiles: null, molfile: null, note: null };
    Object.assign(first!, { curation: accepted, compound_id: "1", compound_name: "Tolypocladene A" });
    Object.assign(second!, { curation: accepted, compound_id: "2" });
    await page.route(`**/api/v2/papers/${PID}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(named) }),
    );
    // the annotation names two organisms: offered as suggestions, never filled in
    const annotation = JSON.parse(readFileSync("e2e/fixtures/annotation.json", "utf8")) as {
      values: Record<string, string[]>;
      positions: Record<string, Record<string, number[][]>>;
    };
    annotation.values["organism_or_species"] = ["Tolypocladium sp. 11-7", "Tolypocladium sp. P11-7"];
    annotation.values["organism_part"] = ["fermented cultures"];
    annotation.positions["organism_part"] = { "fermented cultures": [[0, 0, 18]] };
    await page.route(`**/api/v2/papers/${PID}/annotation`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(annotation) }),
    );
    // logged in to COCONUT in this tab: the form, not the login
    await page.addInitScript(() => sessionStorage.setItem("marcus-coconut-token", "t"));

    await page.goto(`/app/papers/${PID}`);
    await page.getByRole("button", { name: "Send 2 to COCONUT" }).click();
    const dialog = page.getByRole("dialog", { name: "Send to COCONUT" });
    await expect(dialog.getByLabel("Name for structure 1")).toHaveValue("Tolypocladene A");
    await expect(dialog.getByLabel("Name for structure 2")).toHaveValue("Compound 2");

    const drawings = dialog.getByRole("img", { name: /^Structure \[\d{2}\]$/ });
    await expect(drawings).toHaveCount(2);
    for (const img of await drawings.all()) {
      await expect(img).toBeVisible();
      expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    }
    // the paper's crop beside each drawing, and the compound ID beside the tag (curator test)
    const crops = dialog.getByRole("img", { name: /^Crop \[\d{2}\]$/ });
    await expect(crops).toHaveCount(2);
    await expect(dialog.locator(".coconut-row__id")).toHaveText(["1", "2"]);
    const offered = dialog.getByRole("group", { name: "Model suggestions" });
    await expect(offered.getByRole("button")).toHaveCount(2);
    await expect(dialog.getByLabel("Organism", { exact: true })).toHaveValue("");
    await offered.getByRole("button", { name: /^Tolypocladium sp\. 11-7/ }).click();
    await expect(dialog.getByLabel("Organism", { exact: true })).toHaveValue("Tolypocladium sp. 11-7");
    await expect(dialog.getByLabel("Parts").first()).toHaveValue("fermented cultures");
    await dialog.screenshot({ path: "test-results/coconut-batch-form.png" });
    await expectNoA11yViolations(page);

    // a click on a drawing shows it larger; Escape closes only that view
    await dialog.getByRole("button", { name: "Show [01] larger" }).click();
    const big = page.getByRole("dialog", { name: /^\[01\] Tolypocladene A$/ });
    await expect(big.getByRole("img", { name: "Structure [01], larger" })).toBeVisible();
    const box = await big.getByRole("img", { name: "Structure [01], larger" }).boundingBox();
    expect(box!.height).toBeGreaterThan(300);
    await page.screenshot({ path: "test-results/coconut-batch-large.png" });
    await expectNoA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(big).toBeHidden();
    await expect(dialog).toBeVisible();

    // select and remove from this send; put back
    await dialog.getByRole("checkbox", { name: "Select [01]" }).check();
    await dialog.getByRole("button", { name: "Remove selected (1)" }).click();
    await expect(dialog.getByLabel("Name for structure 1")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Send 1 to COCONUT" })).toBeVisible();
    const removed = dialog.getByRole("region", { name: "Removed from this send (1)" });
    await expect(removed).toContainText("Tolypocladene A");
    await dialog.screenshot({ path: "test-results/coconut-batch-removed.png" });
    await expectNoA11yViolations(page);
    await removed.getByRole("button", { name: "Put back [01]" }).click();
    await expect(dialog.getByLabel("Name for structure 1")).toHaveValue("Tolypocladene A");
    expect(await csp()).toEqual([]);
  });
});

test.describe("COCONUT batch form: In COCONUT?", { tag: "@mocked" }, () => {
  test("Check all asks COCONUT by InChIKey and links what it holds (curator test 2026-11-30)", async ({ page }) => {
    await routeApi(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const keyed = structuredClone(paper) as unknown as {
      segments: { id: string; curation: unknown; inchikey?: string; predictions: unknown[] }[];
    };
    const [first, second] = keyed.segments.filter((s) => s.predictions.length > 0);
    const accepted = { status: "accepted", smiles: null, molfile: null, note: null };
    Object.assign(first!, { curation: accepted, inchikey: "RYYVLZVUVIJVGH-UHFFFAOYSA-N" });
    Object.assign(second!, { curation: accepted, inchikey: "AAAAAAAAAAAAAA-UHFFFAOYSA-N" });
    await page.route(`**/api/v2/papers/${PID}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(keyed) }),
    );
    const asked: string[] = [];
    await page.route("**/api/v2/coconut/search", (route) => {
      const body = route.request().postDataJSON() as { type: string; query: string };
      if (body.type === "inchikey") asked.push(body.query);
      const hit = body.type === "inchikey" && body.query === "RYYVLZVUVIJVGH-UHFFFAOYSA-N";
      const data = hit ? [{ identifier: "CNP0228556.0" }] : [];
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { data } }) });
    });
    await page.addInitScript(() => sessionStorage.setItem("marcus-coconut-token", "t"));
    await page.goto(`/app/papers/${PID}`);
    await page.getByRole("button", { name: "Send 2 to COCONUT" }).click();
    const dialog = page.getByRole("dialog", { name: "Send to COCONUT" });
    await dialog.getByRole("button", { name: "Check all in COCONUT" }).click();
    await expect(dialog.getByRole("link", { name: "In COCONUT: CNP0228556.0" })).toBeVisible();
    await expect(dialog.getByText("Not in COCONUT")).toBeVisible();
    expect(asked).toEqual(["RYYVLZVUVIJVGH-UHFFFAOYSA-N", "AAAAAAAAAAAAAA-UHFFFAOYSA-N", "AAAAAAAAAAAAAA"]);
  });
});
