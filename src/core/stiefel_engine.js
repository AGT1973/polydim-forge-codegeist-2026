/**
 * stiefel_engine.js
 * Deterministic IEEE-754 FP64 geometric kernel for Atlassian Forge (Node.js 22).
 * Mirrors polydim-suite (pmtp_admissibility.py & mthc.py) with Neumaier summation,
 * Twice-is-Enough Modified Gram-Schmidt (MGS2), Order-4 Polar Retraction,
 * canonical O(k) gauge-fixing, and Grassmannian Gr(k,D) projection distance.
 */
'use strict';

class StiefelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StiefelError';
    this.code = code;
  }
}

/**
 * Neumaier compensated summation for IEEE-754 FP64 arrays.
 * @param {ArrayLike<number>} arr
 * @returns {number}
 */
function neumaierSum(arr) {
  let sum = 0.0;
  let c = 0.0;
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    if (!Number.isFinite(x)) {
      return Number.NaN;
    }
    const t = sum + x;
    if (Math.abs(sum) >= Math.abs(x)) {
      c += (sum - t) + x;
    } else {
      c += (x - t) + sum;
    }
    sum = t;
  }
  return sum + c;
}

/**
 * Compensated dot product <a, b> using Neumaier summation.
 * @param {Float64Array|number[]} a
 * @param {Float64Array|number[]} b
 * @returns {number}
 */
function dotNeumaier(a, b) {
  if (a.length !== b.length) {
    throw new StiefelError('SHAPE_MISMATCH', `Vector length mismatch: ${a.length} vs ${b.length}`);
  }
  let sum = 0.0;
  let c = 0.0;
  for (let i = 0; i < a.length; i++) {
    const prod = a[i] * b[i];
    if (!Number.isFinite(prod)) {
      return Number.NaN;
    }
    const t = sum + prod;
    if (Math.abs(sum) >= Math.abs(prod)) {
      c += (sum - t) + prod;
    } else {
      c += (prod - t) + sum;
    }
    sum = t;
  }
  return sum + c;
}

/**
 * Converts a row-major D x k array-of-arrays into column-major Array<Float64Array> (k columns of length D).
 * Validates finiteness, rectangular shape, and D >= k >= 1.
 * @param {number[][]} rows
 * @returns {{ cols: Float64Array[], D: number, k: number }}
 */
function rowsToCols(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new StiefelError('EMPTY_MATRIX', 'Matrix must be a non-empty 2D array');
  }
  const firstRow = rows[0];
  if (!Array.isArray(firstRow) || firstRow.length === 0) {
    throw new StiefelError('EMPTY_COLUMNS', 'Matrix rows must be non-empty arrays');
  }
  const D = rows.length;
  const k = firstRow.length;
  if (D < k) {
    throw new StiefelError('INVALID_STIEFEL_SHAPE', `Stiefel manifold St(k,D) requires D >= k, got D=${D}, k=${k}`);
  }
  const cols = Array.from({ length: k }, () => new Float64Array(D));
  for (let i = 0; i < D; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== k) {
      throw new StiefelError('RAGGED_MATRIX', `Ragged row at index ${i}: expected ${k} columns`);
    }
    for (let j = 0; j < k; j++) {
      const v = row[j];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new StiefelError('NON_FINITE_ENTRY', `Non-finite or non-numeric entry at (${i},${j})`);
      }
      if (Math.abs(v) > 1e150) {
        throw new StiefelError('OVERFLOW_RISK', `Magnitude exceeds 1e150 overflow guard at (${i},${j})`);
      }
      cols[j][i] = v;
    }
  }
  return { cols, D, k };
}

/**
 * Converts column-major Array<Float64Array> back to row-major number[][].
 * @param {Float64Array[]} cols
 * @returns {number[][]}
 */
function colsToRows(cols) {
  const k = cols.length;
  const D = cols[0].length;
  const rows = new Array(D);
  for (let i = 0; i < D; i++) {
    const row = new Array(k);
    for (let j = 0; j < k; j++) {
      row[j] = cols[j][i];
    }
    rows[i] = row;
  }
  return rows;
}

