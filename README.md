# Rubik's Cube Solver — make.fun

![solver](https://img.shields.io/badge/solver-Kociemba%20two--phase-blue)

A deterministic Kociemba two-phase solver for the make.fun Rubik's Cube
competition (`rubiks-cube-solver-01-run-20261206`). It reads a 54-letter
facelet string (Kociemba order U, R, F, D, L, B) and writes a half-turn
metric move sequence that solves the cube.

## How it works

- Phase 1 reduces the cube into the G1 subgroup (orientation solved, slice
  edges home) using twist/flip/slice coordinates with BFS pruning tables
  generated at startup.
- Phase 2 solves inside G1 with corner/UD-edge/slice permutation
  coordinates and combined pruning tables.
- Instead of one phase-1 depth, it collects G1 endpoints in a single
  traversal bounded by a phase-1 depth cap, ranks them by total lower
  bound (phase-1 moves plus the phase-2 lower bound), and searches the
  most promising ones first with a tightening total-length cap; phase 2
  uses a transposition table and squeezes each endpoint to its shortest
  completion.
- It retries on the inverse cube and on two whole-cube rotations (which
  change the two-phase axis and therefore the G1 subgroup), keeping the
  shortest verified solution.
- Search effort is bounded by a deterministic node budget (no wall-clock
  decisions), so output is byte-identical across runs. Every solution is
  self-verified by applying it to the input cube before writing.

## Local results

On the kit's practice set (10 cubes, par 14–16): every solution valid,
average length par + 4.1 moves (par = scramble length − 2), practice score
700,906 of 1,000,000 against the house baseline's 585,405 on the same set,
in about 20 s of CPU for the whole set — inside the 60 s wall budget with
margin for a slower grader.

## Run

```
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
node main.ts --selftest # 10-cube local benchmark
node main.ts <facelet54> # solve one cube, print the move string
```

Local practice-set grading uses the kit's `MAKEFUN_INPUT_DIR` /
`MAKEFUN_OUTPUT_DIR` overrides. Search effort is bounded by deterministic
node budgets only — no wall-clock reads — so repeated runs write identical
bytes. A first pass solves every cube, then a refinement pass spends a
second budget on the longest solutions, keeping any shorter result.
