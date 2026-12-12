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
/* Venue lists: default copies of the Python lists in rwa_common.py.
   At boot they are replaced by the lists the snapshot file carries
   (divergence-snapshot.json "venues") — single source of truth. If the
   snapshot has no venue config (old file), the defaults below apply. */
let SOL_DEX_KEYS = ["raydium", "orca", "meteora", "whirlpool", "phoenix", "lifinity"];
let SOL_DEX_IDS = new Set(["byreal", "pancakeswap-v3-solana"]);
let CEX_IDS = new Set(["binance", "bitget", "lbank", "kraken", "coinbase-exchange", "gdax",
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
/* NYSE early closes (13:00 ET, i.e. 18:00 UTC in EST) in the window. */
const NYSE_EARLY_CLOSE = new Set(["2026-11-27", "2026-12-24"]);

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
   No Solana market at all = NOT SCORED (score null, "No market"): an
   absent market is not the most divergent market, so Gold never ranks
   #1. The thresholds are justified in the methodology section. */
function divergenceScore(r) {
  if (r.sol_vwap == null || (r.solana_dex_tickers || 0) === 0) return { score: null, band: null, label: "No market", comp: null };
  const prem = Math.min(Math.abs(r.premium_bps || 0) / 25, 1) * 40;
  const ratio = (r.cex_spread_pct && r.sol_spread_pct) ? r.sol_spread_pct / r.cex_spread_pct : 1;
  const spread = Math.min(Math.max(ratio - 1, 0) / 9, 1) * 40;
  const thin = Math.max(0, 1 - (r.sol_share_pct || 0) / 10) * 20;
  const score = Math.round(prem + spread + thin);
  const band = score < 25 ? "Tight" : score < 50 ? "Widening" : score < 75 ? "Wide" : "Extreme";
  return { score, band, label: band, comp: { prem, spread, thin } };
}
/* One-line caption of the REAL score formula (weights, caps, inputs).
   Never the invented 40/35/25 split — the real weights are 40/40/20. */
const SCORE_FORMULA = "Score = premium (max 40, full at |25| bps) + spread ratio (max 40, full at 10\u00d7) + thinness (max 20, full when Solana share < 10%).";
/* Tiny stacked segment bar for a score display: the three real components,
   widths on the shared 0–100 scale so the segments stack to the score.
   Component values live in the title attribute (hover/tap). An asset
   with no Solana market is not scored, so it has no bar. */
function scoreSegBar(s, large) {
  if (!s.comp) return "";
  const { prem, spread, thin } = s.comp;
  const t = `Premium ${prem.toFixed(1)}/40 \u00b7 Spread ratio ${spread.toFixed(1)}/40 \u00b7 Thinness ${thin.toFixed(1)}/20`;
  return `<span class="score-seg${large ? " score-seg-lg" : ""}" title="${t}"><span class="seg seg-prem" style="width:${prem.toFixed(1)}%"></span><span class="seg seg-spread" style="width:${spread.toFixed(1)}%"></span><span class="seg seg-thin" style="width:${thin.toFixed(1)}%"></span></span>`;
}
function scoreCompLegend(s) {
  if (!s.comp) return "";
  const { prem, spread, thin } = s.comp;
  return `<p class="seg-legend">Premium ${prem.toFixed(1)}/40 &middot; Spread ratio ${spread.toFixed(1)}/40 &middot; Thinness ${thin.toFixed(1)}/20</p>`;
}
/* ---------- effective trade cost (ours, from the shipped snapshot only) ----------
   CEX mid = cex_vwap. Solana executable price = CEX mid adjusted by the
   premium in bps plus half the Solana spread — what a buyer effectively pays
   to cross the spread on Solana. The gap in bps is premium + 50 x Solana
   spread %. No orderbook depth exists in the feed, so this is not a
   slippage estimate. */
function execPrice(r) {
  if (r.cex_vwap == null || r.premium_bps == null || r.sol_spread_pct == null) return null;
  const cexMid = r.cex_vwap;
  const solExec = cexMid * (1 + r.premium_bps / 10000 + r.sol_spread_pct / 200);
  const gapBps = (solExec - cexMid) / cexMid * 10000;
  return { cexMid, solExec, gapBps };
}
function dumbbellSVG(r, large) {
  const ex = execPrice(r);
  if (!ex) return `<span class="na">&mdash;</span>`;
  const W = large ? 900 : 170, H = large ? 96 : 40;
  const lo = Math.min(ex.cexMid, ex.solExec), hi = Math.max(ex.cexMid, ex.solExec);
  let span = hi - lo;
  if (span <= 0) span = Math.max(lo * 0.001, 0.01);
  const padL = large ? 72 : 6, padR = large ? 72 : 6;
  const viewLo = lo - span * 0.25, viewSpan = span * 1.5;
  const X = v => padL + (v - viewLo) / viewSpan * (W - padL - padR);
  const xCex = X(ex.cexMid), xSol = X(ex.solExec);
  const gapCol = "#0f2b27"; // neutral ink: the gap's sign is direction, not a venue
  const midX = (xCex + xSol) / 2;
  const gapY = large ? 24 : 11, barY = large ? 50 : 25;
  const dotR = large ? 8 : 4.5, strokeW = large ? 6 : 4;
  const gapFs = large ? 19 : 11;
  let svg = `<svg class="dumbbell" viewBox="0 0 ${W} ${H}" role="img"><title>CEX mid ${fmtUsd(ex.cexMid)}, Solana executable ${fmtUsd(ex.solExec)}, effective gap ${fmtBps(ex.gapBps)}</title>`;
  svg += `<text class="db-gap" x="${midX.toFixed(1)}" y="${gapY}" text-anchor="middle" font-size="${gapFs}" fill="${gapCol}">${esc(fmtBps(ex.gapBps))}</text>`;
  svg += `<line x1="${xCex.toFixed(1)}" y1="${barY}" x2="${xSol.toFixed(1)}" y2="${barY}" stroke="#0f2b27" stroke-width="${strokeW}"/>`;
  svg += `<circle cx="${xCex.toFixed(1)}" cy="${barY}" r="${dotR}" fill="#0e5e8a" stroke="#f4f1e5" stroke-width="1.5"/>`;
  svg += `<circle cx="${xSol.toFixed(1)}" cy="${barY}" r="${dotR}" fill="#e2480c" stroke="#f4f1e5" stroke-width="1.5"/>`;
  if (large) {
    const lab = (x, txt, col) => {
      const lx = Math.max(56, Math.min(W - 56, x));
      return `<text class="db-price" x="${lx.toFixed(1)}" y="${barY + 30}" text-anchor="middle" font-size="14" fill="${col}">${esc(txt)}</text>`;
    };
    svg += lab(xCex, `CEX ${fmtUsd(ex.cexMid)}`, "#0e5e8a");
    svg += lab(xSol, `Solana exec ${fmtUsd(ex.solExec)}`, "#b8380a"); // deepened vermilion: 14px text, #e2480c is only 3.59:1 on paper
  }
  return svg + `</svg>`;
}

/* ---------- volume-split donut (ours, from the shipped snapshot) ----------
   Ring of TOTAL 24h volume: CEX (steel blue), Solana (vermilion) and other
   venues (neutral warm gray). Three segments, not two: sol_share_pct is
   Solana volume / total volume, and the "other" venues are a real third
   slice (up to ~79% for META) — a CEX+Solana-only ring would inflate the
   Solana slice (META would read 20% instead of its true 4.2%). The centre
   number is the true Solana share of total 24h volume, echoing panel 03 of
   the "Capital in motion" reference — its numbers are fake, ours are not.
   Gold has no Solana market: its ring is CEX + other, centre 0%. */
function volumeDonutSVG(row) {
  const cex = row.cex_volume_usd || 0, sol = row.sol_volume_usd || 0;
  const other = row.other_volume_usd || 0;
  const total = row.total_volume_usd || (cex + sol + other);
  if (total <= 0) return `<p class="na">No 24h volume in this snapshot.</p>`;
  const share = row.sol_share_pct != null ? row.sol_share_pct : sol / total * 100;
  const noSol = (row.solana_dex_tickers || 0) === 0 || sol <= 0;
  const segs = [
    { label: "Centralized exchanges", v: cex, col: "#0e5e8a" },
    { label: "Solana DEXes", v: sol, col: "#e2480c" },
    { label: "Other venues", v: other, col: "#c9c0a8" },
  ].filter(s => s.v > 0);
  const R = 75, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = segs.map(s => {
    const frac = s.v / total, len = frac * C;
    const el = `<circle class="donut-seg" cx="100" cy="100" r="${R}" fill="none" stroke="${s.col}" stroke-width="26" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 100 100)"><title>${s.label}: ${fmtVol(s.v)} — ${(frac * 100).toFixed(1)}% of 24h volume</title></circle>`;
    off += len;
    return el;
  }).join("");
  const a = ASSETS[row.id];
  const aria = `${a.name}: ${fmtVol(cex)} CEX (${(cex / total * 100).toFixed(1)}%), ${fmtVol(sol)} Solana (${(sol / total * 100).toFixed(1)}%), ${fmtVol(other)} other venues (${(other / total * 100).toFixed(1)}%) of ${fmtVol(total)} total 24h volume.`;
  const cap1 = noSol ? "on Solana" : "of 24h volume";
  const cap2 = noSol ? "no market" : "on Solana";
  return `<svg class="donut-svg" viewBox="0 0 200 200" role="img" aria-label="${esc(aria)}"><title>${esc(aria)}</title>${arcs}
    <text class="donut-num" x="100" y="96" text-anchor="middle">${share.toFixed(1)}%</text>
    <text class="donut-cap" x="100" y="116" text-anchor="middle">${cap1}</text>
    <text class="donut-cap" x="100" y="130" text-anchor="middle">${cap2}</text></svg>`;
}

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

/* ---------- findings: rule-topped panels, big number + small chart ---------- */
function miniBars(rows) {
  // Two horizontal bars: [label, value, max, css class, formatted value]
  return rows.map(([lab, v, max, cls, txt]) => {
    const w = max > 0 ? Math.max(v > 0 ? 2 : 0, v / max * 100) : 0;
    return `<div class="mb-row"><span class="mb-lab">${lab}</span><div class="mb-track"><div class="mb-fill ${cls}" style="width:${w.toFixed(1)}%"></div></div><span class="mb-val">${txt}</span></div>`;
  }).join("");
}
function premiumRangeBar(minB, maxB) {
  // Diverging bar on a +/-50 bps scale, centred on 0. Blue left, vermilion right.
  const lo = Math.max(-50, minB), hi = Math.min(50, maxB);
  const negW = Math.max(0, (0 - lo) / 100 * 100);
  const posW = Math.max(0, hi / 100 * 100);
  return `<div class="range-bar"><div class="rb-track">
    <div class="rb-neg" style="left:${(50 - negW).toFixed(1)}%;width:${negW.toFixed(1)}%"></div>
    <div class="rb-pos" style="left:50%;width:${posW.toFixed(1)}%"></div>
    <div class="rb-zero"></div></div>
    <div class="rb-labels"><span>-50</span><span>0</span><span>+50 bps</span></div></div>`;
}
function shareBars(rows) {
  // Eight tiny vertical bars: Solana share of volume per asset, snapshot order.
  const max = Math.max(...rows.map(r => r.sol_share_pct || 0), 0.01);
  return `<div class="share-bars">` + rows.map(r => {
    const h = (r.sol_share_pct || 0) / max * 100;
    return `<div class="sb" title="${ASSETS[r.id].name}: ${(r.sol_share_pct || 0).toFixed(2)}% of volume on Solana"><div class="sb-fill" style="height:${h.toFixed(1)}%"></div><span class="sb-lab">${ASSETS[r.id].ticker}</span></div>`;
  }).join("") + `</div>`;
}
/* Pre-written post text per finding panel, computed from the snapshot.
   Every text leads with the number, never with the project name.
   ctx carries the values renderFindings already computed. */
function findingPostText(i, ctx) {
  const suffix = "Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens";
  if (i === 0) { // widest Solana spread
    const w = ctx.widest;
    if (!w) return `No Solana spreads in this snapshot. ${suffix}`;
    const ratio = (w.sol_spread_pct / w.cex_spread_pct).toFixed(1);
    return `${fmtSpread(w.sol_spread_pct)} — ${ASSETS[w.id].name} (${ASSETS[w.id].ticker}) spread on Solana vs ${fmtSpread(w.cex_spread_pct)} on CEX: ${ratio}× wider. Tokenized stocks on Solana trade at up to ${ratio}× the CEX spread. ${suffix}`;
  }
  if (i === 1) { // premium range
    if (ctx.premMin == null) return `No premiums in this snapshot. ${suffix}`;
    return `${fmtBpsNum(ctx.premMin)} to ${fmtBpsNum(ctx.premMax)} bps — tokenized-stock premiums vs CEX stay within a few bps while US markets are open. The gap lives in the spread, not the price. ${suffix}`;
  }
  if (i === 2) { // Solana share of volume
    if (!ctx.topShare) return `No Solana volume in this snapshot. ${suffix}`;
    return `${ctx.shareMin.toFixed(1)}–${ctx.shareMax.toFixed(1)}% — Solana's share of tokenized-stock volume; highest is ${ASSETS[ctx.topShare.id].name} at ${ctx.topShare.sol_share_pct.toFixed(1)}%. ${suffix}`;
  }
  // gold
  const g = ctx.gold;
  if (!g) return `No gold row in this snapshot. ${suffix}`;
  return `0 markets — Gold (XAU) has no Solana market: ${fmtVol(g.total_volume_usd)} of 24h volume, none of it on Solana. ${suffix}`;
}
function renderFindings(rows) {
  const withSol = rows.filter(r => r.sol_spread_pct != null && r.cex_spread_pct);
  const premiums = rows.filter(r => r.premium_bps != null).map(r => r.premium_bps);
  const withShare = rows.filter(r => r.sol_share_pct != null && (r.solana_dex_tickers || 0) > 0);
  const shares = withShare.map(r => r.sol_share_pct);
  const gold = rows.find(r => r.id === "gold");
  const widest = withSol.length ? withSol.reduce((a, b) => b.sol_spread_pct > a.sol_spread_pct ? b : a) : null;
  const topShare = withShare.length ? withShare.reduce((a, b) => b.sol_share_pct > a.sol_share_pct ? b : a) : null;
  const ratio = widest ? widest.sol_spread_pct / widest.cex_spread_pct : null;
  const premMin = premiums.length ? Math.min(...premiums) : null;
  const premMax = premiums.length ? Math.max(...premiums) : null;
  document.getElementById("findings").innerHTML = `
    <div class="cards">
      <div class="card"><div class="label">01 / Spread</div>
        <div class="panel-title">Widest Solana spread</div>
        <div class="big accent-sol">${widest ? fmtSpread(widest.sol_spread_pct) : "—"}</div>
        <div class="note">${widest ? `${ASSETS[widest.id].name} on Solana vs ${fmtSpread(widest.cex_spread_pct)} on CEX &mdash; <strong>${ratio.toFixed(1)}&times; wider</strong>` : "No Solana spreads in this snapshot."}</div>
        <div class="panel-viz">${widest ? miniBars([
          ["CEX", widest.cex_spread_pct, widest.sol_spread_pct, "mb-cex", fmtSpread(widest.cex_spread_pct)],
          ["SOL", widest.sol_spread_pct, widest.sol_spread_pct, "mb-sol", fmtSpread(widest.sol_spread_pct)],
        ]) : ""}</div>
        <p class="panel-copy"><button class="btn btn-small copy-finding" data-panel="0">Copy insight card</button> <span class="share-status" data-status="0" role="status"></span></p></div>
      <div class="card"><div class="label">02 / Premium</div>
        <div class="panel-title">Premiums, latest snapshot</div>
        <div class="big big-sm">${premiums.length ? `${fmtBpsNum(premMin)} <span class="unit">to</span> ${fmtBpsNum(premMax)} <span class="unit">bps</span>` : "—"}</div>
        <div class="note">From the latest snapshot, taken at the US market close. This is the range to watch widen after hours.</div>
        <div class="panel-viz">${premiums.length ? premiumRangeBar(premMin, premMax) : ""}</div>
        <p class="panel-copy"><button class="btn btn-small copy-finding" data-panel="1">Copy insight card</button> <span class="share-status" data-status="1" role="status"></span></p></div>
      <div class="card"><div class="label">03 / Volume</div>
        <div class="panel-title">Solana share of volume</div>
        <div class="big">${shares.length ? `${Math.min(...shares).toFixed(1)}&ndash;${Math.max(...shares).toFixed(1)}<span class="unit">%</span>` : "—"}</div>
        <div class="note">${topShare ? `Highest is ${ASSETS[topShare.id].name} at ${topShare.sol_share_pct.toFixed(1)}%. Solana is a thin slice of every asset.` : "No Solana volume in this snapshot."} Gold excluded: it has no Solana market.</div>
        <div class="panel-viz">${shareBars(rows)}</div>
        <p class="panel-copy"><button class="btn btn-small copy-finding" data-panel="2">Copy insight card</button> <span class="share-status" data-status="2" role="status"></span></p></div>
      <div class="card"><div class="label">04 / Gold</div>
        <div class="panel-title">Gold on Solana</div>
        <div class="big accent-sol">${gold ? (gold.solana_dex_tickers === 0 ? "0 markets" : gold.solana_dex_tickers + " markets") : "—"}</div>
        <div class="note">${gold ? `XAU has ${fmtVol(gold.total_volume_usd)} of 24h volume and none of it on Solana.` : "No gold row in this snapshot."}</div>
        <div class="panel-viz">${gold ? miniBars([
          ["CEX", gold.cex_volume_usd || 0, gold.total_volume_usd || 1, "mb-cex", fmtVol(gold.cex_volume_usd)],
          ["SOL", gold.sol_volume_usd || 0, gold.total_volume_usd || 1, "mb-sol", fmtVol(gold.sol_volume_usd)],
        ]) : ""}</div>
        <p class="panel-copy"><button class="btn btn-small copy-finding" data-panel="3">Copy insight card</button> <span class="share-status" data-status="3" role="status"></span></p></div>
    </div>`;
  const ctx = { widest, premMin, premMax, topShare, shareMin: shares.length ? Math.min(...shares) : null, shareMax: shares.length ? Math.max(...shares) : null, gold };
  document.querySelectorAll("#findings .copy-finding").forEach(btn => {
    btn.addEventListener("click", () => {
      const st = document.querySelector(`#findings [data-status="${btn.dataset.panel}"]`);
      copyText(findingPostText(Number(btn.dataset.panel), ctx), st, "Copied — paste it on X.");
    });
  });
}

/* ---------- overview ---------- */
/* Tiny premium-history sparkline per row, from the collector series.
   4 snapshots so far: a 3-segment line, enough to show the direction.
   Gold has no premium series, so it shows a dash. */
function premiumSparkline(id) {
  const pts = (HISTORY || []).filter(r => r.id === id && r.premium_bps != null)
    .map(r => ({ t: new Date(r.ts).getTime(), v: r.premium_bps })).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return `<span class="na">&mdash;</span>`;
  const W = 84, H = 28, P = 3;
  let vMin = Math.min(...pts.map(p => p.v)), vMax = Math.max(...pts.map(p => p.v));
  if (vMax - vMin < 0.5) { const m = (vMin + vMax) / 2; vMin = m - 0.25; vMax = m + 0.25; }
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const X = t => P + (t1 > t0 ? (t - t0) / (t1 - t0) : 0.5) * (W - 2 * P);
  const Y = v => P + (1 - (v - vMin) / (vMax - vMin)) * (H - 2 * P);
  const d = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1)).join(" ");
  const last = pts[pts.length - 1];
  const col = "#0f2b27"; // neutral ink: the trend's direction is not a venue
  return `<svg class="spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"><title>Premium history: ${pts.map(p => p.v.toFixed(1)).join(" → ")} bps</title><path d="${d}" fill="none" stroke="${col}" stroke-width="1.8"/><circle cx="${X(last.t).toFixed(1)}" cy="${Y(last.v).toFixed(1)}" r="2.6" fill="${col}"/></svg>`;
}
function renderOverview(rows) {
  const body = document.getElementById("overview-body");
  // Unscored assets (no Solana market) sort last, never #1.
  const scored = rows.map(r => ({ r, s: divergenceScore(r) })).sort((a, b) => (b.s.score ?? -1) - (a.s.score ?? -1));
  body.innerHTML = scored.map(({ r, s }, i) => {
    const a = ASSETS[r.id];
    const premCls = r.premium_bps == null ? "" : r.premium_bps > 0 ? "prem-pos" : "prem-neg";
    const ratio = (r.sol_spread_pct != null && r.cex_spread_pct) ? (r.sol_spread_pct / r.cex_spread_pct).toFixed(1) + "&times;" : "—";
    const scoreCell = s.score == null
      ? `<span class="score-cell"><span class="score-text" title="No Solana market — not scored">&mdash; &middot; No market</span></span>`
      : `<span class="score-cell"><span class="score-bar"><span class="score-track"><span class="score-fill score-fill-${s.band.toLowerCase()}" style="width:${s.score}%"></span><span class="score-tick" title="50 · actionable"></span></span><span class="score-text">${s.score} &middot; ${s.label}</span></span>${scoreSegBar(s)}</span>`;
    return `<tr class="clickable${i === 0 ? " top-row" : ""}" data-id="${r.id}">
      <td><strong>${a.name}</strong> <span class="ticker">${a.ticker} &middot; ${a.kind}</span></td>
      <td class="num">${fmtUsd(r.cex_vwap)}</td>
      <td class="num">${fmtUsd(r.sol_vwap)}</td>
      <td class="num ${premCls}">${fmtBps(r.premium_bps)}</td>
      <td class="num">${premiumSparkline(r.id)}</td>
      <td class="num dumbbell-cell">${dumbbellSVG(r, false)}</td>
      <td class="num">${r.sol_share_pct != null ? r.sol_share_pct.toFixed(2) + "%" : "—"}</td>
      <td class="num">${fmtSpread(r.cex_spread_pct)}</td>
      <td class="num">${fmtSpread(r.sol_spread_pct)}</td>
      <td class="num">${ratio}</td>
      <td class="num">${scoreCell}</td>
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
  document.getElementById("detail-title").textContent = `${a.name} (${a.ticker}) — divergence ${s.score == null ? "—" : s.score} · ${s.label}`;
  const maxSpread = Math.max(row.cex_spread_pct || 0, row.sol_spread_pct || 0, 0.01);
  const premScale = 50; // bps shown on the premium bar
  const hasPrem = row.premium_bps != null;
  const premPct = hasPrem ? Math.min(Math.abs(row.premium_bps) / premScale, 1) * 50 : 0;
  const premNote = hasPrem
    ? `<p class="bar-note">Premium <strong class="${row.premium_bps > 0 ? "prem-pos" : "prem-neg"}">${fmtBps(row.premium_bps)}</strong>
      on a &plusmn;${premScale} bps scale. The two prices sit almost on top of each other while the market is open &mdash; the gap lives in the spread, not the price.</p>
      <div class="bar-track" style="margin-top:10px"><div class="bar-fill bar-neutral" style="width:${premPct}%;margin-left:${row.premium_bps >= 0 ? "50%" : (50 - premPct) + "%"}"></div></div>
      <p class="bar-note">Premium bar, centred on 0. Positive = you pay more on Solana.</p>`
    : `<p class="bar-note">No Solana price for this asset, so there is no premium to show. Gold has no Solana DEX market at all.</p>`;
  const otherNote = (row.other_volume_usd != null && row.total_volume_usd)
    ? `<p class="bar-note">Other venues (on-chain DEXes outside Solana, not CEX): ${fmtVol(row.other_volume_usd)} &mdash; ${((row.other_volume_usd / row.total_volume_usd) * 100).toFixed(1)}% of volume. They belong to neither side of this comparison.</p>` : "";
  const ex = execPrice(row);
  const dumbbellCard = ex
    ? `<div class="bar-card dumbbell-card"><h3>Effective trade cost &mdash; what you actually pay</h3>
      ${dumbbellSVG(row, true)}
      <p class="bar-note">CEX mid <strong>${fmtUsd(ex.cexMid)}</strong> &middot; Solana executable <strong>${fmtUsd(ex.solExec)}</strong> &middot; effective gap <strong class="${ex.gapBps >= 0 ? "prem-pos" : "prem-neg"}">${fmtBps(ex.gapBps)}</strong>. The executable price is the CEX mid adjusted by the premium plus half the Solana spread &mdash; the cost of crossing the spread, not a quote. Formula in <a href="#method">How the numbers are made</a>.</p></div>`
    : `<div class="bar-card dumbbell-card"><h3>Effective trade cost</h3><p class="bar-note">No Solana market for this asset, so there is no executable price to show.</p></div>`;
  const ratioD = (row.sol_spread_pct && row.cex_spread_pct) ? (row.sol_spread_pct / row.cex_spread_pct) : null;
  const gaugeNote = row.sol_vwap
    ? `${a.name}: Solana spread is <strong>${ratioD.toFixed(1)}&times; wider than CEX</strong> &mdash; the gap lives in the spread, not the price. Scores at or above 50 are actionable.`
    : `${a.name} is not scored &mdash; it has no Solana market at all. Scores at or above 50 are actionable.`;
  const gaugeCard = `<div class="bar-card gauge-card"><h3>Divergence gauge</h3>
    <div class="gauge"><div class="gauge-track"><div class="score-fill score-fill-${(s.band || "na").toLowerCase()}" style="width:${s.score ?? 0}%"></div><div class="gauge-tick"></div></div>
    <div class="gauge-labels"><span>0</span><span>50 &middot; actionable</span><span>100</span></div></div>
    ${scoreSegBar(s, true)}
    ${scoreCompLegend(s)}
    <p class="bar-note">${SCORE_FORMULA}${s.comp ? "" : " An asset with no Solana market at all is not scored."}</p>
    <p class="bar-note"><strong>${s.score == null ? "&mdash;" : s.score} &middot; ${s.label}</strong> &mdash; ${gaugeNote}</p></div>`;
  document.getElementById("detail-bars").innerHTML = `
    ${dumbbellCard}
    ${gaugeCard}
    <div class="bar-card"><h3>Price: CEX vs Solana VWAP</h3>
      ${barRow("CEX VWAP", fmtUsd(row.cex_vwap), 100, "bar-cex")}
      ${barRow("Solana VWAP", fmtUsd(row.sol_vwap), row.sol_vwap && row.cex_vwap ? (row.sol_vwap / row.cex_vwap) * 100 : 0, "bar-sol")}
      ${premNote}
    </div>
    <div class="bar-card"><h3>Spread: what it costs to trade</h3>
      ${barRow("CEX spread", fmtSpread(row.cex_spread_pct), (row.cex_spread_pct || 0) / maxSpread * 100, "bar-cex")}
      ${barRow("Solana spread", fmtSpread(row.sol_spread_pct), (row.sol_spread_pct || 0) / maxSpread * 100, "bar-sol")}
      <p class="bar-note">Solana spread is <strong>${row.sol_spread_pct && row.cex_spread_pct ? (row.sol_spread_pct / row.cex_spread_pct).toFixed(1) + "&times;" : "—"}</strong> the CEX spread.
      Divergence score <strong>${s.score == null ? "&mdash;" : s.score} &middot; ${s.label}</strong> (ours, not a CoinGecko field).</p>
      <p class="bar-note">Solana volume ${fmtVol(row.sol_volume_usd)} of ${fmtVol(row.total_volume_usd)} total &mdash; a ${row.sol_share_pct}% share across ${row.solana_dex_tickers || 0} Solana DEX markets.</p>
      ${otherNote}
    </div>
    ${(() => {
      const cex = row.cex_volume_usd || 0, sol = row.sol_volume_usd || 0;
      const other = row.other_volume_usd || 0;
      const total = row.total_volume_usd || (cex + sol + other);
      if (total <= 0) return "";
      const noSol = (row.solana_dex_tickers || 0) === 0 || sol <= 0;
      const legRow = (label, v, col) => `<div class="donut-leg-row"><span class="donut-swatch" style="background:${col}"></span><span class="donut-leg-name">${label}</span><span class="donut-leg-vol">${fmtVol(v)}</span><span class="donut-leg-pct">${(v / total * 100).toFixed(1)}%</span></div>`;
      return `<div class="bar-card donut-card"><h3>24h volume split</h3>
        <div class="donut-wrap">${volumeDonutSVG(row)}
          <div class="donut-legend">
            ${legRow("Centralized exchanges", cex, "#0e5e8a")}
            ${legRow("Solana DEXes", sol, "#e2480c")}
            ${legRow("Other venues", other, "#c9c0a8")}
            <p class="bar-note">Other venues are on-chain DEXes outside Solana &mdash; neither CEX nor Solana.${noSol ? ` ${a.name} has no Solana market at all, so its Solana slice is 0%.` : ""}</p>
          </div></div></div>`;
    })()}`;

  // per-market tables: same stale/anomaly filter as the Python side, so
  // a flagged quote never shows up as a tradable market here either.
  const tk = tickers.tickers || [];
  const usd = tk.filter(t => t.converted_last && t.converted_last.usd != null && !t.is_stale && !t.is_anomaly);
  const sol = usd.filter(t => SOL_DEX_KEYS.some(k => t.market.identifier.includes(k)) || SOL_DEX_IDS.has(t.market.identifier))
    .sort((x, y) => y.converted_volume.usd - x.converted_volume.usd).slice(0, 5);
  const cex = usd.filter(t => CEX_IDS.has(t.market.identifier))
    .sort((x, y) => y.converted_volume.usd - x.converted_volume.usd).slice(0, 5);
  const rowHtml = (t, venue) => `<tr><td><span class="venue-chip chip-${venue === "CEX" ? "cex" : "sol"}">${venue}</span></td><td>${esc(t.market.name)}</td><td class="num">${fmtUsd(t.converted_last.usd)}</td><td class="num">${fmtVol(t.converted_volume.usd)}</td><td class="num">${fmtSpread(t.bid_ask_spread_percentage)}</td></tr>`;
  const venueParts = [];
  venueParts.push(...(cex.length ? cex.map(t => rowHtml(t, "CEX")) : [`<tr><td colspan="5" class="na">No CEX tickers in this snapshot.</td></tr>`]));
  venueParts.push(...(sol.length ? sol.map(t => rowHtml(t, "SOL")) : [`<tr><td colspan="5" class="na">No Solana DEX market for this asset.</td></tr>`]));
  document.getElementById("venues-markets").innerHTML = venueParts.join("");
  document.getElementById("venues-count").textContent = `${cex.length + sol.length} markets · top 5 per venue`;

  // history charts: premium in ink, Solana spread in the Solana colour.
  const noSol = (row.solana_dex_tickers || 0) === 0;
  const emptyMsg = noSol ? "No Solana market for this asset, so there is no premium or spread series to chart." : null;
  drawLineChart(document.getElementById("chart-premium"), historyRows, "premium_bps", "bps", "#0f2b27", true, emptyMsg);
  drawLineChart(document.getElementById("chart-spread"), historyRows, "sol_spread_pct", "%", "#e2480c", false, emptyMsg);

  // live share-card preview: reuses the same card builder as the download
  // buttons, so the preview is always exactly what gets exported.
  const pv = document.getElementById("card-preview");
  if (pv) {
    pv.innerHTML = `<p class="preview-label">Live share-card preview &mdash; this is the image the buttons above export. It updates when you pick another asset.</p><img alt="Share card preview for ${esc(a.name)}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildShareCardSVG(row))}">`;
  }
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
    } else if (NYSE_EARLY_CLOSE.has(etDate)) {
      // Early close at 13:00 ET (18:00 UTC in EST): open 14:30–18:00 UTC.
      out.push([d, d + 14.5 * 3600000]);
      out.push([d + 18 * 3600000, d + 86400000]);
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
  const bands = closedIntervals(t0, t1);
  for (const [a, b] of bands) {
    svg += `<rect class="closed" x="${X(a).toFixed(1)}" y="${P.t}" width="${Math.max(0, X(b) - X(a)).toFixed(1)}" height="${H - P.t - P.b}"/>`;
  }
  // One "US closed" label at the top of the first band wide enough to hold
  // it — never repeated. No peak annotation: the series holds no real peak.
  const firstWide = bands.find(([a, b]) => X(b) - X(a) > 70);
  if (firstWide) {
    svg += `<text class="tick closed-label" x="${(X(firstWide[0]) + 6).toFixed(1)}" y="${P.t + 13}">US closed</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const v = vMin + (vMax - vMin) * i / 4, y = Y(v);
    svg += `<line class="grid" x1="${P.l}" y1="${y.toFixed(1)}" x2="${W - P.r}" y2="${y.toFixed(1)}"/><text class="tick" x="${P.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${fmtTick(v)} ${unit}</text>`;
  }
  // Dashed rule at the ET close (16:00 ET, 21:00 UTC in EST; 13:00 ET,
  // 18:00 UTC, on early-close days) for each trading day in range. No
  // peak call-out: the series is still too thin and there is no real
  // closed-session peak in our data to annotate.
  {
    const dayMs = 86400000;
    const startDay = new Date(t0); startDay.setUTCHours(0, 0, 0, 0);
    for (let d = startDay.getTime(); d <= t1; d += dayMs) {
      const etDate = new Date(d + 12 * 3600000).toISOString().slice(0, 10);
      const dow = new Date(d).getUTCDay();
      if (dow === 0 || dow === 6 || NYSE_HOLIDAYS.has(etDate)) continue;
      const early = NYSE_EARLY_CLOSE.has(etDate);
      const closeT = d + (early ? 18 : 21) * 3600000;
      if (closeT < t0 || closeT > t1) continue;
      const x = X(closeT);
      svg += `<line class="close-rule" x1="${x.toFixed(1)}" y1="${P.t}" x2="${x.toFixed(1)}" y2="${H - P.b}"/>`;
      const lx = Math.min(W - 12, x + 9);
      const ly = (P.t + (H - P.b)) / 2;
      const lab = early ? "13:00 ET early close" : "16:00 ET close";
      svg += `<text class="tick close-label" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" transform="rotate(-90 ${lx.toFixed(1)} ${ly.toFixed(1)})">${lab}</text>`;
    }
  }
  if (showZero && vMin < 0 && vMax > 0) svg += `<line class="axis" x1="${P.l}" y1="${Y(0).toFixed(1)}" x2="${W - P.r}" y2="${Y(0).toFixed(1)}"/>`;
  const d = pts.map((p, i) => (i ? "L" : "M") + X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1)).join(" ");
  svg += `<path class="draw" pathLength="100" d="${d}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
  for (const p of pts) svg += `<circle class="dot" cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" stroke="${color}"><title>${fmtT(p.t)}: ${p.v}</title></circle>`;
  // Large endpoint marker with a value label: the latest observation.
  // No peak annotation: the series is still thin and holds no real peak.
  const last = pts[pts.length - 1];
  const lx = X(last.t), ly = Y(last.v);
  const labBelow = ly < P.t + 26;
  const labTxt = field === "premium_bps" ? fmtBps(last.v) : last.v.toFixed(3) + "%";
  svg += `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="6.5" fill="${color}" stroke="#f4f1e5" stroke-width="2"/>`;
  svg += `<text class="end-label" x="${(lx - 10).toFixed(1)}" y="${(labBelow ? ly + 24 : ly - 12).toFixed(1)}" text-anchor="end">${esc(labTxt)}</text>`;
  svg += `<text class="tick" x="${P.l}" y="${H - 8}">${fmtT(t0)}</text><text class="tick" x="${W - P.r}" y="${H - 8}" text-anchor="end">${fmtT(t1)}</text>`;
  svg += `<text class="tick" x="${W / 2}" y="${H - 8}" text-anchor="middle">${pts.length} snapshot${pts.length === 1 ? "" : "s"} &middot; shaded = US market closed</text></svg>`;
  el.innerHTML = svg;

  // Hover crosshair: dashed vertical + horizontal lines snapped to the
  // nearest snapshot, with a readout of that point's time and value.
  const svgEl = el.querySelector("svg");
  const NS = "http://www.w3.org/2000/svg";
  const g = document.createElementNS(NS, "g");
  g.setAttribute("class", "crosshair");
  g.setAttribute("visibility", "hidden");
  g.innerHTML = `<line class="ch-x" y1="${P.t}" y2="${H - P.b}"/><line class="ch-y" x1="${P.l}" x2="${W - P.r}"/><text class="ch-label"></text>`;
  svgEl.appendChild(g);
  const chX = g.querySelector(".ch-x"), chY = g.querySelector(".ch-y"), chT = g.querySelector(".ch-label");
  const fmtVal = v => field === "premium_bps" ? fmtBps(v) : v.toFixed(3) + "%";
  svgEl.addEventListener("mousemove", ev => {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width) return;
    const mx = (ev.clientX - rect.left) / rect.width * W;
    let best = pts[0], bd = Infinity;
    for (const p of pts) { const d = Math.abs(X(p.t) - mx); if (d < bd) { bd = d; best = p; } }
    const cx = X(best.t), cy = Y(best.v);
    chX.setAttribute("x1", cx.toFixed(1)); chX.setAttribute("x2", cx.toFixed(1));
    chY.setAttribute("y1", cy.toFixed(1)); chY.setAttribute("y2", cy.toFixed(1));
    chT.textContent = `${fmtT(best.t)} · ${fmtVal(best.v)}`;
    const anchorRight = cx > W * 0.6;
    chT.setAttribute("x", (anchorRight ? cx - 10 : cx + 10).toFixed(1));
    chT.setAttribute("y", Math.max(P.t + 12, cy - 10).toFixed(1));
    chT.setAttribute("text-anchor", anchorRight ? "end" : "start");
    g.setAttribute("visibility", "visible");
  });
  svgEl.addEventListener("mouseleave", () => g.setAttribute("visibility", "hidden"));
}

