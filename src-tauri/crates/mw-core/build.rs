// Embeds the launcher API signing secret XOR-masked into the binary (never logged, never committed).
use std::{env, fs, path::PathBuf};

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let secret_path = manifest.join("../../../electron/.signing-secret");
    println!("cargo:rerun-if-changed={}", secret_path.display());
    println!("cargo:rerun-if-env-changed=MOONWEEL_SIGNING_KEY");
    let secret = env::var("MOONWEEL_SIGNING_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| fs::read_to_string(&secret_path).ok().map(|s| s.trim().to_string()))
        .unwrap_or_else(|| "dev-placeholder-secret".to_string());

    // Cheap deterministic-per-build mask derived from time + pid (no extra build deps)
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9e3779b97f4a7c15)
        ^ ((std::process::id() as u64) << 17);
    let mut x = seed | 1;
    let mut mask = [0u8; 32];
    for b in mask.iter_mut() {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        *b = (x & 0xff) as u8;
    }
    let data: Vec<u8> = secret
        .as_bytes()
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ mask[i % mask.len()])
        .collect();
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("signing_key.rs");
    fs::write(
        out,
        format!(
            "const M: [u8; 32] = {:?};\nconst D: [u8; {}] = {:?};\n",
            mask,
            data.len(),
            data
        ),
    )
    .unwrap();
}
