import jwt from "jsonwebtoken";
import crypto from "crypto";
import User from "../models/user.models.js";
import Job from "../models/job.models.js";
import Mentor from "../models/mentor.models.js";
import Event from "../models/event.models.js";
import Blog from "../models/blog.models.js";
import Group from "../models/group.models.js";
import Thread from "../models/thread.models.js";
import Resource from "../models/resource.models.js";
import Gallery from "../models/gallery.models.js";
import Otp from "../models/otp.models.js";
import { sendRegistrationEmail, sendApprovalEmail, sendRejectionEmail, sendPasswordResetEmail, sendOtpEmail } from "../utils/emailService.js";
import { createAdminNotification } from "../utils/createNotification.js";
import {
  recordSubmissionHistory,
  buildFieldDiffSnapshot,
  verifySubmissionResubmitToken,
} from "../utils/submissionReview.js";

// ---------------------------------------
// Generate JWT Token
// ---------------------------------------
const signToken = (user) => {
  return jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
};

const isProduction = process.env.NODE_ENV === "production";

// Helper: Set HttpOnly, Secure, SameSite session cookie
export const setSessionCookie = (res, token) => {
  const cookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: "/",
  };
  res.cookie("token", token, cookieOptions);
  res.cookie("userToken", token, cookieOptions);
};

export const setAdminSessionCookie = (res, token) => {
  const cookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: "/",
  };
  res.cookie("token", token, cookieOptions);
  res.cookie("adminToken", token, cookieOptions);
};

const RESUBMIT_MODULE_CONFIG = {
  job: { model: Job, ownerField: "postedBy", statusField: "status" },
  mentor: { model: Mentor, ownerField: "user", statusField: "approvalStatus" },
  event: { model: Event, ownerField: "organizer", statusField: "status" },
  blog: { model: Blog, ownerField: "author", statusField: "status" },
  group: { model: Group, ownerField: "creator", statusField: "status" },
  forum: { model: Thread, ownerField: "author", statusField: "status" },
  resource: { model: Resource, ownerField: "submittedBy", statusField: "status" },
  gallery: { model: Gallery, ownerField: "uploadedBy", statusField: "status" },
};

// Resolve an authenticated, owner-verified resubmission deep-link token
export const getResubmitRecord = async (req, res) => {
  try {
    const token = typeof req.query?.token === "string" ? req.query.token.trim() : "";
    const expectedModule = typeof req.query?.module === "string" ? req.query.module.trim().toLowerCase() : "";

    if (!token) {
      return res.status(400).json({ success: false, message: "Resubmission token is required." });
    }

    let decoded;
    try {
      decoded = verifySubmissionResubmitToken(token);
    } catch (err) {
      return res.status(401).json({
        success: false,
        message: "This resubmission link is invalid or has expired. Please open your dashboard to check your submissions.",
      });
    }

    if (expectedModule && decoded.module !== expectedModule) {
      return res.status(400).json({
        success: false,
        message: "This resubmission link does not match this section.",
      });
    }

    const config = RESUBMIT_MODULE_CONFIG[decoded.module];
    if (!config) {
      return res.status(400).json({ success: false, message: "Unsupported resubmission module." });
    }

    if (String(decoded.ownerId) !== String(req.user?._id)) {
      return res.status(403).json({
        success: false,
        message: "Access denied: you are not authorized to edit another user's submission.",
      });
    }

    const record = await config.model.findById(decoded.recordId).lean();
    if (!record) {
      return res.status(404).json({ success: false, message: "Submission record not found." });
    }

    const ownerRef = record[config.ownerField];
    const recordOwnerId = ownerRef && typeof ownerRef === "object" && ownerRef._id ? ownerRef._id : ownerRef;
    if (!recordOwnerId || String(recordOwnerId) !== String(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: "Access denied: only the original owner can edit and resubmit this submission.",
      });
    }

    const currentStatus = record[config.statusField];
    if (currentStatus === "resubmission_requested") {
      return res.json({
        success: true,
        module: decoded.module,
        eligible: true,
        status: currentStatus,
        record,
      });
    }

    if (currentStatus === "pending" && (record.resubmissionCount > 0 || record.resubmittedAt)) {
      return res.json({
        success: true,
        module: decoded.module,
        eligible: false,
        alreadyResubmitted: true,
        status: currentStatus,
        message: "Resubmitted – Pending Review. Admin is currently reviewing your updated submission.",
        record,
      });
    }

    return res.status(400).json({
      success: false,
      module: decoded.module,
      eligible: false,
      status: currentStatus,
      message: `This submission is currently "${currentStatus}" and does not require resubmission.`,
    });
  } catch (err) {
    console.error("getResubmitRecord error:", err);
    return res.status(500).json({ success: false, message: "Failed to verify resubmission link." });
  }
};

