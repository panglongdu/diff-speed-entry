// Fast drop-in replacement for makefun-diff 1.0.0.
//
// Returns exactly makefun-diff's patch of { old, new }, as one string, but
// computed with integer line ids and typed-array Myers search instead of
// jsdiff's path objects, so it runs several times faster.
//
// The rule it follows, word for word (makefun-diff 1.0.0's header):
// lines are cut after every "\n" (the only separator); two lines are equal
// only when they are the same code units, newline or its absence included.
// The common prefix is kept, then the common suffix of what is left; between
// them Myers's greedy search from the first lines, keeping on each diagonal
// the path reaching furthest into the old text and, when a deletion and an
// insertion reach the same point, the deletion's; never moving past either
// text's end, pruning no edge diagonal, and following every run of lines
// equal in both as far as it goes; the first path to reach both ends is the
// script. The patch: a header line, then hunks with up to 3 kept lines of
// context around each change run, runs at most 6 kept lines apart sharing a
// hunk; a line with no trailing newline is written with one plus a "%" line;
// identical texts are the header alone.

export const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/** Line ids: 0 = kept, 1 = deleted, 2 = inserted. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * A text's lines, each with its "\n" (the last one without, when the text
 * does not end in one), interned: equal lines get one id, so the search
 * compares integers. byId[id] is the line's text, for the patch.
 */
function tokenizeIds(text, intern, byId) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const ids = new Int32Array(last + (parts[last] !== '' ? 1 : 0));
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    let id = intern.get(line);
    if (id === undefined) {
      id = byId.length;
      intern.set(line, id);
      byId.push(line);
    }
    ids[i] = id;
  }
  if (parts[last] !== '') {
    const line = parts[last];
    let id = intern.get(line);
    if (id === undefined) {
      id = byId.length;
      intern.set(line, id);
      byId.push(line);
    }
    ids[last] = id;
  }
  return ids;
}

/**
 * Myers's greedy search on the middle sections a and b (Int32Array of line
 * ids, lengths n and m), exactly makefun-diff's rule, with the furthest
 * point of every diagonal of every depth kept in one flat array so the
 * script can be walked back. Returns { D, Vs } where Vs[d * d + (k + d)]
 * is the old lines consumed on diagonal k at depth d, or -1 for no path.
 * (X counts old lines consumed; Y = X - k counts new lines consumed.)
 */
function myers(a, b) {
  const n = a.length;
  const m = b.length;
  const kStar = n - m;
  const maxD = n + m;
  // Vs grows as the search deepens; every cell starts at -1 (no path).
  let cap = 1024;
  let Vs = new Int32Array((cap + 1) * (cap + 1));
  Vs.fill(-1);
  const growVs = (d) => {
    const need = (d + 1) * (d + 1) + 1;
    if (need <= Vs.length) return;
    let nc = cap * 2;
    while ((nc + 1) * (nc + 1) < need) nc *= 2;
    const next = new Int32Array((nc + 1) * (nc + 1));
    next.set(Vs);
    next.fill(-1, Vs.length);
    Vs = next;
    cap = nc;
  };

  // Depth 0: the snake from the first lines.
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  Vs[0] = x;
  if (x >= n && x >= m) return { D: 0, Vs };
  for (let d = 1; d <= maxD; d++) {
    growVs(d);
    const row = d * d;
    const prow = (d - 1) * (d - 1);
    // Vs index of diagonal k-1 at depth d-1 is prow + (k - 1) + (d - 1),
    // of diagonal k+1 prow + (k + 1) + (d - 1); at k = -d those are
    // prow - 2 and prow, and each grows by 2 as k grows by 2.
    let iDel = prow - 2; // Vs index of diagonal k-1 at depth d-1, k=-d
    let iIns = prow; // Vs index of diagonal k+1 at depth d-1, k=-d
    let iWr = row; // Vs index of diagonal k at depth d, k=-d
    for (let k = -d; k <= d; k += 2) {
      const vDel = Vs[iDel];
      const vIns = Vs[iIns];
      const canDel = vDel >= 0 && vDel < n;
      const canIns = vIns >= 0 && vIns - k - 1 < m;
      let X;
      if (!canDel && !canIns) {
        X = -1;
      } else {
        // The deletion's candidate reaches further into the old text, and
        // the deletion wins when both reach one point.
        X = canDel && (!canIns || vDel + 1 >= vIns) ? vDel + 1 : vIns;
        let Y = X - k;
        while (X < n && Y < m && a[X] === b[Y]) {
          X++;
          Y++;
        }
        if (X >= n && Y >= m) {
          Vs[iWr] = X;
          return { D: d, Vs };
        }
      }
      Vs[iWr] = X;
      iDel += 2;
      iIns += 2;
      iWr += 2;
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * Walk the kept diagonals back from both ends to the edit script's runs.
 * The snake at each step needs no line comparisons: its length is the
 * furthest point Vs keeps for the depth minus the point the edit step
 * landed on (X - Xs), and the depth-0 snake is what is left at the end.
 * Runs are built backwards, then reversed.
 */
function backtrackRuns(a, b, D, Vs) {
  const n = a.length;
  const m = b.length;
  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  let X = n;
  let Y = m;
  for (let d = D; d >= 1; d--) {
    const k = X - Y;
    const prow = (d - 1) * (d - 1);
    const vDel = Vs[prow + (k - 1) + (d - 1)];
    const vIns = Vs[prow + (k + 1) + (d - 1)];
    const canDel = vDel >= 0 && vDel < n;
    const canIns = vIns >= 0 && vIns - k - 1 < m;
    let Xs;
    let del;
    if (canDel && (!canIns || vDel + 1 >= vIns)) {
      Xs = vDel + 1;
      del = true;
    } else if (canIns) {
      Xs = vIns;
      del = false;
    } else {
      throw new Error('makefun-diff: backtrack stuck');
    }
    push(KEEP, X - Xs);
    push(del ? DELETE : INSERT, 1);
    X = Xs;
    Y = Xs - k;
    if (del) X--;
    else Y--;
  }
  push(KEEP, X);
  runs.reverse();
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const byId = [];
  const a = tokenizeIds(input.old, intern, byId);
  const b = tokenizeIds(input.new, intern, byId);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const midA = a.subarray(prefix, n - suffix);
  const midB = b.subarray(prefix, m - suffix);
  const { D, Vs } = myers(midA, midB);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...backtrackRuns(midA, midB, D, Vs));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', byId[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', byId[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', byId[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', byId[a[at]]));
  }
  return out.join('');
}
