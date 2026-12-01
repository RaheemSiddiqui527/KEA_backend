import mongoose from 'mongoose';
import { submissionReviewFields } from '../utils/submissionReview.js';

const resourceSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    subtitle: {
      type: String,
      trim: true,
    },

    category: {
      type: String,
      required: true,
      trim: true,
    },

    subcategory: {
      type: String,
      trim: true,
    },

    format: {
      type: String,
      required: true,
      enum: ['PDF', 'DOCX', 'Video', 'Link', 'Images', 'File'],
    },

    tags: [{ type: String, trim: true }],

    // 🔐 For external resources only (Video / Link)
    externalLink: {
      type: String,
    },

    // 🔐 Store path for local storage
    filePath: {
      type: String,
    },

    originalFileName: {
      type: String,
      trim: true,
    },

    folder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ResourceCategory',
    },

    // 🔐 For Wasabi stored files only
    wasabiKey: {
      type: String,
    },

    description: {
      type: String,
      trim: true,
    },

    author: {
      type: String,
      default: 'Anonymous',
      trim: true,
    },

    icon: {
      type: String,
      default: 'FileText',
      enum: ['FileText', 'Video', 'Link2', 'Image'],
    },

    fileSize: Number,
    mimeType: String,

    // ✅✅✅ ADMIN APPROVAL SYSTEM FIELDS ✅✅✅
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'resubmission_requested'],
      default: 'pending',
      required: true,
    },

    ...submissionReviewFields,

    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User', // Change to 'Admin' if your user model is named 'Admin'
      required: false, // Set to false to avoid errors with existing resources
    },
  },
  { timestamps: true }
);

// 🔎 Text search index
resourceSchema.index({
  title: 'text',
  description: 'text',
  tags: 'text',
});

export default mongoose.model('Resource', resourceSchema);