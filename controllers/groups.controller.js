import mongoose from 'mongoose';
import Group from '../models/group.models.js';
import User from '../models/user.models.js';
import { createAdminNotification, createUserNotification } from '../utils/createNotification.js';
import { sendGroupJoinRequestEmail, sendGroupApprovalEmail } from '../utils/emailService.js';
import { buildFieldDiffSnapshot, recordSubmissionHistory } from '../utils/submissionReview.js';

const getGroupSnapshot = (group) => ({
  name: group.name,
  description: group.description,
  category: group.category || 'General',
  type: group.type || 'public',
  discipline: group.discipline || '',
  region: group.region || '',
});

// Get all groups with filters (only approved or default groups)
export const listGroups = async (req, res) => {
  try {
    const { category, search, type, page = 1, limit = 12 } = req.query;
    
    // Only show approved groups or default groups
    const query = {
      $or: [
        { isApproved: true },
        { isDefault: true }
      ],
      isActive: true
    };
    
    if (category && category !== 'All groups') {
      query.category = category;
    }
    
    if (type && type !== 'all') {
      query.type = type.toLowerCase();
    }
    
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { discipline: { $regex: search, $options: 'i' } }
      ];
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const groups = await Group.find(query)
      .populate('creator', 'name email')
      .sort({ isDefault: -1, createdAt: -1 }) // Show default groups first
      .skip(skip)
      .limit(parseInt(limit))
      .lean();
    
    const total = await Group.countDocuments(query);
    
    // Add member count
    const groupsWithCount = groups.map(group => ({
      ...group,
      memberCount: group.members?.length || 0,
      postCount: group.posts?.length || 0
    }));
    
    res.json({
      groups: groupsWithCount,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    console.error('❌ Error in listGroups:', err);
    res.status(500).json({ message: 'Error fetching groups', error: err.message });
  }
};

// Get single group
// Get single group
// Get single group
export const getGroup = async (req, res) => {
  try {
    // ✅ Validate ID parameter
    const groupId = req.params.id;
    
    if (!groupId || groupId === 'undefined' || groupId === 'null') {
      return res.status(400).json({ message: 'Invalid group ID' });
    }

    // ✅ Check if valid ObjectId
    if (!mongoose.Types.ObjectId.isValid(groupId)) {
      return res.status(400).json({ message: 'Invalid group ID format' });
    }

    const group = await Group.findById(groupId)
      .populate('creator', 'name email profile')
      .populate('members.user', 'name email profile')
      .populate('posts.author', 'name email profile')
      .populate('posts.comments.author', 'name email profile')
      .lean();
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    // ✅ Check if group is approved (unless it's default group)
    if (!group.isApproved && !group.isDefault) {
      // ✅ Allow creator and admins to view pending groups
      const isCreator = group.creator._id.toString() === req.user?._id?.toString();
      const isAdmin = req.user?.role === 'admin';
      
      if (!isCreator && !isAdmin) {
        return res.status(403).json({ 
          message: 'This group is pending approval',
          approvalStatus: group.approvalStatus 
        });
      }
    }

    // ✅ Check if group is active
    if (!group.isActive && req.user?.role !== 'admin') {
      return res.status(403).json({ message: 'This group is not active' });
    }
    
    res.json(group);
  } catch (err) {
    console.error('❌ Error in getGroup:', err);
    res.status(500).json({ message: 'Error fetching group', error: err.message });
  }
};
// Create group (ADMIN ONLY - or request system)
// Create group (ADMIN ONLY - or request system)
export const createGroup = async (req, res) => {
  try {
    const { name, description, category, type, discipline, region, requestReason, estimatedMembers } = req.body;
    
    // Validate required fields
    if (!name || !name.trim()) {
      return res.status(400).json({ message: 'Group name is required' });
    }
    
    if (!description || !description.trim()) {
      return res.status(400).json({ message: 'Group description is required' });
    }

    // Check if user is admin
    const isAdmin = req.user.role === 'admin';

    const groupData = {
      name: name.trim(),
      description: description.trim(),
      category: category || 'General',
      type: type || 'public',
      discipline: discipline?.trim() || '',
      region: region?.trim() || '',
      creator: req.user._id,
      admins: [req.user._id],
      members: [{
        user: req.user._id,
        role: 'admin',
        joinedAt: new Date()
      }],
      posts: [],
      resources: [],
      
      // Approval fields
      isDefault: false,
      isApproved: isAdmin, // Auto-approve for admin
      approvalStatus: isAdmin ? 'approved' : 'pending',
      isActive: isAdmin, // Active only if admin created
      
      // Request fields (if user-created)
      ...((!isAdmin && requestReason) && { requestReason }),
      ...((!isAdmin && estimatedMembers) && { estimatedMembers })
    };

    // If admin created, add approval details
    if (isAdmin) {
      groupData.approvedBy = req.user._id;
      groupData.approvedAt = new Date();
    }
    
    const group = new Group(groupData);
    recordSubmissionHistory(group, {
      action: 'submitted',
      status: isAdmin ? 'approved' : 'pending',
      comment: isAdmin ? 'Group created by administrator' : 'Group request submitted for review',
      user: req.user,
      snapshot: getGroupSnapshot(group),
    });
    await group.save();

    if (!isAdmin) {
      await createAdminNotification({
        type: 'group',
        title: 'New Group Request',
        message: `${group.name} has been submitted for approval`,
        relatedId: group._id,
        relatedModel: 'Group'
      });
    }
    
    // ✅ Populate creator for response
    const populatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email profile')
      .lean();
    
    console.log('✅ Group created successfully:', populatedGroup._id);
    
    // ✅ IMPORTANT: Return group object with _id
    if (isAdmin) {
      res.status(201).json({
        message: 'Group created successfully!',
        group: populatedGroup
      });
    } else {
      res.status(201).json({
        message: 'Group request submitted! It will be reviewed by administrators.',
        group: populatedGroup
      });
    }
  } catch (err) {
    console.error('❌ Error in createGroup:', err);
    
    // Handle validation errors
    if (err.name === 'ValidationError') {
      const errors = Object.values(err.errors).map(e => e.message);
      return res.status(400).json({ 
        message: 'Validation failed', 
        errors 
      });
    }
    
    res.status(500).json({ message: 'Error creating group', error: err.message });
  }
};
// Admin: Get all groups (including pending)
export const getAllGroupsAdmin = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    
    const query = {};
    if (status) {
      query.approvalStatus = status;
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const groups = await Group.find(query)
      .populate('creator', 'name email profile')
      .populate('approvedBy', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();
    
    const total = await Group.countDocuments(query);
    
    // Get counts for each status
    const statusCounts = await Group.aggregate([
      {
        $group: {
          _id: '$approvalStatus',
          count: { $sum: 1 }
        }
      }
    ]);
    
    res.json({
      groups,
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
    console.error('❌ Error in getAllGroupsAdmin:', err);
    res.status(500).json({ message: 'Error fetching groups', error: err.message });
  }
};

// Get current user's submitted groups
export const getMySubmittedGroups = async (req, res) => {
  try {
    const groups = await Group.find({ creator: req.user._id })
      .populate('reviewedBy', 'name email')
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ success: true, groups });
  } catch (err) {
    console.error('❌ Error in getMySubmittedGroups:', err);
    res.status(500).json({ message: 'Error fetching your groups', error: err.message });
  }
};

// User: Resubmit group after resubmission request
export const resubmitGroup = async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    if (group.creator?.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Unauthorized: You can only edit and resubmit your own groups.' });
    }
    if (group.approvalStatus !== 'resubmission_requested') {
      return res.status(400).json({ message: 'Only groups with resubmission requested can be resubmitted.' });
    }

    const previousSnapshot = getGroupSnapshot(group);
    const editableFields = ['name', 'description', 'category', 'type', 'discipline', 'region', 'requestReason', 'estimatedMembers'];
    for (const field of editableFields) {
      if (req.body[field] !== undefined) {
        group[field] = typeof req.body[field] === 'string' ? req.body[field].trim() : req.body[field];
      }
    }

    group.approvalStatus = 'pending';
    group.isApproved = false;
    group.isActive = false;
    const updatedSnapshot = getGroupSnapshot(group);

    recordSubmissionHistory(group, {
      action: 'resubmitted',
      status: 'pending',
      comment: req.body?.resubmissionNote || 'Group details updated and resubmitted for review',
      user: req.user,
      snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
      initialSnapshot: previousSnapshot,
    });

    await group.save();

    await createAdminNotification({
      type: 'resubmitted',
      title: 'Group Request Resubmitted',
      message: `${req.user.name || 'A member'} updated and resubmitted group "${group.name}".`,
      relatedId: group._id,
      relatedModel: 'Group',
      priority: 'high'
    });

    res.json({ success: true, message: 'Group resubmitted for admin review!', group });
  } catch (err) {
    console.error('❌ Error in resubmitGroup:', err);
    res.status(500).json({ message: 'Error resubmitting group', error: err.message });
  }
};

