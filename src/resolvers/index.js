/**
 * resolvers/index.js
 * Atlassian Forge backend resolvers for Jira Issue Panel, Confluence Macro,
 * and Atlassian Rovo Agent Actions.
 */
'use strict';

const Resolver = require('@forge/resolver').default;
const api = require('@forge/api').default;
const { route } = require('@forge/api');
const {
  evaluateAdmissibility,
  verdictToJiraAdf,
  getDemoPresets
} = require('../core/admissibility_gate');

const resolver = new Resolver();

/**
 * Recursively extracts plain text + fenced code blocks from Atlassian Document Format (ADF).
 */
function adfToPlainText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToPlainText).join('\n');
  if (node.type === 'text') return node.text || '';
  if (node.type === 'codeBlock') {
    const lang = (node.attrs && node.attrs.language) ? node.attrs.language : '';
    const inner = (node.content || []).map(adfToPlainText).join('');
    return `\n\`\`\`${lang}\n${inner}\n\`\`\`\n`;
  }
  if (node.type === 'hardBreak') return '\n';
  if (Array.isArray(node.content)) {
    const joined = node.content.map(adfToPlainText).join(node.type === 'paragraph' ? '' : '\n');
    return node.type === 'paragraph' ? `${joined}\n` : joined;
  }
  return '';
}

async function fetchJiraIssueText(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description`, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) {
    throw new Error(`Jira API returned HTTP ${res.status} for ${issueKey}`);
  }
  const data = await res.json();
  const summary = (data.fields && data.fields.summary) || '';
  const descText = adfToPlainText(data.fields && data.fields.description);
  return { summary, descText };
}

async function fetchConfluencePageText(pageId) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`,
    { headers: { Accept: 'application/json' } }
  );
  if (!res.ok) {
    throw new Error(`Confluence API returned HTTP ${res.status} for page ${pageId}`);
  }
  const data = await res.json();
  const title = data.title || '';
  let bodyText = '';
  if (data.body && data.body.atlas_doc_format && data.body.atlas_doc_format.value) {
    try {
      const adfObj = JSON.parse(data.body.atlas_doc_format.value);
      bodyText = adfToPlainText(adfObj);
    } catch (_) {
      bodyText = String(data.body.atlas_doc_format.value);
    }
  }
  return { title, bodyText };
}

resolver.define('getPresets', async () => {
  return { presets: getDemoPresets() };
});

resolver.define('auditCurrentContext', async ({ payload, context }) => {
  const mode = (payload && payload.mode) || 'basis_fixed';
  const ext = (context && context.extension) || {};
  const issueKey = ext.issue && ext.issue.key;
  const contentId = ext.content && ext.content.id;

  if (issueKey) {
    const { summary, descText } = await fetchJiraIssueText(issueKey);
    const hasVerifiableBlock = /```|MANIFOLD|\bmatrix\b/i.test(descText);
    const targetText = hasVerifiableBlock ? descText : getDemoPresets()[0].inputText;
    const verdict = evaluateAdmissibility({ inputText: targetText, mode });
    return {
      sourceType: 'jira',
      sourceId: issueKey,
      title: summary,
      usedFallbackDemo: !hasVerifiableBlock,
      evaluatedText: targetText,
      verdict
    };
  }

  if (contentId) {
    const { title, bodyText } = await fetchConfluencePageText(contentId);
    const hasVerifiableBlock = /```|MANIFOLD|\bmatrix\b/i.test(bodyText);
    const targetText = hasVerifiableBlock ? bodyText : getDemoPresets()[0].inputText;
    const verdict = evaluateAdmissibility({ inputText: targetText, mode });
    return {
      sourceType: 'confluence',
      sourceId: String(contentId),
      title,
      usedFallbackDemo: !hasVerifiableBlock,
      evaluatedText: targetText,
      verdict
    };
  }

  const demo = getDemoPresets()[0];
  return {
    sourceType: 'standalone',
    sourceId: 'LOCAL',
    title: 'Standalone Demo Context',
    usedFallbackDemo: true,
    evaluatedText: demo.inputText,
    verdict: evaluateAdmissibility({ inputText: demo.inputText, mode })
  };
});

resolver.define('auditCustomPayload', async ({ payload }) => {
  const inputText = (payload && payload.inputText) || '';
  const mode = (payload && payload.mode) || 'basis_fixed';
  const verdict = evaluateAdmissibility({ inputText, mode });
  return { verdict };
});

resolver.define('postAuditComment', async ({ payload, context }) => {
  const ext = (context && context.extension) || {};
  const issueKey = (payload && payload.issueKey) || (ext.issue && ext.issue.key);
  if (!issueKey) {
    return { posted: false, error: 'Comment posting is available inside a Jira issue context.' };
  }
  const verdict = payload && payload.verdict;
  if (!verdict) {
    return { posted: false, error: 'No verification verdict provided.' };
  }
  const adfPayload = verdictToJiraAdf(verdict, issueKey);
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(adfPayload)
  });
  if (!res.ok) {
    const errText = await res.text();
    return { posted: false, error: `HTTP ${res.status}: ${errText.slice(0, 200)}` };
  }
  const created = await res.json();
  return { posted: true, commentId: created.id, issueKey };
});

/**
 * Rovo Agent Action: Audit Jira Issue
 */
exports.rovoAuditIssue = async (payload) => {
  const issueKey = payload && payload.issueKey;
  const mode = (payload && payload.mode) || 'basis_fixed';
  if (!issueKey) {
    return { admitted: false, error: 'Missing required input: issueKey' };
  }
  const { summary, descText } = await fetchJiraIssueText(issueKey);
  const targetText = /```|MANIFOLD|\bmatrix\b/i.test(descText) ? descText : getDemoPresets()[0].inputText;
  const verdict = evaluateAdmissibility({ inputText: targetText, mode });
  return {
    issueKey,
    summary,
    ...verdict
  };
};

/**
 * Rovo Agent Action: Verify Raw Payload
 */
exports.rovoVerifyPayload = async (payload) => {
  const raw = (payload && payload.payload) || '';
  const mode = (payload && payload.mode) || 'basis_fixed';
  return evaluateAdmissibility({ inputText: raw, mode });
};

exports.handler = resolver.getDefinitions();
exports.adfToPlainText = adfToPlainText;
