import express from 'express';
import { auth, optionalAuth } from '../middleware/auth.middleware.js';
import {
  listGroups,
  getGroup,
  createGroup,
  getMySubmittedGroups,
  resubmitGroup,
  joinGroup,
  leaveGroup,
  createPost,
  likePost,
  commentPost,
  getCategoryStats,
  getPendingRequests,
  approveJoinRequest,
  rejectJoinRequest
} from '../controllers/groups.controller.js';

const router = express.Router();

// Public & user routes
router.get('/categories/stats', getCategoryStats);
router.get('/my-submissions', auth, getMySubmittedGroups);
router.get('/', listGroups);
router.get('/:id', optionalAuth, getGroup);

// Protected routes
router.post('/', auth, createGroup);
router.put('/:id/resubmit', auth, resubmitGroup);
router.post('/:id/join', auth, joinGroup);
router.post('/:id/leave', auth, leaveGroup);
router.get('/:id/requests', auth, getPendingRequests);
router.post('/:id/requests/:userId/approve', auth, approveJoinRequest);
router.post('/:id/requests/:userId/reject', auth, rejectJoinRequest);
router.post('/:id/posts', auth, createPost);
router.post('/:id/posts/:postId/like', auth, likePost);
router.post('/:id/posts/:postId/comment', auth, commentPost);

export default router;