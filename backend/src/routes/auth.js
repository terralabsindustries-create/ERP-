const express = require('express');
const { body } = require('express-validator');
const { validate } = require('../middleware/validate');
const User = require('../models/User');
const OTP = require('../models/OTP');
const { protect, sendTokenResponse } = require('../middleware/auth');
const { isCarbonOwner } = require('../utils/carbonOwner');
const { attachEntitlement } = require('../services/subscriptionService');
const crypto = require('crypto');
const { generateOTP, hashOTP, verifyOTP, getOTPEmailTemplate, getPasswordResetEmailTemplate } = require('../utils/otpUtils');
const mailer = require('../utils/mailer');
const { createTransporter, getFromAddress, sendMailErrorResponse } = mailer;
const { hashInvitationToken, isLive } = require('../utils/invitationUtils');
const { syncEmployeeForUser } = require('../utils/employeeSync');
const { markPresentOnLogin, markCheckOutOnLogout } = require('../utils/autoAttendance');
const { loginRateLimit, forgotPasswordRateLimit, resetPasswordRateLimit } = require('../middleware/loginRateLimit');

const router = express.Router();

// How long a signup OTP must sit before another can be requested.
const OTP_RESEND_COOLDOWN_SECONDS = 60;

// Validation rules
const registerValidation = [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('fullName').notEmpty().withMessage('Full name is required').trim(),
];

const sendOTPValidation = [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email'),
  body('fullName').notEmpty().withMessage('Full name is required').trim(),
  body('phone').optional({ values: 'falsy' }).matches(/^\+?[\d\s()-]{7,20}$/).withMessage('Enter a valid phone number'),
  body('companyName').optional({ values: 'falsy' }).trim(),
];

const verifyOTPValidation = [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email'),
  body('otp').isLength({ min: 6, max: 6 }).withMessage('OTP must be 6 digits'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('fullName').notEmpty().withMessage('Full name is required').trim(),
];

const loginValidation = [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email'),
  body('password').notEmpty().withMessage('Password is required'),
];

// @route   POST /api/auth/send-otp
// @desc    Send OTP for email verification
// @access  Public
router.post('/send-otp', sendOTPValidation, async (req, res) => {
  try {
    // Check for validation errors
    const { validationResult } = require('express-validator');
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      console.log('Send OTP Validation errors:', errors.array());
      return res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { email, fullName, phone, companyName } = req.body;

    // Signup mints a brand new admin account — an email that already has one
    // must go through login, not through a second signup.
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({
        status: 'error',
        message: 'An account already exists with this email. Please sign in instead.'
      });
    }

    // One code per minute per address. The UI counts the same 60 seconds down,
    // but the limit lives here so it can't be skipped by reloading the page.
    const lastOTP = await OTP.findOne({ email, type: 'signup' }).sort({ createdAt: -1 });
    if (lastOTP) {
      const elapsed = Math.floor((Date.now() - lastOTP.createdAt.getTime()) / 1000);
      if (elapsed < OTP_RESEND_COOLDOWN_SECONDS) {
        const retryAfter = OTP_RESEND_COOLDOWN_SECONDS - elapsed;
        return res.status(429).json({
          status: 'error',
          message: `Please wait ${retryAfter} second${retryAfter === 1 ? '' : 's'} before requesting another code.`,
          retryAfter
        });
      }
    }

    // Fail before touching the DB if email can't be delivered anyway.
    const transporter = createTransporter();

    // Delete any existing OTPs for this email
    await OTP.deleteMany({ email, type: 'signup' });

    // Generate new OTP
    const otp = generateOTP();
    const hashedOTP = hashOTP(otp);

    // Store OTP in database
    await OTP.create({
      email,
      otp: hashedOTP,
      type: 'signup',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000) // 10 minutes
    });

    // Send OTP via email
    const emailTemplate = getOTPEmailTemplate(otp, fullName);

    const mailOptions = {
      from: getFromAddress('Carbon'),
      to: email,
      subject: 'Verify Your Email - Carbon',
      html: emailTemplate.html,
      text: emailTemplate.text
    };

    await transporter.sendMail(mailOptions);

    console.log('✅ OTP sent successfully to:', email);

    res.status(200).json({
      status: 'success',
      message: 'OTP sent successfully. Please check your email.',
      data: {
        email,
        expiresIn: 10 // minutes
      }
    });

  } catch (error) {
    sendMailErrorResponse(res, error, 'Send OTP');
  }
});

