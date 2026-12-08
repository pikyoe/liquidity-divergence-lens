#!/usr/bin/env python3
"""Prototype the Divergence Lens metric across a basket of RWAs.

For each RWA id, fetch /rwas/{id}/tickers and split markets into CEX vs
Solana DEX. Compute volume-weighted prices and the Solana premium.
Saves a JSON snapshot per asset under data/.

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
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = str(HERE / "data")
HELPER = "/home/hatch/workspace/custom-connectors/custom.coingecko/bin/coingecko.py"
BASE = "https://pro-api.coingecko.com/api/v3"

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
    # `last` is in the target currency (USDT, SOL, USDC...), so the
    # comparable price is always converted_last.usd.
    rows = [(t["converted_last"]["usd"], t["converted_volume"]["usd"])
            for t in tickers if t.get("converted_last", {}).get("usd")]
    vol = sum(v for _, v in rows)
    if vol <= 0:
        return None, 0.0
    price = sum(p * v for p, v in rows) / vol
    return price, vol


def avg_spread(tickers):
    vals = [t["bid_ask_spread_percentage"] for t in tickers
            if t.get("bid_ask_spread_percentage") is not None]
    return round(sum(vals) / len(vals), 3) if vals else None


def main(ids):
    rows = []
    for rid in ids:
        d = fetch(f"/rwas/{rid}/tickers")
        with open(f"{DATA}/tickers-{rid}.json", "w") as f:
            json.dump(d, f)
        tk = d["tickers"]
        # only USD-quoted price rows (last near the reference price, not SOL-denominated)
        usd_rows = [t for t in tk if t.get("converted_last", {}).get("usd")]
        sol = [t for t in usd_rows
               if any(k in t["market"]["identifier"] for k in SOL_DEX_KEYS)]
        cex = [t for t in usd_rows if t["market"]["identifier"] in CEX_IDS]
        cex_price, cex_vol = vwap(cex)
        sol_price, sol_vol = vwap(sol)
        total_vol = sum(t["converted_volume"]["usd"] for t in usd_rows)
        premium = None
        if cex_price and sol_price:
            premium = (sol_price - cex_price) / cex_price * 10000  # bps
        rows.append({
            "id": rid,
            "tickers": len(tk),
            "solana_dex_tickers": len(sol),
            "cex_tickers": len(cex),
            "cex_vwap": round(cex_price, 4) if cex_price else None,
            "sol_vwap": round(sol_price, 4) if sol_price else None,
            "premium_bps": round(premium, 1) if premium is not None else None,
            "sol_volume_usd": round(sol_vol),
            "total_volume_usd": round(total_vol),
            "sol_share_pct": round(100 * sol_vol / total_vol, 2) if total_vol else 0,
            "cex_spread_pct": avg_spread(cex),
            "sol_spread_pct": avg_spread(sol),
        })
    print(f"{'asset':<18}{'cex':>10}{'sol':>10}{'prem_bps':>9}{'sol_vol':>12}{'sol_share':>10}{'spread c/s':>13}")
    for r in rows:
        print(f"{r['id']:<18}{r['cex_vwap']!s:>10}{r['sol_vwap']!s:>10}"
              f"{str(r['premium_bps']):>9}{r['sol_volume_usd']:>12,}{str(r['sol_share_pct']) + '%':>10}"
              f"{str(r['cex_spread_pct']) + '/' + str(r['sol_spread_pct']):>13}")
    with open(f"{DATA}/divergence-snapshot.json", "w") as f:
        json.dump(rows, f, indent=1)


if __name__ == "__main__":
    main(sys.argv[1:] or ["nvidia", "tesla", "apple", "microsoft", "amazon",
                          "alphabet-class-a", "gold", "meta-platforms"])
