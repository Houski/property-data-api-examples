#!/usr/bin/env bash
# Get the estimated rebuild cost of a home with the Houski property data API.
#
# The estimated rebuild cost is what it would cost today to build the home new,
# on the land it already sits on, without the price of the land. Insurers call
# it the replacement cost. Houski estimates it for houses, townhouses and
# duplexes in Canada and the United States, and leaves it out for every other
# home. A value left out is not billed.
#
# Finds a home by its address, then asks /predict for its rebuild cost today and
# a year ago, each in the dollars of its own date.
#
# This script needs jq, which reads the property_id out of the first answer.
#
# Usage: ./rebuild_cost.sh "100 main calgary"

set -euo pipefail

API_URL="${HOUSKI_API_URL:-https://api.houski.ca}"
: "${HOUSKI_API_KEY:?Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api}"

address="${*:-100 main calgary}"

found=$(curl --silent --show-error --fail-with-body --get "$API_URL/search" \
  --data-urlencode "api_key=$HOUSKI_API_KEY" \
  --data-urlencode "query=$address" \
  --data-urlencode "max_results=1")

property_id=$(jq --raw-output '.data[0].property_id // empty' <<<"$found")

if [ -z "$property_id" ]; then
  echo "No property matched that address." >&2
  exit 1
fi

printf '%s\n' "$found"

# Today and 12 months back, one month apart: 13 dates, each billed only where it has a value.
curl --silent --show-error --fail-with-body --get "$API_URL/predict" \
  --data-urlencode "api_key=$HOUSKI_API_KEY" \
  --data-urlencode "property_id=$property_id" \
  --data-urlencode "fields=estimate_replacement_cost" \
  --data-urlencode "period=month" \
  --data-urlencode "last=12"

# Each answer can be piped through jq to read it, for example | jq .data