// @route   POST /api/auth/verify-otp
// @desc    Verify OTP and create user account
// @access  Public
router.post('/verify-otp', verifyOTPValidation, async (req, res) => {
  try {
    // Check for validation errors
    const { validationResult } = require('express-validator');
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      console.log('OTP Validation errors:', errors.array());
      return res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { email, otp, password, fullName, phone, companyName } = req.body;

    // Re-check before burning the OTP: the account may have been created between
    // send-otp and now. Signup never logs an existing account in.
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({
        status: 'error',
        message: 'An account already exists with this email. Please sign in instead.'
      });
    }

    // Find and validate OTP
    const otpRecord = await OTP.findOne({
      email,
      type: 'signup',
      isUsed: false
    });

    if (!otpRecord) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid or expired OTP. Please request a new OTP.'
      });
    }

    // Check if OTP is expired
    if (otpRecord.isExpired()) {
      return res.status(400).json({
        status: 'error',
        message: 'OTP has expired. Please request a new OTP.'
      });
    }

    // Check if attempts exceeded
    if (otpRecord.isAttemptsExceeded()) {
      return res.status(400).json({
        status: 'error',
        message: 'Too many incorrect attempts. Please request a new OTP.'
      });
    }

    // Verify OTP
    const isOTPValid = verifyOTP(otp, otpRecord.otp);
    if (!isOTPValid) {
      await otpRecord.incrementAttempts();
      const remainingAttempts = otpRecord.maxAttempts - otpRecord.attempts;
      
      return res.status(400).json({
        status: 'error',
        message: `Invalid OTP. ${remainingAttempts} attempts remaining.`
      });
    }

    // Generate unique dataScope for new admin
    const dataScope = `scope_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;

    // Create user with default subscription (30-day trial)
    const user = await User.create({
      email,
      password,
      fullName,
      phone,
      companyName,
      role: 'admin', // First user is admin
      dataScope, // Each admin gets their own unique dataScope
      subscription: {
        isActive: true,
        plan: 'free',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
        autoRenew: false
      }
    });

    // Burn the OTP only once the account exists, so a failed create does not
    // force the person to request a new code.
    otpRecord.isUsed = true;
    await otpRecord.save();

    // Generate token and send response
    sendTokenResponse(user, 201, res, 'Account created successfully!');

  } catch (error) {
    console.error('❌ Verify OTP error:', error.name, error.code || '', error.message, error.keyValue || '', error.errors ? Object.keys(error.errors) : '');
    if (error.code === 11000) {
      return res.status(409).json({
        status: 'error',
        message: 'An account already exists with these details. Please sign in instead.'
      });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: Object.values(error.errors).map((e) => ({ msg: e.message, path: e.path }))
      });
    }
    res.status(500).json({
      status: 'error',
      message: 'Server error during OTP verification',
      error: process.env.NODE_ENV === 'development' ? error.message : 'Verification failed'
    });
  }
});

// @route   POST /api/auth/register
// @desc    Register a new user (legacy - for backward compatibility)
// @access  Public
router.post('/register', registerValidation, validate, async (req, res) => {
  try {
    const { email, password, fullName, phone, companyName } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({
        status: 'error',
        message: 'An account already exists with this email. Please sign in instead.'
      });
    }

    // Generate unique dataScope for new admin
    // Format: scope_<timestamp>_<random>
    const dataScope = `scope_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;

    // Create user with default subscription (30-day trial)
    const user = await User.create({
      email,
      password,
      fullName,
      phone,
      companyName,
      role: 'admin', // First user is admin
      dataScope, // Each admin gets their own unique dataScope
      subscription: {
        isActive: true,
        plan: 'free',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
        autoRenew: false
      }
    });

    // Generate token and send response
    sendTokenResponse(user, 201, res, 'User registered successfully');

  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error during registration'
    });
  }
});

// What a link that can't be used should tell the person holding it.
const INVITATION_PROBLEMS = {
  invalid: {
    status: 404,
    code: 'INVITATION_INVALID',
    message: "This invitation link isn't valid. If you were sent more than one invitation, open the newest email, or ask your administrator to send a new one."
  },
  expired: {
    status: 410,
    code: 'INVITATION_EXPIRED',
    message: 'This invitation has expired. Ask your administrator to send you a new one.'
  },
  used: {
    status: 410,
    code: 'INVITATION_USED',
    message: 'This invitation has already been used to set a password. Sign in with your email and password instead.'
  }
};

