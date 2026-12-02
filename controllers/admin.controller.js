import User from "../models/user.models.js";
import Job from "../models/job.models.js";
import Blog from "../models/blog.models.js";
import Event from "../models/event.models.js";
import Tool from "../models/tool.models.js";
import Resource from "../models/resource.models.js";
import Seminar from "../models/seminar.models.js";
import Gallery from "../models/gallery.models.js";
import Feedback from "../models/feedback.models.js";
import Mentor from "../models/mentor.models.js";
import Thread from "../models/thread.models.js";
import Group from "../models/group.models.js";
import Settings from "../models/settings.model.js";
import JobApplication from "../models/JobApplication.models.js";
import SavedJob from "../models/savedJob.models.js";
import EventRegistration from "../models/EventRegistration.models.js";
import Resume from "../models/resume.models.js";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import fs from "fs";
import path from "path";
import { 
  sendRegistrationEmail, 
  sendApprovalEmail, 
  sendRejectionEmail,
  sendMemberResubmissionEmail,
  sendContentApprovalEmail,
  sendContentRejectionEmail,
  sendContentResubmissionEmail,
  sendTestEmail as sendResendTestEmail
} from "../utils/emailService.js";
import { createUserNotification } from "../utils/createNotification.js";
import {
  validateRequiredComment,
  recordSubmissionHistory,
  signSubmissionResubmitToken,
  resolveUserFrontendUrl,
} from "../utils/submissionReview.js";

const buildResubmitActionPath = (basePath, recordId, ownerId, module) => {
  if (!recordId || !ownerId) return basePath;
  const token = signSubmissionResubmitToken({ recordId, ownerId, module });
  return `${basePath}?resubmitToken=${encodeURIComponent(token)}`;
};


const dashboardStats = async (req, res, next) => {
  try {
    const [
      totalMembers,
      membersPending,
      membersApproved,

      totalJobs,
      jobsPending,
      jobsApproved,

      totalBlogs,
      blogsPending,
      blogsApproved,

      totalEvents,
      eventsPending,
      eventsApproved,

      totalGallery,
      galleryPending,
      galleryApproved,

      totalFeedback,
      feedbackPending,
      feedbackResolved,

      totalGroups,
      groupsPending,
      groupsApproved,

      totalThreads,

      totalSeminars,
      seminarsPending,
      seminarsApproved,

      totalTools,
      toolsPending,
      toolsApproved,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ membershipStatus: { $in: ["pending", "pending_review"] } }),
      User.countDocuments({ membershipStatus: "approved" }),

      Job.countDocuments(),
      Job.countDocuments({ status: "pending" }),
      Job.countDocuments({ status: "approved" }),

      Blog.countDocuments(),
      Blog.countDocuments({ status: "pending" }),
      Blog.countDocuments({ status: "approved" }),

      Event.countDocuments(),
      Event.countDocuments({ status: "pending" }),
      Event.countDocuments({ status: "approved" }),

      Gallery.countDocuments(),
      Gallery.countDocuments({ isApproved: false }),
      Gallery.countDocuments({ isApproved: true }),

      Feedback.countDocuments(),
      Feedback.countDocuments({ status: "pending" }),
      Feedback.countDocuments({ status: "resolved" }),

      Group.countDocuments(),
      Group.countDocuments({ status: "pending" }),
      Group.countDocuments({ status: "approved" }),

      Thread.countDocuments(),

      Seminar.countDocuments(),
      Seminar.countDocuments({ status: "pending" }),
      Seminar.countDocuments({ status: "approved" }),

      Tool.countDocuments(),
      Tool.countDocuments({ status: "pending" }),
      Tool.countDocuments({ status: "approved" }),
    ]);

    /* ======================
       🔥 ACTIVITY LOG
    ====================== */
    const [recentUsers, recentJobs, recentBlogs, recentThreads, recentFeedbacks] =
      await Promise.all([
        User.find().sort({ createdAt: -1 }).limit(3).select("name createdAt"),
        Job.find().sort({ createdAt: -1 }).limit(3).select("title createdAt"),
        Blog.find().sort({ createdAt: -1 }).limit(3).select("title createdAt"),
        Thread.find().sort({ createdAt: -1 }).limit(3).select("title createdAt"),
        Feedback.find().sort({ createdAt: -1 }).limit(3).select("subject createdAt"),
      ]);

    const activities = [
      ...recentUsers.map(u => ({
        title: "New member joined",
        description: u.name,
        time: u.createdAt,
        type: 'user'
      })),
      ...recentJobs.map(j => ({
        title: "New job posted",
        description: j.title,
        time: j.createdAt,
        type: 'job'
      })),
      ...recentBlogs.map(b => ({
        title: "New blog published",
        description: b.title,
        time: b.createdAt,
        type: 'blog'
      })),
      ...recentThreads.map(t => ({
        title: "New forum thread created",
        description: t.title,
        time: t.createdAt,
        type: 'thread'
      })),
      ...recentFeedbacks.map(f => ({
        title: "New feedback received",
        description: f.subject,
        time: f.createdAt,
        type: 'feedback'
      })),
    ].sort((a, b) => new Date(b.time) - new Date(a.time));

    /* ======================
       📈 MEMBERS GROWTH (30 DAYS)
    ====================== */
    const last30Days = new Date();
    last30Days.setDate(last30Days.getDate() - 30);

    const membersGrowth = await User.aggregate([
      {
        $match: { createdAt: { $gte: last30Days } },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          date: "$_id",
          count: 1,
          _id: 0,
        },
      },
    ]);

    res.json({
      stats: {
        members: { total: totalMembers, approved: membersApproved, pending: membersPending },
        jobs: { total: totalJobs, approved: jobsApproved, pending: jobsPending },
        blogs: { total: totalBlogs, approved: blogsApproved, pending: blogsPending },
        events: { total: totalEvents, approved: eventsApproved, pending: eventsPending },
        gallery: { total: totalGallery, approved: galleryApproved, pending: galleryPending },
        feedback: { total: totalFeedback, resolved: feedbackResolved, pending: feedbackPending },
        groups: { total: totalGroups, approved: groupsApproved, pending: groupsPending },
        forums: { total: totalThreads, approved: totalThreads, pending: 0 },
        seminars: { total: totalSeminars, approved: seminarsApproved, pending: seminarsPending },
        tools: { total: totalTools, approved: toolsApproved, pending: toolsPending },
      },
      activities,
      chartData: membersGrowth,
    });
  } catch (err) {
    next(err);
  }
};

const getAdminStats = async (req, res, next) => {
  try {
    const [
      totalMembers,
      membersApproved,
      membersPending,

      totalJobs,
      jobsApproved,
      jobsPending,

      totalBlogs,
      blogsApproved,
      blogsPending,

      totalEvents,
      eventsApproved,
      eventsPending,

      totalGallery,
      galleryApproved,
      galleryPending,

      totalFeedback,
      feedbackResolved,
      feedbackPending,

      totalTools,
      toolsApproved,
      toolsPending,

      totalResources,
      resourcesApproved,
      resourcesPending,

      totalSeminars,
      seminarsApproved,
      seminarsPending,

      totalThreads,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ membershipStatus: "active" }),
      User.countDocuments({ membershipStatus: { $in: ["pending", "pending_review"] } }),

      Job.countDocuments(),
      Job.countDocuments({ status: "approved" }),
      Job.countDocuments({ status: "pending" }),

      Blog.countDocuments(),
      Blog.countDocuments({ status: "published" }),
      Blog.countDocuments({ status: "pending" }),

      Event.countDocuments(),
      Event.countDocuments({ status: "approved" }),
      Event.countDocuments({ status: "pending" }),

      Gallery.countDocuments(),
      Gallery.countDocuments({ isApproved: true }),
      Gallery.countDocuments({ isApproved: false }),

      Feedback.countDocuments(),
      Feedback.countDocuments({ status: "resolved" }),
      Feedback.countDocuments({ status: "pending" }),

      Tool.countDocuments(),
      Tool.countDocuments({ status: "approved" }),
      Tool.countDocuments({ status: "pending" }),

      Resource.countDocuments(),
      Resource.countDocuments({ status: "approved" }),
      Resource.countDocuments({ status: "pending" }),

      Seminar.countDocuments(),
      Seminar.countDocuments({ status: "approved" }),
      Seminar.countDocuments({ status: "pending" }),

      Thread.countDocuments(),
    ]);

    res.json({
      members: { total: totalMembers, approved: membersApproved, pending: membersPending },
      jobs: { total: totalJobs, approved: jobsApproved, pending: jobsPending },
      blogs: { total: totalBlogs, approved: blogsApproved, pending: blogsPending },
      events: { total: totalEvents, approved: eventsApproved, pending: eventsPending },
      gallery: { total: totalGallery, approved: galleryApproved, pending: galleryPending },
      feedback: { total: totalFeedback, resolved: feedbackResolved, pending: feedbackPending },
      tools: { total: totalTools, approved: toolsApproved, pending: toolsPending },
      resources: { total: totalResources, approved: resourcesApproved, pending: resourcesPending },
      seminars: { total: totalSeminars, approved: seminarsApproved, pending: seminarsPending },
      forums: { total: totalThreads, approved: totalThreads, pending: 0 },
    });
  } catch (err) {
    next(err);
  }
};

