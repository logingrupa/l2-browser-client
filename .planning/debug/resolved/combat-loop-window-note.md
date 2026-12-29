---
status: resolved
trigger: "sandbox-combat-loop.spec.ts:101 (desktop 1440x900) fails at :54: after pickComboboxRow(page, \"sandbox-window-keys\", \"TargetStatusWnd\"), getByTestId(\"sandbox-window-note\") never appears (12 s). Root cause, not a timeout. Own branch."
created: 2026-12-29
updated: 2026-12-29
branch: tests/combat-loop-window-note (from c162e3fe, lane C:/laragon/www/l2b-day-night)
---

## Symptoms
- expected: after `pickComboboxRow(page, "sandbox-window-keys", "TargetStatusWnd", "window:TargetStatusWnd")` (spec :53) the element `getByTestId("sandbox-window-note")` exists and reads `window:TargetStatusWnd opened...` (spec :54).
- actual: the note element is never found ("element(s) not found", 12 s timeout). The previous step (:52, gremlin modelId poll) passed.
- error: `expect(locator).toHaveText(expected) failed ... Locator: getByTestId('sandbox-window-note') ... Error: element(s) not found`.
- timeline: failed twice in integration's served runs (`C:/laragon/l2b-orchestration/autonomous-roadmap/reseal-20261228-full/after-served.out`, `plan74-served.out`); passed in a 5-test run (`fix-served.out`). The phone case (spec :110) always passes. Traces from the failing runs are gone.
- repro: `--project=chromium --workers=1` with `tests/browser/nativeSlice.spec.ts tests/browser/sandbox-combat-loop.spec.ts` on the served store (DEV_PORT 5177 in integration; use the lane's own port).

## Evidence gathered before the session
- Both failing runs are 8 tests on 1 worker in file order: nativeSlice:150, nativeSlice:262, nativeSlice:292 ("missing native catalog entries keep the world concealed and offer a retry"), then combat-loop:101 desktop FAILS, combat-loop:110 phone passes, then 3 locomotion tests pass. The passing 5-test run had no nativeSlice tests. So the desktop case fails right after nativeSlice, not after locomotion (integration's first premise was wrong).
- Each test gets a fresh browser context by default, so suspect state that crosses contexts (dev server or Vite, the served store, anything nativeSlice:292 intercepts or changes), or a desktop-only dev sheet layout (the window-keys combobox in a collapsed group, the pick not dispatched).

## Constraints
- FIRST run `date -u`: no runs Sunday 08:30-12:30 UTC or Thursday 17:00-19:30 UTC.
- BelowNormal priority (`cmd /c "start /belownormal /wait /b ..."`), one Playwright run per step, never two at once, trace on for the repro runs.
- Never write any store; never run assets:*, stage_*, derive-*, migrate-*, preview or publish scripts. The lane's `public/l2` is a junction to the main store: read only.
- Stop what you start by its own PID (dev server, browsers); never by image name. Confirm no process with `l2b-day-night` in its command line runs at the end.
- Fix the root cause, never a timeout, retry or sleep. AGENTS.md code rules: no comments, full-word names, a test per behaviour change, UI changes get a Playwright check.
- Never push or merge. Commit on `tests/combat-loop-window-note`, one plain sentence, no attribution lines.

## Current Focus
- bug_class: Mandelbug (timing-dependent; the open ran near the expect budget and machine load decided pass or fail).
- reasoning_checkpoint:
  - hypothesis: the note is missing because `NativeWindowLayer.open("TargetStatusWnd")` takes 10 to 11 s on SwiftShader and sometimes more than the 12 s expect budget. The open awaits 4 fonts and 21 UI textures one at a time, and each awaited step waits behind an 80 to 140 ms frame.
  - confirming_evidence: run 1 traces show the open at 10.2 s (desktop) and 10.9 s (phone); requests take 3 to 30 ms but start 0.32 s (textures) and 0.85 s (fonts) apart; FPS 7 to 13; the code has two `for ... await` loops.
  - falsification_test: with fonts and textures loaded concurrently, the same traced run must show the open well under the old 10 s (predicted 2 to 3 s, still including the catalog re-read). Result: 3.4 s and 2.4 s (run 3), so the hypothesis held.
  - fix_rationale: the latency is (serial awaited steps) times (frame time). Loading the independent fonts and textures concurrently cuts about 75 serial steps to about 10, so the open no longer scales with the resource count. The expect timeout stays 12 s.
  - blind_spots: the failing integration traces are gone, so the over-budget case is inferred from margin and timing, not observed; the catalog re-read (about 1.4 s) stays in the path.
  - candidate_causes: code (serial loads; catalog re-read under the layer's own signal), environment (SwiftShader CPU adapter at 7 to 17 FPS; machine load during the 13.8 min integration runs), test config (12 s expect budget; raising it would hide the cause), data (TargetStatusWnd needs 21 textures and 4 fonts: real served data).
  - and_gate: yes. The failure needs the serial open chain (code) and a low or uneven frame rate (environment). Only the code side is a defect; the SwiftShader adapter is the declared e2e setup.

## Evidence
- 2026-12-29 checked: `src/ui/devSheet/windowPicker.ts`, `sandboxPickerControls.ts`, `src/runtime/sandboxRuntimeActions.ts`, `src/ui/nativeWindows/nativeWindowLayer.ts`. found: the note is created only in `result.show`, after `host.openWindow` resolves or rejects, and only while the picker lifetime is active; `openWindow` awaits manifest, then the layer's shared fonts load, then textures. Pickers attach once per section and release only on runtime dispose. implication: a missing note means openWindow had not settled, the picker was released, or the page was replaced.
- 2026-12-29 checked: `playwright.config.ts`, `vite.config.ts`, `vite/nativeStoreRootPlugin.ts`. found: Playwright starts its own `pnpm dev` per run (`reuseExistingServer: false`), expect timeout 12 s; Vite watch ignores `artifacts/**` and `public/l2/**` (merged with Vite's defaults); the store plugin is inert without NATIVE_STORE_ROOT. implication: the Vite server and the browser process are the only cross-context state in one run.
- 2026-12-29 checked: run 1, nativeSlice then combat-loop, `--trace on`, DEV_PORT 5178 (`artifacts/debug-combat-loop-window-note/run1.out`). found: 5 of 5 passed, desktop included, right after nativeSlice:298. implication: the order is not sufficient to fail.
- 2026-12-29 checked: run 1 traces, parsed with `artifacts/debug-combat-loop-window-note/readTraceTimings.mjs` (extracts in `timings/run1-*.timings`). found: the desktop pick click ended at 64.94 s and the note matched at 75.12 s, so the open took 10.2 s of the 12 s budget; on the phone it took 10.9 s (62.25 s to 73.20 s). Both opens have the same shape: a new 22.7 MB `/l2/catalog.json` read (1.1 to 1.2 s on the wire, then decode, JSON.parse and SHA-256), the window manifest, 4 fonts one after another (about 0.85 s apart), then 21 UI textures one after another (about 0.32 s apart on desktop), although each request takes only 3 to 30 ms. implication: the open runs at 83 to 91 percent of the budget on both viewports; a slower run goes over, which is the failure. "Desktop only" and "after nativeSlice" are not the discriminators.
- 2026-12-29 checked: the FPS readout in the trace DOM snapshots. found: mean 9.2 FPS on desktop, 10.2 on the phone (SwiftShader CPU WebGPU). implication: each awaited fetch, `arrayBuffer` and `crypto.subtle.digest` result is a task queued behind an 80 to 140 ms frame; about 90 serial steps at about 110 ms each give the measured 10 s.
- 2026-12-29 checked: `nativeWindowFonts.ts` and `nativeWindowManifestLoader.ts`. found: both `for ... await` loops load one resource at a time; `readNativeCatalog` caches by AbortSignal and the window layer passes its own `lifetime.signal`, so the first open re-reads the whole catalog that the runtime already holds. The page fetched `catalog.json` 8 times in total. implication: window open latency is (serial step count) times (frame time).
- 2026-12-29 checked: run 1 traces for page reloads. found: one `goto` and one document request per combat test; no Vite full reload. implication: the page is never replaced after the pick.
- 2026-12-29 checked: the fix against the serial code (git stash of the two source files). found: the 4 new or changed Vitest cases fail on the serial code (1 texture in flight instead of 3, 1 font manifest instead of 2, a fetch before the duplicate fontType check, 1 URL instead of 2) and pass with the fix; 9 window test files pass (74 tests, 1 skipped); `pnpm typecheck` exit 0.
- 2026-12-29 checked: run 2 at 08:21 to 08:58 UTC. found: 4 of 5 failed while CPU sat at 100 percent: the integration worktree `C:/Users/rolan/.t3/worktrees/l2-browser-client/autonomous-roadmap` ran its own Playwright run of nativeSlice with its own Vite server, and its headless GPU process (worker PID 8760) used about 10 cores; a `vite build` also ran. nativeSlice:268 and :298 timed out, combat desktop stopped at the 240 s world-ready wait ("World loading took too long"; `catalog.json` 6.3 to 8.5 s on the wire), and combat phone exceeded the 45 s fixture budget. None of these steps reach the changed loaders, which only `NativeWindowLayer.open` calls. implication: run 2 is invalid as verification; it also shows how concurrent runs on DATABASE-PC push SwiftShader timings past their budgets, which fits the integration failures.
- 2026-12-29 checked: run 3 at 09:09 to 09:21 UTC, the run 1 command on the fix, no other Playwright run on the machine (`run3.out`, extracts in `timings/run3-*.timings`). found: 5 of 5 passed. The open took 3.4 s on desktop (59.38 s to 62.76 s) and 2.4 s on the phone (55.36 s to 57.74 s); the 4 font manifests, 4 atlases and 17 textures each start within about 20 ms of one another; mean FPS 9.2 (desktop) and 11.9 (phone), the same as run 1. implication: the open fell from 10.2 to 3.4 s and from 10.9 to 2.4 s at the same frame rate; what remains is mostly the catalog re-read.
- 2026-12-29 checked: run 4, `tests/browser/sandbox.spec.ts` on the served store (opens an absent window through the same picker). found: 1 of 1 passed (`run4.out`).

## Eliminated
- hypothesis: state left by nativeSlice (cross-context Vite or browser state) makes the next desktop page miss the note.
  evidence: run 1 passed the desktop case right after nativeSlice:298, and in both combat cases the open already took 10.2 to 10.9 s of the 12 s budget. Order and viewport are not needed for the slow open; the margin is.
  timestamp: 2026-12-29
- hypothesis: a page reload, navigation, picker release or a pick that never dispatched loses the note.
  evidence: the run 1 traces have no navigation after the pick; the window manifest, font and texture requests follow the pick click directly, and the note appears once the last texture resolves (75.04 s, note 75.12 s).
  timestamp: 2026-12-29

## Resolution
- root_cause: opening a native window loaded its fonts and UI textures one at a time. `loadNativeWindowFonts` (`src/ui/nativeWindows/nativeWindowFonts.ts`) and `resolveNativeWindowTextures` (`src/ui/nativeWindows/nativeWindowManifestLoader.ts`) each awaited one resource per loop step. Each step's fetch, `arrayBuffer` and `crypto.subtle.digest` result is a task queued behind an 80 to 140 ms SwiftShader frame, so TargetStatusWnd (4 fonts, 21 textures, about 90 serial steps) took 10.2 s (desktop) and 10.9 s (phone) of the 12 s expect budget on a quiet machine. Extra load, such as concurrent runs on DATABASE-PC during the 13.8 min integration runs, pushes it past 12 s and the note never appears. AND-gate: the serial chain (code) and a low frame rate (environment, the declared SwiftShader e2e adapter).
- fix: load the fonts concurrently (`Promise.all`, with the duplicate fontType check before any fetch) and the UI textures concurrently (`Promise.allSettled`, revoking every created URL when any texture fails). The 12 s expect timeout is unchanged.
- oracle_type: specified (concurrency contract: every resource is in flight before the first settles; every created URL is revoked on failure).
- files_changed: src/ui/nativeWindows/nativeWindowFonts.ts, src/ui/nativeWindows/nativeWindowManifestLoader.ts, tests/unit/nativeWindowLayer.test.ts, tests/unit/loadNativeWindowFonts.test.ts
- verification:
  - target_test: pass. Run 3 passed 5 of 5; the open fell from 10.2 to 3.4 s (desktop) and from 10.9 to 2.4 s (phone) at the same FPS.
  - mutation_check: skipped, Stryker is not installed in this repo. Revert-and-reconfirm covers the fix site: the 4 new or changed cases fail on the serial code.
  - no_op_deletion: pass. The diff restructures both loaders and adds concurrency; no behaviour is removed, the error and URL-revocation paths stay.
  - adjacent_tests: pass. 9 window unit test files (74 passed, 1 skipped), `pnpm typecheck`, run 4 `sandbox.spec.ts`.
  - revert_and_reconfirm: pass for the unit tests (stash, fail, pop, pass). The browser baseline is run 1 on the unfixed code at the same FPS (10.2 and 10.9 s).
  - guardrail_verdict: accepted.
- open_for_integration_after_merge:
  - run the window specs that need lane stores this lane cannot link: `native-window-statuswnd`, `native-window-text` (NATIVE_STORE_ROOT=integration), `native-window-layout`, `native-window-resize`, `sandbox-sheet-pickers` (data-ui), `world-minimap` (world), and the 8-test served run that failed (`after-served.out` set).
  - second contributor, not fixed: the window layer re-reads the 22.7 MB catalog on its first open (about 1.4 s of the remaining open), because `readNativeCatalog` caches per AbortSignal and the layer passes its own `lifetime.signal`. One page fetched the catalog 8 times (about 10 modules read it under their own signals). That cross-cutting load cost needs its own task.
  - run 2 showed that concurrent Playwright runs from two checkouts on DATABASE-PC fail SwiftShader budgets across the board. Serialize served runs across lanes and integration.
