/* Liquidity Divergence Lens — vanilla JS, no dependencies.
   Data: ../data/divergence-snapshot.json, ../data/history.jsonl,
   ../data/tickers-<id>.json (all produced by probe.py / collector.py
   from CoinGecko /rwas/{id}/tickers). */

const ASSETS = {
  "nvidia":            { name: "NVIDIA",   ticker: "NVDA",  kind: "Stock" },
  "tesla":             { name: "Tesla",    ticker: "TSLA",  kind: "Stock" },
  "apple":             { name: "Apple",    ticker: "AAPL",  kind: "Stock" },
  "microsoft":         { name: "Microsoft",ticker: "MSFT",  kind: "Stock" },
  "amazon":            { name: "Amazon",   ticker: "AMZN",  kind: "Stock" },
  "alphabet-class-a":  { name: "Alphabet", ticker: "GOOGL", kind: "Stock" },
  "gold":              { name: "Gold",     ticker: "XAU",   kind: "Commodity" },
  "meta-platforms":    { name: "Meta",     ticker: "META",  kind: "Stock" },
};
const SOL_DEX_KEYS = ["raydium", "orca", "meteora", "whirlpool", "phoenix", "lifinity"];
const SOL_DEX_IDS = new Set(["byreal", "pancakeswap-v3-solana"]);
const CEX_IDS = new Set(["binance", "bitget", "lbank", "kraken", "coinbase-exchange", "gdax",
  "bybit", "bybit_spot", "okx", "okex", "gate", "kucoin", "crypto-com-exchange", "crypto_com",
  "bitstamp", "gemini", "bitfinex", "huobi", "mexc", "mxc", "bitmart", "bingx", "bitrue",
  "poloniex", "bigone", "kcex", "blofin_spot", "whitebit", "coinw", "xt", "phemex",
  "tapbit", "bitunix", "ourbit", "hotcoin_global", "digifinex", "deepcoin", "azbit",
  "bitdelta", "bittime", "nami", "niza-global", "orangex", "xbo_com", "zoomex", "valr",
  "btcc", "coinup", "bitazza", "bitbaby-exchange", "bitkan", "pionex", "hibt",
  "deribit_spot", "cex", "nado-spot", "coinstore", "weex", "aivora-exchange", "grovex",
  "bitcastle", "dinari", "ondo_global_markets"]);
/* NYSE full-day closures in the window this project covers. */
const NYSE_HOLIDAYS = new Set(["2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15"]);

/* ---------- formatting ---------- */
const fmtUsd = (v, d = 2) => v == null ? "—" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtVol = v => v == null ? "—" : "$" + (v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? (v / 1e3).toFixed(0) + "K" : v.toFixed(0));
const fmtBps = v => {
  if (v == null) return "—";
  if (Math.abs(v) < 0.05) v = 0;
  return (v > 0 ? "+" : "") + v.toFixed(1) + " bps";
};
const fmtBpsNum = v => {
  if (v == null) return "—";
  if (Math.abs(v) < 0.05) return "0.0";
  return (v > 0 ? "+" : "") + v.toFixed(1);
};
const fmtSpread = v => v == null ? "—" : v.toFixed(3) + "%";
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- divergence score (ours, not a CoinGecko field) ----------
   40 pts premium (full at |25| bps) + 40 pts spread ratio (full at 10x)
   + 20 pts thinness (full when Solana share is under 10%).
   No Solana market at all = 100 (Absent). */
function divergenceScore(r) {
  if (r.sol_vwap == null || (r.solana_dex_tickers || 0) === 0) return { score: 100, band: "Extreme", label: "Absent" };
  const prem = Math.min(Math.abs(r.premium_bps || 0) / 25, 1) * 40;
  const ratio = (r.cex_spread_pct && r.sol_spread_pct) ? r.sol_spread_pct / r.cex_spread_pct : 1;
  const spread = Math.min(Math.max(ratio - 1, 0) / 9, 1) * 40;
  const thin = Math.max(0, 1 - (r.sol_share_pct || 0) / 10) * 20;
  const score = Math.round(prem + spread + thin);
  const band = score < 25 ? "Tight" : score < 50 ? "Widening" : score < 75 ? "Wide" : "Extreme";
  return { score, band, label: band };
}
const pillClass = b => ({ Tight: "pill-tight", Widening: "pill-widening", Wide: "pill-wide", Extreme: "pill-extreme" }[b]);