// Admin: Approve group
export const approveGroup = async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    group.isApproved = true;
    group.isActive = true;
    group.approvalStatus = 'approved';
    group.approvedBy = req.user._id;
    group.approvedAt = new Date();
    group.rejectionReason = undefined;
    
    await group.save();
    
    const updatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email')
      .populate('approvedBy', 'name email')
      .lean();
    
    res.json({
      message: 'Group approved successfully',
      group: updatedGroup
    });
  } catch (err) {
    console.error('❌ Error in approveGroup:', err);
    res.status(500).json({ message: 'Error approving group', error: err.message });
  }
};

// Admin: Reject group
export const rejectGroup = async (req, res) => {
  try {
    const { reason } = req.body;
    
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    group.isApproved = false;
    group.isActive = false;
    group.approvalStatus = 'rejected';
    group.rejectionReason = reason || 'Does not meet requirements';
    group.approvedBy = req.user._id;
    group.approvedAt = new Date();
    
    await group.save();
    
    const updatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email')
      .populate('approvedBy', 'name email')
      .lean();
    
    res.json({
      message: 'Group rejected',
      group: updatedGroup
    });
  } catch (err) {
    console.error('❌ Error in rejectGroup:', err);
    res.status(500).json({ message: 'Error rejecting group', error: err.message });
  }
};

