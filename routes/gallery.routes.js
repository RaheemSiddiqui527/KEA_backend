import express from 'express';
import { auth, optionalAuth } from '../middleware/auth.middleware.js';
import {
  listGallery,
  getGalleryItem,
  uploadGalleryItem,
  getMyGallerySubmissions,
  resubmitGalleryItem,
  likeGalleryItem,
  commentGalleryItem,
  deleteGalleryItem,
  getCategoryStats
} from '../controllers/gallery.controller.js';

const router = express.Router();

// Public & user routes
router.get('/categories/stats', getCategoryStats);
router.get('/my-submissions', auth, getMyGallerySubmissions);
router.get('/', listGallery);
router.get('/:id', optionalAuth, getGalleryItem);

// Protected routes
router.post('/', auth, uploadGalleryItem);
router.put('/:id/resubmit', auth, resubmitGalleryItem);
router.post('/:id/like', auth, likeGalleryItem);
router.post('/:id/comment', auth, commentGalleryItem);
router.delete('/:id', auth, deleteGalleryItem);

export default router;