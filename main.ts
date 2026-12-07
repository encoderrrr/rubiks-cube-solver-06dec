// Rubik's Cube solver for the make.fun bounty
// "Build the best Rubik's Cube solver, 6 December 2026".
//
// An original two-phase (Kociemba-style) solver written for this entry.
// Phase 1 drives the cube into the subgroup where every corner and edge is
// oriented and the four slice edges sit in the slice; phase 2 solves inside
// that subgroup with the ten moves that keep it there. All coordinate move
// tables and pruning tables are derived at start-up from the cube geometry
// below (facelet positions and normals in 3D), so the repository ships no
// lookup data. The search runs on all three axes (UD, RL, FB) by rotating
// the cube, and on each axis's inverse cube, iterating the exact phase-1
// depth from shallow to deep and keeping the shortest solution found.
// Work is budgeted by counted search nodes, never by the clock, so two
// executions write the same bytes.
//
// Input:  $MAKEFUN_INPUT_DIR/<id>/cube.txt   (default /input)
// Output: $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- geometry
const FACES = 'URFDLB';
const NORMAL = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
]; // U R F D L B

// Position of facelet (row, col) of a face, in a right-handed frame:
// x toward R, y toward U, z toward F. Faces are read row by row as seen
// from outside, U up for R/F/L/B, F at the bottom of U's picture and at
// the top of D's (the kit's facelet order).
function faceletPos(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1]; // U: back row first
    case 1: return [1, 1 - r, 1 - c]; // R: front column first
    case 2: return [c - 1, 1 - r, 1]; // F
    case 3: return [c - 1, -1, 1 - r]; // D: front row first
    case 4: return [-1, 1 - r, c - 1]; // L: back column first
    default: return [1 - c, 1 - r, -1]; // B: right column first
  }
}

const POS = [];
const NORM = [];
const INDEX_OF = new Map();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const i = 9 * f + 3 * r + c;
      POS[i] = faceletPos(f, r, c);
      NORM[i] = NORMAL[f];
      INDEX_OF.set(POS[i].join(',') + '|' + NORM[i].join(','), i);
    }
  }
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// Rotate vector v by -90 degrees about unit axis n (clockwise seen from
// the tip of n): v' = -(n x v) + n (n . v). Exact integer arithmetic.
function rotMinus90(v, n) {
  const cr = cross(n, v);
  const d = dot(n, v);
  return [n[0] * d - cr[0], n[1] * d - cr[1], n[2] * d - cr[2]];
}

// Facelet permutation of a clockwise quarter turn of `face`, as a
// destination table: the sticker at i moves to dest[i].
function turnDest(face) {
  const n = NORMAL[face];
  const dest = new Int32Array(54);
  for (let i = 0; i < 54; i++) {
    if (dot(POS[i], n) === 1) {
      const p = rotMinus90(POS[i], n);
      const m = rotMinus90(NORM[i], n);
      dest[i] = INDEX_OF.get(p.join(',') + '|' + m.join(','));
    } else {
      dest[i] = i;
    }
  }
  return dest;
}

// Whole-cube rotations that put each axis in the UD role:
//   axis 0: identity            (solver U/D = original U/D)
//   axis 1: (x,y,z) -> (y,-x,z) (solver U/D = original L/R)
//   axis 2: (x,y,z) -> (x,-z,y) (solver U/D = original B/F)
const AXIS_ROT = [
  (v) => v,
  (v) => [v[1], -v[0], v[2]],
  (v) => [v[0], -v[2], v[1]],
];

// For one rotation: where each facelet goes, how colours are renamed, and
// which original face a solver move on face f turns.
function makeTransform(rot) {
  const dest = new Int32Array(54);
  for (let i = 0; i < 54; i++) {
    dest[i] = INDEX_OF.get(rot(POS[i]).join(',') + '|' + rot(NORM[i]).join(','));
  }
  const colour = [];
  const solverFaceToOriginal = [];
  for (let f = 0; f < 6; f++) {
    const mapped = rot(NORMAL[f]).join(',');
    colour[f] = NORMAL.findIndex((n) => n.join(',') === mapped);
  }
  for (let f = 0; f < 6; f++) solverFaceToOriginal[colour[f]] = f;
  return { dest, colour, solverFaceToOriginal };
}

function rotateFacelets(s, transform) {
  const { dest, colour } = transform;
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[dest[i]] = FACES[colour[FACES.indexOf(s[i])]];
  return out.join('');
}

