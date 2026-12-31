//! Dates and times, by way of `jiff`: the few forms the app writes and reads.
//!
//! Every form here is one that is already on disk — in catalogues, sidecars,
//! folder names and logs — and some are compared as text, so they have to stay
//! exactly as they are.

use jiff::civil::{date, DateTime};
use jiff::tz::TimeZone;
use jiff::{Timestamp, ZonedDateTime};

/// The time now where the computer is, for logs and names a person reads.
pub fn local_now() -> ZonedDateTime {
    Timestamp::now().to_zoned_datetime(zone())
}

/// Unix seconds as the local clock showed them, or `None` past the year 9999.
pub fn local(unix_seconds: i64) -> Option<ZonedDateTime> {
    let at = Timestamp::from_second(unix_seconds).ok()?;
    Some(at.to_zoned_datetime(zone()))
}

/// The computer's time zone. On Windows that is what Settings says, never a
/// `TZ` variable some other tool wanted: Windows itself ignores it. The zones'
/// rules are built into the Windows app, and come from the system elsewhere.
fn zone() -> TimeZone {
    if cfg!(windows) {
        TimeZone::try_system_with_tz_env(None).unwrap_or(TimeZone::UTC)
    } else {
        TimeZone::system()
    }
}

/// The time now as the catalogue keeps when something happened.
pub fn utc_now() -> String {
    rfc3339(Timestamp::now())
}

/// RFC 3339 in UTC as `2026-12-31T12:04:05.123456789+00:00`: `+00:00` rather
/// than `Z`, and no fraction or three, six or nine digits of it, whichever is
/// the fewest that lose nothing. Existing catalogues hold this form, and lists
/// are sorted by it as text.
fn rfc3339(at: Timestamp) -> String {
    let at = at.to_zoned_datetime(TimeZone::UTC);
    let seconds = at.strftime("%Y-%m-%dT%H:%M:%S");
    match at.subsec_nanosecond() {
        0 => format!("{seconds}+00:00"),
        n if n % 1_000_000 == 0 => format!("{seconds}.{:03}+00:00", n / 1_000_000),
        n if n % 1_000 == 0 => format!("{seconds}.{:06}+00:00", n / 1_000),
        n => format!("{seconds}.{n:09}+00:00"),
    }
}

/// `text` as a date and time with no zone, in a `strptime` format.
pub fn parse(text: &str, format: &str) -> Option<DateTime> {
    // Any kind of space counts as one: jiff knows only the ASCII ones.
    let text: String = text
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect();
    let text = text.trim_start();
    // jiff reads "- 5" as a year; a sign belongs to the digit after it.
    if let Some(year) = text.strip_prefix(['+', '-']) {
        if !year.starts_with(|c: char| c.is_ascii_digit()) {
            return None;
        }
    }
    DateTime::strptime(format, text).ok()
}

/// Seconds since 1970 on a clock that is on UTC, a fraction rounded down.
/// Not by way of `Timestamp`, whose range ends a day before the year 9999 does.
pub fn unix_seconds(at: DateTime) -> i64 {
    let since = at.duration_since(date(1970, 1, 1).at(0, 0, 0, 0));
    since.as_secs() - i64::from(since.subsec_nanos() < 0)
}

/// An RFC 3339 time as Unix seconds, a fraction rounded down. Strict, where
/// jiff's own parser also takes offsets without a colon, zone names and more.
pub fn parse_rfc3339(text: &str) -> Option<i64> {
    let head = text.get(..19)?;
    let shaped = head.bytes().enumerate().all(|(i, b)| match i {
        4 | 7 => b == b'-',
        10 => matches!(b, b'T' | b't' | b' '),
        13 | 16 => b == b':',
        _ => b.is_ascii_digit(),
    });
    if !shaped {
        return None;
    }
    let at = parse(
        &format!("{} {}", &head[..10], &head[11..]),
        "%Y-%m-%d %H:%M:%S",
    )?;
    let mut zone = &text[19..];
    if let Some(fraction) = zone.strip_prefix('.') {
        zone = fraction.trim_start_matches(|c: char| c.is_ascii_digit());
        if zone.len() == fraction.len() {
            return None;
        }
    }
    Some(unix_seconds(at) - offset_seconds(zone)?)
}

/// `Z` or `+01:00` as seconds ahead of UTC.
fn offset_seconds(zone: &str) -> Option<i64> {
    if matches!(zone, "Z" | "z") {
        return Some(0);
    }
    // A true minus sign too, which ISO 8601 prefers.
    let (sign, clock) = match zone.strip_prefix('+') {
        Some(rest) => (1, rest),
        None => (-1, zone.strip_prefix(['-', '\u{2212}'])?),
    };
    let &[h1, h2, b':', m1, m2] = clock.as_bytes() else {
        return None;
    };
    let two = |a: u8, b: u8| {
        (a.is_ascii_digit() && b.is_ascii_digit()).then(|| i64::from((a - b'0') * 10 + (b - b'0')))
    };
    let (hours, minutes) = (two(h1, h2)?, two(m1, m2)?);
    (hours < 24 && minutes < 60).then_some(sign * (hours * 3600 + minutes * 60))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The digits of the fraction vary, and the zone is never `Z`: rows of
    /// existing catalogues are sorted against these as text.
    #[test]
    fn a_time_is_written_as_existing_catalogues_have_it() {
        let at = |nanos| rfc3339(Timestamp::new(1_767_182_645, nanos).unwrap());
        assert_eq!(at(0), "2025-12-31T12:04:05+00:00");
        assert_eq!(at(120_000_000), "2025-12-31T12:04:05.120+00:00");
        assert_eq!(at(120_400_000), "2025-12-31T12:04:05.120400+00:00");
        assert_eq!(at(100), "2025-12-31T12:04:05.000000100+00:00");
    }

    #[test]
    fn only_a_whole_rfc3339_time_is_read() {
        let noon = Some(1_767_182_400);
        for text in [
            "2025-12-31T12:00:00Z",
            "2025-12-31 12:00:00.999z",
            "2025-12-31t13:30:00+01:30",
            "2025-12-31T11:00:00\u{2212}01:00",
        ] {
            assert_eq!(parse_rfc3339(text), noon, "{text}");
        }
        for text in [
            "2025-12-31T12:00:00",
            "2025-12-31T13:00:00+01",
            "2025-12-31T13:00:00+0100",
            "2025-12-31T12:00:00Z[UTC]",
            "2025-12-31T12:00:00.Z",
            "2025-12-31T12:00Z",
            "2025-2-31T12:00:00Z",
            "2025-02-31T12:00:00Z",
        ] {
            assert_eq!(parse_rfc3339(text), None, "{text}");
        }
        // Rounded down, not towards 1970.
        assert_eq!(parse_rfc3339("1969-12-31T23:59:59.25Z"), Some(-1));
    }
}
