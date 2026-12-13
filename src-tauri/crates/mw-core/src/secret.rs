//! Token protection. New tokens: Windows DPAPI (user scope) -> `dpapi1:<base64>`.
//! Legacy tokens written by Electron `safeStorage` (Chromium os_crypt: `v10` + AES-256-GCM,
//! key DPAPI-wrapped inside `%APPDATA%\moonweel-launcher\Local State`) are still readable,
//! so existing Microsoft logins survive the Electron -> Rust migration.
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use once_cell::sync::OnceCell;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

const PREFIX: &str = "dpapi1:";

fn dpapi_protect(data: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out).ok()?;
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out.pbData as *mut _));
        Some(v)
    }
}

fn dpapi_unprotect(data: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out).ok()?;
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out.pbData as *mut _));
        Some(v)
    }
}

pub fn protect_token(plain: &str) -> String {
    if plain.is_empty() {
        return String::new();
    }
    match dpapi_protect(plain.as_bytes()) {
        Some(enc) => format!("{}{}", PREFIX, B64.encode(enc)),
        None => String::new(),
    }
}

pub fn unprotect_token(enc: &str) -> String {
    if enc.is_empty() {
        return String::new();
    }
    if let Some(rest) = enc.strip_prefix(PREFIX) {
        return B64
            .decode(rest)
            .ok()
            .and_then(|b| dpapi_unprotect(&b))
            .and_then(|b| String::from_utf8(b).ok())
            .unwrap_or_default();
    }
    legacy_safe_storage_decrypt(enc).unwrap_or_default()
}

static LEGACY_KEY: OnceCell<Option<Vec<u8>>> = OnceCell::new();

fn legacy_key() -> Option<Vec<u8>> {
    LEGACY_KEY
        .get_or_init(|| {
            let ls = crate::paths::legacy_electron_user_data().join("Local State");
            let txt = std::fs::read_to_string(ls).ok()?;
            let v: serde_json::Value = serde_json::from_str(&txt).ok()?;
            let k64 = v.get("os_crypt")?.get("encrypted_key")?.as_str()?;
            let raw = B64.decode(k64).ok()?;
            let wrapped = raw.strip_prefix(b"DPAPI")?;
            dpapi_unprotect(wrapped)
        })
        .clone()
}

fn legacy_safe_storage_decrypt(enc_b64: &str) -> Option<String> {
    let data = B64.decode(enc_b64).ok()?;
    if data.len() > 3 + 12 + 16 && (data.starts_with(b"v10") || data.starts_with(b"v11")) {
        let key = legacy_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let nonce = Nonce::from_slice(&data[3..15]);
        let plain = cipher.decrypt(nonce, &data[15..]).ok()?;
        return String::from_utf8(plain).ok();
    }
    // Very old Chromium builds stored raw DPAPI blobs
    dpapi_unprotect(&data).and_then(|b| String::from_utf8(b).ok())
}

/// True when the stored value is a legacy Electron blob that should be re-encrypted with DPAPI.
pub fn is_legacy(enc: &str) -> bool {
    !enc.is_empty() && !enc.starts_with(PREFIX)
}
