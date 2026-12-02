import Mentor from '../models/mentor.models.js';
import { createAdminNotification, createUserNotification } from '../utils/createNotification.js';
import { sendContentApprovalEmail, sendContentRejectionEmail, sendContentResubmissionEmail } from '../utils/emailService.js';
import { validateRequiredComment, recordSubmissionHistory, buildFieldDiffSnapshot, signSubmissionResubmitToken } from '../utils/submissionReview.js';

const getMentorSnapshot = (mentor) => ({
  name: mentor.name,
  title: mentor.title,
  organization: mentor.organization,
  location: mentor.location,
  bio: mentor.bio,
  expertise: mentor.expertise || [],
  skills: mentor.skills || [],
  experienceYears: mentor.experience?.years,
  experienceDescription: mentor.experience?.description || '',
  email: mentor.contact?.email || '',
  linkedin: mentor.contact?.linkedin || '',
});

// Get all approved mentors (public)
export const listMentors = async (req, res) => {
  try {
    const { search, expertise, experience, page = 1, limit = 12 } = req.query;
    
    // Only show approved and active mentors to public
    const query = { 
      isActive: true, 
      isApproved: true,
      approvalStatus: 'approved'
    };
    
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
        { bio: { $regex: search, $options: 'i' } },
        { organization: { $regex: search, $options: 'i' } },
        { expertise: { $in: [new RegExp(search, 'i')] } },
        { skills: { $in: [new RegExp(search, 'i')] } }
      ];
    }
    
    if (expertise) {
      query.expertise = { $in: [expertise] };
    }
    
    if (experience) {
      query['experience.years'] = { $gte: parseInt(experience) };
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const mentors = await Mentor.find(query)
      .populate('user', 'name email')
      .sort({ 'stats.rating': -1, createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();
    
    const total = await Mentor.countDocuments(query);
    
    res.json({
      mentors,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    console.error('❌ Error in listMentors:', err);
    res.status(500).json({ message: 'Error fetching mentors', error: err.message });
  }
};

// Get all mentors for admin (includes pending)
export const getAllMentorsAdmin = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    
    const query = {};
    if (status) {
      query.approvalStatus = status;
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const mentors = await Mentor.find(query)
      .populate('user', 'name email profile')
      .populate('approvedBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();
    
    const total = await Mentor.countDocuments(query);
    
    // Get counts for each status
    const statusCounts = await Mentor.aggregate([
      {
        $group: {
          _id: '$approvalStatus',
          count: { $sum: 1 }
        }
      }
    ]);
    
    res.json({
      mentors,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      },
      statusCounts: statusCounts.reduce((acc, curr) => {
        acc[curr._id] = curr.count;
        return acc;
      }, {})
    });
  } catch (err) {
    console.error('❌ Error in getAllMentorsAdmin:', err);
    res.status(500).json({ message: 'Error fetching mentors', error: err.message });
  }
};

// Get single mentor
export const getMentor = async (req, res) => {
  try {
    const mentor = await Mentor.findById(req.params.id)
      .populate('user', 'name email profile')
      .populate('availability.bookedBy', 'name email')
      .populate('approvedBy', 'name email')
      .lean();
    
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found' });
    }
    
    // Only show approved mentors to public (unless it's the mentor themselves or admin)
    if (!mentor.isApproved && mentor.user._id.toString() !== req.user?._id?.toString() && !['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(404).json({ message: 'Mentor not found' });
    }
    
    res.json(mentor);
  } catch (err) {
    console.error('❌ Error in getMentor:', err);
    res.status(500).json({ message: 'Error fetching mentor', error: err.message });
  }
};

// Create mentor (requires approval)
export const createMentor = async (req, res) => {
  try {
    // Check if user already has a mentor profile
    const existingMentor = await Mentor.findOne({ user: req.user._id });
    if (existingMentor) {
      return res.status(400).json({ 
        message: 'You already have a mentor profile',
        status: existingMentor.approvalStatus
      });
    }
    
    const mentorData = {
      ...req.body,
      user: req.user._id,
      isApproved: false,
      isActive: false,
      approvalStatus: 'pending'
    };

    const mentor = new Mentor(mentorData);
    recordSubmissionHistory(mentor, {
      action: 'submitted',
      status: 'pending',
      comment: 'Mentor application submitted for review',
      user: req.user,
      snapshot: getMentorSnapshot(mentor),
    });
    await mentor.save();

    await createAdminNotification({
      type: 'mentor',
      title: 'New Mentor Application',
      message: `${mentor.name} applied to become a mentor`,
      relatedId: mentor._id,
      relatedModel: 'Mentor'
    });
    
    const populatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .lean();
    
    res.status(201).json({
      message: 'Mentor profile submitted successfully! It will be reviewed by an administrator.',
      mentor: populatedMentor
    });
  } catch (err) {
    console.error('❌ Error in createMentor:', err);
    
    // Handle validation errors
    if (err.name === 'ValidationError') {
      const errors = Object.values(err.errors).map(e => e.message);
      return res.status(400).json({ 
        message: 'Validation failed', 
        errors 
      });
    }
    
    res.status(500).json({ message: 'Error creating mentor', error: err.message });
  }
};

// Update mentor
export const updateMentor = async (req, res) => {
  try {
    const mentor = await Mentor.findOne({ _id: req.params.id, user: req.user._id });
    
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found or unauthorized' });
    }
    
    const previousSnapshot = getMentorSnapshot(mentor);
    const wasResubmission = mentor.approvalStatus === 'resubmission_requested';

    // If mentor updates after being approved or resubmission requested, reset to pending
    if (mentor.isApproved || mentor.approvalStatus === 'resubmission_requested') {
      mentor.approvalStatus = 'pending';
      mentor.isApproved = false;
      mentor.isActive = false;
    }

    const { approvalStatus, isApproved, isActive, approvedBy, approvedAt, rejectionReason, adminComment, submissionHistory, ...safeUpdates } = req.body;
    Object.assign(mentor, safeUpdates);
    const updatedSnapshot = getMentorSnapshot(mentor);

    if (wasResubmission) {
      recordSubmissionHistory(mentor, {
        action: 'resubmitted',
        status: 'pending',
        comment: req.body?.resubmissionNote || 'Mentor profile updated and resubmitted for review',
        user: req.user,
        snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
        initialSnapshot: previousSnapshot,
      });

      await createAdminNotification({
        type: 'resubmitted',
        title: 'Mentor Profile Resubmitted',
        message: `${mentor.name} has updated and resubmitted their mentor profile.`,
        relatedId: mentor._id,
        relatedModel: 'Mentor',
        priority: 'high'
      });
    }

    await mentor.save();
    
    const updatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .lean();
    
    res.json({
      message: mentor.approvalStatus === 'pending' 
        ? 'Profile updated successfully! Your changes will be reviewed by an administrator.'
        : 'Profile updated successfully!',
      mentor: updatedMentor
    });
  } catch (err) {
    console.error('❌ Error in updateMentor:', err);
    
    if (err.name === 'ValidationError') {
      const errors = Object.values(err.errors).map(e => e.message);
      return res.status(400).json({ 
        message: 'Validation failed', 
        errors 
      });
    }
    
    res.status(500).json({ message: 'Error updating mentor', error: err.message });
  }
};

// User: Resubmit mentor profile after resubmission request
export const resubmitMyMentorProfile = async (req, res) => {
  try {
    const mentor = await Mentor.findById(req.params.id);
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor profile not found' });
    }
    if (String(mentor.user) !== String(req.user._id)) {
      return res.status(403).json({ message: 'Not authorized to resubmit this mentor profile' });
    }
    if (mentor.approvalStatus !== 'resubmission_requested') {
      return res.status(400).json({ message: 'Only mentor profiles with resubmission requested can be resubmitted' });
    }

    const previousSnapshot = getMentorSnapshot(mentor);
    const { approvalStatus, isApproved, isActive, approvedBy, approvedAt, rejectionReason, adminComment, submissionHistory, ...safeUpdates } = req.body;
    Object.assign(mentor, safeUpdates);

    mentor.approvalStatus = 'pending';
    mentor.isApproved = false;
    mentor.isActive = false;

    const updatedSnapshot = getMentorSnapshot(mentor);
    recordSubmissionHistory(mentor, {
      action: 'resubmitted',
      status: 'pending',
      comment: req.body?.resubmissionNote || 'Mentor profile updated and resubmitted for review',
      user: req.user,
      snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
      initialSnapshot: previousSnapshot,
    });

    await mentor.save();

    await createAdminNotification({
      type: 'resubmitted',
      title: 'Mentor Profile Resubmitted',
      message: `${mentor.name} has updated and resubmitted their mentor application for review.`,
      relatedId: mentor._id,
      relatedModel: 'Mentor',
      priority: 'high'
    });

    const updatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .lean();

    res.json({
      success: true,
      message: 'Mentor profile resubmitted successfully! It will be reviewed by an administrator.',
      mentor: updatedMentor
    });
  } catch (err) {
    console.error('❌ Error in resubmitMyMentorProfile:', err);
    if (err.name === 'ValidationError') {
      const errors = Object.values(err.errors).map(e => e.message);
      return res.status(400).json({ message: 'Validation failed', errors });
    }
    res.status(500).json({ message: 'Error resubmitting mentor profile', error: err.message });
  }
};

