//! Check how far to trust a field in a city with the Houski property data API.
//!
//! Before buying a field for a market, ask /accuracy where its values come from
//! there and how close the values Houski fills in are to the real ones. Each row
//! is one field in one place: the share of values read from a public record
//! (document), observed, entered by a user or inferred by Houski, and how the
//! values Houski fills from nearby homes did on a test against known values.
//!
//! /accuracy measures every field that has a _source field of its own. The
//! estimated prices (the estimate_* fields) have none, so they are not in it. The
//! accuracy of the valuation models behind them is on https://www.houski.ca/avm-info
//!
//! Usage: cargo run -r --example check_field_accuracy -- ca ab calgary

use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::env;

/// A count filled with its most common value nearby, and a measure filled with its median nearby.
const FIELDS: [&str; 2] = ["bedroom", "interior_sq_m"];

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

/// The answer of /accuracy: one row per field and place. measured_on is the day
/// the measurement ran. https://www.houski.ca/api-documentation/accuracy
/// explains how every key of a row is worked out.
#[derive(Deserialize)]
struct AccuracyAnswer {
    data: Vec<FieldAccuracy>,
    result_total: u64,
    pagination: Pagination,
    measured_on: String,
    error: String,
    time_ms: u64,
    cost_cents: f64,
    cache_hit: bool,
    price_quote: bool,
}

#[derive(Deserialize)]
struct Pagination {
    current_page: u64,
    page_total: u64,
    has_next_page: bool,
    has_previous_page: bool,
}

/// One field in one place. A key that does not apply to the row, or has no
/// value, is left out, so it is an Option. Every _percent key is a fraction
/// from 0 to 1.
#[derive(Deserialize)]
struct FieldAccuracy {
    field: String,
    /// country, province, city or community: the level of the place the row describes.
    resolution: String,
    country_abbreviation: String,
    province_abbreviation: Option<String>,
    city: Option<String>,
    community: Option<String>,
    properties: u64,
    properties_with_a_value: u64,
    properties_with_a_document_value: u64,
    properties_with_an_observed_value: u64,
    properties_with_a_user_value: u64,
    properties_with_an_inferred_value: u64,
    document_percent: Option<f64>,
    observed_percent: Option<f64>,
    user_percent: Option<f64>,
    inferred_percent: Option<f64>,
    /// mode or median: what a filled value takes from the known values nearby.
    aggregation: String,
    test_properties: u64,
    test_properties_filled: u64,
    correct_percent: Option<f64>,
    baseline_correct_percent: Option<f64>,
    median_absolute_error: Option<f64>,
    p90_absolute_error: Option<f64>,
    median_signed_error: Option<f64>,
    median_error_percent: Option<f64>,
    p90_error_percent: Option<f64>,
    baseline_median_absolute_error: Option<f64>,
    baseline_median_error_percent: Option<f64>,
}

/// A fraction from 0 to 1 as a percent, or a note where the row has none.
fn shown_percent(fraction: Option<f64>) -> String {
    match fraction {
        Some(fraction) => format!("{:.0}%", fraction * 100.0),
        None => "(not measured)".to_string(),
    }
}

/// A measure in the field's own unit, or a note where the row has none.
fn shown(value: Option<f64>) -> String {
    match value {
        Some(value) => value.to_string(),
        None => "(not measured)".to_string(),
    }
}

fn main() {
    let mut arguments = env::args().skip(1);
    let country = arguments.next().unwrap_or_else(|| "ca".to_string());
    let province = arguments.next().unwrap_or_else(|| "ab".to_string());
    let city = arguments.next().unwrap_or_else(|| "calgary".to_string());
    let select = FIELDS.join(",");

    let answer: AccuracyAnswer = houski(
        "accuracy",
        &[
            ("country_abbreviation", country.as_str()),
            ("province_abbreviation", province.as_str()),
            ("city", city.as_str()),
            ("select", select.as_str()),
        ],
    );

    println!("Measured on {}", answer.measured_on);

    for row in &answer.data {
        let place: Vec<&str> = [row.community.as_deref(), row.city.as_deref(), row.province_abbreviation.as_deref(), Some(row.country_abbreviation.as_str())]
            .into_iter()
            .flatten()
            .filter(|part| !part.is_empty())
            .collect();
        println!("\n{} in {}", row.field, place.join(", "));
        // A city with too few test homes for a field is answered with its province's row.
        if row.resolution != "city" {
            println!("  The city has too few test homes for this field, so this is the {}'s row.", row.resolution);
        }

        println!("  {} of {} homes have a value", row.properties_with_a_value, row.properties);
        println!(
            "  Read from a public record {}, observed {}, entered by a user {}, inferred by Houski {}",
            shown_percent(row.document_percent),
            shown_percent(row.observed_percent),
            shown_percent(row.user_percent),
            shown_percent(row.inferred_percent)
        );
        // exclude=inferred on /properties leaves out exactly the inferred share.
        println!("  exclude=inferred would leave out {} of the values", shown_percent(row.inferred_percent));

        // The accuracy keys describe the values Houski fills from nearby homes. A tenth of the known values is
        // hidden, filled from nearby homes, and compared with the real value. The baseline is the
        // plain guess for the whole place, so the gap to it is what filling from nearby homes adds.
        match (row.test_properties_filled, row.aggregation.as_str()) {
            (0, _) => println!("  No test home was filled here, so the fill is not measured."),
            (_, "mode") => println!(
                "  A value filled from nearby homes is right for {} of the test homes, against {} for the most common value of the place",
                shown_percent(row.correct_percent),
                shown_percent(row.baseline_correct_percent)
            ),
            // The errors are in the field's own unit, square metres for interior_sq_m.
            // A positive median_signed_error means the filled values run high, a negative one that they run low.
            _ => {
                println!(
                    "  A value filled from nearby homes is off by {} ({}) in the median, against {} ({}) for the median of the place",
                    shown(row.median_absolute_error),
                    shown_percent(row.median_error_percent),
                    shown(row.baseline_median_absolute_error),
                    shown_percent(row.baseline_median_error_percent)
                );
                println!(
                    "  Nine in ten are within {}, and the median of the filled value less the real one is {}",
                    shown(row.p90_absolute_error),
                    shown(row.median_signed_error)
                );
            }
        }
    }

    println!("\nCost: {} cents", answer.cost_cents);
}