const getAnalyticsData = async (req, res, next) => {
  try {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const [
      locationStats,
      jobCategoryStats,
      blogCategoryStats,
      feedbackStats,
      memberGrowth,
      contentGrowth
    ] = await Promise.all([
      // 1. Members by Location (top 5)
      User.aggregate([
        { $match: { "profile.location": { $exists: true, $ne: "" } } },
        { $group: { _id: "$profile.location", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 }
      ]),

      // 2. Jobs by Category
      Job.aggregate([
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),

      // 3. Blogs by Category
      Blog.aggregate([
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),

      // 4. Feedback Statuses
      Feedback.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } }
      ]),

      // 5. Member Growth Trend (Last 6 Months)
      User.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: { month: { $month: "$createdAt" }, year: { $year: "$createdAt" } },
            count: { $sum: 1 }
          }
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } }
      ]),

      // 6. Overall Content Growth (Jobs + Blogs Combined)
      Promise.all([
        Job.countDocuments({ createdAt: { $gte: sixMonthsAgo } }),
        Blog.countDocuments({ createdAt: { $gte: sixMonthsAgo } }),
        Event.countDocuments({ createdAt: { $gte: sixMonthsAgo } })
      ])
    ]);

    res.json({
      locations: locationStats,
      categories: {
        jobs: jobCategoryStats,
        blogs: blogCategoryStats
      },
      feedback: feedbackStats,
      trends: {
        members: memberGrowth,
        content: {
          jobs: contentGrowth[0],
          blogs: contentGrowth[1],
          events: contentGrowth[2]
        }
      }
    });
  } catch (err) {
    next(err);
  }
};



// Members
const getMemberById = async (req, res, next) => {
  try {
    const member = await User.findById(req.params.id);
    if (!member) return res.status(404).json({ message: "Member not found" });
    res.json(member);
  } catch (err) {
    next(err);
  }
};

const getAllMembers = async (req, res, next) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 10;
    const search = req.query.search || "";
    const status = req.query.status || "all";
    const category = req.query.category || "all";

    const role = req.query.role || "all";

    // 1. Build Query
    const query = {};

    if (role !== "all") {
      query.role = role;
    }

    if (status !== "all") {
      if (status === "pending") {
        query.membershipStatus = { $in: ["pending", "pending_review"] };
      } else if (status === "pending_review") {
        query.membershipStatus = "pending_review";
      } else if (status === "approved" || status === "active") {
        query.membershipStatus = { $in: ["active", "approved"] };
      } else if (status === "rejected" || status === "inactive") {
        query.membershipStatus = { $in: ["inactive", "rejected"] };
      } else if (status === "resubmission_requested") {
        query.membershipStatus = "resubmission_requested";
      }
    }

    if (category !== "all") {
      query["profile.category"] = category;
    }

    if (search) {
      const searchRegex = new RegExp(search, "i");
      query.$or = [
        { name: searchRegex },
        { email: searchRegex },
        { memberId: searchRegex }
      ];
    }

    // 2. Execute queries concurrently
    const skip = (page - 1) * limit;
    const skipStats = limit > 100;

    const queryPromise = User.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select("name email role memberId membershipStatus profile createdAt adminComment rejectionReason resubmissionCount reviewedAt resubmittedAt submissionHistory")
      .lean();

    const countPromise = User.countDocuments(query);

    let members, totalFiltered;
    let total = 0, pending = 0, approved = 0, rejected = 0, resubmissionRequested = 0;

    if (skipStats) {
      [members, totalFiltered] = await Promise.all([queryPromise, countPromise]);
    } else {
      const statsPromise = Promise.all([
        User.countDocuments(),
        User.countDocuments({ membershipStatus: { $in: ["pending", "pending_review"] } }),
        User.countDocuments({ membershipStatus: { $in: ["active", "approved"] } }),
        User.countDocuments({ membershipStatus: { $in: ["inactive", "rejected"] } }),
        User.countDocuments({ membershipStatus: "resubmission_requested" })
      ]);
      const [membersResult, totalFilteredResult, statsResult] = await Promise.all([
        queryPromise,
        countPromise,
        statsPromise
      ]);
      members = membersResult;
      totalFiltered = totalFilteredResult;
      [total, pending, approved, rejected, resubmissionRequested] = statsResult;
    }

    // 3. Return response in paginated format
    res.json({
      members,
      pagination: {
        totalFiltered,
        page,
        limit,
        pages: Math.ceil(totalFiltered / limit)
      },
      stats: {
        total,
        pending,
        approved,
        rejected,
        resubmissionRequested
      }
    });
  } catch (err) {
    next(err);
  }
};

const pendingMembers = async (req, res, next) => {
  try {
    const members = await User.find({ membershipStatus: { $in: ["pending", "pending_review"] } });
    res.json(members);
  } catch (err) {
    next(err);
  }
};

 const approveMember = async (req, res, next) => {
  try {
    const { id } = req.params;
    const member = await User.findById(id).select('-password');

    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    if (member.membershipStatus === 'resubmission_requested') {
      return res.status(400).json({ message: 'Cannot approve while awaiting member resubmission.' });
    }

    member.membershipStatus = 'active';
    recordSubmissionHistory(member, {
      action: 'approved',
      status: 'active',
      comment: req.body?.comment || 'Membership approved by admin',
      user: req.user,
    });
    await member.save({ validateBeforeSave: false });

    // Send approval email
    try {
      await sendApprovalEmail(member.email, member.name);
      console.log('✅ Approval email sent to:', member.email);
    } catch (emailError) {
      console.error('❌ Failed to send approval email:', emailError);
    }

    res.json(member);

  } catch (err) {
    console.error('Error approving member:', err);
    next(err);
  }
};

// ---------------------------------------
// REJECT MEMBER (with email notification)
// ---------------------------------------
const rejectMember = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason, comment } = req.body || {};
    const finalReason = reason || comment || '';

    const member = await User.findById(id).select('-password');
    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    member.membershipStatus = 'inactive';
    member.rejectionReason = finalReason;
    recordSubmissionHistory(member, {
      action: 'rejected',
      status: 'rejected',
      comment: finalReason || 'Membership rejected by admin',
      user: req.user,
    });
    await member.save({ validateBeforeSave: false });

    // Send rejection email with reason
    try {
      await sendRejectionEmail(member.email, member.name, finalReason);
      console.log('✅ Rejection email sent to:', member.email);
    } catch (emailError) {
      console.error('❌ Failed to send rejection email:', emailError);
    }

    res.json(member);

  } catch (err) {
    console.error('Error rejecting member:', err);
    next(err);
  }
};