// Admin: Approve mentor
export const approveMentor = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({ message: 'Admin access required' });
    }

    const mentor = await Mentor.findById(req.params.id).populate('user', 'name email');
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found' });
    }

    if (mentor.approvalStatus === 'resubmission_requested') {
      return res.status(400).json({ message: 'Cannot approve while awaiting user resubmission.' });
    }

    const initialSnap = getMentorSnapshot(mentor);
    mentor.isApproved = true;
    mentor.isActive = true;
    mentor.approvalStatus = 'approved';
    mentor.approvedBy = req.user._id;
    mentor.approvedAt = new Date();
    mentor.rejectionReason = undefined;

    recordSubmissionHistory(mentor, {
      action: 'approved',
      status: 'approved',
      comment: req.body?.comment || 'Mentor profile approved',
      user: req.user,
      initialSnapshot: initialSnap,
    });

    await mentor.save();

    try {
      const targetEmail = mentor.user?.email || mentor.contact?.email;
      const targetName = mentor.user?.name || mentor.name;
      if (targetEmail) {
        await sendContentApprovalEmail(targetEmail, targetName, 'Mentor Profile', mentor.title);
      }
      if (mentor.user?._id) {
        await createUserNotification({
          userId: mentor.user._id,
          type: 'success',
          title: 'Mentor Profile Approved',
          message: `Congratulations! Your mentor profile has been approved and is now live.`,
          relatedId: mentor._id,
          relatedModel: 'Mentor'
        });
      }
    } catch (e) {
      console.warn('Mentor approval notification warning:', e.message);
    }

    const updatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .populate('approvedBy', 'name email')
      .lean();

    res.json({
      message: 'Mentor approved successfully',
      mentor: updatedMentor
    });
  } catch (err) {
    console.error('❌ Error in approveMentor:', err);
    res.status(500).json({ message: 'Error approving mentor', error: err.message });
  }
};

