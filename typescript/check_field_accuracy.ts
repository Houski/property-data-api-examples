/*
Check how far to trust a field in a city with the Houski property data API.

Before buying a field for a market, ask /accuracy where its values come from
there and how close the values Houski fills in are to the real ones. Each row
is one field in one place: the share of values read from a public record
(document), observed, entered by a user or inferred by Houski, and how the
values Houski fills from nearby homes did on a test against known values.

/accuracy measures every field that has a _source field of its own. The
estimated prices (the estimate_* fields) have none, so they are not in it. The
accuracy of the valuation models behind them is on https://www.houski.ca/avm-info

Usage: node check_field_accuracy.ts ca ab calgary

Node 22.18 or later runs a TypeScript file directly. On an older Node, use npx tsx check_field_accuracy.ts.
*/

const API_URL = process.env.HOUSKI_API_URL ?? "https://api.houski.ca";
const API_KEY = process.env.HOUSKI_API_KEY ?? "";
if (API_KEY === "") {
  console.error("Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api");
  process.exit(1);
}

// A count filled with its most common value nearby, and a measure filled with its median nearby.
const FIELDS = ["bedroom", "interior_sq_m"];

type RequestParameters = Record<string, string | number | boolean>;

// Send one GET request to the Houski API and return the parsed JSON answer.
async function houski<Answer>(endpoint: string, parameters: RequestParameters = {}): Promise<Answer> {
  const query = new URLSearchParams({ api_key: API_KEY, ...parameters } as Record<string, string>);
  const response = await fetch(`${API_URL}/${endpoint}?${query}`);
  if (!response.ok) {
    console.error(`Houski answered ${response.status}: ${await response.text()}`);
    process.exit(1);
  }
  return response.json() as Promise<Answer>;
}

// Every billed answer carries these keys. A failure has the same shape with an empty data and a filled error.
interface AnswerEnvelope {
  error: string;
  time_ms: number;
  cost_cents: number;
  cache_hit: boolean;
  price_quote: boolean;
}

interface Pagination {
  current_page: number;
  page_total: number;
  has_next_page: boolean;
  has_previous_page: boolean;
}

// One field in one place. A key that does not apply to the row, or has no value, is left out.
// Every _percent key is a fraction from 0 to 1.
interface FieldAccuracy {
  field: string;
  resolution: "country" | "province" | "city" | "community";
  country_abbreviation: string;
  province_abbreviation?: string;
  city?: string;
  community?: string;
  properties: number;
  properties_with_a_value: number;
  properties_with_a_document_value: number;
  properties_with_an_observed_value: number;
  properties_with_a_user_value: number;
  properties_with_an_inferred_value: number;
  document_percent?: number;
  observed_percent?: number;
  user_percent?: number;
  inferred_percent?: number;
  aggregation: "mode" | "median";
  test_properties: number;
  test_properties_filled: number;
  correct_percent?: number;
  baseline_correct_percent?: number;
  median_absolute_error?: number;
  p90_absolute_error?: number;
  median_signed_error?: number;
  median_error_percent?: number;
  p90_error_percent?: number;
  baseline_median_absolute_error?: number;
  baseline_median_error_percent?: number;
}

// /accuracy: one row per field and place. measured_on is the day the measurement ran.
// https://www.houski.ca/api-documentation/accuracy explains how every key of a row is worked out.
interface AccuracyAnswer extends AnswerEnvelope {
  data: FieldAccuracy[];
  result_total: number;
  pagination: Pagination;
  measured_on: string;
}

// A fraction from 0 to 1 as a percent, or a note where the row has none.
function shown(fraction: number | undefined): string {
  return fraction === undefined ? "(not measured)" : `${Math.round(fraction * 100)}%`;
}

const [country = "ca", province = "ab", city = "calgary"] = process.argv.slice(2);

const answer = await houski<AccuracyAnswer>("accuracy", {
  country_abbreviation: country,
  province_abbreviation: province,
  city: city,
  select: FIELDS.join(","),
});

console.log(`Measured on ${answer.measured_on}`);

for (const row of answer.data) {
  const place = [row.community, row.city, row.province_abbreviation, row.country_abbreviation].filter((part) => part).join(", ");
  console.log(`\n${row.field} in ${place}`);
  // A city with too few test homes for a field is answered with its province's row.
  if (row.resolution !== "city") {
    console.log(`  The city has too few test homes for this field, so this is the ${row.resolution}'s row.`);
  }

  console.log(`  ${row.properties_with_a_value} of ${row.properties} homes have a value`);
  console.log(
    `  Read from a public record ${shown(row.document_percent)}, observed ${shown(row.observed_percent)},` +
      ` entered by a user ${shown(row.user_percent)}, inferred by Houski ${shown(row.inferred_percent)}`,
  );
  // exclude=inferred on /properties leaves out exactly the inferred share.
  console.log(`  exclude=inferred would leave out ${shown(row.inferred_percent)} of the values`);

  // The accuracy keys describe the values Houski fills from nearby homes. A tenth of the known values is
  // hidden, filled from nearby homes, and compared with the real value. The baseline is the
  // plain guess for the whole place, so the gap to it is what filling from nearby homes adds.
  if (row.test_properties_filled === 0) {
    console.log("  No test home was filled here, so the fill is not measured.");
  } else if (row.aggregation === "mode") {
    console.log(
      `  A value filled from nearby homes is right for ${shown(row.correct_percent)} of the test homes,` +
        ` against ${shown(row.baseline_correct_percent)} for the most common value of the place`,
    );
  } else {
    // The errors are in the field's own unit, square metres for interior_sq_m.
    console.log(
      `  A value filled from nearby homes is off by ${row.median_absolute_error ?? "(not measured)"} (${shown(row.median_error_percent)}) in the median,` +
        ` against ${row.baseline_median_absolute_error ?? "(not measured)"} (${shown(row.baseline_median_error_percent)}) for the median of the place`,
    );
    // A positive median_signed_error means the filled values run high, a negative one that they run low.
    console.log(
      `  Nine in ten are within ${row.p90_absolute_error ?? "(not measured)"}, and the median of the filled value less the real one is ${row.median_signed_error ?? "(not measured)"}`,
    );
  }
}

console.log(`\nCost: ${answer.cost_cents} cents`);
