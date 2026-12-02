import express from 'express';
import { auth } from '../middleware/auth.middleware.js';
import userController from '../controllers/user.controller.js';
import upload from '../middleware/upload.middleware.js';
import resumeUploadMiddleware from '../middleware/resumeUpload.middleware.js';
import avatarUpload from '../middleware/avatarUpload.middleware.js';
import Resume from '../models/resume.models.js';

const router = express.Router();

const {
  getMe,
  updateMe,
  updatePreferences,
  getDashboardStats,
  getRecentActivity,
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteUserNotification,
  clearUserNotifications,
  uploadResume,
  viewResume,
  streamResumeFile,
  getMyResumes,
  deleteResume,
  listMembers,
  getMember,
  saveJob,
  getSavedJobs,
  deleteSavedJob,
  applyForJob,
  getMyApplications,
  registerForEvent,
  getMyEventRegistrations,
  connectWithUser,
  getMyConnections,
  updateAvatar,
} = userController;

// ================= PROTECTED ROUTES =================
router.use(auth);

// Member directory (Protected)
router.get('/members', listMembers);
router.get('/members/:id', getMember);

// User profile
router.get('/me', getMe);
router.patch('/me', updateMe);
router.patch('/me/avatar', avatarUpload.single('avatar'), updateAvatar);
router.patch('/me/preferences', updatePreferences);

// Dashboard
router.get('/dashboard/stats', getDashboardStats);
router.get('/dashboard/activity', getRecentActivity);

// Notifications
router.get('/notifications', getUserNotifications);
router.patch('/notifications/read-all', markAllNotificationsRead);
router.patch('/notifications/:id/read', markNotificationRead);
router.delete('/notifications/:id', deleteUserNotification);
router.delete('/notifications', clearUserNotifications);

// Resumes
router.post('/me/resumes', resumeUploadMiddleware, uploadResume);
router.get('/me/resumes', getMyResumes);
router.delete('/me/resumes/:id', deleteResume);
router.get('/me/resumes/:id/view', viewResume);
router.get('/me/resumes/:id/file', streamResumeFile);

// Jobs
router.post('/jobs/save', saveJob);
router.get('/jobs/saved', getSavedJobs);
router.delete('/jobs/saved/:id', deleteSavedJob);
router.post('/jobs/apply', applyForJob);
router.get('/jobs/applications', getMyApplications);

// Events
router.post('/events/register', registerForEvent);
router.get('/events/registrations', getMyEventRegistrations);

// Connections
router.post('/connections', connectWithUser);
router.get('/connections', getMyConnections);



export default router;
