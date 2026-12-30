# Private preview

https://l2.kingdom.lv serves the Vite dev server from DATABASE-PC behind an invitation gate. It is not a stage A, parity or performance result. Decisions and order: [PROJECT.md](../.planning/PROJECT.md), [ROADMAP.md](../.planning/ROADMAP.md).

## Now

- Dev mode is the only mode (DEC-OWN-17): the native client is served only through the dev server, and builds never copy the store. The dev server reads `public/l2`, or with `NATIVE_STORE_ROOT=<lane>` that lane's store and `public/l2` for files the lane lacks ([OUTPUT_CONTRACT.md](OUTPUT_CONTRACT.md), dev store switch). `pnpm preview:private start` refuses `static` with a message naming DEC-OWN-17.
- `pnpm preview:private start|stop|status` runs the nginx origin on `127.0.0.1:8189` in front of the Vite dev server on `127.0.0.1:5173`, hot reload included; start the dev server first, with `NATIVE_STORE_ROOT=integration` so tiles have collision, until the integration union is restaged into `public/l2`. `pwsh -NoProfile -File scripts/private-preview-tunnel.ps1 -Action Start|Stop|Status` runs the `l2-browser-client-preview` tunnel; `Start` also starts the origin, `Stop` stops only the connector.
- Anonymous requests get 403. The invitation sets a Secure, HttpOnly, SameSite=Lax cookie and redirects to `/`. Responses are `private, no-store`, `noindex`, `no-referrer`.
- The key also reads source files. The dev server refuses `.assets/**` (key, invite, tunnel credential), `.env` and `.git` (`server.fs.deny`, `tests/unit/devServerDeniedFiles.test.ts`); nginx drops the dev server's `Cache-Control`, so every answer stays `private, no-store`.
- Open it with the "L2 Browser Preview" desktop shortcut on IMPORTA-PC or DATABASE-PC, or on DATABASE-PC with `pwsh -NoProfile -File scripts/open-private-preview.ps1 -InviteFile .assets/private-preview/private-invite.txt`. A 403 means that browser has not opened the invitation.
- The invitation and key are bearer secrets in ignored `.assets/private-preview/`. Never put them in chat, screenshots, tracked files, traces or HAR; sanitize logs.
- `scripts/private-preview-cloudflare.ps1` provisions the tunnel and DNS route on IMPORTA-PC, where the Cloudflare credentials stay. It is a dry run without `-Apply`.
- Checks compare gated answers with the dev server's own: `node scripts/check-private-preview-external.mjs --output <new dir>` and `node scripts/check-private-preview-burst.mjs --output-dir artifacts/private-preview/<new dir>` (HEAD only; the catalog plus the 20_20 tile, chunk and resource manifests, listed from the catalog and tile manifest the dev server answers). `node scripts/check-private-preview.mjs` restarts the origin; run it only in a maintenance window.

## Open

- The three checks run against the dev server since DEC-OWN-17 and have not run in that form yet.
- A real deployment serves the store separately (a CDN or an alias); it is its own requirement when stage B hosting comes.
- No service or startup task: start both by hand after a DATABASE-PC restart.
- No physical phone or Apple GPU check.

## Pointers

IMPORTA-PC run folder `C:\Users\rolan\fleet\runs\2026-11-05-l2-browser-private-preview` (`Check-ImportaPreview.ps1 -NormalOnly`, `Invoke-PreviewShortcut.ps1`).
