// Offline contract tests for the fictional browser pilot. Run with Node alone.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const script = readFileSync(
  path.join(__dirname, "../../docs/artifacts/ui/money-chat-pilot/pilot.js"),
  "utf8",
);

function pilot(saved) {
  const element = {
    dataset: {},
    value: "",
    setAttribute() {},
    removeAttribute() {},
    focus() {},
  };
  const ctx = vm.createContext({
    document: {
      documentElement: element,
      querySelector: () => element,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    window: { scrollTo() {} },
    requestAnimationFrame() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: {
      getItem: () => (saved ? JSON.stringify(saved) : null),
      setItem() {},
    },
  });
  vm.runInContext(script, ctx);
  return (expression) =>
    JSON.parse(vm.runInContext("JSON.stringify(" + expression + ")", ctx));
}

test("single completed receipts preserve the amount, source, date and receiving account", () => {
  const run = pilot();
  const notes = [
    [
      "Salary received 42000 in Everyday bank",
      "Salary",
      4200000,
      "Everyday bank",
      "2026-11-30",
      "Salary",
    ],
    [
      "Salary ₹42,000 credited to Everyday bank",
      "Salary",
      4200000,
      "Everyday bank",
      "2026-11-30",
      "Salary",
    ],
    [
      "I got my salary of 25k yesterday",
      "Salary",
      2500000,
      "",
      "2026-11-29",
      "Salary",
    ],
    [
      "Received ₹1,24,000.25 as salary into Everyday bank on 28 Nov",
      "Salary",
      12400025,
      "Everyday bank",
      "2026-11-28",
      "Salary",
    ],
    [
      "Received ₹2,000 freelance income from Paper Kite Studio in Cash",
      "Other income",
      200000,
      "Cash",
      "2026-11-30",
      "Paper Kite Studio",
    ],
    [
      "Income from Paper Kite Studio credited ₹3,000 into Pocket wallet on 2026-10-23",
      "Other income",
      300000,
      "Pocket wallet",
      "2026-10-23",
      "Paper Kite Studio",
    ],
  ];
  for (const [text, cat, amount, account, date, merchant] of notes) {
    const d = run("draftFrom(" + JSON.stringify(text) + ")");
    assert.ok(d, text);
    assert.deepEqual(
      [d.kind, d.cat, d.amount, d.account, d.date, d.merchant],
      ["income", cat, amount, account, date, merchant],
      text,
    );
    assert.ok(Array.isArray(d.tags));
  }
  assert.deepEqual(
    run("draftFrom('Salary 25k credited in Cash #PAYROLL #studio').tags"),
    ["payroll", "studio"],
  );
});

test("unconfirmed, mixed, outgoing, ambiguous, non-INR or unsupported notes have no draft", () => {
  const run = pilot();
  for (const text of [
    "Salary due 50000",
    "Expecting salary 25k tomorrow",
    "Salary not credited 25000",
    "Salary 25000 credited tomorrow",
    "Salary 25000 credited on 2026-12-01",
    "Salary 25000 credited on 2026-11-31",
    "Salary 25k credited today and yesterday",
    "Salary 25k credited and spent 600",
    "Paid salary 30k to Riya",
    "Transfer salary 25k from Everyday bank into Cash",
    "Received salary refund 500",
    "Received 2500 from Ravi",
    "Salary received 2500 from Cash",
    "Salary 20k credited to Coral card",
    "Salary 25k credited to another bank",
    "Salary 5k credited in Cash or Pocket wallet",
    "My salary 5k",
    "Salary credited $2500",
    "Salary credited 20.001",
    "Salary received -50",
    "Salary received 2,00,0",
    "Salary received 0",
    "Gross salary 25k",
    "Salary credited 25k; salary 60k expected",
  ])
    assert.equal(run("draftFrom(" + JSON.stringify(text) + ")"), null, text);
});

test("draft, confirm, reload: receiving account increases once, card and expenses are unchanged", () => {
  const run = pilot(),
    before = run("funds()"),
    expenses = run("total(matches(baseFilter()))");
  assert.equal(expenses, 207000);
  assert.equal(run("incomeTotal(matches(baseFilter()))"), 4800000);
  const sent = () => run("state.chat.at(-1)");
  run("(moneyTurn('Salary received 42000'), state.entries.length)");
  assert.equal(sent().status, "draft");
  assert.deepEqual(run("funds()"), before);
  run("(confirmDraft(state.chat.at(-1)), state.chat.at(-1).status)");
  assert.equal(sent().status, "draft");
  run(
    "(state.chat.at(-1).draft.account='Coral card', confirmDraft(state.chat.at(-1)), true)",
  );
  assert.equal(sent().status, "draft");
  run(
    "(state.chat.at(-1).draft.account='Cash', confirmDraft(state.chat.at(-1)), confirmDraft(state.chat.at(-1)), true)",
  );
  assert.equal(sent().status, "saved");
  const expected = [...before];
  expected[2] += 4200000;
  assert.deepEqual(run("funds()"), expected);
  assert.equal(run("total(matches(baseFilter()))"), expenses);
  const again = pilot(run("state"));
  assert.deepEqual(again("funds()"), expected);
  assert.equal(again("incomeTotal(matches(baseFilter()))"), 9000000);
});

test("salary answers use only scoped confirmed receipts; education and unsupported queries have no evidence", () => {
  const run = pilot();
  const ask = (q, filter = {}, grouping) =>
    run(
      "analyze(" +
        JSON.stringify(q) +
        ", {...baseFilter(), ..." +
        JSON.stringify(filter) +
        "}," +
        JSON.stringify(grouping ?? "spending") +
        ")",
    );
  const answer = ask("How much salary did I receive this month?");
  assert.deepEqual(answer.ids, ["sample-salary-nov"]);
  assert.deepEqual(answer.bars, [["Paper Kite Studio", 4800000]]);
  for (const scope of [
    { acct: "Cash" },
    { cat: "Food & dining" },
    { q: "unmatched" },
    { period: "2026-10" },
  ])
    assert.deepEqual(ask("Show my recorded salary", scope).ids, []);
  assert.equal(ask("Show my income").grouping, "income");
  assert.equal(ask("Show my other income").scope.cat, "Other income");
  assert.equal(ask("What about October?", {}, "salary").grouping, "salary");
  assert.equal(ask("Show my spending", {}, "salary").grouping, "spending");
  assert.ok(ask("How much salary will I receive?").unsupported);
  assert.ok(ask("What is my gross pay?").unsupported);
  const general = ask(
    "What is the difference between gross salary and take-home pay?",
  );
  assert.ok(general.education);
  assert.ok(!general.scope && !general.ids);
});

test("opening an older v1 journal never inserts fictional salary", () => {
  const current = pilot()("state");
  current.entries = current.entries.filter((e) => e.kind !== "income");
  const reopened = pilot(current);
  assert.deepEqual(reopened("state.entries"), current.entries);
  assert.equal(reopened("incomeTotal(state.entries)"), 0);
});
