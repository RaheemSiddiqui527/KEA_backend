import User from '../models/user.models.js';
import Resume from '../models/resume.models.js';
import JobApplication from '../models/JobApplication.models.js';
import SavedJob from '../models/savedJob.models.js';
import EventRegistration from '../models/EventRegistration.models.js';
import Connection from '../models/connection.models.js';
import Activity from '../models/activity.models.js';
import Notification from '../models/notification.models.js';
import Job from '../models/job.models.js'; // ← ADDED
import Event from '../models/event.models.js'; // ← ADDED
import Blog from '../models/blog.models.js'; // ← ADDED

import { autoFetchSkills } from '../utils/resume.utils.js';
import { validateFileSignature } from '../middleware/resumeUpload.middleware.js';
import fs from 'fs';
import path from 'path';



// Get current user
export const getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('-password');
    res.json(user);
  } catch (err) {
    next(err);
  }
};

// Update current user
export const updateMe = async (req, res, next) => {
  try {
    const updateData = {};

    if (req.body.name) updateData.name = req.body.name;
    if (req.body.email) updateData.email = req.body.email;
    if (req.body.avatar) updateData.avatar = req.body.avatar;

    if (req.body.profile) {
      const profileUpdate = req.body.profile;

      if ('nativeAddition' in profileUpdate) {
        if (!profileUpdate.nativeAddition || profileUpdate.nativeAddition.trim() === '') {
          return res.status(400).json({ message: 'Native address is required.' });
        }
        updateData['profile.nativeAddition'] = profileUpdate.nativeAddition.trim();
      }

      if ('skills' in profileUpdate) {
        if (!Array.isArray(profileUpdate.skills) || profileUpdate.skills.length === 0) {
          return res.status(400).json({ message: 'At least one skill is required.' });
        }

        updateData['profile.skills'] = profileUpdate.skills
          .map((skill) => String(skill).trim())
          .filter(Boolean);
      }

      for (const key of Object.keys(profileUpdate)) {
        if (key === 'skills' || key === 'nativeAddition') continue;
        updateData[`profile.${key}`] = profileUpdate[key];
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation Error: No valid profile fields provided for update'
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updateData },
      { new: true, runValidators: true }
    ).select('-password');

    res.json(user);
  } catch (err) {
    next(err);
  }
};

// Update notification preferences
export const updatePreferences = async (req, res, next) => {
  try {
    const { notificationPreferences } = req.body;

    if (!notificationPreferences) {
      return res.status(400).json({ message: 'Preferences required' });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { notificationPreferences } },
      { new: true, runValidators: true }
    ).select('-password');

    res.json(user);
  } catch (err) {
    next(err);
  }
};

// Get user dashboard stats
export const getDashboardStats = async (req, res, next) => {
  try {
    const userId = req.user._id;

    // Get job applications count
    const jobApplications = await JobApplication.countDocuments({
      user: userId
    });

    // Get saved jobs count
    const savedJobs = await SavedJob.countDocuments({
      user: userId
    });

    // Get events registered count
    const eventsRegistered = await EventRegistration.countDocuments({
      user: userId
    });

    // Get connections count
    const connections = await Connection.countDocuments({
      user: userId,
      status: 'accepted'
    });

    // Calculate month-over-month changes (no fake growth if 0)
    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

    const [prevApps, prevSaved, prevEvents, prevConns] = await Promise.all([
      JobApplication.countDocuments({ user: userId, createdAt: { $lt: oneMonthAgo } }),
      SavedJob.countDocuments({ user: userId, createdAt: { $lt: oneMonthAgo } }),
      EventRegistration.countDocuments({ user: userId, createdAt: { $lt: oneMonthAgo } }),
      Connection.countDocuments({ user: userId, status: 'accepted', createdAt: { $lt: oneMonthAgo } }),
    ]);

    const calcGrowth = (current, previous) => {
      if (!current || current === 0) return 0;
      if (!previous || previous === 0) return 0;
      return Math.round(((current - previous) / previous) * 100);
    };

    const stats = {
      applications: jobApplications,
      applicationsChange: calcGrowth(jobApplications, prevApps),
      savedJobs: savedJobs,
      savedJobsChange: calcGrowth(savedJobs, prevSaved),
      eventsRegistered: eventsRegistered,
      eventsChange: calcGrowth(eventsRegistered, prevEvents),
      connections: connections,
      connectionsChange: calcGrowth(connections, prevConns)
    };

    res.json(stats);
  } catch (error) {
    console.error('Dashboard stats error:', error);
    next(error);
  }
};

