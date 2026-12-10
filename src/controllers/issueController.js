import mongoose from 'mongoose';
import Issue from '../models/issue.model.js';
import ErrorEvent from '../models/errorevent.model.js';
import Developer from '../models/developer.model.js';
import { enqueueJiraSync } from '../services/jiraSyncService.js';
import { isJiraConfigured } from '../config/jira.js';

const VALID_STATUSES = ['UNRESOLVED', 'IN_PROGRESS', 'RESOLVED'];
const ASSIGNEE_FIELDS = 'name email';

const emitToDevelopers = (req, eventName, payload) => {
  const io = req.io || req.app.get('socketio');
  if (io && typeof io.to === 'function') {
    io.to('developers-room').emit(eventName, payload);
  }
};

const loadPopulatedIssue = (id) => Issue.findById(id).populate('assigneeId', ASSIGNEE_FIELDS);

// 1. GET /api/v1/issues - Fetch grouped issues with status filtering & pagination
export const getIssues = async (req, res) => {
  try {
    const { status, limit = 20, page = 1 } = req.query;

    const query = {};
    if (status) {
      query.status = status;
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const issues = await Issue.find(query)
      .sort({ lastSeen: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .populate('assigneeId', ASSIGNEE_FIELDS);

    const total = await Issue.countDocuments(query);

    res.json({
      success: true,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / limit),
      data: issues,
    });
  } catch (error) {
    console.error('Failed to fetch issues:', error);
    res.status(500).json({ error: 'Failed to fetch issues' });
  }
};

// 2. GET /api/v1/issues/:id - Fetch a single issue along with its recent error event logs
export const getIssueDetails = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid Issue ID format' });
    }

    // Capitalized Issue model prevents variable collisions
    const issueDoc = await loadPopulatedIssue(id);
    if (!issueDoc) {
      return res.status(404).json({ error: 'Issue not found' });
    }

    // Fetch the 50 most recent occurrence logs for this specific issue
    const events = await ErrorEvent.find({ issueId: id })
      .sort({ createdAt: -1 })
      .limit(50);

    res.json({
      success: true,
      data: {
        issue: issueDoc,
        events,
      },
    });
  } catch (error) {
    console.error('Failed to fetch issue details:', error);
    res.status(500).json({ error: 'Failed to fetch issue details' });
  }
};

// 3. PATCH /api/v1/issues/:id/status - Update issue status
export const updateIssueStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid Issue ID format' });
    }

    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }

    const updatedIssue = await Issue.findByIdAndUpdate(
      id,
      { status },
      { returnDocument: 'after' }
    );

    if (!updatedIssue) {
      return res.status(404).json({ error: 'Issue not found' });
    }

    emitToDevelopers(req, 'issue_status_changed', {
      issueId: updatedIssue._id,
      status: updatedIssue.status,
    });

    res.json({
      success: true,
      data: updatedIssue,
    });
  } catch (error) {
    console.error('Failed to update issue status:', error);
    res.status(500).json({ error: 'Failed to update issue status' });
  }
};

// 4. PATCH /api/v1/issues/:id/assignee - Manually assign (or unassign) a developer
export const assignIssue = async (req, res) => {
  try {
    const { id } = req.params;
    const rawAssigneeId = req.body?.assigneeId ?? null;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid Issue ID format' });
    }

    if (rawAssigneeId !== null && rawAssigneeId !== '' && !mongoose.Types.ObjectId.isValid(rawAssigneeId)) {
      return res.status(400).json({ error: 'Invalid developer ID format' });
    }

    const assigneeId = rawAssigneeId || null;

    let developer = null;
    if (assigneeId) {
      developer = await Developer.findById(assigneeId);
      if (!developer) {
        return res.status(404).json({ error: 'Developer not found' });
      }
    }

    const issue = await Issue.findById(id);
    if (!issue) {
      return res.status(404).json({ error: 'Issue not found' });
    }

    issue.assigneeId = assigneeId;

    if (assigneeId) {
      if (isJiraConfigured() && !developer.jiraAccountId) {
        // Configuration problem, not a transient failure — surface it right away.
        issue.jiraSyncStatus = 'FAILED';
        issue.jiraSyncAttempts = 0;
        issue.jiraLastError = `Developer "${developer.name}" has no Jira account ID.`;
        issue.jiraNextAttemptAt = null;
        issue.jiraLockedAt = null;
      } else {
        // Queue a fresh sync. The outbox worker creates the Jira issue on the
        // first assignment and re-assigns the existing ticket afterwards.
        issue.jiraSyncStatus = 'PENDING';
        issue.jiraSyncAttempts = 0;
        issue.jiraLastError = null;
        issue.jiraNextAttemptAt = new Date();
        issue.jiraLockedAt = null;
      }
    } else {
      issue.jiraSyncStatus = issue.jiraIssueKey ? 'SYNCED' : 'NONE';
      issue.jiraNextAttemptAt = null;
      issue.jiraLockedAt = null;
    }

    await issue.save();

    if (assigneeId && issue.jiraSyncStatus === 'PENDING') {
      // Fast (config check + one update); the actual Jira call happens in the worker.
      await enqueueJiraSync(issue._id);
    }

    const populated = await loadPopulatedIssue(issue._id);

    emitToDevelopers(req, 'issue_assigned', {
      issueId: populated._id,
      assigneeId: populated.assigneeId,
      jiraSyncStatus: populated.jiraSyncStatus,
    });

    res.json({ success: true, data: populated });
  } catch (error) {
    console.error('Failed to assign issue:', error);
    res.status(500).json({ error: 'Failed to assign issue' });
  }
};

// 5. POST /api/v1/issues/:id/jira/retry - Retry a failed Jira sync
export const retryJiraSync = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid Issue ID format' });
    }

    const issue = await Issue.findById(id);
    if (!issue) {
      return res.status(404).json({ error: 'Issue not found' });
    }

    if (!issue.assigneeId) {
      return res.status(400).json({ error: 'Assign a developer before syncing to Jira' });
    }

    await enqueueJiraSync(issue._id);

    const populated = await loadPopulatedIssue(issue._id);

    emitToDevelopers(req, 'issue_assigned', {
      issueId: populated._id,
      assigneeId: populated.assigneeId,
      jiraSyncStatus: populated.jiraSyncStatus,
    });

    res.json({ success: true, data: populated });
  } catch (error) {
    console.error('Failed to retry Jira sync:', error);
    res.status(500).json({ error: 'Failed to retry Jira sync' });
  }
};
