//! HWID — byte-identical to the Electron build (`electron/hwid.ts`) so reward/ban state carries over.
use crate::store::total_memory_bytes;
use once_cell::sync::OnceCell;
use sha2::{Digest, Sha256};
use winreg::enums::HKEY_LOCAL_MACHINE;
use winreg::RegKey;

static HWID: OnceCell<String> = OnceCell::new();
static BOARD: OnceCell<String> = OnceCell::new();

fn reg_str(path: &str, name: &str) -> String {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    match hklm.open_subkey(path) {
        Ok(k) => {
            if let Ok(s) = k.get_value::<String, _>(name) {
                return s.trim().to_string();
            }
            if let Ok(n) = k.get_value::<u32, _>(name) {
                return format!("0x{:x}", n);
            }
            String::new()
        }
        Err(_) => String::new(),
    }
}

/// Node `os.cpus()[0].model` on Windows == `ProcessorNameString` (trimmed).
pub fn cpu_model() -> String {
    let m = reg_str(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString");
    if m.is_empty() { "cpu".into() } else { m }
}

pub fn logical_cores() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(0)
}

pub fn machine_hwid(fallback_id: &str) -> String {
    HWID.get_or_init(|| {
        let guid = reg_str(r"SOFTWARE\Microsoft\Cryptography", "MachineGuid");
        let cpu = cpu_model();
        let cores = logical_cores();
        let seed = if !guid.is_empty() {
            format!("mw-win:{}:{}:{}", guid, cpu, cores)
        } else {
            format!("mw-fb:{}:{}:{}", fallback_id, cpu, cores)
        };
        hex::encode(Sha256::digest(seed.as_bytes()))
    })
    .clone()
}

pub fn secondary_board_id() -> String {
    BOARD
        .get_or_init(|| {
            let hw = reg_str(r"SYSTEM\HardwareConfig", "LastConfig");
            let bios = r"HARDWARE\DESCRIPTION\System\BIOS";
            let parts: Vec<String> = [
                hw.clone(),
                reg_str(bios, "BaseBoardProduct"),
                reg_str(bios, "BaseBoardSerialNumber"),
                reg_str(bios, "SystemProductName"),
                reg_str(bios, "BIOSReleaseDate"),
            ]
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
            if hw.is_empty() && parts.len() < 2 {
                return String::new();
            }
            let seed = format!("mw-board:{}:{}", parts.join("|"), total_memory_bytes());
            hex::encode(Sha256::digest(seed.as_bytes()))
        })
        .clone()
}
