#!/usr/bin/env python3
"""Prototype the Divergence Lens metric across a basket of RWAs.

For each RWA id, fetch /rwas/{id}/tickers and split markets into CEX vs
Solana DEX. Compute volume-weighted prices and the Solana premium.
Saves a JSON snapshot per asset under data/.

Venue split, VWAP math and fetching live in rwa_common.py, shared
with collector.py. Key lookup, in order:
  1. the local CoinGecko helper, if present;
  2. COINGECKO_API_KEY from a .env file next to this script (see
     .env.example). The key is passed to curl in a mode-600 temp config
     file, never in argv or logs.
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from rwa_common import BASKET, SPREAD_METHOD, atomic_write_json, compute_row, fetch, venue_config

DATA = HERE / "data"


def main(ids):
    from datetime import datetime, timezone
    ts = datetime.now(timezone.utc).isoformat()
    rows = []
    for rid in ids:
        try:
            d = fetch(f"/rwas/{rid}/tickers", HERE)
        except Exception as e:  # one bad asset must not kill the run
            print(f"WARN: {rid} fetch failed, skipped: {e}", file=sys.stderr)
            continue
        atomic_write_json(DATA / f"tickers-{rid}.json", d)
        rows.append(compute_row(rid, d, ts))
    print(f"{'asset':<18}{'cex':>10}{'sol':>10}{'prem_bps':>9}{'sol_vol':>12}{'sol_share':>10}{'spread c/s':>13}")
    for r in rows:
        print(f"{r['id']:<18}{str(r['cex_vwap']):>10}{str(r['sol_vwap']):>10}"
              f"{str(r['premium_bps']):>9}{r['sol_volume_usd']:>12,}{str(r['sol_share_pct']) + '%':>10}"
              f"{str(r['cex_spread_pct']) + '/' + str(r['sol_spread_pct']):>13}")
    atomic_write_json(DATA / "divergence-snapshot.json", {
        "generated_ts": ts,
        "spread_method": SPREAD_METHOD,
        "venues": venue_config(),
        "rows": rows,
    })


if __name__ == "__main__":
    main(sys.argv[1:] or BASKET)