// ------------------------------------------------------------------- cubies
// Corner positions URF UFL ULB UBR DFR DLF DBL DRB and edge positions
// UR UF UL UB DR DF DL DB FR FL BL BR, with the facelets of each position
// in the kit's order (primary facelet first).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOUR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOUR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const CORNER_BY_COLOURS = new Map(
  CORNER_COLOUR.map((s, i) => [[...s].sort().join(''), i]),
);
const EDGE_BY_COLOURS = new Map(
  EDGE_COLOUR.map((s, i) => [[...s].sort().join(''), i]),
);

// Parse a 54-letter facelet string into cubie permutation/orientation.
// Orientation counts where the cubie's primary colour (its U/D colour for
// corners and UD edges, F/B for slice edges) sits in the position's
// facelet list.
function parseCube(s) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((j) => s[j]);
    const k = CORNER_BY_COLOURS.get([...cols].sort().join(''));
    cp[i] = k;
    co[i] = cols.indexOf(CORNER_COLOUR[k][0]);
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_FACELET[i].map((j) => s[j]);
    const k = EDGE_BY_COLOURS.get([...cols].sort().join(''));
    ep[i] = k;
    eo[i] = cols.indexOf(EDGE_COLOUR[k][0]);
  }
  return { cp, co, ep, eo };
}

const SOLVED_STRING =
  'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// A move in cubie form, derived by turning the solved cube's facelets.
function moveCubie(face) {
  const dest = turnDest(face);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[dest[i]] = SOLVED_STRING[i];
  return parseCube(out.join(''));
}

// state after applying move m (both cubie form)
function multiply(st, m) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = st.cp[from];
    co[to] = (st.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = st.ep[from];
    eo[to] = (st.eo[from] + m.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

const SOLVED = parseCube(SOLVED_STRING);
// Move numbers: face * 3 + power, power 0 = quarter, 1 = half, 2 = counter.
const MOVE_CUBIE = [];
for (let f = 0; f < 6; f++) {
  let cur = SOLVED;
  const quarter = moveCubie(f);
  for (let p = 0; p < 3; p++) {
    cur = multiply(cur, quarter);
    MOVE_CUBIE[f * 3 + p] = cur;
  }
}
const FACE_OF = (m) => (m / 3) | 0;
const FACE_AXIS = [0, 1, 2, 0, 1, 2]; // U/D, R/L, F/B

function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// --------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) {
    BINOM[n][k] = k === 0 || k === n ? 1 : k > n ? 0
      : (BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
  }
}

function twistOf(co) {
  let v = 0;
  for (let i = 6; i >= 0; i--) v = v * 3 + co[i];
  return v;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 10; i >= 0; i--) v = v * 2 + eo[i];
  return v;
}
// Rank of the set of positions holding the four slice edges (cubies 8..11).
// The solved set {8,9,10,11} ranks 494.
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return BINOM[p[3]][4] + BINOM[p[2]][3] + BINOM[p[1]][2] + BINOM[p[0]][1];
}
function permRank(a) {
  let v = 0;
  for (let i = 0; i < a.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < a.length; j++) if (a[j] < a[i]) smaller++;
    v += smaller * FACT[a.length - 1 - i];
  }
  return v;
}
function permUnrank(v, n) {
  const pool = Array.from({ length: n }, (_, i) => i);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const k = (v / FACT[i]) | 0;
    v -= k * FACT[i];
    out.push(pool.splice(k, 1)[0]);
  }
  return out;
}

// Representative cubie states realising each coordinate value; move tables
// are built by applying moves to representatives and re-reading the
// coordinate. (Each coordinate's transition depends only on its value.)
function twistRep(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = v % 3;
    sum += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [...Array(12).keys()], eo: new Array(12).fill(0) };
}
function flipRep(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = v & 1;
    sum += eo[i];
    v >>= 1;
  }
  eo[11] = sum & 1;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [...Array(12).keys()], eo };
}
function sliceRep(v) {
  const p = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (BINOM[n + 1][k] <= v) n++;
    p[k - 1] = n;
    v -= BINOM[n][k];
  }
  const ep = new Array(12).fill(-1);
  p.forEach((pos, i) => { ep[pos] = 8 + i; });
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function cornerRep(v) {
  return { cp: permUnrank(v, 8), co: new Array(8).fill(0), ep: [...Array(12).keys()], eo: new Array(12).fill(0) };
}
function udEdgeRep(v) {
  const ep = permUnrank(v, 8).concat([8, 9, 10, 11]);
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function slicePermRep(v) {
  const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(v, 4).map((x) => x + 8));
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}

