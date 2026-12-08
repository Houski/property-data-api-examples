"""Get the estimated rebuild cost of a home with the Houski property data API.

The estimated rebuild cost is what it would cost today to build the home new,
on the land it already sits on, without the price of the land. Insurers call
it the replacement cost. Houski estimates it for houses, townhouses and
duplexes in Canada and the United States, and leaves it out for every other
home. A value left out is not billed.

Finds a home by its address, then asks /predict for its rebuild cost today and
a year ago, each in the dollars of its own date.

Usage: python rebuild_cost.py "100 main calgary"
"""

import json
import os
import sys
from typing import Any, TypedDict
import urllib.error
import urllib.parse
import urllib.request

API_URL = os.environ.get("HOUSKI_API_URL", "https://api.houski.ca")
API_KEY = os.environ.get("HOUSKI_API_KEY") or sys.exit("Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api")


def houski(endpoint: str, **parameters: Any) -> Any:
    """Send one GET request to the Houski API and return the parsed JSON answer."""
    query = urllib.parse.urlencode({"api_key": API_KEY, **parameters})
    try:
        with urllib.request.urlopen(f"{API_URL}/{endpoint}?{query}") as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        sys.exit(f"Houski answered {error.code}: {error.read().decode()}")


# Every billed answer carries these keys. A failure has the same shape with an empty data and a filled error.
class AnswerEnvelope(TypedDict):
    error: str
    time_ms: int
    cost_cents: float
    cache_hit: bool
    price_quote: bool


class MatchMeta(TypedDict):
    property_id: str
    match_value: float


# With no select, a row carries only address and property_id.
class FoundHome(TypedDict):
    address: str
    property_id: str


# /search: the best matches first, with one match score per result in match_meta.
class SearchAnswer(AnswerEnvelope):
    data: list[FoundHome]
    match_meta: list[MatchMeta]
    result_total: int


# A value the home has none of is left out of its prediction.
class Prediction(TypedDict, total=False):
    date: str
    estimate_replacement_cost: float


class PropertyPredictions(TypedDict):
    property_id: str
    predictions: list[Prediction]


# /predict: one entry per property, each with one prediction per date.
class PredictAnswer(AnswerEnvelope):
    data: list[PropertyPredictions]
    result_total: int


address = " ".join(sys.argv[1:]) or "100 main calgary"

found: SearchAnswer = houski("search", query=address, max_results=1)
if not found["data"]:
    sys.exit("No property matched that address.")
home: FoundHome = found["data"][0]

# Today and 12 months back, one month apart: 13 dates, each billed only where it has a value.
answer: PredictAnswer = houski("predict", property_id=home["property_id"], fields="estimate_replacement_cost", period="month", last=12)

predictions = sorted(answer["data"][0]["predictions"], key=lambda prediction: prediction["date"])
today, a_year_ago = predictions[-1], predictions[0]

print(f"Address: {home['address']}")
if "estimate_replacement_cost" not in today:
    print("Houski has no rebuild cost for this home. It estimates one for houses, townhouses and duplexes in Canada and the United States.")
else:
    print(f"Estimated rebuild cost on {today['date']}: {today['estimate_replacement_cost']}")
    print(f"Estimated rebuild cost on {a_year_ago['date']}: {a_year_ago.get('estimate_replacement_cost', 'not known')}")

print(f"Cost: {found['cost_cents'] + answer['cost_cents']} cents")
