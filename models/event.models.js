import mongoose from 'mongoose';
import { submissionReviewFields } from '../utils/submissionReview.js';

const eventSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    required: true
  },
  eventType: {
    type: String,
    enum: ['Webinar', 'Workshop', 'Conference', 'Meetup', 'Training', 'Seminar'],
    required: false,  // Changed to false
    default: 'Meetup'
  },
  venue: {
    type: String,
    required: true
  },
  location: String,
  startDate: {
    type: Date,
    required: true
  },
  endDate: {
    type: Date,
    required: false  // Changed to false
  },
  startTime: String,
  endTime: String,
  organizer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  organizerName: String,
  organizerEmail: String,
  organizerPhone: String,
  maxAttendees: Number,
  registeredUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  pendingAttendees: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  requireApproval: {
    type: Boolean,
    default: true
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'resubmission_requested', 'cancelled', 'completed'],
    default: 'pending'
  },
  ...submissionReviewFields,
  registrationLink: String,
  registrationDeadline: Date,
  tags: [String],
  image: String,
  notes: String,
  isOnline: {
    type: Boolean,
    default: false
  },
  meetingLink: String
}, { timestamps: true });

// Text search index
eventSchema.index({ title: 'text', description: 'text' });

// Check if model exists before creating
export default mongoose.models.Event || mongoose.model('Event', eventSchema);