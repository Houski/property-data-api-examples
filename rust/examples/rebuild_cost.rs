//! Get the estimated rebuild cost of a home with the Houski property data API.
//!
//! The estimated rebuild cost is what it would cost today to build the home new,
//! on the land it already sits on, without the price of the land. Insurers call
//! it the replacement cost. Houski estimates it for houses, townhouses and
//! duplexes in Canada and the United States, and leaves it out for every other
//! home. A value left out is not billed.
//!
//! Finds a home by its address, then asks /predict for its rebuild cost today and
//! a year ago, each in the dollars of its own date.
//!
//! Usage: cargo run -r --example rebuild_cost -- "100 main calgary"

use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::env;

/// Send one GET request to the Houski API and return the parsed JSON answer.
fn houski<Answer: DeserializeOwned>(endpoint: &str, parameters: &[(&str, &str)]) -> Answer {
    let api_url = env::var("HOUSKI_API_URL").unwrap_or_else(|_| "https://api.houski.ca".to_string());
    let api_key = match env::var("HOUSKI_API_KEY") {
        Ok(api_key) => api_key,
        Err(_) => {
            eprintln!("Set HOUSKI_API_KEY first. Keys come from https://www.houski.ca/dashboard/api");
            std::process::exit(1);
        }
    };
    let mut request = ureq::get(&format!("{api_url}/{endpoint}")).query("api_key", &api_key);
    for (name, value) in parameters {
        request = request.query(name, value);
    }
    match request.call() {
        Ok(response) => response.into_json().expect("the answer has the documented shape"),
        Err(ureq::Error::Status(code, response)) => {
            eprintln!("Houski answered {code}: {}", response.into_string().unwrap_or_default());
            std::process::exit(1);
        }
        Err(error) => {
            eprintln!("The request did not reach Houski: {error}");
            std::process::exit(1);
        }
    }
}

// /search: the best matches first, with one match score per result in match_meta.
#[derive(Deserialize)]
struct SearchAnswer {
    data: Vec<FoundHome>,
    match_meta: Vec<MatchMeta>,
    result_total: u64,
    error: String,
    time_ms: u64,
    cost_cents: f64,
    cache_hit: bool,
    price_quote: bool,
}

// With no select, a row carries only address and property_id.
#[derive(Deserialize)]
struct FoundHome {
    address: String,
    property_id: String,
}

/// The match score of one result.
#[derive(Deserialize)]
struct MatchMeta {
    property_id: String,
    match_value: f64,
}

// /predict: one entry per property, each with one prediction per date.
#[derive(Deserialize)]
struct PredictAnswer {
    data: Vec<PropertyPredictions>,
    result_total: u64,
    error: String,
    time_ms: u64,
    cost_cents: f64,
    cache_hit: bool,
    price_quote: bool,
}

/// The modelled values of one property, one prediction per date.
#[derive(Deserialize)]
struct PropertyPredictions {
    property_id: String,
    predictions: Vec<Prediction>,
}

/// The rebuild cost of a property on one date, left out where the home has none.
#[derive(Deserialize)]
struct Prediction {
    date: String,
    estimate_replacement_cost: Option<f64>,
}

/// The value as text, or the fallback where the home has none.
fn shown<Shown: std::fmt::Display>(value: &Option<Shown>, fallback: &str) -> String {
    match value {
        Some(value) => value.to_string(),
        None => fallback.to_string(),
    }
}

fn main() {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let address = match arguments.is_empty() {
        true => "100 main calgary".to_string(),
        false => arguments.join(" "),
    };

    let found: SearchAnswer = houski("search", &[("query", address.as_str()), ("max_results", "1")]);
    let home = match found.data.first() {
        Some(home) => home,
        None => {
            eprintln!("No property matched that address.");
            std::process::exit(1);
        }
    };

    // Today and 12 months back, one month apart: 13 dates, each billed only where it has a value.
    let answer: PredictAnswer = houski(
        "predict",
        &[("property_id", home.property_id.as_str()), ("fields", "estimate_replacement_cost"), ("period", "month"), ("last", "12")],
    );

    let mut predictions: Vec<&Prediction> = answer.data[0].predictions.iter().collect();
    predictions.sort_by(|earlier, later| earlier.date.cmp(&later.date));
    let (today, a_year_ago) = match (predictions.last(), predictions.first()) {
        (Some(today), Some(a_year_ago)) => (*today, *a_year_ago),
        _ => {
            eprintln!("Houski answered no dates for that home.");
            std::process::exit(1);
        }
    };

    println!("Address: {}", home.address);
    match today.estimate_replacement_cost {
        None => println!("Houski has no rebuild cost for this home. It estimates one for houses, townhouses and duplexes in Canada and the United States."),
        Some(cost) => {
            println!("Estimated rebuild cost on {}: {cost}", today.date);
            println!("Estimated rebuild cost on {}: {}", a_year_ago.date, shown(&a_year_ago.estimate_replacement_cost, "not known"));
        }
    }

    println!("Cost: {} cents", found.cost_cents + answer.cost_cents);
}