/* ---------- data loading ---------- */
async function loadJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(path + " -> HTTP " + res.status);
  return res.json();
}
async function loadHistory() {
  const res = await fetch("../data/history.jsonl");
  if (!res.ok) throw new Error("history.jsonl -> HTTP " + res.status);
  const rows = [];
  const seen = new Set();
  for (const line of (await res.text()).split("\n")) {
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch (e) { continue; } // one corrupt line must not kill the app
    const key = r.ts + "|" + r.id;
    if (seen.has(key)) continue; // exact duplicate
    seen.add(key);
    rows.push(r);
  }
  return rows;
}

/* ---------- US market status (NYSE 09:30-16:00 ET, Mon-Fri) ---------- */
function etNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", year: "numeric",
    month: "2-digit", day: "2-digit", hour: "numeric", minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return { weekday: o.weekday, hour: +o.hour, minute: +o.minute,
           dateStr: `${o.year}-${o.month}-${o.day}` };
}
function isTradingDay(dateStr, weekday) {
  return weekday !== "Sat" && weekday !== "Sun" && !NYSE_HOLIDAYS.has(dateStr);
}
function marketIsOpen(now = new Date()) {
  const et = etNow(now);
  if (!isTradingDay(et.dateStr, et.weekday)) return false;
  const mins = et.hour * 60 + et.minute;
  return mins >= 570 && mins < 960;
}
function nextOpenLabel(now = new Date()) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getTime() + i * 86400000);
    const et = etNow(d);
    if (isTradingDay(et.dateStr, et.weekday)) {
      return (i === 0 ? "today" : et.weekday) + " 09:30 ET";
    }
  }
  return "next trading day 09:30 ET";
}
function renderMarketStatus() {
  const el = document.getElementById("market-status");
  if (!el) return;
  el.innerHTML = marketIsOpen()
    ? `<span class="dot open"></span>US market OPEN &middot; closes 16:00 ET`
    : `<span class="dot closed"></span>US market CLOSED &middot; opens ${nextOpenLabel()} <span class="fine">(excl. US holidays)</span>`;
}

/* ---------- findings ---------- */
function renderFindings(rows) {
  const withSol = rows.filter(r => r.sol_spread_pct != null && r.cex_spread_pct);
  const premiums = rows.filter(r => r.premium_bps != null).map(r => r.premium_bps);
  const withShare = rows.filter(r => r.sol_share_pct != null && (r.solana_dex_tickers || 0) > 0);
  const shares = withShare.map(r => r.sol_share_pct);
  const gold = rows.find(r => r.id === "gold");
  const widest = withSol.length ? withSol.reduce((a, b) => b.sol_spread_pct > a.sol_spread_pct ? b : a) : null;
  const topShare = withShare.length ? withShare.reduce((a, b) => b.sol_share_pct > a.sol_share_pct ? b : a) : null;
  const ratio = widest ? widest.sol_spread_pct / widest.cex_spread_pct : null;
  document.getElementById("findings").innerHTML = `
    <div class="cards">
      <div class="card"><div class="label">Widest Solana spread</div>
        <div class="big accent-bad">${widest ? fmtSpread(widest.sol_spread_pct) : "—"}</div>
        <div class="note">${widest ? `${ASSETS[widest.id].name} on Solana vs ${fmtSpread(widest.cex_spread_pct)} on CEX &mdash; <strong>${ratio.toFixed(1)}&times; wider</strong>` : "No Solana spreads in this snapshot."}</div></div>
      <div class="card"><div class="label">Premiums, latest snapshot</div>
        <div class="big">${premiums.length ? `${fmtBpsNum(Math.min(...premiums))} <span class="unit">to</span> ${fmtBpsNum(Math.max(...premiums))} <span class="unit">bps</span>` : "—"}</div>
        <div class="note">From the latest snapshot, taken at the US market close. This is the range to watch widen after hours.</div></div>
      <div class="card"><div class="label">Solana share of volume</div>
        <div class="big">${shares.length ? `${Math.min(...shares).toFixed(1)}&ndash;${Math.max(...shares).toFixed(1)}<span class="unit">%</span>` : "—"}</div>
        <div class="note">${topShare ? `Highest is ${ASSETS[topShare.id].name} at ${topShare.sol_share_pct.toFixed(1)}%. Solana is a thin slice of every asset.` : "No Solana volume in this snapshot."} Gold excluded: it has no Solana market.</div></div>
      <div class="card"><div class="label">Gold on Solana</div>
        <div class="big accent-sol">${gold ? (gold.solana_dex_tickers === 0 ? "0 markets" : gold.solana_dex_tickers + " markets") : "—"}</div>
        <div class="note">${gold ? `XAU has ${fmtVol(gold.total_volume_usd)} of 24h volume and none of it on Solana.` : "No gold row in this snapshot."}</div></div>
    </div>`;
}

