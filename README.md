# rubiks-cube-solver-06dec

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/encoderrrr/rubiks-cube-solver-06dec/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/encoderrrr/rubiks-cube-solver-06dec/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Entry for the [make.fun "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

## The solver

An original two-phase (Kociemba-style) solver in a single `main.ts`
(Node 22, standard library only, no lookup data shipped):

- **Geometry first.** Facelet positions and normals are defined in 3D;
  face turns and whole-cube rotations are derived as exact integer
  rotations, and the cubie model (corner/edge permutation and
  orientation) is parsed from the facelet string.
- **Phase 1** drives the cube into the subgroup where every corner and
  edge is oriented and the four slice edges sit in the slice, using
  twist/flip/slice coordinates with BFS pruning tables
  (slice×flip, slice×twist) built at start-up.
- **Phase 2** solves inside the subgroup with the ten moves that keep
  it there, IDA* over corner/UD-edge/slice-edge permutation
  coordinates with their own pruning tables.
- **Six variants per cube:** all three axes (UD, RL, FB) by rotating
  the cube, each also as its inverse cube (solve the inverse, reverse
  the answer). The exact phase-1 depth is iterated from shallow to
  deep across every cube and variant, so short entries are enumerated
  completely before the expensive depths start.
- **Deterministic budgeting:** work is capped by counted search nodes
  per cube, variant and phase-1 depth — never by the clock — so two
  executions write the same bytes. The practice set (10 cubes) runs in
  about 20 s of the 60 s wall with solution lengths of 16–20 moves.

Every candidate answer is replayed on the original cube before it is
accepted, and adjacent turns are merged (including turns separated
only by the commuting opposite face).

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input-dir>/<id>/cube.txt` (54-letter facelet string, faces
U, R, F, D, L, B) and writes `<output-dir>/<id>/solution.txt`.
With no environment set it reads `/input` and writes `/output`,
exactly as the grader runs it: `node /bot/main.ts`.

Original code, MIT licensed.
