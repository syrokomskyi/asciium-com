# ASCIIum — agent notes

## Commands

- Verify: `pnpm exec biome check .` + `pnpm --filter site-1 check` + `pnpm --filter site-1 build`
- Deploy to production (Cloudflare Workers): `pnpm --filter site-1 run deploy`
  - Note: `pnpm --filter site-1 deploy` fails with `ERR_PNPM_INVALID_DEPLOY_TARGET` —
    pnpm's built-in `deploy` command shadows the script; `run` is required.
- Wrangler OAuth token: `C:\Users\signmotion\.wrangler\config\default.toml` (already authorized).

## Production

- Worker `asciium-com` serves `https://asciium.com` (custom domain) with static assets from `apps/site-1/dist`.
- Legacy worker `roguelike-ib-web` still exists in the account as a rollback target; do not delete it.
- 404 handling: `not_found_handling: "404-page"` in `apps/site-1/wrangler.jsonc` serves `src/pages/404.astro`.
- GitHub Actions workflow still publishes a mirror to GitHub Pages; the production path is the Cloudflare Worker.

## Visual QA

- Headless Chrome `--window-size` does not equal the layout viewport (375px width produced a 504px viewport).
  Use CDP `Emulation.setDeviceMetricsOverride` for accurate mobile measurements.
- The ASCII logo fits via `fitAsciiToWindow()` in `apps/site-1/src/scripts/ascii-exhibit.ts`:
  compact mode (5 lines) below a 420px window width, full mode (6 lines) above.