/* ---------- finding-first hero + overview divergence chart ----------
   The hero leads with the strongest VERIFIED finding in the shipped
   snapshot — the largest effective trade gap, labelled with asset and
   timestamp. The overview chart shows the most divergent asset's premium
   history (same renderer as the detail charts). */
function renderHeroFinding(rows) {
  const el = document.getElementById("hero-finding");
  if (!el) return;
  let best = null, bestEx = null;
  for (const r of rows) {
    const ex = execPrice(r);
    if (ex && (!bestEx || ex.gapBps > bestEx.gapBps)) { best = r; bestEx = ex; }
  }
  if (!best) { el.innerHTML = ""; return; }
  const a = ASSETS[best.id];
  const ts = best.ts ? new Date(best.ts) : null;
  const tsLabel = ts ? ts.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "latest snapshot";
  const ratio = (best.sol_spread_pct && best.cex_spread_pct) ? (best.sol_spread_pct / best.cex_spread_pct).toFixed(1) : null;
  el.innerHTML = `
    <div class="hf-num">${esc(fmtBpsNum(bestEx.gapBps))} <span class="hf-unit">bps</span></div>
    <div class="hf-body">
      <div class="hf-label">Effective trade gap &mdash; largest in this snapshot</div>
      <p class="hf-text"><strong>${a.name} (${a.ticker})</strong> &middot; Solana executable ${fmtUsd(bestEx.solExec)} vs CEX mid ${fmtUsd(bestEx.cexMid)} &middot; spread ${ratio}&times; wider &middot; snapshot ${tsLabel}.</p>
      <p class="hf-sub">8 assets monitored &middot; premium, Solana volume share and spread, CEX vs Solana DEX, from CoinGecko /rwas tickers.</p>
      <p class="hf-actions"><button class="btn btn-small" id="hero-copy">Copy insight card</button>
      <span id="hero-copy-status" class="share-status" role="status"></span></p>
    </div>
    <p class="hf-method">Reference: CEX VWAP across the named centralized exchanges in the CoinGecko /rwas tickers feed &middot; 24h volume window &middot; snapshot ${tsLabel}.</p>`;
  const btn = document.getElementById("hero-copy");
  if (btn) btn.addEventListener("click", () => copyText(shareCardText(best), document.getElementById("hero-copy-status"), "Copied — paste it on X."));
}
function renderOverviewChart(rows) {
  const el = document.getElementById("chart-overview");
  if (!el) return;
  const withSol = rows.filter(r => (r.solana_dex_tickers || 0) > 0);
  const scored = withSol.map(r => ({ r, s: divergenceScore(r) })).sort((a, b) => b.s.score - a.s.score);
  const top = scored[0];
  if (!top) return;
  const a = ASSETS[top.r.id];
  document.getElementById("divergence-title").textContent = `${a.name} (${a.ticker}) — premium over time`;
  document.getElementById("divergence-hint").textContent =
    `${a.name} is the most divergent asset in this snapshot (score ${top.s.score} · ${top.s.label}). Premium in bps — the series grows as the collector runs every 30 minutes.`;
  const hist = (HISTORY || []).filter(r => r.id === top.r.id);
  drawLineChart(el, hist, "premium_bps", "bps", "#0f2b27", true, null);
}