/* ---------- overview ---------- */
function renderOverview(rows) {
  const body = document.getElementById("overview-body");
  const scored = rows.map(r => ({ r, s: divergenceScore(r) })).sort((a, b) => b.s.score - a.s.score);
  body.innerHTML = scored.map(({ r, s }) => {
    const a = ASSETS[r.id];
    const premCls = r.premium_bps == null ? "" : r.premium_bps > 0 ? "prem-pos" : "prem-neg";
    const ratio = (r.sol_spread_pct != null && r.cex_spread_pct) ? (r.sol_spread_pct / r.cex_spread_pct).toFixed(1) + "&times;" : "—";
    return `<tr class="clickable" data-id="${r.id}">
      <td><strong>${a.name}</strong> <span class="ticker">${a.ticker} &middot; ${a.kind}</span></td>
      <td class="num">${fmtUsd(r.cex_vwap)}</td>
      <td class="num">${fmtUsd(r.sol_vwap)}</td>
      <td class="num ${premCls}">${fmtBps(r.premium_bps)}</td>
      <td class="num">${r.sol_share_pct != null ? r.sol_share_pct.toFixed(2) + "%" : "—"}</td>
      <td class="num">${fmtSpread(r.cex_spread_pct)}</td>
      <td class="num">${fmtSpread(r.sol_spread_pct)}</td>
      <td class="num">${ratio}</td>
      <td class="num"><span class="pill ${pillClass(s.band)}">${s.score} &middot; ${s.label}</span></td>
    </tr>`;
  }).join("");
  body.querySelectorAll("tr").forEach(tr => tr.addEventListener("click", () => showDetail(tr.dataset.id)));
}

/* ---------- detail ---------- */
function barRow(label, valueText, pct, cls) {
  return `<div class="bar-row"><div class="bar-label"><span>${label}</span><strong>${valueText}</strong></div>
    <div class="bar-track"><div class="bar-fill ${cls}" style="width:${Math.max(1, Math.min(100, pct))}%"></div></div></div>`;
}

