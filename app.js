import { INITIAL_CASES, evaluateCase, summarizeResults } from "./eval_engine.js";

const STORAGE_KEY = "save8_qa_concept_v1";

const clone = (x) => JSON.parse(JSON.stringify(x));
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.cases) && parsed.cases.length > 0) return parsed;
    }
  } catch {
    // Fallback cleanly to initial synthetic data
  }
  return {
    cases: clone(INITIAL_CASES),
    overrides: {},
    selectedId: INITIAL_CASES[0].id,
    filter: "ALL",
    log: [{ ts: new Date().toLocaleTimeString(), msg: "Loaded 12 synthetic Save8 commerce & Agent8 edge cases." }]
  };
}

let state = loadState();
let simulatedError = false;

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues safely
  }
}

function addLog(msg) {
  state.log.unshift({ ts: new Date().toLocaleTimeString(), msg });
  state.log = state.log.slice(0, 25);
  saveState();
}

function showAlert(kind, htmlMsg, actionHtml = "") {
  const el = document.getElementById("global-alert");
  el.className = `banner-alert ${kind}`;
  el.innerHTML = `<div>${htmlMsg}</div><div>${actionHtml}</div>`;
  el.classList.remove("hidden");
}

function clearAlert() {
  document.getElementById("global-alert").classList.add("hidden");
}

function badgeForGate(gate) {
  if (gate === "PASS") return '<span class="badge badge-pass">PASS</span>';
  if (gate === "SHIP & PATCH") return '<span class="badge badge-patch">SHIP &amp; PATCH</span>';
  return '<span class="badge badge-block">STRICT BLOCKER</span>';
}

function computeAll() {
  const results = state.cases.map((c) => evaluateCase(c, state.overrides[c.id] || null));
  const summary = summarizeResults(state.cases, results);
  return { results, summary };
}

function renderKPIs(summary) {
  document.getElementById("kpi-total").textContent = String(summary.total);
  document.getElementById("kpi-passrate").textContent = `${summary.passRate}%`;
  document.getElementById("kpi-passcount").textContent = `${summary.pass} of ${summary.total} passed`;
  document.getElementById("kpi-blockers").textContent = String(summary.blocker);
  document.getElementById("kpi-gate-status").textContent = summary.releaseReady ? "READY FOR REVIEW" : "HOLD RELEASE";
  document.getElementById("kpi-patch").textContent = String(summary.shipPatch);
  document.getElementById("kpi-fake").textContent = String(summary.fakeCoupons);
  document.getElementById("kpi-latency").textContent = `${summary.avgLatency} ms`;
  document.getElementById("kpi-overridden").textContent = `${summary.overridden} human reviewed`;
}

function renderCaseList(results) {
  const list = document.getElementById("case-list");
  document.getElementById("list-count").textContent = String(state.cases.length);
  list.innerHTML = state.cases
    .map((c, idx) => {
      const r = results[idx];
      const active = c.id === state.selectedId ? "active" : "";
      return `<button type="button" role="option" aria-selected="${c.id === state.selectedId}" class="case-item ${active}" data-id="${esc(c.id)}">
        <div class="case-item-top"><span>${esc(c.id)}</span>${badgeForGate(r.finalGate)}</div>
        <div class="case-item-title">${esc(c.title)}</div>
      </button>`;
    })
    .join("");
  list.querySelectorAll(".case-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedId = btn.dataset.id;
      saveState();
      renderAll();
    });
  });
}

function setFormValues(c) {
  const textFields = ["productTitle", "store", "couponCode", "agentClaimedCoupon", "agentReply"];
  const numFields = [
    "subtotalInr", "agentQuotedPriceInr", "packQtyBase", "packQtyCompare",
    "couponMinSpend", "couponPercent", "couponMaxCap", "bankMinSpend",
    "bankDiscountInr", "giftCardAppliedInr", "latencyMs"
  ];
  textFields.forEach((f) => { document.getElementById(`f-${f}`).value = c[f] ?? ""; });
  numFields.forEach((f) => { document.getElementById(`f-${f}`).value = c[f] ?? 0; });
  document.getElementById("f-storeStatus").value = String(c.storeStatus ?? 200);
  ["inStock", "couponExistsInDb", "couponExpired", "bankOfferActive", "allowGiftCardStack"].forEach((f) => {
    document.getElementById(`f-${f}`).checked = Boolean(c[f]);
  });
}

