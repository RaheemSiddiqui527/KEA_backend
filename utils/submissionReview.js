import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

const submissionHistoryEntrySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['submitted', 'resubmission_requested', 'resubmitted', 'approved', 'rejected'],
      required: true,
    },
    status: {
      type: String,
      required: true,
    },
    comment: {
      type: String,
      trim: true,
      default: '',
    },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    performedByRole: {
      type: String,
      enum: ['user', 'admin', 'superadmin'],
      default: 'user',
    },
    performedByName: {
      type: String,
      trim: true,
      default: '',
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    snapshot: {
      type: mongoose.Schema.Types.Mixed,
    },
  },
  { _id: true }
);

export const submissionReviewFields = {
  adminComment: {
    type: String,
    trim: true,
    default: '',
  },
  rejectionReason: {
    type: String,
    trim: true,
    default: '',
  },
  resubmissionCount: {
    type: Number,
    default: 0,
  },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  reviewedAt: {
    type: Date,
  },
  resubmittedAt: {
    type: Date,
  },
  submissionHistory: {
    type: [submissionHistoryEntrySchema],
    default: [],
  },
};

export const validateRequiredComment = (body = {}) => {
  const raw = body.comment ?? body.adminComment ?? body.reason ?? body.rejectionReason ?? '';
  const comment = typeof raw === 'string' ? raw.trim() : '';
  if (!comment) {
    return {
      valid: false,
      comment: '',
      message: 'Please provide a comment explaining what corrections are needed.',
    };
  }
  return { valid: true, comment };
};

export const recordSubmissionHistory = (
  doc,
  { action, status, comment = '', user = null, snapshot = null, initialSnapshot = null }
) => {
  if (!doc) return;
  if (!Array.isArray(doc.submissionHistory)) {
    doc.submissionHistory = [];
  }

  // Backfill original submission entry for pre-existing records that lack history
  if (doc.submissionHistory.length === 0 && action !== 'submitted') {
    const ownerRef =
      doc.postedBy ||
      doc.author ||
      doc.organizer ||
      doc.user ||
      doc.creator ||
      doc.submittedBy ||
      doc.uploadedBy ||
      doc._id;
    doc.submissionHistory.push({
      action: 'submitted',
      status: 'pending',
      comment: 'Initial submission',
      performedBy: ownerRef?._id || ownerRef || undefined,
      performedByRole: 'user',
      performedByName: doc.name || doc.organizerName || '',
      timestamp: doc.createdAt || new Date(),
      ...(initialSnapshot ? { snapshot: initialSnapshot } : {}),
    });
  }

  const trimmedComment = typeof comment === 'string' ? comment.trim() : '';

  doc.submissionHistory.push({
    action,
    status,
    comment: trimmedComment,
    performedBy: user?._id || undefined,
    performedByRole: user?.role || 'user',
    performedByName: user?.name || '',
    timestamp: new Date(),
    ...(snapshot ? { snapshot } : {}),
  });

  if (['resubmission_requested', 'approved', 'rejected'].includes(action)) {
    if (user?._id) doc.reviewedBy = user._id;
    doc.reviewedAt = new Date();
    if (action === 'resubmission_requested') {
      doc.adminComment = trimmedComment;
    } else if (action === 'rejected' && trimmedComment) {
      doc.rejectionReason = trimmedComment;
    } else if (action === 'approved' && trimmedComment) {
      doc.adminComment = trimmedComment;
    }
  } else if (action === 'resubmitted') {
    doc.resubmittedAt = new Date();
    doc.resubmissionCount = (doc.resubmissionCount || 0) + 1;
  }

  if (typeof doc.markModified === 'function') {
    doc.markModified('submissionHistory');
  }
};

export const buildFieldDiffSnapshot = (beforeObj = {}, afterObj = {}) => {
  const previous = {};
  const updated = {};
  const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]));
  for (const key of keys) {
    const prevVal = beforeObj[key] ?? '';
    const nextVal = afterObj[key] ?? '';
    const prevStr = Array.isArray(prevVal) ? prevVal.join(', ') : typeof prevVal === 'object' ? JSON.stringify(prevVal) : String(prevVal);
    const nextStr = Array.isArray(nextVal) ? nextVal.join(', ') : typeof nextVal === 'object' ? JSON.stringify(nextVal) : String(nextVal);
    if (prevStr !== nextStr) {
      previous[key] = prevVal;
      updated[key] = nextVal;
    }
  }
  return { previous, updated };
};

export const signSubmissionResubmitToken = ({ recordId, ownerId, module }) => {
  if (!recordId || !ownerId || !module) {
    throw new Error('recordId, ownerId, and module are required to sign a resubmission token');
  }
  return jwt.sign(
    {
      recordId: String(recordId),
      ownerId: String(ownerId),
      module: String(module).trim().toLowerCase(),
      purpose: 'submission_resubmit',
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.RESUBMIT_TOKEN_EXPIRES_IN || '7d' }
  );
};

export const verifySubmissionResubmitToken = (token) => {
  if (!token || typeof token !== 'string') {
    throw new Error('Resubmission token is required');
  }
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  if (
    !decoded ||
    decoded.purpose !== 'submission_resubmit' ||
    !decoded.recordId ||
    !decoded.ownerId ||
    !decoded.module
  ) {
    throw new Error('Invalid resubmission token payload');
  }
  return decoded;
};