const invitationProblem = (res, state) => {
  const { status, code, message } = INVITATION_PROBLEMS[state];
  return res.status(status).json({ status: 'error', code, message });
};

// Look up an invitation from the raw token in its link. Only hashes are stored,
// so we hash what we were given and compare — the raw token is never written
// anywhere. state is 'valid', 'expired', 'used' or 'invalid' (unknown, or
// replaced by a newer invitation).
const findInvitationByToken = async (token) => {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return { state: 'invalid' };

  const tokenHash = hashInvitationToken(token);
  const user = await User.findOne({
    $or: [{ 'invitation.tokenHash': tokenHash }, { 'invitation.usedTokenHash': tokenHash }]
  }).select('+invitation.tokenHash +invitation.usedTokenHash');

  if (!user) return { state: 'invalid' };
  if (user.invitation.usedTokenHash === tokenHash || user.status !== 'invited') return { state: 'used', user, tokenHash };
  if (!isLive(user.invitation)) return { state: 'expired', user, tokenHash };
  return { state: 'valid', user, tokenHash };
};

// @route   GET /api/auth/invitation/:token
// @desc    Validate an invitation link and describe the account it belongs to
// @access  Public
router.get('/invitation/:token', async (req, res) => {
  try {
    const { state, user } = await findInvitationByToken(req.params.token);
    if (state !== 'valid') return invitationProblem(res, state);

    res.status(200).json({
      status: 'success',
      data: {
        invitation: {
          fullName: user.fullName,
          email: user.email,
          role: user.role,
          roleName: user.accessRoleName || null,
          department: user.department || null,
          companyName: user.companyName,
          expiresAt: user.invitation.expiresAt
        }
      }
    });

  } catch (error) {
    console.error('Get invitation error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while validating the invitation'
    });
  }
});

