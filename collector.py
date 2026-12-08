#!/usr/bin/env python3
"""Snapshot collector for the Divergence Lens time series.

Runs every 30 minutes (cron). For each RWA in the basket, fetches
/rwas/{id}/tickers and appends one timestamped row per asset to
data/history.jsonl. Overwrites data/divergence-snapshot.json with the
latest rows. The time series is what shows the premium blowing out when
US markets close and over the weekend.

Key lookup, in order:
  1. the local CoinGecko helper (Secure Vault, this VM), if present;
  2. COINGECKO_API_KEY from a .env file next to this script (see
     .env.example). The key is passed to curl in a mode-600 temp config
     file, never in argv or logs.
"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = str(HERE / "data")
HELPER = "/home/hatch/workspace/custom-connectors/custom.coingecko/bin/coingecko.py"
BASE = "https://pro-api.coingecko.com/api/v3"
BASKET = ["nvidia", "tesla", "apple", "microsoft", "amazon",
          "alphabet-class-a", "gold", "meta-platforms"]

SOL_DEX_KEYS = ("raydium", "orca", "meteora", "whirlpool", "phoenix", "lifinity")
CEX_IDS = {"binance", "bitget", "lbank", "kraken", "coinbase-exchange", "bybit",
           "okx", "gate", "kucoin", "crypto-com-exchange", "bitstamp", "gemini",
           "bitfinex", "huobi", "mexc", "bitmart", "bingx", "bitrue"}


def _key_from_env():
    env = HERE / ".env"
    if not env.exists():
        return None
    for line in env.read_text().splitlines():
        line = line.strip()
        if line.startswith("COINGECKO_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def fetch(path):
    if os.path.exists(HELPER):
        out = subprocess.run([sys.executable, HELPER, "get", path],
                             capture_output=True, text=True, timeout=90)
        if out.returncode != 0:
            raise RuntimeError(f"{path} failed: {out.stderr[:300]}")
        return json.loads(out.stdout)
    key = _key_from_env()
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
    return json.loads(out.stdout)


def vwap(tickers):
    rows = [(t["converted_last"]["usd"], t["converted_volume"]["usd"])
            for t in tickers if t.get("converted_last", {}).get("usd")]
    vol = sum(v for _, v in rows)
    if vol <= 0:
        return None, 0.0
    return sum(p * v for p, v in rows) / vol, vol


def avg_spread(tickers):
    vals = [t["bid_ask_spread_percentage"] for t in tickers
            if t.get("bid_ask_spread_percentage") is not None]
    return round(sum(vals) / len(vals), 3) if vals else None


def main():
    ts = datetime.now(timezone.utc).isoformat()
    rows = []
    for rid in BASKET:
        d = fetch(f"/rwas/{rid}/tickers")
        tk = d["tickers"]
        usd_rows = [t for t in tk if t.get("converted_last", {}).get("usd")]
        sol = [t for t in usd_rows
               if any(k in t["market"]["identifier"] for k in SOL_DEX_KEYS)]
        cex = [t for t in usd_rows if t["market"]["identifier"] in CEX_IDS]
        cex_price, cex_vol = vwap(cex)
        sol_price, sol_vol = vwap(sol)
        total_vol = sum(t["converted_volume"]["usd"] for t in usd_rows)
        premium = None
        if cex_price and sol_price:
            premium = round((sol_price - cex_price) / cex_price * 10000, 1)
        rows.append({
            "ts": ts, "id": rid,
            "cex_vwap": round(cex_price, 4) if cex_price else None,
            "sol_vwap": round(sol_price, 4) if sol_price else None,
            "premium_bps": premium,
            "sol_volume_usd": round(sol_vol),
            "total_volume_usd": round(total_vol),
            "sol_share_pct": round(100 * sol_vol / total_vol, 2) if total_vol else 0,
            "cex_spread_pct": avg_spread(cex),
            "sol_spread_pct": avg_spread(sol),
            "solana_dex_tickers": len(sol),
        })
    with open(f"{DATA}/history.jsonl", "a") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    with open(f"{DATA}/divergence-snapshot.json", "w") as f:
        json.dump(rows, f, indent=1)
    print(ts, "collected", len(rows), "assets")


if __name__ == "__main__":
    main()
