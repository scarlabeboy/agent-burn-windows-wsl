use serde_json::{Value, json};

use crate::{
    TimestampMs,
    adapter::{claude, codex, cursor},
    utc_now,
};

/// Private app collector protocol. Never scan logs or label a cached limit as live.
pub(super) fn snapshot(agent: &str, offline: bool) -> Option<Value> {
    let (used, minutes, reset) = match agent {
        "codex" => {
            let limits = codex::usage_limits(offline)?;
            let window = limits.weekly_window()?;
            let now = utc_now();
            let mut weekly = reading(
                agent,
                window.used_percent,
                window.window_minutes,
                TimestampMs::from_unix_seconds(window.resets_at?)?,
                now,
            )?;
            if let Some(session) = limits.session_window().and_then(|session| {
                reading(
                    agent,
                    session.used_percent,
                    session.window_minutes,
                    TimestampMs::from_unix_seconds(session.resets_at?)?,
                    now,
                )
            }) {
                weekly["sessionWindow"] = session["window"].clone();
            }
            // The app warns two days before the access token ends, if Codex is not started by then.
            if let Some(ends_at) = codex::access_token_expires_at() {
                weekly["signInEndsAt"] = json!(ends_at.as_millis());
            }
            return Some(weekly);
        }
        "claude" => {
            let (limits, now) = claude::live_usage_limits(offline)?;
            let window = limits.seven_day?;
            let mut weekly = reading(agent, window.utilization, 10080, window.resets_at?, now)?;
            if let Some(session) = limits.five_hour.and_then(|session| {
                reading(agent, session.utilization, 300, session.resets_at?, now)
            }) {
                weekly["sessionWindow"] = session["window"].clone();
            }
            // The app warns a few days before the sign-in can no longer be renewed.
            if let Some(ends_at) = claude::sign_in_ends_at() {
                weekly["signInEndsAt"] = json!(ends_at.as_millis());
            }
            return Some(weekly);
        }
        "cursor" => {
            let account = cursor::load_account(offline)?;
            cursor::live_window(&account, utc_now())?
        }
        _ => return None,
    };
    reading(agent, used, minutes, reset, utc_now())
}

/// Why the quota is missing when the sign-in has ended, so the app says what brings it back
/// instead of a generic failure: `/login` for Claude Code (its sign-in can no longer be renewed),
/// starting Codex for Codex (its access token expired; Codex renews it when it starts). `None`
/// when the sign-in has not ended or is undated.
pub(super) fn sign_in_ended_reading(agent: &str, offline: bool) -> Option<Value> {
    if offline {
        return None;
    }
    let now = utc_now();
    let ends_at = match agent {
        "claude" => claude::sign_in_ended_at(now),
        "codex" => codex::access_token_expires_at(),
        _ => None,
    };
    sign_in_ended(agent, ends_at, now)
}

fn sign_in_ended(agent: &str, ends_at: Option<TimestampMs>, now: TimestampMs) -> Option<Value> {
    let ends_at = ends_at.filter(|ends_at| *ends_at <= now)?;
    Some(json!({
        "agent": agent,
        "observedAt": now.as_millis(),
        "signInEndedAt": ends_at.as_millis(),
    }))
}

/// Cursor promo credits are optional. A skip payload keeps collection green
/// when the signed-in account has no burning promotional grant.
pub(super) fn cursor_snapshot(offline: bool) -> Value {
    snapshot("cursor", offline).unwrap_or_else(|| {
        json!({
            "agent": "cursor",
            "observedAt": utc_now().as_millis(),
        })
    })
}

fn reading(
    agent: &str,
    used: f64,
    minutes: u64,
    reset: TimestampMs,
    now: TimestampMs,
) -> Option<Value> {
    let duration = i64::try_from(minutes).ok()?.checked_mul(60_000)?;
    let start = reset.checked_sub_millis(duration)?;
    if duration == 0
        || !used.is_finite()
        || !(0.0..=100.0).contains(&used)
        || now < start
        || now >= reset
    {
        return None;
    }
    Some(json!({
        "agent": agent,
        "observedAt": now.as_millis(),
        "window": {
            "windowMinutes": minutes,
            "usedPercent": used,
            "elapsedPercent": now.duration_since(start) as f64 / duration as f64 * 100.0,
            "apiEquivalentSpent": 0
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_sign_in_that_can_no_longer_be_renewed() {
        let now = TimestampMs::from_unix_seconds(1_800_000_000).unwrap();
        let before = now.checked_sub_millis(60_000).unwrap();
        let after = now.checked_add_millis(60_000).unwrap();
        let ended = sign_in_ended("claude", Some(before), now).unwrap();
        assert_eq!(ended["agent"], "claude");
        assert_eq!(ended["signInEndedAt"], before.as_millis());
        assert!(ended.get("window").is_none());
        assert_eq!(sign_in_ended("codex", Some(before), now).unwrap()["agent"], "codex");
        assert!(sign_in_ended("claude", Some(after), now).is_none());
        assert!(sign_in_ended("claude", None, now).is_none());
    }

    #[test]
    fn rejects_expired_and_invalid_live_windows() {
        let now = TimestampMs::from_unix_seconds(1_800_000_000).unwrap();
        assert!(reading("codex", 14.0, 10080, now, now).is_none());
        let reset = now.checked_add_millis(86_400_000).unwrap();
        assert!(reading("codex", -1.0, 10080, reset, now).is_none());
        assert!(reading("codex", 101.0, 10080, reset, now).is_none());
        let output = reading("codex", 14.0, 10080, reset, now).unwrap();
        assert_eq!(output["observedAt"], now.as_millis());
        assert_eq!(output["window"]["usedPercent"], 14.0);
    }

    #[test]
    fn five_hour_reading_reports_elapsed_share_of_the_session() {
        let now = TimestampMs::from_unix_seconds(1_800_000_000).unwrap();
        let reset = now.checked_add_millis(3 * 3_600_000).unwrap();
        let output = reading("claude", 46.0, 300, reset, now).unwrap();
        assert_eq!(output["window"]["windowMinutes"], 300);
        assert_eq!(output["window"]["elapsedPercent"], 40.0);
    }
}