// @route   POST /api/auth/invitation/:token/accept
// @desc    Set the password on an invited account and activate it
// @access  Public
router.post('/invitation/:token/accept', [
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
], async (req, res) => {
  try {
    const { validationResult } = require('express-validator');
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res.status(400).json({
        status: 'error',
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { state, user, tokenHash } = await findInvitationByToken(req.params.token);
    if (state !== 'valid') return invitationProblem(res, state);

    // Password is hashed by the pre-save hook. Clearing the token is what makes
    // the link one-time — replaying it will no longer match an invited account,
    // only the usedTokenHash that lets us say "already used". The paths are set
    // individually because assigning a fresh object to a nested path merges
    // rather than replaces, which would leave the hash behind.
    user.password = req.body.password;
    user.status = 'active';
    user.invitation.tokenHash = undefined;
    user.invitation.usedTokenHash = tokenHash;
    user.invitation.expiresAt = undefined;
    user.invitation.acceptedAt = new Date();
    await user.save();

    // Now that they've joined, add them to the HR directory. Attribute the row
    // to whoever invited them so it lands in the right tenant scope. A sync
    // failure must never block the account activation itself.
    const inviter = user.invitation.invitedBy
      ? await User.findById(user.invitation.invitedBy)
      : null;

    await syncEmployeeForUser(user, inviter, { department: user.department }).catch(err =>
      console.error('Employee sync (accept invitation) failed:', err.message)
    );

    // Sign them straight in. They proved control of the mailbox by opening a
    // one-time link and just chose the password, so making them retype it adds
    // nothing — and the token replaces whatever session the browser held.
    await user.updateLastLogin();
    if (!isCarbonOwner(user)) await markPresentOnLogin(user);
    await attachEntitlement(user);
    sendTokenResponse(user, 200, res, 'Your password has been set.');

  } catch (error) {
    console.error('Accept invitation error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while setting your password'
    });
  }
});

/*
  Forgot password: a 6-digit code is emailed, then the code and a new password
  are sent back. The request step answers the same way whether or not the
  address has an account, so it cannot be used to find out who is registered.
  Invited logins (no password yet) and deactivated ones get no code.
*/
const PASSWORD_RESET_MAX_ATTEMPTS = 5;
const PASSWORD_RESET_SENT = {
  status: 'success',
  message: 'If an account exists for this email, a 6-digit code has been sent to it.',
  data: { expiresIn: 10, resendIn: OTP_RESEND_COOLDOWN_SECONDS }
};
const canResetPassword = (user) => Boolean(user && user.isActive && user.status !== 'invited');

// @route   POST /api/auth/forgot-password
// @desc    Email a password reset code
// @access  Public
router.post('/forgot-password', forgotPasswordRateLimit, [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email')
], validate, async (req, res) => {
  const { email } = req.body;
  let otpId = null;
  try {
    // Fails the same way for every address when email isn't set up. Called
    // through the module so tests can stand in for the SMTP transport.
    const transporter = mailer.createTransporter();

    const user = await User.findOne({ email });
    if (!canResetPassword(user)) return res.status(200).json(PASSWORD_RESET_SENT);

    // One code a minute per address; a repeat inside the minute is ignored.
    const last = await OTP.findOne({ email, type: 'password_reset' }).sort({ createdAt: -1 });
    if (last && Date.now() - last.createdAt.getTime() < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
      return res.status(200).json(PASSWORD_RESET_SENT);
    }

    await OTP.deleteMany({ email, type: 'password_reset' });
    const otp = generateOTP();
    const record = await OTP.create({
      email,
      otp: hashOTP(otp),
      type: 'password_reset',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      maxAttempts: PASSWORD_RESET_MAX_ATTEMPTS
    });
    otpId = record._id;

    const template = getPasswordResetEmailTemplate(otp, user.fullName);
    await transporter.sendMail({
      from: getFromAddress('Carbon'),
      to: email,
      subject: template.subject,
      html: template.html,
      text: template.text
    });

    res.status(200).json(PASSWORD_RESET_SENT);
  } catch (error) {
    // A code that never arrived must not hold up the next request.
    if (otpId) await OTP.deleteOne({ _id: otpId }).catch(() => {});
    sendMailErrorResponse(res, error, 'Password reset email');
  }
});

// @route   POST /api/auth/reset-password
// @desc    Set a new password with an emailed reset code
// @access  Public
router.post('/reset-password', resetPasswordRateLimit, [
  body('email').isEmail().normalizeEmail().withMessage('Please provide a valid email'),
  body('otp').matches(/^\d{6}$/).withMessage('Enter the 6-digit code from the email'),
  body('newPassword').isLength({ min: 6 }).withMessage('Password must be at least 6 characters')
], validate, async (req, res) => {
  const refuse = (message, code = 'RESET_CODE_INVALID') => res.status(400).json({ status: 'error', code, message });
  try {
    const { email, otp, newPassword } = req.body;
    const record = await OTP.findOne({ email, type: 'password_reset', isUsed: false });
    if (!record || record.isExpired()) {
      return refuse('This code has expired or is not valid. Request a new code.', 'RESET_CODE_EXPIRED');
    }

    // Spend one attempt atomically before checking, so parallel guesses
    // can't get more tries than the code allows.
    const attempt = await OTP.findOneAndUpdate(
      { _id: record._id, isUsed: false, attempts: { $lt: record.maxAttempts } },
      { $inc: { attempts: 1 } },
      { new: true }
    );
    if (!attempt) return refuse('Too many incorrect attempts. Request a new code.', 'RESET_CODE_LOCKED');

    if (!verifyOTP(otp, attempt.otp)) {
      const left = attempt.maxAttempts - attempt.attempts;
      return left > 0
        ? refuse(`That code is not correct. ${left} attempt${left === 1 ? '' : 's'} left.`)
        : refuse('Too many incorrect attempts. Request a new code.', 'RESET_CODE_LOCKED');
    }

    const user = await User.findOne({ email }).select('+password');
    if (!canResetPassword(user)) {
      return refuse('This code has expired or is not valid. Request a new code.', 'RESET_CODE_EXPIRED');
    }

    // Only one request may use the code.
    const claimed = await OTP.findOneAndUpdate({ _id: record._id, isUsed: false }, { isUsed: true });
    if (!claimed) return refuse('This code has already been used. Request a new code.', 'RESET_CODE_EXPIRED');

    user.password = newPassword;
    await user.save();
    await OTP.deleteMany({ email, type: 'password_reset' });

    res.status(200).json({ status: 'success', message: 'Your password has been changed. You can now sign in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while resetting your password' });
  }
});

// @route   POST /api/auth/login
// @desc    Login user
// @access  Public
// Failed attempts are rate limited (middleware/loginRateLimit.js); successful
// sign-ins never count.
router.post('/login', loginRateLimit, loginValidation, validate, async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Check for user
    const user = await User.findOne({ email }).select('+password');
    
    if (!user) {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid credentials'
      });
    }

    // An invited account has no password yet — there is nothing to compare.
    if (user.status === 'invited') {
      return res.status(403).json({
        status: 'error',
        message: isLive(user.invitation)
          ? 'Your account setup is not complete. Open the invitation email and use its link to set a password.'
          : 'Your account setup is not complete and your invitation has expired. Ask your administrator to send a new one.',
        code: 'INVITATION_PENDING'
      });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    
    if (!isMatch) {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid credentials'
      });
    }
    
    // Update last login
    await user.updateLastLogin();
    // Signing in marks the linked employee present for the day.
    if (!isCarbonOwner(user)) await markPresentOnLogin(user);
    
    // Generate token and send response
    await attachEntitlement(user);
    sendTokenResponse(user, 200, res, 'Login successful');
    
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error during login'
    });
  }
});

