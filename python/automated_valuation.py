"""Get an automated valuation of a home with the Houski property data API.

Finds a home by its address, quotes the valuation for free, and runs it only
when --yes is given, because a valuation costs $5.00. The valuation holds the
estimated sale price, list price and monthly rent, each with a confidence
score and a confidence data score (how much of what its model relies on for
this home comes from recorded facts rather than estimates), plus warning
flags and a link to a report. For a house, townhouse or
duplex in Canada or the United States it also holds the estimated rebuild
cost: what it would cost today to build the home new on the land it sits on,
without the price of the land. It is null for every other home.

Usage: python automated_valuation.py "100 main calgary"
       python automated_valuation.py "100 main calgary" --yes
"""

import json
import os
import sys
from typing import Any, Optional, TypedDict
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


class _SingleValuationRequired(TypedDict):
    value: float
    confidence_score: float


# One of the valuations of a home. confidence_data_score, from 0 to 100, is the
# share of what the valuing model relies on for this home that comes from
# recorded facts rather than estimates. A valuation with no estimate leaves it out.
class SingleValuation(_SingleValuationRequired, total=False):
    confidence_data_score: float


def confidences(valuation: SingleValuation) -> str:
    """The confidence score and, where the valuation has one, the confidence data score."""
    data_score = valuation.get("confidence_data_score")
    if data_score is None:
        return f"confidence {valuation['confidence_score']}"
    return f"confidence {valuation['confidence_score']}, confidence data score {data_score}"


class WarningFlag(TypedDict):
    warning: str
    description: str


# The valuation itself. It holds more keys than these, such as the facts of the home, a price history and the area's scores.
class Valuation(TypedDict):
    property_id: str
    valuation_date: str
    estimate_sale_price: SingleValuation
    estimate_list_price: SingleValuation
    estimate_rent_monthly: SingleValuation
    # The estimated rebuild cost, None for a home other than a house, townhouse or duplex in Canada or the United States.
    estimate_replacement_cost: Optional[SingleValuation]
    property_warning_flags: list[WarningFlag]


# /avm: url is the link to the report of this valuation.
class AvmAnswer(AnswerEnvelope):
    data: Valuation
    url: str


arguments = [argument for argument in sys.argv[1:] if argument != "--yes"]
approved = "--yes" in sys.argv[1:]
address = " ".join(arguments) or "100 main calgary"

found: SearchAnswer = houski("search", query=address, max_results=1)
if not found["data"]:
    sys.exit("No property matched that address.")
home: FoundHome = found["data"][0]

# price_quote=true returns what the valuation would cost, and charges nothing.
quote: AvmAnswer = houski("avm", property_id=home["property_id"], price_quote="true")
print(f"A valuation of {home['address']} costs {quote['cost_cents']} cents.")

# Never run a valuation without the yes of the person who pays for it.
if not approved:
    sys.exit("Run again with --yes to buy the valuation.")

answer: AvmAnswer = houski("avm", property_id=home["property_id"])
valuation: Valuation = answer["data"]

print(f"Valued on {valuation['valuation_date']}")
for field in ["estimate_sale_price", "estimate_list_price", "estimate_rent_monthly"]:
    print(f"{field}: {valuation[field]['value']} ({confidences(valuation[field])})")
rebuild_cost = valuation.get("estimate_replacement_cost")
if rebuild_cost is None:
    print("estimate_replacement_cost: none for this home")
else:
    print(f"estimate_replacement_cost: {rebuild_cost['value']} ({confidences(rebuild_cost)})")
for flag in valuation["property_warning_flags"]:
    print(f"Warning, {flag['warning']}: {flag['description']}")
print(f"Report: {answer['url']}")
print(f"Cost: {answer['cost_cents']} cents")
