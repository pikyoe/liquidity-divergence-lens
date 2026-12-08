#!/usr/bin/env python3
"""Shared CoinGecko RWA helpers for the Divergence Lens tools.

Used by collector.py (the 30-minute snapshot collector) and probe.py
(the original prototype). One definition of the venue split, the VWAP
math and the fetch logic, so the two tools can never drift apart. The
venue lists are also shipped in the snapshot file (see venue_config),
so the dashboard app reads them from there instead of keeping its own
copy.

Venue rules:
  - A market is a Solana DEX when its identifier contains one of
    SOL_DEX_KEYS, or is exactly one of SOL_DEX_IDS (Solana DEXes whose
    identifier does not contain a key, e.g. Byreal, PancakeSwap V3
    on Solana).
  - A market is a CEX when its identifier is one of CEX_IDS: every
    centralized exchange or brokerage venue seen in the tickers feed
    (Binance, Coinbase, Kraken, Bybit, OKX, Dinari, Ondo Global Markets
    and the smaller CEXes). Anything else on-chain that is not a Solana
    DEX (Uniswap on Ethereum, Aerodrome on Base, Hyperliquid, ...) is
    an "other venue" and belongs to neither side.
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

BASE = "https://pro-api.coingecko.com/api/v3"
BASKET = ["nvidia", "tesla", "apple", "microsoft", "amazon",
          "alphabet-class-a", "gold", "meta-platforms"]

SOL_DEX_KEYS = ("raydium", "orca", "meteora", "whirlpool", "phoenix", "lifinity")
SOL_DEX_IDS = {"byreal", "pancakeswap-v3-solana"}
CEX_IDS = {
    # majors
    "binance", "bitget", "lbank", "kraken", "coinbase-exchange", "gdax",
    "bybit", "bybit_spot", "okx", "okex", "gate", "kucoin",
    "crypto-com-exchange", "crypto_com", "bitstamp", "gemini",
    "bitfinex", "huobi", "mexc", "mxc", "bitmart", "bingx", "bitrue",
    # mid-size and smaller CEXes seen in the tickers feed
    "poloniex", "bigone", "kcex", "blofin_spot", "whitebit", "coinw",
    "xt", "phemex", "tapbit", "bitunix", "ourbit", "hotcoin_global",
    "digifinex", "deepcoin", "azbit", "bitdelta", "bittime", "nami",
    "niza-global", "orangex", "xbo_com", "zoomex", "valr", "btcc",
    "coinup", "bitazza", "bitbaby-exchange", "bitkan", "pionex",
    "hibt", "deribit_spot", "cex", "nado-spot", "coinstore", "weex",
    "aivora-exchange", "grovex", "bitcastle",
    # tokenized-stock brokerages: centralized venues for these assets
    "dinari", "ondo_global_markets",
}


def helper_path(here):
    """Path of the local CoinGecko helper, if present.

    The helper is an optional local convenience: it holds the API key
    outside the repo and calls the API for us. It is looked up from the
    COINGECKO_HELPER environment variable, then from the usual workspace
    location, then next to this repo. Nothing here is required to run
    the collector: without a helper it falls back to COINGECKO_API_KEY
    in .env (see .env.example).
    """
    candidates = []
    env_path = os.environ.get("COINGECKO_HELPER")
    if env_path:
        candidates.append(Path(env_path))
    candidates += [
        Path.home() / "workspace" / "custom-connectors" / "custom.coingecko"
        / "bin" / "coingecko.py",
        Path(here).parent.parent / "custom-connectors" / "custom.coingecko"
        / "bin" / "coingecko.py",
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def _key_from_env(here):
    env = Path(here) / ".env"
    if not env.exists():
        return None
    for line in env.read_text().splitlines():
        line = line.strip()
        if line.startswith("COINGECKO_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def fetch(path, here):
    """GET a CoinGecko Pro path, via the local helper or a .env key.

    Raises on an API error payload, a failed call, or bad JSON, so a
    bad fetch never silently produces an empty snapshot.
    """
    helper = helper_path(here)
    if helper:
        out = subprocess.run([sys.executable, helper, "get", path],
                             capture_output=True, text=True, timeout=90)
        if out.returncode != 0:
            raise RuntimeError(f"{path} failed: {out.stderr[:300]}")
        data = json.loads(out.stdout)
    else:
        key = _key_from_env(here)
        if not key:
            raise RuntimeError(
                "No CoinGecko key: set COINGECKO_API_KEY in .env (see .env.example).")
        fd, cfg = tempfile.mkstemp(prefix="cg-curl-", suffix=".conf")
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write('header = "x-cg-pro-api-key: %s"\n' % key)
            out = subprocess.run(
                ["curl", "-s", "-m", "60", "--config", cfg, BASE + path],
                capture_output=True, text=True, timeout=70)
        finally:
            try:
                os.unlink(cfg)
            except OSError:
                pass
        if out.returncode != 0:
            raise RuntimeError(f"{path} failed: curl exited {out.returncode}")
        data = json.loads(out.stdout)
    if isinstance(data, dict):
        status = data.get("status")
        if isinstance(status, dict) and status.get("error_code"):
            raise RuntimeError(
                f"{path} API error {status.get('error_code')}: "
                f"{status.get('error_message', '')[:200]}")
        if "tickers" not in data and path.endswith("/tickers"):
            raise RuntimeError(f"{path} returned no tickers field")
    return data


def usable_ticker(t):
    """True when a ticker row has the fields the metric needs.

    Rows CoinGecko flags as stale or anomalous are dropped: a stale
    quote is not a price anyone can trade at, and an anomalous row is
    one the feed itself does not trust. (Before the 8 Dec 2026 fix this
    check was missing, and one stale Meteora pool for META — 135.6%
    spread on $17K of volume — dragged the plain spread average to
    14.5%.)
    """
    if not isinstance(t, dict):
        return False
    if t.get("is_stale") or t.get("is_anomaly"):
        return False
    market = t.get("market")
    if not isinstance(market, dict) or not isinstance(market.get("identifier"), str):
        return False
    last = t.get("converted_last") or {}
    vol = t.get("converted_volume") or {}
    return (isinstance(last.get("usd"), (int, float))
            and isinstance(vol.get("usd"), (int, float)))


def classify(tickers):
    """Split usable tickers into (solana_dex, cex, other) lists."""
    sol, cex, other = [], [], []
    for t in tickers:
        if not usable_ticker(t):
            continue
        mid = t["market"]["identifier"]
        if any(k in mid for k in SOL_DEX_KEYS) or mid in SOL_DEX_IDS:
            sol.append(t)
        elif mid in CEX_IDS:
            cex.append(t)
        else:
            other.append(t)
    return sol, cex, other


def vwap(tickers):
    rows = [(t["converted_last"]["usd"], t["converted_volume"]["usd"])
            for t in tickers]
    vol = sum(v for _, v in rows)
    if vol <= 0:
        return None, 0.0
    return sum(p * v for p, v in rows) / vol, vol


def avg_spread(tickers):
    """Volume-weighted average bid/ask spread.

    Weighted by converted_volume.usd, so one tiny illiquid pool cannot
    dominate the average: on 8 Dec 2026 a single stale Meteora pool for
    META showed a 135.6% spread on $17K of volume and dragged the plain
    average to 14.5%, while the volume-weighted spread was 0.6%. (The
    plain average was the method until the 8 Dec 2026 fix; the history
    series restarted at that point.) Tickers without a spread value or
    with no volume are skipped.
    """
    num = 0.0
    den = 0.0
    for t in tickers:
        s = t.get("bid_ask_spread_percentage")
        v = (t.get("converted_volume") or {}).get("usd")
        if isinstance(s, (int, float)) and isinstance(v, (int, float)) and v > 0:
            num += s * v
            den += v
    return round(num / den, 3) if den > 0 else None


# Spread method, stamped on every snapshot row and the snapshot file so
# the method behind a number is always checkable. v1 (until 8 Dec 2026)
# was a plain average of bid_ask_spread_percentage over unfiltered
# tickers; v2 is volume-weighted over tickers that are not flagged
# stale or anomalous.
SPREAD_METHOD = "volume-weighted-v2"


def venue_config():
    """The venue classification, as data, so the snapshot can carry it
    for the app: app.js reads these lists from divergence-snapshot.json
    instead of keeping its own copy (single source of truth)."""
    return {
        "sol_dex_keys": list(SOL_DEX_KEYS),
        "sol_dex_ids": sorted(SOL_DEX_IDS),
        "cex_ids": sorted(CEX_IDS),
    }


def compute_row(rid, tickers_data, ts):
    """One snapshot row for asset rid from a /tickers response.

    Formulas (unchanged since the prototype): VWAP uses
    converted_last.usd weighted by converted_volume.usd, never the raw
    `last` field; premium is (sol_vwap - cex_vwap) / cex_vwap * 10000.
    Spreads are volume-weighted averages over tickers that are not
    flagged stale or anomalous (see avg_spread / usable_ticker).
    Each row stamps its spread method, so rows from different methods
    are never silently mixed.
    """
    tk = tickers_data.get("tickers") or []
    dropped_stale = sum(1 for t in tk if isinstance(t, dict) and t.get("is_stale"))
    dropped_anomaly = sum(1 for t in tk if isinstance(t, dict) and t.get("is_anomaly"))
    usd_rows = [t for t in tk if usable_ticker(t)]
    sol, cex, other = classify(usd_rows)
    cex_price, cex_vol = vwap(cex)
    sol_price, sol_vol = vwap(sol)
    other_vol = sum(t["converted_volume"]["usd"] for t in other)
    total_vol = sum(t["converted_volume"]["usd"] for t in usd_rows)
    premium = None
    if cex_price and sol_price:
        premium = round((sol_price - cex_price) / cex_price * 10000, 1)
    return {
        "ts": ts, "id": rid,
        "spread_method": SPREAD_METHOD,
        "dropped_stale": dropped_stale,
        "dropped_anomaly": dropped_anomaly,
        "tickers": len(tk),
        "cex_tickers": len(cex),
        "solana_dex_tickers": len(sol),
        "other_tickers": len(other),
        "cex_vwap": round(cex_price, 4) if cex_price else None,
        "sol_vwap": round(sol_price, 4) if sol_price else None,
        "premium_bps": premium,
        "sol_volume_usd": round(sol_vol),
        "cex_volume_usd": round(cex_vol),
        "other_volume_usd": round(other_vol),
        "total_volume_usd": round(total_vol),
        "sol_share_pct": round(100 * sol_vol / total_vol, 2) if total_vol else 0,
        "cex_spread_pct": avg_spread(cex),
        "sol_spread_pct": avg_spread(sol),
    }


def atomic_write_json(path, data):
    """Write JSON via temp file + os.replace, so a crash mid-write
    never leaves a truncated snapshot behind."""
    path = Path(path)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=1)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
