import crypto from 'crypto';
import mongoose from 'mongoose';
import Branch from '../models/branch.model.js';

const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;

const normalizeProjectKey = (value) => {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return key || null;
};

const normalizeIssueType = (value) => {
  const type = typeof value === 'string' ? value.trim() : '';
  return type || 'Bug';
};

// 1. GET /api/v1/branches - Fetch all registered branches/apps
export const getBranches = async (req, res) => {
  try {
    const branches = await Branch.find().sort({ createdAt: -1 });
    res.json({
      success: true,
      data: branches,
      apiKey: branches.map((b) => b.apiKey), // Return API keys for each branch
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch branches' });
  }
};

// 2. POST /api/v1/branches - Create a new branch/app and generate a secure API Key
export const createBranch = async (req, res) => {
  try {
    const { branchName, environment, jiraProjectKey, jiraIssueType } = req.body;

    if (!branchName) {
      return res.status(400).json({ error: 'Branch name is required' });
    }

    const projectKey = normalizeProjectKey(jiraProjectKey);
    if (projectKey && !PROJECT_KEY_PATTERN.test(projectKey)) {
      return res.status(400).json({ error: 'Invalid Jira project key format' });
    }

    // Generate a unique 32-character hex API Key
    const apiKey = `ep_${crypto.randomBytes(16).toString('hex')}`;

    const branch = await Branch.create({
      branchName,
      environment: environment || 'development',
      apiKey,
      jiraProjectKey: projectKey,
      jiraIssueType: normalizeIssueType(jiraIssueType),
    });

    res.status(201).json({
      success: true,
      data: branch,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Branch name already exists' });
    }
    res.status(500).json({ error: 'Failed to create branch' });
  }
};

// 3. PATCH /api/v1/branches/:id - Update project settings (e.g. Jira routing)
export const updateBranch = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid branch ID format' });
    }

    const updates = {};
    const { branchName, environment, jiraProjectKey, jiraIssueType } = req.body || {};

    if (branchName !== undefined) {
      const name = typeof branchName === 'string' ? branchName.trim() : '';
      if (!name) return res.status(400).json({ error: 'Branch name cannot be empty' });
      updates.branchName = name;
    }

    if (environment !== undefined) {
      if (!['development', 'staging', 'production'].includes(environment)) {
        return res.status(400).json({ error: 'Invalid environment value' });
      }
      updates.environment = environment;
    }

    if (jiraProjectKey !== undefined) {
      const projectKey = normalizeProjectKey(jiraProjectKey);
      if (projectKey && !PROJECT_KEY_PATTERN.test(projectKey)) {
        return res.status(400).json({ error: 'Invalid Jira project key format' });
      }
      updates.jiraProjectKey = projectKey;
    }

    if (jiraIssueType !== undefined) {
      updates.jiraIssueType = normalizeIssueType(jiraIssueType);
    }

    const branch = await Branch.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    });

    if (!branch) {
      return res.status(404).json({ error: 'Branch not found' });
    }

    res.json({ success: true, data: branch });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Branch name already exists' });
    }
    res.status(500).json({ error: 'Failed to update branch' });
  }
};
