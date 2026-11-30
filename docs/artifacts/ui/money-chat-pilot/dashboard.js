"use strict";

// This file is loaded before pilot.js; the shared ledger helpers are used at render time.
let filtersExpanded = false;

function dashboardToolbar(f) {
  const labels = [f.cat, f.acct, f.q && "Search: " + f.q].filter(Boolean);
  const periods = [
    ...new Set([
      NOV,
      OCT,
      f.period,
      ...state.entries.map((e) => e.date.slice(0, 7)),
    ]),
  ]
    .filter((p) => /^\d{4}-\d{2}$/.test(p))
    .sort()
    .reverse();
  const periodName = (p) =>
    new Intl.DateTimeFormat("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(new Date(p + "-01T12:00:00+05:30"));
  return (
    '<section class="ledger-tools" aria-label="Filter entries"><div class="tool-row">' +
    '<select class="period-select" aria-label="Period" data-filter="period">' +
    opts(
      [["", "All months"], ...periods.map((p) => [p, periodName(p)])],
      f.period,
    ) +
    "</select>" +
    b(
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 8h6m4 0h8M3 16h10m4 0h4"/><circle cx="11" cy="8" r="2"/><circle cx="15" cy="16" r="2"/></svg>Filters' +
        (labels.length
          ? ' <span class="filter-count">' + labels.length + "</span>"
          : ""),
      "toggle-filters",
      "",
      "secondary",
      'aria-label="Filters" aria-expanded="' +
        filtersExpanded +
        '" aria-controls="extra-filters"',
    ) +
    "</div>" +
    (labels.length
      ? '<p class="filter-scope">Showing: ' +
        labels.map(esc).join(" · ") +
        "</p>"
      : "") +
    '<div class="filters" id="extra-filters"' +
    (filtersExpanded ? "" : " hidden") +
    ">" +
    select("Category", "cat", f.cat, [
      ["", "All categories"],
      ...[...cats, ...incomeCats].map((c) => [c, c]),
    ]) +
    select("Account", "acct", f.acct, [
      ["", "All accounts"],
      ...accounts.map((c) => [c, c]),
    ]) +
    '<label class="field grow">Search<input type="text" data-filter="q" placeholder="Merchant or tag" value="' +
    esc(f.q) +
    '"></label>' +
    b("Clear", "clear", "", "ghost") +
    "</div></section>"
  );
}

function chartRows(act, key) {
  const rs = matches(state.filters);
  if (act === "merchant-detail")
    return rs.filter((e) => e.kind === "expense" && e.merchant === key);
  return rs.filter((e) => e.kind === key);
}

function openChartRows(act, key) {
  if (act !== "merchant-detail" && !["expense", "income"].includes(key)) return;
  const rs = chartRows(act, key);
  const name =
    act === "merchant-detail"
      ? key
      : key === "income"
        ? "Recorded income"
        : "Recorded spending";
  dlg(
    esc(name),
    '<p class="meta">' +
      esc(scopeText(state.filters)) +
      "</p>" +
      (rs.length
        ? '<div class="receipt-total"><strong>' +
          money(rs.reduce((sum, e) => sum + e.amount, 0)) +
          "</strong><span>" +
          rs.length +
          (rs.length === 1 ? " entry" : " entries") +
          "</span></div>" +
          items(rs)
        : '<p class="empty">No matching entries in this view.</p>'),
  );
}

function barRow(title, value, max, act, key, tone, empty) {
  const percent = max ? Math.min(100, (value / max) * 100) : 0;
  return b(
    '<span class="bar-copy"><span>' +
      esc(title) +
      "</span><strong>" +
      (empty ? "Not recorded" : money(value)) +
      '</strong></span><span class="chart-track" aria-hidden="true">' +
      '<span class="chart-fill" style="width:' +
      percent +
      '%"></span></span>',
    act,
    key,
    "chart-row " + tone,
  );
}

function overview(f, rs) {
  const incoming = rs.filter((e) => e.kind === "income"),
    outgoing = rs.filter((e) => e.kind === "expense");
  const inc = incomeTotal(incoming),
    spent = total(outgoing),
    max = Math.max(inc, spent);
  let title = "Money in and out",
    body;
  if (cats.includes(f.cat)) {
    title = "Spending by merchant";
    const merchants = aggregates(outgoing, "merchant");
    body = merchants.length
      ? merchants
          .slice(0, 3)
          .map(([name, value]) =>
            barRow(
              name,
              value,
              merchants[0][1],
              "merchant-detail",
              name,
              "outgoing",
              false,
            ),
          )
          .join("") +
        '<p class="chart-foot"><span>' +
        (merchants.length > 3
          ? "Top 3 of " + merchants.length + " merchants"
          : "All matching merchants") +
        "</span><span>Category total <strong>" +
        money(spent) +
        "</strong></span></p>"
      : '<p class="empty">No spending matches these filters.</p>';
  } else {
    const incomeOnly = incomeCats.includes(f.cat);
    if (incomeOnly) title = "Money in";
    body =
      barRow(
        "Recorded income",
        inc,
        max,
        "chart-detail",
        "income",
        "incoming",
        !incoming.length,
      ) +
      (incomeOnly
        ? ""
        : barRow(
            "Recorded spending",
            spent,
            max,
            "chart-detail",
            "expense",
            "outgoing",
            !outgoing.length,
          )) +
      '<p class="chart-foot"><span>Tap a row to see its entries.</span></p>';
  }
  return (
    '<section class="overview" aria-label="' +
    title +
    '"><h2>' +
    title +
    "</h2>" +
    body +
    "</section>"
  );
}

function balanceSheet() {
  const balances = funds();
  return (
    '<details class="balances sheet"><summary>Current balances</summary>' +
    '<p class="meta">Across all dates. Changing dashboard filters does not change these amounts.</p>' +
    accounts
      .map(
        (name, i) =>
          '<div class="statline"><span>' +
          esc(name) +
          (i === 1 ? " · outstanding" : "") +
          "</span><strong>" +
          money(balances[i]) +
          "</strong></div>",
      )
      .join("") +
    "</details>"
  );
}

function dashboard() {
  const f = state.filters,
    rs = matches(f);
  let last = "";
  const rows = rs
    .map((e) => {
      const group =
        last === e.date
          ? ""
          : '<div class="group-head">' + day(e.date) + "</div>";
      last = e.date;
      return group + items([e]);
    })
    .join("");
  const entries =
    '<section class="sheet ledger-entries" aria-label="Confirmed ledger"><div class="between"><h2>All entries <small>(' +
    rs.length +
    ")</small></h2>" +
    b("Explore this view " + icon("arrow"), "startExplore", "", "ghost") +
    "</div>" +
    (rows ||
      '<p class="empty">No entries match this view. Try another period or filter.</p>') +
    "</section>";
  return (
    '<div class="page-head dash-head"><h1>Dashboard</h1><p class="subtitle">Your confirmed entries, at a glance.</p></div>' +
    dashboardToolbar(f) +
    overview(f, rs) +
    '<div class="dashboard-grid">' +
    companion() +
    entries +
    "</div>" +
    balanceSheet() +
    '<div class="saved-link">' +
    b(icon("explore") + " Saved conversations", "go", "explore", "ghost") +
    "</div>"
  );
}
