// Copyright © 2026 Christopher Snow. Real tool startup, infrastructure failures and learner output.
const { chromium, expect } = require("playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  { createServer } = require("node:http"),
  { createReadStream } = require("node:fs");
(async () => {
  const root = path.resolve(".build/site"),
    output = ".artifacts/header-status";
  await fs.mkdir(output, { recursive: true });
  let blocked = "tcc.wasm",
    failures = 0,
    badBytes = false;
  const server = createServer(async (req, res) => {
    try {
      let name = new URL(req.url, "http://local").pathname.replace(
        /^\/xv6-lab\//,
        "",
      );
      if (!name || name.endsWith("/")) name += "index.html";
      if (blocked && name.endsWith(blocked)) {
        failures++;
        res
          .writeHead(badBytes ? 200 : 503, { "Cache-Control": "no-store" })
          .end(
            badBytes
              ? "wrong release bytes"
              : "runtime temporarily unavailable",
          );
        return;
      }
      const file = path.resolve(root, name);
      if (!file.startsWith(root + path.sep)) throw Error();
      const info = await fs.stat(file);
      res.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type":
          {
            ".html": "text/html",
            ".mjs": "text/javascript",
            ".js": "text/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".wasm": "application/wasm",
            ".svg": "image/svg+xml",
          }[path.extname(file)] || "application/octet-stream",
        "Content-Length": info.size,
      });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/xv6-lab/lessons/running-a-program/";
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 950 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
    hasTouch: true,
  });
  try {
    const p = await context.newPage();
    await p.goto(url);
    await expect(p.locator("#build-run")).toBeEnabled();
    const button = p.locator("#code-runner-open"),
      badge = button.locator(".lab-header-badge");
    const phase = async (state, name) => {
      await expect(button).toHaveAttribute("data-runner-status", state, {
        timeout: 60000,
      });
      await expect(button).toHaveAccessibleName(name);
      if (state === "busy")
        assert.equal(
          await badge
            .locator("svg")
            .evaluate((e) => getComputedStyle(e).animationName),
          "none",
        );
    };
    const shot = (name) => p.screenshot({ path: output + "/" + name + ".png" });
    await phase("neutral", "Code runner: not initialised");
    await button.focus();
    await p.keyboard.press("Enter");
    await p.locator("[data-start]").click();
    await expect(p.getByRole("alertdialog")).toBeVisible({ timeout: 60000 });
    assert(failures > 0);
    await phase("unavailable", "Code runner: unavailable");
    await shot("real-preparation-failure");
    await p.keyboard.press("Escape");
    blocked = "";
    await button.tap();
    await p.locator("[data-start]").click();
    await phase("ready", "Code runner: ready");
    await expect(p.locator("#code-runner-dialog [data-close]")).toBeFocused();
    await p.locator("#code-runner-dialog [data-close]").click();
    await expect(button).toBeFocused();
    await p.locator("#build-run").click();
    await phase("busy", "Code runner: busy");
    await expect(p.locator("#terminal")).toContainText(
      "Hello from my xv6 program!",
      { timeout: 60000 },
    );
    await phase("ready", "Code runner: ready");
    await shot("real-output-ready");
    const source = await p.locator(".cm-content").innerText();
    await p.locator(".cm-content").click();
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.insertText("int main( {");
    await p.locator("#build-run").click();
    await expect(p.locator("body")).toHaveAttribute(
      "data-build-state",
      "error",
    );
    await phase("ready", "Code runner: ready");
    await shot("ordinary-compile-error");
    await p.locator(".cm-content").click();
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.insertText(source);
    blocked = "build-worker.js";
    await p.locator("#build-run").click();
    await expect(p.getByRole("alertdialog")).toBeVisible({ timeout: 60000 });
    await phase("unavailable", "Code runner: unavailable");
    await shot("real-disposable-worker-failure");
    blocked = "";
    await p.keyboard.press("Escape");
    await p.locator("#build-run").click();
    await expect(p.locator("#terminal")).toContainText(
      "Hello from my xv6 program!",
      { timeout: 60000 },
    );
    await phase("ready", "Code runner: ready");
    await shot("real-recovery");
    // A single constructor refusal is an actual browser exception, not a fake
    // badge. The failed lightweight status connection must not abort importing
    // the entire lesson/editor module. Retry genuinely starts the real tools.
    const transient = await browser.newContext({
      viewport: { width: 390, height: 950 },
      serviceWorkers: "block",
    });
    try {
      await transient.addInitScript(() => {
        let failed = false;
        const name =
          typeof SharedWorker === "function" ? "SharedWorker" : "Worker";
        const Native = window[name];
        window[name] = new Proxy(Native, {
          construct(target, args, newTarget) {
            if (!failed && String(args[0]).includes("runner-host.js")) {
              failed = true;
              window.runnerConstructorFailure = true;
              throw new DOMException(
                "Runner temporarily blocked by browser",
                "SecurityError",
              );
            }
            return Reflect.construct(target, args, newTarget);
          },
        });
      });
      const q = await transient.newPage(),
        errors = [];
      q.on("pageerror", (error) => errors.push(error.message));
      await q.goto(url);
      const runner = q.locator("#code-runner-open");
      await expect(runner).toHaveAttribute("data-runner-status", "unavailable");
      assert.equal(
        await q.evaluate(() => window.runnerConstructorFailure),
        true,
      );
      await expect(q.locator(".cm-content")).toBeVisible();
      await expect(q.locator("#build-run")).toBeEnabled();
      const source = await q.evaluate(
        async () => (await window.labWorkbench.saveReading()).source,
      );
      const edited = source.replace(
        "Hello from my xv6 program!",
        "Hello after transient constructor recovery!",
      );
      await q.locator(".cm-content").click();
      await q.keyboard.press("ControlOrMeta+a");
      await q.keyboard.insertText(edited);
      await q.screenshot({
        path: output + "/transient-constructor-failure-editor-retained.png",
      });
      await runner.click();
      await q.locator("[data-start]").click();
      await expect(runner).toHaveAttribute("data-runner-status", "ready", {
        timeout: 60000,
      });
      await q.locator("#code-runner-dialog [data-close]").click();
      await expect(q.locator("#build-run")).toBeEnabled();
      assert.equal(
        await q.evaluate(
          async () => (await window.labWorkbench.saveReading()).source,
        ),
        edited,
      );
      await q.locator("#build-run").click();
      await expect(q.locator("#terminal")).toContainText(
        "Hello after transient constructor recovery!",
        { timeout: 60000 },
      );
      await expect(runner).toHaveAttribute("data-runner-status", "ready");
      assert.deepEqual(errors, []);
      await q.screenshot({
        path: output + "/transient-constructor-retry-real-output.png",
      });
    } finally {
      await transient.close();
    }
    const offlineContext = await browser.newContext({
      viewport: { width: 390, height: 950 },
    });
    try {
      const q = await offlineContext.newPage();
      await q.goto(url);
      await expect(q.locator("#app-status-open")).toHaveAttribute(
        "data-offline-badge",
        "neutral",
      );
      await q.locator("#app-status-open").click();
      await expect(q.locator("#download-update")).toBeEnabled();
      blocked = "images/fs.img";
      badBytes = true;
      await q.locator("#download-update").click();
      await expect(q.locator("#app-status-open")).toHaveAttribute(
        "data-offline-badge",
        "busy",
      );
      await expect(q.locator("#app-status-open")).toHaveAttribute(
        "data-offline-badge",
        "unavailable",
        { timeout: 120000 },
      );
      await q.screenshot({ path: output + "/offline-terminal-failure.png" });
      blocked = "";
      badBytes = false;
      await q.locator("#download-update").click();
      await expect(q.locator("#app-status-open")).toHaveAttribute(
        "data-offline-badge",
        "ready",
        { timeout: 120000 },
      );
      await q.screenshot({ path: output + "/offline-terminal-recovered.png" });
    } finally {
      await offlineContext.close();
    }
    console.log(
      "PASS actual HTTP503 preparation and disposable worker failure/retry; real output, transient constructor failure retains editor and real retry, learner compiler error remains ready, keyboard/touch and reduced motion",
    );
  } finally {
    await context.close();
    await browser.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
