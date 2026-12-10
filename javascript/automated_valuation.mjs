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

Usage: node automated_valuation.mjs "100 main calgary"
       node automated_valuation.mjs "100 main calgary" --yes
*/

const API_URL = process.env.HOUSKI_API_URL ?? "https://api.houski.ca";
const API_KEY = process.env.HOUSKI_API_KEY;
if (!API_KEY) {
  console.error("Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api");
  process.exit(1);
}

// Send one GET request to the Houski API and return the parsed JSON answer.
async function houski(endpoint, parameters = {}) {
  const query = new URLSearchParams({ api_key: API_KEY, ...parameters });
  const response = await fetch(`${API_URL}/${endpoint}?${query}`);
  if (!response.ok) {
    console.error(`Houski answered ${response.status}: ${await response.text()}`);
    process.exit(1);
  }
  return response.json();
}

// The confidence score and, where the valuation has one, the confidence data score: the share,
// from 0 to 100, of what the valuing model relies on for this home that comes from recorded
// facts rather than estimates. A valuation with no estimate leaves it out.
function confidences(valuation) {
  if (valuation.confidence_data_score === undefined) {
    return `confidence ${valuation.confidence_score}`;
  }
  return `confidence ${valuation.confidence_score}, confidence data score ${valuation.confidence_data_score}`;
}

const argumentsGiven = process.argv.slice(2).filter((argument) => argument !== "--yes");
const approved = process.argv.slice(2).includes("--yes");
const address = argumentsGiven.join(" ") || "100 main calgary";

const found = await houski("search", { query: address, max_results: 1 });
if (found.data.length === 0) {
  console.error("No property matched that address.");
  process.exit(1);
}
const home = found.data[0];

// price_quote=true returns what the valuation would cost, and charges nothing.
const quote = await houski("avm", { property_id: home.property_id, price_quote: "true" });
console.log(`A valuation of ${home.address} costs ${quote.cost_cents} cents.`);

// Never run a valuation without the yes of the person who pays for it.
if (!approved) {
  console.error("Run again with --yes to buy the valuation.");
  process.exit(1);
}

const answer = await houski("avm", { property_id: home.property_id });
const valuation = answer.data;

console.log(`Valued on ${valuation.valuation_date}`);
for (const field of ["estimate_sale_price", "estimate_list_price", "estimate_rent_monthly"]) {
  console.log(`${field}: ${valuation[field].value} (${confidences(valuation[field])})`);
}
// The estimated rebuild cost is null for a home other than a house, townhouse or duplex in Canada or the United States.
const rebuildCost = valuation.estimate_replacement_cost;
if (rebuildCost === null || rebuildCost === undefined) {
  console.log("estimate_replacement_cost: none for this home");
} else {
  console.log(`estimate_replacement_cost: ${rebuildCost.value} (${confidences(rebuildCost)})`);
}
for (const flag of valuation.property_warning_flags) {
  console.log(`Warning, ${flag.warning}: ${flag.description}`);
}
console.log(`Report: ${answer.url}`);
console.log(`Cost: ${answer.cost_cents} cents`);
