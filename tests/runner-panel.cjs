// Copyright © 2026 Christopher Snow. Isolated runner panel presentation regression tests.
const { chromium, expect } = require("playwright/test");
const { createServer } = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(".build/site");
(async () => {
  const server = createServer(async (req, res) => {
    try {
      const filename = path.resolve(root, "." + new URL(req.url, "http://local").pathname);
      if (filename !== root && !filename.startsWith(root + path.sep)) throw Error("Outside build");
      const file = (await fs.stat(filename)).isDirectory() ? path.join(filename, "index.html") : filename;
      const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
      res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
      res.end(await fs.readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  try {
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url);
    const button = page.locator("#code-runner-open"), panel = page.locator("#code-runner-dialog");
    for (const [width, height] of [[1280, 720], [360, 640], [320, 480]]) {
      await page.setViewportSize({ width, height });
      await button.click();
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute("role", "dialog");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      assert.ok(await panel.evaluate(el => {
        const r = el.getBoundingClientRect();
        return !el.matches("dialog:modal") && r.left >= 7 && r.top >= 7 &&
          r.right <= innerWidth - 7 && r.bottom <= innerHeight - 7 && el.scrollWidth <= el.clientWidth + 1;
      }));
      await expect(panel.locator("[data-close]")).toBeFocused();
      if (width === 1280) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect.poll(() => panel.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(7);
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        await expect(button).toBeFocused();
        await expect.poll(() => button.evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight;
        })).toBe(true);
        await button.click();
      }
      if (process.env.RUNNER_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.RUNNER_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RUNNER_SCREENSHOT_DIR, `runner-${width}.png`) });
      }
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(button).toBeFocused();
      await button.click();
      if (width === 1280) await button.click();
      else await panel.locator("[data-close]").click();
      await expect(panel).toBeHidden();
      await expect(button).toHaveAttribute("aria-expanded", "false");
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await button.click();
    await expect(panel.locator("#runner-idle")).toHaveValue("30");
    await panel.locator("#runner-idle").selectOption("60");
    await panel.locator("[data-close]").click();
    await page.reload();
    await button.click();
    await expect(panel.locator("#runner-idle")).toHaveValue("60");
    await page.mouse.click(8, 700);
    await expect(panel).toBeHidden();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button.locator(".lab-header-badge")).toHaveCount(1);
    assert.deepEqual(errors, []);
    await context.close();

    // Browsers without the native popover API retain the same dismissal and focus behaviour.
    const fallback = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 720 } });
    await fallback.addInitScript(() => Object.defineProperty(HTMLElement.prototype, "showPopover", { value: undefined, configurable: true }));
    const fallbackPage = await fallback.newPage();
    await fallbackPage.goto(url);
    const trigger = fallbackPage.locator("#code-runner-open"), controls = fallbackPage.locator("#code-runner-dialog");
    await trigger.click();
    await expect(controls).toBeVisible();
    await fallbackPage.keyboard.press("Escape");
    await expect(controls).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(controls).toBeVisible();
    await fallbackPage.mouse.click(8, 700);
    await expect(controls).toBeHidden();
    await fallback.close();
    console.log("Runner panel: desktop/mobile fit, keyboard, focus, light-dismiss, persistence and fallback passed.");
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
