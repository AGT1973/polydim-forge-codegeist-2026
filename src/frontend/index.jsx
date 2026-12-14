import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Text,
  TextArea,
  xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width'
});

function formatSci(val) {
  if (val === null || val === undefined) return 'N/A';
  if (!Number.isFinite(val)) return 'Inf';
  return val.toExponential(3);
}

const App = () => {
  const [presets, setPresets] = useState([]);
  const [selectedPreset, setSelectedPreset] = useState('PASS_STIEFEL_MTH');
  const [mode, setMode] = useState('basis_fixed');
  const [inputText, setInputText] = useState('');
  const [verdict, setVerdict] = useState(null);
  const [contextInfo, setContextInfo] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const runContextAudit = async (targetMode = mode) => {
    setLoading(true);
    setStatusMsg('');
    try {
      const res = await invoke('auditCurrentContext', { mode: targetMode });
      setContextInfo({
        sourceType: res.sourceType,
        sourceId: res.sourceId,
        title: res.title,
        usedFallbackDemo: res.usedFallbackDemo
      });
      setInputText(res.evaluatedText || '');
      setVerdict(res.verdict || null);
    } catch (err) {
      setStatusMsg(`Context audit error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const p = await invoke('getPresets');
        setPresets(p.presets || []);
      } catch (_) {
        // Preset fetch is best-effort
      }
      await runContextAudit('basis_fixed');
    })();
  }, []);

  const handleVerifyCustom = async (targetMode = mode) => {
    setLoading(true);
    setStatusMsg('');
    try {
      const res = await invoke('auditCustomPayload', { inputText, mode: targetMode });
      setVerdict(res.verdict);
    } catch (err) {
      setStatusMsg(`Verification error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handlePresetChange = async (opt) => {
    const id = opt && opt.value;
    setSelectedPreset(id);
    const found = presets.find((p) => p.id === id);
    if (found) {
      setInputText(found.inputText);
      const nextMode = found.mode || mode;
      setMode(nextMode);
      setLoading(true);
      try {
        const res = await invoke('auditCustomPayload', { inputText: found.inputText, mode: nextMode });
        setVerdict(res.verdict);
      } finally {
        setLoading(false);
      }
    }
  };

  const handleToggleMode = async () => {
    const nextMode = mode === 'basis_fixed' ? 'grassmann_quotient' : 'basis_fixed';
    setMode(nextMode);
    if (inputText) {
      await handleVerifyCustom(nextMode);
    }
  };

  const handlePostComment = async () => {
    if (!verdict) return;
    setLoading(true);
    try {
      const res = await invoke('postAuditComment', {
        issueKey: contextInfo && contextInfo.sourceId,
        verdict
      });
      if (res.posted) {
        setStatusMsg(`Verified receipt posted to ${res.issueKey} (comment #${res.commentId}).`);
      } else {
        setStatusMsg(res.error || 'Unable to post comment.');
      }
    } catch (err) {
      setStatusMsg(`Comment error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const gateRows = verdict
    ? [
        {
          key: 'gate1',
          cells: [
            { key: 'g1-name', content: 'Gate 1: Compilability & Strict Schema' },
            {
              key: 'g1-status',
              content: (
                <Lozenge appearance={verdict.gate1Compilable ? 'success' : 'removed'}>
                  {verdict.gate1Compilable ? 'PASS' : 'FAIL'}
                </Lozenge>
              )
            },
            {
              key: 'g1-detail',
              content: `Ops: ${(verdict.mthOps && verdict.mthOps.length) ? verdict.mthOps.join(', ') : 'JSON Tensor'}`
            }
          ]
        },
        {
          key: 'gate2',
          cells: [
            { key: 'g2-name', content: 'Gate 2: Stiefel Orthonormality ||X^T X - I||_inf <= 1e-12' },
            {
              key: 'g2-status',
              content: (
                <Lozenge appearance={verdict.gate2StiefelValid ? 'success' : 'removed'}>
                  {verdict.gate2StiefelValid ? 'PASS' : 'FAIL'}
                </Lozenge>
              )
            },
            {
              key: 'g2-detail',
              content: `Defect: ${formatSci(verdict.stiefelDefect)}${
                verdict.retractedDefect !== null && !verdict.gate2StiefelValid
                  ? ` (Order-4 Polar Repair -> ${formatSci(verdict.retractedDefect)})`
                  : ''
              }`
            }
          ]
        },
        {
          key: 'gate3',
          cells: [
            { key: 'g3-name', content: `Gate 3: O(k) Gauge Resolution (${verdict.mode})` },
            {
              key: 'g3-status',
              content: (
                <Lozenge appearance={verdict.gate3SemanticAligned ? 'success' : 'removed'}>
                  {verdict.gate3SemanticAligned ? 'PASS' : 'FAIL'}
                </Lozenge>
              )
            },
            {
              key: 'g3-detail',
              content: `d_Gr=${formatSci(verdict.grassmannDistance)} | cos=${Number(verdict.basisCosine || 0).toFixed(4)}`
            }
          ]
        }
      ]
    : [];

  return (
    <Stack space="space.200">
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center">
            <Heading size="medium">POLYDIM Stiefel Gate</Heading>
            {verdict && (
              <Inline space="space.100" alignBlock="center">
                <Lozenge appearance={verdict.admitted ? 'success' : 'removed'} isBold>
                  {verdict.admitted ? 'ADMITTED (PASS)' : 'BLOCKED (REJECT)'}
                </Lozenge>
                <Badge appearance="primary">{verdict.mode}</Badge>
              </Inline>
            )}
          </Inline>

          {contextInfo && (
            <Text>
              Target: {contextInfo.sourceType.toUpperCase()} ({contextInfo.sourceId})
              {contextInfo.usedFallbackDemo ? ' — No inline .mth/JSON detected; loaded reference St(2,8) kernel.' : ''}
            </Text>
          )}

          {verdict && (
            <SectionMessage appearance={verdict.admitted ? 'confirmation' : 'error'}>
              <Text>
                Verdict: {verdict.reason} | Manifold:{' '}
                {verdict.shape ? `St(${verdict.shape[1]}, ${verdict.shape[0]})` : 'Rejected'} | Latency:{' '}
                {Number(verdict.latencyMs || 0).toFixed(2)} ms | SHA-256: {String(verdict.sha256 || '').slice(0, 16)}...
              </Text>
            </SectionMessage>
          )}
        </Stack>
      </Box>

      {verdict && (
        <DynamicTable
          head={{
            cells: [
              { key: 'gate', content: 'Verification Layer' },
              { key: 'status', content: 'Status' },
              { key: 'metrics', content: 'Measured Silicon Metrics' }
            ]
          }}
          rows={gateRows}
        />
      )}

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Heading size="small">Interactive Audit &amp; Adversarial Sandbox</Heading>
          <Select
            label="Load Verification Preset"
            options={presets.map((p) => ({ label: p.label, value: p.id }))}
            value={presets.find((p) => p.id === selectedPreset)
              ? { label: presets.find((p) => p.id === selectedPreset).label, value: selectedPreset }
              : undefined}
            onChange={handlePresetChange}
          />
          <TextArea
            label="Mathesis (.mth) Kernel or Strict JSON Tensor Descriptor"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            minimumRows={6}
          />
          <ButtonGroup>
            <Button appearance="primary" isDisabled={loading} onClick={() => handleVerifyCustom(mode)}>
              Verify Payload
            </Button>
            <Button appearance="default" isDisabled={loading} onClick={handleToggleMode}>
              Switch Gate 3 Mode ({mode === 'basis_fixed' ? '-> grassmann_quotient' : '-> basis_fixed'})
            </Button>
            <Button appearance="subtle" isDisabled={loading} onClick={() => runContextAudit(mode)}>
              Re-Audit Active Issue/Page
            </Button>
            {contextInfo && contextInfo.sourceType === 'jira' && (
              <Button appearance="warning" isDisabled={loading || !verdict} onClick={handlePostComment}>
                Post Receipt to Jira
              </Button>
            )}
          </ButtonGroup>
          {statusMsg && <Text>{statusMsg}</Text>}
        </Stack>
      </Box>

      {verdict && (
        <CodeBlock
          language="json"
          text={JSON.stringify(
            {
              admitted: verdict.admitted,
              shape: verdict.shape,
              mode: verdict.mode,
              stiefelDefect: verdict.stiefelDefect,
              grassmannDistance: verdict.grassmannDistance,
              basisCosine: verdict.basisCosine,
              sha256: verdict.sha256
            },
            null,
            2
          )}
        />
      )}

      <Text>
        Powered by{' '}
        <Link href="https://github.com/AGT1973/polydim-suite">polydim-suite</Link> &amp;{' '}
        <Link href="https://github.com/AGT1973/mathesis-language">mathesis-language</Link> (Apache-2.0).
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
