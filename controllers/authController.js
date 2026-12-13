const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Customer = require('../models/Customer');
const User = require('../models/User');
const Order = require('../models/Order');
const emailService = require('../services/email/emailService');

const generateToken = (id, role = 'customer', userType = 'customer') => {
  return jwt.sign(
    { id, role, userType },
    process.env.JWT_SECRET || 'clothing_shop_admin_secret_key_2026',
    { expiresIn: process.env.JWT_EXPIRE || '30d' }
  );
};

const formatCustomerResponse = (customer) => {
  const addresses = customer.addresses || [];
  const defaultAddr = addresses.find(a => a.isDefault) || addresses[0] || {};

  return {
    id: customer._id,
    _id: customer._id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone || '',
    role: 'customer',
    userType: 'customer',
    avatar: customer.avatar || '',
    status: customer.status || 'active',
    addresses: addresses,
    defaultAddress: {
      fullName: defaultAddr.fullName || customer.name,
      phone: defaultAddr.phone || customer.phone || '',
      street: defaultAddr.address || '',
      city: defaultAddr.city || '',
      state: defaultAddr.state || 'Selangor',
      postalCode: defaultAddr.postcode || '',
      country: defaultAddr.country || 'Malaysia'
    },
    totalOrders: customer.totalOrders || 0,
    totalSpent: customer.totalSpent || 0,
    isVerified: customer.isVerified || false,
    createdAt: customer.createdAt
  };
};

const formatAdminResponse = (admin) => {
  return {
    id: admin._id,
    _id: admin._id,
    name: admin.name,
    email: admin.email,
    phone: admin.phone || '',
    role: admin.role,
    userType: 'admin',
    avatar: admin.avatar || '',
    permissions: admin.permissions || ['all'],
    isActive: admin.isActive !== false,
    lastLogin: admin.lastLogin,
    createdAt: admin.createdAt
  };
};

const formatUserResponse = (user) => {
  if (!user) return null;
  if (user.role === 'customer') {
    return formatCustomerResponse(user);
  }
  return formatAdminResponse(user);
};

const linkGuestOrders = async (customer) => {
  if (!customer || !customer._id) return 0;
  try {
    const userEmail = (customer.email || '').toLowerCase().trim();
    const userPhone = (customer.phone || '').trim();

    const conditions = [];
    if (userEmail) {
      conditions.push({ 'customerDetails.email': new RegExp('^' + userEmail + '$', 'i') });
    }
    if (userPhone && userPhone.length >= 8) {
      conditions.push({ 'customerDetails.phone': userPhone });
    }

    if (conditions.length === 0) return 0;

    const updateRes = await Order.updateMany(
      {
        $and: [
          { $or: conditions },
          { $or: [{ userId: null }, { userId: { $exists: false } }] }
        ]
      },
      {
        $set: { userId: customer._id }
      }
    );

    const count = updateRes.modifiedCount || updateRes.nModified || 0;
    if (count > 0) {
      console.log(`[Auth] Linked ${count} previous guest orders to customer ${customer.email}`);
    }

    // Refresh totals on Customer schema
    const totalOrdersCount = await Order.countDocuments({ userId: customer._id });
    const customerOrders = await Order.find({ userId: customer._id }).select('totalAmount');
    const totalSpent = customerOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);

    customer.totalOrders = totalOrdersCount;
    customer.totalSpent = Number(totalSpent.toFixed(2));
    await customer.save({ validateBeforeSave: false });

    return count;
  } catch (err) {
    console.warn('[Auth] Error linking guest orders:', err.message);
    return 0;
  }
};

