import Issue from '../models/issue.model.js';
import ErrorEvent from '../models/errorevent.model.js';
import { getJiraConfig, isJiraConfigured } from '../config/jira.js';
import {
  buildIssueDescriptionAdf,
  buildIssueDescriptionText,
  createJiraIssue,
  assignJiraIssue,
  describeJiraError,
} from './jiraService.js';

/**
 * Durable, database-backed outbox for Jira synchronisation.
 *
 * Why an outbox instead of a direct API call inside the request?
 *  - The dashboard assignment request returns instantly.
 *  - A slow or unavailable Jira never blocks error ingestion/triage.
 *  - Retries survive process restarts because state lives in MongoDB.
 *  - Atomic claims prevent two workers from creating duplicate tickets.
 */

const BATCH_SIZE = 10;
const STALE_LOCK_MS = 5 * 60 * 1000;

let draining = false;
let timer = null;
let socketServer = null;

/** Register the Socket.IO server so sync results can be pushed to dashboards. */
export const setJiraSocketServer = (io) => {
  socketServer = io;
};

const emitSyncUpdate = (issueId, payload) => {
  if (socketServer && typeof socketServer.to === 'function') {
    socketServer.to('developers-room').emit('issue_jira_synced', { issueId, ...payload });
  }
};

const dashboardUrl = () =>
  (process.env.PUBLIC_DASHBOARD_URL || 'http://localhost:5173').replace(/\/+$/, '');

const formatDate = (value) => (value ? new Date(value).toISOString() : '—');

const buildDetails = (issue, branch, developer, latestEvent) => ({
  issueId: issue._id,
  message: issue.title,
  stackTrace: issue.stackTrace,
  branchName: branch?.branchName,
  environment: branch?.environment,
  route: latestEvent?.route,
  httpMethod: latestEvent?.httpMethod,
  count: issue.count,
  firstSeen: formatDate(issue.firstSeen),
  lastSeen: formatDate(issue.lastSeen),
  dashboardUrl: `${dashboardUrl()}/?issue=${issue._id}`,
  developerName: developer?.name,
});

const markSuccess = async (issueId, jiraKey, jiraUrl) => {
  await Issue.updateOne(
    { _id: issueId },
    {
      $set: {
        jiraIssueKey: jiraKey,
        jiraIssueUrl: jiraUrl,
        jiraSyncStatus: 'SYNCED',
        jiraSyncAttempts: 0,
        jiraLastError: null,
        jiraNextAttemptAt: null,
        jiraLockedAt: null,
        jiraSyncedAt: new Date(),
      },
    }
  );

  emitSyncUpdate(issueId, {
    jiraSyncStatus: 'SYNCED',
    jiraIssueKey: jiraKey,
    jiraIssueUrl: jiraUrl,
    jiraLastError: null,
  });
};

const markFailure = async (issue, error) => {
  const config = getJiraConfig();
  const attempts = (issue.jiraSyncAttempts || 0) + 1;
  const exhausted = attempts >= config.maxAttempts;
  const backoffMs = Math.min(60 * 60 * 1000, 5000 * 2 ** Math.max(0, attempts - 1));
  const errorMessage = describeJiraError(error);

  await Issue.updateOne(
    { _id: issue._id },
    {
      $set: {
        jiraSyncStatus: exhausted ? 'FAILED' : 'PENDING',
        jiraSyncAttempts: attempts,
        jiraLastError: errorMessage.slice(0, 1000),
        jiraNextAttemptAt: exhausted ? null : new Date(Date.now() + backoffMs),
        jiraLockedAt: null,
      },
    }
  );

  emitSyncUpdate(issue._id, {
    jiraSyncStatus: exhausted ? 'FAILED' : 'PENDING',
    jiraSyncAttempts: attempts,
    jiraLastError: errorMessage.slice(0, 1000),
    jiraNextAttemptAt: exhausted ? null : new Date(Date.now() + backoffMs),
  });

  console.error(
    `[Jira] Sync failed for issue ${issue._id} (attempt ${attempts}/${config.maxAttempts}):`,
    errorMessage
  );
};

