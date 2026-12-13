const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Customer = require('../models/Customer');
const User = require('../models/User');

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      // Extract token from Bearer header
      token = req.headers.authorization.split(' ')[1];

      // Verify token
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'clothing_shop_admin_secret_key_2026');

      let user = null;

      // 1. Identify schema by token payload metadata
      if (
        decoded.userType === 'admin' ||
        ['admin', 'staff', 'superadmin'].includes(decoded.role)
      ) {
        user = await Admin.findById(decoded.id).select('-password');
      } else if (
        decoded.userType === 'customer' ||
        decoded.role === 'customer'
      ) {
        user = await Customer.findById(decoded.id).select('-password');
      }

      // 2. Fallbacks if role/userType was omitted in legacy token
      if (!user) {
        user = await Admin.findById(decoded.id).select('-password');
      }
      if (!user) {
        user = await Customer.findById(decoded.id).select('-password');
      }
      if (!user) {
        user = await User.findById(decoded.id).select('-password');
      }

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Not authorized, user account not found'
        });
      }

      // Check if account is active (for admin/customer status)
      if (user.isActive === false || user.status === 'blocked') {
        return res.status(403).json({
          success: false,
          message: 'Account has been deactivated or suspended.'
        });
      }

      req.user = user;
      req.userType = user.role === 'customer' ? 'customer' : 'admin';

      next();
    } catch (error) {
      console.error('JWT Auth Error:', error.message);
      return res.status(401).json({
        success: false,
        message: 'Not authorized, token failed or expired'
      });
    }
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided'
    });
  }
};

const adminOnly = (req, res, next) => {
  if (
    req.user &&
    (req.user.role === 'admin' ||
      req.user.role === 'superadmin' ||
      req.user.role === 'staff')
  ) {
    next();
  } else {
    res.status(403).json({
      success: false,
      message: 'Access denied: Admin credentials required'
    });
  }
};

const customerOnly = (req, res, next) => {
  if (req.user && req.user.role === 'customer') {
    next();
  } else {
    res.status(403).json({
      success: false,
      message: 'Access denied: Customer account required'
    });
  }
};

module.exports = { protect, adminOnly, customerOnly };

