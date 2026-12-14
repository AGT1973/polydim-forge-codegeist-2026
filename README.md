# POLYDIM Stiefel Gate — Atlassian Forge App (Codegeist 2026)

> **Build with context. Ship with confidence.**
> Deterministic, fail-closed mathematical verification of AI/ML specifications, Mathesis (`.mth`) kernels, and Stiefel/Grassmann tensor descriptors directly inside **Jira**, **Confluence**, and **Atlassian Rovo**.

![Architecture](assets/01_architecture_polydim_forge.png)

---

## High-Level Overview (For Teams, Judges & Decision Makers)

Modern software and AI engineering teams store model handoff specs, vector schemas, and mathematical kernels inside **Jira** tickets and **Confluence** architecture pages. Standard JSON validators and LLM reviewers miss silent failure modes:
- **Duplicate JSON keys** (`{"matrix": A, "matrix": B}`) where native `JSON.parse()` silently drops `A`.
- **Poisoned values** (`NaN`, `Infinity`, booleans/nulls inside numeric arrays, integers `> 2^53 - 1`, or ragged rows).
- **Geometric drift** where orthonormal subspace bases leave the Stiefel manifold $St(k, D) = \{X \in \mathbb{R}^{D \times k} : X^T X = I_k\}$.
- **Gauge ambiguity** where an AI agent rotates coordinates $U \mapsto UQ$ ($Q \in O(k)$) — valid if you only care about the subspace on the Grassmannian $Gr(k,D)$, invalid if downstream code expects fixed basis axes.

**POLYDIM Stiefel Gate** runs a pure IEEE-754 FP64 **3-Level PMTP Admissibility Gate** inside **Atlassian Forge (`nodejs22.x`)** with **zero external servers, zero API keys, and zero outbound telemetry**. Every verification emits a tamper-evident **SHA-256 provenance receipt** that can be posted directly to Jira comments.

![3-Level Gate Flow](assets/02_three_gates_visual_flow.png)

---

## Atlassian Surfaces Integrated

![UI Showcase](assets/04_ui_preview_jira_confluence_rovo.png)

1. **Jira Issue Panel (`jira:issuePanel`, native UI Kit `@forge/react`)**: Automatically reads the active issue's Atlassian Document Format (ADF) description, verifies embedded `.mth` or `json` blocks, displays `ADMITTED (PASS)` or `BLOCKED (REJECT)` lozenges, and posts verified SHA-256 receipts to issue comments.
2. **Confluence Macro (`macro`, native UI Kit)**: Embeds directly in Confluence technical specs via Confluence REST v2 (`atlas_doc_format`) so teams audit math invariants before engineering sign-off.
3. **Atlassian Rovo Agent (`rovo:agent` + 2 `action` modules)**: Conversational **POLYDIM Stiefel Auditor** calling `audit-jira-issue-action` and `verify-stiefel-payload-action` so Rovo Chat returns silicon-grounded metrics instead of LLM guesswork.

---

## Low-Level Engineering & Mathematical Foundations (For Engineers & AI Auditors)

