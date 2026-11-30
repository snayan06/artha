// Run with an already installed Playwright, no provider keys or real ledger required.
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const target =
  process.env.PILOT_URL ||
  pathToFileURL(
    path.resolve(
      __dirname,
      "../../docs/artifacts/ui/money-chat-pilot/index.html",
    ),
  ).href;
const widths = [390, 1440, 320, 768];
const state = (p) =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem("artha.money-room.pilot.v1")),
  );
const entryCount = async (p) => (await state(p)).entries.length;
async function start() {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  try {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: width > 1000 ? 900 : 844 },
        colorScheme: width === 768 ? "dark" : "light",
      });
      const p = await ctx.newPage(),
        errors = [],
        external = [],
        writes = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (
          ["error", "warning"].includes(m.type()) &&
          !m.location().url.endsWith("/favicon.ico")
        )
          errors.push(m.text() + " " + m.location().url);
      });
      p.on("request", (r) => {
        if (
          !r.url().startsWith("file:") &&
          !r.url().startsWith(new URL(target).origin + "/")
        )
          external.push(r.url());
        if (!["GET", "HEAD"].includes(r.method()))
          writes.push(r.method() + " " + r.url());
      });
      p.setDefaultTimeout(4000);
      const btn = (n, root = p) =>
        root.getByRole("button", { name: n, exact: true });
      const bars = (loc) =>
        loc
          .locator(".bar")
          .evaluateAll((rs) =>
            rs.map((r) => [
              r.querySelector("span").textContent,
              r.querySelector("strong").textContent,
            ]),
          );
      const octoberMerchants = [
        ["Pepper Table", "₹630"],
        ["Little Dosa", "₹190"],
      ];
      const nav = (n) => btn(n, p.getByRole("navigation")).click();
      const draft = () =>
        p
          .locator("article")
          .filter({ has: p.getByText("Draft · not saved", { exact: true }) });
      const checkFit = async () =>
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
          ),
          "overflow at " + width,
        );
      const shot = async (name) => {
        if (process.env.PILOT_SHOTS && [390, 1440].includes(width))
          await p.screenshot({
            path: path.join(
              process.env.PILOT_SHOTS,
              "money-chat-" + width + "-" + name + ".png",
            ),
          });
      };
      await p.goto(target);
      assert.equal(p.url(), target);
      assert.equal(await p.title(), "Artha · Money chat");
      await p
        .getByRole("heading", { name: "Money chat", exact: true })
        .waitFor();
      await checkFit();
      await shot("home");
      const say = async (text) => {
        const i = p.locator("[data-compose=chat] input");
        await i.fill(text);
        await i.press("Enter");
      };
      await say("275 Zepto");
      const noteBox = p.locator("[data-compose=chat] input");
      assert.ok(await noteBox.evaluate((el) => el === document.activeElement));
      await say("85 bhel");
      assert.equal(await draft().count(), 2);
      let first = draft().first();
      assert.equal(await btn("Confirm", first).isEnabled(), false);
      await noteBox.fill("another half-written note");
      await btn("Coral card", first).click();
      assert.equal(await noteBox.inputValue(), "another half-written note");
      await noteBox.fill("");
      await btn("Edit", first).click();
      await p
        .getByLabel("Tags, separated by commas")
        .fill("Delivery, Weekly, WEEKLY");
      await btn("Update draft").click();
      const before = await entryCount(p);
      await btn("Confirm", draft().first()).click();
      assert.equal(await entryCount(p), before + 1);
      await p.reload();
      assert.equal(await draft().count(), 1);
      await btn("Cash", draft()).click();
      await btn("Confirm", draft()).click();
      let s = await state(p);
      assert.deepEqual(s.entries.at(-2).tags, ["delivery", "weekly"]);
      assert.equal(s.entries.at(-2).amount, 27500);
      assert.equal(s.entries.at(-1).account, "Cash");
      await btn("Try a screenshot").click();
      await p.getByRole("button", { name: /Sample receipt/ }).click();
      await btn("Cancel", draft()).click();
      assert.equal(await entryCount(p), before + 2);
      await btn("Try a screenshot").click();
      await p.getByRole("button", { name: /Sample receipt/ }).click();
      await btn("Everyday bank", draft()).click();
      await btn("Confirm", draft()).click();
      await btn("Try a screenshot").click();
      await p.getByRole("button", { name: /Sample balance/ }).click();
      await btn("Edit", draft()).click();
      await p.getByLabel("Outstanding (₹)").fill("6150");
      await btn("Update draft").click();
      await btn("Confirm", draft()).click();
      await btn("Try a screenshot").click();
      await p.getByRole("button", { name: /Sample balance/ }).click();
      await p.getByRole("heading", { name: "Already in your chat" }).waitFor();
      await p.keyboard.press("Escape");
      await say("self transfer 25k bank → card");
      assert.match(
        await p.locator("article").last().innerText(),
        /Nothing was saved/,
      );
      assert.equal(await entryCount(p), before + 4);
      for (const q of [
        "paid 500 to Coral card",
        "95 Zepto from Cash or Everyday bank",
        "paid Rahul 500",
        "275 Zepto via unknown wallet",
      ]) {
        await say(q);
        assert.match(
          await p.locator("article").last().innerText(),
          /Nothing was saved/,
        );
      }
      assert.equal(await draft().count(), 0);
      await say("How much is my balance?");
      assert.match(
        await p.locator("article").last().innerText(),
        /can’t verify a balance/,
      );
      await say("Show my spending on food");
      await say("Which merchants?");
      await say("What about October?");
      assert.deepEqual(
        await bars(p.locator("article").last()),
        octoberMerchants,
      );
      await say("By category");
      assert.deepEqual(await bars(p.locator("article").last()), [
        ["Food & dining", "₹820"],
      ]);
      await nav("Dashboard");
      await checkFit();
      assert.match(await p.locator(".metrics").innerText(), /6,150/);
      const search = p.getByLabel("Search", { exact: true });
      await search.fill("WEEKLY");
      assert.equal(await p.locator(".entry").count(), 1);
      await p.locator(".entry").click();
      await btn("#weekly").click();
      assert.equal(await search.inputValue(), "weekly");
      await btn("Clear").click();
      await p.getByLabel("Period", { exact: true }).selectOption("2026-11");
      await p
        .getByLabel("Category", { exact: true })
        .selectOption("Food & dining");
      assert.equal(
        await p.locator(".metrics .big").first().innerText(),
        "₹1,590",
      );
      await shot("dashboard");
      await p.getByRole("button", { name: "Explore this view" }).click();
      await btn("Which merchants?").click();
      assert.match(
        await p.locator(".answer").last().innerText(),
        /Pepper Table/,
      );
      await btn("What about October?").click();
      assert.match(await p.locator(".answer").last().innerText(), /₹820/);
      assert.deepEqual(
        await bars(p.locator(".answer").last()),
        octoberMerchants,
      );
      await btn("Compare both months").click();
      const latest = p.locator(".answer").last();
      assert.match(await latest.innerText(), /₹1,590/);
      await latest.locator("summary").click();
      await latest.locator(".entry").first().click();
      await p.getByRole("heading", { name: "Entry details" }).waitFor();
      await p.keyboard.press("Escape");
      await checkFit();
      await btn("Back to dashboard").click();
      assert.equal(
        await p.getByLabel("Period", { exact: true }).inputValue(),
        "2026-11",
      );
      assert.equal(
        await p.getByLabel("Category", { exact: true }).inputValue(),
        "Food & dining",
      );
      await nav("Explore");
      await p.reload();
      assert.equal(await p.locator(".answer").count(), 4);
      await nav("Money chat");
      await nav("Dashboard");
      const ledgerBefore = (await state(p)).entries,
        threadsBefore = (await state(p)).threads.length;
      const panel = p.locator(".companion"),
        reply = panel.locator(".inline-result"),
        evidence = reply.locator(".evidence"),
        entries = p.locator(".ledger-entries .entry");
      if (width < 1050) {
        assert.equal(await panel.getAttribute("open"), null);
        await panel.locator("summary").first().click();
      } else assert.notEqual(await panel.getAttribute("open"), null);
      const inlineAsk = async (q) => {
        const i = panel.locator("[name=message]");
        await i.fill(q);
        await i.press("Enter");
      };
      await inlineAsk("Which merchants?");
      await inlineAsk("What about October?");
      await btn("Use October", panel).click();
      assert.deepEqual(await bars(reply), octoberMerchants);
      await inlineAsk("By category");
      assert.deepEqual(await bars(reply), [["Food & dining", "₹820"]]);
      await p
        .getByLabel("Account", { exact: true })
        .selectOption("Everyday bank");
      await search.fill("lunch");
      const viewBefore = {
        period: "2026-11",
        cat: "Food & dining",
        acct: "Everyday bank",
        q: "lunch",
      };
      assert.deepEqual((await state(p)).filters, viewBefore);
      const filters = panel.locator(".scope-badges"),
        badges = await filters.innerText();
      for (const s of ["November", "Food & dining", "Everyday bank", "lunch"])
        assert.ok(badges.includes(s), s + " not shown in " + badges);
      await btn("How am I doing?", panel).click();
      assert.match(
        await reply.innerText(),
        /What would you like to understand\?/,
      );
      assert.equal(await reply.locator("h3").count(), 1);
      await btn("Spending in this view", panel).click();
      assert.match(await reply.innerText(), /₹675/);
      assert.equal(await entries.count(), 2);
      await checkFit();
      if (width < 1050)
        await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot("inline-answer");
      await evidence.locator("summary").click();
      assert.equal(await evidence.locator(".entry").count(), 2);
      await evidence.locator(".entry").first().click();
      await p.getByRole("heading", { name: "Entry details" }).waitFor();
      await btn("Close dialog").click();
      assert.deepEqual((await state(p)).filters, viewBefore);
      await inlineAsk("What about October?");
      assert.match(await reply.innerText(), /Which scope should I use/);
      await btn("Keep November", panel).click();
      assert.match(await reply.innerText(), /₹675/);
      await inlineAsk("What about October?");
      await btn("Use October", panel).click();
      assert.match(await reply.innerText(), /No confirmed expenses match/);
      assert.equal(await entries.count(), 2);
      assert.deepEqual((await state(p)).filters, viewBefore);
      await inlineAsk("What is a budget?");
      assert.match(await reply.innerText(), /GENERAL EXPLANATION/);
      assert.doesNotMatch(await reply.innerText(), /₹/);
      assert.equal(await evidence.count(), 0);
      for (const q of [
        "How much is my balance?",
        "Compare my income to my spending",
        "How much did I spend in January?",
        "How much did I spend at a new merchant?",
        "How much did I spend from Cash and Coral card?",
        "Can I afford a car?",
      ]) {
        await inlineAsk(q);
        assert.match(await reply.innerText(), /Outside this preview/);
        assert.equal(await evidence.count(), 0);
        assert.equal(await reply.locator(".bar").count(), 0);
      }
      await inlineAsk("Show my spending");
      assert.match(await reply.innerText(), /₹675/);
      await search.fill("Pepper");
      assert.equal(await reply.count(), 0);
      assert.equal(await entries.count(), 1);
      await btn("Show spending", panel).click();
      assert.match(await reply.innerText(), /₹380/);
      const pepperView = { ...viewBefore, q: "Pepper" };
      assert.deepEqual((await state(p)).filters, pepperView);
      assert.deepEqual((await state(p)).entries, ledgerBefore);
      assert.equal((await state(p)).threads.length, threadsBefore);
      await btn("Save & open in Explore", panel).click();
      await p.getByRole("heading", { name: "Explore", exact: true }).waitFor();
      assert.equal((await state(p)).threads.length, threadsBefore + 1);
      assert.match(await p.locator(".answer").last().innerText(), /₹380/);
      await btn("Back to dashboard").click();
      assert.deepEqual((await state(p)).filters, pepperView);
      assert.equal(await entries.count(), 1);
      await btn("Reopen in Explore", panel).click();
      assert.equal((await state(p)).threads.length, threadsBefore + 1);
      await nav("Money chat");
      assert.deepEqual((await state(p)).entries, ledgerBefore);
      await p.locator("#theme").click();
      await p.reload();
      assert.ok(await p.locator("html").getAttribute("data-theme"));
      await checkFit();
      assert.equal(
        await p.locator("vite-error-overlay, nextjs-portal").count(),
        0,
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      assert.deepEqual(writes, []);
      console.log(
        width +
          "px: capture, ambiguous payments, tagging, balances, samples, saved Explore, inline context, clarification, education, unsupported questions, exact evidence, no ledger writes, reload and viewport checks passed",
      );
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
start().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