// Join group (With approval system)
export const joinGroup = async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    // Check if group is approved
    if (!group.isApproved && !group.isDefault) {
      return res.status(403).json({ message: 'This group is not available yet' });
    }
    
    // Check if already a member
    const isMember = group.members.some(
      m => m.user.toString() === req.user._id.toString()
    );
    
    if (isMember) {
      return res.status(400).json({ message: 'Already a member' });
    }

    // Check if already has a pending request
    const hasRequest = group.pendingMembers?.some(
      m => m.user.toString() === req.user._id.toString()
    );

    if (hasRequest) {
      return res.status(400).json({ message: 'Join request already sent and pending approval' });
    }

    // Determine if auto-join or need approval
    const requireApproval = group.settings?.requireApproval || false;

    if (requireApproval) {
      // Add to pending members
      await Group.findByIdAndUpdate(req.params.id, {
        $push: {
          pendingMembers: {
            user: req.user._id,
            requestedAt: new Date()
          }
        }
      });

      // Notify Group Creator/Admins
      // Use createAdminNotification for general platform logging or specific user notification for creators
      // For now, let's notify the group's creator and admins
      const adminIds = [group.creator, ...(group.admins || [])].map(id => id.toString());
      const uniqueAdmins = [...new Set(adminIds)];

      // ✅ Send notifications to each admin/creator
      for (const adminId of uniqueAdmins) {
        await createUserNotification({
          userId: adminId,
          type: 'group_request',
          title: 'New Group Join Request',
          message: `${req.user.name} wants to join "${group.name}"`,
          relatedId: group._id,
          relatedModel: 'Group'
        });
      }

      // ✅ SEND EMAIL TO USER (Join Request Received)
      try {
        await sendGroupJoinRequestEmail(req.user.email, req.user.name, group.name);
      } catch (emailErr) {
        console.error('Error sending group join request email:', emailErr);
      }

      return res.json({ 
        message: 'Join request sent successfully! Waiting for approval.',
        status: 'pending'
      });
    }
    
    // Auto-join (Standard membership)
    const updatedGroup = await Group.findByIdAndUpdate(
      req.params.id,
      {
        $push: {
          members: {
            user: req.user._id,
            role: 'member',
            joinedAt: new Date()
          }
        }
      },
      { 
        new: true,
        runValidators: false 
      }
    )
    .populate('creator', 'name email')
    .populate('members.user', 'name email')
    .lean();
    
    res.json({
      message: 'Joined group successfully!',
      group: updatedGroup,
      status: 'member'
    });
  } catch (err) {
    console.error('❌ Error in joinGroup:', err);
    res.status(500).json({ message: 'Error joining group', error: err.message });
  }
};