// ---------------------------------------
// REQUEST RESUBMISSION FOR MEMBER
// ---------------------------------------
const resubmitMember = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const member = await User.findById(id).select('-password');
    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    if (!['pending', 'pending_review'].includes(member.membershipStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when member status is "${member.membershipStatus}"`
      });
    }

    const initialSnap = {
      name: member.name,
      email: member.email,
      phone: member.profile?.phone || '',
      location: member.profile?.location || '',
      category: member.profile?.category || '',
      headline: member.profile?.headline || '',
      company: member.profile?.company || '',
      position: member.profile?.position || '',
    };

    member.membershipStatus = 'resubmission_requested';
    recordSubmissionHistory(member, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: initialSnap,
    });
    await member.save({ validateBeforeSave: false });

    const resubmitToken = jwt.sign(
      { id: member._id, purpose: 'member_resubmit' },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    const frontendUrl = resolveUserFrontendUrl(req);
    const resubmitUrl = `${frontendUrl}/register?resubmitToken=${encodeURIComponent(resubmitToken)}`;

    try {
      await sendMemberResubmissionEmail(member.email, member.name, comment, resubmitUrl);
      await createUserNotification({
        userId: member._id,
        type: 'resubmission_requested',
        title: 'Membership Resubmission Requested',
        message: `Admin requested corrections on your membership application: "${comment}"`,
        relatedId: member._id,
        relatedModel: 'User',
        priority: 'high',
        metadata: { adminComment: comment, link: `/register?resubmitToken=${resubmitToken}` }
      });
    } catch (notifyErr) {
      console.warn('⚠️ Member resubmission notify warning:', notifyErr.message);
    }

    res.json(member);
  } catch (err) {
    console.error('Error requesting member resubmission:', err);
    next(err);
  }
};

// ---------------------------------------
// REACTIVATE MEMBER
// ---------------------------------------
const reactivateMember = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid member ID' });
    }

    const member = await User.findById(id);
    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    if (member.role === 'superadmin') {
      return res.status(400).json({ message: 'Cannot modify superadmin account status' });
    }

    member.membershipStatus = 'active';
    member.rejectionReason = '';
    await member.save();

    res.json({ message: 'Member reactivated successfully', member });
  } catch (err) {
    console.error('Error reactivating member:', err);
    next(err);
  }
};

// ---------------------------------------
// DELETE MEMBER
// ---------------------------------------
const deleteMember = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid member ID' });
    }

    if (req.user && req.user._id && req.user._id.toString() === id) {
      return res.status(400).json({ message: 'You cannot delete your own account' });
    }

    const member = await User.findById(id);
    if (!member) {
      return res.status(404).json({ message: 'Member not found' });
    }

    if (member.role === 'superadmin') {
      return res.status(400).json({ message: 'Cannot delete superadmin accounts' });
    }

    await User.findByIdAndDelete(id);

    res.json({ message: 'Member deleted successfully' });
  } catch (err) {
    console.error('Error deleting member:', err);
    next(err);
  }
};


// Jobs
const getAllJobs = async (req, res, next) => {
  try {
    const jobs = await Job.find()
      .populate("postedBy", "name email phone profile memberId role")
      .sort({ createdAt: -1 });
    res.json(jobs);
  } catch (err) {
    next(err);
  }
};

const getJobById = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id).populate("postedBy", "name email phone profile memberId role");
    if (!job) return res.status(404).json({ message: "Job not found" });
    res.json(job);
  } catch (err) {
    next(err);
  }
};

const pendingJobs = async (req, res, next) => {
  try {
    const jobs = await Job.find({ status: "pending" }).populate("postedBy", "name email phone profile memberId role");
    res.json(jobs);
  } catch (err) {
    next(err);
  }
};

const approveJob = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id).populate("postedBy", "name email phone profile memberId role");
    if (!job) return res.status(404).json({ message: "Job not found" });

    if (job.status === "resubmission_requested") {
      return res.status(400).json({ message: "Cannot approve while awaiting user resubmission." });
    }

    job.status = "approved";
    recordSubmissionHistory(job, {
      action: "approved",
      status: "approved",
      comment: req.body?.comment || "Job posting approved by admin",
      user: req.user,
    });
    await job.save();

    // Send approval email
    try {
      if (job.postedBy && job.postedBy.email) {
        await sendContentApprovalEmail(job.postedBy.email, job.postedBy.name, 'Job Posting', job.title);
        await createUserNotification({
          userId: job.postedBy._id,
          type: 'success',
          title: 'Job Approved',
          message: `Your job posting "${job.title}" has been approved and is now live.`,
          relatedId: job._id,
          relatedModel: 'Job'
        });
      }
    } catch (err) {
      console.error("Error sending job approval email:", err);
    }

    res.json(job);
  } catch (err) {
    next(err);
  }
};

const rejectJob = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id).populate("postedBy", "name email phone profile memberId role");
    if (!job) return res.status(404).json({ message: "Job not found" });

    const reason = req.body?.reason || req.body?.comment || "";
    job.status = "rejected";
    if (reason) job.rejectionReason = reason;
    recordSubmissionHistory(job, {
      action: "rejected",
      status: "rejected",
      comment: reason || "Job posting rejected by admin",
      user: req.user,
    });
    await job.save();

    // Send rejection email
    try {
      if (job.postedBy && job.postedBy.email) {
        await sendContentRejectionEmail(job.postedBy.email, job.postedBy.name, 'Job Posting', job.title, reason);
        await createUserNotification({
          userId: job.postedBy._id,
          type: 'error',
          title: 'Job Rejected',
          message: `Your job posting "${job.title}" was rejected.${reason ? ` Reason: ${reason}` : ''}`,
          relatedId: job._id,
          relatedModel: 'Job'
        });
      }
    } catch (err) {
      console.error("Error sending job rejection email:", err);
    }

    res.json(job);
  } catch (err) {
    next(err);
  }
};

const resubmitJob = async (req, res, next) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const job = await Job.findById(req.params.id).populate("postedBy", "name email phone profile memberId role");
    if (!job) return res.status(404).json({ message: "Job not found" });

    if (job.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when job status is "${job.status}"`
      });
    }

    job.status = "resubmission_requested";
    recordSubmissionHistory(job, {
      action: "resubmission_requested",
      status: "resubmission_requested",
      comment,
      user: req.user,
      initialSnapshot: {
        title: job.title,
        company: job.company,
        location: job.location,
        type: job.type,
        description: job.description,
      },
    });
    await job.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const jobEditPath = buildResubmitActionPath("/dashboard/Jobs", job._id, job.postedBy?._id, "job");
    try {
      if (job.postedBy && job.postedBy.email) {
        await sendContentResubmissionEmail(
          job.postedBy.email,
          job.postedBy.name,
          "Job Posting",
          job.title,
          comment,
          `${frontendUrl}${jobEditPath}`
        );
        await createUserNotification({
          userId: job.postedBy._id,
          type: "resubmission_requested",
          title: "Job Resubmission Requested",
          message: `Admin requested changes on job "${job.title}": "${comment}"`,
          relatedId: job._id,
          relatedModel: "Job",
          priority: "high",
          metadata: { adminComment: comment, link: jobEditPath }
        });
      }
    } catch (err) {
      console.error("Error sending job resubmission notification:", err);
    }

    res.json(job);
  } catch (err) {
    next(err);
  }
};

const deleteJob = async (req, res, next) => {
  try {
    const job = await Job.findByIdAndDelete(req.params.id);
    if (!job) {
      return res.status(404).json({ message: "Job not found" });
    }

    // Clean up related applications and saved jobs
    await Promise.all([
      JobApplication.deleteMany({ job: req.params.id }),
      SavedJob.deleteMany({ job: req.params.id }),
    ]);

    res.json({ message: "Job deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// Job Applications
const getJobApplications = async (req, res, next) => {
  try {
    const applications = await JobApplication.find()
      .populate("user", "name email profile")
      .populate("job", "title company location category")
      .populate("resume", "title originalName size")
      .sort({ createdAt: -1 });

    const token = req.headers.authorization
      ? req.headers.authorization.split(' ')[1]
      : (req.query?.token || '');
    const protocol = req.protocol;
    const host = req.get('host');

    const sanitized = applications.map(app => {
      const appObj = app.toObject();
      if (appObj.resume) {
        // Safe stream URL instead of internal server filesystem path
        appObj.resume.filePath = `api/admin/resumes/${appObj.resume._id}/file${token ? `?token=${encodeURIComponent(token)}` : ''}`;
        appObj.resume.fileUrl = `${protocol}://${host}/api/admin/resumes/${appObj.resume._id}/file${token ? `?token=${encodeURIComponent(token)}` : ''}`;
      }
      return appObj;
    });

    res.json(sanitized);
  } catch (err) {
    next(err);
  }
};

const updateJobApplicationStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["pending", "reviewed", "accepted", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const application = await JobApplication.findByIdAndUpdate(
      id,
      { status },
      { new: true }
    )
      .populate("user", "name email profile")
      .populate("job", "title company location category")
      .populate("resume", "title filePath originalName size");

    if (!application) {
      return res.status(404).json({ message: "Job application not found" });
    }

    res.json(application);
  } catch (err) {
    next(err);
  }
};

// Blogs
const getAllBlogs = async (req, res, next) => {
  try {
    const blogs = await Blog.find()
      .populate("author", "name email")
      .sort({ createdAt: -1 });
    res.json(blogs);
  } catch (err) {
    next(err);
  }
};

const getBlogById = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id).populate("author", "name email");
    if (!blog) return res.status(404).json({ message: "Blog not found" });
    res.json(blog);
  } catch (err) {
    next(err);
  }
};

const pendingBlogs = async (req, res, next) => {
  try {
    const blogs = await Blog.find({ status: "pending" }).populate("author", "name email");
    res.json(blogs);
  } catch (err) {
    next(err);
  }
};

const approveBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id).populate("author", "name email");
    if (!blog) return res.status(404).json({ message: "Blog not found" });

    if (blog.status === "resubmission_requested") {
      return res.status(400).json({ message: "Cannot approve while awaiting author resubmission." });
    }

    blog.status = "published";
    recordSubmissionHistory(blog, {
      action: "approved",
      status: "published",
      comment: req.body?.comment || "Blog article approved and published",
      user: req.user,
    });
    await blog.save();

    // Send approval email
    try {
      if (blog.author && blog.author.email) {
        await sendContentApprovalEmail(blog.author.email, blog.author.name, 'Blog Post', blog.title);
        await createUserNotification({
          userId: blog.author._id,
          type: 'success',
          title: 'Blog Approved',
          message: `Your blog article "${blog.title}" has been approved and published.`,
          relatedId: blog._id,
          relatedModel: 'Blog'
        });
      }
    } catch (err) {
      console.error("Error sending blog approval email:", err);
    }

    res.json(blog);
  } catch (err) {
    next(err);
  }
};

const rejectBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id).populate("author", "name email");
    if (!blog) return res.status(404).json({ message: "Blog not found" });

    const reason = req.body?.reason || req.body?.comment || "";
    blog.status = "rejected";
    if (reason) blog.rejectionReason = reason;
    recordSubmissionHistory(blog, {
      action: "rejected",
      status: "rejected",
      comment: reason || "Blog article rejected by admin",
      user: req.user,
    });
    await blog.save();

    // Send rejection email
    try {
      if (blog.author && blog.author.email) {
        await sendContentRejectionEmail(blog.author.email, blog.author.name, 'Blog Post', blog.title, reason);
        await createUserNotification({
          userId: blog.author._id,
          type: 'error',
          title: 'Blog Rejected',
          message: `Your blog article "${blog.title}" was rejected.${reason ? ` Reason: ${reason}` : ''}`,
          relatedId: blog._id,
          relatedModel: 'Blog'
        });
      }
    } catch (err) {
      console.error("Error sending blog rejection email:", err);
    }

    res.json(blog);
  } catch (err) {
    next(err);
  }
};

const resubmitBlog = async (req, res, next) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const blog = await Blog.findById(req.params.id).populate("author", "name email");
    if (!blog) return res.status(404).json({ message: "Blog not found" });

    if (blog.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when blog status is "${blog.status}"`
      });
    }

    blog.status = "resubmission_requested";
    recordSubmissionHistory(blog, {
      action: "resubmission_requested",
      status: "resubmission_requested",
      comment,
      user: req.user,
      initialSnapshot: {
        title: blog.title,
        category: blog.category,
        excerpt: blog.excerpt || "",
      },
    });
    await blog.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const blogEditPath = buildResubmitActionPath("/dashboard/blogs", blog._id, blog.author?._id, "blog");
    try {
      if (blog.author && blog.author.email) {
        await sendContentResubmissionEmail(
          blog.author.email,
          blog.author.name,
          "Blog Article",
          blog.title,
          comment,
          `${frontendUrl}${blogEditPath}`
        );
        await createUserNotification({
          userId: blog.author._id,
          type: "resubmission_requested",
          title: "Blog Resubmission Requested",
          message: `Admin requested corrections on "${blog.title}": "${comment}"`,
          relatedId: blog._id,
          relatedModel: "Blog",
          priority: "high",
          metadata: { adminComment: comment, link: blogEditPath }
        });
      }
    } catch (err) {
      console.error("Error sending blog resubmission notification:", err);
    }

    res.json(blog);
  } catch (err) {
    next(err);
  }
};

const deleteBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findByIdAndDelete(req.params.id);
    if (!blog) {
      return res.status(404).json({ message: "Blog not found" });
    }
    res.json({ message: "Blog deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// Events
const getAllEvents = async (req, res, next) => {
  try {
    const events = await Event.find()
      .populate("organizer", "name email")
      .sort({ startDate: 1 });
    res.json(events);
  } catch (err) {
    next(err);
  }
};

const getEventById = async (req, res, next) => {
  try {
    const event = await Event.findById(req.params.id)
      .populate("organizer", "name email")
      .populate("registeredUsers", "name email profile")
      .populate("pendingAttendees", "name email profile");
    if (!event) return res.status(404).json({ message: "Event not found" });
    res.json(event);
  } catch (err) {
    next(err);
  }
};

const pendingEvents = async (req, res, next) => {
  try {
    const events = await Event.find({ status: "pending" }).populate("organizer", "name email");
    res.json(events);
  } catch (err) {
    next(err);
  }
};

const approveEvent = async (req, res, next) => {
  try {
    const ev = await Event.findById(req.params.id).populate("organizer", "name email");
    if (!ev) return res.status(404).json({ message: "Event not found" });

    if (ev.status === "resubmission_requested") {
      return res.status(400).json({ message: "Cannot approve while awaiting organizer resubmission." });
    }

    ev.status = "approved";
    recordSubmissionHistory(ev, {
      action: "approved",
      status: "approved",
      comment: req.body?.comment || "Event approved by admin",
      user: req.user,
    });
    await ev.save();

    try {
      if (ev.organizer && ev.organizer.email) {
        await sendContentApprovalEmail(ev.organizer.email, ev.organizer.name, "Event", ev.title);
        await createUserNotification({
          userId: ev.organizer._id,
          type: "success",
          title: "Event Approved",
          message: `Your event "${ev.title}" has been approved and is now live.`,
          relatedId: ev._id,
          relatedModel: "Event"
        });
      }
    } catch (e) {
      console.warn("Event approval notify warning:", e.message);
    }

    res.json(ev);
  } catch (err) {
    next(err);
  }
};

const rejectEvent = async (req, res, next) => {
  try {
    const ev = await Event.findById(req.params.id).populate("organizer", "name email");
    if (!ev) return res.status(404).json({ message: "Event not found" });

    const reason = req.body?.reason || req.body?.comment || "";
    ev.status = "cancelled";
    if (reason) ev.rejectionReason = reason;
    recordSubmissionHistory(ev, {
      action: "rejected",
      status: "rejected",
      comment: reason || "Event rejected by admin",
      user: req.user,
    });
    await ev.save();

    try {
      if (ev.organizer && ev.organizer.email) {
        await sendContentRejectionEmail(ev.organizer.email, ev.organizer.name, "Event", ev.title, reason);
        await createUserNotification({
          userId: ev.organizer._id,
          type: "error",
          title: "Event Rejected",
          message: `Your event "${ev.title}" was rejected.${reason ? ` Reason: ${reason}` : ""}`,
          relatedId: ev._id,
          relatedModel: "Event"
        });
      }
    } catch (e) {
      console.warn("Event rejection notify warning:", e.message);
    }

    res.json(ev);
  } catch (err) {
    next(err);
  }
};

const resubmitEvent = async (req, res, next) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const ev = await Event.findById(req.params.id).populate("organizer", "name email");
    if (!ev) return res.status(404).json({ message: "Event not found" });

    if (ev.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when event status is "${ev.status}"`
      });
    }

    ev.status = "resubmission_requested";
    recordSubmissionHistory(ev, {
      action: "resubmission_requested",
      status: "resubmission_requested",
      comment,
      user: req.user,
      initialSnapshot: {
        title: ev.title,
        venue: ev.venue,
        eventType: ev.eventType,
        startDate: ev.startDate,
        endDate: ev.endDate,
      },
    });
    await ev.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const eventEditPath = buildResubmitActionPath("/dashboard/events", ev._id, ev.organizer?._id, "event");
    try {
      if (ev.organizer && ev.organizer.email) {
        await sendContentResubmissionEmail(
          ev.organizer.email,
          ev.organizer.name,
          "Event",
          ev.title,
          comment,
          `${frontendUrl}${eventEditPath}`
        );
        await createUserNotification({
          userId: ev.organizer._id,
          type: "resubmission_requested",
          title: "Event Resubmission Requested",
          message: `Admin requested changes on event "${ev.title}": "${comment}"`,
          relatedId: ev._id,
          relatedModel: "Event",
          priority: "high",
          metadata: { adminComment: comment, link: eventEditPath }
        });
      }
    } catch (e) {
      console.warn("Event resubmission notify warning:", e.message);
    }

    res.json(ev);
  } catch (err) {
    next(err);
  }
};