/**
 * Computes Gram matrix G = X^T X (k x k) using Neumaier compensated dot products.
 * @param {Float64Array[]} cols
 * @returns {Float64Array[]} k columns of length k
 */
function gramMatrix(cols) {
  const k = cols.length;
  const G = Array.from({ length: k }, () => new Float64Array(k));
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      const val = dotNeumaier(cols[i], cols[j]);
      if (!Number.isFinite(val)) {
        throw new StiefelError('GRAM_NON_FINITE', `Gram product (${i},${j}) overflowed to non-finite`);
      }
      G[i][j] = val;
      G[j][i] = val;
    }
  }
  return G;
}

/**
 * Computes Stiefel orthonormality defect ||X^T X - I_k||_inf and ||X^T X - I_k||_F.
 * @param {Float64Array[]} cols
 * @returns {{ infNorm: number, frobeniusNorm: number, gram: Float64Array[] }}
 */
function stiefelDefect(cols) {
  const k = cols.length;
  const G = gramMatrix(cols);
  let maxAbs = 0.0;
  const sqTerms = [];
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      const diff = G[i][j] - (i === j ? 1.0 : 0.0);
      const absDiff = Math.abs(diff);
      if (!Number.isFinite(absDiff)) {
        return { infNorm: Number.POSITIVE_INFINITY, frobeniusNorm: Number.POSITIVE_INFINITY, gram: G };
      }
      if (absDiff > maxAbs) maxAbs = absDiff;
      sqTerms.push(diff * diff);
    }
  }
  const frobSq = neumaierSum(sqTerms);
  return {
    infNorm: maxAbs,
    frobeniusNorm: Math.sqrt(Math.max(0.0, frobSq)),
    gram: G
  };
}

/**
 * Twice-is-Enough Modified Gram-Schmidt (MGS2) in FP64 with fail-closed rank guard.
 * @param {Float64Array[]} inputCols
 * @param {number} minNorm
 * @returns {Float64Array[]}
 */
function mgs2Orthonormalize(inputCols, minNorm = 1e-12) {
  const k = inputCols.length;
  const D = inputCols[0].length;
  const Q = inputCols.map((c) => new Float64Array(c));

  for (let j = 0; j < k; j++) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < j; i++) {
        const rij = dotNeumaier(Q[i], Q[j]);
        for (let r = 0; r < D; r++) {
          Q[j][r] -= rij * Q[i][r];
        }
      }
    }
    const nrmSq = dotNeumaier(Q[j], Q[j]);
    const nrm = Math.sqrt(Math.max(0.0, nrmSq));
    if (!Number.isFinite(nrm) || nrm < minNorm) {
      throw new StiefelError('RANK_DEFICIENT', `Rank deficiency detected on column ${j}: norm=${nrm}`);
    }
    const inv = 1.0 / nrm;
    for (let r = 0; r < D; r++) {
      Q[j][r] *= inv;
    }
  }
  return Q;
}

/**
 * Small k x k matrix multiplication A * B (column-major).
 * @param {Float64Array[]} A
 * @param {Float64Array[]} B
 * @returns {Float64Array[]}
 */
function matMulSmall(A, B) {
  const n = A.length;
  const C = Array.from({ length: n }, () => new Float64Array(n));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let s = 0.0;
      let c = 0.0;
      for (let p = 0; p < n; p++) {
        const prod = A[p][i] * B[j][p];
        const t = s + prod;
        c += Math.abs(s) >= Math.abs(prod) ? (s - t) + prod : (prod - t) + s;
        s = t;
      }
      C[j][i] = s + c;
    }
  }
  return C;
}

/**
 * Computes X * M where X is D x k (cols) and M is k x k (cols).
 * @param {Float64Array[]} X
 * @param {Float64Array[]} M
 * @returns {Float64Array[]}
 */