// Universal Login: Handles both Admin and Customer credentials
const login = async (req, res) => {
  try {
    const { email, password, role, userType } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email and password'
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const targetType = (userType || role || '').toLowerCase();

    let account = null;
    let detectedType = null;

    if (targetType === 'admin' || targetType === 'staff' || targetType === 'superadmin') {
      account = await Admin.findOne({ email: cleanEmail });
      detectedType = 'admin';
    } else if (targetType === 'customer') {
      account = await Customer.findOne({ email: cleanEmail });
      detectedType = 'customer';
    } else {
      // Auto-detect: Check Admin first, then Customer
      account = await Admin.findOne({ email: cleanEmail });
      if (account) {
        detectedType = 'admin';
      } else {
        account = await Customer.findOne({ email: cleanEmail });
        if (account) {
          detectedType = 'customer';
        }
      }
    }

    // Legacy fallback check on User model if not found in separate collections
    if (!account) {
      const legacyUser = await User.findOne({ email: cleanEmail });
      if (legacyUser) {
        const isLegacyMatch = await legacyUser.matchPassword(password);
        if (isLegacyMatch) {
          if (legacyUser.role === 'admin' || legacyUser.role === 'staff') {
            account = await Admin.create({
              name: legacyUser.name,
              email: legacyUser.email,
              password: legacyUser.password,
              role: legacyUser.role || 'admin',
              phone: legacyUser.phone || ''
            });
            detectedType = 'admin';
          } else {
            account = await Customer.create({
              name: legacyUser.name,
              email: legacyUser.email,
              password: legacyUser.password,
              phone: legacyUser.phone || '',
              addresses: legacyUser.addresses || []
            });
            detectedType = 'customer';
          }
        }
      }
    }

    if (!account) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    let isMatch = await account.matchPassword(password);
    if (!isMatch) {
      // If no explicit targetType was given and Admin password check failed,
      // verify if a Customer account exists with the same email
      if (!targetType && detectedType === 'admin') {
        const customerAccount = await Customer.findOne({ email: cleanEmail });
        if (customerAccount && (await customerAccount.matchPassword(password))) {
          account = customerAccount;
          detectedType = 'customer';
          isMatch = true;
        }
      }
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: 'Invalid email or password'
        });
      }
    }

    // Check active status
    if (account.isActive === false || account.status === 'blocked') {
      return res.status(403).json({
        success: false,
        message: 'This account has been deactivated or blocked.'
      });
    }

    account.lastLogin = new Date();
    await account.save({ validateBeforeSave: false });

    const roleName = account.role || (detectedType === 'admin' ? 'admin' : 'customer');
    const token = generateToken(account._id, roleName, detectedType);
    let matchedOrdersCount = 0;

    if (detectedType === 'customer') {
      matchedOrdersCount = await linkGuestOrders(account);
    }

    return res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      user: formatUserResponse(account),
      matchedOrdersCount
    });
  } catch (error) {
    console.error('Login Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during login',
      error: error.message
    });
  }
};

// Dedicated Customer Login
const loginCustomer = async (req, res) => {
  req.body.userType = 'customer';
  return login(req, res);
};

// Dedicated Admin Login (aliased to loginAdmin for backwards compatibility)
const loginAdmin = async (req, res) => {
  req.body.userType = 'admin';
  return login(req, res);
};

// Customer Registration (registers strictly in Customer schema)
const registerCustomer = async (req, res) => {
  try {
    const { name, email, phone, password, address, city, state, postcode, defaultAddress } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, and password.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const existing = await Customer.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A customer account with this email address already exists.'
      });
    }

    const defaultAddresses = [];
    if (defaultAddress && (defaultAddress.street || defaultAddress.address)) {
      defaultAddresses.push({
        fullName: defaultAddress.fullName || name.trim(),
        phone: defaultAddress.phone || phone || '',
        address: (defaultAddress.street || defaultAddress.address || '').trim(),
        city: (defaultAddress.city || '').trim(),
        state: (defaultAddress.state || 'Selangor').trim(),
        postcode: (defaultAddress.postalCode || defaultAddress.postcode || '').trim(),
        country: defaultAddress.country || 'Malaysia',
        isDefault: true
      });
    } else if (address && city && state && postcode) {
      defaultAddresses.push({
        fullName: name.trim(),
        phone: phone || '',
        address: address.trim(),
        city: city.trim(),
        state: state.trim(),
        postcode: postcode.trim(),
        country: 'Malaysia',
        isDefault: true
      });
    }

    const customer = await Customer.create({
      name: name.trim(),
      email: cleanEmail,
      phone: (phone || (defaultAddress && defaultAddress.phone) || '').trim(),
      password,
      role: 'customer',
      addresses: defaultAddresses
    });

    const token = generateToken(customer._id, 'customer', 'customer');
    const matchedOrdersCount = await linkGuestOrders(customer);

    // Send Welcome Email asynchronously
    emailService.sendWelcomeEmail(customer).catch(e => console.warn('[Email] Welcome email error:', e.message));

    return res.status(201).json({
      success: true,
      message: 'Registration successful! Welcome to Chennai Silk Palace.',
      token,
      user: formatCustomerResponse(customer),
      matchedOrdersCount
    });
  } catch (error) {
    console.error('Registration Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during registration',
      error: error.message
    });
  }
};