const deleteEvent = async (req, res, next) => {
  try {
    const ev = await Event.findByIdAndDelete(req.params.id);
    if (!ev) {
      return res.status(404).json({ message: "Event not found" });
    }
    await EventRegistration.deleteMany({ event: req.params.id });
    res.json({ message: "Event deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// =====================
// GALLERY MANAGEMENT
// =====================
const getAllGallery = async (req, res, next) => {
  try {
    const { category, search, status, page = 1, limit = 20 } = req.query;
    const query = {};

    if (category && category !== 'All photos') {
      if (category === 'Good Wishes & Testimonials') {
        query.category = { $in: ['Good Wishes', 'Testimonials'] };
      } else if (category.includes(',')) {
        query.category = {
          $in: category.split(',').map((c) => c.trim()).filter(Boolean),
        };
      } else {
        query.category = category;
      }
    }

    if (status === 'approved') {
      query.isApproved = true;
    } else if (status === 'pending') {
      query.isApproved = false;
      query.status = { $nin: ['resubmission_requested', 'rejected'] };
    } else if (status === 'resubmission_requested') {
      query.status = 'resubmission_requested';
    } else if (status === 'rejected') {
      query.status = 'rejected';
    }

    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [items, total] = await Promise.all([
      Gallery.find(query)
        .populate('uploadedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Gallery.countDocuments(query)
    ]);

    res.json({
      items,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    next(err);
  }
};

const pendingGallery = async (req, res, next) => {
  try {
    const items = await Gallery.find({ isApproved: false })
      .populate('uploadedBy', 'name email')
      .sort({ createdAt: -1 });
    res.json(items);
  } catch (err) {
    next(err);
  }
};

const approveGallery = async (req, res, next) => {
  try {
    const item = await Gallery.findById(req.params.id).populate('uploadedBy', 'name email');
    if (!item) return res.status(404).json({ message: "Gallery item not found" });

    item.isApproved = true;
    item.status = 'approved';
    recordSubmissionHistory(item, {
      action: 'approved',
      status: 'approved',
      comment: req.body?.comment || 'Gallery item approved by admin',
      user: req.user,
    });
    await item.save({ validateBeforeSave: false });

    // Send approval email & notification
    try {
      if (item.uploadedBy && item.uploadedBy.email) {
        await sendContentApprovalEmail(item.uploadedBy.email, item.uploadedBy.name, 'Gallery Item', item.title);
        await createUserNotification({
          userId: item.uploadedBy._id,
          type: 'success',
          title: 'Gallery Item Approved',
          message: `Your gallery item "${item.title}" has been approved.`,
          relatedId: item._id,
          relatedModel: 'Gallery',
        });
      }
    } catch (err) {
      console.error("Error sending gallery approval email:", err);
    }

    res.json(item);
  } catch (err) {
    next(err);
  }
};

const resubmitGallery = async (req, res, next) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const item = await Gallery.findById(req.params.id).populate('uploadedBy', 'name email');
    if (!item) return res.status(404).json({ message: "Gallery item not found" });

    const currentStatus = item.status || (item.isApproved ? 'approved' : 'pending');
    if (currentStatus !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when gallery item status is "${currentStatus}"`,
      });
    }

    item.isApproved = false;
    item.status = 'resubmission_requested';
    recordSubmissionHistory(item, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: {
        title: item.title,
        description: item.description,
        category: item.category,
        eventDate: item.eventDate,
      },
    });
    await item.save({ validateBeforeSave: false });

    const frontendUrl = resolveUserFrontendUrl(req);
    const galleryEditPath = buildResubmitActionPath("/dashboard/gallery", item._id, item.uploadedBy?._id, "gallery");
    try {
      if (item.uploadedBy && item.uploadedBy.email) {
        await sendContentResubmissionEmail(
          item.uploadedBy.email,
          item.uploadedBy.name,
          'Gallery Item',
          item.title,
          comment,
          `${frontendUrl}${galleryEditPath}`
        );
        await createUserNotification({
          userId: item.uploadedBy._id,
          type: 'resubmission_requested',
          title: 'Gallery Item Resubmission Requested',
          message: `Admin requested changes on gallery item "${item.title}": "${comment}"`,
          relatedId: item._id,
          relatedModel: 'Gallery',
          priority: 'high',
          metadata: { adminComment: comment, link: galleryEditPath },
        });
      }
    } catch (err) {
      console.error("Error sending gallery resubmission notification:", err);
    }

    res.json({
      success: true,
      message: 'Resubmission requested with admin comments',
      item,
    });
  } catch (err) {
    next(err);
  }
};

const rejectGallery = async (req, res, next) => {
  try {
    const item = await Gallery.findByIdAndDelete(req.params.id).populate('uploadedBy', 'name email');
    if (!item) return res.status(404).json({ message: "Gallery item not found" });

    // Send rejection email
    try {
      if (item.uploadedBy && item.uploadedBy.email) {
        await sendContentRejectionEmail(item.uploadedBy.email, item.uploadedBy.name, 'Gallery Item', item.title);
      }
    } catch (err) {
      console.error("Error sending gallery rejection email:", err);
    }

    res.json({ message: "Gallery item rejected and deleted" });
  } catch (err) {
    next(err);
  }
};

const deleteGallery = async (req, res, next) => {
  try {
    const item = await Gallery.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ message: "Gallery item not found" });
    res.json({ message: "Gallery item deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// =====================
// FEEDBACK MANAGEMENT
// =====================
const getAllFeedback = async (req, res, next) => {
  try {
    const { status, category, page = 1, limit = 20 } = req.query;
    const query = {};

    if (status) {
      query.status = status;
    }

    if (category) {
      query.category = category;
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [feedbacks, total] = await Promise.all([
      Feedback.find(query)
        .populate('user', 'name email')
        .populate('adminResponse.respondedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Feedback.countDocuments(query)
    ]);

    res.json({
      feedbacks,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    next(err);
  }
};

const getFeedbackById = async (req, res, next) => {
  try {
    const feedback = await Feedback.findById(req.params.id)
      .populate('user', 'name email profile')
      .populate('adminResponse.respondedBy', 'name email');

    if (!feedback) return res.status(404).json({ message: "Feedback not found" });
    res.json(feedback);
  } catch (err) {
    next(err);
  }
};

const pendingFeedback = async (req, res, next) => {
  try {
    const feedbacks = await Feedback.find({ status: 'pending' })
      .populate('user', 'name email')
      .sort({ createdAt: -1 });
    res.json(feedbacks);
  } catch (err) {
    next(err);
  }
};

const updateFeedbackStatus = async (req, res, next) => {
  try {
    const { status, response } = req.body;

    const updateData = { status };

    if (response) {
      updateData.adminResponse = {
        message: response,
        respondedBy: req.user._id,
        respondedAt: new Date()
      };
    }

    const feedback = await Feedback.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: false }
    )
      .populate('user', 'name email')
      .populate('adminResponse.respondedBy', 'name email');

    if (!feedback) return res.status(404).json({ message: "Feedback not found" });
    res.json(feedback);
  } catch (err) {
    next(err);
  }
};

const deleteFeedback = async (req, res, next) => {
  try {
    const feedback = await Feedback.findByIdAndDelete(req.params.id);
    if (!feedback) return res.status(404).json({ message: "Feedback not found" });
    res.json({ message: "Feedback deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// =====================
// TOOLS MANAGEMENT
// =====================
const getAllTools = async (req, res, next) => {
  try {
    const { category, search, page = 1, limit = 20 } = req.query;
    const query = {};

    if (category && category !== 'All tools') {
      query.category = category;
    }

    if (search) {
      query.$text = { $search: search };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [tools, total] = await Promise.all([
      Tool.find(query)
        .populate('addedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Tool.countDocuments(query)
    ]);

    res.json({
      tools,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    next(err);
  }
};

const getToolById = async (req, res, next) => {
  try {
    const tool = await Tool.findById(req.params.id).populate('addedBy', 'name email');
    if (!tool) return res.status(404).json({ message: "Tool not found" });
    res.json(tool);
  } catch (err) {
    next(err);
  }
};

const deleteTool = async (req, res, next) => {
  try {
    const tool = await Tool.findByIdAndDelete(req.params.id);
    if (!tool) return res.status(404).json({ message: "Tool not found" });
    res.json({ message: "Tool deleted successfully" });
  } catch (err) {
    next(err);
  }
};


// =====================
// RESOURCES (KNOWLEDGE HUB) MANAGEMENT
// =====================

/**
 * Get all resources (Public/User view)
 */
export const getAllResources = async (req, res, next) => {
  try {
    const { category, search, page = 1, limit = 20 } = req.query;
    const query = { status: 'approved' }; // Only show approved resources to public

    if (category && category !== 'All resources') {
      query.category = category;
    }

    if (search) {
      query.$text = { $search: search };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [resources, total] = await Promise.all([
      Resource.find(query)
        .populate('submittedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Resource.countDocuments(query)
    ]);

    res.json({
      resources,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Get resource by ID
 */
export const getResourceById = async (req, res, next) => {
  try {
    const resource = await Resource.findById(req.params.id)
      .populate('submittedBy', 'name email');
    
    if (!resource) {
      return res.status(404).json({ 
        success: false,
        message: "Resource not found" 
      });
    }
    
    res.json({
      success: true,
      resource
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Delete resource
 */
export const deleteResource = async (req, res, next) => {
  try {
    const resource = await Resource.findById(req.params.id);
    
    if (!resource) {
      return res.status(404).json({ 
        success: false,
        message: "Resource not found" 
      });
    }

    // Delete local file
    if (resource.filePath && fs.existsSync(resource.filePath)) {
      try {
        fs.unlinkSync(resource.filePath);
      } catch (err) {
        console.error("Failed to delete local file:", err);
      }
    }

    /* WASABI LOGIC COMMENTED OUT
    if (resource.wasabiKey) {
       await deleteFilesFromS3(resource.wasabiKey);
    }
    */

    await resource.deleteOne();
    
    res.json({ 
      success: true,
      message: "Resource deleted successfully" 
    });
  } catch (err) {
    next(err);
  }
};

// ======================================================
// ================= ADMIN CONTROLLERS ==================
// ======================================================

/**
 * ADMIN: Get all resources (with status, category, search)
 */
export const adminGetAllResources = async (req, res) => {
  try {
    const {
      status,
      category,
      search,
      page = 1,
      limit = 10
    } = req.query;

    const query = {};

    if (status && status !== 'all') {
      query.status = status;
    }

    if (category && category !== 'all' && category !== 'All resources') {
      const escapedCat = category.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.category = { $regex: new RegExp(`^${escapedCat}$`, 'i') };
    }

    const { subcategory } = req.query;
    if (subcategory && subcategory !== 'all') {
      const escapedSub = subcategory.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.subcategory = { $regex: new RegExp(`^${escapedSub}$`, 'i') };
    }

    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { tags: { $regex: search, $options: 'i' } },
        { author: { $regex: search, $options: 'i' } },
        { originalFileName: { $regex: search, $options: 'i' } }
      ];
    }

    const numLimit = Math.max(1, Number(limit) || 12);
    const numPage = Math.max(1, Number(page) || 1);
    const skip = (numPage - 1) * numLimit;

    const [resources, total] = await Promise.all([
      Resource.find(query)
        .populate('submittedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(numLimit),
      Resource.countDocuments(query)
    ]);

    res.json({
      success: true,
      resources,
      pagination: {
        total,
        page: numPage,
        limit: numLimit,
        pages: Math.ceil(total / numLimit) || 1
      }
    });
  } catch (error) {
    console.error('Admin Get All Resources Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch admin resources',
      message: error.message
    });
  }
};

/**
 * ADMIN: Resource stats (dashboard cards)
 */
export const adminGetStats = async (req, res) => {
  try {
    const [total, pending, approved, rejected, resubmissionRequested, categories] = await Promise.all([
      Resource.countDocuments(),
      Resource.countDocuments({ status: 'pending' }),
      Resource.countDocuments({ status: 'approved' }),
      Resource.countDocuments({ status: 'rejected' }),
      Resource.countDocuments({ status: 'resubmission_requested' }),
      Resource.aggregate([
        {
          $group: {
            _id: '$category',
            count: { $sum: 1 },
          },
        },
        {
          $sort: { count: -1 },
        },
      ]),
    ]);

    res.json({
      success: true,
      stats: {
        total,
        pending,
        approved,
        rejected,
        resubmissionRequested,
      },
      categories: [
        { name: 'All resources', count: total },
        ...categories.map((cat) => ({
          name: cat._id || 'Uncategorized',
          count: cat.count,
        })),
      ],
    });

  } catch (error) {
    console.error('Admin Get Stats Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch stats',
      message: error.message
    });
  }
};

/**
 * ADMIN: Get category statistics
 * This endpoint provides counts per category for the filter dropdown
 */
export const adminGetCategoryStats = async (req, res) => {
  try {
    // Get count per category using aggregation
    const categories = await Resource.aggregate([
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

    // Get total count for "All resources" option
    const totalCount = await Resource.countDocuments();

    // Format response with "All resources" option first
    const formattedCategories = [
      { name: 'All resources', count: totalCount },
      ...categories.map(cat => ({
        name: cat._id,
        count: cat.count
      }))
    ];

    res.json({
      success: true,
      categories: formattedCategories
    });
  } catch (error) {
    console.error('Admin Get Category Stats Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch category stats',
      message: error.message
    });
  }
};

/**
 * ADMIN: Approve resource
 */
export const approveResource = async (req, res) => {
  try {
    const resource = await Resource.findById(req.params.id).populate('submittedBy', 'name email');

    if (!resource) {
      return res.status(404).json({ 
        success: false,
        error: 'Resource not found' 
      });
    }

    resource.status = 'approved';
    resource.rejectionReason = null;
    recordSubmissionHistory(resource, {
      action: 'approved',
      status: 'approved',
      comment: req.body?.comment || 'Resource approved by admin',
      user: req.user,
    });
    await resource.save();

    try {
      if (resource.submittedBy && resource.submittedBy.email) {
        await sendContentApprovalEmail(resource.submittedBy.email, resource.submittedBy.name, 'Knowledge Hub Resource', resource.title);
        await createUserNotification({
          userId: resource.submittedBy._id,
          type: 'success',
          title: 'Resource Approved',
          message: `Your Knowledge Hub resource "${resource.title}" has been approved.`,
          relatedId: resource._id,
          relatedModel: 'Resource',
        });
      }
    } catch (notifyErr) {
      console.warn('Approve resource notify warning:', notifyErr.message);
    }

    res.json({
      success: true,
      message: 'Resource approved successfully',
      resource
    });
  } catch (error) {
    console.error('Approve Resource Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to approve resource',
      message: error.message
    });
  }
};

/**
 * ADMIN: Reject resource
 */
export const rejectResource = async (req, res) => {
  try {
    const { reason, comment } = req.body || {};
    const finalReason = reason || comment || 'Rejected by admin';

    const resource = await Resource.findById(req.params.id).populate('submittedBy', 'name email');

    if (!resource) {
      return res.status(404).json({ 
        success: false,
        error: 'Resource not found' 
      });
    }

    resource.status = 'rejected';
    resource.rejectionReason = finalReason;
    recordSubmissionHistory(resource, {
      action: 'rejected',
      status: 'rejected',
      comment: finalReason,
      user: req.user,
    });
    await resource.save();

    try {
      if (resource.submittedBy && resource.submittedBy.email) {
        await sendContentRejectionEmail(resource.submittedBy.email, resource.submittedBy.name, 'Knowledge Hub Resource', resource.title, finalReason);
        await createUserNotification({
          userId: resource.submittedBy._id,
          type: 'error',
          title: 'Resource Rejected',
          message: `Your Knowledge Hub resource "${resource.title}" was rejected. Reason: ${finalReason}`,
          relatedId: resource._id,
          relatedModel: 'Resource',
        });
      }
    } catch (notifyErr) {
      console.warn('Reject resource notify warning:', notifyErr.message);
    }

    res.json({
      success: true,
      message: 'Resource rejected successfully',
      resource
    });
  } catch (error) {
    console.error('Reject Resource Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reject resource',
      message: error.message
    });
  }
};

/**
 * ADMIN: Request resubmission on resource
 */
export const resubmitResource = async (req, res) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({
        success: false,
        message
      });
    }

    const resource = await Resource.findById(req.params.id).populate('submittedBy', 'name email');
    if (!resource) {
      return res.status(404).json({
        success: false,
        error: 'Resource not found'
      });
    }

    if (resource.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when resource status is "${resource.status}"`
      });
    }

    resource.status = 'resubmission_requested';
    resource.rejectionReason = null;
    recordSubmissionHistory(resource, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: {
        title: resource.title,
        description: resource.description,
        category: resource.category,
        subcategory: resource.subcategory,
        author: resource.author,
        externalLink: resource.externalLink,
      },
    });
    await resource.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const resourceEditPath = buildResubmitActionPath("/dashboard/knowledge", resource._id, resource.submittedBy?._id, "resource");
    try {
      if (resource.submittedBy && resource.submittedBy.email) {
        await sendContentResubmissionEmail(
          resource.submittedBy.email,
          resource.submittedBy.name,
          'Knowledge Hub Resource',
          resource.title,
          comment,
          `${frontendUrl}${resourceEditPath}`
        );
        await createUserNotification({
          userId: resource.submittedBy._id,
          type: 'resubmission_requested',
          title: 'Resource Resubmission Requested',
          message: `Admin requested changes on resource "${resource.title}": "${comment}"`,
          relatedId: resource._id,
          relatedModel: 'Resource',
          priority: 'high',
          metadata: { adminComment: comment, link: resourceEditPath },
        });
      }
    } catch (notifyErr) {
      console.warn('Resubmit resource notify warning:', notifyErr.message);
    }

    res.json({
      success: true,
      message: 'Resubmission requested successfully',
      resource
    });
  } catch (error) {
    console.error('Resubmit Resource Error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to request resubmission',
      message: error.message
    });
  }
};
// =====================
// SEMINARS MANAGEMENT
// =====================
const getAllSeminars = async (req, res, next) => {
  try {
    const { category, search, page = 1, limit = 20 } = req.query;
    const query = {};

    if (category && category !== 'All') {
      query.category = category;
    }

    if (search) {
      query.$text = { $search: search };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [seminars, total] = await Promise.all([
      Seminar.find(query)
        .populate('attendees', 'name email')
        .populate('addedBy', 'name email')
        .sort({ date: 1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Seminar.countDocuments(query)
    ]);

    res.json({
      seminars,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    next(err);
  }
};

const getSeminarById = async (req, res, next) => {
  try {
    const seminar = await Seminar.findById(req.params.id)
      .populate('attendees', 'name email profile')
      .populate('addedBy', 'name email');
    if (!seminar) return res.status(404).json({ message: "Seminar not found" });
    res.json(seminar);
  } catch (err) {
    next(err);
  }
};

const deleteSeminar = async (req, res, next) => {
  try {
    const seminar = await Seminar.findByIdAndDelete(req.params.id);
    if (!seminar) return res.status(404).json({ message: "Seminar not found" });
    res.json({ message: "Seminar deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// Profile
const getAdminProfile = async (req, res, next) => {
  try {
    const admin = await User.findById(req.user._id).select("-password");
    res.json(admin);
  } catch (err) {
    next(err);
  }
};

const updateAdminProfile = async (req, res, next) => {
  try {
    const { name, email, phone, avatar } = req.body || {};
    if (!name && !email && !phone && !avatar) {
      return res.status(400).json({
        success: false,
        message: "Validation Error: At least one field is required to update profile"
      });
    }
    const updateFields = {};
    if (name) updateFields.name = name;
    if (email) updateFields.email = email;
    if (avatar) {
      updateFields.avatar = avatar;
      updateFields["profile.avatar"] = avatar;
    }
    if (phone) updateFields["profile.phone"] = phone;

    const admin = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updateFields },
      { new: true, runValidators: true }
    ).select("-password");
    res.json({ success: true, data: admin });
  } catch (err) {
    next(err);
  }
};

const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || typeof currentPassword !== "string" || !newPassword || typeof newPassword !== "string") {
      return res.status(400).json({
        success: false,
        message: "Current password and new password are required"
      });
    }
    const admin = await User.findById(req.user._id);
    if (!admin) {
      return res.status(404).json({ success: false, message: "Admin user not found" });
    }
    const isMatch = await admin.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "Current password is incorrect" });
    }
    admin.password = newPassword;
    await admin.save();
    res.json({ success: true, message: "Password changed successfully" });
  } catch (err) {
    next(err);
  }
};



// Settings & Backup
const getSettings = async (req, res, next) => {
  try {
    let settings = await Settings.findOne();
    if (!settings) {
      // Return defaults if none in DB
      settings = {
        siteName: "KEA Admin Portal",
        siteUrl: "",
        adminEmail: "",
        contactEmail: "",
        allowRegistration: true,
        requireEmailVerification: true,
        defaultMembershipStatus: "pending",
        autoApproveMembers: false,
        autoApproveJobs: false,
        autoApproveBlogs: false,
        autoApproveEvents: false,
      };
    }
    res.json(settings);
  } catch (err) {
    next(err);
  }
};

const updateSettings = async (req, res, next) => {
  try {
    if (!req.body || typeof req.body !== "object" || Object.keys(req.body).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Validation Error: Settings payload cannot be empty"
      });
    }
    const updatedSettings = await Settings.findOneAndUpdate(
      {},
      { $set: req.body },
      { upsert: true, new: true, runValidators: false }
    );
    res.json({ success: true, data: updatedSettings });
  } catch (err) {
    next(err);
  }
};