const PHASE1_MOVES = Array.from({ length: 18 }, (_, i) => i);
// Phase-1 move order: side faces first. U/D turns leave twist, flip and
// slice unchanged, so leading with them grows subtrees that make no
// progress toward the subgroup.
const PHASE1_ORDER = [1, 4, 2, 5, 0, 3].flatMap((f) => [f * 3, f * 3 + 1, f * 3 + 2]);
const ORDER_FACES = PHASE1_ORDER.map((m) => (m / 3) | 0);
// Moves that keep the phase-2 subgroup: U, U2, U', D, D2, D', R2, F2, L2, B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

function buildMoveTable(count, rep, coord, moves) {
  const table = new Int32Array(count * moves.length);
  for (let v = 0; v < count; v++) {
    const st = rep(v);
    for (let i = 0; i < moves.length; i++) {
      table[v * moves.length + i] = coord(multiply(st, MOVE_CUBIE[moves[i]]));
    }
  }
  return table;
}

const twistMove = buildMoveTable(2187, twistRep, (st) => twistOf(st.co), PHASE1_MOVES);
const flipMove = buildMoveTable(2048, flipRep, (st) => flipOf(st.eo), PHASE1_MOVES);
const sliceMove = buildMoveTable(495, sliceRep, (st) => sliceOf(st.ep), PHASE1_MOVES);
const cornerMove = buildMoveTable(40320, cornerRep, (st) => permRank(st.cp), PHASE2_MOVES);
const udEdgeMove = buildMoveTable(40320, udEdgeRep, (st) => permRank(st.ep.slice(0, 8)), PHASE2_MOVES);
const slicePermMove = buildMoveTable(24, slicePermRep, (st) => permRank(st.ep.slice(8).map((x) => x - 8)), PHASE2_MOVES);