function renderDetail(row, tickers, historyRows) {
  const a = ASSETS[row.id];
  const s = divergenceScore(row);
  CURRENT_ROW = row;
  document.getElementById("detail-title").textContent = `${a.name} (${a.ticker}) — divergence ${s.score} · ${s.label}`;
  const maxSpread = Math.max(row.cex_spread_pct || 0, row.sol_spread_pct || 0, 0.01);
  const premScale = 50; // bps shown on the premium bar
  const hasPrem = row.premium_bps != null;
  const premPct = hasPrem ? Math.min(Math.abs(row.premium_bps) / premScale, 1) * 50 : 0;
  const premNote = hasPrem
    ? `<p class="bar-note">Premium <strong class="${row.premium_bps > 0 ? "prem-pos" : "prem-neg"}">${fmtBps(row.premium_bps)}</strong>
      on a &plusmn;${premScale} bps scale. The two prices sit almost on top of each other while the market is open &mdash; the gap lives in the spread, not the price.</p>
      <div class="bar-track" style="margin-top:10px"><div class="bar-fill ${row.premium_bps >= 0 ? "bar-sol" : "bar-cex"}" style="width:${premPct}%;margin-left:${row.premium_bps >= 0 ? "50%" : (50 - premPct) + "%"}"></div></div>
      <p class="bar-note">Premium bar, centred on 0. Positive = you pay more on Solana.</p>`
    : `<p class="bar-note">No Solana price for this asset, so there is no premium to show. Gold has no Solana DEX market at all.</p>`;
  const otherNote = (row.other_volume_usd != null && row.total_volume_usd)
    ? `<p class="bar-note">Other venues (on-chain DEXes outside Solana, not CEX): ${fmtVol(row.other_volume_usd)} &mdash; ${((row.other_volume_usd / row.total_volume_usd) * 100).toFixed(1)}% of volume. They belong to neither side of this comparison.</p>` : "";
  document.getElementById("detail-bars").innerHTML = `
    <div class="bar-card"><h3>Price: CEX vs Solana VWAP</h3>
      ${barRow("CEX VWAP", fmtUsd(row.cex_vwap), 100, "bar-cex")}
      ${barRow("Solana VWAP", fmtUsd(row.sol_vwap), row.sol_vwap && row.cex_vwap ? (row.sol_vwap / row.cex_vwap) * 100 : 0, "bar-sol")}
      ${premNote}
    </div>
    <div class="bar-card"><h3>Spread: what it costs to trade</h3>
      ${barRow("CEX spread", fmtSpread(row.cex_spread_pct), (row.cex_spread_pct || 0) / maxSpread * 100, "bar-cex")}
      ${barRow("Solana spread", fmtSpread(row.sol_spread_pct), (row.sol_spread_pct || 0) / maxSpread * 100, "bar-sol")}
      <p class="bar-note">Solana spread is <strong>${row.sol_spread_pct && row.cex_spread_pct ? (row.sol_spread_pct / row.cex_spread_pct).toFixed(1) + "&times;" : "—"}</strong> the CEX spread.
      Divergence score <strong>${s.score} &middot; ${s.label}</strong> (ours, not a CoinGecko field).</p>
      <p class="bar-note">Solana volume ${fmtVol(row.sol_volume_usd)} of ${fmtVol(row.total_volume_usd)} total &mdash; a ${row.sol_share_pct}% share across ${row.solana_dex_tickers || 0} Solana DEX markets.</p>
      ${otherNote}
    </div>`;

  // per-market tables
  const tk = tickers.tickers || [];
  const usd = tk.filter(t => t.converted_last && t.converted_last.usd != null);
  const sol = usd.filter(t => SOL_DEX_KEYS.some(k => t.market.identifier.includes(k)) || SOL_DEX_IDS.has(t.market.identifier))
    .sort((x, y) => y.converted_volume.usd - x.converted_volume.usd).slice(0, 5);
  const cex = usd.filter(t => CEX_IDS.has(t.market.identifier))
    .sort((x, y) => y.converted_volume.usd - x.converted_volume.usd).slice(0, 5);
  const rowHtml = t => `<tr><td>${esc(t.market.name)}</td><td class="num">${fmtUsd(t.converted_last.usd)}</td><td class="num">${fmtVol(t.converted_volume.usd)}</td><td class="num">${fmtSpread(t.bid_ask_spread_percentage)}</td></tr>`;
  document.getElementById("cex-markets").innerHTML = cex.length ? cex.map(rowHtml).join("") : `<tr><td colspan="4" class="na">No CEX tickers in this snapshot.</td></tr>`;
  document.getElementById("sol-markets").innerHTML = sol.length ? sol.map(rowHtml).join("") : `<tr><td colspan="4" class="na">No Solana DEX market for this asset.</td></tr>`;

  // history charts: premium in ink, Solana spread in the Solana colour.
  const noSol = (row.solana_dex_tickers || 0) === 0;
  const emptyMsg = noSol ? "No Solana market for this asset, so there is no premium or spread series to chart." : null;
  drawLineChart(document.getElementById("chart-premium"), historyRows, "premium_bps", "bps", "#191510", true, emptyMsg);
  drawLineChart(document.getElementById("chart-spread"), historyRows, "sol_spread_pct", "%", "#e2480c", false, emptyMsg);
}

/* ---------- SVG line chart with US-market-closed shading ----------
   NYSE hours 09:30-16:00 ET. In December that is EST (UTC-5): 14:30-21:00 UTC.
   Shaded = market closed. */
/* NYSE holidays (market closed all day). The ET date at noon UTC is the
   ET calendar date for that UTC day, so this key is correct. */
