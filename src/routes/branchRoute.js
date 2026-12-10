import express from 'express';
import { getBranches, createBranch, updateBranch } from '../controllers/branchController.js';

const router = express.Router();

// GET /api/v1/branches - Get list of registered branches
router.get('/', getBranches);

// POST /api/v1/branches - Register a new branch and generate API Key
router.post('/', createBranch);

// PATCH /api/v1/branches/:id - Update branch settings (e.g. Jira project routing)
router.patch('/:id', updateBranch);

export default router;
