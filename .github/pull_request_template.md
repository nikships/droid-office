## Summary

<!-- What this PR does and why. Link the issue: "Closes #123" or "Part of #123". -->

## What changed

<!-- The main changes, one bullet each. Call out anything reviewers should look at closely. -->

-

## How it was validated

<!-- Commands you ran and what you checked by hand (desktop browser, GitHub or GitLab floor, Droid worker). -->

## CI checks

Run the checks below locally before pushing. CI runs the full Node suite with coverage on every PR and release touching Node paths.

- [ ] `npm ci` (its `prepare` script runs `npm run build`, building the client and the server)
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm run test:coverage` (or `npm test` during iteration)
- [ ] Start the built office from the checkout (smoke test: `/dashboard` answers 200 and `/` redirects to it)
- [ ] When the Mac job runs, check Rust formatting, Clippy and tests, run `office-package --check-runtime`, and verify WebKit connects to both an app-owned and a separate office with `--startup-check`

`release.yml` runs only on pull requests that touch a path in its `pull_request.paths` filter.

## Review checklist

- [ ] `PTY_PROTOCOL` in `src/server/ptys.ts` is bumped if code the PTY host runs changed (see `src/server/AGENTS.md`)
- [ ] `README.md` and `AGENTS.md` are updated for user-visible behavior
- [ ] Any new check is also a step in `.github/workflows/release.yml`, and the CI checks list above matches it