The Forge kernel implements deterministic parity with [`AGT1973/polydim-suite`](https://github.com/AGT1973/polydim-suite) and [`AGT1973/mathesis-language`](https://github.com/AGT1973/mathesis-language):

1. **Gate 1 — Fail-Closed Syntax & Schema Integrity (`src/core/mth_parser.js`)**
   - Custom recursive-descent JSON parser (`parseStrictJson`) enforcing: `<= 256 KB` payload cap, `<= 4096` nodes, depth `<= 16`, rejection of duplicate keys, `NaN`/`Infinity`, `bool`/`null` in tensor arrays, ragged matrices, and integers $|n| > 2^{53} - 1$.
   - Strict Mathesis (`.mth`) validator (`parseAndValidateMathesis`) checking balanced delimiters, canonical opcodes (`RETRACT_STIEFEL_MAT`, `ASSERT_STIEFEL`, `NEUMAIER_REDUCE`, `PROJECT_GRASSMANN`, etc.), and mandatory `HALT_EQUILIBRIUM` termination.
2. **Gate 2 — Stiefel Orthonormality & Order-4 Polar Retraction (`src/core/stiefel_engine.js`)**
   - Uses **Neumaier compensated FP64 summation** for inner products and Frobenius norms.
   - Enforces $\|X^T X - I_k\|_\infty \le 10^{-12}$. On failure, computes a non-destructive **Order-4 Polar Retraction** preview ($X_{t+1} = X_t(I - \frac{1}{2}E + \frac{3}{8}E^2 - \frac{5}{16}E^3)$ with $E = X_t^T X_t - I_k$ and Twice-is-Enough MGS2 guard) so engineers see the exact repairable defect.
3. **Gate 3 — $O(k)$ Gauge Resolution (`src/core/admissibility_gate.js`)**
   - `basis_fixed`: requires both $d_{\mathrm{Gr}}(U, V) \le 10^{-6}$ and mean diagonal basis cosine $\ge 0.99$.
   - `grassmann_quotient`: evaluates exact projection distance $d_{\mathrm{Gr}}(U, V) = \frac{1}{\sqrt{2}}\|UU^T - VV^T\|_F$ without allocating a $D \times D$ matrix.

---

## Measured Silicon Verification & Cross-Language Parity

![Silicon Benchmark Parity](assets/03_silicon_benchmark_parity.png)

All verification artifacts and raw logs are published in [`AI_BENCHMARK_AND_LOGS.md`](AI_BENCHMARK_AND_LOGS.md) and [`logs/`](logs/):
- **Node.js Unit + 14-Case Adversarial Red-Team Suite**: `20/20` tests passed (`Exit Code 0` in `303.64 ms`).
- **Cross-Silicon Parity (Node.js Forge FP64 vs Python `polydim-suite`)**: `100%` Gate 1/2/3 verdict agreement across $St(4,16)$ through $St(8,4096)$, maximum defect delta `1.554e-15 <= 1e-14` (`Exit Code 0`).

---

## Quickstart (Local Tests & Forge Deployment)

### 1. Run Deterministic Unit & Red-Team Tests Locally (Zero Atlassian Account Needed)
```bash
npm test
# Runs: node --test test/stiefel_gate.test.js
```

### 2. Deploy to Your Atlassian Cloud Developer Site
```bash
npm install
forge login
forge register
forge deploy
forge install --product jira
forge install --product confluence
```

### 3. Judge Verification Walkthrough (Inside Jira or Confluence)
1. Open any Jira issue (or Confluence page with the **POLYDIM Stiefel Gate** macro).
2. In the **POLYDIM Stiefel Gate** panel, use the **Load Verification Preset** dropdown to test all 4 scenarios:
   - `PASS: Valid Mathesis (.mth) + St(2,8) Anchor` -> `ADMITTED (PASS)`
   - `REJECT (Gate 1): Duplicate JSON Keys Poisoning` -> blocked with `DUPLICATE_JSON_KEY`
   - `REJECT (Gate 2): Stiefel Drift ||X^T X - I|| > 1e-12` -> blocked + shows Order-4 Polar Repair preview
   - `Gate 3 Gauge Test: O(2) Rotation` -> blocked under `basis_fixed`, then click **Switch Gate 3 Mode** to see it pass under `grassmann_quotient` (`d_Gr = 0.000e+0`).
3. Click **Post Receipt to Jira** to append the SHA-256 verification block to the Jira issue comments.

---

## Ecosystem Links & License

- **Core Protocol**: [`AGT1973/polydim-suite`](https://github.com/AGT1973/polydim-suite)
- **Mathesis Manifold Language**: [`AGT1973/mathesis-language`](https://github.com/AGT1973/mathesis-language)
- **AI Machine-Readable Index**: [`AI_VERIFICATION_MANIFEST.json`](AI_VERIFICATION_MANIFEST.json) & [`AI_BENCHMARK_AND_LOGS.md`](AI_BENCHMARK_AND_LOGS.md)
- **License**: Apache-2.0
