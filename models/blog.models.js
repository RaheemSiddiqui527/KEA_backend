import mongoose from 'mongoose';
import { submissionReviewFields } from '../utils/submissionReview.js';

const blogSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true
  },
  content: {
    type: String,
    required: true
  },
  excerpt: String,
  category: {
    type: String,
    required: true
  },
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  status: {
    type: String,
    enum: ['draft', 'pending', 'published', 'rejected', 'resubmission_requested'],
    default: 'draft'
  },
  ...submissionReviewFields,
  tags: [String],
  image: String,
  readTime: String,
  likes: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  comments: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    content: String,
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  views: {
    type: Number,
    default: 0
  }
}, { timestamps: true });

// Text search index
blogSchema.index({ title: 'text', content: 'text', excerpt: 'text' });

export default mongoose.model('Blog', blogSchema);