const createBackup = async (req, res, next) => {
  try {
    const [users, jobs, blogs, events, tools, resources, seminars, gallery, feedback, groups] = await Promise.all([
      User.find().lean(),
      Job.find().lean(),
      Blog.find().lean(),
      Event.find().lean(),
      Tool.find().lean(),
      Resource.find().lean(),
      Seminar.find().lean(),
      Gallery.find().lean(),
      Feedback.find().lean(),
      Group.find().lean(),
    ]);

    const backup = {
      timestamp: new Date(),
      users,
      jobs,
      blogs,
      events,
      tools,
      resources,
      seminars,
      gallery,
      feedback,
      groups,
    };

    res.json(backup);
  } catch (err) {
    next(err);
  }
};

const restoreBackup = async (req, res, next) => {
  try {
    // This is a simplified restore. In production, we'd use a more careful approach.
    const backup = req.body;
    
    if (!backup || !backup.users) {
      return res.status(400).json({ message: "Invalid backup format" });
    }

    await Promise.all([
      User.deleteMany({ role: { $ne: 'admin' } }), // Keep current admin to avoid lockout
      Job.deleteMany({}),
      Blog.deleteMany({}),
      Event.deleteMany({}),
      Tool.deleteMany({}),
      Resource.deleteMany({}),
      Seminar.deleteMany({}),
      Gallery.deleteMany({}),
      Feedback.deleteMany({}),
      Group.deleteMany({}),
    ]);

    // Re-insert. Filter out the admin from user insert if they already exist
    const usersToInsert = backup.users.filter(u => u.role !== 'admin');

    await Promise.all([
      User.insertMany(usersToInsert),
      Job.insertMany(backup.jobs),
      Blog.insertMany(backup.blogs),
      Event.insertMany(backup.events),
      Tool.insertMany(backup.tools || []),
      Resource.insertMany(backup.resources || []),
      Seminar.insertMany(backup.seminars || []),
      Gallery.insertMany(backup.gallery || []),
      Feedback.insertMany(backup.feedback || []),
      Group.insertMany(backup.groups || []),
    ]);

    res.json({ message: "Backup restored successfully. Note: Admin account was preserved." });
  } catch (err) {
    next(err);
  }
};