export const clearSessionCookie = (res) => {
  const cookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    path: "/",
  };
  res.clearCookie("token", cookieOptions);
  res.clearCookie("userToken", cookieOptions);
  res.clearCookie("adminToken", cookieOptions);
};

export const logout = (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, message: "Logged out successfully" });
};

// ---------------------------------------
// SEND OTP (Gmail & Mobile Verification)
// ---------------------------------------
export const sendOtp = async (req, res, next) => {
  try {
    const { email, phone, name } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email address is required" });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: "Invalid email address format" });
    }

    // Check if account already exists
    const exists = await User.findOne({ email: cleanEmail });
    if (exists) {
      return res.status(400).json({ success: false, message: "An account with this email already exists" });
    }

    // Generate secure 6-digit numeric OTP
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Delete existing OTPs for this email and save new
    await Otp.deleteMany({ email: cleanEmail });
    await Otp.create({
      email: cleanEmail,
      phone: String(phone || "").trim(),
      otp: otpCode,
      expiresAt,
      isVerified: false,
    });

    try {
      await sendOtpEmail(cleanEmail, name || "Member", otpCode);
      console.log(`✅ [OTP] Verification code ${otpCode} dispatched to ${cleanEmail}`);
    } catch (mailErr) {
      console.warn("⚠️ [OTP Dispatch Warning]:", mailErr.message);
    }

    res.json({
      success: true,
      message: "Verification OTP code sent to your email and mobile.",
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// VERIFY OTP
// ---------------------------------------
export const verifyOtp = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: "Email and OTP code are required" });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanOtp = String(otp).trim();

    const record = await Otp.findOne({
      email: cleanEmail,
      otp: cleanOtp,
      expiresAt: { $gt: Date.now() },
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired OTP code. Please request a new code.",
      });
    }

    record.isVerified = true;
    await record.save();

    res.json({
      success: true,
      message: "Email & mobile successfully verified!",
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// REGISTER USER (with email notification)
// ---------------------------------------
export const register = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      role,
      profile,
      category,
      membershipStatus
    } = req.body;

    if (!name || !email || !password)
      return res.status(400).json({ message: "Name, Email & Password required" });

    // Current address is mandatory for member sign-up
    const addr = profile?.currentAddress || {};
    const currentAddress = {
      addressLine: String(addr.addressLine || "").trim(),
      city: String(addr.city || "").trim(),
      state: String(addr.state || "").trim(),
      country: String(addr.country || "").trim(),
      pinCode: String(addr.pinCode || "").trim(),
      countryCode: String(addr.countryCode || "").trim(),
      stateCode: String(addr.stateCode || "").trim(),
      postOffice: String(addr.postOffice || "").trim(),
    };
    // State may be empty only for countries that have no states/provinces
    const { city, country, pinCode } = currentAddress;
    if (![city, country, pinCode].every(Boolean))
      return res.status(400).json({ message: "Current address (city, country and PIN code) is required" });
    if (currentAddress.country === "India" && !/^\d{6}$/.test(currentAddress.pinCode))
      return res.status(400).json({ message: "Please enter a valid 6-digit PIN code" });

    // Validate professional details for user registration (step 2)
    if (role !== "admin") {
      const headline = String(profile?.headline || "").trim();
      const company = String(profile?.company || "").trim();
      const position = String(profile?.position || "").trim();
      if (!headline || !company || !position) {
        const missing = [];
        if (!headline) missing.push("Professional Headline");
        if (!company) missing.push("Company Name");
        if (!position) missing.push("Position");
        return res.status(400).json({ message: `Please provide: ${missing.join(", ")}` });
      }
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const rawEmail = String(email).trim();
    const exists = await User.findOne({ email: cleanEmail });
    if (exists)
      return res.status(400).json({ message: "Email already in use" });

    // Generate email verification token
    const verificationToken = crypto.randomBytes(32).toString("hex");
    const emailVerificationToken = crypto
      .createHash("sha256")
      .update(verificationToken)
      .digest("hex");
    const emailVerificationExpires = Date.now() + 24 * 60 * 60 * 1000; // 24 hours

    const user = await User.create({
      isEmailVerified: false,
      emailVerificationToken,
      emailVerificationExpires,
      name,
      email: cleanEmail,
      originalEmail: rawEmail,
      password,
      role: role || "user",
      profile: {
        headline: profile?.headline || "",
        bio: profile?.bio || "",
        phone: profile?.phone || "",
        location: profile?.location || "",
        category: profile?.category || "Other",
        otherCategory: profile?.otherCategory || "",
        company: profile?.company || "",
        position: profile?.position || "",
        yearsOfExperience: profile?.yearsOfExperience || "",
        skills: profile?.skills || [],
        education: profile?.education || [],
        experience: profile?.experience || [],
        references: profile?.references || [],
        avatar: profile?.avatar || "",
        supportingDocument: profile?.supportingDocument || null,
        country: profile?.country || "",
        howGroupHelped: profile?.howGroupHelped || req.body?.howGroupHelped || "",
        contributionExpertise: profile?.contributionExpertise || req.body?.contributionExpertise || "",
        currentAddress
      },
      membershipStatus: membershipStatus || "pending",
      submissionHistory: [
        {
          action: "submitted",
          status: membershipStatus || "pending",
          comment: "Initial membership registration submitted",
          performedByRole: "user",
          performedByName: name,
          timestamp: new Date(),
          snapshot: {
            name,
            email: cleanEmail,
            phone: profile?.phone || "",
            location: profile?.location || "",
            category: profile?.category || "Other",
            headline: profile?.headline || "",
            company: profile?.company || "",
            position: profile?.position || "",
          },
        },
      ],
    });

    try {
      await sendRegistrationEmail(email, name, verificationToken);
      console.log('✅ Registration email dispatched for:', email);
    } catch (emailError) {
      console.warn('⚠️ Registration email dispatch warning:', emailError.message);
    }

    const token = signToken(user);
    setSessionCookie(res, token);

    res.status(201).json({
      message: "Registration successful. Check your email for confirmation.",
      token,
      user,
    });

  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// ADMIN REGISTER
// ✅ Pehla admin: ADMIN_SECRET_KEY se protected
// ✅ Baad ke admins: existing admin ka JWT chahiye (route pe isAdmin middleware)
// ---------------------------------------
export const adminRegister = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      phone,
      secretKey,    // pehle admin ke liye
      profile
    } = req.body;

    // 1️⃣ Required fields
    if (!name || !email || !password)
      return res.status(400).json({ message: "Name, Email & Password required" });

    // 2️⃣ Agar request already admin JWT se aayi hai (req.user set hai by middleware)
    //    toh secret key check skip karo
    //    Agar req.user nahi hai (pehla admin case) toh secret key validate karo
    if (!req.user) {
      const validSecret = process.env.ADMIN_SECRET_KEY;
      if (!secretKey || secretKey !== validSecret) {
        return res.status(403).json({ message: "Invalid or missing admin secret key" });
      }
    }

    // 3️⃣ Check duplicate
    const cleanEmail = String(email).trim().toLowerCase();
    const rawEmail = String(email).trim();
    const exists = await User.findOne({ email: cleanEmail });
    if (exists)
      return res.status(400).json({ message: "Email already in use" });

    // 4️⃣ Create admin user — role always 'admin', membershipStatus 'approved'
    const user = await User.create({
      name,
      email: cleanEmail,
      originalEmail: rawEmail,
      password,
      role: "admin",
      profile: {
        headline: profile?.headline || "",
        bio: profile?.bio || "",
        phone: profile?.phone || "",
        location: profile?.location || "",
        category: profile?.category || "Other",
        company: profile?.company || "",
        position: profile?.position || "",
        yearsOfExperience: profile?.yearsOfExperience || "",
        skills: profile?.skills || [],
        education: profile?.education || [],
        experience: profile?.experience || [],
        references: profile?.references || [],
        avatar: profile?.avatar || ""
      },
      membershipStatus: "approved"   // admin ko approval nahi chahiye
    });

    try {
      await sendRegistrationEmail(email, name);
      console.log('✅ Admin registration email sent to:', email);
    } catch (emailError) {
      console.error('❌ Failed to send admin registration email:', emailError);
    }

    const token = signToken(user);
    setAdminSessionCookie(res, token);

    res.status(201).json({
      message: "Admin registered successfully.",
      token,
      user,
    });

  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// LOGIN USER (regular users only)
// ---------------------------------------
export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password)
      return res.status(400).json({ message: "Missing credentials" });

    const rawEmail = String(email).trim();
    const cleanEmail = rawEmail.toLowerCase();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      await new Promise(r => setTimeout(r, 200));
      return res.status(401).json({ message: "Invalid credentials" });
    }

    // Exact letter match check: first letter and all letters must match exact registered casing
    const registeredEmail = user.originalEmail || user.email;
    if (rawEmail !== registeredEmail) {
      return res.status(401).json({
        message: "Email letter casing does not match. Please enter the exact email used during registration."
      });
    }

    // 🔒 Account lockout check
    if (user.lockUntil && user.lockUntil > Date.now()) {
      const remainingMinutes = Math.ceil((user.lockUntil - Date.now()) / (60 * 1000));
      return res.status(429).json({
        message: `Account is temporarily locked due to consecutive failed login attempts. Please try again after ${remainingMinutes} minute(s) or reset your password.`
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = new Date(Date.now() + 15 * 60 * 1000); // 15 min lockout
      }
      await user.save();

      if (user.failedLoginAttempts >= 5) {
        return res.status(429).json({
          message: "Account is temporarily locked due to consecutive failed login attempts. Please try again after 15 minutes or reset your password."
        });
      }

      return res.status(401).json({ message: "Invalid credentials" });
    }

    // Reset counters on successful login
    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
      await user.save();
    }

    // ✅ Admin / Superadmin ko user login se block karo
    if (user.role === "admin" || user.role === "superadmin")
      return res.status(403).json({ message: "Admins must use the admin login portal" });

    if (user.membershipStatus === "inactive" || user.membershipStatus === "rejected")
      return res.status(403).json({
        message: "Your membership has been deactivated or rejected.",
        rejectionReason: user.rejectionReason || "",
      });

    if (user.membershipStatus === "resubmission_requested") {
      const resubmitToken = jwt.sign(
        { id: user._id, purpose: "member_resubmit" },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      );
      return res.status(403).json({
        code: "RESUBMISSION_REQUESTED",
        message: "Admin has requested corrections on your membership application. Please update your details and resubmit.",
        adminComment: user.adminComment || "",
        submissionHistory: user.submissionHistory || [],
        resubmitToken,
      });
    }

    if (user.membershipStatus === "pending" || user.membershipStatus === "pending_review")
      return res.status(403).json({ message: "Your membership is pending admin approval." });

    const token = signToken(user);
    setSessionCookie(res, token);

    res.json({
      message: "Login successful",
      token,
      user,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// ADMIN LOGIN
// ✅ Sirf role === 'admin' allow hoga
// ---------------------------------------
export const adminLogin = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password)
      return res.status(400).json({ message: "Missing credentials" });

    const rawEmail = String(email).trim();
    const cleanEmail = rawEmail.toLowerCase();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      await new Promise(r => setTimeout(r, 200));
      return res.status(401).json({ message: "Invalid credentials" });
    }

    // Exact letter match check: first letter and all letters must match exact registered casing
    const registeredEmail = user.originalEmail || user.email;
    if (rawEmail !== registeredEmail) {
      return res.status(401).json({
        message: "Email letter casing does not match. Please enter the exact email used during registration."
      });
    }

    // 🔒 Account lockout check
    if (user.lockUntil && user.lockUntil > Date.now()) {
      const remainingMinutes = Math.ceil((user.lockUntil - Date.now()) / (60 * 1000));
      return res.status(429).json({
        message: `Account is temporarily locked due to consecutive failed login attempts. Please try again after ${remainingMinutes} minute(s) or reset your password.`
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
      }
      await user.save();

      if (user.failedLoginAttempts >= 5) {
        return res.status(429).json({
          message: "Account is temporarily locked due to consecutive failed login attempts. Please try again after 15 minutes or reset your password."
        });
      }

      return res.status(401).json({ message: "Invalid credentials" });
    }

    // Reset counters on successful login
    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
      await user.save();
    }

    // ✅ Role check — only admins and superadmins get through
    if (user.role !== "admin" && user.role !== "superadmin")
      return res.status(403).json({ message: "Access denied. Admins only." });

    const token = signToken(user);
    setAdminSessionCookie(res, token);

    res.json({
      message: "Admin login successful",
      token,
      user,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// FORGOT PASSWORD
// ---------------------------------------
export const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ success: false, message: "Email address is required" });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: "Please provide a valid email address" });
    }

    const escapedEmail = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await User.findOne({ email: { $regex: new RegExp(`^${escapedEmail}$`, 'i') } });
    if (!user) {
      return res.status(200).json({
        success: false,
        message: "Email not matched with our records. Please check your email or register.",
      });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");

    user.resetPasswordToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    user.resetPasswordExpires = Date.now() + 15 * 60 * 1000; // 15 minutes

    await user.save({ validateBeforeSave: false });

    // Determine correct portal URL based on user role and request origin
    const isAdminRole = user.role === "admin" || user.role === "superadmin";
    const defaultAdminUrl = process.env.ADMIN_URL || "http://localhost:3001";
    const defaultUserUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    const origin = req.headers.origin || (isAdminRole ? defaultAdminUrl : defaultUserUrl);
    const resetPath = isAdminRole ? "/admin/reset-password" : "/reset-password";
    const resetUrl = `${origin}${resetPath}?token=${resetToken}`;

    // Send password reset email with the raw single-use token in the link
    try {
      await sendPasswordResetEmail(user.email, user.name, resetUrl);
      console.log('✅ Password reset email dispatched for:', user.email);
    } catch (emailError) {
      console.warn('⚠️ Password reset email dispatch warning:', emailError.message);
    }

    // Security fix: Never expose resetToken, resetUrl, or any reset credentials in API response bodies
    res.status(200).json({
      success: true,
      message: "If an account exists with this email, password reset instructions will be sent.",
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// VERIFY RESET TOKEN (Validates link without exposing credentials)
// ---------------------------------------
export const verifyResetToken = async (req, res, next) => {
  try {
    const token = (req.params.token || req.body?.token || req.query?.token || "").trim();

    if (!token) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Reset token is missing or required",
      });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: "Reset link is invalid, expired, or has already been used. Please request a new one.",
      });
    }

    res.status(200).json({
      success: true,
      valid: true,
      message: "Reset token is valid.",
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// RESET PASSWORD
// ---------------------------------------
export const resetPassword = async (req, res, next) => {
  try {
    const token = (req.params.token || req.body.token || req.query.token || "").trim();
    const { password } = req.body;

    if (!token) {
      return res.status(400).json({ success: false, message: "Reset token is missing or required" });
    }

    if (!password || password.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters long" });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: "Reset link is invalid, expired, or has already been used. Please request a new one."
      });
    }

    user.password = password;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;

    await user.save();

    const jwtToken = signToken(user);

    res.status(200).json({
      success: true,
      message: "Password reset successful! You can now log in with your new password.",
      token: jwtToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// APPROVE USER (admin only)
// ---------------------------------------
export const approveUser = async (req, res, next) => {
  try {
    const { userId } = req.params;

    const user = await User.findByIdAndUpdate(
      userId,
      { membershipStatus: "approved" },
      { new: true }
    );

    if (!user)
      return res.status(404).json({ message: "User not found" });

    try {
      await sendApprovalEmail(user.email, user.name);
      console.log('✅ Approval email sent to:', user.email);
    } catch (emailError) {
      console.error('❌ Failed to send approval email:', emailError);
    }

    res.status(200).json({
      message: "User approved successfully. Approval email sent.",
      user,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// REJECT USER (admin only)
// ---------------------------------------
export const rejectUser = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;

    const user = await User.findByIdAndUpdate(
      userId,
      { membershipStatus: "rejected" },
      { new: true }
    );

    if (!user)
      return res.status(404).json({ message: "User not found" });

    try {
      await sendRejectionEmail(user.email, user.name, reason);
      console.log('✅ Rejection email sent to:', user.email);
    } catch (emailError) {
      console.error('❌ Failed to send rejection email:', emailError);
    }

    res.status(200).json({
      message: "User membership rejected. Notification email sent.",
      user,
    });
  } catch (err) {
    next(err);
  }
};


// ---------------------------------------
// RESEND VERIFICATION EMAIL
// ---------------------------------------
export const resendVerificationEmail = async (req, res, next) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();

    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: "No registered account found with that email address" });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({ message: "Email is already verified" });
    }

    // Generate fresh verification token (prevents replay/duplicate issues)
    const verificationToken = crypto.randomBytes(32).toString("hex");
    user.emailVerificationToken = crypto
      .createHash("sha256")
      .update(verificationToken)
      .digest("hex");
    user.emailVerificationExpires = Date.now() + 24 * 60 * 60 * 1000; // 24 hours

    await user.save({ validateBeforeSave: false });

    let result = null;
    try {
      result = await sendRegistrationEmail(user.email, user.name, verificationToken);
      console.log('✅ Verification email resent for:', user.email);
    } catch (emailError) {
      console.warn('⚠️ Verification email dispatch warning:', emailError.message);
    }

    res.status(200).json({
      message: "Verification email sent successfully. Please check your inbox.",
      previewUrl: result?.previewUrl || undefined,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// VERIFY EMAIL
// ---------------------------------------
export const verifyEmail = async (req, res, next) => {
  try {
    const token = req.params.token || req.body.token || req.query.token;

    if (!token) {
      return res.status(400).json({ message: "Verification token is required" });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({ message: "Verification token is invalid or has expired" });
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpires = undefined;

    await user.save({ validateBeforeSave: false });

    console.log('✅ User email verified successfully:', user.email);

    res.status(200).json({
      message: "Email verified successfully! You can now access your account.",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        isEmailVerified: user.isEmailVerified,
        membershipStatus: user.membershipStatus,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------
// MEMBER RESUBMISSION WORKFLOW
// ---------------------------------------
const verifyResubmitAuth = async (req) => {
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : null;
  const rawToken = req.body?.resubmitToken || req.query?.token || bearerToken;
  if (!rawToken) return { error: "Resubmission token is required", status: 401 };

  let decoded;
  try {
    decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
  } catch (err) {
    return { error: "Resubmission link or session has expired. Please log in again to get a fresh link.", status: 401 };
  }

  if (!decoded || decoded.purpose !== "member_resubmit" || !decoded.id) {
    return { error: "Invalid resubmission link.", status: 401 };
  }

  const user = await User.findById(decoded.id).select("-password");
  if (!user) return { error: "Member record not found", status: 404 };
  return { user };
};

export const requireResubmitToken = async (req, res, next) => {
  try {
    const { user, error, status } = await verifyResubmitAuth(req);
    if (error) return res.status(status).json({ success: false, message: error });
    if (user.membershipStatus !== "resubmission_requested") {
      return res.status(400).json({
        success: false,
        message: "Only applications with resubmission requested can upload replacement files.",
      });
    }
    req.resubmitUser = user;
    next();
  } catch (err) {
    next(err);
  }
};

export const uploadMemberMedia = async (req, res) => {
  try {
    const avatarFile = req.files?.avatar?.[0] || null;
    const documentFile = req.files?.document?.[0] || null;

    if (!avatarFile && !documentFile) {
      return res.status(400).json({
        success: false,
        message: "Please choose a profile photo or supporting document to upload.",
      });
    }

    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const avatarUrl = avatarFile ? `${baseUrl}/${avatarFile.path.replace(/\\/g, "/")}` : "";
    const documentUrl = documentFile ? `${baseUrl}/${documentFile.path.replace(/\\/g, "/")}` : "";

    return res.json({
      success: true,
      avatarUrl,
      documentUrl,
      documentName: documentFile?.originalname || "",
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to upload registration files.",
    });
  }
};

export const getResubmitMembership = async (req, res, next) => {
  try {
    const { user, error, status } = await verifyResubmitAuth(req);
    if (error) return res.status(status).json({ success: false, message: error });

    res.json({
      success: true,
      user,
      membershipStatus: user.membershipStatus,
      adminComment: user.adminComment || "",
      submissionHistory: user.submissionHistory || [],
    });
  } catch (err) {
    next(err);
  }
};

export const resubmitMembership = async (req, res, next) => {
  try {
    const { user: authUser, error, status } = await verifyResubmitAuth(req);
    if (error) return res.status(status).json({ success: false, message: error });

    const user = await User.findById(authUser._id);
    if (!user) return res.status(404).json({ success: false, message: "Member not found" });

    if (user.membershipStatus !== "resubmission_requested") {
      return res.status(400).json({
        success: false,
        message: "Only applications with resubmission requested can be edited and resubmitted.",
      });
    }

    const { name, profile = {}, resubmissionNote } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: "Full Name is required" });
    }

    const prevSnapshot = {
      name: user.name,
      phone: user.profile?.phone || "",
      location: user.profile?.location || "",
      category: user.profile?.category || "",
      headline: user.profile?.headline || "",
      company: user.profile?.company || "",
      position: user.profile?.position || "",
      city: user.profile?.currentAddress?.city || "",
      pinCode: user.profile?.currentAddress?.pinCode || "",
    };

    const existingProfile = user.profile || {};
    const addr = profile?.currentAddress || existingProfile.currentAddress || {};
    const currentAddress = {
      addressLine: String(addr.addressLine || "").trim(),
      city: String(addr.city || "").trim(),
      state: String(addr.state || "").trim(),
      country: String(addr.country || "").trim(),
      pinCode: String(addr.pinCode || "").trim(),
      countryCode: String(addr.countryCode || "").trim(),
      stateCode: String(addr.stateCode || "").trim(),
      postOffice: String(addr.postOffice || "").trim(),
    };

    if (!currentAddress.city || !currentAddress.country || !currentAddress.pinCode) {
      return res.status(400).json({ success: false, message: "Current address (city, country and PIN code) is required" });
    }
    if (currentAddress.country === "India" && !/^\d{6}$/.test(currentAddress.pinCode)) {
      return res.status(400).json({ success: false, message: "Please enter a valid 6-digit PIN code" });
    }

    const updatedProfile = {
      ...existingProfile,
      headline: profile.headline !== undefined ? String(profile.headline).trim() : (existingProfile.headline || ""),
      bio: profile.bio !== undefined ? String(profile.bio).trim() : (existingProfile.bio || ""),
      phone: profile.phone !== undefined ? String(profile.phone).trim() : (existingProfile.phone || ""),
      location: profile.location !== undefined ? String(profile.location).trim() : (existingProfile.location || ""),
      category: profile.category !== undefined ? String(profile.category).trim() : (existingProfile.category || "Other"),
      otherCategory: profile.otherCategory !== undefined ? String(profile.otherCategory).trim() : (existingProfile.otherCategory || ""),
      company: profile.company !== undefined ? String(profile.company).trim() : (existingProfile.company || ""),
      position: profile.position !== undefined ? String(profile.position).trim() : (existingProfile.position || ""),
      yearsOfExperience: profile.yearsOfExperience !== undefined ? profile.yearsOfExperience : (existingProfile.yearsOfExperience || ""),
      skills: Array.isArray(profile.skills) ? profile.skills : (existingProfile.skills || []),
      education: Array.isArray(profile.education) ? profile.education : (existingProfile.education || []),
      experience: Array.isArray(profile.experience) ? profile.experience : (existingProfile.experience || []),
      references: Array.isArray(profile.references) ? profile.references : (existingProfile.references || []),
      avatar: profile.avatar !== undefined ? String(profile.avatar).trim() : (existingProfile.avatar || ""),
      supportingDocument: profile.supportingDocument !== undefined ? profile.supportingDocument : (existingProfile.supportingDocument || null),
      howGroupHelped: profile.howGroupHelped !== undefined ? String(profile.howGroupHelped) : (existingProfile.howGroupHelped || ""),
      contributionExpertise: profile.contributionExpertise !== undefined ? String(profile.contributionExpertise) : (existingProfile.contributionExpertise || ""),
      country: currentAddress.country,
      currentAddress,
    };

    if (!updatedProfile.headline || !updatedProfile.company || !updatedProfile.position) {
      return res.status(400).json({ success: false, message: "Headline, Company, and Position are required" });
    }

    user.name = String(name).trim();
    if (updatedProfile.avatar) {
      user.avatar = updatedProfile.avatar;
    }
    user.profile = updatedProfile;
    user.markModified("profile");
    user.membershipStatus = "pending_review";

    const nextSnapshot = {
      name: user.name,
      phone: user.profile?.phone || "",
      location: user.profile?.location || "",
      category: user.profile?.category || "",
      headline: user.profile?.headline || "",
      company: user.profile?.company || "",
      position: user.profile?.position || "",
      city: user.profile?.currentAddress?.city || "",
      pinCode: user.profile?.currentAddress?.pinCode || "",
      avatar: user.profile?.avatar || "",
    };

    recordSubmissionHistory(user, {
      action: "resubmitted",
      status: "pending_review",
      comment: resubmissionNote ? String(resubmissionNote).trim() : "Member updated registration and resubmitted for review",
      user: { _id: user._id, role: "user", name: user.name },
      snapshot: buildFieldDiffSnapshot(prevSnapshot, nextSnapshot),
      initialSnapshot: prevSnapshot,
    });

    await user.save({ validateBeforeSave: false });

    await createAdminNotification({
      type: "resubmitted",
      title: "Member Application Resubmitted",
      message: `${user.name} (${user.email}) has updated and resubmitted their membership application for review.`,
      relatedId: user._id,
      relatedModel: "User",
      priority: "high",
    });

    const sanitizedUser = await User.findById(user._id).select("-password");
    res.json({
      success: true,
      message: "Membership application resubmitted successfully! It is now back in the queue for admin review.",
      user: sanitizedUser,
    });
  } catch (err) {
    next(err);
  }
};
