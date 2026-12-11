# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Moonweel Launcher**, please do **not** open a public issue containing exploit details.

Instead, report it privately via our support portal or Discord team:

- Support: https://moonweel.net/destek
- Discord: https://discord.gg/moonweel

Please include a clear description of the issue, affected version, and minimal reproduction steps. We aim to acknowledge reports promptly and release patched builds via the in-app SHA-256-verified updater.

## Build Integrity & Secrets

- Release builds verify downloaded launcher updates and sky packs against expected **SHA-256** hashes before execution.
- Server-side infrastructure, database credentials, and build HMAC keys (`MOONWEEL_SIGNING_KEY` / `electron/.signing-secret`) are strictly excluded from this repository.
- Native helper executables (`scripts/MoonweelMedia.cs`, `scripts/MoonweelUpdater.cs`) and the companion Fabric bridge mod (`bridge-mod/`) are published in full source form inside this repository.