function closedIntervals(t0, t1) {
  const out = [];
  const day = new Date(t0); day.setUTCHours(0, 0, 0, 0);
  while (day.getTime() <= t1) {
    const d = day.getTime(), dow = day.getUTCDay();
    const etDate = new Date(d + 12 * 3600000).toISOString().slice(0, 10);
    if (dow === 0 || dow === 6 || NYSE_HOLIDAYS.has(etDate)) {
      out.push([d, d + 86400000]);
    } else {
      out.push([d, d + 14.5 * 3600000]);
      out.push([d + 21 * 3600000, d + 86400000]);
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return out.map(([a, b]) => [Math.max(a, t0), Math.min(b, t1)]).filter(([a, b]) => b > a);
}

function drawLineChart(el, rows, field, unit, color, showZero, emptyMsg) {
  const pts = rows.filter(r => r[field] != null).map(r => ({ t: new Date(r.ts).getTime(), v: r[field] })).sort((a, b) => a.t - b.t);
  if (pts.length === 0) { el.innerHTML = `<p class="na">${emptyMsg || "No data points yet for this series."}</p>`; return; }
  const W = 1000, H = 260, P = { l: 64, r: 16, t: 16, b: 30 };
  let t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  if (t1 - t0 < 3600000) { const mid = (t0 + t1) / 2; t0 = mid - 1800000; t1 = mid + 1800000; }
  let vs = pts.map(p => p.v);
  let vMin = Math.min(...vs), vMax = Math.max(...vs);
  if (showZero) { vMin = Math.min(vMin, 0); vMax = Math.max(vMax, 0); }
  // Minimum axis range: a nearly flat series (e.g. the Solana spread
  // hovering near 16%) must not print the same label on every gridline.
  if (vMax - vMin < 0.5) { const mid = (vMin + vMax) / 2; vMin = mid - 0.25; vMax = mid + 0.25; }
  const pad = (vMax - vMin) * 0.12; vMin -= pad; vMax += pad;
  // Tick decimals follow the gridline step, so labels stay distinct.
  const step = (vMax - vMin) / 4;
  const dec = step < 0.005 ? 3 : step < 0.05 ? 2 : step < 0.5 ? 1 : 0;
  const fmtTick = v => { let s = v.toFixed(dec); if (s.startsWith("-0") && Number(s) === 0) s = s.slice(1); return s; };
  const X = t => P.l + (t - t0) / (t1 - t0) * (W - P.l - P.r);
  const Y = v => P.t + (1 - (v - vMin) / (vMax - vMin)) * (H - P.t - P.b);
  const fmtT = t => { const d = new Date(t); return `${d.getUTCDate()} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2,"0")}:${String(d.getUTCMinutes()).padStart(2,"0")} UTC`; };
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  for (const [a, b] of closedIntervals(t0, t1)) {
    svg += `<rect class="closed" x="${X(a).toFixed(1)}" y="${P.t}" width="${Math.max(0, X(b) - X(a)).toFixed(1)}" height="${H - P.t - P.b}"/>`;
  }
  for (let i = 0; i <= 4; i++) {
    const v = vMin + (vMax - vMin) * i / 4, y = Y(v);
    svg += `<line class="grid" x1="${P.l}" y1="${y.toFixed(1)}" x2="${W - P.r}" y2="${y.toFixed(1)}"/><text class="tick" x="${P.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${fmtTick(v)} ${unit}</text>`;
  }
  if (showZero && vMin < 0 && vMax > 0) svg += `<line class="axis" x1="${P.l}" y1="${Y(0).toFixed(1)}" x2="${W - P.r}" y2="${Y(0).toFixed(1)}"/>`;
  const d = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1)).join(" ");
  svg += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
  for (const p of pts) svg += `<circle class="dot" cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" stroke="${color}"><title>${fmtT(p.t)}: ${p.v}</title></circle>`;
  svg += `<text class="tick" x="${P.l}" y="${H - 8}">${fmtT(t0)}</text><text class="tick" x="${W - P.r}" y="${H - 8}" text-anchor="end">${fmtT(t1)}</text>`;
  svg += `<text class="tick" x="${W / 2}" y="${H - 8}" text-anchor="middle">${pts.length} snapshot${pts.length === 1 ? "" : "s"} &middot; shaded = US market closed</text></svg>`;
  el.innerHTML = svg;
}

/* ---------- routing ---------- */
let SNAPSHOT = null, HISTORY = null;
async function showDetail(id) {
  if (!ASSETS[id]) return;
  const row = SNAPSHOT.find(r => r.id === id);
  if (!row) return;
  let tickers = { tickers: [] };
  try { tickers = await loadJSON(`../data/tickers-${id}.json`); } catch (e) { /* detail still renders without per-market data */ }
  const hist = HISTORY.filter(r => r.id === id);
  renderDetail(row, tickers, hist);
  // Only reveal the section once it is fully rendered, so a fast
  // capture (or a fast click) never sees empty chart boxes and tables.
  document.getElementById("detail").hidden = false;
  document.getElementById("detail").scrollIntoView();
  if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
}
function selectedId() {
  const q = new URLSearchParams(location.search).get("asset");
  if (q && ASSETS[q]) return q;
  const h = location.hash.replace("#", "");
  return ASSETS[h] ? h : null;
}

