const express = require('express');
const router = express.Router();
const {
  login,
  loginAdmin,
  loginCustomer,
  registerUser,
  registerCustomer,
  registerAdmin,
  getMe,
  updateProfile,
  matchUserOrders,
  getAllCustomers
} = require('../controllers/authController');
const { protect, adminOnly } = require('../middleware/authMiddleware');

// Universal Auth Routes (backward-compatible)
router.post('/login', login);
router.post('/register', registerCustomer);

// Dedicated Customer Routes (Customer Schema)
router.post('/customer/login', loginCustomer);
router.post('/customer/register', registerCustomer);

// Dedicated Admin Routes (Admin Schema)
router.post('/admin/login', loginAdmin);
router.post('/admin/register', protect, adminOnly, registerAdmin);

// Admin-only customer directory
router.get('/customers', protect, adminOnly, getAllCustomers);

// Authenticated User Profile Routes (Customer or Admin)
router.get('/me', protect, getMe);
router.put('/profile', protect, updateProfile);
router.post('/match-orders', protect, matchUserOrders);

module.exports = router;
