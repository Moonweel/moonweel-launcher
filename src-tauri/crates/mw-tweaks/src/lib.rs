//! mw-tweaks: in-game tweak management (options.txt, Sodium Extra / Skyboxify / TimeChanger / CWB
//! configs, Moonweel Live Bridge patches, Moonweel sky packs) — port of `electron/gameTweaks.ts`.
//!
//! `js` contains small helpers reproducing JavaScript coercion semantics (`String(x)`, `Number(x)`,
//! `parseFloat`, `Math.round`, `toFixed`, truthiness) so ported logic behaves 1:1 with the TS build.
pub mod game_tweaks;
pub mod js;

pub use game_tweaks::*;
