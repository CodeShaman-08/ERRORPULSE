import express from 'express';
import {
  getDevelopers,
  createDeveloper,
  updateDeveloper,
  deleteDeveloper,
} from '../controllers/developerController.js';

const router = express.Router();

// GET /api/v1/developers - List developers available for assignment
router.get('/', getDevelopers);

// POST /api/v1/developers - Register a developer (and optional Jira account ID)
router.post('/', createDeveloper);

// PATCH /api/v1/developers/:id - Update developer details
router.patch('/:id', updateDeveloper);

// DELETE /api/v1/developers/:id - Remove a developer and unassign their issues
router.delete('/:id', deleteDeveloper);

export default router;