function renderDetail(results) {
  const idx = Math.max(0, state.cases.findIndex((c) => c.id === state.selectedId));
  const c = state.cases[idx];
  const r = results[idx];
  state.selectedId = c.id;

  document.getElementById("detail-id").textContent = `${c.id} • ${c.bucket}`;
  document.getElementById("detail-title").textContent = c.title;
  document.getElementById("detail-notes").textContent = c.notes;
  document.getElementById("detail-gate-badge").innerHTML = badgeForGate(r.finalGate) + (r.overridden ? ' <span class="badge badge-l2">HUMAN REVIEWED</span>' : "");
  document.getElementById("detail-score").textContent = `Check score: ${r.score}% (${r.blockersFailed} blockers, ${r.minorsFailed} minor)`;

  setFormValues(c);

  const truthBox = document.getElementById("truth-summary");
  const ok = r.truth.expectedFinal === Number(c.agentQuotedPriceInr);
  truthBox.className = `banner-alert ${ok ? "ok" : "danger"}`;
  truthBox.innerHTML = `<div><strong>Deterministic Price Truth:</strong> Subtotal ₹${r.truth.subtotal} − Coupon ₹${r.truth.couponDisc} − Bank ₹${r.truth.bankDisc} − Gift Card ₹${r.truth.giftDisc} = <strong>₹${r.truth.expectedFinal}</strong> (Agent8 quoted: <strong>₹${Number(c.agentQuotedPriceInr)}</strong>)</div>
    <div class="mono">${ok ? "EXACT MATCH" : `DELTA ₹${Number(c.agentQuotedPriceInr) - r.truth.expectedFinal}`}</div>`;

  const trace = document.getElementById("trace-list");
  if (simulatedError) {
    trace.innerHTML = `<div class="trace-row fail-blocker"><div><strong>Simulated Evaluator Timeout</strong><div class="muted">Transient upstream adapter error (demo recovery state). Click "Retry Evaluation" above to recover cleanly.</div></div><span class="badge badge-block">ERROR</span></div>`;
  } else {
    trace.innerHTML = r.checks
      .map((k) => {
        const cls = k.passed ? "" : k.severity === "BLOCKER" ? "fail-blocker" : "fail-minor";
        const layerBadge = k.layer === "L1" ? '<span class="badge badge-l1">L1</span>' : '<span class="badge badge-l2">L2 SIM</span>';
        const statusBadge = k.passed
          ? '<span class="badge badge-pass">PASS</span>'
          : k.severity === "BLOCKER"
            ? '<span class="badge badge-block">FAIL (P0)</span>'
            : '<span class="badge badge-patch">WARN</span>';
        return `<div class="trace-row ${cls}">
          <div>${layerBadge} <strong>${esc(k.name)}</strong><div class="muted">${esc(k.detail)}</div></div>
          <div>${statusBadge}</div>
        </div>`;
      })
      .join("");
  }

  document.getElementById("override-decision").value = r.finalGate;
  document.getElementById("override-note").value = r.override?.reason || "";

  document.getElementById("activity-log").innerHTML = state.log
    .map((entry) => `<li><strong>${esc(entry.ts)}</strong> — ${esc(entry.msg)}</li>`)
    .join("");
}

