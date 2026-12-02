import Thread from '../models/thread.models.js';
import { createAdminNotification, createUserNotification } from '../utils/createNotification.js';
import { sendContentApprovalEmail, sendContentRejectionEmail, sendContentResubmissionEmail } from '../utils/emailService.js';
import { validateRequiredComment, recordSubmissionHistory, buildFieldDiffSnapshot, signSubmissionResubmitToken, resolveUserFrontendUrl } from '../utils/submissionReview.js';

const getThreadSnapshot = (t) => ({
  title: t.title,
  category: t.category,
  content: t.content ? String(t.content).slice(0, 300) : '',
  tags: t.tags || [],
});

// Get all threads
// Get all threads (SECURE)
// export const listThreads = async (req, res) => {
//   try {
//     const { category, search, page = 1, limit = 20, sort = 'latest' } = req.query;
//     // console.log("req", req.user)
//     const isAdmin = ['admin', 'superadmin'].includes(req.user?.role);
//     // console.log("isAdmin", isAdmin)
//     const query = isAdmin ? {} : { status: 'approved' };

//     if (category && category !== 'All discussions') {
//       query.category = category;
//     }

//     if (search) {
//       query.$or = [
//         { title: { $regex: search, $options: 'i' } },
//         { content: { $regex: search, $options: 'i' } }
//       ];
//     }

//     if (sort === 'unanswered') {
//       query.replies = { $size: 0 };
//     }

//     const sortOption =
//       sort === 'popular'
//         ? { views: -1 }
//         : { isPinned: -1, lastActivity: -1 };

//     const skip = (page - 1) * limit;

//     const [threads, total] = await Promise.all([
//       Thread.find(query)
//         .populate('author', 'name email')
//         .sort(sortOption)
//         .skip(skip)
//         .limit(Number(limit))
//         .lean(),
//       Thread.countDocuments(query)
//     ]);

//     res.json({
//       threads,
//       pagination: {
//         page: Number(page),
//         limit: Number(limit),
//         total,
//         pages: Math.ceil(total / limit)
//       }
//     });
//   } catch (err) {
//     res.status(500).json({ message: 'Error fetching threads' });
//   }
// };

export const listThreads = async (req, res) => {
  try {
    const {
      category,
      search,
      status,   // ✅ ADD THIS
      page = 1,
      limit = 20,
      sort = 'latest'
    } = req.query;

    const isAdmin = ['admin', 'superadmin'].includes(req.user?.role);

    const query = {};

    // 🔒 Users → approved only
    if (!isAdmin) {
      query.status = 'approved';
    }

    // 🟢 Admin status filter
    if (isAdmin && status) {
      query.status = status;
    }

    if (
      category &&
      category !== 'all' &&
      category !== 'All discussions'
    ) {
      query.category = category;
    }

    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { content: { $regex: search, $options: 'i' } }
      ];
    }

    if (sort === 'unanswered') {
      query.replies = { $size: 0 };
    }

    const sortOption =
      sort === 'popular'
        ? { views: -1 }
        : { isPinned: -1, lastActivity: -1 };

    const skip = (page - 1) * limit;

    const [threads, total] = await Promise.all([
      Thread.find(query)
        .populate('author', 'name email')
        .sort(sortOption)
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      Thread.countDocuments(query)
    ]);

    res.json({
      threads,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (err) {
    res.status(500).json({ message: 'Error fetching threads' });
  }
};


// Get single thread
// Get single thread
// export const getThread = async (req, res) => {
//   try {
//     const thread = await Thread.findById(req.params.id)
//       .populate('author', 'name email')
//       .populate('replies.author', 'name email')
//       .lean();

//     if (!thread) {
//       return res.status(404).json({ message: 'Thread not found' });
//     }

//     const isAdmin = ['admin', 'superadmin'].includes(req.user?.role);

//     if (thread.status !== 'approved' && !isAdmin) {
//       return res.status(403).json({
//         message: 'Thread pending admin approval'
//       });
//     }

//     await Thread.findByIdAndUpdate(req.params.id, {
//       $inc: { views: 1 }
//     });

//     res.json(thread);
//   } catch (err) {
//     res.status(500).json({ message: 'Error fetching thread' });
//   }
// };
export const getThread = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: 'Authentication required'
      });
    }

    const thread = await Thread.findById(req.params.id)
      .populate('author', 'name email')
      .populate('replies.author', 'name email')
      .lean();

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    const isAdmin = ['admin', 'superadmin'].includes(req.user.role);
    const isOwner = thread.author && thread.author._id.toString() === req.user._id.toString();

    // 🔒 USERS can only see APPROVED threads (except the owner viewing their own submission)
    if (!isAdmin && !isOwner && thread.status !== 'approved') {
      return res.status(403).json({
        message: 'Thread pending admin approval'
      });
    }

    // 👀 Count views only when visible
    await Thread.findByIdAndUpdate(req.params.id, {
      $inc: { views: 1 }
    });

    res.json(thread);
  } catch (err) {
    console.error('❌ Error fetching thread:', err);
    res.status(500).json({ message: 'Error fetching thread' });
  }
};

