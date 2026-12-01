import Job from '../models/job.models.js';
import { paginate } from '../utils/paginate.js';
import { createAdminNotification } from '../utils/createNotification.js';
import { buildFieldDiffSnapshot, recordSubmissionHistory } from '../utils/submissionReview.js';

const getJobSnapshot = (job) => ({
  title: job.title,
  company: job.company,
  location: job.location,
  type: job.type,
  category: job.category || '',
  experience: job.experience || '',
  salary: job.salary || '',
  description: job.description,
  requirements: job.requirements || [],
  skills: job.skills || [],
  applyUrl: job.applyUrl || '',
});

export const createJob = async (req, res, next) => {
  try {
    const job = new Job({
      ...req.body,
      postedBy: req.user._id,
      status: 'pending'
    });

    recordSubmissionHistory(job, {
      action: 'submitted',
      status: 'pending',
      comment: 'Job posting submitted for review',
      user: req.user,
      snapshot: getJobSnapshot(job),
    });

    await job.save();

    // Create notification for admins
    await createAdminNotification({
      type: 'job',
      title: 'New Job Posting',
      message: `${job.title} position posted by ${job.company}`,
      relatedId: job._id,
      relatedModel: 'Job',
      priority: 'medium'
    });

    res.json(job);
  } catch (err) {
    next(err);
  }
};

export const getMyJobs = async (req, res, next) => {
  try {
    const jobs = await Job.find({ postedBy: req.user._id })
      .populate('reviewedBy', 'name email')
      .sort({ updatedAt: -1 });
    res.json({ success: true, jobs });
  } catch (err) {
    next(err);
  }
};

export const resubmitJob = async (req, res, next) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job not found' });
    }

    if (job.postedBy.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Unauthorized: You can only edit and resubmit your own job postings.' });
    }

    if (job.status !== 'resubmission_requested') {
      return res.status(400).json({ success: false, message: 'Only job postings with resubmission requested can be resubmitted.' });
    }

    const previousSnapshot = getJobSnapshot(job);

    const editableFields = [
      'title', 'description', 'requirements', 'minExperience', 'qualification',
      'category', 'experience', 'company', 'location', 'type', 'salary',
      'applyUrl', 'skills', 'companyInfo', 'tags'
    ];
    for (const field of editableFields) {
      if (req.body[field] !== undefined) {
        job[field] = req.body[field];
      }
    }

    job.status = 'pending';
    const updatedSnapshot = getJobSnapshot(job);

    recordSubmissionHistory(job, {
      action: 'resubmitted',
      status: 'pending',
      comment: req.body?.resubmissionNote || 'Job details updated and resubmitted for review',
      user: req.user,
      snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
      initialSnapshot: previousSnapshot,
    });

    await job.save();

    await createAdminNotification({
      type: 'resubmitted',
      title: 'Job Resubmitted for Review',
      message: `${req.user.name || 'A member'} updated and resubmitted job "${job.title}".`,
      relatedId: job._id,
      relatedModel: 'Job',
      priority: 'high'
    });

    res.json({ success: true, message: 'Job resubmitted for admin review!', job });
  } catch (err) {
    next(err);
  }
};

export const searchJobs = async (req, res, next) => {
  try {
    const { q, location, type, page = 1, limit = 20 } = req.query;
    const filter = { status: 'approved' };
    
    if (q) {
      filter.$or = [
        { title: { $regex: q, $options: 'i' } },
        { company: { $regex: q, $options: 'i' } },
        { description: { $regex: q, $options: 'i' } }
      ];
    }
    
    if (location) {
      filter.location = { $regex: location, $options: 'i' };
    }
    
    if (type) {
      filter.type = type;
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .populate('postedBy', 'name')
        .sort({ createdAt: -1 })
        .limit(parseInt(limit))
        .skip(skip),
      Job.countDocuments(filter)
    ]);
    
    res.json({
      jobs,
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

export const getJob = async (req, res, next) => {
  try {
    // Security: Only authorized admins get full poster PII (phone, email, address). Public gets sanitized name.
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'superadmin');
    const posterFields = isAdmin ? 'name email phone profile' : 'name';
    const job = await Job.findById(req.params.id).populate('postedBy', posterFields);

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    const isOwner = req.user && job.postedBy && job.postedBy._id.toString() === req.user._id.toString();
    if (job.status !== 'approved' && !isAdmin && !isOwner) {
      return res.status(404).json({ message: 'Job not found' });
    }

    res.json(job);
  } catch (err) { 
    next(err); 
  }
};