<!-- SCOPE:BEGIN -->
## Scope boundaries

Project: **cargolinx-v2** — CargoLinx matching + live desk.

- **Allowed tools here:** `read_file`, `search_files`, `patch`, `write_file`, `execute_code`.
- **Never in this project:** deploy without the CTO checkpoint; change the Cloudflare Worker without approval.
- **Permission roots:** `/home/amanda/cargolinx-v2` — a tool path outside these roots is refused.
- **Spends, outbound messages, publishing, DNS/credential changes:** always need Mr. Allan's APPROVE first.
- **Forbidden everywhere:** any *-contributor model for client or company data; printing or storing secrets.
<!-- SCOPE:END -->
