/**
 * mth_parser.js
 * Fail-closed strict JSON parser & Mathesis (.mth) lexer/AST validator.
 * Rejects duplicate JSON keys, NaN/Infinity, booleans/null in tensor arrays,
 * unsafe integers |n| > 2^53, ragged matrices, nesting depth > 16, and > 256 KB payloads.
 */
'use strict';

const MAX_INPUT_BYTES = 256 * 1024;
const MAX_JSON_NODES = 4096;
const MAX_JSON_DEPTH = 16;

const MTH_KEYWORDS = new Set([
  'ROT_LIE_SO', 'RETRACT_STIEFEL', 'RETRACT_STIEFEL_MAT', 'PROJECT_GRASSMANN', 'CLIFFORD_MULT',
  'DIALECTIC_LYAPUNOV', 'PMTP_TELEPATHY', 'COLLAPSE_MMIO', 'COLLAPSE_1D_MMIO', 'HALT_EQUILIBRIUM',
  'LYAPUNOV_DREAM', 'TANGENT_PROJECTION', 'ASSERT_STIEFEL',
  'SYMPLECTIC_COVARIANT_UK', 'ROT_SYMPLECTIC_UK', 'NEUMAIER_REDUCE', 'EXP_SE3', 'LOG_SE3', 'SYMPLECTIC_STEP',
  'LOGIC_ORTHO_NOT', 'LOGIC_MEET_PROJ', 'LOGIC_JOIN_SPAN', 'LOGIC_SASAKI_IMPL', 'LOGIC_FALSUM_GATE',
  'MANIFOLD', 'SLAB', 'KERNEL', 'FN', 'LET', 'CONST', 'RETURN', 'EMIT', 'PRINT', 'EXIT'
]);

const EXECUTABLE_OPS = new Set([
  'ROT_LIE_SO', 'RETRACT_STIEFEL', 'RETRACT_STIEFEL_MAT', 'PROJECT_GRASSMANN', 'CLIFFORD_MULT',
  'DIALECTIC_LYAPUNOV', 'PMTP_TELEPATHY', 'ASSERT_STIEFEL', 'NEUMAIER_REDUCE',
  'EXP_SE3', 'LOG_SE3', 'SYMPLECTIC_STEP', 'HALT_EQUILIBRIUM'
]);

class StrictParseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StrictParseError';
    this.code = code;
  }
}

/**
 * Custom recursive-descent strict JSON parser that rejects:
 * - payloads > 256 KB
 * - duplicate object keys (unlike native JSON.parse)
 * - NaN / Infinity / -Infinity / comments / trailing commas
 * - unsafe integers outside [-(2^53 - 1), +(2^53 - 1)]
 * - nesting depth > 16 or total node count > 4096
 */