const sendTestEmail = async (req, res, next) => {
  try {
    const { adminEmail, recipientEmail } = req.body || {};
    const targetEmail = recipientEmail || adminEmail;

    if (!targetEmail || typeof targetEmail !== "string") {
      return res.status(400).json({
        success: false,
        message: "Recipient email address is required in request body"
      });
    }

    const result = await sendResendTestEmail(targetEmail);
    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: "Failed to send test email: " + (result.error?.message || result.error)
      });
    }

    res.json({ success: true, message: "Test email sent successfully via Resend!" });
  } catch (err) {
    console.error("Resend Test Error:", err);
    res.status(500).json({ success: false, message: "Failed to send test email: " + err.message });
  }
};
const getAllGroups = async (req, res, next) => {
  try {
    const { status, category, search, page = 1, limit = 20 } = req.query;
    const query = {};

    // Filter by approval status
    if (status) {
      query.approvalStatus = status;
    }

    // Filter by category
    if (category && category !== 'All') {
      query.category = category;
    }

    // Search functionality
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { discipline: { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [groups, total] = await Promise.all([
      Group.find(query)
        .populate('creator', 'name email profile')
        .populate('approvedBy', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Group.countDocuments(query)
    ]);

    // Get status counts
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
      }, { pending: 0, approved: 0, rejected: 0, resubmission_requested: 0 })
    });
  } catch (err) {
    next(err);
  }
};

const getGroupById = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id)
      .populate('creator', 'name email profile')
      .populate('approvedBy', 'name email')
      .populate('members.user', 'name email profile')
      .populate('pendingMembers.user', 'name email profile')
      .populate('posts.author', 'name email profile');

    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    res.json(group);
  } catch (err) {
    next(err);
  }
};

const pendingGroups = async (req, res, next) => {
  try {
    const groups = await Group.find({ approvalStatus: 'pending' })
      .populate('creator', 'name email profile')
      .sort({ createdAt: -1 });

    res.json(groups);
  } catch (err) {
    next(err);
  }
};

