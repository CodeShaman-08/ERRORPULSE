import mongoose from 'mongoose';
import Developer from '../models/developer.model.js';
import Issue from '../models/issue.model.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeJiraAccountId = (value) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || null;
};

// GET /api/v1/developers
export const getDevelopers = async (req, res) => {
  try {
    const developers = await Developer.find().sort({ name: 1 }).lean();
    res.json({ success: true, data: developers });
  } catch (error) {
    console.error('Failed to fetch developers:', error);
    res.status(500).json({ error: 'Failed to fetch developers' });
  }
};

// POST /api/v1/developers
export const createDeveloper = async (req, res) => {
  try {
    const { name, email, jiraAccountId } = req.body || {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    if (!cleanName) {
      return res.status(400).json({ error: 'Developer name is required' });
    }
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }

    const developer = await Developer.create({
      name: cleanName,
      email: cleanEmail,
      jiraAccountId: normalizeJiraAccountId(jiraAccountId),
    });

    res.status(201).json({ success: true, data: developer });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ error: 'A developer with this email already exists' });
    }
    console.error('Failed to create developer:', error);
    res.status(500).json({ error: 'Failed to create developer' });
  }
};

// PATCH /api/v1/developers/:id
export const updateDeveloper = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid developer ID format' });
    }

    const updates = {};
    const { name, email, jiraAccountId } = req.body || {};

    if (name !== undefined) {
      const cleanName = typeof name === 'string' ? name.trim() : '';
      if (!cleanName) return res.status(400).json({ error: 'Developer name cannot be empty' });
      updates.name = cleanName;
    }

    if (email !== undefined) {
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!EMAIL_PATTERN.test(cleanEmail)) {
        return res.status(400).json({ error: 'A valid email address is required' });
      }
      updates.email = cleanEmail;
    }

    if (jiraAccountId !== undefined) {
      updates.jiraAccountId = normalizeJiraAccountId(jiraAccountId);
    }

    const developer = await Developer.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    });

    if (!developer) {
      return res.status(404).json({ error: 'Developer not found' });
    }

    res.json({ success: true, data: developer });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ error: 'A developer with this email already exists' });
    }
    console.error('Failed to update developer:', error);
    res.status(500).json({ error: 'Failed to update developer' });
  }
};

// DELETE /api/v1/developers/:id
export const deleteDeveloper = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid developer ID format' });
    }

    const developer = await Developer.findByIdAndDelete(id);
    if (!developer) {
      return res.status(404).json({ error: 'Developer not found' });
    }

    // Keep historical issues, but remove the dangling assignee reference and
    // stop any queued sync from retrying for a developer that no longer exists.
    await Issue.updateMany(
      { assigneeId: id, jiraIssueKey: { $ne: null } },
      {
        $set: {
          assigneeId: null,
          jiraSyncStatus: 'SYNCED',
          jiraNextAttemptAt: null,
          jiraLockedAt: null,
        },
      }
    );
    await Issue.updateMany(
      { assigneeId: id },
      {
        $set: {
          assigneeId: null,
          jiraSyncStatus: 'NONE',
          jiraNextAttemptAt: null,
          jiraLockedAt: null,
        },
      }
    );

    res.json({ success: true, data: { _id: id } });
  } catch (error) {
    console.error('Failed to delete developer:', error);
    res.status(500).json({ error: 'Failed to delete developer' });
  }
};