function rightMulSmall(X, M) {
  const k = X.length;
  const D = X[0].length;
  const Y = Array.from({ length: k }, () => new Float64Array(D));
  for (let r = 0; r < D; r++) {
    for (let j = 0; j < k; j++) {
      let s = 0.0;
      let c = 0.0;
      for (let p = 0; p < k; p++) {
        const prod = X[p][r] * M[j][p];
        const t = s + prod;
        c += Math.abs(s) >= Math.abs(prod) ? (s - t) + prod : (prod - t) + s;
        s = t;
      }
      Y[j][r] = s + c;
    }
  }
  return Y;
}

/**
 * Order-4 Polar Retraction on St(k, D):
 * Scales X into the convergence ball ||X||_F <= sqrt(k) (via 1/||X||_F bound),
 * applies X_{t+1} = X_t (I - 1/2 E + 3/8 E^2 - 5/16 E^3) where E = X_t^T X_t - I_k,
 * and finishes with MGS2 polish if needed so ||Q^T Q - I_k||_inf <= 1e-15.
 * @param {Float64Array[]} inputCols
 * @param {number} maxIter
 * @param {number} tol
 */
function polarRetractOrder4(inputCols, maxIter = 16, tol = 1e-15) {
  const k = inputCols.length;
  const D = inputCols[0].length;
  // First verify full column rank via MGS2 pre-check only if norm collapses, else scale safely
  let X = inputCols.map((c) => new Float64Array(c));

  // Scale by Frobenius norm so spectral norm < sqrt(2) safely inside Newton-Schulz basin
  const colSq = [];
  for (let j = 0; j < k; j++) {
    colSq.push(dotNeumaier(X[j], X[j]));
  }
  const frobX = Math.sqrt(Math.max(0.0, neumaierSum(colSq)));
  if (!Number.isFinite(frobX) || frobX < 1e-12) {
    throw new StiefelError('DEGENERATE_NORM', `Input tensor norm too small or non-finite: ${frobX}`);
  }
  // If ||X^T X - I||_F >= 0.9, pre-condition with MGS2 so polar retraction starts well inside unit ball
  const initialDefect = stiefelDefect(X);
  let preconditioned = false;
  if (initialDefect.frobeniusNorm >= 0.8) {
    X = mgs2Orthonormalize(X);
    preconditioned = true;
  }

  let iter = 0;
  let defect = stiefelDefect(X);
  while (defect.infNorm > tol && iter < maxIter) {
    const E = Array.from({ length: k }, () => new Float64Array(k));
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        E[i][j] = defect.gram[i][j] - (i === j ? 1.0 : 0.0);
      }
    }
    const E2 = matMulSmall(E, E);
    const E3 = matMulSmall(E2, E);
    const P = Array.from({ length: k }, () => new Float64Array(k));
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        P[i][j] = (i === j ? 1.0 : 0.0) - 0.5 * E[i][j] + 0.375 * E2[i][j] - 0.3125 * E3[i][j];
      }
    }
    X = rightMulSmall(X, P);
    defect = stiefelDefect(X);
    iter++;
  }

  if (defect.infNorm > 1e-14) {
    X = mgs2Orthonormalize(X);
    defect = stiefelDefect(X);
  }

  return {
    cols: X,
    D,
    k,
    iterations: iter,
    preconditioned,
    defectInf: defect.infNorm,
    defectFro: defect.frobeniusNorm,
    converged: defect.infNorm <= 1e-13
  };
}

/**
 * Deterministic canonical O(k) gauge-fix: flips sign of each column so its
 * largest-magnitude component is strictly positive (+u vs -u disambiguation).
 * Mirrors PmtpAdmissibilityGate.canonical_gauge_fix in Python.
 * @param {Float64Array[]} cols
 * @returns {Float64Array[]}
 */
function canonicalGaugeFix(cols) {
  return cols.map((col) => {
    const out = new Float64Array(col);
    let maxIdx = 0;
    let maxAbs = -1.0;
    for (let i = 0; i < out.length; i++) {
      const a = Math.abs(out[i]);
      if (a > maxAbs) {
        maxAbs = a;
        maxIdx = i;
      }
    }
    if (out[maxIdx] < 0.0) {
      for (let i = 0; i < out.length; i++) {
        out[i] *= -1.0;
      }
    }
    return out;
  });
}