function parseStrictJson(raw) {
  if (typeof raw !== 'string') {
    throw new StrictParseError('INVALID_INPUT_TYPE', 'JSON payload must be a string');
  }
  const byteLen = Buffer.byteLength(raw, 'utf8');
  if (byteLen === 0 || byteLen > MAX_INPUT_BYTES) {
    throw new StrictParseError('PAYLOAD_SIZE_VIOLATION', `Payload size ${byteLen} bytes violates (0, ${MAX_INPUT_BYTES}]`);
  }

  let idx = 0;
  let nodes = 0;
  const len = raw.length;

  function skipWs() {
    while (idx < len) {
      const ch = raw.charCodeAt(idx);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0A || ch === 0x0D) {
        idx++;
      } else {
        break;
      }
    }
  }

  function bumpNode() {
    nodes++;
    if (nodes > MAX_JSON_NODES) {
      throw new StrictParseError('MAX_NODES_EXCEEDED', `JSON node count exceeded ${MAX_JSON_NODES}`);
    }
  }

  function parseString() {
    if (raw[idx] !== '"') {
      throw new StrictParseError('EXPECTED_STRING', `Expected '"' at position ${idx}`);
    }
    const start = idx;
    idx++; // skip opening quote
    while (idx < len) {
      const ch = raw[idx];
      if (ch === '\\') {
        idx += 2;
        continue;
      }
      if (ch === '"') {
        idx++;
        return JSON.parse(raw.slice(start, idx));
      }
      if (raw.charCodeAt(idx) < 0x20) {
        throw new StrictParseError('CONTROL_CHAR_IN_STRING', `Unescaped control character at ${idx}`);
      }
      idx++;
    }
    throw new StrictParseError('UNTERMINATED_STRING', 'Unterminated JSON string');
  }

  function parseNumber() {
    const start = idx;
    if (raw[idx] === '-') idx++;
    if (idx >= len || raw[idx] < '0' || raw[idx] > '9') {
      throw new StrictParseError('INVALID_NUMBER', `Invalid JSON number at ${start}`);
    }
    if (raw[idx] === '0') {
      idx++;
    } else {
      while (idx < len && raw[idx] >= '0' && raw[idx] <= '9') idx++;
    }
    let isFloat = false;
    if (idx < len && raw[idx] === '.') {
      isFloat = true;
      idx++;
      if (idx >= len || raw[idx] < '0' || raw[idx] > '9') {
        throw new StrictParseError('INVALID_FRACTION', `Invalid fraction at ${idx}`);
      }
      while (idx < len && raw[idx] >= '0' && raw[idx] <= '9') idx++;
    }
    if (idx < len && (raw[idx] === 'e' || raw[idx] === 'E')) {
      isFloat = true;
      idx++;
      if (idx < len && (raw[idx] === '+' || raw[idx] === '-')) idx++;
      if (idx >= len || raw[idx] < '0' || raw[idx] > '9') {
        throw new StrictParseError('INVALID_EXPONENT', `Invalid exponent at ${idx}`);
      }
      while (idx < len && raw[idx] >= '0' && raw[idx] <= '9') idx++;
    }
    const token = raw.slice(start, idx);
    const num = Number(token);
    if (!Number.isFinite(num)) {
      throw new StrictParseError('NON_FINITE_NUMBER', `Non-finite numeric literal: ${token}`);
    }
    if (!isFloat && (num > Number.MAX_SAFE_INTEGER || num < Number.MIN_SAFE_INTEGER)) {
      throw new StrictParseError('UNSAFE_INTEGER', `Integer ${token} exceeds IEEE-754 safe precision 2^53-1`);
    }
    if (!isFloat && /^-?\d+$/.test(token)) {
      // Also guard precision loss before Number() rounding (e.g. 9007199254740993)
      const bi = BigInt(token);
      if (bi > BigInt(Number.MAX_SAFE_INTEGER) || bi < BigInt(Number.MIN_SAFE_INTEGER)) {
        throw new StrictParseError('UNSAFE_INTEGER', `Integer ${token} exceeds |n| <= 2^53-1`);
      }
    }
    return num;
  }

  function parseValue(depth) {
    if (depth > MAX_JSON_DEPTH) {
      throw new StrictParseError('MAX_DEPTH_EXCEEDED', `JSON nesting depth exceeded ${MAX_JSON_DEPTH}`);
    }
    skipWs();
    if (idx >= len) {
      throw new StrictParseError('UNEXPECTED_EOF', 'Unexpected end of JSON input');
    }
    bumpNode();
    const ch = raw[idx];
    if (ch === '{') {
      idx++;
      skipWs();
      const obj = Object.create(null);
      const seen = new Set();
      if (raw[idx] === '}') {
        idx++;
        return obj;
      }
      while (true) {
        skipWs();
        const key = parseString();
        if (seen.has(key)) {
          throw new StrictParseError('DUPLICATE_JSON_KEY', `Duplicate JSON key rejected: "${key}"`);
        }
        seen.add(key);
        skipWs();
        if (raw[idx] !== ':') {
          throw new StrictParseError('EXPECTED_COLON', `Expected ':' after key "${key}"`);
        }
        idx++;
        const val = parseValue(depth + 1);
        obj[key] = val;
        skipWs();
        if (raw[idx] === ',') {
          idx++;
          continue;
        }
        if (raw[idx] === '}') {
          idx++;
          return obj;
        }
        throw new StrictParseError('EXPECTED_COMMA_OR_BRACE', `Malformed object at position ${idx}`);
      }
    }
    if (ch === '[') {
      idx++;
      skipWs();
      const arr = [];
      if (raw[idx] === ']') {
        idx++;
        return arr;
      }
      while (true) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (raw[idx] === ',') {
          idx++;
          continue;
        }
        if (raw[idx] === ']') {
          idx++;
          return arr;
        }
        throw new StrictParseError('EXPECTED_COMMA_OR_BRACKET', `Malformed array at position ${idx}`);
      }
    }
    if (ch === '"') return parseString();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    if (raw.startsWith('true', idx)) {
      idx += 4;
      return true;
    }
    if (raw.startsWith('false', idx)) {
      idx += 5;
      return false;
    }
    if (raw.startsWith('null', idx)) {
      idx += 4;
      return null;
    }
    throw new StrictParseError('UNEXPECTED_TOKEN', `Unexpected token near "${raw.slice(idx, idx + 16)}"`);
  }

  const result = parseValue(1);
  skipWs();
  if (idx !== len) {
    throw new StrictParseError('TRAILING_GARBAGE', `Unexpected trailing content at position ${idx}`);
  }
  return result;
}

/**
 * Validates that a parsed tensor matrix contains strictly finite numbers (rejecting bool, null, string, ragged rows).
 * @param {unknown} matrix
 * @returns {number[][]}
 */
function validateStrictMatrix(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    throw new StrictParseError('INVALID_MATRIX', 'Tensor matrix must be a non-empty 2D array');
  }
  const first = matrix[0];
  if (!Array.isArray(first) || first.length === 0) {
    throw new StrictParseError('INVALID_MATRIX_ROW', 'Matrix rows must be non-empty arrays');
  }
  const width = first.length;
  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || row.length !== width) {
      throw new StrictParseError('RAGGED_MATRIX', `Ragged matrix row at index ${i}`);
    }
    for (let j = 0; j < width; j++) {
      const val = row[j];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new StrictParseError('POISONED_TENSOR_VALUE', `Rejected non-numeric/non-finite entry (${typeof val}) at (${i},${j})`);
      }
    }
  }
  return matrix;
}

