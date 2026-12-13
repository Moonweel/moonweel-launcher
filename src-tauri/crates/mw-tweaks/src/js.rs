//! JavaScript value-coercion helpers used to port TS logic 1:1.
use serde_json::Value;

/// JS truthiness of a JSON value (`undefined` == `None`).
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// JS `Number#toString()` for finite values (integers print without a fraction).
pub fn fmt_number(f: f64) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if f.fract() == 0.0 && f.abs() < 1e21 {
        if f == 0.0 {
            return "0".into();
        }
        return format!("{}", f as i128);
    }
    format!("{}", f)
}

/// JS `String(v)`.
pub fn to_js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                fmt_number(n.as_f64().unwrap_or(f64::NAN))
            }
        }
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|x| if x.is_null() { String::new() } else { to_js_string(x) })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// JS `String(v || fallback)`.
pub fn str_or(v: Option<&Value>, fallback: &str) -> String {
    if truthy(v) {
        to_js_string(v.unwrap())
    } else {
        fallback.to_string()
    }
}

/// JS `Number(v)` (`undefined` -> NaN).
pub fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                return 0.0;
            }
            if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                return i64::from_str_radix(h, 16).map(|x| x as f64).unwrap_or(f64::NAN);
            }
            match t {
                "Infinity" | "+Infinity" => f64::INFINITY,
                "-Infinity" => f64::NEG_INFINITY,
                _ => {
                    // Rust accepts "inf"/"nan" which JS does not.
                    if t.chars().any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E') {
                        f64::NAN
                    } else {
                        t.parse::<f64>().unwrap_or(f64::NAN)
                    }
                }
            }
        }
        Some(Value::Array(a)) => match a.len() {
            0 => 0.0,
            1 => to_number(Some(&Value::String(to_js_string(&a[0])))),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// JS `Number(v || 0)`.
pub fn number_or_zero(v: Option<&Value>) -> f64 {
    if truthy(v) {
        to_number(v)
    } else {
        0.0
    }
}

fn is_js_ws(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// JS global `parseFloat(s)`.
pub fn parse_float(s: &str) -> f64 {
    let t = s.trim_start_matches(is_js_ws);
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if t[i..].starts_with("Infinity") {
        return if b.first() == Some(&b'-') { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    let start_digits = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut had_digits = i > start_digits;
    if i < b.len() && b[i] == b'.' {
        let dot = i;
        i += 1;
        let fs = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i > fs {
            had_digits = true;
        } else if !had_digits {
            i = dot;
        }
    }
    if !had_digits {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let es = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > es {
            i = j;
        }
    }
    let num = &t[..i];
    let num = num.strip_suffix('.').unwrap_or(num);
    num.parse::<f64>().unwrap_or(f64::NAN)
}

/// JS global `parseInt(s, 10)`.
pub fn parse_int(s: &str) -> f64 {
    let t = s.trim_start_matches(is_js_ws);
    let b = t.as_bytes();
    let mut i = 0;
    let neg = !b.is_empty() && b[0] == b'-';
    if !b.is_empty() && (b[0] == b'+' || b[0] == b'-') {
        i = 1;
    }
    let st = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == st {
        return f64::NAN;
    }
    let v = t[st..i].parse::<f64>().unwrap_or(f64::NAN);
    if neg {
        -v
    } else {
        v
    }
}

/// JS `Math.round` (ties toward +∞).
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// JS `Number#toFixed(digits)` (exact decimal expansion, ties away from zero).
pub fn to_fixed(x: f64, digits: usize) -> String {
    if !x.is_finite() {
        return fmt_number(x);
    }
    if x.abs() >= 1e21 {
        return fmt_number(x);
    }
    let neg = x < 0.0;
    let a = x.abs();
    // Exact decimal expansion of the double, then manual half-up rounding.
    let exact = format!("{:.*}", digits + 40, a);
    let (int_part, frac_part) = exact.split_once('.').unwrap_or((exact.as_str(), ""));
    let mut digits_vec: Vec<u8> = int_part.bytes().chain(frac_part.bytes().take(digits)).map(|c| c - b'0').collect();
    let next = frac_part.as_bytes().get(digits).map(|c| c - b'0').unwrap_or(0);
    if next >= 5 {
        let mut k = digits_vec.len();
        loop {
            if k == 0 {
                digits_vec.insert(0, 1);
                break;
            }
            k -= 1;
            if digits_vec[k] == 9 {
                digits_vec[k] = 0;
            } else {
                digits_vec[k] += 1;
                break;
            }
        }
    }
    let s: String = digits_vec.iter().map(|d| (d + b'0') as char).collect();
    let split = s.len() - digits;
    let mut out = String::new();
    let body = if digits > 0 { format!("{}.{}", &s[..split], &s[split..]) } else { s.clone() };
    let is_zero = digits_vec.iter().all(|d| *d == 0);
    if neg && !is_zero {
        out.push('-');
    }
    out.push_str(&body);
    out
}

/// JS `typeof v === 'boolean' ? v : None`.
pub fn as_bool(v: Option<&Value>) -> Option<bool> {
    v.and_then(Value::as_bool)
}

/// `Math.max(min, Math.min(max, Math.round(n)))` with `!isFinite(n) => min`.
pub fn clamp(n: f64, min: f64, max: f64) -> f64 {
    if !n.is_finite() {
        return min;
    }
    min.max(max.min(round(n)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed() {
        assert_eq!(to_fixed(0.125, 2), "0.13");
        assert_eq!(to_fixed(-0.25, 2), "-0.25");
        assert_eq!(to_fixed(1.0, 2), "1.00");
        assert_eq!(to_fixed(0.5, 2), "0.50");
        assert_eq!(to_fixed(0.999, 2), "1.00");
        assert_eq!(to_fixed(-0.0, 2), "0.00");
    }
    #[test]
    fn pf() {
        assert_eq!(parse_float("12"), 12.0);
        assert_eq!(parse_float(" 0.5abc"), 0.5);
        assert!(parse_float("\"0.5\"").is_nan());
        assert_eq!(parse_float(".5"), 0.5);
        assert_eq!(parse_float("5."), 5.0);
        assert_eq!(parse_int(" 12000x"), 12000.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(2.5), 3.0);
    }
}