// @route   GET /api/auth/me
// @desc    Get current logged-in user
// @access  Private
router.get('/me', protect, async (req, res) => {
  try {
    // A session can outlast the day it started on, so opening the app on a
    // new day counts as that day's sign-in.
    if (!isCarbonOwner(req.user)) await markPresentOnLogin(req.user);
    await attachEntitlement(req.user);
    res.status(200).json({
      status: 'success',
      data: {
        user: req.user.generateProfile()
      }
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching user data'
    });
  }
});

// @route   POST /api/auth/logout
// @desc    Logout user
// @access  Private
router.post('/logout', protect, async (req, res) => {
  try {
    if (!isCarbonOwner(req.user)) await markCheckOutOnLogout(req.user);
    res.cookie('token', 'none', {
      expires: new Date(Date.now() + 10 * 1000),
      httpOnly: true
    });
    
    res.status(200).json({
      status: 'success',
      message: 'Logged out successfully'
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error during logging out'
    });
  }
});

// @route   PUT /api/auth/profile
// @desc    Update user profile
// @access  Private
router.put('/profile', protect, [
  body('fullName').optional({ values: 'falsy' }).notEmpty().trim(),
  body('phone').optional({ values: 'falsy' }).matches(/^\+?[\d\s()-]{7,20}$/).withMessage('Enter a valid phone number'),
], validate, async (req, res) => {
  try {
    const allowedUpdates = ['fullName', 'phone', 'companyName', 'preferences'];
    const updates = {};
    
    Object.keys(req.body).forEach(key => {
      if (allowedUpdates.includes(key)) {
        updates[key] = req.body[key];
      }
    });
    
    const user = await User.findByIdAndUpdate(
      req.user._id,
      updates,
      { new: true, runValidators: true }
    );
    
    res.status(200).json({
      status: 'success',
      message: 'Profile updated successfully',
      data: {
        user: user.generateProfile()
      }
    });
    
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while updating profile'
    });
  }
});

// @route   PUT /api/auth/password
// @desc    Update password
// @access  Private
router.put('/password', protect, [
  body('currentPassword').notEmpty().withMessage('Current password is required'),
  body('newPassword').isLength({ min: 6 }).withMessage('New password must be at least 6 characters'),
], validate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    // Get user with password
    const user = await User.findById(req.user._id).select('+password');
    
    // Check current password
    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({
        status: 'error',
        message: 'Current password is incorrect'
      });
    }
    
    // Update password
    user.password = newPassword;
    await user.save();
    
    res.status(200).json({
      status: 'success',
      message: 'Password updated successfully'
    });
    
  } catch (error) {
    console.error('Password update error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while updating password'
    });
  }
});

// @route   GET /api/auth/users
// @desc    Get all users in the same dataScope (admin only)
// @access  Private/Admin
router.get('/users', protect, async (req, res) => {
  try {
    // Only admin and manager can view all users
    if (!['admin', 'manager'].includes(req.user.role)) {
      return res.status(403).json({
        status: 'error',
        message: 'Not authorized to access this resource'
      });
    }

    // Filter by dataScope to ensure data isolation
    // Fallback to empty list if user doesn't have dataScope yet
    const query = req.user.dataScope
      ? { isActive: true, dataScope: req.user.dataScope }
      : { isActive: true, _id: null }; // Return empty results during migration

    const users = await User.find(query)
      .select('-password')
      .sort({ createdAt: -1 });

    res.status(200).json({
      status: 'success',
      data: {
        users: users.map(user => user.generateProfile())
      }
    });

  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching users'
    });
  }
});

module.exports = router;