// Admin: Reject mentor
export const rejectMentor = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({ message: 'Admin access required' });
    }

    const { reason } = req.body;
    const mentor = await Mentor.findById(req.params.id).populate('user', 'name email');

    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found' });
    }

    const initialSnap = getMentorSnapshot(mentor);
    mentor.isApproved = false;
    mentor.isActive = false;
    mentor.approvalStatus = 'rejected';
    mentor.rejectionReason = reason || 'Does not meet requirements';
    mentor.approvedBy = req.user._id;
    mentor.approvedAt = new Date();

    recordSubmissionHistory(mentor, {
      action: 'rejected',
      status: 'rejected',
      comment: mentor.rejectionReason,
      user: req.user,
      initialSnapshot: initialSnap,
    });

    await mentor.save();

    try {
      const targetEmail = mentor.user?.email || mentor.contact?.email;
      const targetName = mentor.user?.name || mentor.name;
      if (targetEmail) {
        await sendContentRejectionEmail(targetEmail, targetName, 'Mentor Profile', mentor.title, mentor.rejectionReason);
      }
      if (mentor.user?._id) {
        await createUserNotification({
          userId: mentor.user._id,
          type: 'error',
          title: 'Mentor Application Rejected',
          message: `Your mentor application was rejected. Reason: ${mentor.rejectionReason}`,
          relatedId: mentor._id,
          relatedModel: 'Mentor'
        });
      }
    } catch (e) {
      console.warn('Mentor rejection notification warning:', e.message);
    }

    const updatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .populate('approvedBy', 'name email')
      .lean();

    res.json({
      message: 'Mentor rejected',
      mentor: updatedMentor
    });
  } catch (err) {
    console.error('❌ Error in rejectMentor:', err);
    res.status(500).json({ message: 'Error rejecting mentor', error: err.message });
  }
};

