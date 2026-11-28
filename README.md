# diff-speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/panglongdu/diff-speed-entry/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/panglongdu/diff-speed-entry/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

An entry for the [make.fun](https://make.fun/bounty/diff-speed-01-run-20261126) bounty
**diff-speed-01-run-20261126**: diff two texts faster. `solve.js` is a
dependency-free ES module whose `run(input)` returns, for every `{ old, new }`,
exactly the patch makefun-diff 1.0.0 returns — same header, same hunks, same
deletion-wins-ties Myers script — but about twice as fast end to end.

## How it is faster

- Lines are interned to integer ids in one shared `Map`, so the search
  compares integers instead of strings.
- The common prefix, then the common suffix of what is left, are trimmed
  before the search, exactly as the reference does.
- Myers's greedy search keeps the furthest point of every diagonal of every
  depth in one flat `Int32Array`, indexed `d*d + (k+d)`, instead of jsdiff's
  linked-list path objects.
- The backtrack reads snake lengths straight from those kept points
  (`X - Xs`), with no line re-comparison, and builds the edit runs directly.

Nothing is cached between cases; each case is answered alone. No
dependencies, no network, no environment secrets.

## Files

- `solve.js` — the fast diff (`run(input)`).
- `main.ts` — the program the harness runs: reads `/input/cases.json`,
  answers each case with `run`, writes `/output/answers.json`.

## Verification

- All 4 practice cases byte-identical to the kit's reference expected output.
- 341 generated cases (edge cases, random small cases, generator-like medium
  and large cases) byte-identical to makefun-diff 1.0.0.
- Practice set, median of 7 in-process runs per case: baseline 277–334 ms,
  this entry 152–184 ms — about 1.9x. End to end via `main.ts` (4 cases):
  baseline ~1.58 s, this entry ~0.92 s; net of a do-nothing control, ~2.0x.

## License

MIT — see [LICENSE](LICENSE).