/* ---------- share card (1200x675 SVG, downloadable PNG/SVG, copyable post) ---------- */
let CURRENT_ROW = null;
function shareCardText(row) {
  const a = ASSETS[row.id];
  const s = divergenceScore(row);
  const mult = row.sol_spread_pct && row.cex_spread_pct ? (row.sol_spread_pct / row.cex_spread_pct).toFixed(1) : null;
  if (!row.sol_vwap) return `${a.name} (${a.ticker}) has no Solana market at all — ${fmtVol(row.total_volume_usd)} of 24h volume, 0% on Solana. Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens`;
  return `${a.name} (${a.ticker}): same stock, ${mult}× the spread on Solana vs CEX (${fmtSpread(row.sol_spread_pct)} vs ${fmtSpread(row.cex_spread_pct)}). Premium ${fmtBps(row.premium_bps)}, Solana share ${row.sol_share_pct}%. Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens`;
}
function buildShareCardSVG(row) {
  const a = ASSETS[row.id];
  const s = divergenceScore(row);
  const escX = v => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const mult = row.sol_spread_pct && row.cex_spread_pct ? (row.sol_spread_pct / row.cex_spread_pct).toFixed(1) + "×" : "—";
  const big = row.sol_vwap ? mult : "0";
  const bigLabel = row.sol_vwap ? "wider spread on Solana than on CEX" : "Solana markets for this asset";
  const line2 = row.sol_vwap
    ? `${a.name} (${a.ticker}) · Solana spread ${fmtSpread(row.sol_spread_pct)} vs CEX ${fmtSpread(row.cex_spread_pct)} · premium ${fmtBps(row.premium_bps)} · Solana share ${row.sol_share_pct}%`
    : `${a.name} (${a.ticker}) · ${fmtVol(row.total_volume_usd)} of 24h volume — none of it on Solana`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
<rect width="1200" height="675" fill="#f6f1e7"/>
<rect width="1200" height="10" fill="#191510"/>
<text x="64" y="86" font-family="Georgia, serif" font-size="30" font-weight="bold" fill="#191510">Liquidity Divergence Lens</text>
<text x="64" y="118" font-family="Georgia, serif" font-size="19" fill="#6b6257">Tokenized stocks: CEX vs Solana — same asset, different market</text>
<text x="64" y="330" font-family="Georgia, serif" font-size="230" font-weight="bold" fill="#e2480c">${escX(big)}</text>
<text x="64" y="392" font-family="Georgia, serif" font-size="30" fill="#191510">${escX(bigLabel)}</text>
<text x="64" y="440" font-family="Georgia, serif" font-size="21" fill="#6b6257">${escX(line2)}</text>
<rect x="64" y="500" width="260" height="44" fill="#0e5e8a"/><text x="194" y="529" font-family="Georgia, serif" font-size="20" fill="#ffffff" text-anchor="middle">CEX ${escX(fmtSpread(row.cex_spread_pct))} spread</text>
<rect x="348" y="500" width="260" height="44" fill="#e2480c"/><text x="478" y="529" font-family="Georgia, serif" font-size="20" fill="#ffffff" text-anchor="middle">Solana ${escX(fmtSpread(row.sol_spread_pct))} spread</text>
<text x="64" y="620" font-family="Georgia, serif" font-size="18" fill="#6b6257">Divergence score ${s.score} · ${escX(s.label)} · CoinGecko API · github.com/pikyoe/liquidity-divergence-lens</text>
</svg>`;
}
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function shareCardPNG(row) {
  const svg = buildShareCardSVG(row);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = 1200; c.height = 675;
    c.getContext("2d").drawImage(img, 0, 0, 1200, 675);
    c.toBlob(b => { if (b) downloadBlob(b, `divergence-${row.id}-card.png`); }, "image/png");
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
function shareCardSVG(row) {
  downloadBlob(new Blob([buildShareCardSVG(row)], { type: "image/svg+xml" }), `divergence-${row.id}-card.svg`);
}
async function copyText(text, statusEl, okMsg) {
  try { await navigator.clipboard.writeText(text); statusEl.textContent = okMsg; }
  catch (e) { statusEl.textContent = "Copy failed — select the text manually."; }
}
function wireShareButtons() {
  const st = document.getElementById("share-status");
  document.getElementById("share-png").addEventListener("click", () => { if (CURRENT_ROW) { shareCardPNG(CURRENT_ROW); st.textContent = "Card PNG downloading."; } });
  document.getElementById("share-svg").addEventListener("click", () => { if (CURRENT_ROW) { shareCardSVG(CURRENT_ROW); st.textContent = "Card SVG downloading."; } });
  document.getElementById("share-copy").addEventListener("click", () => { if (CURRENT_ROW) copyText(shareCardText(CURRENT_ROW), st, "Post text copied — paste it on X."); });
  document.getElementById("copy-summary").addEventListener("click", () => {
    const rows = SNAPSHOT.filter(r => r.sol_spread_pct != null);
    const widest = rows.length ? rows.reduce((a, b) => b.sol_spread_pct > a.sol_spread_pct ? b : a) : null;
    const txt = widest
      ? `Tokenized stocks on Solana trade at ${widest ? (widest.sol_spread_pct / widest.cex_spread_pct).toFixed(1) : ""}× the CEX spread (${ASSETS[widest.id].name} ${fmtSpread(widest.sol_spread_pct)} vs ${fmtSpread(widest.cex_spread_pct)}), while premiums stay within a few bps when US markets are open. Gold has no Solana market at all. Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens`
      : "Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens";
    copyText(txt, document.getElementById("summary-status"), "Headline summary copied.");
  });
}

function renderMarketStatus() {
  const el = document.getElementById("market-status");
  if (!el) return;
  const now = new Date();
  const et = new Date(now.getTime() - 5 * 3600000); // EST (UTC-5) in December
  const dow = et.getUTCDay();
  const mins = et.getUTCHours() * 60 + et.getUTCMinutes();
  const etDate = et.toISOString().slice(0, 10);
  const open = dow !== 0 && dow !== 6 && !NYSE_HOLIDAYS.has(etDate) && mins >= 570 && mins < 960;
  const hh = String(et.getUTCHours()).padStart(2, "0"), mm = String(et.getUTCMinutes()).padStart(2, "0");
  el.innerHTML = open
    ? `<span class="dot dot-open"></span> US market open &middot; ${hh}:${mm} ET`
    : `<span class="dot dot-closed"></span> US market closed &middot; ${hh}:${mm} ET`;
}

/* ---------- boot ---------- */
(async function () {
  try {
    SNAPSHOT = await loadJSON("../data/divergence-snapshot.json");
    HISTORY = await loadHistory();
  } catch (e) {
    document.getElementById("overview-body").innerHTML =
      `<tr><td colspan="9"><div class="error">Could not load the data files (${esc(e.message)}).
      Serve this repository over HTTP, for example <code>python3 -m http.server</code> from the repo root,
      then open <code>app/</code>. The data lives in <code>data/</code> next to this app.</div></td></tr>`;
    return;
  }
  const ts = SNAPSHOT[0] && SNAPSHOT[0].ts ? new Date(SNAPSHOT[0].ts) : null;
  if (ts) {
    const wib = new Date(ts.getTime() + 7 * 3600000);
    document.getElementById("snap-ts").textContent =
      ts.toISOString().replace("T", " ").slice(0, 19) + " UTC (" + wib.toISOString().slice(11, 16) + " WIB)";
    const mins = Math.max(0, Math.round((Date.now() - ts.getTime()) / 60000));
    document.getElementById("snap-age").textContent = "· " + (mins < 1 ? "just now" : mins < 60 ? mins + " min ago" : Math.floor(mins / 60) + " h " + (mins % 60) + " min ago");
  }
  renderFindings(SNAPSHOT);
  renderOverview(SNAPSHOT);
  renderMarketStatus();
  setInterval(renderMarketStatus, 60000);
  wireShareButtons();
  document.getElementById("back-link").addEventListener("click", ev => {
    ev.preventDefault();
    document.getElementById("detail").hidden = true;
    history.replaceState(null, "", location.pathname + location.search);
    document.getElementById("overview").scrollIntoView();
  });
  const sel = selectedId();
  if (sel) showDetail(sel);
})();
