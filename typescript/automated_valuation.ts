/*
Get an automated valuation of a home with the Houski property data API.

Finds a home by its address, quotes the valuation for free, and runs it only
when --yes is given, because a valuation costs $5.00. The valuation holds the
estimated sale price, list price and monthly rent, each with a confidence
score and a confidence data score (how much of what its model relies on for
this home comes from recorded facts rather than estimates), plus warning
flags and a link to a report. For a house, townhouse or
duplex in Canada or the United States it also holds the estimated rebuild
cost: what it would cost today to build the home new on the land it sits on,
without the price of the land. It is null for every other home.

Usage: node automated_valuation.ts "100 main calgary"
       node automated_valuation.ts "100 main calgary" --yes

Node 22.18 or later runs a TypeScript file directly. On an older Node, use npx tsx automated_valuation.ts.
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

// One of the valuations of a home. confidence_data_score, from 0 to 100, is the
// share of what the valuing model relies on for this home that comes from
// recorded facts rather than estimates. A valuation with no estimate leaves it out.
interface SingleValuation {
  value: number;
  confidence_score: number;
  confidence_data_score?: number;
}

// The confidence score and, where the valuation has one, the confidence data score.
function confidences(valuation: SingleValuation): string {
  if (valuation.confidence_data_score === undefined) {
    return `confidence ${valuation.confidence_score}`;
  }
  return `confidence ${valuation.confidence_score}, confidence data score ${valuation.confidence_data_score}`;
}

// The valuation itself. It holds more keys than these, such as the facts of the home, a price history and the area's scores.
interface Valuation {
  property_id: string;
  valuation_date: string;
  estimate_sale_price: SingleValuation;
  estimate_list_price: SingleValuation;
  estimate_rent_monthly: SingleValuation;
  // The estimated rebuild cost, null for a home other than a house, townhouse or duplex in Canada or the United States.
  estimate_replacement_cost: SingleValuation | null;
  property_warning_flags: { warning: string; description: string }[];
}

// /avm: url is the link to the report of this valuation.
interface AvmAnswer extends AnswerEnvelope {
  data: Valuation;
  url: string;
}

const allArguments = process.argv.slice(2);
const approved = allArguments.includes("--yes");
const address = allArguments.filter((argument) => argument !== "--yes").join(" ") || "100 main calgary";

const found = await houski<SearchAnswer<FoundHome>>("search", { query: address, max_results: 1 });
if (found.data.length === 0) {
  console.error("No property matched that address.");
  process.exit(1);
}
const home = found.data[0];

// price_quote=true returns what the valuation would cost, and charges nothing.
const quote = await houski<AvmAnswer>("avm", { property_id: home.property_id, price_quote: "true" });
console.log(`A valuation of ${home.address} costs ${quote.cost_cents} cents.`);

// Never run a valuation without the yes of the person who pays for it.
if (!approved) {
  console.error("Run again with --yes to buy the valuation.");
  process.exit(1);
}

const answer = await houski<AvmAnswer>("avm", { property_id: home.property_id });
const valuation = answer.data;

console.log(`Valued on ${valuation.valuation_date}`);
for (const field of ["estimate_sale_price", "estimate_list_price", "estimate_rent_monthly"] as const) {
  console.log(`${field}: ${valuation[field].value} (${confidences(valuation[field])})`);
}
const rebuildCost = valuation.estimate_replacement_cost;
if (rebuildCost === null) {
  console.log("estimate_replacement_cost: none for this home");
} else {
  console.log(`estimate_replacement_cost: ${rebuildCost.value} (${confidences(rebuildCost)})`);
}
for (const flag of valuation.property_warning_flags) {
  console.log(`Warning, ${flag.warning}: ${flag.description}`);
}
console.log(`Report: ${answer.url}`);
console.log(`Cost: ${answer.cost_cents} cents`);