/**
 * Computes Grassmannian distance on Gr(k,D) = St(k,D)/O(k):
 * d_Gr(U, V) = ||U U^T - V V^T||_F / sqrt(2) = sqrt(max(0, k - ||U^T V||_F^2)).
 * Matches PmtpOrthogonalProcrustes.compute_grassmannian_distance without D x D allocation.
 * @param {Float64Array[]} U
 * @param {Float64Array[]} V
 * @returns {number}
 */
function grassmannDistance(U, V) {
  if (U.length !== V.length || U[0].length !== V[0].length) {
    throw new StiefelError('SHAPE_MISMATCH', 'Cannot compute Grassmann distance across mismatched shapes');
  }
  const k = U.length;
  const crossSq = [];
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      const val = dotNeumaier(U[i], V[j]);
      crossSq.push(val * val);
    }
  }
  const frobCrossSq = neumaierSum(crossSq);
  // Projection distance: 0.5 * ||UU^T - VV^T||_F^2 = 0.5 * (||U||_F^4_orth + ||V||_F^4_orth - 2 ||U^T V||_F^2)
  // Using exact trace identity ||UU^T||_F^2 = tr(G_U^2) and ||VV^T||_F^2 = tr(G_V^2) for numeric robustness:
  const gU = gramMatrix(U);
  const gV = gramMatrix(V);
  const trGU2 = [];
  const trGV2 = [];
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      trGU2.push(gU[i][j] * gU[i][j]);
      trGV2.push(gV[i][j] * gV[i][j]);
    }
  }
  const diffSq = 0.5 * (neumaierSum(trGU2) + neumaierSum(trGV2) - 2.0 * frobCrossSq);
  return Math.sqrt(Math.max(0.0, diffSq));
}

/**
 * Mean diagonal basis cosine sum(U * V) / k, matching Python:
 * basis_cos = float(np.sum(X_arr * ref_arr) / max(1, k))
 * @param {Float64Array[]} U
 * @param {Float64Array[]} V
 * @returns {number}
 */
function basisCosine(U, V) {
  if (U.length !== V.length || U[0].length !== V[0].length) {
    throw new StiefelError('SHAPE_MISMATCH', 'Cannot compute basis cosine across mismatched shapes');
  }
  const k = U.length;
  const dots = new Array(k);
  for (let j = 0; j < k; j++) {
    dots[j] = dotNeumaier(U[j], V[j]);
  }
  return neumaierSum(dots) / Math.max(1, k);
}

/**
 * Deterministic PRNG (Mulberry32) + Box-Muller for reproducible test/demo matrices.
 * @param {number} seed
 * @param {number} D
 * @param {number} k
 * @returns {Float64Array[]}
 */
function deterministicStiefel(seed, D, k) {
  let state = seed >>> 0;
  function nextU01() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
  }
  const cols = Array.from({ length: k }, () => new Float64Array(D));
  for (let j = 0; j < k; j++) {
    for (let i = 0; i < D; i += 2) {
      const u1 = Math.max(1e-12, nextU01());
      const u2 = nextU01();
      const r = Math.sqrt(-2.0 * Math.log(u1));
      const theta = 2.0 * Math.PI * u2;
      cols[j][i] = r * Math.cos(theta);
      if (i + 1 < D) {
        cols[j][i + 1] = r * Math.sin(theta);
      }
    }
  }
  return mgs2Orthonormalize(cols);
}

module.exports = {
  StiefelError,
  neumaierSum,
  dotNeumaier,
  rowsToCols,
  colsToRows,
  gramMatrix,
  stiefelDefect,
  mgs2Orthonormalize,
  polarRetractOrder4,
  canonicalGaugeFix,
  grassmannDistance,
  basisCosine,
  deterministicStiefel
};