export const approveThread = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({ message: 'Admin access only' });
    }

    const thread = await Thread.findById(req.params.id).populate('author', 'name email');
    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }
    if (thread.status === 'resubmission_requested') {
      return res.status(400).json({ message: 'Cannot approve while awaiting user resubmission.' });
    }

    const initialSnap = getThreadSnapshot(thread);
    thread.status = 'approved';
    thread.approvedBy = req.user._id;
    thread.approvedAt = new Date();

    recordSubmissionHistory(thread, {
      action: 'approved',
      status: 'approved',
      comment: req.body?.comment || 'Forum thread approved',
      user: req.user,
      initialSnapshot: initialSnap,
    });
    await thread.save();

    if (thread.author?.email) {
      sendContentApprovalEmail(thread.author.email, thread.author.name, 'Forum Thread', thread.title).catch(() => {});
    }

    res.json({ message: 'Thread approved', thread });
  } catch (err) {
    res.status(500).json({ message: 'Approval failed' });
  }
};

export const rejectThread = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({
        message: 'Admin access only'
      });
    }

    const thread = await Thread.findById(req.params.id).populate('author', 'name email');
    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    const reason = req.body?.rejectionReason || req.body?.reason || req.body?.comment || '';
    const initialSnap = getThreadSnapshot(thread);
    thread.status = 'rejected';
    thread.rejectedReason = reason;
    thread.rejectionReason = reason;

    recordSubmissionHistory(thread, {
      action: 'rejected',
      status: 'rejected',
      comment: reason || 'Thread rejected by admin',
      user: req.user,
      initialSnapshot: initialSnap,
    });
    await thread.save();

    if (thread.author?.email) {
      sendContentRejectionEmail(thread.author.email, thread.author.name, 'Forum Thread', thread.title, reason).catch(() => {});
    }

    res.json({ message: 'Thread rejected', thread });
  } catch (err) {
    res.status(500).json({ message: 'Reject failed' });
  }
};

