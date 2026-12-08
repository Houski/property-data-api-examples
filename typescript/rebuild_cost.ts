/*
Get the estimated rebuild cost of a home with the Houski property data API.

The estimated rebuild cost is what it would cost today to build the home new,
on the land it already sits on, without the price of the land. Insurers call
it the replacement cost. Houski estimates it for houses, townhouses and
duplexes in Canada and the United States, and leaves it out for every other
home. A value left out is not billed.

Finds a home by its address, then asks /predict for its rebuild cost today and
a year ago, each in the dollars of its own date.

Usage: node rebuild_cost.ts "100 main calgary"

Node 22.18 or later runs a TypeScript file directly. On an older Node, use npx tsx rebuild_cost.ts.
*/

const API_URL = process.env.HOUSKI_API_URL ?? "https://api.houski.ca";
const API_KEY = process.env.HOUSKI_API_KEY ?? "";
if (API_KEY === "") {
  console.error("Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api");
  process.exit(1);
}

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

// With no select, a row carries only address and property_id.
interface FoundHome {
  address: string;
  property_id: string;
}

// /search: the best matches first, with one match score per result in match_meta.
interface SearchAnswer<Row> extends AnswerEnvelope {
  data: Row[];
  match_meta: { property_id: string; match_value: number }[];
  result_total: number;
}

// /predict: one entry per property, each with one prediction per date. A value the home has none of is left out.
interface Prediction {
  date: string;
  estimate_replacement_cost?: number;
}
interface PredictAnswer extends AnswerEnvelope {
  data: { property_id: string; predictions: Prediction[] }[];
  result_total: number;
}

const address = process.argv.slice(2).join(" ") || "100 main calgary";

const found = await houski<SearchAnswer<FoundHome>>("search", { query: address, max_results: 1 });
if (found.data.length === 0) {
  console.error("No property matched that address.");
  process.exit(1);
}
const home = found.data[0];

// Today and 12 months back, one month apart: 13 dates, each billed only where it has a value.
const answer = await houski<PredictAnswer>("predict", { property_id: home.property_id, fields: "estimate_replacement_cost", period: "month", last: 12 });

const predictions = [...answer.data[0].predictions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
const today = predictions[predictions.length - 1];
const aYearAgo = predictions[0];

console.log(`Address: ${home.address}`);
if (today.estimate_replacement_cost === undefined) {
  console.log("Houski has no rebuild cost for this home. It estimates one for houses, townhouses and duplexes in Canada and the United States.");
} else {
  console.log(`Estimated rebuild cost on ${today.date}: ${today.estimate_replacement_cost}`);
  console.log(`Estimated rebuild cost on ${aYearAgo.date}: ${aYearAgo.estimate_replacement_cost ?? "not known"}`);
}

console.log(`Cost: ${found.cost_cents + answer.cost_cents} cents`);
