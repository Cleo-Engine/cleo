# Where Cleo spends CI runner minutes

## Implemented policy, 2026-12-18

The measurements below describe the original pipeline. The new [selection rules](../../tools/ci/testSelection.mjs) only shorten checks for recognized paths. Run `node tools/ci/affected.mjs <paths...>` and inspect `fullTests` for the decision. Unknown paths, root test changes, common infrastructure and manual CI runs request full checks. The existing coverage thresholds still apply.

- A short engine run keeps integration tests, all nine focused cases below and grounding and trigger checks across all three physics backends. It defers four physics files, two water files, six wave cases and the remaining backend repetitions when unrelated. Studio also runs desktop contracts when the engine job is absent. The Companion job omits two duplicate shipping tests when the engine job covers them.
- Short Creator runs defer seven world preset cases and one foliage sweep. The island fixture, preset metadata and other generation tests remain.
- [Nightly simulations](../../.github/workflows/nightly.yml) check development at 05:23 UTC. They run the deferred engine files, water waves, full alternate backend matrix and the two Creator files. A successful scheduled run saves a marker for that revision. Published revisions and cache hits skip the installs and tests. Manual runs force verification. A nightly marker never authorizes a release.
- [Release verification](../../tools/ci/reuseTests.mjs) looks up the most recent CI run for the same development head. It requires a successful first attempt less than 24 hours old, a green CI result, the same repository, workflow, PR number and Git tree, and individual successful full jobs. Other jobs run in full. Manual releases bypass reuse. Keep the job names synchronized with the verifier. Missing metadata or an API outage costs extra minutes and preserves the checks. Release also checks the main tree before writing the version.

To reproduce the short engine profile, set `CLEO_SHORT_PHYSICS=1`, `CLEO_SHORT_WATER=1` and `CLEO_TEST_HOST=0` for `npm run test:engine -- --coverage`. For the nightly engine group, set only `CLEO_NIGHTLY=1` and `CLEO_TEST_HOST=0`. For Creator, set `CLEO_SHORT_CREATOR=1` for its usual test command. With these variables unset, local defaults are unchanged.

The first local short run passed 9,671 tests in 269 seconds with 95.66% line coverage. The nightly engine group passed 388 tests. The checkout had advanced since the baseline and other tests ran concurrently. Measure savings on GitHub before drawing a cost comparison.

## Original investigation

Measured on 2026-12-17 at `316cea55`. The goal is lower total runner time, including work repeated on release. Times below sum the elapsed seconds of individual jobs, including setup. They are estimates of runner use. Queue delays, actual billing and non-test release work are outside the savings estimate.

**Keep the contracts. Remove repeated work first.** The largest opportunity in the observed runs was running the same test jobs before and after merge. Next, cut repeated imports and move long simulations off unrelated pull requests. Require a full result for a release candidate.

## The same tree went through the gate twice

I reviewed the latest 16 CI runs and eight releases. Eight successful CI runs exercised both engine and Studio. Their median time to a green result was 7m27s. They consumed a median 15m23s of summed job time, including 13m02s of testing. Engine finished last in all eight. Studio was the next longest test job in each.

For six pairs I matched the Git revision printed by checkout in the engine job on both sides to its Git tree, then compared test job names and outcomes. All six had matching trees, the same requested test jobs and green test jobs on both sides. Two release workflows failed elsewhere. The table links the runs and shows **test job seconds** only.