const processIssue = async (claimedIssue) => {
  const issue = await Issue.findById(claimedIssue._id)
    .populate('assigneeId')
    .populate('branchId');

  if (!issue) return;

  // Unassigned while the job was queued: nothing to push to Jira.
  if (!issue.assigneeId) {
    await Issue.updateOne(
      { _id: issue._id },
      { $set: { jiraSyncStatus: issue.jiraIssueKey ? 'SYNCED' : 'NONE', jiraLockedAt: null } }
    );
    return;
  }

  const config = getJiraConfig();
  if (!config.enabled) {
    throw new Error('Jira is not configured. Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN.');
  }

  const developer = issue.assigneeId;
  const branch = issue.branchId;
  const projectKey = branch?.jiraProjectKey || config.defaultProjectKey;

  if (!projectKey) {
    throw new Error(
      `No Jira project key configured for branch "${branch?.branchName || 'unknown'}". Set one on the branch or JIRA_PROJECT_KEY.`
    );
  }

  if (!developer.jiraAccountId) {
    throw new Error(`Developer "${developer.name}" has no Jira account ID.`);
  }

  let jiraKey = issue.jiraIssueKey;
  let jiraUrl = issue.jiraIssueUrl;

  if (!jiraKey) {
    const latestEvent = await ErrorEvent.findOne({ issueId: issue._id })
      .sort({ createdAt: -1 })
      .lean();

    const details = buildDetails(issue, branch, developer, latestEvent);

    const created = await createJiraIssue({
      projectKey,
      issueType: branch?.jiraIssueType || config.defaultIssueType,
      summary: `[ErrorPulse] ${issue.title}`,
      descriptionAdf: buildIssueDescriptionAdf(details),
      descriptionText: buildIssueDescriptionText(details),
      assigneeAccountId: developer.jiraAccountId,
    });

    jiraKey = created.key;
    jiraUrl = created.url;
  } else {
    // Already linked: keep the Jira ticket and move it to the new assignee.
    await assignJiraIssue(jiraKey, developer.jiraAccountId);
  }

  await markSuccess(issue._id, jiraKey, jiraUrl);
};

const claimNextIssue = () =>
  Issue.findOneAndUpdate(
    {
      jiraSyncStatus: 'PENDING',
      jiraNextAttemptAt: { $lte: new Date() },
      assigneeId: { $ne: null },
    },
    { $set: { jiraSyncStatus: 'SYNCING', jiraLockedAt: new Date() } },
    { sort: { jiraNextAttemptAt: 1 }, new: true }
  );

const recoverStaleLocks = () =>
  Issue.updateMany(
    { jiraSyncStatus: 'SYNCING', jiraLockedAt: { $lt: new Date(Date.now() - STALE_LOCK_MS) } },
    { $set: { jiraSyncStatus: 'PENDING', jiraNextAttemptAt: new Date(), jiraLockedAt: null } }
  );

export const drainJiraQueue = async () => {
  if (draining) return;
  draining = true;

  try {
    await recoverStaleLocks();

    for (let processed = 0; processed < BATCH_SIZE; processed += 1) {
      const claimed = await claimNextIssue();
      if (!claimed) break;

      try {
        await processIssue(claimed);
      } catch (error) {
        await markFailure(claimed, error);
      }
    }
  } finally {
    draining = false;
  }
};

export const kickJiraQueue = () => {
  if (draining) return;
  setImmediate(() => {
    drainJiraQueue().catch((error) => console.error('[Jira] Queue drain error:', error));
  });
};

/**
 * Queue an issue for Jira sync and try immediately.
 */
export const enqueueJiraSync = async (issueId) => {
  if (!isJiraConfigured()) {
    await Issue.updateOne(
      { _id: issueId },
      {
        $set: {
          jiraSyncStatus: 'FAILED',
          jiraLastError:
            'Jira is not configured. Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN on the server.',
          jiraNextAttemptAt: null,
          jiraLockedAt: null,
        },
      }
    );
    return;
  }

  await Issue.updateOne(
    { _id: issueId, assigneeId: { $ne: null } },
    {
      $set: {
        jiraSyncStatus: 'PENDING',
        jiraSyncAttempts: 0,
        jiraLastError: null,
        jiraNextAttemptAt: new Date(),
        jiraLockedAt: null,
      },
    }
  );

  kickJiraQueue();
};

export const startJiraWorker = () => {
  if (timer) return;

  const { syncIntervalMs } = getJiraConfig();
  timer = setInterval(() => {
    drainJiraQueue().catch((error) => console.error('[Jira] Worker error:', error));
  }, syncIntervalMs);

  // Do not keep the Node process alive just for the retry timer.
  if (typeof timer.unref === 'function') timer.unref();

  drainJiraQueue().catch((error) => console.error('[Jira] Initial drain error:', error));
};

export const stopJiraWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