/* ---------- exit cost at size: real Jupiter slippage quotes ----------
   Data: ../data/jupiter-slippage.json (sell side, token -> USDC, Jupiter
   Swap API v1, slippageBps=50). priceImpactPct is Jupiter's impact vs its
   route mid, before fees — a point-in-time quote, not a fill guarantee.
   Gold has no Solana market: impact null, shown as N/A, never a number.
   The file is optional: if it is missing the section says so instead of
   breaking the page. */
let SLIPPAGE = null;
let SLIP_SIZE = "100000";
const SLIP_SIZES = { "1000": "$1k", "10000": "$10k", "100000": "$100k" };
const SLIP_BAR_MAX = 3; // fixed 0–3% bar scale: sizes stay directly comparable
function fmtSlip(v) { return v == null ? "—" : v.toFixed(3) + "%"; }
function slipHeadline(size) {
  const vals = (SLIPPAGE.assets || []).map(a => a.impact_pct && a.impact_pct[size]).filter(v => v != null);
  if (!vals.length) return null;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const dec = hi >= 1 ? 1 : hi >= 0.1 ? 2 : 3;
  const tail = size === "100000" ? " in slippage alone" : " in slippage";
  return `A ${SLIP_SIZES[size]} exit costs ${lo.toFixed(dec)}–${hi.toFixed(dec)}%${tail}`;
}
function renderSlippage() {
  const body = document.getElementById("slippage-body");
  if (!body) return;
  const title = document.getElementById("slippage-title");
  const toggle = document.getElementById("slippage-toggle");
  const stamp = document.getElementById("slippage-stamp");
  const sizeTh = document.getElementById("slippage-size-th");
  if (!SLIPPAGE || !Array.isArray(SLIPPAGE.assets) || !SLIPPAGE.assets.length) {
    if (title) title.textContent = "Exit cost at size — no slippage data";
    if (toggle) toggle.hidden = true;
    body.innerHTML = `<tr><td colspan="4"><p class="na">No slippage data available — <code>data/jupiter-slippage.json</code> was not found. The rest of this page is unaffected.</p></td></tr>`;
    return;
  }
  if (stamp && SLIPPAGE.tested_at_label) {
    stamp.textContent = `Quoted ${SLIPPAGE.tested_at_label} · sell side, token → USDC, via Jupiter Swap API v1 (slippageBps=50).`;
  }
  if (sizeTh) sizeTh.textContent = `Price impact · ${SLIP_SIZES[SLIP_SIZE]}`;
  const headline = slipHeadline(SLIP_SIZE);
  if (title && headline) title.textContent = headline;
  // Sorted by the $100k impact, worst first; an asset with no $100k
  // impact (Gold: no market) sorts last, never first.
  const rows = [...SLIPPAGE.assets].sort((a, b) => {
    const av = a.impact_pct && a.impact_pct["100000"], bv = b.impact_pct && b.impact_pct["100000"];
    return (bv == null ? -1 : bv) - (av == null ? -1 : av);
  });
  body.innerHTML = rows.map(a => {
    const v = a.impact_pct && a.impact_pct[SLIP_SIZE];
    const w = v == null ? 0 : Math.min(100, v / SLIP_BAR_MAX * 100);
    const route = a.route_100k ? esc(a.route_100k) : "—";
    // The route was quoted at $100k only: at smaller sizes it is shown
    // muted, never re-labelled as the route for that size.
    const routeCell = SLIP_SIZE === "100000" || !a.route_100k ? route
      : `<span class="slip-route-muted" title="Route quoted at $100k only; smaller sizes route differently">${route}</span>`;
    const impactCell = v == null ? `<span class="na">N/A</span>` : fmtSlip(v);
    const note = a.note ? ` <span class="na">&mdash; ${esc(a.note)}</span>` : "";
    return `<tr><td><strong>${esc(a.name)}</strong> <span class="ticker">${esc(a.symbol)}${a.kind ? " · " + esc(a.kind) : ""}</span>${note}</td>
      <td class="num">${impactCell}</td>
      <td><div class="bar-track slip-track"><div class="bar-fill bar-neutral" style="width:${w.toFixed(1)}%"></div></div></td>
      <td>${routeCell}</td></tr>`;
  }).join("");
}
function wireSlippageToggle() {
  const btns = document.querySelectorAll("#slippage-toggle .slip-btn");
  if (!btns.length) return;
  btns.forEach(btn => btn.addEventListener("click", () => {
    SLIP_SIZE = btn.dataset.size;
    btns.forEach(b => b.classList.toggle("active", b === btn));
    renderSlippage();
  }));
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
/* The pre-written post always leads with the number, never with the
   project name — that is the shareable finding. */
function shareCardText(row) {
  const a = ASSETS[row.id];
  const ex = execPrice(row);
  const mult = row.sol_spread_pct && row.cex_spread_pct ? (row.sol_spread_pct / row.cex_spread_pct).toFixed(1) : null;
  if (!row.sol_vwap || !ex) return `0 markets — ${a.name} (${a.ticker}) has no Solana market at all: ${fmtVol(row.total_volume_usd)} of 24h volume, 0% on Solana. Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens`;
  return `${fmtBps(ex.gapBps)} — ${a.name} (${a.ticker}) effective trade gap on Solana: executable ${fmtUsd(ex.solExec)} vs CEX mid ${fmtUsd(ex.cexMid)}. Spread ${mult}× wider (${fmtSpread(row.sol_spread_pct)} vs ${fmtSpread(row.cex_spread_pct)}), premium ${fmtBps(row.premium_bps)}, Solana share ${row.sol_share_pct}%. Liquidity Divergence Lens: github.com/pikyoe/liquidity-divergence-lens`;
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
<text x="64" y="620" font-family="Georgia, serif" font-size="18" fill="#6b6257">Divergence score ${s.score == null ? "—" : s.score} · ${escX(s.label)} · CoinGecko API · github.com/pikyoe/liquidity-divergence-lens</text>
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
function wireVenuesToggle() {
  const btn = document.getElementById("venues-toggle");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const body = document.getElementById("venues-body");
    const willHide = !body.hidden;
    body.hidden = willHide;
    btn.setAttribute("aria-expanded", String(!willHide));
    btn.classList.toggle("collapsed", willHide);
  });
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

/* Snapshot age ("x min ago") ticks every 60 s alongside the market clock. */
let SNAP_TS = null;
function renderSnapAge() {
  if (!SNAP_TS) return;
  const mins = Math.max(0, Math.round((Date.now() - SNAP_TS.getTime()) / 60000));
  document.getElementById("snap-age").textContent = "· " + (mins < 1 ? "just now" : mins < 60 ? mins + " min ago" : Math.floor(mins / 60) + " h " + (mins % 60) + " min ago");
}
/* Market status from the real America/New_York clock (Intl), so the
   open/closed call stays right when daylight saving starts in March —
   a hardcoded UTC−5 offset would not. Early-close days end at 13:00 ET. */
function renderMarketStatus() {
  const el = document.getElementById("market-status");
  if (!el) return;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", hourCycle: "h23",
    hour: "2-digit", minute: "2-digit",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = t => parts.find(p => p.type === t).value;
  const etDate = `${get("year")}-${get("month")}-${get("day")}`;
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  const hh = get("hour"), mm = get("minute");
  const closeMin = NYSE_EARLY_CLOSE.has(etDate) ? 780 : 960; // 13:00 / 16:00 ET
  const open = dow !== 0 && dow !== 6 && !NYSE_HOLIDAYS.has(etDate) && mins >= 570 && mins < closeMin;
  el.innerHTML = open
    ? `<span class="dot dot-open"></span> US market open &middot; ${hh}:${mm} ET`
    : `<span class="dot dot-closed"></span> US market closed &middot; ${hh}:${mm} ET`;
}

/* ---------- boot ---------- */
(async function () {
  try {
    const snap = await loadJSON("../data/divergence-snapshot.json");
    // The snapshot file carries the venue lists (single source of truth);
    // old files that are a bare array keep working with the defaults.
    SNAPSHOT = Array.isArray(snap) ? snap : snap.rows;
    if (snap && snap.venues) {
      if (Array.isArray(snap.venues.sol_dex_keys)) SOL_DEX_KEYS = snap.venues.sol_dex_keys;
      if (Array.isArray(snap.venues.sol_dex_ids)) SOL_DEX_IDS = new Set(snap.venues.sol_dex_ids);
      if (Array.isArray(snap.venues.cex_ids)) CEX_IDS = new Set(snap.venues.cex_ids);
    }
    HISTORY = await loadHistory();
  } catch (e) {
    document.getElementById("overview-body").innerHTML =
      `<tr><td colspan="11"><div class="error">Could not load the data files (${esc(e.message)}).
      Serve this repository over HTTP, for example <code>python3 -m http.server</code> from the repo root,
      then open <code>app/</code>. The data lives in <code>data/</code> next to this app.</div></td></tr>`;
    return;
  }
  const ts = SNAPSHOT[0] && SNAPSHOT[0].ts ? new Date(SNAPSHOT[0].ts) : null;
  if (ts) {
    SNAP_TS = ts;
    const wib = new Date(ts.getTime() + 7 * 3600000);
    document.getElementById("snap-ts").textContent =
      ts.toISOString().replace("T", " ").slice(0, 19) + " UTC (" + wib.toISOString().slice(11, 16) + " WIB)";
    renderSnapAge();
  }
  renderFindings(SNAPSHOT);
  renderOverview(SNAPSHOT);
  renderHeroFinding(SNAPSHOT);
  renderOverviewChart(SNAPSHOT);
  try { SLIPPAGE = await loadJSON("../data/jupiter-slippage.json"); } catch (e) { SLIPPAGE = null; }
  renderSlippage();
  wireSlippageToggle();
  renderMarketStatus();
  setInterval(() => { renderMarketStatus(); renderSnapAge(); }, 60000);
  wireShareButtons();
  wireVenuesToggle();
  document.getElementById("back-link").addEventListener("click", ev => {
    ev.preventDefault();
    document.getElementById("detail").hidden = true;
    history.replaceState(null, "", location.pathname + location.search);
    document.getElementById("overview").scrollIntoView();
  });
  const sel = selectedId();
  if (sel) showDetail(sel);
})();
