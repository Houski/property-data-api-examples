"""Check how far to trust a field in a city with the Houski property data API.

Before buying a field for a market, ask /accuracy where its values come from
there and how close the values Houski fills in are to the real ones. Each row
is one field in one place: the share of values read from a public record
(document), observed, entered by a user or inferred by Houski, and how the
values Houski fills from nearby homes did on a test against known values.

/accuracy measures every field that has a _source field of its own. The
estimated prices (the estimate_* fields) have none, so they are not in it. The
accuracy of the valuation models behind them is on https://www.houski.ca/avm-info

Usage: python check_field_accuracy.py ca ab calgary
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

# A count filled with its most common value nearby, and a measure filled with its median nearby.
FIELDS = ["bedroom", "interior_sq_m"]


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


class Pagination(TypedDict):
    current_page: int
    page_total: int
    has_next_page: bool
    has_previous_page: bool


# One field in one place. field, resolution, country_abbreviation, the counts and aggregation
# are always there. A key that does not apply to the row, or has no value, is left out.
# Every _percent key is a fraction from 0 to 1.
class FieldAccuracy(TypedDict, total=False):
    field: str
    resolution: str
    country_abbreviation: str
    province_abbreviation: str
    city: str
    community: str
    properties: int
    properties_with_a_value: int
    properties_with_a_document_value: int
    properties_with_an_observed_value: int
    properties_with_a_user_value: int
    properties_with_an_inferred_value: int
    document_percent: float
    observed_percent: float
    user_percent: float
    inferred_percent: float
    aggregation: str
    test_properties: int
    test_properties_filled: int
    correct_percent: float
    baseline_correct_percent: float
    median_absolute_error: float
    p90_absolute_error: float
    median_signed_error: float
    median_error_percent: float
    p90_error_percent: float
    baseline_median_absolute_error: float
    baseline_median_error_percent: float


# /accuracy: one row per field and place. measured_on is the day the measurement ran.
# https://www.houski.ca/api-documentation/accuracy explains how every key of a row is worked out.
class AccuracyAnswer(AnswerEnvelope):
    data: list[FieldAccuracy]
    result_total: int
    pagination: Pagination
    measured_on: str


def shown(fraction: Optional[float]) -> str:
    """A fraction from 0 to 1 as a percent, or a note where the row has none."""
    return "(not measured)" if fraction is None else f"{fraction:.0%}"


country, province, city = (sys.argv[1:4] + ["ca", "ab", "calgary"][len(sys.argv) - 1 :])[:3]

answer: AccuracyAnswer = houski(
    "accuracy",
    country_abbreviation=country,
    province_abbreviation=province,
    city=city,
    select=",".join(FIELDS),
)

print(f"Measured on {answer['measured_on']}")

for row in answer["data"]:
    place = ", ".join(part for part in [row.get("community"), row.get("city"), row.get("province_abbreviation"), row["country_abbreviation"]] if part)
    print(f"\n{row['field']} in {place}")
    # A city with too few test homes for a field is answered with its province's row.
    if row["resolution"] != "city":
        print(f"  The city has too few test homes for this field, so this is the {row['resolution']}'s row.")

    print(f"  {row['properties_with_a_value']} of {row['properties']} homes have a value")
    print(
        f"  Read from a public record {shown(row.get('document_percent'))}, observed {shown(row.get('observed_percent'))},"
        f" entered by a user {shown(row.get('user_percent'))}, inferred by Houski {shown(row.get('inferred_percent'))}"
    )
    # exclude=inferred on /properties leaves out exactly the inferred share.
    print(f"  exclude=inferred would leave out {shown(row.get('inferred_percent'))} of the values")

    # The accuracy keys describe the values Houski fills from nearby homes. A tenth of the known values is
    # hidden, filled from nearby homes, and compared with the real value. The baseline is the
    # plain guess for the whole place, so the gap to it is what filling from nearby homes adds.
    if row["test_properties_filled"] == 0:
        print("  No test home was filled here, so the fill is not measured.")
    elif row["aggregation"] == "mode":
        print(
            f"  A value filled from nearby homes is right for {shown(row.get('correct_percent'))} of the test homes,"
            f" against {shown(row.get('baseline_correct_percent'))} for the most common value of the place"
        )
    else:
        # The errors are in the field's own unit, square metres for interior_sq_m.
        print(
            f"  A value filled from nearby homes is off by {row.get('median_absolute_error', '(not measured)')} ({shown(row.get('median_error_percent'))}) in the median,"
            f" against {row.get('baseline_median_absolute_error', '(not measured)')} ({shown(row.get('baseline_median_error_percent'))}) for the median of the place"
        )
        # A positive median_signed_error means the filled values run high, a negative one that they run low.
        print(f"  Nine in ten are within {row.get('p90_absolute_error', '(not measured)')}, and the median of the filled value less the real one is {row.get('median_signed_error', '(not measured)')}")

print(f"\nCost: {answer['cost_cents']} cents")