const approveGroup = async (req, res, next) => {
  try {
    const group = await Group.findById(req.params.id).populate('creator', 'name email');

    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    group.isApproved = true;
    group.isActive = true;
    group.approvalStatus = 'approved';
    group.approvedBy = req.user._id;
    group.approvedAt = new Date();
    group.rejectionReason = undefined;
    recordSubmissionHistory(group, {
      action: 'approved',
      status: 'approved',
      comment: req.body?.comment || 'Group approved by admin',
      user: req.user,
    });

    await group.save();

    try {
      if (group.creator && group.creator.email) {
        await sendContentApprovalEmail(group.creator.email, group.creator.name, 'Group', group.name);
        await createUserNotification({
          userId: group.creator._id,
          type: 'group_approved',
          title: 'Group Approved',
          message: `Your group "${group.name}" has been approved and is now active.`,
          relatedId: group._id,
          relatedModel: 'Group',
        });
      }
    } catch (e) {
      console.warn('Approve group notify warning:', e.message);
    }

    const updatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email')
      .populate('approvedBy', 'name email');

    res.json(updatedGroup);
  } catch (err) {
    next(err);
  }
};

const rejectGroup = async (req, res, next) => {
  try {
    const { reason, comment } = req.body || {};
    const finalReason = reason || comment || 'Does not meet requirements';

    const group = await Group.findById(req.params.id).populate('creator', 'name email');

    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    group.isApproved = false;
    group.isActive = false;
    group.approvalStatus = 'rejected';
    group.rejectionReason = finalReason;
    group.approvedBy = req.user._id;
    group.approvedAt = new Date();
    recordSubmissionHistory(group, {
      action: 'rejected',
      status: 'rejected',
      comment: finalReason,
      user: req.user,
    });

    await group.save();

    try {
      if (group.creator && group.creator.email) {
        await sendContentRejectionEmail(group.creator.email, group.creator.name, 'Group', group.name, finalReason);
        await createUserNotification({
          userId: group.creator._id,
          type: 'error',
          title: 'Group Rejected',
          message: `Your group "${group.name}" was rejected. Reason: ${finalReason}`,
          relatedId: group._id,
          relatedModel: 'Group',
        });
      }
    } catch (e) {
      console.warn('Reject group notify warning:', e.message);
    }

    const updatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email')
      .populate('approvedBy', 'name email');

    res.json(updatedGroup);
  } catch (err) {
    next(err);
  }
};

const resubmitGroup = async (req, res, next) => {
  try {
    const { valid, comment, message } = validateRequiredComment(req.body);
    if (!valid) {
      return res.status(400).json({ success: false, message });
    }

    const group = await Group.findById(req.params.id).populate('creator', 'name email');
    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    if (group.approvalStatus !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot request resubmission when group status is "${group.approvalStatus}"`,
      });
    }

    group.isApproved = false;
    group.isActive = false;
    group.approvalStatus = 'resubmission_requested';
    group.rejectionReason = undefined;
    recordSubmissionHistory(group, {
      action: 'resubmission_requested',
      status: 'resubmission_requested',
      comment,
      user: req.user,
      initialSnapshot: {
        name: group.name,
        description: group.description,
        category: group.category,
        discipline: group.discipline,
        region: group.region,
      },
    });

    await group.save();

    const frontendUrl = resolveUserFrontendUrl(req);
    const groupEditPath = buildResubmitActionPath("/dashboard/groups", group._id, group.creator?._id, "group");
    try {
      if (group.creator && group.creator.email) {
        await sendContentResubmissionEmail(
          group.creator.email,
          group.creator.name,
          'Group',
          group.name,
          comment,
          `${frontendUrl}${groupEditPath}`
        );
        await createUserNotification({
          userId: group.creator._id,
          type: 'resubmission_requested',
          title: 'Group Resubmission Requested',
          message: `Admin requested changes on group "${group.name}": "${comment}"`,
          relatedId: group._id,
          relatedModel: 'Group',
          priority: 'high',
          metadata: { adminComment: comment, link: groupEditPath },
        });
      }
    } catch (e) {
      console.warn('Resubmit group notify warning:', e.message);
    }

    const updatedGroup = await Group.findById(group._id)
      .populate('creator', 'name email')
      .populate('approvedBy', 'name email');

    res.json(updatedGroup);
  } catch (err) {
    next(err);
  }
};

const deleteGroup = async (req, res, next) => {
  try {
    const group = await Group.findByIdAndDelete(req.params.id);

    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    res.json({ message: "Group deleted successfully" });
  } catch (err) {
    next(err);
  }
};

const createAdmin = async (req, res, next) => {
  try {
    const { name, email, password, phone } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, Email & Password required" });
    }

    // Check duplicate
    const exists = await User.findOne({ email });
    if (exists) {
      return res.status(400).json({ message: "Email already in use" });
    }

    const user = await User.create({
      name,
      email,
      password,
      role: "admin",
      profile: {
        phone: phone || "",
        headline: "Admin",
        bio: "KEA Platform Administrator"
      },
      membershipStatus: "approved"
    });

    try {
      await sendRegistrationEmail(email, name);
      console.log('✅ Admin registration email sent to:', email);
    } catch (emailError) {
      console.error('❌ Failed to send registration email:', emailError);
    }

    res.status(201).json({
      message: "Admin created successfully",
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        membershipStatus: user.membershipStatus
      }
    });
  } catch (err) {
    next(err);
  }
};

const listAdmins = async (req, res, next) => {
  try {
    const admins = await User.find({ role: { $in: ["admin", "superadmin"] } }).select("-password");
    res.json(admins);
  } catch (err) {
    next(err);
  }
};

const deleteAdmin = async (req, res, next) => {
  try {
    // Prevent superadmin from deleting themselves
    if (req.user._id.toString() === req.params.id) {
      return res.status(400).json({ message: "You cannot delete your own account" });
    }

    const admin = await User.findOneAndDelete({ _id: req.params.id, role: "admin" });
    if (!admin) {
      return res.status(404).json({ message: "Admin account not found or cannot be deleted" });
    }

    res.json({ message: "Admin account deleted successfully" });
  } catch (err) {
    next(err);
  }
};

const updateAdmin = async (req, res, next) => {
  try {
    const { name, email, phone, password } = req.body;
    
    const admin = await User.findOne({ _id: req.params.id, role: "admin" });
    if (!admin) {
      return res.status(404).json({ message: "Admin account not found" });
    }

    if (name) admin.name = name;
    if (email) admin.email = email;
    if (phone !== undefined) {
      if (!admin.profile) admin.profile = {};
      admin.profile.phone = phone;
      admin.markModified('profile');
    }
    if (password) {
      admin.password = password; // The pre-save hook will hash it automatically!
    }

    await admin.save();
    res.json(admin);
  } catch (err) {
    next(err);
  }
};

export default {
  getMemberById,
  pendingMembers,
  approveMember,
  rejectMember,
  resubmitMember,
  reactivateMember,
  deleteMember,
  pendingJobs,
  approveJob,
  rejectJob,
  resubmitJob,
  deleteJob,
  getJobApplications,
  updateJobApplicationStatus,
  pendingBlogs,
  approveBlog,
  rejectBlog,
  resubmitBlog,
  deleteBlog,
  pendingEvents,
  approveEvent,
  rejectEvent,
  resubmitEvent,
  deleteEvent,
  dashboardStats,
  getAllMembers,
  getAllJobs,
  getJobById,
  getAllBlogs,
  getBlogById,
  getAllEvents,
  getEventById,
  getAdminProfile,
  updateAdminProfile,
  getAdminStats,
  changePassword,
  getSettings,
  updateSettings,
  createBackup,
  restoreBackup,
  sendTestEmail,
  // Tools
  getAllTools,
  getToolById,
  deleteTool,
  // Resources
  getAllResources,
  getResourceById,
  deleteResource,
  // Seminars
  getAllSeminars,
  getSeminarById,
  deleteSeminar,
  // Gallery
  getAllGallery,
  pendingGallery,
  approveGallery,
  rejectGallery,
  resubmitGallery,
  deleteGallery,
  // Feedback
  getAllFeedback,
  getFeedbackById,
  pendingFeedback,
  updateFeedbackStatus,
  deleteFeedback,
  // Groups
  getAllGroups,
  getGroupById,
  pendingGroups,
  approveGroup,
  rejectGroup,
  resubmitGroup,
  deleteGroup,
  getAnalyticsData,
  createAdmin,
  listAdmins,
  deleteAdmin,
  updateAdmin
};