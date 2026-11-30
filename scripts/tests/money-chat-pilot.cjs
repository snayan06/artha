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
// Run the entire matrix by default; optionally isolate one failing combination.
const scenarios = widths
  .flatMap((width) => ["light", "dark"].map((theme) => ({ width, theme })))
  .filter(
    ({ width, theme }) =>
      (!process.env.PILOT_WIDTH || Number(process.env.PILOT_WIDTH) === width) &&
      (!process.env.PILOT_THEME || process.env.PILOT_THEME === theme),
  );
assert.ok(scenarios.length, "No matching pilot width/theme");
const state = (p) =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem("artha.money-room.pilot.v1")),
  );
const entryCount = async (p) => (await state(p)).entries.length;
const totalPaise = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);
const rupees = (paise) =>
  "₹" +
  (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
  });
const scopeRows = (rows, { period, cat, acct, q }) =>
  rows.filter(
    (r) =>
      (!period || r.date.startsWith(period)) &&
      (!cat || r.cat === cat) &&
      (!acct || r.account === acct) &&
      [r.merchant, r.cat, r.account, ...r.tags]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
const selectedMonth = { period: "2026-11", cat: "", acct: "", q: "" };

async function mobileSizes(locator, name, minFont, targetSize) {
  const geometry = await locator.evaluateAll((elements) =>
    elements
      .filter((e) => e.checkVisibility())
      .map((e) => ({
        label:
          e.getAttribute("aria-label") || e.textContent.trim().slice(0, 50),
        font: parseFloat(getComputedStyle(e).fontSize),
        w: e.getBoundingClientRect().width,
        h: e.getBoundingClientRect().height,
      })),
  );
  assert.ok(geometry.length, "Missing " + name);
  for (const { label, font, w, h } of geometry) {
    const desc = name + " (" + label + ")";
    assert.ok(font >= minFont, desc + ": font " + font + " < " + minFont);
    if (targetSize)
      assert.ok(
        w >= targetSize && h >= targetSize,
        desc + ": target " + w + " × " + h + " < " + targetSize,
      );
  }
}

async function start() {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  try {
    for (const { width, theme } of scenarios) {
      const ctx = await browser.newContext({
        viewport: { width, height: width > 1000 ? 900 : 844 },
        colorScheme: theme,
        reducedMotion: "reduce",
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
      const period = p.getByLabel("Period", { exact: true }),
        category = p.getByLabel("Category", { exact: true }),
        account = p.getByLabel("Account", { exact: true }),
        search = p.getByLabel("Search", { exact: true }),
        filtersButton = p.getByRole("button", { name: /^Filters\b/i }),
        entries = p.locator(".ledger-entries .entry"),
        dialog = p.getByRole("dialog");
      const advanced = async (open) => {
        if ((await search.isVisible()) !== open) await filtersButton.click();
        assert.equal(
          await filtersButton.getAttribute("aria-expanded"),
          String(open),
        );
        assert.equal(
          await search.isVisible(),
          open,
          "Advanced search visibility",
        );
        assert.equal(await category.isVisible(), open, "Category visibility");
        assert.equal(await account.isVisible(), open, "Account visibility");
        assert.equal(
          await period.isVisible(),
          true,
          "Month remains accessible",
        );
      };
      const chart = (kind) =>
        p.locator('[data-act="chart-detail"][data-val="' + kind + '"]');
      const checkDetail = async (bar, rows, label) => {
        await bar.click();
        await dialog.waitFor();
        const ids = await dialog
          .locator('[data-act="detail"]')
          .evaluateAll((els) => els.map((e) => e.dataset.val).sort());
        assert.deepEqual(
          ids,
          rows.map((r) => r.id).sort(),
          label + " evidence",
        );
        await checkFit();
        await p.keyboard.press("Escape");
        assert.equal(await dialog.isVisible(), false);
      };
      // Check each amount and exact evidence IDs against a separate fixture projection.
      const assertOverview = async (scope, inspect = false) => {
        const original = await state(p),
          scoped = scopeRows(original.entries, scope);
        const kinds =
          scope.cat === "Salary" ? ["income"] : ["income", "expense"];
        assert.deepEqual(original.filters, scope);
        await p
          .getByRole("heading", {
            name: kinds.length === 1 ? "Money in" : "Money in and out",
            exact: true,
          })
          .waitFor();
        assert.equal(
          await p.locator('[data-act="chart-detail"]').count(),
          kinds.length,
        );
        for (const kind of kinds) {
          const rows = scoped.filter((r) => r.kind === kind),
            sum = rupees(totalPaise(rows)),
            bar = chart(kind);
          const label = await bar.innerText();
          assert.match(label, kind === "income" ? /income/i : /spending/i);
          if (rows.length)
            assert.deepEqual(label.match(/₹[\d,.]+/g), [sum], kind + " total");
          else {
            assert.match(label, /Not recorded/i);
            assert.doesNotMatch(label, /₹/);
          }
          if (inspect) await checkDetail(bar, rows, kind);
        }
        const after = await state(p);
        assert.deepEqual(after.entries, original.entries);
        assert.deepEqual(after.filters, original.filters);
        assert.deepEqual(after.threads, original.threads);
      };
      const assertMerchantChart = async (scope) => {
        const before = await state(p);
        const rows = scopeRows(before.entries, scope).filter(
          (r) => r.kind === "expense",
        );
        const groups = new Map();
        for (const row of rows) {
          if (!groups.has(row.merchant)) groups.set(row.merchant, []);
          groups.get(row.merchant).push(row);
        }
        const topThree = [...groups]
          .sort((a, b) => totalPaise(b[1]) - totalPaise(a[1]))
          .slice(0, 3);
        const heading = p.getByRole("heading", {
          name: "Spending by merchant",
          exact: true,
        });
        await heading.waitFor();
        const section = heading.locator("xpath=ancestor::section[1]");
        assert.ok(
          (await section.innerText()).includes(rupees(totalPaise(rows))),
          "Category subtotal",
        );
        const buttons = section.locator('[data-act="merchant-detail"]');
        assert.deepEqual(
          await buttons.evaluateAll((els) => els.map((e) => e.dataset.val)),
          topThree.map(([name]) => name),
        );
        assert.equal(
          await p.locator('[data-act="chart-detail"]').count(),
          0,
          "Only one chart per view",
        );
        for (const [i, [name, group]] of topThree.entries()) {
          const bar = buttons.nth(i);
          assert.ok(
            (await bar.innerText()).includes(rupees(totalPaise(group))),
          );
          await checkDetail(bar, group, name);
        }
        const after = await state(p);
        assert.deepEqual(after.entries, before.entries);
        assert.deepEqual(after.filters, scope);
        assert.deepEqual(after.threads, before.threads);
      };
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
        // Preserve the six established walkthrough filenames by default. Use
        // PILOT_ALL_SHOTS=1 with a separate folder for every width/theme/state.
        const walkthrough =
          [390, 1440].includes(width) &&
          theme === "light" &&
          ["home", "dashboard", "inline-answer"].includes(name);
        if (
          process.env.PILOT_SHOTS &&
          (walkthrough || process.env.PILOT_ALL_SHOTS === "1")
        )
          await p.screenshot({
            path: path.join(
              process.env.PILOT_SHOTS,
              "money-chat-" +
                width +
                "-" +
                (theme === "dark" ? "dark-" : "") +
                name +
                ".png",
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
      assert.equal(await p.locator("html").getAttribute("data-theme"), theme);
      const navigation = p.getByRole("navigation");
      assert.deepEqual(
        await navigation
          .getByRole("button")
          .allTextContents()
          .then((names) => names.map((s) => s.trim())),
        ["Money chat", "Dashboard"],
      );
      if (width <= 390) {
        await mobileSizes(
          navigation.getByRole("button"),
          "Navigation tabs",
          12,
          44,
        );
        await mobileSizes(
          p.locator('[data-compose="chat"] input'),
          "Note field",
          16,
        );
        await mobileSizes(
          p.locator('[data-compose="chat"] button'),
          "Composer actions",
          0,
          44,
        );
        await mobileSizes(p.locator(".bubble"), "Chat text", 15);
      }
      await shot("home");
      const say = async (text) => {
        const i = p.locator("[data-compose=chat] input");
        await i.fill(text);
        await i.press("Enter");
      };
      await nav("Dashboard");
      await assertOverview(selectedMonth);
      if (width <= 390) {
        const chartSection = p
          .getByRole("heading", { name: "Money in and out" })
          .locator("xpath=ancestor::section[1]");
        const rects = await Promise.all(
          [
            chartSection,
            p.locator(".companion"),
            p.locator(".ledger-entries"),
          ].map((loc) => loc.boundingBox()),
        );
        assert.ok(
          rects.every((r) => r && r.width > width * 0.8),
          "Phone panels use the available width",
        );
        const vertical = rects.sort((a, b) => a.y - b.y);
        for (let i = 1; i < vertical.length; i++)
          assert.ok(
            vertical[i].y >= vertical[i - 1].y + vertical[i - 1].height - 1,
            "Chart, questions and entries are vertically stacked",
          );
      }
      await p.evaluate(() => window.scrollTo(0, 0));
      await shot("monthly");
      await assertOverview(selectedMonth, true);
      await nav("Money chat");
      const snapshotBeforeSalary = (await state(p)).entries;
      await say("I will receive salary 42000 in Everyday bank tomorrow");
      assert.equal(
        await draft().count(),
        0,
        "Future salary must not create a draft",
      );
      assert.deepEqual((await state(p)).entries, snapshotBeforeSalary);
      await say("Salary received 42000 in Everyday bank");
      assert.equal(await draft().count(), 1);
      assert.ok(await btn("Confirm", draft()).isEnabled());
      assert.match(await draft().innerText(), /₹42,000/);
      assert.deepEqual((await state(p)).entries, snapshotBeforeSalary);
      await nav("Dashboard");
      await assertOverview(selectedMonth, true);
      const originalSpending = await chart("expense").innerText();
      const bankBalance = async () => {
        const sheet = p.locator("details").filter({
          has: p.locator("summary").filter({ hasText: /Current balances/i }),
        });
        await sheet.locator("summary").click();
        const bankText = await sheet
          .locator(".statline")
          .filter({ hasText: "Everyday bank" })
          .locator("strong")
          .innerText();
        await sheet.locator("summary").click();
        return Number(bankText.replaceAll(",", "").replace("₹", ""));
      };
      const bankBefore = await bankBalance();
      await nav("Money chat");
      await p.reload();
      assert.deepEqual((await state(p)).entries, snapshotBeforeSalary);
      await btn("Confirm", draft()).click();
      const updatedEntries = (await state(p)).entries,
        salary = updatedEntries.at(-1);
      assert.deepEqual(updatedEntries.slice(0, -1), snapshotBeforeSalary);
      assert.equal(salary.kind, "income");
      assert.equal(salary.amount, 4200000);
      assert.equal(salary.account, "Everyday bank");
      assert.equal(salary.date, "2026-11-30");
      await nav("Dashboard");
      await assertOverview(selectedMonth, true);
      assert.equal(await chart("expense").innerText(), originalSpending);
      assert.equal((await bankBalance()) - bankBefore, 42000);
      await advanced(true);
      await category.selectOption("Salary");
      await assertOverview({ ...selectedMonth, cat: "Salary" }, true);
      await category.selectOption("");
      await advanced(false);
      await period.selectOption("2026-10");
      await assertOverview({ ...selectedMonth, period: "2026-10" }, true);
      await period.selectOption("2026-11");
      await nav("Money chat");
      await say("How much salary did I receive this month?");
      const salaryAnswer = p.locator("article").last();
      const confirmedSalary = scopeRows(updatedEntries, selectedMonth).filter(
        (e) => e.kind === "income" && e.cat === "Salary",
      );
      assert.ok(
        (await salaryAnswer.getByRole("heading").innerText()).includes(
          rupees(totalPaise(confirmedSalary)),
        ),
      );
      await salaryAnswer.locator("summary").click();
      assert.deepEqual(
        await salaryAnswer
          .locator('[data-act="detail"]')
          .evaluateAll((els) => els.map((e) => e.dataset.val).sort()),
        confirmedSalary.map((e) => e.id).sort(),
      );
      await say(
        "What is the difference between gross salary and take-home pay?",
      );
      const explainer = p.locator("article").last();
      assert.match(await explainer.innerText(), /GENERAL EXPLANATION/);
      assert.doesNotMatch(await explainer.innerText(), /₹/);
      assert.equal(await explainer.locator(".evidence").count(), 0);
      assert.deepEqual((await state(p)).entries, updatedEntries);
      await say("275 Zepto");
      const noteBox = p.locator("[data-compose=chat] input");
      assert.ok(await noteBox.evaluate((el) => el === document.activeElement));
      await say("85 bhel");
      assert.equal(await draft().count(), 2);
      let first = draft().first();
      if (width <= 390)
        await mobileSizes(btn("Confirm", first), "Confirm", 14, 44);
      assert.equal(await btn("Confirm", first).isEnabled(), false);
      await noteBox.fill("another half-written note");
      await btn("Coral card", first).click();
      assert.equal(await noteBox.inputValue(), "another half-written note");
      await noteBox.fill("");
      await btn("Edit", first).click();
      if (width <= 390)
        await mobileSizes(
          dialog.locator("input,select,textarea"),
          "Draft editor controls",
          16,
        );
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
      assert.equal(await search.isVisible(), false);
      const balances = p.locator("details").filter({
        has: p.locator("summary").filter({ hasText: /Current balances/i }),
      });
      assert.equal(await balances.getAttribute("open"), null);
      await balances.locator("summary").click();
      assert.match(await balances.innerText(), /6,150/);
      await balances.locator("summary").click();
      await assertOverview(selectedMonth, true);
      if (width <= 390) {
        await mobileSizes(period, "Month picker", 16, 44);
        await mobileSizes(filtersButton, "Filters button", 14, 44);
        await mobileSizes(
          p.locator('[data-act="chart-detail"]'),
          "Chart bars",
          0,
          44,
        );
      }
      await advanced(true);
      if (width <= 390)
        await mobileSizes(
          p.locator("[data-filter]"),
          "Ledger filter fields",
          16,
        );
      await search.fill("WEEKLY");
      assert.equal(await entries.count(), 1);
      await entries.first().click();
      await btn("#weekly").click();
      await advanced(true);
      assert.equal(await search.inputValue(), "weekly");
      await period.selectOption("2026-10");
      await p.getByRole("button", { name: /^Clear\b/i }).click();
      assert.deepEqual((await state(p)).filters, {
        ...selectedMonth,
        period: "2026-10",
      });
      await period.selectOption("2026-11");
      await advanced(true);
      await category.selectOption("Food & dining");
      await advanced(false);
      assert.deepEqual((await state(p)).filters, {
        ...selectedMonth,
        cat: "Food & dining",
      });
      await p.evaluate(() => window.scrollTo(0, 0));
      await shot("dashboard");
      await assertMerchantChart({ ...selectedMonth, cat: "Food & dining" });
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
      assert.equal(await period.inputValue(), "2026-11");
      await advanced(true);
      assert.equal(await category.inputValue(), "Food & dining");
      await advanced(false);
      await btn("Saved conversations").click();
      await p.reload();
      assert.equal(await p.locator(".answer").count(), 4);
      await nav("Money chat");
      await nav("Dashboard");
      const ledgerBefore = (await state(p)).entries,
        threadsBefore = (await state(p)).threads.length;
      const panel = p.locator(".companion"),
        reply = panel.locator(".inline-result"),
        evidence = reply.locator(".evidence");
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
      await advanced(true);
      await account.selectOption("Everyday bank");
      await search.fill("lunch");
      const viewBefore = {
        period: "2026-11",
        cat: "Food & dining",
        acct: "Everyday bank",
        q: "lunch",
      };
      assert.deepEqual((await state(p)).filters, viewBefore);
      await assertMerchantChart(viewBefore);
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
      assert.equal(
        await p.locator("html").getAttribute("data-theme"),
        theme === "light" ? "dark" : "light",
      );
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
          "px " +
          theme +
          ": capture, reviewed salary, scoped chart drill-down, " +
          "filters, balances, saved conversations, evidence, no external calls or writes, reload and layout passed",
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
