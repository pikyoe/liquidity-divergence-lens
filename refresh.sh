#!/bin/sh
# Re-snapshot the 8-asset basket into data/ (needs the CoinGecko key:
# either the local helper or COINGECKO_API_KEY in .env, see README).
# Then reload app/ to see the new snapshot.
set -e
cd "$(dirname "$0")"
python3 collector.py