export const requestResubmitThread = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user?.role)) {
      return res.status(403).json({ message: 'Admin access only' });
    }

    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const thread = await Thread.findById(req.params.id).populate('author', 'name email');
    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    if (thread.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when thread status is "${thread.status}"`
      });
    }

    const initialSnap = getThreadSnapshot(thread);
    thread.status = 'resubmission_requested';
    recordSubmissionHistory(thread, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: initialSnap,
    });
    await thread.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const forumEditPath = thread.author?._id
      ? `/dashboard/forums?resubmitToken=${encodeURIComponent(
          signSubmissionResubmitToken({ recordId: thread._id, ownerId: thread.author._id, module: 'forum' })
        )}`
      : '/dashboard/forums';
    if (thread.author?.email) {
      sendContentResubmissionEmail(thread.author.email, thread.author.name, 'Forum Thread', thread.title, comment, `${frontendUrl}${forumEditPath}`).catch(() => {});
    }
    if (thread.author?._id) {
      await createUserNotification({
        userId: thread.author._id,
        type: 'resubmission_requested',
        title: 'Forum Thread Resubmission Requested',
        message: `Admin requested changes on "${thread.title}": "${comment}"`,
        relatedId: thread._id,
        relatedModel: 'Thread',
        priority: 'high',
        metadata: { adminComment: comment, link: forumEditPath }
      });
    }

    res.json({ success: true, message: 'Resubmission requested successfully', thread });
  } catch (err) {
    res.status(500).json({ message: 'Resubmission request failed' });
  }
};

export const getMyThreads = async (req, res) => {
  try {
    const threads = await Thread.find({ author: req.user._id })
      .populate('reviewedBy', 'name email')
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ success: true, threads });
  } catch (err) {
    res.status(500).json({ message: 'Error fetching your forum threads' });
  }
};

export const resubmitThreadByUser = async (req, res) => {
  try {
    const thread = await Thread.findById(req.params.id);
    if (!thread) return res.status(404).json({ message: 'Thread not found' });

    if (thread.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Unauthorized: You can only edit your own thread' });
    }
    if (thread.status !== 'resubmission_requested') {
      return res.status(400).json({ message: 'Only threads with resubmission requested can be resubmitted' });
    }

    const previousSnapshot = getThreadSnapshot(thread);
    if (req.body.title !== undefined) thread.title = String(req.body.title).trim();
    if (req.body.content !== undefined) thread.content = String(req.body.content).trim();
    if (req.body.category !== undefined) thread.category = req.body.category;
    if (req.body.tags !== undefined) thread.tags = Array.isArray(req.body.tags) ? req.body.tags : [];

    thread.status = 'pending';
    const updatedSnapshot = getThreadSnapshot(thread);

    recordSubmissionHistory(thread, {
      action: 'resubmitted',
      status: 'pending',
      comment: req.body?.resubmissionNote || 'Thread updated and resubmitted for review',
      user: req.user,
      snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
      initialSnapshot: previousSnapshot,
    });
    await thread.save();

    await createAdminNotification({
      type: 'resubmitted',
      title: 'Forum Thread Resubmitted',
      message: `${req.user.name || 'A member'} updated and resubmitted thread "${thread.title}".`,
      relatedId: thread._id,
      relatedModel: 'Thread',
      priority: 'high'
    });

    res.json({ success: true, message: 'Thread resubmitted for admin review!', thread });
  } catch (err) {
    res.status(500).json({ message: 'Error resubmitting thread' });
  }
};


// Create thread
// Create thread (pending admin approval)
export const createThread = async (req, res) => {
  try {
    const { title, content, category, tags } = req.body;

    if (!title || !content || !category) {
      return res.status(400).json({
        message: 'Title, content, and category are required'
      });
    }

    const thread = new Thread({
      title: title.trim(),
      content: content.trim(),
      category,
      tags: Array.isArray(tags) ? tags : [],
      author: req.user._id,
      replies: [],
      views: 0,
      isPinned: false,
      isLocked: false,
      status: 'pending', // 🔒
      lastActivity: new Date()
    });

    recordSubmissionHistory(thread, {
      action: 'submitted',
      status: 'pending',
      comment: 'Forum thread submitted for review',
      user: req.user,
      snapshot: getThreadSnapshot(thread),
    });

    await thread.save();

    await createAdminNotification({
      type: 'forum',
      title: 'New Forum Thread',
      message: `Thread "${thread.title}" is pending approval`,
      relatedId: thread._id,
      relatedModel: 'Thread'
    });

    res.status(201).json({
      message: 'Thread created and awaiting admin approval',
      thread
    });
  } catch (err) {
    res.status(500).json({ message: 'Error creating thread' });
  }
};

// Add reply
export const replyThread = async (req, res) => {
  try {
    const { content } = req.body;

    if (!content?.trim()) {
      return res.status(400).json({ message: 'Reply content is required' });
    }

    const thread = await Thread.findById(req.params.id);

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    if (thread.status !== 'approved') {
      return res.status(403).json({ message: 'Thread not approved yet' });
    }

    if (thread.isLocked) {
      return res.status(403).json({ message: 'Thread is locked' });
    }

    thread.replies.push({
      author: req.user._id,
      content: content.trim(),
      likes: [],
      createdAt: new Date()
    });

    thread.lastActivity = new Date();
    await thread.save();

    res.json(thread);
  } catch (err) {
    res.status(500).json({ message: 'Error posting reply' });
  }
};

// Like reply
export const likeReply = async (req, res) => {
  try {
    const { replyId } = req.params;

    if (!req.user || !req.user._id) {
      return res.status(401).json({ message: 'User not authenticated' });
    }

    const thread = await Thread.findById(req.params.id);

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    const reply = thread.replies.id(replyId);

    if (!reply) {
      return res.status(404).json({ message: 'Reply not found' });
    }

    const userIdString = req.user._id.toString();
    const likeIndex = reply.likes.findIndex(
      id => id.toString() === userIdString
    );

    if (likeIndex > -1) {
      reply.likes.splice(likeIndex, 1);
    } else {
      reply.likes.push(req.user._id);
    }

    await thread.save();

    const updatedThread = await Thread.findById(thread._id)
      .populate('author', 'name email')
      .populate('replies.author', 'name email')
      .lean();

    res.json(updatedThread);
  } catch (err) {
    console.error('❌ Error in likeReply:', err);
    res.status(500).json({
      message: 'Error liking reply',
      error: err.message
    });
  }
};

// Get category stats
export const getCategoryStats = async (req, res) => {
  try {
    const isAdmin = ['admin', 'superadmin'].includes(req.user?.role);
    const matchStage = isAdmin ? {} : { status: 'approved' };

    const stats = await Thread.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: '$category',
          count: { $sum: 1 }
        }
      }
    ]);

    const total = await Thread.countDocuments(matchStage);

    res.json({
      categories: [
        { name: 'All discussions', count: total },
        ...stats.map(s => ({ name: s._id, count: s.count }))
      ]
    });
  } catch (err) {
    res.status(500).json({ message: 'Error fetching categories' });
  }
};

// Delete thread
export const deleteThread = async (req, res) => {
  try {
    const thread = await Thread.findByIdAndDelete(req.params.id);

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    res.json({ message: 'Thread deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Delete failed' });
  }
};


// Pin thread
export const togglePinThread = async (req, res) => {
  try {
    const thread = await Thread.findById(req.params.id);

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    thread.isPinned = !thread.isPinned;
    await thread.save();

    res.json(thread);
  } catch (err) {
    console.error('❌ Error in togglePinThread:', err);
    res.status(500).json({
      message: 'Error pinning thread',
      error: err.message
    });
  }
};

// export const editThread = async (req, res) => {
//   try {
//     const thread = await Thread.findByIdAndUpdate(
//       req.params.id,
//       req.body,
//       { new: true }
//     );

//     if (!thread) {
//       return res.status(404).json({ message: 'Thread not found' });
//     }

//     res.json(thread);
//   } catch (err) {
//     res.status(500).json({ message: 'Edit failed' });
//   }
// };

// Lock thread

export const editThread = async (req, res) => {
  try {
    if (!['admin', 'superadmin'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Admin access only' });
    }

    const thread = await Thread.findByIdAndUpdate(
      req.params.id,
      {
        title: req.body.title,
        content: req.body.content,
        category: req.body.category,
        tags: req.body.tags
      },
      { new: true }
    );

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    res.json(thread);
  } catch (err) {
    res.status(500).json({ message: 'Edit failed' });
  }
};


export const toggleLockThread = async (req, res) => {
  try {
    const thread = await Thread.findById(req.params.id);

    if (!thread) {
      return res.status(404).json({ message: 'Thread not found' });
    }

    thread.isLocked = !thread.isLocked;
    await thread.save();

    res.json(thread);
  } catch (err) {
    console.error('❌ Error in toggleLockThread:', err);
    res.status(500).json({
      message: 'Error locking thread',
      error: err.message
    });
  }
};
