/**
 * Jira connection configuration.
 *
 * Credentials live in environment variables only. Per-project settings
 * (project key + issue type) live on the branch document so one ErrorPulse
 * deployment can route different apps to different Jira projects.
 */

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

const toNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const getJiraConfig = () => {
  const baseUrl = clean(process.env.JIRA_BASE_URL).replace(/\/+$/, '');
  const email = clean(process.env.JIRA_EMAIL);
  const apiToken = clean(process.env.JIRA_API_TOKEN);
  const authType = clean(process.env.JIRA_AUTH_TYPE).toLowerCase() === 'bearer' ? 'bearer' : 'basic';
  const hasCredentials = authType === 'bearer' ? Boolean(apiToken) : Boolean(email && apiToken);

  return {
    baseUrl,
    email,
    apiToken,
    authType,
    apiVersion: clean(process.env.JIRA_API_VERSION) || '3',
    defaultProjectKey: clean(process.env.JIRA_PROJECT_KEY).toUpperCase(),
    defaultIssueType: clean(process.env.JIRA_ISSUE_TYPE) || 'Bug',
    timeoutMs: toNumber(process.env.JIRA_TIMEOUT_MS, 10000),
    maxAttempts: toNumber(process.env.JIRA_MAX_ATTEMPTS, 5),
    syncIntervalMs: toNumber(process.env.JIRA_SYNC_INTERVAL_MS, 15000),
    enabled: Boolean(baseUrl && hasCredentials),
  };
};

export const isJiraConfigured = () => getJiraConfig().enabled;