// Admin: Request resubmission for mentor
export const resubmitMentor = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({ message: 'Admin access required' });
    }

    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const mentor = await Mentor.findById(req.params.id).populate('user', 'name email');
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found' });
    }

    if (mentor.approvalStatus !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when mentor status is "${mentor.approvalStatus}"`
      });
    }

    const initialSnap = getMentorSnapshot(mentor);
    mentor.isApproved = false;
    mentor.isActive = false;
    mentor.approvalStatus = 'resubmission_requested';

    recordSubmissionHistory(mentor, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: initialSnap,
    });

    await mentor.save();

    try {
      const targetEmail = mentor.user?.email || mentor.contact?.email;
      const targetName = mentor.user?.name || mentor.name;
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
      const mentorEditPath = mentor.user?._id
        ? `/dashboard/mentorship?resubmitToken=${encodeURIComponent(
            signSubmissionResubmitToken({ recordId: mentor._id, ownerId: mentor.user._id, module: 'mentor' })
          )}`
        : '/dashboard/mentorship';
      if (targetEmail) {
        await sendContentResubmissionEmail(targetEmail, targetName, 'Mentor Profile', mentor.title, comment, `${frontendUrl}${mentorEditPath}`);
      }
      if (mentor.user?._id) {
        await createUserNotification({
          userId: mentor.user._id,
          type: 'resubmission_requested',
          title: 'Mentor Resubmission Requested',
          message: `Admin requested changes on your mentor profile: "${comment}"`,
          relatedId: mentor._id,
          relatedModel: 'Mentor',
          priority: 'high',
          metadata: { adminComment: comment, link: mentorEditPath }
        });
      }
    } catch (e) {
      console.warn('Mentor resubmission notification warning:', e.message);
    }

    const updatedMentor = await Mentor.findById(mentor._id)
      .populate('user', 'name email')
      .populate('approvedBy', 'name email')
      .lean();

    res.json({
      success: true,
      message: 'Resubmission requested successfully!',
      mentor: updatedMentor
    });
  } catch (err) {
    console.error('❌ Error in resubmitMentor:', err);
    res.status(500).json({ message: 'Error requesting mentor resubmission', error: err.message });
  }
};

// Book mentorship session
export const bookSession = async (req, res) => {
  try {
    const { slotId } = req.body;
    
    const mentor = await Mentor.findById(req.params.id);
    
    if (!mentor) {
      return res.status(404).json({ message: 'Mentor not found' });
    }
    
    if (!mentor.isApproved || !mentor.isActive) {
      return res.status(400).json({ message: 'This mentor is not available for booking' });
    }
    
    const slot = mentor.availability.id(slotId);
    
    if (!slot) {
      return res.status(404).json({ message: 'Slot not found' });
    }
    
    if (slot.isBooked) {
      return res.status(400).json({ message: 'Slot already booked' });
    }
    
    slot.isBooked = true;
    slot.bookedBy = req.user._id;
    
    mentor.stats.totalSessions += 1;
    await mentor.save();
    
    res.json({ message: 'Session booked successfully', mentor });
  } catch (err) {
    console.error('❌ Error in bookSession:', err);
    res.status(500).json({ message: 'Error booking session', error: err.message });
  }
};

// Get mentor stats
export const getMentorStats = async (req, res) => {
  try {
    const stats = await Mentor.aggregate([
      {
        $facet: {
          overall: [
            {
              $group: {
                _id: null,
                totalMentors: { $sum: 1 },
                approvedMentors: {
                  $sum: { $cond: [{ $eq: ['$isApproved', true] }, 1, 0] }
                },
                pendingMentors: {
                  $sum: { $cond: [{ $eq: ['$approvalStatus', 'pending'] }, 1, 0] }
                },
                totalSessions: { $sum: '$stats.totalSessions' },
                avgRating: { $avg: '$stats.rating' }
              }
            }
          ],
          byStatus: [
            {
              $group: {
                _id: '$approvalStatus',
                count: { $sum: 1 }
              }
            }
          ]
        }
      }
    ]);
    
    const result = {
      ...stats[0].overall[0],
      byStatus: stats[0].byStatus
    };
    
    res.json(result || { 
      totalMentors: 0, 
      approvedMentors: 0,
      pendingMentors: 0,
      totalSessions: 0, 
      avgRating: 0,
      byStatus: []
    });
  } catch (err) {
    console.error('❌ Error in getMentorStats:', err);
    res.status(500).json({ message: 'Error fetching stats', error: err.message });
  }
};

// Get user's own mentor profile
export const getMyMentorProfile = async (req, res) => {
  try {
    const mentor = await Mentor.findOne({ user: req.user._id })
      .populate('user', 'name email profile')
      .populate('approvedBy', 'name email')
      .lean();
    
    if (!mentor) {
      return res.status(404).json({ message: 'You do not have a mentor profile' });
    }
    
    res.json(mentor);
  } catch (err) {
    console.error('❌ Error in getMyMentorProfile:', err);
    res.status(500).json({ message: 'Error fetching profile', error: err.message });
  }
};