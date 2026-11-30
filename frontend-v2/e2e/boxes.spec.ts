// The box tool (curator test 2026-11-30), tagged @mocked: Box on a page, a drag on it, and the
// box goes to the server in the 300 DPI page's pixels.
import { expect, test } from "@playwright/test";
import { PID, routeApi } from "./mockedApi";

test.describe("box tool", { tag: "@mocked" }, () => {
  test("Box and a drag draw a new box on the page", async ({ page }) => {
    await routeApi(page);
    const sent: { bbox: number[] }[] = [];
    await page.route(/\/api\/v2\/papers\/[^/]+\/pages\/\d+\/segments$/, async (route) => {
      sent.push(route.request().postDataJSON() as { bbox: number[] });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: "new-box", page: 0, idx: 900, bbox: sent[0]!.bbox }),
      });
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/app/papers/${PID}?view=paper`);
    const box = page.getByRole("button", { name: "Box, Page 1" });
    await expect(box).toBeEnabled();
    await box.click();
    const layer = page.getByRole("application", { name: "Draw a box on Page 1" });
    const r = (await layer.boundingBox())!;
    await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.4, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => sent.length).toBe(1);
    const [x0, y0, x1, y1] = sent[0]!.bbox;
    expect(x1! - x0!).toBeGreaterThan(100);
    expect(y1! - y0!).toBeGreaterThan(100);
    await expect(layer).toHaveCount(0);
  });
});