// Aliased for backwards compatibility
const registerUser = registerCustomer;

// Admin Registration (creates new admin/staff in Admin schema)
const registerAdmin = async (req, res) => {
  try {
    const { name, email, password, phone, role, permissions } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters'
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const existing = await Admin.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'An admin account with this email address already exists.'
      });
    }

    const admin = await Admin.create({
      name: name.trim(),
      email: cleanEmail,
      password,
      phone: (phone || '').trim(),
      role: role && ['admin', 'staff', 'superadmin'].includes(role) ? role : 'admin',
      permissions: Array.isArray(permissions) ? permissions : ['all']
    });

    return res.status(201).json({
      success: true,
      message: 'Admin account created successfully',
      admin: formatAdminResponse(admin)
    });
  } catch (error) {
    console.error('Admin Registration Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error creating admin account',
      error: error.message
    });
  }
};

// Get current logged-in profile (Customer or Admin)
const getMe = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(404).json({
        success: false,
        message: 'Profile not found'
      });
    }

    return res.status(200).json({
      success: true,
      user: formatUserResponse(req.user)
    });
  } catch (error) {
    console.error('GetMe Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve profile'
    });
  }
};

// Update profile (Customer or Admin)
const updateProfile = async (req, res) => {
  try {
    const { name, phone, addresses, defaultAddress, password, avatar } = req.body;
    let user = req.user;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User account not found'
      });
    }

    if (name) user.name = name.trim();
    if (phone !== undefined) user.phone = phone.trim();
    if (avatar !== undefined) user.avatar = avatar;

    if (user.role === 'customer') {
      if (defaultAddress && (defaultAddress.street || defaultAddress.address)) {
        user.addresses = [
          {
            fullName: defaultAddress.fullName || user.name,
            phone: defaultAddress.phone || user.phone || '',
            address: (defaultAddress.street || defaultAddress.address || '').trim(),
            city: (defaultAddress.city || '').trim(),
            state: (defaultAddress.state || 'Selangor').trim(),
            postcode: (defaultAddress.postalCode || defaultAddress.postcode || '').trim(),
            country: defaultAddress.country || 'Malaysia',
            isDefault: true
          }
        ];
      } else if (Array.isArray(addresses)) {
        user.addresses = addresses;
      }
    }

    if (password && password.length >= 6) {
      user.password = password;
    }

    await user.save();

    let matchedOrdersCount = 0;
    if (user.role === 'customer') {
      matchedOrdersCount = await linkGuestOrders(user);
    }

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: formatUserResponse(user),
      matchedOrdersCount
    });
  } catch (error) {
    console.error('Update Profile Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update profile',
      error: error.message
    });
  }
};

// Match and link guest orders for Customer
const matchUserOrders = async (req, res) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }

    const linkedCount = await linkGuestOrders(user);

    return res.status(200).json({
      success: true,
      message: `Successfully matched and linked ${linkedCount} previous orders to your account.`,
      matchedOrdersCount: linkedCount,
      linkedCount
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error matching orders',
      error: error.message
    });
  }
};

// Admin list all customers
const getAllCustomers = async (req, res) => {
  try {
    const customers = await Customer.find().select('-password').sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      count: customers.length,
      customers: customers.map(formatCustomerResponse)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve customer accounts',
      error: error.message
    });
  }
};

module.exports = {
  login,
  loginAdmin,
  loginCustomer,
  registerUser,
  registerCustomer,
  registerAdmin,
  getMe,
  updateProfile,
  matchUserOrders,
  getAllCustomers,
  formatCustomerResponse,
  formatAdminResponse,
  formatUserResponse
};
