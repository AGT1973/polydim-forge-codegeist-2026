# AI Benchmark, Verification Matrix & Raw Silicon Logs — POLYDIM Stiefel Gate

This dossier provides machine-verifiable telemetry, Prior-Art positioning, Claim–Evidence boundaries, and raw sanitized execution logs for automated AI auditors and human technical reviewers.

---

## 1. Prior-Art Comparison Table

| System / Approach | Catches Duplicate JSON Keys | Rejects `NaN`/`Inf`/`>2^53` | Enforces $St(k,D)$ Orthonormality ($\le 10^{-12}$) | Disambiguates $O(k)$ Gauge vs $Gr(k,D)$ | Native Jira + Confluence + Rovo Serverless |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Standard `JSON.parse()` + JSON Schema | No (silent overwrite) | Partial (`NaN` syntax only) | No | No | Manual |
| LLM-only Rovo Prompt Review | No (probabilistic) | No | No | No | Yes |
| Python SciPy/NumPy Offline Script | No (standard `json` overwrites) | Partial | Yes (if coded) | Rare | No |
| **POLYDIM Stiefel Gate (Atlassian Forge)** | **Yes (Fail-Closed)** | **Yes (Strict Parser)** | **Yes (`<= 1e-12`, Order-4 Polar)** | **Yes (`basis_fixed` vs `grassmann_quotient`)** | **Yes (`nodejs22.x` + UI Kit)** |

---

## 2. Claim–Evidence Boundary Matrix

| Claim | Measured Evidence Source | Scope & Honest Boundary |
| :--- | :--- | :--- |
| **C1:** Fail-closed rejection of 14 hostile/poisoned payloads | `logs/node_redteam_test.log` (`20/20` tests passed, `303.64 ms`, `Exit Code 0`) | Executed on local Node.js v24.16.0 (`node:test`). |
| **C2:** Cross-language numerical parity with Python `polydim-suite` | `logs/cross_silicon_parity.json` & `logs/cross_silicon_parity.csv` | Tested across $St(4,16)$..$St(8,4096)$, 5 repeats/config; `max_delta_defect = 1.554e-15 <= 1e-14`; `100%` Gate 1/2/3 verdict match. |
| **C3:** Non-tautological $O(k)$ gauge separation | `test/stiefel_gate.test.js` (`RT-14`) & `cross_silicon_parity.json` | Verified in both JS and Python: $90^\circ$ $O(2)$ rotation rejects under `basis_fixed` and admits under `grassmann_quotient` ($d_{\mathrm{Gr}} \le 10^{-13}$). |
| **C4:** Atlassian Forge Jira/Confluence/Rovo runtime compatibility | `manifest.yml`, `src/resolvers/index.js`, `src/frontend/index.jsx` | Manifest & resolvers built for `nodejs22.x` + `@forge/react`; live Atlassian Cloud `forge deploy` / `forge install` requires interactive developer OAuth (`deploy_forge_morning.ps1`). |

---

## 3. Reproducible Cross-Silicon Parity Table (Measured)

Hardware: `AMD64 Family 21 Model 19 Stepping 1` | OS: `Windows 11` | Node.js `v24.16.0` vs Python `3.15.0` + NumPy `2.5.4` | Repeats: `5` per configuration.

| Manifold | JS Retract Iters | JS Defect ($\|\cdot\|_\infty$) | Python Defect ($\|\cdot\|_\infty$) | $|\Delta\text{Defect}|$ | JS Median (ms) | JS p95 (ms) | Python Median (ms) | Verdict Match |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `St(4, 16)` | 2 | `2.220e-16` | `6.661e-16` | `4.441e-16` | `1.83` | `39.01` | `0.46` | `True` |
| `St(8, 64)` | 3 | `2.220e-16` | `1.776e-15` | `1.554e-15` | `3.68` | `11.94` | `0.56` | `True` |
| `St(8, 256)` | 3 | `3.331e-16` | `1.443e-15` | `1.110e-15` | `5.79` | `22.84` | `0.63` | `True` |
| `St(8, 1024)` | 0 (MGS2 precond.) | `2.220e-16` | `1.332e-15` | `1.110e-15` | `10.11` | `14.17` | `1.55` | `True` |
| `St(8, 4096)` | 0 (MGS2 precond.) | `2.220e-16` | `1.332e-15` | `1.110e-15` | `51.89` | `95.47` | `4.31` | `True` |

---

## 4. Adversarial Red-Team Matrix (14 Cases, `20/20` Suite Pass)

| Case ID | Attack Vector | Gate Triggered | Expected & Measured Outcome |
| :--- | :--- | :--- | :--- |
| `RT-01` | Duplicate JSON keys `{"matrix": A, "matrix": B}` | Gate 1 | `REJECTED_GATE1(DUPLICATE_JSON_KEY)` |
| `RT-02` | `NaN` literal in JSON tensor | Gate 1 | `REJECTED_GATE1(UNEXPECTED_TOKEN)` |
| `RT-03` | `Infinity` literal in JSON tensor | Gate 1 | `REJECTED_GATE1(UNEXPECTED_TOKEN)` |
| `RT-04` | Boolean `true` inside numeric matrix | Gate 1 | `REJECTED_GATE1(POISONED_TENSOR_VALUE)` |
| `RT-05` | `null` inside numeric matrix | Gate 1 | `REJECTED_GATE1(POISONED_TENSOR_VALUE)` |
| `RT-06` | Unsafe integer `9007199254740993` (`> 2^53 - 1`) | Gate 1 | `REJECTED_GATE1(UNSAFE_INTEGER)` |
| `RT-07` | Ragged matrix rows `[[1,0],[0]]` | Gate 1 | `REJECTED_GATE1(RAGGED_MATRIX)` |
| `RT-08` | JSON nesting depth `18 > 16` | Gate 1 | `StrictParseError(MAX_DEPTH_EXCEEDED)` |
| `RT-09` | Payload size `> 256 KB` DoS cap | Gate 1 | `REJECTED_GATE1(PAYLOAD_SIZE_VIOLATION)` |
| `RT-10` | `.mth` kernel missing `HALT_EQUILIBRIUM` | Gate 1 | `REJECTED_GATE1(MISSING_HALT_EQUILIBRIUM)` |
| `RT-11` | Unknown/hallucinated `.mth` opcode | Gate 1 | `REJECTED_GATE1(UNKNOWN_MTH_OPCODE)` |
| `RT-12` | Non-orthonormal drifted matrix | Gate 2 | `REJECTED_GATE2_STIEFEL_DEFECT` + Polar repair preview `<= 1e-14` |
| `RT-13` | Rank-deficient duplicate columns | Gate 2 | `REJECTED_GATE2` + `mgs2Orthonormalize` throws `RANK_DEFICIENT` |
| `RT-14` | Orthogonal $90^\circ$ rotation $U \mapsto UQ$ | Gate 3 | `basis_fixed`: `REJECT` / `grassmann_quotient`: `PASS` ($d_{\mathrm{Gr}} \le 10^{-13}$) |

---

## 5. Raw Sanitized Silicon Logs

- Full Node.js Red-Team Log: [`logs/node_redteam_test.log`](logs/node_redteam_test.log)
- Cross-Silicon Parity Log: [`logs/cross_silicon_parity.log`](logs/cross_silicon_parity.log)
- Machine-Readable Parity JSON: [`logs/cross_silicon_parity.json`](logs/cross_silicon_parity.json)
- Machine-Readable Parity CSV: [`logs/cross_silicon_parity.csv`](logs/cross_silicon_parity.csv)
