## Summary

<!-- What this PR does and why. Link the issue: "Closes #123" or "Part of #123". -->

## What changed

<!-- The main changes, one bullet each. Call out anything reviewers should look at closely. -->

-

## How it was validated

<!-- Commands you ran and what you checked by hand (desktop browser, GitHub or GitLab floor, Droid worker). -->

## CI checks

List the local tests for the changed behavior and affected callers above, with their results. For a cross-cutting change, broaden that selection as needed. The full Node suite and coverage are local tools, not PR or release CI gates.

- [ ] `npm ci` (its `prepare` script runs `npm run build`, building the client and the server)
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] Start the built office from the checkout (smoke test: `/` answers 200)
- [ ] When the Mac job runs, package the app and start the office on its own Electron (smoke test: `/` answers 200)

`release.yml` runs only on pull requests that touch a path in its `pull_request.paths` filter.

## Review checklist

- [ ] `PTY_PROTOCOL` in `src/server/ptys.ts` is bumped if code the PTY host runs changed (see `src/server/AGENTS.md`)
- [ ] `README.md` and `AGENTS.md` are updated for user-visible behavior
- [ ] Any new check is also a step in `.github/workflows/release.yml`, and the CI checks list above matches it