// Get user recent activity
export const getRecentActivity = async (req, res, next) => {
  try {
    const userId = req.user._id;

    // Get activities from Activity model
    const activities = await Activity.find({ user: userId })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    res.json(activities);
  } catch (error) {
    console.error('Recent activity error:', error);
    // Return empty array instead of error
    res.json([]);
  }
};

// Get user notifications
export const getUserNotifications = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { limit = 10, unreadOnly = false } = req.query;

    const query = { recipient: userId };

    if (unreadOnly === 'true') {
      query.read = false;
    }

    const notifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));

    res.json(notifications);
  } catch (err) {
    console.error('Notifications error:', err);
    res.json([]);
  }
};

// Mark notification as read
export const markNotificationRead = async (req, res, next) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { read: true },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    res.json(notification);
  } catch (err) {
    next(err);
  }
};

// Mark all notifications as read for current user
export const markAllNotificationsRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipient: req.user._id, read: false },
      { read: true }
    );
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    next(err);
  }
};

// Delete single notification for current user
export const deleteUserNotification = async (req, res, next) => {
  try {
    const notification = await Notification.findOneAndDelete({
      _id: req.params.id,
      recipient: req.user._id,
    });

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    res.json({ success: true, message: 'Notification deleted' });
  } catch (err) {
    next(err);
  }
};

// Clear all notifications for current user
export const clearUserNotifications = async (req, res, next) => {
  try {
    await Notification.deleteMany({ recipient: req.user._id });
    res.json({ success: true, message: 'All notifications cleared' });
  } catch (err) {
    next(err);
  }
};

// Upload resume
export const uploadResume = async (req, res, next) => {
  try {
    if (req.skippedUploadFiles && req.skippedUploadFiles.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid file format. Only PDF, DOC, and DOCX files are allowed.",
      });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: "Please select a file to upload." });
    }

    // Security check: Validate file signature (magic bytes) to prevent extension spoofing
    const isSignatureValid = validateFileSignature(req.file.path);
    if (!isSignatureValid) {
      if (fs.existsSync(req.file.path)) {
        try { fs.unlinkSync(req.file.path); } catch {}
      }
      return res.status(400).json({
        success: false,
        message: "Invalid file content. The file does not match a valid PDF, DOC, or DOCX document signature.",
      });
    }

    // Auto-fetch skills from the resume if PDF
    let skills = [];
    if (req.file.mimetype === 'application/pdf') {
      try {
        skills = await autoFetchSkills(req.file.path);
      } catch (skillErr) {
        console.warn('Auto fetch skills warning:', skillErr.message);
      }
    }

    // Store relative path securely on server, never exposing absolute paths
    const relativePath = path.relative(process.cwd(), req.file.path).replace(/\\/g, '/');

    const resume = await Resume.create({
      user: req.user._id,
      title: req.body.title || req.file.originalname,
      filePath: relativePath,
      fileName: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      skills: skills
    });

    // Update user profile skills if extracted
    if (skills && skills.length > 0) {
      await User.findByIdAndUpdate(req.user._id, {
        $addToSet: { "profile.skills": { $each: skills } }
      }).catch(() => {});
    }

    // Return sanitized resume (toJSON automatically strips filePath)
    res.status(201).json(resume);
  } catch (err) {
    console.error("Resume upload error:", err);
    next(err);
  }
};