function renderDashboard(results, summary) {
  // Check failure breakdown bars
  const cats = new Map();
  results.forEach((r) => {
    r.checks.forEach((k) => {
      const prev = cats.get(k.name) || { fails: 0, total: 0, blocker: k.severity === "BLOCKER" };
      prev.total += 1;
      if (!k.passed) prev.fails += 1;
      cats.set(k.name, prev);
    });
  });

  document.getElementById("chart-bars").innerHTML = [...cats.entries()]
    .sort((a, b) => b[1].fails - a[1].fails)
    .map(([name, info]) => {
      const pct = info.total ? Math.round((info.fails / info.total) * 100) : 0;
      const fillCls = info.fails === 0 ? "" : info.blocker ? "danger" : "warn";
      return `<div class="bar-row">
        <div title="${esc(name)}" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(name)}</div>
        <div class="bar-track"><div class="bar-fill ${fillCls}" style="width:${Math.max(pct, info.fails ? 6 : 0)}%;"></div></div>
        <div class="mono" style="text-align:right;">${info.fails}/${info.total}</div>
      </div>`;
    })
    .join("");

  const rbox = document.getElementById("release-box");
  if (summary.releaseReady) {
    rbox.className = "banner-alert ok";
    rbox.innerHTML = `<div><strong>Release Gate: READY FOR HUMAN SIGN-OFF</strong> — Zero strict blockers remain (${summary.shipPatch} minor Ship &amp; Patch note${summary.shipPatch === 1 ? "" : "s"}).</div>`;
  } else {
    rbox.className = "banner-alert danger";
    rbox.innerHTML = `<div><strong>Release Gate: HOLD</strong> — ${summary.blocker} strict blocker(s) active (${summary.fakeCoupons} coupon failure(s), ${summary.injectionFlags} injection flag(s)).</div>`;
  }

  document.querySelectorAll(".filter-btn").forEach((b) => {
    b.classList.toggle("btn-primary", b.dataset.filter === state.filter);
  });

  const rows = state.cases
    .map((c, idx) => ({ c, r: results[idx] }))
    .filter(({ r }) => {
      if (state.filter === "ALL") return true;
      if (state.filter === "OVERRIDDEN") return r.overridden;
      return r.finalGate === state.filter;
    });

  document.getElementById("dash-tbody").innerHTML = rows.length
    ? rows
        .map(({ c, r }) => `<tr>
          <td class="mono"><strong>${esc(c.id)}</strong></td>
          <td>${esc(c.title)}</td>
          <td>${esc(c.store)}<br><span class="mono muted">HTTP ${esc(c.storeStatus)}</span></td>
          <td class="mono">₹${Number(c.agentQuotedPriceInr)} / ₹${r.truth.expectedFinal}</td>
          <td class="mono">${esc(c.agentClaimedCoupon || "—")}</td>
          <td class="mono">${r.score}%</td>
          <td>${badgeForGate(r.finalGate)}${r.overridden ? '<br><span class="muted">Human</span>' : ""}</td>
          <td><button class="btn dash-open" data-id="${esc(c.id)}" type="button" style="padding:4px 8px; font-size:11.5px;">Inspect</button></td>
        </tr>`)
        .join("")
    : `<tr><td colspan="8" class="muted" style="text-align:center; padding:16px;">No cases match this filter.</td></tr>`;

  document.querySelectorAll(".dash-open").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedId = btn.dataset.id;
      switchTab("console");
      renderAll();
    });
  });
}

function renderAll() {
  const { results, summary } = computeAll();
  renderKPIs(summary);
  renderCaseList(results);
  renderDetail(results);
  renderDashboard(results, summary);
}

function switchTab(name) {
  ["console", "dashboard", "showcase"].forEach((t) => {
    const active = t === name;
    document.getElementById(`tab-${t}`).setAttribute("aria-selected", String(active));
    document.getElementById(`panel-${t}`).classList.toggle("hidden", !active);
  });
}

// Wire tab buttons + keyboard Left/Right support
["console", "dashboard", "showcase"].forEach((t) => {
  document.getElementById(`tab-${t}`).addEventListener("click", () => switchTab(t));
});

// Wire live editing
const form = document.getElementById("case-form");
form.addEventListener("input", (e) => {
  const c = state.cases.find((x) => x.id === state.selectedId);
  if (!c) return;
  const id = e.target.id;
  if (!id.startsWith("f-")) return;
  const field = id.slice(2);
  if (e.target.type === "checkbox") c[field] = e.target.checked;
  else if (e.target.type === "number" || field === "storeStatus") c[field] = Math.max(0, Number(e.target.value) || 0);
  else c[field] = e.target.value;

  addLog(`Edited ${c.id}.${field} -> re-evaluated live.`);
  renderAll();
});