/**
 * Validates Mathesis (.mth) kernel syntax, balanced brackets/braces, canonical opcodes,
 * finite literals, and mandatory HALT_EQUILIBRIUM termination.
 * @param {string} source
 */
function parseAndValidateMathesis(source) {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new StrictParseError('EMPTY_MTH', 'Mathesis (.mth) source is empty');
  }
  const byteLen = Buffer.byteLength(source, 'utf8');
  if (byteLen > MAX_INPUT_BYTES) {
    throw new StrictParseError('MTH_TOO_LARGE', `Mathesis source exceeds ${MAX_INPUT_BYTES} bytes`);
  }

  // Strip // and /* */ comments cleanly while tracking lines
  const cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n\r]*/g, '')
    .replace(/#[^\n\r]*/g, '');

  // Check balanced delimiters
  const stack = [];
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set([')', ']', '}']);
  let inString = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"' && cleaned[i - 1] !== '\\') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closers.has(ch)) {
      if (stack.length === 0 || stack.pop() !== ch) {
        throw new StrictParseError('UNBALANCED_DELIMITER', `Unbalanced delimiter '${ch}' at index ${i}`);
      }
    }
  }
  if (inString || stack.length > 0) {
    throw new StrictParseError('UNCLOSED_DELIMITER', 'Unclosed string or delimiter in .mth source');
  }

  // Reject hostile NaN / Inf literals outside string literals
  const noStrings = cleaned.replace(/"(?:\\.|[^"\\])*"/g, '""');
  if (/\b(?:NaN|Infinity|-Infinity|inf|-inf|nan)\b/i.test(noStrings)) {
    throw new StrictParseError('NON_FINITE_MTH_LITERAL', 'Non-finite literal (NaN/Inf) prohibited in .mth');
  }

  // Extract uppercase opcodes / keywords
  const tokens = noStrings.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
  const opsFound = [];
  const unknownUppercase = [];
  for (const tok of tokens) {
    if (MTH_KEYWORDS.has(tok)) {
      opsFound.push(tok);
    } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(tok)) {
      // Unknown ALL_CAPS opcode-style token (excluding Stiefel manifold identifiers like ST_4_16 or D, K, X, Q)
      if (!/^ST_\d+_\d+$/.test(tok) && !/^SLAB_[A-Z0-9_]+$/.test(tok) && !/^OUT_[A-Z0-9_]+$/.test(tok)) {
        unknownUppercase.push(tok);
      }
    }
  }

  if (unknownUppercase.length > 0) {
    throw new StrictParseError('UNKNOWN_MTH_OPCODE', `Unknown Mathesis opcode(s): ${unknownUppercase.slice(0, 5).join(', ')}`);
  }

  const execOps = opsFound.filter((op) => EXECUTABLE_OPS.has(op));
  if (execOps.length === 0) {
    throw new StrictParseError('NO_MTH_KERNEL_OPS', 'No valid Mathesis manifold/kernel operations found');
  }

  const hasHalt = opsFound.includes('HALT_EQUILIBRIUM') || opsFound.includes('EXIT');
  if (!hasHalt) {
    throw new StrictParseError('MISSING_HALT_EQUILIBRIUM', 'Executable .mth kernel must terminate with HALT_EQUILIBRIUM');
  }

  // Parse optional embedded STIEFEL_MATRIX=[...] or MANIFOLD St(k, D) metadata
  let declaredK = null;
  let declaredD = null;
  const manifoldMatch = noStrings.match(/\bMANIFOLD\s+St\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (manifoldMatch) {
    declaredK = Number(manifoldMatch[1]);
    declaredD = Number(manifoldMatch[2]);
    if (declaredK < 1 || declaredD < declaredK) {
      throw new StrictParseError('INVALID_MANIFOLD_DECL', `Invalid MANIFOLD St(${declaredK}, ${declaredD})`);
    }
  }

  let embeddedMatrix = null;
  const matMatch = noStrings.match(/\b(?:MATRIX|X|TENSOR)\s*=\s*(\[[\s\S]*?\])\s*(?:;|$)/m);
  if (matMatch) {
    embeddedMatrix = validateStrictMatrix(parseStrictJson(matMatch[1]));
  }

  return {
    valid: true,
    ops: opsFound,
    execOpsCount: execOps.length,
    hasHalt,
    declaredK,
    declaredD,
    embeddedMatrix
  };
}

module.exports = {
  MAX_INPUT_BYTES,
  MAX_JSON_NODES,
  MAX_JSON_DEPTH,
  MTH_KEYWORDS,
  StrictParseError,
  parseStrictJson,
  validateStrictMatrix,
  parseAndValidateMathesis
};
