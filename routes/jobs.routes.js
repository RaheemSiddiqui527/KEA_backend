import express from 'express';
import { auth, optionalAuth } from '../middleware/auth.middleware.js';
import { createJob, searchJobs, getJob, getMyJobs, resubmitJob } from '../controllers/jobs.controller.js';

const router = express.Router();

router.get('/', searchJobs); // public search
router.get('/my-submissions', auth, getMyJobs);
router.post('/', auth, createJob); // create (pending approval)
router.put('/:id/resubmit', auth, resubmitJob);
router.get('/:id', optionalAuth, getJob);

export default router;