// Breadth-first pruning table over a pair of coordinates.
function buildPruning(aCount, bCount, aTable, bTable, nMoves, startA, startB) {
  const dist = new Uint8Array(aCount * bCount).fill(255);
  const queue = new Int32Array(aCount * bCount);
  let head = 0;
  let tail = 0;
  const start = startA * bCount + startB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / bCount) | 0;
    const b = cur - a * bCount;
    const d = dist[cur] + 1;
    const aBase = a * nMoves;
    const bBase = b * nMoves;
    for (let i = 0; i < nMoves; i++) {
      const nxt = aTable[aBase + i] * bCount + bTable[bBase + i];
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

const SLICE_SOLVED = 494;
const pruneFlip = buildPruning(495, 2048, sliceMove, flipMove, 18, SLICE_SOLVED, 0);
const pruneTwist = buildPruning(495, 2187, sliceMove, twistMove, 18, SLICE_SOLVED, 0);
const pruneCorner = buildPruning(24, 40320, slicePermMove, cornerMove, 10, 0, 0);
const pruneEdge = buildPruning(24, 40320, slicePermMove, udEdgeMove, 10, 0, 0);

// -------------------------------------------------------------------- search
// One shared node budget counter; a search that runs out throws and the
// caller keeps whatever best solution it already has.
let nodesLeft = 0;
let phase2Left = Infinity;
const BUDGET_OUT = Symbol('budget');
const PHASE2_OUT = Symbol('phase2-budget');

function spendNode() {
  if (--nodesLeft < 0) throw BUDGET_OUT;
  if (--phase2Left < 0) throw PHASE2_OUT;
}

// Phase 2: depth-first search for any solution of at most `bound` moves.
// Returns the move list, or null. `path` is scratch space.
function phase2(cp, ue, sp, bound, depth, prevFace, path) {
  spendNode();
  if (cp === 0 && ue === 0 && sp === 0) return path.slice(0, depth);
  const h = Math.max(pruneCorner[sp * 40320 + cp], pruneEdge[sp * 40320 + ue]);
  if (depth + h > bound) return null;
  for (let i = 0; i < 10; i++) {
    const m = PHASE2_MOVES[i];
    const face = FACE_OF(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && FACE_AXIS[face] === FACE_AXIS[prevFace] && face < prevFace) continue;
    path[depth] = m;
    const found = phase2(
      cornerMove[cp * 10 + i], udEdgeMove[ue * 10 + i], slicePermMove[sp * 10 + i],
      bound, depth + 1, face, path,
    );
    if (found) return found;
  }
  return null;
}

// Search one axis of one cube at one exact phase-1 depth `d1`: DFS pruned
// by depth + heuristic > d1 (far stronger than a loose cap, and short
// phase-1 entries are enumerated completely before long ones are tried).
// Whenever the subgroup is reached at exactly d1, try to finish in phase 2
// strictly inside `best`. Mutates best = { len, moves } (solver-face move
// numbers). Throws BUDGET_OUT when the node budget runs out; improvements
// already recorded in `best` stand.
function searchAxisDepth(start, d1, best) {
  const twist0 = twistOf(start.co);
  const flip0 = flipOf(start.eo);
  const slice0 = sliceOf(start.ep);
  const h0 = Math.max(
    pruneFlip[slice0 * 2048 + flip0], pruneTwist[slice0 * 2187 + twist0],
  );
  if (h0 > d1) return;
  const path = new Array(32);
  const path2 = new Array(32);

  function finishInPhase2(depth) {
    // Rebuild the cubie state this phase-1 path reaches and read its
    // phase-2 coordinates.
    let st = start;
    for (let i = 0; i < depth; i++) st = multiply(st, MOVE_CUBIE[path[i]]);
    const cp = permRank(st.cp);
    const ue = permRank(st.ep.slice(0, 8));
    const sp = permRank(st.ep.slice(8).map((x) => x - 8));
    // Phase 2 never needs more than 20 moves; cap the bound there so
    // the first (incumbent-free) search still terminates.
    const bound = Math.min(best.len - 1 - depth, 20);
    const h2 = Math.max(pruneCorner[sp * 40320 + cp], pruneEdge[sp * 40320 + ue]);
    if (h2 > bound) return;
    // Cap the nodes one phase-1 path may spend in phase 2: proving a
    // single path cannot improve is usually dearer than trying the
    // next path. The cap is generous only while no incumbent exists.
    phase2Left = best.moves ? PHASE2_HIT_NODES : PHASE2_FIRST_NODES;
    let tail = null;
    try {
      // IDA*: raise the phase-2 bound from its heuristic upward, so the
      // first finish found for this path is its shortest.
      for (let b = h2; b <= bound && !tail; b++) {
        tail = phase2(cp, ue, sp, b, 0, -1, path2);
      }
    } catch (e) {
      if (e !== PHASE2_OUT) throw e;
    } finally {
      phase2Left = Infinity;
    }
    if (tail) {
      const moves = simplify(path.slice(0, depth).concat(tail));
      if (moves.length < best.len) {
        best.len = moves.length;
        best.moves = moves;
      }
    }
  }

  function dfs(twist, flip, slice, depth, prevFace) {
    if (--nodesLeft < 0) throw BUDGET_OUT;
    const hf = pruneFlip[slice * 2048 + flip];
    const ht = pruneTwist[slice * 2187 + twist];
    const h = hf > ht ? hf : ht;
    if (depth + h > d1) return;
    if (h === 0) {
      // In the subgroup. Only the exact-depth iteration owns this hit;
      // shallower hits were finished by their own iteration.
      if (depth === d1) finishInPhase2(depth);
      return;
    }
    if (depth >= d1) return;
    const tBase = twist * 18;
    const fBase = flip * 18;
    const sBase = slice * 18;
    for (let i = 0; i < 18; i++) {
      const face = ORDER_FACES[i];
      if (face === prevFace) continue;
      if (prevFace >= 0 && FACE_AXIS[face] === FACE_AXIS[prevFace] && face < prevFace) continue;
      const m = PHASE1_ORDER[i];
      path[depth] = m;
      dfs(twistMove[tBase + m], flipMove[fBase + m], sliceMove[sBase + m], depth + 1, face);
    }
  }

  dfs(twist0, flip0, slice0, 0, -1);
}

// Merge adjacent turns of one face, and turns of one face separated only
// by the opposite face (which commutes with it), until nothing merges.
function simplify(moves) {
  let list = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of list) {
      const face = FACE_OF(m);
      const power = (m % 3) + 1; // quarter turns: 1, 2 or 3
      if (out.length && FACE_OF(out[out.length - 1]) === face) {
        const prev = out.pop();
        const total = ((prev % 3) + 1 + power) % 4;
        if (total !== 0) out.push(face * 3 + total - 1);
        changed = true;
      } else if (
        out.length >= 2 &&
        FACE_OF(out[out.length - 2]) === face &&
        FACE_AXIS[FACE_OF(out[out.length - 1])] === FACE_AXIS[face]
      ) {
        const middle = out.pop();
        const prev = out.pop();
        const total = ((prev % 3) + 1 + power) % 4;
        out.push(middle);
        if (total !== 0) out.push(face * 3 + total - 1);
        changed = true;
      } else {
        out.push(m);
      }
    }
    list = out;
  }
  return list;
}

