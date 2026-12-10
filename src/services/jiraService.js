import axios from 'axios';
import { getJiraConfig } from '../config/jira.js';

/**
 * Thin Jira REST client.
 *
 * Supports Jira Cloud (REST v3, ADF descriptions, accountId assignees) and
 * Jira Server/Data Center (REST v2, plain-text descriptions, username
 * assignees) via JIRA_API_VERSION.
 */

const MAX_SUMMARY_LENGTH = 255;

const safeText = (value, fallback = '—') => {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return text || fallback;
};

const truncate = (value, length) => {
  const text = String(value || '');
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};

const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text: safeText(text) }] });

const heading = (level, text) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text: safeText(text) }],
});

const bulletList = (items) => ({
  type: 'bulletList',
  content: items.map((item) => ({
    type: 'listItem',
    content: [paragraph(item)],
  })),
});

const codeBlock = (text) => ({
  type: 'codeBlock',
  attrs: { language: 'text' },
  content: [{ type: 'text', text: safeText(text, 'No stack trace provided.') }],
});

export const buildIssueDescriptionAdf = (details = {}) => ({
  type: 'doc',
  version: 1,
  content: [
    paragraph(details.message),
    heading(3, 'ErrorPulse details'),
    bulletList([
      `Project: ${safeText(details.branchName, 'Unknown')}`,
      `Environment: ${safeText(details.environment, 'Unknown')}`,
      `Route: ${safeText(details.httpMethod, 'UNKNOWN')} ${safeText(details.route, 'N/A')}`,
      `Occurrences: ${safeText(details.count, '1')}`,
      `First seen: ${safeText(details.firstSeen)}`,
      `Last seen: ${safeText(details.lastSeen)}`,
      `ErrorPulse issue ID: ${safeText(details.issueId)}`,
    ]),
    heading(3, 'Stack trace'),
    codeBlock(details.stackTrace),
    paragraph(`Open the ErrorPulse dashboard: ${safeText(details.dashboardUrl)}`),
  ],
});

export const buildIssueDescriptionText = (details = {}) =>
  [
    safeText(details.message),
    '',
    'ErrorPulse details',
    `- Project: ${safeText(details.branchName, 'Unknown')}`,
    `- Environment: ${safeText(details.environment, 'Unknown')}`,
    `- Route: ${safeText(details.httpMethod, 'UNKNOWN')} ${safeText(details.route, 'N/A')}`,
    `- Occurrences: ${safeText(details.count, '1')}`,
    `- First seen: ${safeText(details.firstSeen)}`,
    `- Last seen: ${safeText(details.lastSeen)}`,
    `- ErrorPulse issue ID: ${safeText(details.issueId)}`,
    '',
    'Stack trace',
    safeText(details.stackTrace, 'No stack trace provided.'),
    '',
    `Open the ErrorPulse dashboard: ${safeText(details.dashboardUrl)}`,
  ].join('\n');

const assigneeField = (accountId, apiVersion) =>
  apiVersion === '2' ? { name: accountId } : { accountId };

let cachedClient = null;
let cachedSignature = '';

const getClient = () => {
  const config = getJiraConfig();
  const signature = `${config.baseUrl}|${config.email}|${config.apiToken}|${config.apiVersion}|${config.authType}`;

  if (cachedClient && cachedSignature === signature) return cachedClient;

  const authorization =
    config.authType === 'bearer'
      ? `Bearer ${config.apiToken}`
      : `Basic ${Buffer.from(`${config.email}:${config.apiToken}`).toString('base64')}`;

  cachedClient = axios.create({
    baseURL: `${config.baseUrl}/rest/api/${config.apiVersion}`,
    timeout: config.timeoutMs,
    headers: {
      Authorization: authorization,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });
  cachedSignature = signature;
  return cachedClient;
};

export const describeJiraError = (error) => {
  const data = error?.response?.data;

  if (data) {
    const messages = [];
    if (Array.isArray(data.errorMessages)) messages.push(...data.errorMessages);
    if (data.errors && typeof data.errors === 'object') {
      messages.push(...Object.entries(data.errors).map(([field, message]) => `${field}: ${message}`));
    }
    if (messages.length) return messages.join('; ');
    if (data.message) return String(data.message);
    return `Jira responded with HTTP ${error.response.status}`;
  }

  return error?.message || 'Unknown Jira error';
};

/**
 * Create a Jira issue and return { id, key, url }.
 */
export const createJiraIssue = async ({
  projectKey,
  issueType,
  summary,
  descriptionAdf,
  descriptionText,
  assigneeAccountId,
}) => {
  const config = getJiraConfig();
  const client = getClient();
  const fields = {
    project: { key: projectKey },
    summary: truncate(summary, MAX_SUMMARY_LENGTH),
    issuetype: { name: issueType || config.defaultIssueType },
    description: config.apiVersion === '2' ? descriptionText : descriptionAdf,
  };

  if (assigneeAccountId) {
    fields.assignee = assigneeField(assigneeAccountId, config.apiVersion);
  }

  const { data } = await client.post('/issue', { fields });

  return {
    id: data.id,
    key: data.key,
    url: `${config.baseUrl}/browse/${data.key}`,
  };
};

/**
 * Re-assign an existing Jira issue.
 */
export const assignJiraIssue = async (issueKey, assigneeAccountId) => {
  const config = getJiraConfig();
  const client = getClient();

  await client.put(`/issue/${encodeURIComponent(issueKey)}/assignee`, {
    ...assigneeField(assigneeAccountId, config.apiVersion),
  });
};

/**
 * Add a comment to an existing Jira issue.
 */
export const buildCommentAdf = (comment) => ({
  type: 'doc',
  version: 1,
  content: [paragraph(comment)],
});

export const addJiraComment = async (issueKey, comment) => {
  const config = getJiraConfig();
  const client = getClient();
  const body = config.apiVersion === '2' ? { body: comment } : { body: buildCommentAdf(comment) };

  await client.post(`/issue/${encodeURIComponent(issueKey)}/comment`, body);
};

export const getJiraIssueUrl = (issueKey) => {
  const config = getJiraConfig();
  return issueKey ? `${config.baseUrl}/browse/${issueKey}` : null;
};
