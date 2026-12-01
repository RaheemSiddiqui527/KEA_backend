import Blog from '../models/blog.models.js';
import { paginate } from '../utils/paginate.js';
import { createAdminNotification } from '../utils/createNotification.js';
import { buildFieldDiffSnapshot, recordSubmissionHistory } from '../utils/submissionReview.js';

const getBlogSnapshot = (blog) => ({
  title: blog.title,
  category: blog.category,
  excerpt: blog.excerpt || '',
  content: blog.content ? String(blog.content).slice(0, 300) : '',
  tags: blog.tags || [],
  readTime: blog.readTime || '',
  image: blog.image || '',
});

export const createBlog = async (req, res, next) => {
  try {
    const blog = new Blog({
      ...req.body,
      author: req.user._id,
      status: 'pending'
    });

    recordSubmissionHistory(blog, {
      action: 'submitted',
      status: 'pending',
      comment: 'Blog article submitted for review',
      user: req.user,
      snapshot: getBlogSnapshot(blog),
    });

    await blog.save();

    // Create notification for admins
    await createAdminNotification({
      type: 'blog',
      title: 'New Blog Submission',
      message: `Article "${blog.title}" is pending review`,
      relatedId: blog._id,
      relatedModel: 'Blog'
    });

    res.json(blog);
  } catch (err) {
    next(err);
  }
};

export const getMyBlogs = async (req, res, next) => {
  try {
    const blogs = await Blog.find({ author: req.user._id })
      .populate('reviewedBy', 'name email')
      .sort({ updatedAt: -1 });
    res.json({ success: true, blogs });
  } catch (err) {
    next(err);
  }
};

export const resubmitBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) {
      return res.status(404).json({ success: false, message: 'Blog not found' });
    }

    if (blog.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Unauthorized: You can only edit and resubmit your own blog posts.' });
    }

    if (blog.status !== 'resubmission_requested') {
      return res.status(400).json({ success: false, message: 'Only blogs with resubmission requested can be resubmitted.' });
    }

    const previousSnapshot = getBlogSnapshot(blog);

    const editableFields = ['title', 'content', 'excerpt', 'category', 'tags', 'image', 'readTime'];
    for (const field of editableFields) {
      if (req.body[field] !== undefined) {
        blog[field] = req.body[field];
      }
    }

    blog.status = 'pending';
    const updatedSnapshot = getBlogSnapshot(blog);

    recordSubmissionHistory(blog, {
      action: 'resubmitted',
      status: 'pending',
      comment: req.body?.resubmissionNote || 'Blog article updated and resubmitted for review',
      user: req.user,
      snapshot: buildFieldDiffSnapshot(previousSnapshot, updatedSnapshot),
      initialSnapshot: previousSnapshot,
    });

    await blog.save();

    await createAdminNotification({
      type: 'resubmitted',
      title: 'Blog Resubmitted for Review',
      message: `${req.user.name || 'A member'} updated and resubmitted article "${blog.title}".`,
      relatedId: blog._id,
      relatedModel: 'Blog',
      priority: 'high'
    });

    res.json({ success: true, message: 'Blog resubmitted for admin review!', blog });
  } catch (err) {
    next(err);
  }
};

export const listPublished = async (req, res, next) => {
  try {
    const { page = 1, limit = 9, category, search } = req.query;
    
    // Build query
    const query = { status: 'published' };
    
    if (category && category !== 'All') {
      query.category = category;
    }
    
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { excerpt: { $regex: search, $options: 'i' } },
        { content: { $regex: search, $options: 'i' } }
      ];
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    // Execute query with pagination
    const [blogs, total] = await Promise.all([
      Blog.find(query)
        .populate('author', 'name email profile')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Blog.countDocuments(query)
    ]);
    
    res.json({
      blogs,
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

export const getBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id).populate('author', 'name email profile');

    if (!blog) {
      return res.status(404).json({ message: 'Blog not found' });
    }

    const isAdmin = req.user && ['admin', 'superadmin'].includes(req.user.role);
    const isOwner = req.user && blog.author && blog.author._id.toString() === req.user._id.toString();

    if (blog.status !== 'published' && !isAdmin && !isOwner) {
      return res.status(404).json({ message: 'Blog not found' });
    }

    res.json(blog);
  } catch (err) { 
    next(err); 
  }
};

export const addComment = async (req, res, next) => {
  try {
    const { content } = req.body || {};
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Validation Error: Comment content is required'
      });
    }
    const blog = await Blog.findById(req.params.id);
    
    if (!blog) {
      return res.status(404).json({ message: 'Blog not found' });
    }

    if (!blog.comments) {
      blog.comments = [];
    }

    blog.comments.push({
      user: req.user._id,
      content,
      createdAt: new Date()
    });

    await blog.save();
    
    const populatedBlog = await Blog.findById(blog._id)
      .populate('comments.user', 'name email profile');
    
    res.json(populatedBlog.comments);
  } catch (error) {
    next(error);
  }
};

export const getComments = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id)
      .populate('comments.user', 'name email profile');
    
    if (!blog) {
      return res.status(404).json({ message: 'Blog not found' });
    }
    
    res.json(blog.comments || []);
  } catch (error) {
    next(error);
  }
};

export const likeBlog = async (req, res, next) => {
  try {
    const blog = await Blog.findById(req.params.id);
    
    if (!blog) {
      return res.status(404).json({ message: 'Blog not found' });
    }

    if (!blog.likes) {
      blog.likes = [];
    }

    const likeIndex = blog.likes.indexOf(req.user._id);
    
    if (likeIndex > -1) {
      blog.likes.splice(likeIndex, 1);
    } else {
      blog.likes.push(req.user._id);
    }

    await blog.save();
    res.json(blog);
  } catch (error) {
    next(error);
  }
};

export const getCategoryStats = async (req, res, next) => {
  try {
    const stats = await Blog.aggregate([
      { $match: { status: 'published' } },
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
    
    const total = await Blog.countDocuments({ status: 'published' });
    
    const categories = [
      { name: 'All', count: total },
      ...stats.map(s => ({ name: s._id, count: s.count }))
    ];
    
    res.json({ categories });
  } catch (error) {
    next(error);
  }
};