// Budgets in counted search nodes, per cube, variant and phase-1 depth.
// Short phase-1 depths enumerate completely and cheaply; the deep ones
// (11, 12) get the larger shares. Sized from local measurement: the
// practice set runs in about 22 s of the 60 s wall, leaving room for a
// harder set and a slower grader machine. Because the budget counts
// nodes, not seconds, the wall is bounded the same way on any set.
const NODES_BY_DEPTH = [
  200_000, 200_000, 200_000, 200_000, 200_000, 200_000, 200_000,
  400_000, 800_000, 1_200_000, 1_600_000, 2_400_000, 4_200_000,
];
const PHASE2_HIT_NODES = 20_000;
const PHASE2_FIRST_NODES = 2_000_000;

// The inverse cube: solving it and reversing the answer (each turn
// inverted) solves the original, so it is a free extra orientation.
function inverseCube(st) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[st.cp[i]] = i;
    co[st.cp[i]] = (3 - st.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[st.ep[i]] = i;
    eo[st.ep[i]] = st.eo[i];
  }
  return { cp, co, ep, eo };
}
const INVERSE_POWER = [2, 1, 0];

function solveAll(cubes) {
  // cubes: [{ id, facelets, state }] in original orientation.
  const jobs = cubes.map((cube) => {
    // Six variants: three axes, each also as its inverse cube.
    const variants = [];
    for (let axis = 0; axis < 3; axis++) {
      const transform = makeTransform(AXIS_ROT[axis]);
      const rotated = parseCube(rotateFacelets(cube.facelets, transform));
      variants.push({ transform, inv: false, state: rotated });
      variants.push({ transform, inv: true, state: inverseCube(rotated) });
    }
    return {
      cube,
      best: { len: Infinity, moves: null }, // original-face move numbers
      variants,
    };
  });

  // Exact phase-1 depth, shallow first, across every cube and axis, so
  // every cube holds a good solution before the expensive depths start.
  for (let d1 = 0; d1 <= 12; d1++) {
    for (const job of jobs) {
      if (job.best.len <= 14) continue; // at or under the best possible par
      // A phase-1 entry of depth d1 can only improve the incumbent if
      // some phase-2 finish fits inside it; phase 2 needs at least 0,
      // and in practice several moves, so skip depths that leave no room.
      if (d1 >= job.best.len) continue;
      for (const variant of job.variants) {
        if (job.best.len <= 14) break;
        nodesLeft = NODES_BY_DEPTH[d1];
        const found = { len: job.best.len, moves: null };
        try {
          searchAxisDepth(variant.state, d1, found);
        } catch (e) {
          if (e !== BUDGET_OUT) throw e;
          // Budget spent: keep any improvement found before it ran out.
        }
        if (found.moves && found.len < job.best.len) {
          const map = variant.transform.solverFaceToOriginal;
          let solverMoves = found.moves;
          if (variant.inv) {
            solverMoves = solverMoves.slice().reverse().map(
              (m) => FACE_OF(m) * 3 + INVERSE_POWER[m % 3],
            );
          }
          const moves = simplify(solverMoves.map(
            (m) => map[FACE_OF(m)] * 3 + (m % 3),
          ));
          // Never trust the axis bookkeeping blindly: replay the answer
          // on the original cube before accepting it.
          let st = job.cube.state;
          for (const m of moves) st = multiply(st, MOVE_CUBIE[m]);
          if (isSolved(st)) job.best = { len: moves.length, moves };
        }
      }
    }
  }
  return jobs;
}

// ------------------------------------------------------------------------ IO
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) {
  MOVE_NAME[f * 3] = FACES[f];
  MOVE_NAME[f * 3 + 1] = FACES[f] + '2';
  MOVE_NAME[f * 3 + 2] = FACES[f] + "'";
}

const ids = readdirSync(INPUT_DIR).sort();
const cubes = ids.map((id) => {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  return { id, facelets, state: parseCube(facelets) };
});

const jobs = solveAll(cubes);
for (const job of jobs) {
  const dir = join(OUTPUT_DIR, job.cube.id);
  mkdirSync(dir, { recursive: true });
  const text = job.best.moves
    ? job.best.moves.map((m) => MOVE_NAME[m]).join(' ') + '\n'
    : '\n';
  writeFileSync(join(dir, 'solution.txt'), text);
}