// GET group join requests
export const getPendingRequests = async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
      .populate('pendingMembers.user', 'name email profile')
      .lean();

    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    // Check if requester is group admin/moderator
    const isOwner = group.creator.toString() === req.user._id.toString();
    const isAdmin = group.members.some(m => 
      m.user._id.toString() === req.user._id.toString() && ['admin', 'moderator'].includes(m.role)
    );

    if (!isOwner && !isAdmin && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Unauthorized to view requests' });
    }

    res.json(group.pendingMembers || []);
  } catch (err) {
    res.status(500).json({ message: 'Error fetching requests', error: err.message });
  }
};

// Approve group join request
export const approveJoinRequest = async (req, res) => {
  try {
    const { userId } = req.params;
    const group = await Group.findById(req.params.id);

    if (!group) return res.status(404).json({ message: 'Group not found' });

    // Auth check
    const isOwner = group.creator.toString() === req.user._id.toString();
    const isAdminMember = group.members.some(m => 
      m.user.toString() === req.user._id.toString() && ['admin', 'moderator'].includes(m.role)
    );

    if (!isOwner && !isAdminMember && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Unauthorized to approve requests' });
    }

    const requestIndex = group.pendingMembers.findIndex(m => m.user.toString() === userId);
    if (requestIndex === -1) return res.status(404).json({ message: 'Request not found' });

    // Move to members
    group.members.push({
      user: userId,
      role: 'member',
      joinedAt: new Date()
    });
    group.pendingMembers.splice(requestIndex, 1);

    await group.save();

    // Fetch user details for email
    const participant = await User.findById(userId);
    if (participant) {
      try {
        await sendGroupApprovalEmail(participant.email, participant.name, group.name);
      } catch (emailErr) {
        console.error('Error sending group approval email:', emailErr);
      }
    }

    // Notify user
    await createUserNotification({
      userId,
      type: 'group_approved',
      title: 'Group Request Approved',
      message: `Your request to join "${group.name}" was approved!`,
      relatedId: group._id,
      relatedModel: 'Group'
    });

    res.json({ message: 'User approved' });
  } catch (err) {
    res.status(500).json({ message: 'Error approving request', error: err.message });
  }
};

// Reject group join request
export const rejectJoinRequest = async (req, res) => {
  try {
    const { userId } = req.params;
    const group = await Group.findById(req.params.id);

    if (!group) return res.status(404).json({ message: 'Group not found' });

    // Auth check
    const isOwner = group.creator.toString() === req.user._id.toString();
    const isAdminMember = group.members.some(m => 
      m.user.toString() === req.user._id.toString() && ['admin', 'moderator'].includes(m.role)
    );

    if (!isOwner && !isAdminMember && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Unauthorized to reject requests' });
    }

    const requestIndex = group.pendingMembers.findIndex(m => m.user.toString() === userId);
    if (requestIndex === -1) return res.status(404).json({ message: 'Request not found' });

    // Remove from pending
    group.pendingMembers.splice(requestIndex, 1);
    await group.save();

    // Notify user
    await createUserNotification({
      userId,
      type: 'group_rejected',
      title: 'Group Request Rejected',
      message: `Your request to join "${group.name}" was rejected.`,
      relatedId: group._id,
      relatedModel: 'Group'
    });

    res.json({ message: 'User rejected' });
  } catch (err) {
    res.status(500).json({ message: 'Error rejecting request', error: err.message });
  }
};