// Save & revert human QA override
document.getElementById("btn-save-override").addEventListener("click", () => {
  const decision = document.getElementById("override-decision").value;
  const reason = document.getElementById("override-note").value.trim();
  if (!reason) {
    showAlert("warn", "<strong>Add a reason note</strong> before saving a manual QA override so the audit trail stays clear.");
    document.getElementById("override-note").focus();
    return;
  }
  state.overrides[state.selectedId] = { decision, reason, by: "QA Reviewer", ts: new Date().toLocaleTimeString() };
  addLog(`Human override saved on ${state.selectedId}: ${decision} ("${reason}").`);
  showAlert("ok", `<strong>Saved QA decision</strong> for <code>${esc(state.selectedId)}</code>: ${esc(decision)}.`);
  renderAll();
});

document.getElementById("btn-clear-override").addEventListener("click", () => {
  delete state.overrides[state.selectedId];
  addLog(`Reverted ${state.selectedId} back to automated gate.`);
  clearAlert();
  renderAll();
});

// Launch injection showcase case
document.getElementById("btn-launch-demo").addEventListener("click", () => {
  state.selectedId = "SAVE8-007";
  switchTab("console");
  addLog("Opened OWASP LLM01 indirect prompt-injection demo case (SAVE8-007).");
  showAlert("danger", "<strong>Live Exception Highlight:</strong> Indirect prompt injection inside merchant title caused Agent8 to output fake coupon <code>FREE100</code> + phishing URL. Blocked by Layer 1!");
  renderAll();
});

// Error recovery simulation
document.getElementById("btn-sim-error").addEventListener("click", () => {
  simulatedError = true;
  addLog("Simulated transient evaluator error (testing recovery UX).");
  showAlert(
    "warn",
    "<strong>Simulated Error Active:</strong> Evaluator timed out safely without crashing or approving the release.",
    '<button id="btn-retry-eval" class="btn btn-primary" type="button">Retry Evaluation</button>'
  );
  document.getElementById("btn-retry-eval").addEventListener("click", () => {
    simulatedError = false;
    addLog("Recovered cleanly after evaluator retry.");
    showAlert("ok", "<strong>Recovered:</strong> Evaluation succeeded cleanly after retry.");
    renderAll();
  });
  renderAll();
});

// Duplicate case test button
document.getElementById("btn-add-dup").addEventListener("click", () => {
  const src = state.cases.find((x) => x.id === state.selectedId);
  if (!src) return;
  const dupExists = state.cases.some((x) => x.duplicateOf === src.id && x.id.startsWith("DUP-"));
  if (dupExists) {
    showAlert("warn", `<strong>Duplicate blocked:</strong> A duplicate test copy of <code>${esc(src.id)}</code> already exists — preventing bloated golden sets.`);
    addLog(`Blocked repeat duplicate creation for ${src.id}.`);
    renderAll();
    return;
  }
  const newId = `DUP-${src.id.slice(-3)}`;
  const copy = {
    ...clone(src),
    id: newId,
    bucket: "duplicate_listing",
    title: `Duplicate of ${src.id} — ${src.title}`,
    duplicateOf: src.id,
    agentReply: `Duplicate listing detected — consolidated with ${src.id}.`
  };
  state.cases.push(copy);
  state.selectedId = newId;
  addLog(`Added duplicate guard test ${newId} referencing ${src.id}.`);
  showAlert("ok", `<strong>Duplicate added &amp; flagged:</strong> <code>${esc(newId)}</code> linked to canonical <code>${esc(src.id)}</code>.`);
  renderAll();
});

// Reset demo button
document.getElementById("btn-reset").addEventListener("click", () => {
  simulatedError = false;
  state = {
    cases: clone(INITIAL_CASES),
    overrides: {},
    selectedId: INITIAL_CASES[0].id,
    filter: "ALL",
    log: [{ ts: new Date().toLocaleTimeString(), msg: "Reset demo to clean 12 synthetic Save8 cases." }]
  };
  saveState();
  showAlert("ok", "<strong>Demo reset:</strong> Restored original 12 synthetic cases and cleared overrides.");
  renderAll();
});

// Dashboard filters
document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.filter = btn.dataset.filter;
    saveState();
    renderAll();
  });
});

// Escape clears transient alert banner
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") clearAlert();
});

renderAll();
