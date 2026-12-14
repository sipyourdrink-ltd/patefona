# P03/P04 Regression Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock separate Radio/TV schedules and independent playback controls, and restore visible EMPTY-V / EMPTY-V:1948 surfaces without resetting playback on fullscreen exit.

**Architecture:** Keep the existing program-intro ownership guard and per-channel volume/player logic. Add self-contained synthetic regression tests, restore only referenced content-addressed assets and their established layout rules, then verify the served app with local synthetic media in real Chrome.

**Tech Stack:** Python `unittest`, JavaScript `node:assert`, Playwright Chrome, local HTTP fixtures, generated MP3/HLS and a synthetic YouTube iframe API.

**Regression checks from the repository root**

- P03 schedule ownership — `python3 -I app/rotator/test_rotator.py RotatorTest.test_watched_hymn_blocks_never_get_a_jazz_intro`
- P04 playback controls and channel graphics — `node app/site/test_safari_fixes.mjs`

## Global Constraints

- Baseline canonical `main`: `dc9ed49024f9169291cbd8e398d5a7e59776d1df`; no new worktree, deployment, push, or external mutation.
- Do not rewrite behavior already proven correct on baseline.
- Real private catalog/jingle fixtures are local verification inputs only; committed tests use synthetic fixtures.
- Every final browser check runs against the exact final SHA with network access blocked and synthetic media.
- At most two cheap agents, only for independent public-safe tasks; parent owns integration and acceptance.

## Review Focus

- A regression test with no watched or Jazz rows is vacuous; assert both directions and mutation sensitivity.
- Radio nocturne rules reject generic synthetic titles; fixtures must contain eligible nocturnal works.
- A PNG that returns HTTP 200 can still have broken geometry; assert loaded bitmap, visibility, tube coverage, and page width.
- EMPTY-V provider video already owns its surface; do not force the channel bug over it, while TV1948 retains its own overlay.
- Fullscreen exit and same-channel routing must not recreate media or reissue play/load calls.

---

### Task 1: P03 schedule ownership regression lock

**Files:**
- Modify: `app/rotator/test_rotator.py`
- Reference only: `app/rotator/rotator.py`, `app/rotator/station.json`, `app/radio/station.json`

**Interfaces:**
- Consumes: existing `inputs()`, `R.replay()`, and `pick_jingle()` behavior.
- Produces: `test_watched_hymn_blocks_never_get_a_jazz_intro` over both TV and Radio synthetic schedules.

- [x] **Step 1: Reproduce baseline behavior on real local fixtures**

Confirm four watched intros on each of TV and Radio, with the expected watched IDs and zero Jazz on the Bones IDs.

- [x] **Step 2: Add the synthetic regression test**

Cover both station grids, require non-empty watched and Jazz rows, plant each Jazz ID as a mutation control, and preserve nocturne-eligible synthetic titles.

- [x] **Step 3: Prove mutation RED and current GREEN**

Run the test against a temporary copy with only the program guard removed; expect two failures. Run unchanged production; expect PASS.

### Task 2: P04 missing channel surfaces

**Files:**
- Modify: `app/site/test_safari_fixes.mjs`
- Modify: `app/site/index.html`
- Add: `app/site/style-channel-graphics-89c1d123fd03.css`
- Add: the five referenced PNGs under `app/site/img/`

Ruling: patch the content-addressed stylesheet named by `index.html`, not `style.css` — the browser proved that the served channel graphics are a separate asset; otherwise the unit stays green while fullscreen remains invisible.

**Interfaces:**
- Consumes: existing `channelBugUrl`, `syncChannelSurface()`, `#channelBug`, and `#emptyVPlate`.
- Produces: loaded, correctly sized Radio/TV1948 overlays and responsive EMPTY-V plate.

- [x] **Step 1: Write and run failing asset assertions**

Expected RED on baseline: missing `corner-bug-empty-v-e04a42f3b147.png`.

- [x] **Step 2: Restore content-addressed PNGs and verify hashes**

Each SHA-256 must match the hash encoded in its filename; read back all images.

- [x] **Step 3: Write and run failing layout assertions**

Expected RED after assets: missing `.channel-bug` overlay rule.

- [x] **Step 4: Restore the established overlay/plate rules and run unit GREEN**

Run: `node app/site/test_safari_fixes.mjs`.
Expected: PASS 1 through PASS 7.

### Task 3: Real browser and off-air acceptance

**Files:**
- Test harness/artifacts: existing P04 ops directory; do not alter unrelated production files.

- [x] **Step 1: Capture archived-baseline browser RED**

Serve a temporary `git archive` export of `dc9ed49`; check Radio, TV1948, and EMPTY-V surfaces and record screenshots/video/receipt.

- [ ] **Step 2: Verify independent mute and all existing playback scenarios**

Run the existing P04 harness against the final tree; independent volume, TV1948 fullscreen continuity, delayed route, projector, and queue must all pass.

- [ ] **Step 3: Verify EMPTY-V continuity and final surface geometry**

Enter/exit/re-enter EMPTY-V fullscreen using the synthetic YouTube API. Assert the same player, no extra load/play calls, advancing time, loaded assets, and no horizontal overflow.

### Task 4: Final integration

- [ ] **Step 1: Run all rotator and neighboring Python/JavaScript suites**

Run the repository test commands; record counts, skips, and any pre-existing failures without hiding them.

- [ ] **Step 2: Review the exact diff and commit canonical main**

Include only P03/P04 tests, assets, layout rules, and this plan. Do not push.

- [ ] **Step 3: Re-run unit and browser checks on the committed SHA**

Record final SHA, diff summary, commands/results, evidence paths, and remaining limitations.