// Leave group - FIXED VERSION
export const leaveGroup = async (req, res) => {
  try {
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    // Don't allow creator to leave
    if (group.creator.toString() === req.user._id.toString()) {
      return res.status(400).json({ message: 'Group creator cannot leave' });
    }
    
    // Use findByIdAndUpdate to avoid validation issues
    await Group.findByIdAndUpdate(
      req.params.id,
      {
        $pull: {
          members: { user: req.user._id }
        }
      },
      { 
        runValidators: false  // ✅ Skip validation on update
      }
    );
    
    res.json({ message: 'Left group successfully' });
  } catch (err) {
    console.error('❌ Error in leaveGroup:', err);
    res.status(500).json({ message: 'Error leaving group', error: err.message });
  }
};

// Create post in group
export const createPost = async (req, res) => {
  try {
    const { content, attachments } = req.body;
    
    if (!content || !content.trim()) {
      return res.status(400).json({ message: 'Post content is required' });
    }
    
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    // Check if user is a member
    const isMember = group.members.some(
      m => m.user.toString() === req.user._id.toString()
    );
    
    if (!isMember) {
      return res.status(403).json({ message: 'Must be a member to post' });
    }
    
    group.posts.push({
      author: req.user._id,
      content: content.trim(),
      attachments: attachments || [],
      likes: [],
      comments: [],
      createdAt: new Date()
    });
    
    await group.save();
    
    const updatedGroup = await Group.findById(group._id)
      .populate('posts.author', 'name email profile')
      .lean();
    
    res.json(updatedGroup);
  } catch (err) {
    console.error('❌ Error in createPost:', err);
    res.status(500).json({ message: 'Error creating post', error: err.message });
  }
};

// Like post
export const likePost = async (req, res) => {
  try {
    const { postId } = req.params;
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    const post = group.posts.id(postId);
    
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    
    const likeIndex = post.likes.findIndex(
      id => id.toString() === req.user._id.toString()
    );
    
    if (likeIndex > -1) {
      post.likes.splice(likeIndex, 1);
    } else {
      post.likes.push(req.user._id);
    }
    
    await group.save();
    res.json(group);
  } catch (err) {
    console.error('❌ Error in likePost:', err);
    res.status(500).json({ message: 'Error liking post', error: err.message });
  }
};

// Comment on post
export const commentPost = async (req, res) => {
  try {
    const { postId } = req.params;
    const { content } = req.body;
    
    if (!content || !content.trim()) {
      return res.status(400).json({ message: 'Comment content is required' });
    }
    
    const group = await Group.findById(req.params.id);
    
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }
    
    const post = group.posts.id(postId);
    
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    
    post.comments.push({
      author: req.user._id,
      content: content.trim(),
      createdAt: new Date()
    });
    
    await group.save();
    
    const updatedGroup = await Group.findById(group._id)
      .populate('posts.comments.author', 'name email profile')
      .lean();
    
    res.json(updatedGroup);
  } catch (err) {
    console.error('❌ Error in commentPost:', err);
    res.status(500).json({ message: 'Error commenting', error: err.message });
  }
};

// Get category stats
export const getCategoryStats = async (req, res) => {
  try {
    const stats = await Group.aggregate([
      {
        $match: {
          $or: [
            { isApproved: true },
            { isDefault: true }
          ],
          isActive: true
        }
      },
      {
        $group: {
          _id: '$category',
          count: { $sum: 1 }
        }
      },
      {
        $sort: { count: -1 }
      }
    ]);
    
    const total = await Group.countDocuments({
      $or: [
        { isApproved: true },
        { isDefault: true }
      ],
      isActive: true
    });
    
    const categories = [
      { name: 'All groups', count: total },
      ...stats.map(s => ({ name: s._id, count: s.count }))
    ];
    
    res.json({ categories });
  } catch (err) {
    console.error('❌ Error in getCategoryStats:', err);
    res.status(500).json({ message: 'Error fetching categories', error: err.message });
  }
};