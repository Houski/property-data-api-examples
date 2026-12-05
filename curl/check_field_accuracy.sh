#!/usr/bin/env bash
# Check how far to trust a field in a city with the Houski property data API.
#
# Before buying a field for a market, ask /accuracy where its values come from
# there and how close the values Houski fills in are to the real ones. Each row
# is one field in one place: the share of values read from a public record
# (document_percent), observed, entered by a user or inferred by Houski
# (inferred_percent, the share exclude=inferred leaves out), and how the values
# Houski fills from nearby homes did on a test against known values: correct_percent
# for a field filled with its most common value nearby, median_absolute_error
# and median_error_percent for one filled with its median, each beside a
# baseline_ key for the plain guess of the whole place. Every _percent key is a
# fraction from 0 to 1. https://www.houski.ca/api-documentation/accuracy
# explains how every key is worked out.
#
# A city with too few test homes for a field is answered with its province's
# row, and that row's resolution says province.
#
# /accuracy measures every field that has a _source field of its own. The
# estimated prices (the estimate_* fields) have none, so they are not in it. The
# accuracy of the valuation models behind them is on https://www.houski.ca/avm-info
#
# Usage: ./check_field_accuracy.sh ca ab calgary

set -euo pipefail

API_URL="${HOUSKI_API_URL:-https://api.houski.ca}"
: "${HOUSKI_API_KEY:?Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api}"

country="${1:-ca}"
province="${2:-ab}"
city="${3:-calgary}"

# A count filled with its most common value nearby, and a measure filled with its median nearby.
curl --silent --show-error --fail-with-body --get "$API_URL/accuracy" \
  --data-urlencode "api_key=$HOUSKI_API_KEY" \
  --data-urlencode "country_abbreviation=$country" \
  --data-urlencode "province_abbreviation=$province" \
  --data-urlencode "city=$city" \
  --data-urlencode "select=bedroom,interior_sq_m"

# The answer can be piped through jq to read it, for example | jq .data