| PR run | Release run | Shared tree prefix | PR | Release |
| --- | --- | --- | ---: | ---: |
| [49134178581](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581) | [49146895824](https://github.com/Cleo-Engine/cleo/actions/runs/49146895824) | `c5646647be` | 1,057 | 1,129 |
| [46893937802](https://github.com/Cleo-Engine/cleo/actions/runs/46893937802) | [46896773713](https://github.com/Cleo-Engine/cleo/actions/runs/46896773713) | `d8f5152e24` | 836 | 767 |
| [46795976003](https://github.com/Cleo-Engine/cleo/actions/runs/46795976003) | [46796717365](https://github.com/Cleo-Engine/cleo/actions/runs/46796717365) | `e07835d188` | 701 | 687 |
| [46554898476](https://github.com/Cleo-Engine/cleo/actions/runs/46554898476) | [46557589720](https://github.com/Cleo-Engine/cleo/actions/runs/46557589720) | `c42910109f` | 757 | 812 |
| [46403350987](https://github.com/Cleo-Engine/cleo/actions/runs/46403350987) | [46404737440](https://github.com/Cleo-Engine/cleo/actions/runs/46404737440) | `882654d5af` | 817 | 645 |
| [46385414266](https://github.com/Cleo-Engine/cleo/actions/runs/46385414266) | [46386339857](https://github.com/Cleo-Engine/cleo/actions/runs/46386339857) | `788b46d3b0` | 755 | 760 |
| **Total** | | | **4,923** | **4,800** |

The second pass cost **80 runner-minutes**, 49.4% of the paired test time. That is a ceiling for this sample. Identical trees alone do not establish identical environments or authorize skipping a check.

[CI](../../.github/workflows/ci.yml) selects changes from the PR merge base. [Release](../../.github/workflows/release.yml) selects changes since the last shipped tag. Both call [tests.yml](../../.github/workflows/tests.yml). Differences matter when an earlier release failed, so preserve the release calculation. [GitHub's event documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) explains why the checkout revisions can differ.

### Reuse a result only when it proves the same thing

1. Initially log eligibility alongside the existing release tests. Read the [workflow job conclusions](https://docs.github.com/en/rest/actions/workflow-jobs) from GitHub for the exact successful PR run and attempt associated with the merge. Verify the expected repository, trusted workflow identity and tested tree. Compare the selected jobs individually.
2. Require the same full test selection, thresholds, lockfiles, workflow and toolchain inputs. Keep checks that depend on Git history, external state or release artifacts in the release job. Use trusted workflow metadata for decisions. Never execute a PR-produced artifact in the privileged release job.
3. Rerun missing or uncertain jobs. Manual releases, changed trees, failed or cancelled results and an abbreviated PR run all retain full verification where needed. Preserve the required CI result and release gate. Cover the decision with [CI](../../tests/ciWorkflow.test.ts), [release](../../tests/releaseWorkflow.test.ts) and [changed-area](../../tests/ciAffected.test.ts) tests.
4. Compare real minutes per merged change, including retries and scheduled work. An alternative where proving equivalence is impractical is a smaller PR suite followed by one full pre-release run. These strategies overlap. Count the same savings once.

## What makes one run expensive

The [December 13 PR](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581) took 548 seconds. Test jobs ran concurrently and used 1,057 seconds in total. Collection includes importing modules and evaluating suite definitions. Worker times overlap and can exceed the job's elapsed time.

| Job | Elapsed seconds | Vitest collection, worker-seconds | Tests and hooks, worker-seconds |
| --- | ---: | ---: | ---: |
| [Engine](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581/job/151144300852) | 485 | 808.40 | 182.52 |
| [Studio](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581/job/151144300737) | 343 | 745.23 | 12.13 |
| [Creator](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581/job/151144300721) | 140 | 58.56 | 184.70 |
| [App Kit](https://github.com/Cleo-Engine/cleo/actions/runs/49134178581/job/151144300820) | 55 | 79.96 | 0.85 |
| Companion | 34 | Mixed runners | Mixed runners |

- Engine and Studio used 78% of test job time. Focus on reducing the number of expensive module graphs loaded. Studio's config aliases `cleo` to source. Of 376 tracked Studio test files, 155 have a static import from `cleo` with at least one binding not explicitly marked as a type. These are candidates for review. Transpilation can erase bindings and other imports may reach the same code. Start with pure data helpers and tests such as [geometrySimplify](../../applications/studio/tests/geometrySimplify.test.ts). Keep explicit barrel and published-player tests.
- Creator has a different cost profile. Its worldPresets, foliage, fxScene, fx, fxLiquid and world files used about 138 of 185 test worker-seconds. Keep small deterministic cases on PRs. Move large fixtures or exhaustive preset sweeps to changes in those systems and scheduled verification.
- The serial changed-area job had a median 43 seconds, including about 39 seconds in checkout. Try [a partial clone](https://github.blog/open-source/git/get-up-to-speed-with-partial-clone-and-shallow-clone/) with history available for merge-base and tags. Validate rename handling. Only optimize this job if measured savings justify the additional logic.

### One Studio experiment

I ran [geometrySimplify](../../applications/studio/tests/geometrySimplify.test.ts) alone, then a temporary copy twice, then the original again. The only source change in the copy was importing `Geometry` from [its defining module](../../src/core/geometry.ts) instead of the `cleo` entry point. All 45 tests passed in each run on Windows, with one worker and no coverage instrumentation.

| Import | Modules in Vitest import timings | Collection times |
| --- | ---: | ---: |
| `cleo` | 986 | 22.08 s and 21.63 s |
| Geometry module | 24 | 0.23 s and 0.24 s |

This is an isolated cold-start comparison. Vitest shares transforms across files in a larger run. Multiplying the difference by the number of files would exaggerate the savings. Choose tests of pure helpers that do not depend on engine registration or a public API. Some may benefit from a shared narrow entry point.

## What the fast engine command gives up

I ran `npm run test:engine -- --coverage --minWorkers=1 --maxWorkers=6` and then `npm run test:fast` with the same options, separate output folders, `CLEO_TEST_HOST=0` and a temporary timing reporter. This was one local pair on Windows, Node 24.13.1, Vitest 3.2.7. CI uses Ubuntu and Node 22.

| Measured | Full engine | Fast engine |
| --- | ---: | ---: |
| File executions | 649 | 586 |
| Passed / skipped | 9,969 / 4 | 9,223 / 4 |
| Elapsed | 651.74 s | 289.10 s |
| Statements | 94.18% | 93.24% |
| Branches | 82.43% | 82.18% |
| Functions | 95.71% | 95.34% |
| Lines | 95.66% | 95.05% |

Both passed the [coverage thresholds](../../vitest.config.ts). Fast omits 746 of 9,973 cases (7.5%) across 15 integration files, 18 numerical files and 30 additional file executions on Rapier and Jolt. The coverage gate measures only 63 source files. Comparing LCOV hits, fast lost 49 lines in [math](../../src/core/math.ts) and four in [locomotion](../../src/core/control/locomotion.ts), 15 branches and six functions.

The elapsed difference includes a locally built SDK. [projectSdk](../../tests/projectSdk.test.ts) spent about 173 worker-seconds running child processes here and was skipped in the sampled Ubuntu run. Collection for even the retained files varied from 1,578 to 1,067 worker-seconds across the two runs. In the faster run, 157 of 586 files loaded the renderer and accounted for 866 of those 1,067 seconds. This association helps identify places to profile. It does not isolate the renderer's own cost.

Mapping today's suite names onto the older December 13 engine log gives a more relevant breakdown of **test and hook time** for that revision. This excludes setup, collection and checkout. It cannot predict job savings directly.

| Group | Worker-seconds |
| --- | ---: |
| Retained by fast | 62.35 |
| Integration | 9.84 |
| Numerical | 79.34 |
| Extra backend runs | 30.99 |

Three water suites (`waterWaves`, `waterLocalFlow`, `waterBake`) alone used 48.79 worker-seconds. Deferring long simulations is more promising than dropping integration tests.

### A small supplement restores most measured coverage

I ran nine existing cases in two focused probes on the default backend. All passed. Combining their LCOV hits with the fast run restored **52 of 53 missing lines, 8 of 15 missing branches and all six missing functions**. One line at [math.ts:1811](../../src/core/math.ts#L1811) and seven branches remained uncovered. This compares sets of executed locations across runs. It does not establish that the remaining tests are redundant.

| File | Cases to keep in a short group |
| --- | --- |
| [characterCrouch](../../tests/characterCrouch.test.ts) | Shorten the capsule while keeping feet planted, move, stand up |
| [litParticles](../../tests/litParticles.test.ts) | Height-field normal direction and multiple-scattering falloff |
| [waterWaves](../../tests/waterWaves.test.ts) | Wave transport with the current and deterministic tiling of foam |
| [waterShapes](../../tests/waterShapes.test.ts) | River flow between banks, monotonic river height, backing up to a lake, deterministic water detail texture |

The two probes spent 1.14 worker-seconds in tests and hooks but 91 seconds collecting their four files. Extract the short cases into lightweight files or reuse already loaded fixtures. A name filter still evaluates top-level setup. The water shape probe ran against a separate archive of `316cea55` because the working tree was being edited during the investigation. Thresholds applied to the two complete selections above. The focused probes only recorded hits.

### What the percentages miss

- [One failed engine job](https://github.com/Cleo-Engine/cleo/actions/runs/46402336622/job/141792167190) had a single failing test in `desktopDataLocation`. Linux treated a Windows path as relative. Today's fast selection would have missed it.
- [Another run](https://github.com/Cleo-Engine/cleo/actions/runs/46347147262/job/141612253156) failed in `exampleData` and `exampleFolderTools`, both excluded from fast. The same job also caught a Jolt memory error in `pal/joltRagdoll`, which fast retains. That Jolt failure appeared in four runs, potentially the same defect. The example tooling tests are distinct from example projects' own suites, which already stay local.
- [App Kit and Companion failures](https://github.com/Cleo-Engine/cleo/actions/runs/49132909967) show the value of cross-application checks. Preserve [affected-area selection](../../tools/ci/affected.mjs) for shared changes. [Vitest related-test selection](https://vitest.dev/guide/cli#related) follows static imports and can miss files read from disk, templates or dynamically resolved modules.
- The [Studio coverage gate](../../applications/studio/vitest.config.ts) also uses an allowlist, covering 13 files. Keep the published-player build and bundle check. Separately, changes under `applications/host` select Studio, but the reusable workflow does not invoke the host's own tests. Desktop-only changes also select Studio and can miss root desktop tests. Route those tests explicitly when reviewing the CI inventory.

### Where to split if minutes are still high

| When | Checks |
| --- | --- |
| Every affected PR | Existing fast engine tests plus the low-cost integration group. Keep lifecycle, scene disposal, data subscriptions, packaging, path handling, serialization, asset and workflow contracts. Keep short water checks. Verify character grounding and trigger overlap on all three physics backends. Keep affected app checks and existing engine and Studio coverage thresholds. |
| Changes to the corresponding system | Run the full water, physics or Creator simulations for that area. Include shared dependencies, test harnesses, backend versions, the tests themselves and lockfile changes. Fall back to the full suite on uncertain impact. |
| Nightly on new revisions lacking a full result | Run deferred long simulations, all Rapier and Jolt repetitions, and exhaustive Creator preset and seed cases. Skip revisions already fully verified. Include the time for setting up the scheduled jobs in the cost calculation. |
| Before publishing | Require all applicable full checks for the release tree. Fill any gaps left by a reduced PR run before publishing. |

The [fast selection](../../tools/testSuites.mjs) is useful for local development. Keep a separate CI policy. Split slow loops from short invariants within files before deferring a whole file. Overlapping jobs can also avoid rerunning `companionRelease` and `examplesWorker` in Companion once the same tests are guaranteed by the engine job. Keep them for Companion-only changes.

### How to decide whether to keep the changes

1. Track summed job seconds per merged change, including unsuccessful PR attempts, retries, release verification and scheduled work. Track time to a green PR separately. More shards can add duplicate checkout and install time.
2. Trial narrower imports in a few high-cost files with the same tests and compare repeated Ubuntu runs. Preserve isolation for tests with global state, registries or WASM lifetimes. See [Vitest's performance guide](https://vitest.dev/guide/improving-performance).
3. Before making a smaller suite required, replay the known failures and compare the proposed selection against existing full runs. Record which deferred failures would reach main. Check test inventory by file **and backend** so no group silently disappears. Restore immediate coverage for any missed regression. Keep the change only if total minutes fall.
