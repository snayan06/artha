"use strict";
// Fictional interaction model, deliberately independent of production and of any chat library.
const TODAY = "2026-11-30",
  KEY = "artha.money-room.pilot.v1",
  NOV = "2026-11",
  OCT = "2026-10";
const accounts = ["Everyday bank", "Coral card", "Cash", "Pocket wallet"];
const cats = ["Food & dining", "Groceries", "Transport", "Shopping", "Other"];
const incomeCats = ["Salary", "Other income"];
const receivingAccounts = accounts.filter((a) => a !== "Coral card");
const accountsFor = (e) => (e.kind === "income" ? receivingAccounts : accounts);
const openFunds = [3250000, 126000, 200000, 80000],
  creditLimit = 6000000;
const baseFilter = () => ({ period: NOV, cat: "", acct: "", q: "" });
const svg = {
  chat: '<path d="M20 12a8 8 0 0 1-8 8H5l-3 2 1-6a9 9 0 1 1 17-4Z"/>',
  ledger:
    '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 8h10M7 12h10M7 16h5"/>',
  explore:
    '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/>',
  moon: '<path d="M20 15A8.5 8.5 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  clip: '<path d="m9 14 6-6a2 2 0 0 1 3 3l-8 8a4 4 0 1 1-6-6l9-9a5 5 0 0 1 7 7l-9 9"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  bag: '<path d="M4 8h16l-1 12H5ZM8 8a4 4 0 1 1 8 0"/>',
  food: '<path d="M6 3v7m3-7v7m-6-7v7a3 3 0 0 0 6 0m-3 3v8m13-18q-6 5-5 10h5m0-10v18"/>',
  cash: '<rect x="2" y="5" width="20" height="14" rx="3"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  card: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 10h20"/>',
};
function icon(name) {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
    (svg[name] || svg.cash) +
    "</svg>"
  );
}
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const tagify = (s) =>
  [
    ...new Set(
      s
        .split(",")
        .map((t) => t.trim().toLowerCase().replace(/^#+/, ""))
        .filter(Boolean),
    ),
  ].slice(0, 8);
const money = (p) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: p % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(p / 100);
const cashval = (v) => {
  const s = String(v).trim().replace(/,/g, "");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  const [w, d = ""] = s.split(".");
  return Number(w) * 100 + Number(d.padEnd(2, "0"));
};
const uid = () =>
  Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
const symbol = (e) =>
  e.kind === "snapshot"
    ? "card"
    : e.cat === cats[0]
      ? "food"
      : e.cat === cats[1]
        ? "bag"
        : "cash";
function b(label, act, val = "", cls = "secondary", extra = "") {
  return (
    '<button type="button" class="' +
    cls +
    '" data-act="' +
    act +
    '" data-val="' +
    esc(val) +
    '" ' +
    extra +
    ">" +
    label +
    "</button>"
  );
}
function opts(arr, val) {
  return arr
    .map(
      ([v, n]) =>
        '<option value="' +
        esc(v) +
        '" ' +
        (v === val ? "selected" : "") +
        ">" +
        esc(n) +
        "</option>",
    )
    .join("");
}
function init() {
  const rows = [
    ["10-07", "Little Dosa", 190, 0, 0, ["breakfast"]],
    ["10-15", "Fresh Lane", 560, 1, 1, ["weekly shop"]],
    ["10-20", "Pepper Table", 630, 0, 1, ["dinner"]],
    ["10-24", "Metro Rail", 120, 2, 3, ["commute"]],
    ["11-03", "Pepper Table", 445, 0, 1, ["dinner"]],
    ["11-09", "Corner Books", 315, 3, 0, ["books"]],
    ["11-12", "Metro Rail", 160, 2, 3, ["commute"]],
    ["11-18", "Little Dosa", 205, 0, 2, ["breakfast"]],
    ["11-21", "Zepto", 385, 1, 1, ["delivery"]],
    ["11-26", "Pepper Table", 380, 0, 0, ["lunch"]],
    ["11-30", "Juniper Café", 180, 0, 0, ["coffee"]],
  ];
  const entries = rows.map(([date, merchant, n, cat, acct, tags], i) => ({
    id: "e" + i,
    kind: "expense",
    date: "2026-" + date,
    merchant,
    amount: n * 100,
    cat: cats[cat],
    account: accounts[acct],
    tags,
    source: "Sample note",
  }));
  // Seed only new fictional ledgers. An existing v1 journal is loaded as-is below.
  entries.push({
    id: "sample-salary-nov",
    kind: "income",
    date: "2026-11-27",
    merchant: "Paper Kite Studio",
    amount: 4800000,
    cat: "Salary",
    account: accounts[0],
    tags: ["payroll"],
    source: "Sample salary note",
  });
  return {
    v: 1,
    entries,
    chat: [
      {
        id: "m0",
        day: TODAY,
        text: "180 Juniper Café from Everyday bank",
        entry: "e10",
        status: "saved",
      },
    ],
    filters: baseFilter(),
    threads: [],
    active: null,
    view: "chat",
    theme: "system",
  };
}
let state = init(),
  storageOK = true;
try {
  const old = JSON.parse(localStorage.getItem(KEY));
  if (
    old?.v === 1 &&
    Array.isArray(old.entries) &&
    Array.isArray(old.chat) &&
    Array.isArray(old.threads)
  )
    state = old;
} catch {
  storageOK = false;
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    storageOK = false;
  }
}
function theme() {
  const dark =
    state.theme === "dark" ||
    (state.theme === "system" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark
    ? "#191e1c"
    : "#f8f8f4";
  $("#theme").innerHTML = icon(dark ? "sun" : "moon");
  $("#theme").setAttribute(
    "aria-label",
    "Switch to " + (dark ? "light" : "dark") + " mode",
  );
}
function funds() {
  const a = [...openFunds];
  for (const e of state.entries) {
    const i = accounts.indexOf(e.account);
    if (i < 0) continue;
    if (e.kind === "snapshot") {
      a[i] += e.delta;
    } else if (e.kind === "expense") a[i] += (i === 1 ? 1 : -1) * e.amount;
    else if (e.kind === "income" && i !== 1) a[i] += e.amount;
  }
  return a;
}
const total = (rs) =>
  rs.filter((r) => r.kind === "expense").reduce((n, r) => n + r.amount, 0);
const incomeTotal = (rs) =>
  rs.filter((r) => r.kind === "income").reduce((n, r) => n + r.amount, 0);
function matches(f) {
  const q = f.q.trim().toLowerCase();
  return state.entries
    .filter(
      (e) =>
        (!f.period || e.date.startsWith(f.period)) &&
        (!f.cat || e.cat === f.cat) &&
        (!f.acct || e.account === f.acct) &&
        (!q ||
          [e.merchant, e.cat, e.account, ...e.tags]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    )
    .slice()
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
}
const day = (d) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(d + "T12:00:00+05:30"));
const month = (p) =>
  !p
    ? "All months"
    : new Intl.DateTimeFormat("en-IN", {
        month: "long",
        year: p.startsWith("2026-") ? undefined : "numeric",
        timeZone: "Asia/Kolkata",
      }).format(new Date(p + "-01T12:00:00+05:30"));
function label(text) {
  return (
    '<div class="assistant-label"><span class="spark" aria-hidden="true">✳</span> Artha<span class="sr"> replies</span></div>' +
    text
  );
}
function head(k, t, sub) {
  return (
    '<div class="page-head"><div class="eyebrow">' +
    k +
    "</div><h1>" +
    t +
    '</h1><p class="subtitle">' +
    sub +
    "</p></div>"
  );
}
function items(rs) {
  return rs
    .map((e) =>
      b(
        '<span class="badge">' +
          icon(symbol(e)) +
          '</span><span class="min"><strong>' +
          esc(e.merchant) +
          '</strong><br><span class="meta">' +
          esc(e.cat || "Balance check") +
          " · " +
          esc(e.account) +
          '</span></span><strong class="num">' +
          (e.kind === "income" ? "+" : "") +
          money(e.amount) +
          "</strong>",
        "detail",
        e.id,
        "entry",
      ),
    )
    .join("");
}
function card(e, pending, id) {
  const income = e.kind === "income";
  return (
    '<div class="card"><div class="between"><div class="row min"><span class="badge">' +
    icon(symbol(e)) +
    '</span><div class="min"><strong>' +
    esc(e.merchant) +
    '</strong><div class="meta">' +
    esc(
      e.kind === "snapshot"
        ? "Outstanding balance"
        : (income ? "Income · " : "") + e.cat,
    ) +
    " · " +
    day(e.date) +
    '</div></div></div><span class="price num">' +
    (income ? "+" : "") +
    money(e.amount) +
    "</span></div>" +
    (e.kind === "snapshot"
      ? '<div class="statline"><span>Credit limit</span><strong>' +
        money(creditLimit) +
        '</strong></div><div class="statline"><span>Available credit after confirmation</span><strong>' +
        money(creditLimit - e.amount) +
        "</strong></div>"
      : "") +
    (income
      ? '<div class="wrap"><span class="tag">' +
        (incomeCats.includes(e.merchant)
          ? "Income source not named"
          : "From: " + esc(e.merchant)) +
        "</span>" +
        (e.account
          ? '<span class="tag">Into: ' + esc(e.account) + "</span>"
          : "") +
        "</div>"
      : "") +
    (e.tags.length
      ? '<div class="wrap">' +
        e.tags.map((t) => '<span class="tag">#' + esc(t) + "</span>").join("") +
        "</div>"
      : "") +
    (pending
      ? '<div class="foot"><span class="status pending">Draft · not saved</span> ' +
        (e.account
          ? '<span class="meta">' + esc(e.account) + "</span>"
          : '<p class="small space"><strong>' +
            (income
              ? "Which account received this income?"
              : "How did you pay?") +
            '</strong> Choose an account so its balance is updated.</p><div class="wrap">' +
            accountsFor(e)
              .map((a) => b(esc(a), "pick", id + "|" + a, "chip"))
              .join("") +
            "</div>") +
        '<div class="wrap">' +
        b("Confirm", "confirm", id, "primary", e.account ? "" : "disabled") +
        b("Edit", "edit", id) +
        b("Cancel", "cancel", id, "ghost") +
        "</div></div>"
      : '<div class="between foot"><span class="status">' +
        icon("check") +
        " Saved</span>" +
        b(esc(e.account) + " · Details", "detail", e.id, "ghost") +
        "</div>") +
    "</div>"
  );
}
function context() {
  const rows = matches(baseFilter()).filter((e) => e.kind === "expense");
  return (
    '<aside class="context" aria-label="Ledger snapshot"><section class="panel"><div class="eyebrow">LEDGER SNAPSHOT</div><h3>November spending</h3><div class="big">' +
    money(total(rows)) +
    '</div><div class="hint">' +
    rows.length +
    ' confirmed expenses</div><hr class="rule">' +
    b("Open dashboard " + icon("arrow"), "go", "dashboard", "ghost") +
    '</section><section class="panel"><div class="eyebrow">TRY A NOTE</div><h3>Short is enough.</h3><p class="hint">A merchant and amount can be enough to suggest a category and tags.</p><div class="examples">' +
    b("275 Zepto", "example", "275 Zepto", "chip") +
    b("85 bhel", "example", "85 bhel", "chip") +
    "</div></section></aside>"
  );
}
function chat() {
  let last = "";
  const msgs = state.chat
    .map((m) => {
      const d =
        last !== m.day
          ? '<div class="day">Monday · ' + day(m.day) + "</div>"
          : "";
      last = m.day;
      const e = state.entries.find((x) => x.id === m.entry);
      let out =
        m.status === "saved" && e
          ? card(e, false, m.id)
          : m.status === "draft"
            ? card(m.draft, true, m.id)
            : m.status === "answer"
              ? answer(m.answer)
              : '<div class="small">' +
                esc(m.note || "Draft cancelled. Nothing was added.") +
                "</div>";
      return (
        d +
        '<article class="exchange"><div class="bubble">' +
        esc(m.text) +
        '</div><div class="response">' +
        label(out) +
        "</div></article>"
      );
    })
    .join("");
  return (
    head(
      "PERSONAL LEDGER / 01",
      "Money chat",
      "Jot down a purchase or money received, review the entry, or ask about your ledger.",
    ) +
    '<div class="workspace"><section class="conversation" aria-label="Money chat history"><div class="stream">' +
    msgs +
    '</div><div class="examples"><span class="mobile-only">' +
    b("275 Zepto", "example", "275 Zepto", "chip") +
    "</span>" +
    b("Where did my money go?", "example", "Where did my money go?", "chip") +
    b(
      "Try a salary credit",
      "example",
      "Salary ₹42,000 credited to Everyday bank",
      "chip",
    ) +
    b("Try a screenshot", "samples", "", "chip") +
    "</div>" +
    composer("chat", "Add an expense, income or question…", true) +
    "</section>" +
    context() +
    "</div>"
  );
}
function composer(type, hint, attach) {
  return (
    '<div class="compose-area"><form class="composer" data-compose="' +
    type +
    '">' +
    (attach
      ? b(
          icon("clip"),
          "samples",
          "",
          "iconbtn",
          'aria-label="Choose a sample screenshot"',
        )
      : "") +
    '<input name="message" maxlength="240" aria-label="' +
    hint +
    '" placeholder="' +
    (type === "chat" ? "Add a money note…" : hint) +
    '" autocomplete="off" required><button class="send" aria-label="Send message">' +
    icon("send") +
    "</button></form><small>" +
    (type === "inline"
      ? "Read-only · never changes your entries"
      : storageOK
        ? "Fictional data · saved in this browser only"
        : "Storage unavailable · changes last only while this page is open") +
    "</small></div>"
  );
}
function select(label, key, val, values) {
  return (
    '<label class="field">' +
    label +
    '<select aria-label="' +
    label +
    '" data-filter="' +
    key +
    '">' +
    opts(values, val) +
    "</select></label>"
  );
}
// Scratch conversation: never write a ledger entry or create a saved exploration just by asking.
let inline = {
  open: null,
  turns: [],
  context: null,
  pending: null,
  savedId: null,
};
function resetInline() {
  inline = {
    open: inline.open,
    turns: [],
    context: null,
    pending: null,
    savedId: null,
  };
}
function scopeBadges(f) {
  return (
    '<div class="scope-badges" aria-label="Active dashboard filters">' +
    [
      ["Period", month(f.period)],
      ["Category", f.cat || "All categories"],
      ["Account", f.acct || "All accounts"],
      ["Search", f.q || "None"],
    ]
      .map(([k, v]) => "<span><b>" + k + "</b> " + esc(v) + "</span>")
      .join("") +
    "</div>"
  );
}
function companion() {
  const open = inline.open ?? matchMedia("(min-width: 1050px)").matches;
  const last = inline.turns.at(-1),
    pending = inline.pending,
    incomeView = incomeCats.includes(state.filters.cat),
    discussingIncome =
      ["income", "salary"].includes(last?.a?.grouping) || incomeView;
  const reply = pending
    ? '<div class="inline-result"><div class="bubble">' +
      esc(pending.q) +
      '</div><div class="card"><h3>' +
      esc(pending.title) +
      '</h3><div class="examples">' +
      pending.choices
        .map(([n], i) => b(esc(n), "inlineChoice", String(i), "chip"))
        .join("") +
      "</div></div></div>"
    : last
      ? '<div class="inline-result"><div class="bubble">' +
        esc(last.q) +
        "</div>" +
        answer(last.a) +
        "</div>"
      : '<p class="hint">Ask about the entries in this view, or get a plain-language explanation of a money term.</p>';
  const suggestions =
    last && !pending
      ? '<div class="examples">' +
        (discussingIncome
          ? ["What about October?", "What is gross pay?"]
          : ["Which merchants?", "Compare both months"]
        )
          .map((q) => b(q, "inlineAsk", q, "chip"))
          .join("") +
        "</div>"
      : !pending
        ? '<div class="examples">' +
          [
            incomeView
              ? ["Show received income", questionForView(state.filters)]
              : ["Show spending", "Show my spending"],
            ["How am I doing?", "How am I doing?"],
            incomeView
              ? ["Explain take-home pay", "What is take-home pay?"]
              : ["Explain card payments", "What is a card payment?"],
          ]
            .map(([n, q]) => b(n, "inlineAsk", q, "chip"))
            .join("") +
          "</div>"
        : "";
  const deeper =
    !pending && last?.a?.scope
      ? b(
          inline.savedId
            ? "Reopen in Explore " + icon("arrow")
            : "Save & open in Explore " + icon("arrow"),
          "saveInline",
          "",
          "ghost",
        )
      : "";
  return (
    '<details class="companion"' +
    (open ? " open" : "") +
    ' aria-label="Dashboard companion"><summary><span class="companion-mark">' +
    icon("chat") +
    '</span><strong>Ask about this view</strong><span class="chevron" aria-hidden="true"></span></summary><div class="companion-body">' +
    scopeBadges(state.filters) +
    reply +
    suggestions +
    composer("inline", "Ask about this view…", false) +
    deeper +
    "</div></details>"
  );
}
function aggregates(rs, key) {
  const map = new Map();
  for (const e of rs) map.set(e[key], (map.get(e[key]) || 0) + e.amount);
  return [...map].sort((a, b) => b[1] - a[1]);
}
// Allow-listed question shapes. Unrecognized concepts/qualifiers must survive parsing and fail closed.
function lastGrouping(turns) {
  for (let n = turns.length - 1; n >= 0; n--) {
    const a = turns[n].a || turns[n].answer;
    if (a?.grouping) return a.grouping;
    // Older local pilot threads had notes but no structured grouping field.
    if (a?.scope && /^By merchant,/.test(a.note)) return "merchants";
    if (a?.scope && /^By category,/.test(a.note)) return "spending";
  }
  return "spending";
}
function intent(question, grouping = "spending") {
  let q = question
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[?!.,]+$/g, "")
    .trim();
  const basic = [
    [
      /^(?:(?:what(?: is|'s) (?:the )?difference between|explain|compare) (?:gross (?:salary|pay)|gross) (?:and|vs\.?|versus|with) (?:take[- ]home|net)(?: (?:salary|pay))?|(?:gross (?:salary|pay)|gross) (?:vs\.?|versus) (?:take[- ]home|net)(?: (?:salary|pay))?|what(?: is|'s) (?:gross (?:pay|salary)|take[- ]home (?:pay|salary)))$/,
      "Gross pay and take-home pay",
      "Gross pay is pay before deductions. Take-home (net) pay is what remains after deductions such as tax or employee contributions. A salary credit records money received; by itself it does not tell you gross pay or the deductions.",
    ],
    [
      /^(?:what is|what's|explain) (?:a |an )?(?:credit )?card (?:bill )?(?:payment|payments)$/,
      "Card payments",
      "Paying a credit card bill moves money from a bank account to the card. If the purchase was already recorded, the payment is not a second expense.",
    ],
    [
      /^(?:what is|what's|explain) (?:a )?budget$/,
      "What is a budget?",
      "A budget is a plan for how to use money over a period. A spending total describes what happened; a budget gives you a target to compare it with.",
    ],
  ].find(([re]) => re.test(q));
  if (basic) return { kind: "education", title: basic[1], note: basic[2] };
  if (
    /^(?:how am i doing(?: financially)?|how are my finances|help me understand (?:my money|this view))$/.test(
      q,
    )
  )
    return { kind: "ambiguous" };
  if (
    /\bbalance(?:s)?\b|\boutstanding\b|\bavailable (?:credit|funds)\b/.test(q)
  )
    return {
      kind: "unsupported",
      note: "I can’t verify a balance for that question here. The dashboard’s account figures are current snapshots, not spending or historical balances.",
    };
  if (
    /^(?:compare (?:both|the two|these) months|compare (?:my )?(?:spend|spending)(?: (?:with|to) (?:the )?previous month)?|compare (?:november (?:to|with|and) october|october (?:to|with|and) november)|(?:november (?:vs|versus) october|october (?:vs|versus) november))$/.test(
      q,
    )
  )
    return { kind: "compare", overrides: {} };
  const overrides = {},
    specs = [
      ["period", NOV, /\b(?:november|nov|this month)(?: 2026)?\b/g],
      ["period", OCT, /\b(?:october|oct|last month)(?: 2026)?\b/g],
      ["cat", cats[0], /\b(?:food & dining|food|dining)\b/g],
      ["cat", cats[1], /\bgrocer(?:y|ies)\b/g],
      ["cat", cats[2], /\btransport\b/g],
      ["cat", cats[3], /\bshopping\b/g],
      ["cat", "Other income", /\bother(?= income\b)/g],
      ["cat", cats[4], /\bother\b/g],
      ...accounts.map((a) => [
        "acct",
        a,
        new RegExp("\\b" + a.toLowerCase() + "\\b", "g"),
      ]),
    ];
  for (const [key, value, re] of specs) {
    if (!q.match(re)) continue;
    if (overrides[key] && overrides[key] !== value)
      return {
        kind: "unsupported",
        note: "That names multiple different scopes. Choose one period, category or account at a time, or ask “Compare both months”.",
      };
    overrides[key] = value;
    q = q.replace(re, " scope ");
  }
  q = q
    .replace(
      /\b(?:in|on|for|from|using|with|during|by|at|of)\s+(?:(?:the|my)\s+)?scope\b/g,
      " scope ",
    )
    .replace(/\bscope\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    /^(?:(?:show(?: me)?|summarize|total)(?: my| the)?(?: recorded| confirmed)? salary(?: (?:credits?|received|income))?|how much (?:salary|salary income) (?:did i (?:receive|get)|was (?:received|credited))|(?:how much was|what is|what's|what was) my (?:recorded |confirmed )?salary(?: (?:income|credit))?|what salary (?:did i receive|was credited)|my (?:recorded |confirmed )?salary)$/.test(
      q,
    )
  )
    return { kind: "salary", overrides };
  if (
    /^(?:(?:show(?: me)?|summarize|total)(?: my| the)?(?: recorded| confirmed)? income|how much (?:income did i receive|did i receive in income)|what(?: is|'s| was) my (?:recorded |confirmed )?income)$/.test(
      q,
    )
  )
    return { kind: "income", overrides };
  if (
    /^(?:which merchants|show (?:my |the )?merchants|where did i shop|(?:show (?:my )?spending |spending |breakdown )?by merchant)$/.test(
      q,
    )
  )
    return { kind: "merchants", overrides };
  if (
    /^(?:(?:show (?:my )?spending |(?:spending |expense )?breakdown |spending )?by category|which categories)$/.test(
      q,
    )
  )
    return { kind: "spending", overrides };
  if (
    /^(?:(?:show |summarize )?(?:my |the |total )?(?:spend|spending|expenses|spending breakdown)|how much (?:did i spend|have i spent|was spent)|where did my money go|(?:spending |expense )?breakdown|how much was my spending|what did i spend)$/.test(
      q,
    )
  )
    return {
      kind: grouping === "merchants" ? grouping : "spending",
      overrides,
    };
  if (Object.keys(overrides).length && q === "what about")
    return { kind: grouping, overrides };
  return { kind: "unsupported" };
}
function analyzeIntent(i, scope, apply = true) {
  if (i.kind === "education")
    return { education: true, title: i.title, note: i.note };
  if (
    !["spending", "merchants", "compare", "income", "salary"].includes(i.kind)
  )
    return { unsupported: true, note: i.note };
  const f = { ...scope, ...(apply ? i.overrides : {}) };
  if (i.kind === "salary" || i.kind === "income") {
    const salary = i.kind === "salary",
      rows = matches(f).filter(
        (e) => e.kind === "income" && (!salary || e.cat === "Salary"),
      ),
      type = salary ? "salary" : "income";
    return {
      scope: f,
      grouping: i.kind,
      title:
        money(incomeTotal(rows)) +
        " recorded " +
        type +
        (f.period ? " in " + month(f.period) : " across all months"),
      note:
        "Confirmed " +
        type +
        " receipts only, grouped by source. These entries show money received, not expected or gross pay.",
      bars: aggregates(
        rows.map((e) => ({
          payer: incomeCats.includes(e.merchant)
            ? "Source not named"
            : e.merchant,
          amount: e.amount,
        })),
        "payer",
      ),
      ids: rows.map((e) => e.id),
    };
  }
  if (i.kind === "compare") {
    const curr = matches({ ...f, period: NOV }).filter(
        (e) => e.kind === "expense",
      ),
      prev = matches({ ...f, period: OCT }).filter((e) => e.kind === "expense");
    return {
      scope: { ...f, period: NOV },
      comparison: true,
      title: "November vs October",
      note: "Confirmed expenses · same category, account and search in both months.",
      bars: [
        ["October", total(prev)],
        ["November", total(curr)],
      ],
      ids: [...curr, ...prev].map((e) => e.id),
    };
  }
  const merchants = i.kind === "merchants",
    rows = matches(f).filter((e) => e.kind === "expense");
  return {
    scope: f,
    grouping: i.kind,
    title:
      money(total(rows)) +
      (f.period ? " in " + month(f.period) : " across all months") +
      (f.cat ? " · " + f.cat : ""),
    note: merchants
      ? "By merchant, using your confirmed expenses."
      : "By category, using your confirmed expenses.",
    bars: aggregates(rows, merchants ? "merchant" : "cat"),
    ids: rows.map((e) => e.id),
  };
}
function analyze(question, scope, grouping) {
  return analyzeIntent(intent(question, grouping), scope);
}
function answer(a) {
  if (!a || a.unsupported)
    return (
      '<div class="card small"><h3>Outside this preview</h3><p>' +
      esc(
        a?.note ||
          "I can’t answer that from these entries. Try asking about confirmed spending or salary received, or ask “What is gross pay?” for a general explanation.",
      ) +
      "</p></div>"
    );
  if (a.education)
    return (
      '<div class="card small"><div class="eyebrow">GENERAL EXPLANATION</div><h3>' +
      esc(a.title) +
      "</h3><p>" +
      esc(a.note) +
      '</p><p class="hint">Not based on your entries or personalized advice.</p></div>'
    );
  const max = Math.max(1, ...a.bars.map((b) => b[1]));
  return (
    '<div class="card"><div class="eyebrow">YOUR CONFIRMED ENTRIES</div><h3>' +
    esc(a.title) +
    '</h3><p class="hint">' +
    esc(a.note) +
    '</p><p class="answer-scope">' +
    esc(
      a.comparison
        ? "October & November · " +
            scopeText(a.scope).split(" · ").slice(1).join(" · ")
        : scopeText(a.scope),
    ) +
    "</p>" +
    a.bars
      .map(
        ([k, v]) =>
          '<div class="bar"><span>' +
          esc(k) +
          '</span><div class="track" aria-hidden="true"><div class="fill" style="width:' +
          Math.round((100 * v) / max) +
          '%"></div></div><strong>' +
          money(v) +
          "</strong></div>",
      )
      .join("") +
    (a.ids.length
      ? '<details class="evidence"><summary>View ' +
        a.ids.length +
        " supporting " +
        (a.ids.length === 1 ? "entry" : "entries") +
        "</summary>" +
        items(
          a.ids
            .map((id) => state.entries.find((e) => e.id === id))
            .filter(Boolean),
        ) +
        "</details>"
      : '<p class="empty">No confirmed ' +
        (a.grouping === "salary"
          ? "salary receipts"
          : a.grouping === "income"
            ? "income receipts"
            : "expenses") +
        " match.</p>") +
    "</div>"
  );
}
function scopeText(f) {
  return [
    month(f.period),
    f.cat || "All categories",
    f.acct || "All accounts",
    f.q ? "Search: " + f.q : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function showInline(message) {
  inline.open = true;
  render();
  const reply = $(".inline-result");
  if (reply) {
    reply.tabIndex = -1;
    reply.focus({ preventScroll: true });
  }
  announce(message);
}
function finishInline(q, a) {
  inline.pending = null;
  inline.turns.push({ q, a });
  if (a.scope) inline.context = { ...a.scope };
  inline.savedId = null;
  showInline("Dashboard reply ready. The entries view is unchanged.");
}
function isFollow(q) {
  return /^(?:which merchants|what about|compare|which categories)|\bby (?:merchant|category)\??$/i.test(
    q,
  );
}
function askInline(q) {
  const i = intent(q, lastGrouping(inline.turns)),
    f = { ...state.filters },
    follow = isFollow(q);
  const basis = follow && inline.context ? inline.context : f;
  if (i.kind === "ambiguous") {
    inline.pending = {
      q,
      title: "What would you like to understand?",
      choices: incomeCats.includes(f.cat)
        ? [
            ["Income in this view", questionForView(f)],
            ["What is take-home pay?", "What is take-home pay?"],
          ]
        : [
            ["Spending in this view", "Show my spending"],
            ["Change from October", "Compare both months"],
            ["What is a budget?", "What is a budget?"],
          ],
    };
    showInline("Choose which question you meant.");
    return;
  }
  const conflicts = Object.entries(i.overrides || {}).filter(
    ([k, v]) => f[k] && v !== f[k],
  );
  if (conflicts.length) {
    const requested = { ...basis, ...i.overrides };
    const kept = {
      ...requested,
      ...Object.fromEntries(conflicts.map(([k]) => [k, f[k]])),
    };
    const names = (x) =>
      conflicts.map(([k]) => (k === "period" ? month(x[k]) : x[k])).join(" / ");
    inline.pending = {
      q,
      title: "Which scope should I use?",
      choices: [
        ["Keep " + names(f), analyzeIntent(i, kept, false)],
        ["Use " + names(requested), analyzeIntent(i, basis)],
      ],
    };
    showInline("Choose the dashboard scope or the one in your question.");
    return;
  }
  finishInline(q, analyzeIntent(i, basis));
}
function chooseInline(n) {
  const pending = inline.pending,
    choice = pending?.choices[n];
  if (!choice) return;
  const [label, value] = choice;
  finishInline(
    pending.q + " → " + label,
    typeof value === "string" ? analyze(value, state.filters) : value,
  );
}
function saveInline() {
  let t = state.threads.find((x) => x.id === inline.savedId);
  if (!t) {
    const a = inline.turns.at(-1)?.a;
    if (!a?.scope) return;
    t = {
      id: uid(),
      filter: { ...state.filters },
      context: { ...a.scope },
      turns: inline.turns.map((x) => ({ ...x })),
      name: inline.turns.at(-1).q,
    };
    state.threads.unshift(t);
    inline.savedId = t.id;
  }
  state.active = t.id;
  view("explore");
}
function active() {
  return state.threads.find((t) => t.id === state.active);
}
function questionForView(f) {
  return f.cat === "Salary"
    ? "Show my recorded salary"
    : f.cat === "Other income"
      ? "Show my income"
      : "Show my spending";
}
function startExplore(f) {
  const t = {
    id: uid(),
    filter: { ...f },
    context: { ...f },
    turns: [],
    name: (f.cat || f.q || "Spending") + " · " + month(f.period),
  };
  state.threads.unshift(t);
  state.active = t.id;
  ask(t, questionForView(f));
  state.view = "explore";
  save();
  render(true);
}
function ask(t, q) {
  const a = analyze(q, t.context, lastGrouping(t.turns));
  t.turns.push({ q, a });
  if (a.scope) t.context = { ...a.scope };
}
function explore() {
  const t = active();
  return (
    head(
      "PERSONAL LEDGER / 03",
      "Explore",
      "Follow a question back to the entries behind it.",
    ) +
    '<div class="explore-grid"><aside class="explore-list"><div class="eyebrow">SAVED QUESTIONS</div>' +
    state.threads
      .map((x) =>
        b(
          esc(x.name),
          "thread",
          x.id,
          "",
          'aria-current="' + (t?.id === x.id) + '"',
        ),
      )
      .join("") +
    b("+ New exploration", "newExplore", "", "ghost") +
    '</aside><section class="sheet">' +
    (t
      ? '<div class="eyebrow">STARTING VIEW</div><div class="between"><p class="hint">' +
        esc(scopeText(t.filter)) +
        "</p>" +
        b(icon("back") + " Back to dashboard", "backDash", "", "ghost") +
        "</div>" +
        t.turns
          .map(
            (x) =>
              '<div class="bubble">' +
              esc(x.q) +
              '</div><div class="answer">' +
              answer(x.a) +
              "</div>",
          )
          .join("") +
        '<div class="examples">' +
        (["salary", "income"].includes(lastGrouping(t.turns))
          ? ["What about October?", "What is take-home pay?"]
          : ["Which merchants?", "What about October?", "Compare both months"]
        )
          .map((q) => b(q, "follow", q, "chip"))
          .join("") +
        "</div>" +
        composer("explore", "Ask a follow-up…", false)
      : '<h2>What would you like to understand?</h2><p class="hint">Start with November spending or bring a filtered view from your dashboard.</p><div class="examples">' +
        b("Explore November", "newExplore", "", "primary") +
        b("Open dashboard", "go", "dashboard") +
        "</div>") +
    "</section></div>"
  );
}
// Keep a partially typed note through card edits and tab switches. Only sent
// messages are eligible for browser storage; this buffer dies on page close.
let unsentNote = "";
function render(top = false) {
  const oldComposer = document.querySelector('[data-compose="chat"] input');
  if (oldComposer) unsentNote = oldComposer.value;
  for (const el of document.querySelectorAll("[data-view]")) {
    if (el.dataset.view === state.view) el.setAttribute("aria-current", "page");
    else if (state.view === "explore" && el.dataset.view === "dashboard")
      el.setAttribute("aria-current", "location");
    else el.removeAttribute("aria-current");
  }
  $("#crumb").textContent =
    "Workspace  /  " +
    ({ chat: "Money chat", dashboard: "Dashboard", explore: "Explore" }[
      state.view
    ] || "Money chat");
  theme();
  $("#main").innerHTML =
    state.view === "dashboard"
      ? dashboard()
      : state.view === "explore"
        ? explore()
        : chat();
  const newComposer = document.querySelector('[data-compose="chat"] input');
  if (newComposer) newComposer.value = unsentNote;
  if (top) {
    window.scrollTo(0, 0);
    $("#main").focus({ preventScroll: true });
  }
}
document
  .querySelectorAll("[data-icon]")
  .forEach((e) => (e.innerHTML = icon(e.dataset.icon)));
function validPilotDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "2026-10-01" ||
    value > TODAY
  )
    return false;
  const d = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(d.valueOf()) && d.toISOString().startsWith(value + "T")
  );
}
// Deliberately a tiny, closed grammar for offline examples, not a statement parser.
// An account is a destination only when explicitly named as one. Keep unknown
// qualifiers in the text so that the final anchored templates can reject them.
function incomeDraft(text) {
  if (
    /\b(?:expect(?:ed|ing)?|will|soon|due|pending|advance|projected|scheduled|tomorrow|next|later|might|may|failed|rejected|reversed|if|when|not|never|less|minus|deduct\w*|gross|before|refund\w*|reimburs\w*|transfer\w*|withdr\w*|split|settle\w*|repa\w*|loan|borrow\w*|lent|owe\w*|spent|sent|paid|paying|debited|payable|bill|and|or|but|also|except)\b|[?;→]|->/i.test(
      text,
    )
  )
    return null;
  let raw = text.trim().replace(/[.!]$/, ""),
    date = TODAY,
    account = "";
  const tagSuffix = /(?:\s+#[\p{L}\p{N}_-]{1,25})+$/u.exec(raw);
  const explicitTags = tagSuffix ? tagSuffix[0].trim().split(/\s+/) : [];
  if (tagSuffix) raw = raw.slice(0, tagSuffix.index);
  const dates = [
    ...raw.matchAll(
      /\b(?:on\s+)?(today|yesterday|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:oct(?:ober)?|nov(?:ember)?)(?:\s+2026)?)\b/gi,
    ),
  ];
  if (dates.length > 1) return null;
  if (dates.length) {
    const d = dates[0][1].toLowerCase();
    const human = /^(\d{1,2})\s+(oct|nov)/.exec(d);
    date =
      d === "today"
        ? TODAY
        : d === "yesterday"
          ? "2026-11-29"
          : human
            ? (human[2] === "oct" ? OCT : NOV) + "-" + human[1].padStart(2, "0")
            : d;
    if (!validPilotDate(date)) return null;
    raw = raw.replace(dates[0][0], " ");
  }
  const dest =
    /\b(?:to|in|into)\s+(?:my\s+)?(Everyday bank|Coral card|Cash|Pocket wallet)\b/i.exec(
      raw,
    );
  if (dest) {
    account = receivingAccounts.find(
      (a) => a.toLowerCase() === dest[1].toLowerCase(),
    );
    if (!account) return null;
    raw = raw.replace(dest[0], " ");
  }
  if (
    /\b(?:bank|banks|account|accounts|card|cash|wallet|savings|upi|self)\b/i.test(
      raw,
    )
  )
    return null;
  const numbers = [
    ...raw.matchAll(
      /(?:₹\s*|\brs\.?\s*|\binr\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s*(k\b)?/gi,
    ),
  ];
  if (numbers.length !== 1) return null;
  const [number] = numbers,
    amount = cashval(number[1]) * (number[2] ? 1000 : 1);
  if (
    !amount ||
    amount > 9999999999 ||
    (number[1].includes(",") &&
      !/^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(
        number[1],
      ))
  )
    return null;
  raw = raw.replace(number[0], " @ ").replace(/\s+/g, " ").trim();
  let payer = "";
  const from =
    /\bfrom\s+([\p{L}][\p{L}.' -]{0,58}?)(?=\s+(?:(?:was\s+)?credited|received|@)|$)/iu.exec(
      raw,
    );
  if (from) {
    payer = from[1].trim();
    if (
      /\b(?:from|to|into|for|plus|less|in|via|with|about|without|spent|credited|received|yesterday|october|november)\b/i.test(
        payer,
      )
    )
      return null;
    raw = raw.replace(from[0], " ");
  }
  const salary = /\bsalary\b/i.test(raw),
    freelance = /\bfreelance income\b/i.test(raw);
  raw = raw
    .toLowerCase()
    .replace(
      /\b(?:my )?(?:salary(?: income)?|(?:other |freelance )?income)\b/g,
      "receipt",
    )
    .replace(/\s+/g, " ")
    .trim();
  if (
    !/^(?:(?:i )?(?:received|got) (?:receipt (?:of )?@|@ (?:as )?receipt)|receipt (?:of )?@ (?:was )?(?:credited|received)|receipt (?:was )?(?:credited|received) (?:for |of )?@|@ (?:as )?receipt (?:was )?(?:credited|received)|@ (?:was )?credited (?:as )?receipt|credited (?:receipt (?:of )?@|@ (?:as )?receipt))$/.test(
      raw,
    )
  )
    return null;
  const cat = salary ? "Salary" : "Other income";
  return {
    id: uid(),
    kind: "income",
    date,
    amount,
    cat,
    account,
    merchant: payer || cat,
    tags: tagify(
      [
        ...(salary ? ["payroll"] : freelance ? ["freelance"] : []),
        ...explicitTags,
      ].join(","),
    ),
    source: "Chat note",
  };
}
function draftFrom(text) {
  if (/\b(?:salary|income)\b/i.test(text)) return incomeDraft(text);
  if (
    /\b(transfer|refund|income|salary|owed|split|bill|payment|payments|to|repaid|repay|repayment|settle|settled|settlement|balance|emi|loan|borrowed|lent|received|withdrawal|deposit|last week|days? ago|monday|tuesday|wednesday|thursday|friday|saturday|sunday|october|november)\b|(?:\d[/\-]\d)|->|→/i.test(
      text,
    )
  )
    return null;
  const matches = [
    ...text.matchAll(/(?:₹\s*|rs\.?\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s*(k\b)?/gi),
  ];
  if (matches.length !== 1 || /\d\.\d{3,}|(?:^|\s)-\s*\d/.test(text))
    return null;
  const m = matches[0],
    unit = cashval(m[1]);
  if (!unit || unit * (m[2] ? 1000 : 1) > 9999999999) return null;
  const named = accounts.filter((a) =>
    new RegExp("\\b" + a + "\\b", "i").test(text),
  );
  if (named.length > 1) return null;
  const bank = named[0] || "";
  let raw = text.slice(0, m.index) + " " + text.slice(m.index + m[0].length);
  if (bank)
    raw = raw.replace(
      new RegExp("(?:\\b(?:from|using|via|with)\\s+)?\\b" + bank + "\\b", "ig"),
      " ",
    );
  if (
    /\b(?:account|bank|card|credit|debit|upi|wallet|from|using|via|with|or|and|maybe|either|not)\b/i.test(
      raw,
    )
  )
    return null;
  raw = raw
    .replace(/\b(paid|spent|for|on|at|yesterday|today|inr|rs)\b/gi, " ")
    .trim();
  if (!raw || /[^A-Za-z\sÀ-ž&'-]/.test(raw)) return null;
  const names = [
    [/\bzepto\b/i, "Zepto", 1, ["delivery", "groceries"]],
    [/\bbhel\b/i, "Bhel", 0, ["snack"]],
    [/\bzomato\b/i, "Zomato", 0, ["delivery"]],
    [/\bjuniper\b/i, "Juniper Café", 0, ["coffee"]],
    [/\bpepper table\b/i, "Pepper Table", 0, ["dining"]],
    [/\bmetro\b/i, "Metro Rail", 2, ["commute"]],
  ];
  const match = names.find(([re]) => re.test(raw));
  if (!match && !/\bspent\b.*\bat\b|\bpaid\b.*\bat\b/i.test(text)) return null;
  return {
    id: uid(),
    kind: "expense",
    date: /yesterday/i.test(text) ? "2026-11-29" : TODAY,
    merchant: match ? match[1] : raw[0].toUpperCase() + raw.slice(1),
    amount: unit * (m[2] ? 1000 : 1),
    cat: match ? cats[match[2]] : "Other",
    tags: match ? [...match[3]] : [],
    account: bank,
    source: "Chat note",
  };
}
function announce(s) {
  $("#announcement").textContent = s;
}
function bottom() {
  requestAnimationFrame(() => {
    const c = $(".compose-area");
    if (c) c.scrollIntoView({ block: "end" });
  });
}
function moneyTurn(q) {
  q = q.trim();
  if (!q) return;
  const m = { id: uid(), text: q, day: TODAY };
  if (
    /^(what|where|which|how|show|explain|compare|gross (?:pay|salary|vs)|breakdown|total|summar|by category|by merchant)/i.test(
      q,
    ) ||
    q.endsWith("?")
  ) {
    const prev = [...state.chat].reverse().find((x) => x.answer?.scope);
    const follow = isFollow(q);
    m.status = "answer";
    m.answer = analyze(
      q,
      follow && prev ? prev.answer.scope : baseFilter(),
      lastGrouping(state.chat),
    );
  } else {
    const draft = draftFrom(q);
    if (draft) {
      m.status = "draft";
      m.draft = draft;
    } else {
      m.status = "note";
      m.note =
        "I couldn’t safely identify one purchase or income receipt. Try “275 Zepto” or “Salary 25k credited to Everyday bank”. Expected pay, transfers, refunds, splits and bill payments aren’t recorded as income. Nothing was saved to the ledger.";
    }
  }
  state.chat.push(m);
  save();
  render();
  bottom();
  announce(
    m.status === "draft"
      ? m.draft.account
        ? "Draft ready. Review and confirm."
        : "Draft ready. Choose an account and confirm."
      : "Reply added.",
  );
}
function dlg(title, html) {
  const dialog = $("#dialog");
  $("#dialog-body").innerHTML =
    '<div class="dialogtop"><h2 id="dialog-title">' +
    title +
    "</h2>" +
    b(icon("close"), "close", "", "iconbtn", 'aria-label="Close dialog"') +
    "</div>" +
    html;
  dialog.setAttribute("aria-labelledby", "dialog-title");
  if (!dialog.open) dialog.showModal();
}
function close() {
  if ($("#dialog").open) $("#dialog").close();
}
function samples() {
  dlg(
    "Try a screenshot",
    '<p class="hint">Choose a fictional image. No personal file is requested or uploaded.</p><div class="samples space">' +
      b(
        "<strong>Juniper Café</strong><span>Sample receipt · ₹295 · coffee & sandwich</span>",
        "sample",
        "receipt",
        "sample",
      ) +
      b(
        "<strong>Coral card statement</strong><span>Sample balance · ₹6,200 outstanding</span>",
        "sample",
        "card",
        "sample",
      ) +
      "</div>",
  );
}
function attachment(type) {
  const isCard = type === "card",
    key = isCard ? "sample-card-30" : "sample-receipt-30";
  if (
    state.chat.some(
      (m) => m.draft?.sample === key && ["draft", "saved"].includes(m.status),
    )
  ) {
    dlg(
      "Already in your chat",
      "<p>This exact sample already has a draft or receipt. Nothing was duplicated.</p>" +
        b("Back to chat", "close", "", "ghost"),
    );
    return;
  }
  const m = {
    id: uid(),
    status: "draft",
    day: TODAY,
    text:
      "▧  " +
      (isCard
        ? "Coral card statement · sample image"
        : "Juniper Café receipt · sample image"),
    draft: {
      id: uid(),
      kind: isCard ? "snapshot" : "expense",
      sample: key,
      merchant: isCard ? "Coral card balance" : "Juniper Café",
      date: TODAY,
      amount: isCard ? 620000 : 29500,
      cat: isCard ? "" : cats[0],
      account: isCard ? accounts[1] : "",
      tags: isCard ? [] : ["coffee", "lunch"],
      source: isCard ? "Sample card statement" : "Sample receipt",
    },
  };
  close();
  state.view = "chat";
  state.chat.push(m);
  save();
  render();
  bottom();
  announce("Sample draft ready to review.");
}
function field(title, name, val, type = "text", extra = "") {
  return (
    '<label class="field">' +
    title +
    '<input type="' +
    type +
    '" name="' +
    name +
    '" value="' +
    esc(val) +
    '" ' +
    extra +
    " required></label>"
  );
}
function edit(m) {
  const e = m.draft,
    s = e.kind === "snapshot",
    income = e.kind === "income";
  dlg(
    s ? "Review card balance" : "Edit draft",
    '<form id="edit-form" data-id="' +
      m.id +
      '"><div class="dialoggrid">' +
      (s
        ? ""
        : field(
            income ? "Income source or description" : "Merchant or description",
            "merchant",
            e.merchant,
            "text",
            'maxlength="60"',
          )) +
      field(
        s ? "Outstanding (₹)" : "Amount (₹)",
        "amount",
        (e.amount / 100).toFixed(2),
        "text",
        'inputmode="decimal"',
      ) +
      (s
        ? '<p class="hint">This updates the Coral card balance as of 30 Nov. It is not spending.</p>'
        : field(
            income ? "Received on" : "Purchase date",
            "date",
            e.date,
            "date",
            'max="' + TODAY + '" min="2026-10-01"',
          ) +
          '<label class="field">' +
          (income ? "Receiving account" : "Payment account") +
          '<select name="acct">' +
          opts(
            [["", "Choose account"], ...accountsFor(e).map((x) => [x, x])],
            e.account,
          ) +
          '</select></label><label class="field">Category<select name="cat">' +
          opts(
            (income ? incomeCats : cats).map((c) => [c, c]),
            e.cat,
          ) +
          '</select></label><label class="field wide">Tags, separated by commas<input name="tags" maxlength="140" value="' +
          esc(e.tags.join(", ")) +
          '"></label>') +
      '</div><p class="form-error" role="alert"></p><div class="wrap space"><button class="primary">Update draft</button>' +
      b("Back", "close", "", "ghost") +
      "</div></form>",
  );
}
function detail(id) {
  const e = state.entries.find((e) => e.id === id);
  if (!e) return;
  dlg(
    "Entry details",
    '<div class="big">' +
      (e.kind === "income" ? "+" : "") +
      money(e.amount) +
      "</div><h3>" +
      esc(e.merchant) +
      '</h3><hr class="rule">' +
      [
        [
          "Type",
          e.kind === "snapshot"
            ? "Balance observation"
            : e.kind === "income"
              ? "Income"
              : "Expense",
        ],
        ...(e.kind === "income"
          ? [
              [
                "Income source",
                incomeCats.includes(e.merchant) ? "Not specified" : e.merchant,
              ],
            ]
          : []),
        [e.kind === "income" ? "Receiving account" : "Account", e.account],
        ["Date", day(e.date) + " 2026"],
        ["Category", e.cat || "Not spending"],
        ["Source", e.source],
      ]
        .map(
          ([a, b]) =>
            '<div class="statline"><span>' +
            a +
            "</span><strong>" +
            esc(b) +
            "</strong></div>",
        )
        .join("") +
      (e.tags.length
        ? '<div class="wrap space">' +
          e.tags.map((t) => b("#" + esc(t), "findtag", t, "chip")).join("") +
          '</div><p class="demo-note">Choose a tag to find related entries.</p>'
        : ""),
  );
}
function confirmDraft(m) {
  if (
    !m ||
    m.status !== "draft" ||
    !accountsFor(m.draft).includes(m.draft.account)
  )
    return;
  if (
    m.draft.kind === "income" &&
    (!incomeCats.includes(m.draft.cat) ||
      !Number.isSafeInteger(m.draft.amount) ||
      m.draft.amount <= 0 ||
      m.draft.amount > 9999999999 ||
      !validPilotDate(m.draft.date))
  )
    return;
  const e = { ...m.draft, tags: [...m.draft.tags] };
  if (state.entries.some((x) => x.id === e.id)) return;
  if (e.kind === "snapshot") e.delta = e.amount - funds()[1];
  state.entries.push(e);
  m.status = "saved";
  m.entry = e.id;
  resetInline();
  save();
  render();
  announce("Entry confirmed. Dashboard updated.");
}
function view(v) {
  if (!["chat", "explore", "dashboard"].includes(v)) return;
  state.view = v;
  save();
  render(true);
}
document.addEventListener("click", (ev) => {
  const el = ev.target.closest("button");
  if (!el) return;
  if (el.id === "theme") {
    state.theme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    save();
    theme();
    return;
  }
  if (el.dataset.view) {
    view(el.dataset.view);
    return;
  }
  const act = el.dataset.act,
    val = el.dataset.val;
  const m = state.chat.find((x) => x.id === val);
  if (act === "go") view(val);
  if (act === "toggle-filters") {
    filtersExpanded = !filtersExpanded;
    render();
    document
      .querySelector('[data-act="toggle-filters"]')
      .focus({ preventScroll: true });
  }
  if (act === "chart-detail" || act === "merchant-detail")
    openChartRows(act, val);
  if (act === "example") moneyTurn(val);
  if (act === "samples") samples();
  if (act === "sample") attachment(val);
  if (act === "close") close();
  if (act === "detail") detail(val);
  if (act === "pick") {
    const [id, a] = val.split("|"),
      d = state.chat.find((m) => m.id === id);
    if (d?.status === "draft" && accountsFor(d.draft).includes(a)) {
      d.draft.account = a;
      save();
      render();
      announce(a + " selected. Draft not yet saved.");
    }
  }
  if (act === "confirm") confirmDraft(m);
  if (act === "edit" && m?.status === "draft") edit(m);
  if (act === "cancel" && m?.status === "draft") {
    m.status = "cancelled";
    save();
    render();
    announce("Draft cancelled.");
  }
  if (act === "findtag") {
    close();
    resetInline();
    state.filters = { ...baseFilter(), period: "", q: val };
    view("dashboard");
  }
  if (act === "clear") {
    resetInline();
    state.filters = { ...baseFilter(), period: state.filters.period };
    save();
    render();
    document
      .querySelector('[data-act="toggle-filters"]')
      ?.focus({ preventScroll: true });
  }
  if (act === "inlineAsk") askInline(val);
  if (act === "inlineChoice") chooseInline(Number(val));
  if (act === "saveInline") saveInline();
  if (act === "startExplore") startExplore(state.filters);
  if (act === "newExplore") startExplore(baseFilter());
  if (act === "thread") {
    state.active = val;
    save();
    render();
  }
  if (act === "backDash" && active()) {
    if (JSON.stringify(active().filter) !== JSON.stringify(state.filters))
      resetInline();
    state.filters = { ...active().filter };
    view("dashboard");
  }
  if (act === "follow" && active()) {
    ask(active(), val);
    save();
    render();
    bottom();
    announce("Answer added.");
  }
});
document.addEventListener("submit", (ev) => {
  const form = ev.target;
  if (form.dataset.compose) {
    ev.preventDefault();
    const q = form.elements.message.value.trim();
    if (!q) return;
    if (form.dataset.compose === "chat") {
      form.elements.message.value = "";
      moneyTurn(q);
      document
        .querySelector('[data-compose="chat"] input')
        ?.focus({ preventScroll: true });
    } else if (form.dataset.compose === "inline") askInline(q);
    else if (active()) {
      ask(active(), q);
      save();
      render();
      bottom();
      announce("Answer added.");
    }
    return;
  }
  if (form.id === "edit-form") {
    ev.preventDefault();
    const m = state.chat.find(
      (x) => x.id === form.dataset.id && x.status === "draft",
    );
    if (!m) return;
    const e = m.draft,
      s = e.kind === "snapshot",
      fd = new FormData(form),
      p = cashval(fd.get("amount"));
    if (p === null || (!s && p <= 0) || (s && p > creditLimit)) {
      form.querySelector(".form-error").textContent = s
        ? "Enter an outstanding balance between ₹0 and ₹60,000."
        : "Enter a positive rupee amount with up to two decimals.";
      return;
    }
    if (!s) {
      const merchant = fd.get("merchant").trim();
      if (!merchant) {
        form.querySelector(".form-error").textContent =
          e.kind === "income"
            ? "Give this income receipt a short name."
            : "Give this purchase a short name.";
        return;
      }
      if (
        !validPilotDate(fd.get("date")) ||
        (fd.get("acct") && !accountsFor(e).includes(fd.get("acct"))) ||
        !(e.kind === "income" ? incomeCats : cats).includes(fd.get("cat"))
      ) {
        form.querySelector(".form-error").textContent =
          "Check your date, category and account.";
        return;
      }
      e.merchant = merchant;
      e.date = fd.get("date");
      e.account = fd.get("acct");
      e.cat = fd.get("cat");
      e.tags = tagify(fd.get("tags"));
    }
    e.amount = p;
    close();
    save();
    render();
    announce("Draft updated. Review and confirm when ready.");
  }
});
function filter(el) {
  const k = el.dataset.filter;
  if (!k) return;
  const pos = k === "q" ? el.selectionStart : null;
  resetInline();
  state.filters[k] = el.value;
  save();
  render();
  const n = document.querySelector('[data-filter="' + k + '"]');
  n.focus({ preventScroll: true });
  if (pos !== null) n.setSelectionRange(pos, pos);
}
document.addEventListener("change", (ev) => {
  if (ev.target.matches("select[data-filter]")) filter(ev.target);
});
document.addEventListener("click", (ev) => {
  const summary = ev.target.closest(".companion > summary");
  if (summary) {
    ev.preventDefault();
    summary.parentElement.open = inline.open = !summary.parentElement.open;
  }
});
document.addEventListener("input", (ev) => {
  if (ev.target.matches("input[data-filter]")) filter(ev.target);
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (state.theme === "system") theme();
});
render();
