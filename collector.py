#!/usr/bin/env python3
"""Snapshot collector for the Divergence Lens time series.

Runs every 30 minutes (cron). For each RWA in the basket, fetches
/rwas/{id}/tickers and appends one timestamped row per asset to
data/history.jsonl. Overwrites data/divergence-snapshot.json with the
latest rows, and refreshes data/tickers-<id>.json with the raw feed so
the per-market tables never go stale. The time series is what shows
the premium blowing out when US markets close and over the weekend.

Venue split, VWAP math and fetching live in rwa_common.py, shared
with probe.py. The snapshot file also carries the venue lists and the
spread method, so the dashboard app reads them from there instead of
keeping its own copy. Key lookup, in order:
  1. the local CoinGecko helper, if present;
  2. COINGECKO_API_KEY from a .env file next to this script (see
     .env.example). The key is passed to curl in a mode-600 temp config
     file, never in argv or logs.
"""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from rwa_common import BASKET, SPREAD_METHOD, atomic_write_json, compute_row, fetch, venue_config

DATA = HERE / "data"


def _existing_keys():
    """(ts, id) pairs already in history.jsonl, for the dedupe guard."""
    hist = DATA / "history.jsonl"
    keys = set()
    if not hist.exists():
        return keys
    for line in hist.read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except json.JSONDecodeError:
            continue
        keys.add((r.get("ts"), r.get("id")))
    return keys


def main():
    ts = datetime.now(timezone.utc).isoformat()
    rows = []
    for rid in BASKET:
        try:
            d = fetch(f"/rwas/{rid}/tickers", HERE)
        except Exception as e:  # one bad asset must not kill the run
            print(f"WARN: {rid} fetch failed, skipped: {e}", file=sys.stderr)
            continue
        atomic_write_json(DATA / f"tickers-{rid}.json", d)
        rows.append(compute_row(rid, d, ts))
    if not rows:
        raise RuntimeError("all asset fetches failed, nothing collected")
    seen = _existing_keys()
    new_rows = [r for r in rows if (r["ts"], r["id"]) not in seen]
    if new_rows:
        with open(DATA / "history.jsonl", "a") as f:
            for r in new_rows:
                f.write(json.dumps(r) + "\n")
    atomic_write_json(DATA / "divergence-snapshot.json", {
        "generated_ts": ts,
        "spread_method": SPREAD_METHOD,
        "venues": venue_config(),
        "rows": rows,
    })
    print(ts, "collected", len(rows), "assets",
          f"({len(new_rows)} new history rows)")


if __name__ == "__main__":
    main()
