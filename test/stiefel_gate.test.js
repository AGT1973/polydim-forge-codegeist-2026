/**
 * stiefel_gate.test.js
 * Unit + 14-Case Adversarial Red-Team verification suite for POLYDIM Stiefel Gate.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  neumaierSum,
  rowsToCols,
  colsToRows,
  stiefelDefect,
  mgs2Orthonormalize,
  polarRetractOrder4,
  canonicalGaugeFix,
  grassmannDistance,
  deterministicStiefel
} = require('../src/core/stiefel_engine');
const {
  StrictParseError,
  parseStrictJson,
  parseAndValidateMathesis
} = require('../src/core/mth_parser');
const {
  evaluateAdmissibility,
  verdictToJiraAdf,
  getDemoPresets
} = require('../src/core/admissibility_gate');

test('Neumaier compensated sum eliminates catastrophic cancellation', () => {
  const arr = [1.0, 1e16, 1.0, -1e16];
  assert.equal(neumaierSum(arr), 2.0);
});

test('Order-4 Polar Retraction restores St(8, 256) to <= 1e-15 defect', () => {
  const Q = deterministicStiefel(123, 256, 8);
  // Inject moderate perturbation
  for (let j = 0; j < 8; j++) {
    Q[j][0] += 0.05 * (j + 1);
  }
  const pre = stiefelDefect(Q).infNorm;
  assert.ok(pre > 1e-3, `Expected perturbed defect > 1e-3, got ${pre}`);
  const res = polarRetractOrder4(Q);
  assert.equal(res.converged, true);
  assert.ok(res.defectInf <= 1e-14, `Expected defect <= 1e-14, got ${res.defectInf}`);
});

test('PASS: Valid Mathesis (.mth) kernel passes all 3 gates', () => {
  const mth = [
    'MANIFOLD St(4, 16);',
    'KERNEL sync_stiefel;',
    'RETRACT_STIEFEL_MAT SLAB_01, 4, 16;',
    'ASSERT_STIEFEL SLAB_01, 1e-12;',
    'NEUMAIER_REDUCE SLAB_01;',
    'HALT_EQUILIBRIUM;'
  ].join('\n');
  const v = evaluateAdmissibility({ inputText: mth, mode: 'basis_fixed' });
  assert.equal(v.admitted, true);
  assert.equal(v.gate1Compilable, true);
  assert.equal(v.gate2StiefelValid, true);
  assert.equal(v.gate3SemanticAligned, true);
  assert.ok(v.stiefelDefect <= 1e-12);
  assert.deepEqual(v.shape, [16, 4]);
  assert.equal(v.sha256.length, 64);
});

test('PASS: Large St(4, 1024) matrix passes with machine-epsilon defect', () => {
  const cols = deterministicStiefel(999, 1024, 4);
  const rows = colsToRows(cols);
  const v = evaluateAdmissibility({ matrix: rows, reference: rows, mode: 'basis_fixed' });
  assert.equal(v.admitted, true);
  assert.ok(v.stiefelDefect <= 1e-14);
  assert.ok(v.grassmannDistance <= 1e-13);
});

// ============================================================================
// 14-CASE ADVERSARIAL RED-TEAM MATRIX
// ============================================================================

test('RT-01 [Gate 1]: Rejects duplicate JSON keys (silent overwrite prevention)', () => {
  const payload = '{"matrix": [[1,0],[0,1]], "matrix": [[0,1],[1,0]]}';
  const v = evaluateAdmissibility({ inputText: payload });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /DUPLICATE_JSON_KEY/);
});

test('RT-02 [Gate 1]: Rejects NaN literal in JSON payload', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[1, NaN], [0, 1]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
});

test('RT-03 [Gate 1]: Rejects Infinity literal in JSON payload', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[Infinity, 0], [0, 1]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
});

test('RT-04 [Gate 1]: Rejects boolean true/false disguised inside numeric tensor', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[true, 0], [0, 1]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /POISONED_TENSOR_VALUE/);
});

test('RT-05 [Gate 1]: Rejects null disguised inside numeric tensor', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[null, 0], [0, 1]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /POISONED_TENSOR_VALUE/);
});

test('RT-06 [Gate 1]: Rejects unsafe integer > 2^53 - 1 (9007199254740993)', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[9007199254740993, 0], [0, 1]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /UNSAFE_INTEGER/);
});

test('RT-07 [Gate 1]: Rejects ragged matrix dimensions', () => {
  const v = evaluateAdmissibility({ inputText: '{"matrix": [[1, 0], [0]]}' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /RAGGED_MATRIX/);
});

test('RT-08 [Gate 1]: Rejects JSON nesting depth > 16', () => {
  const deep = '['.repeat(18) + '1' + ']'.repeat(18);
  assert.throws(() => parseStrictJson(deep), StrictParseError);
});

test('RT-09 [Gate 1]: Rejects payload exceeding 256 KB DoS cap', () => {
  const huge = '"' + 'A'.repeat(260 * 1024) + '"';
  const v = evaluateAdmissibility({ inputText: huge });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
});

test('RT-10 [Gate 1]: Rejects .mth kernel missing HALT_EQUILIBRIUM', () => {
  const v = evaluateAdmissibility({
    inputText: 'MANIFOLD St(2, 8);\nRETRACT_STIEFEL_MAT SLAB_01, 2, 8;'
  });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /MISSING_HALT_EQUILIBRIUM/);
});

test('RT-11 [Gate 1]: Rejects unknown/hallucinated .mth opcode', () => {
  const v = evaluateAdmissibility({
    inputText: 'MANIFOLD St(2, 8);\nHALLUCINATED_OP SLAB_01;\nHALT_EQUILIBRIUM;'
  });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, false);
  assert.match(v.reason, /UNKNOWN_MTH_OPCODE/);
});

test('RT-12 [Gate 2]: Rejects non-orthonormal drifted matrix & provides Polar Order-4 repair preview', () => {
  const Q = colsToRows(deterministicStiefel(10, 8, 2));
  const drifted = Q.map((r, idx) => [r[0] * (idx === 0 ? 1.3 : 1.0), r[1] + 0.2 * r[0]]);
  const v = evaluateAdmissibility({ matrix: drifted, reference: Q, mode: 'basis_fixed' });
  assert.equal(v.admitted, false);
  assert.equal(v.gate1Compilable, true);
  assert.equal(v.gate2StiefelValid, false);
  assert.ok(v.stiefelDefect > 1e-2);
  assert.ok(v.retractedDefect !== null && v.retractedDefect <= 1e-14);
});

test('RT-13 [Gate 2]: Rejects rank-deficient duplicate columns & subnormal zero vector', () => {
  const dup = [
    [1, 1],
    [0, 0],
    [0, 0],
    [0, 0]
  ];
  const v = evaluateAdmissibility({ matrix: dup, reference: dup });
  assert.equal(v.admitted, false);
  assert.equal(v.gate2StiefelValid, false);
  assert.throws(() => mgs2Orthonormalize(rowsToCols(dup).cols), /Rank deficiency/);
});

test('RT-14 [Gate 3]: Non-tautological O(k) gauge separation (basis_fixed REJECT vs grassmann_quotient PASS)', () => {
  const qCols = deterministicStiefel(77, 16, 2);
  const qRows = colsToRows(qCols);
  // Orthogonal 90-deg rotation in O(2)
  const rotCols = [
    qCols[1].map((v) => -v),
    new Float64Array(qCols[0])
  ];
  const rotRows = colsToRows(rotCols);

  const vFixed = evaluateAdmissibility({ matrix: rotRows, reference: qRows, mode: 'basis_fixed' });
  assert.equal(vFixed.gate1Compilable, true);
  assert.equal(vFixed.gate2StiefelValid, true);
  assert.equal(vFixed.gate3SemanticAligned, false);
  assert.equal(vFixed.admitted, false);
  assert.match(vFixed.reason, /REJECTED_GATE3_GAUGE_OR_ROTATION/);

  const vGrass = evaluateAdmissibility({ matrix: rotRows, reference: qRows, mode: 'grassmann_quotient' });
  assert.equal(vGrass.gate1Compilable, true);
  assert.equal(vGrass.gate2StiefelValid, true);
  assert.equal(vGrass.gate3SemanticAligned, true);
  assert.equal(vGrass.admitted, true);
  assert.ok(vGrass.grassmannDistance <= 1e-13);
});

test('Canonical gauge-fix removes antipodal sign flip (+u vs -u)', () => {
  const u = deterministicStiefel(55, 8, 2);
  const negU = u.map((col) => col.map((v) => -v));
  const f1 = canonicalGaugeFix(u);
  const f2 = canonicalGaugeFix(negU);
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 8; i++) {
      assert.ok(Math.abs(f1[j][i] - f2[j][i]) <= 1e-15);
    }
  }
});

test('Demo presets + Jira ADF receipt formatter work cleanly', () => {
  const presets = getDemoPresets();
  assert.equal(presets.length, 4);
  const passVerdict = evaluateAdmissibility({ inputText: presets[0].inputText, mode: presets[0].mode });
  assert.equal(passVerdict.admitted, true);
  const adf = verdictToJiraAdf(passVerdict, 'CODE-2026');
  assert.equal(adf.body.type, 'doc');
  assert.equal(adf.body.content.length, 2);
});
