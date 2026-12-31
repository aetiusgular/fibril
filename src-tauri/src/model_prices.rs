//! What models cost at API prices, from LiteLLM's public list. It is read when
//! the person asks for an estimate, and then kept for a week.

use std::io::Read;
use std::path::Path;
use std::time::{Duration, SystemTime};

use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

const LIST: &str =
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const KEPT: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MOST_BYTES: u64 = 40 * 1024 * 1024;

/// Only what the calculation reads, about a tenth of the list.
fn prices_only(list: &Value) -> Option<Value> {
    let mut out = Map::new();
    for (name, entry) in list.as_object()? {
        let Some(entry) = entry.as_object() else {
            continue;
        };
        let kept: Map<String, Value> = entry
            .iter()
            .filter(|(key, _)| {
                key.starts_with("input_cost_per_token")
                    || key.starts_with("output_cost_per_token")
                    || key.starts_with("cache_read_input_token_cost")
                    || key.starts_with("cache_creation_input_token_cost")
                    || matches!(key.as_str(), "alias_of" | "provider_specific_entry")
            })
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        if !kept.is_empty() {
            out.insert(name.clone(), Value::Object(kept));
        }
    }
    (!out.is_empty()).then_some(Value::Object(out))
}

fn kept(path: &Path, now: SystemTime) -> Option<(String, bool)> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&text).ok()?.as_object()?;
    let at = std::fs::metadata(path).ok()?.modified().ok()?;
    let fresh = now.duration_since(at).is_ok_and(|age| age < KEPT);
    Some((text, fresh))
}

fn fetch() -> Result<String, String> {
    let response = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .build()
        .get(LIST)
        .set("User-Agent", crate::PRODUCT_NAME)
        .call()
        .map_err(|error| format!("The price list could not be read: {error}"))?;
    let mut text = String::new();
    response
        .into_reader()
        .take(MOST_BYTES)
        .read_to_string(&mut text)
        .map_err(|error| format!("The price list could not be read: {error}"))?;
    let list: Value = serde_json::from_str(&text)
        .map_err(|_| "The price list came in a form this app does not know.".to_string())?;
    prices_only(&list)
        .map(|list| list.to_string())
        .ok_or_else(|| "The price list was empty.".into())
}

#[tauri::command(async)]
pub fn model_prices(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let path = dir.join("model-prices.json");
    let old = kept(&path, SystemTime::now());
    if let Some((text, true)) = &old {
        return Ok(text.clone());
    }
    match (fetch(), old) {
        (Ok(text), _) => {
            let _ = std::fs::create_dir_all(&dir);
            let _ = std::fs::write(&path, &text);
            Ok(text)
        }
        // Prices of last week are better than none.
        (Err(_), Some((text, _))) => Ok(text),
        (Err(error), None) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_prices_are_kept_and_for_a_week() {
        let list = json!({
            "sample": "text",
            "a": {"input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6, "max_tokens": 5, "source": "https://x"},
            "b": {"mode": "image"},
            "c": {"alias_of": "a"},
        });
        let kept_list = prices_only(&list).unwrap();
        assert_eq!(
            kept_list,
            json!({"a": {"input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6}, "c": {"alias_of": "a"}})
        );
        assert!(prices_only(&json!([])).is_none());
        assert!(prices_only(&json!({})).is_none());

        let path = std::env::temp_dir().join(format!("fibril-prices-{}", uuid::Uuid::new_v4()));
        assert!(kept(&path, SystemTime::now()).is_none());
        std::fs::write(&path, "not json").unwrap();
        assert!(kept(&path, SystemTime::now()).is_none());
        std::fs::write(&path, kept_list.to_string()).unwrap();
        assert!(kept(&path, SystemTime::now()).unwrap().1);
        assert!(!kept(&path, SystemTime::now() + KEPT).unwrap().1);
        std::fs::remove_file(&path).unwrap();
    }
}