// View resume file (Returns safe authorized stream URL for frontend)
export const viewResume = async (req, res, next) => {
  try {
    const resume = await Resume.findOne({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!resume) {
      return res.status(404).json({ success: false, message: "Resume not found" });
    }

    const token = req.headers.authorization
      ? req.headers.authorization.split(' ')[1]
      : (req.query?.token || '');

    const protocol = req.protocol;
    const host = req.get('host');
    const url = `${protocol}://${host}/api/users/me/resumes/${resume._id}/file${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    res.json({ success: true, url });
  } catch (err) {
    next(err);
  }
};

// Stream resume file content securely with access control checks
export const streamResumeFile = async (req, res, next) => {
  try {
    const resume = await Resume.findById(req.params.id);
    if (!resume) {
      return res.status(404).json({ success: false, message: "Resume not found" });
    }

    // Role-based and ownership access control:
    const isOwner = req.user && resume.user.toString() === req.user._id.toString();
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'superadmin');
    let isJobPoster = false;

    if (req.user && !isOwner && !isAdmin) {
      const application = await JobApplication.findOne({
        resume: resume._id
      }).populate('job');
      if (application?.job?.postedBy && application.job.postedBy.toString() === req.user._id.toString()) {
        isJobPoster = true;
      }
    }

    if (!isOwner && !isAdmin && !isJobPoster) {
      return res.status(403).json({ success: false, message: "Access denied. You are not authorized to view this resume." });
    }

    // Resolve physical file path securely (prevent directory traversal)
    const baseUploads = path.resolve(process.cwd(), 'uploads/documents');
    let physicalPath = null;
    if (resume.filePath) {
      const candidate = path.isAbsolute(resume.filePath)
        ? resume.filePath
        : path.resolve(process.cwd(), resume.filePath);
      if (fs.existsSync(candidate)) physicalPath = candidate;
    }
    if (!physicalPath && resume.filePath) {
      const candidate = path.join(baseUploads, path.basename(resume.filePath));
      if (fs.existsSync(candidate)) physicalPath = candidate;
    }
    if (!physicalPath && resume.fileName) {
      const candidate = path.join(baseUploads, path.basename(resume.fileName));
      if (fs.existsSync(candidate)) physicalPath = candidate;
    }

    if (!physicalPath || !fs.existsSync(physicalPath)) {
      return res.status(404).json({ success: false, message: "Resume file not found on server" });
    }

    // Security headers: Prevent MIME confusion, rendering active content, and XSS
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', resume.mimeType || 'application/pdf');
    const safeName = (resume.originalName || 'resume.pdf').replace(/[^\w\s.-]/gi, '');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);

    const stream = fs.createReadStream(physicalPath);
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
};

export const getMyResumes = async (req, res, next) => {
  try {
    const resumes = await Resume.find({ user: req.user._id })
      .sort({ createdAt: -1 });

    res.json(resumes);
  } catch (err) {
    next(err);
  }
};

// Get user's resume URL
export const getResumeUrl = async (req, res, next) => {
  try {
    const resume = await Resume.findById(req.params.id);
    if (!resume) {
      return res.status(404).json({ success: false, message: "Resume not found" });
    }

    const isOwner = req.user && resume.user.toString() === req.user._id.toString();
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'superadmin');
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const token = req.headers.authorization
      ? req.headers.authorization.split(' ')[1]
      : (req.query?.token || '');
    const protocol = req.protocol;
    const host = req.get('host');
    const url = `${protocol}://${host}/api/users/me/resumes/${resume._id}/file${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    res.json({ success: true, url });
  } catch (err) {
    next(err);
  }
};

// Delete resume
export const deleteResume = async (req, res, next) => {
  try {
    const resume = await Resume.findOne({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!resume) {
      return res.status(404).json({ message: "Resume not found" });
    }

    // Delete local file
    if (resume.filePath && fs.existsSync(resume.filePath)) {
      fs.unlinkSync(resume.filePath);
    }



    await resume.deleteOne();

    res.json({ message: "Resume deleted successfully" });
  } catch (err) {
    next(err);
  }
};


// List all members (public)
export const listMembers = async (req, res, next) => {
  try {
    const { search, category, location, page = 1, limit = 20 } = req.query;

    const query = {
      membershipStatus: 'active',
      role: 'user'
    };

    // Add search filter
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { 'profile.headline': { $regex: search, $options: 'i' } },
        { 'profile.bio': { $regex: search, $options: 'i' } }
      ];
    }

    // Add category filter
    if (category) {
      query['profile.category'] = category;
    }

    // Add location filter
    if (location) {
      query['profile.location'] = { $regex: location, $options: 'i' };
    }

    const skip = (page - 1) * limit;

    const [members, total] = await Promise.all([
      User.find(query)
        .select('-password')
        .limit(parseInt(limit))
        .skip(skip)
        .sort({ createdAt: -1 }),
      User.countDocuments(query)
    ]);

    res.json({
      members,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (err) {
    next(err);
  }
};

// Get single member (public)
export const getMember = async (req, res, next) => {
  try {
    const member = await User.findById(req.params.id)
      .select('-password');

    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    res.json(member);
  } catch (err) {
    next(err);
  }
};

// Save a job
export const saveJob = async (req, res, next) => {
  try {
    const { jobId } = req.body;

    // Check if already saved
    const existing = await SavedJob.findOne({
      user: req.user._id,
      job: jobId
    });

    if (existing) {
      return res.status(400).json({ message: 'Job already saved' });
    }

    const savedJob = await SavedJob.create({
      user: req.user._id,
      job: jobId
    });

    // Create activity
    await Activity.create({
      user: req.user._id,
      type: 'job_application',
      title: 'Job saved',
      description: 'You saved a job posting',
      relatedId: jobId,
      relatedModel: 'Job'
    }).catch(err => console.log('⚠️ Activity creation failed:', err));

    res.json(savedJob);
  } catch (err) {
    next(err);
  }
};

// Get saved jobs
export const getSavedJobs = async (req, res, next) => {
  try {
    const savedJobs = await SavedJob.find({ user: req.user._id })
      .populate('job')
      .sort({ createdAt: -1 });
    res.json(savedJobs);
  } catch (err) {
    next(err);
  }
};

// Delete saved job
export const deleteSavedJob = async (req, res, next) => {
  try {
    const savedJob = await SavedJob.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id
    });

    if (!savedJob) {
      return res.status(404).json({ message: 'Saved job not found' });
    }

    res.json({ message: 'Job removed from saved list' });
  } catch (err) {
    next(err);
  }
};

// Apply for a job
export const applyForJob = async (req, res, next) => {
  try {
    const { jobId, coverLetter, resumeId } = req.body;

    // Check if already applied
    const existing = await JobApplication.findOne({
      user: req.user._id,
      job: jobId
    });

    if (existing) {
      return res.status(400).json({ message: 'Already applied for this job' });
    }

    const application = await JobApplication.create({
      user: req.user._id,
      job: jobId,
      coverLetter,
      resume: resumeId,
      status: 'pending'
    });

    // Create activity
    await Activity.create({
      user: req.user._id,
      type: 'job_application',
      title: 'Applied for job',
      description: 'You applied for a new position',
      relatedId: jobId,
      relatedModel: 'Job'
    }).catch(err => console.log('⚠️ Activity creation failed:', err));

    res.json(application);
  } catch (err) {
    next(err);
  }
};

// Get my job applications
export const getMyApplications = async (req, res, next) => {
  try {
    const applications = await JobApplication.find({ user: req.user._id })
      .populate('job')
      .sort({ createdAt: -1 });
    res.json(applications);
  } catch (err) {
    next(err);
  }
};

// Register for an event
export const registerForEvent = async (req, res, next) => {
  try {
    const { eventId } = req.body;

    // Check if already registered
    const existing = await EventRegistration.findOne({
      user: req.user._id,
      event: eventId
    });

    if (existing) {
      return res.status(400).json({ message: 'Already registered for this event' });
    }

    const registration = await EventRegistration.create({
      user: req.user._id,
      event: eventId,
      status: 'confirmed'
    });

    // Create activity
    await Activity.create({
      user: req.user._id,
      type: 'event_registration',
      title: 'Registered for event',
      description: 'You registered for a new event',
      relatedId: eventId,
      relatedModel: 'Event'
    }).catch(err => console.log('⚠️ Activity creation failed:', err));

    res.json(registration);
  } catch (err) {
    next(err);
  }
};

// Get my event registrations
export const getMyEventRegistrations = async (req, res, next) => {
  try {
    const registrations = await EventRegistration.find({ user: req.user._id })
      .populate('event')
      .sort({ createdAt: -1 });
    res.json(registrations);
  } catch (err) {
    next(err);
  }
};

// Connect with another user
export const connectWithUser = async (req, res, next) => {
  try {
    const { userId } = req.body;

    if (userId === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot connect with yourself' });
    }

    // Check if already connected
    const existing = await Connection.findOne({
      user: req.user._id,
      connectedUser: userId
    });

    if (existing) {
      return res.status(400).json({ message: 'Already connected' });
    }

    const connection = await Connection.create({
      user: req.user._id,
      connectedUser: userId,
      status: 'pending'
    });

    // Create activity
    await Activity.create({
      user: req.user._id,
      type: 'connection',
      title: 'Connection request sent',
      description: 'You sent a connection request',
      relatedId: userId,
      relatedModel: 'User'
    }).catch(err => console.log('⚠️ Activity creation failed:', err));

    res.json(connection);
  } catch (err) {
    next(err);
  }
};

// Get my connections
export const getMyConnections = async (req, res, next) => {
  try {
    const connections = await Connection.find({
      user: req.user._id,
      status: 'accepted'
    })
      .populate('connectedUser', '-password')
      .sort({ createdAt: -1 });
    res.json(connections);
  } catch (err) {
    next(err);
  }
};

// Update user avatar/profile picture
export const updateAvatar = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "Image file is required" });
    }

    const filePath = req.file.path.replace(/\\/g, '/'); // Store relative path
    const protocol = req.protocol;
    const host = req.get('host');
    const fullUrl = `${protocol}://${host}/${filePath}`;

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          avatar: fullUrl,
          "profile.avatar": fullUrl
        }
      },
      { new: true, runValidators: true }
    ).select('-password');

    res.json(user);
  } catch (err) {
    console.error("Avatar upload error:", err);
    next(err);
  }
};

export default {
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
  getMyResumes,
  getResumeUrl,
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
  streamResumeFile
};