const express = require('express');
const router = express.Router();
const {
  createOrder,
  getMyOrders,
  getOrderByIdentifier,
  trackOrder,
  lookupGuestOrder,
  clearOrdersForTesting
} = require('../controllers/orderController');
const { protect } = require('../middleware/authMiddleware');

// Optional protect middleware: sets req.user if Bearer token is provided
const optionalProtect = async (req, res, next) => {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    return protect(req, res, next);
  }
  next();
};

// Customer order creation (with optional authentication to auto-link customer)
router.post('/', optionalProtect, createOrder);

// Authenticated customer order history
router.get('/my-orders', protect, getMyOrders);

// Testing API: Clear orders database (Testing phase only - Supports GET, POST, DELETE)
router.get('/testing/clear', clearOrdersForTesting);
router.delete('/testing/clear', clearOrdersForTesting);
router.post('/testing/clear', clearOrdersForTesting);

// Guest order verification lookup
router.post('/lookup', lookupGuestOrder);

// Public tracking lookup
router.get('/track/:identifier', trackOrder);

// Single order details (Public with query verification / Protected for owner or admin)
router.get('/:identifier', optionalProtect, getOrderByIdentifier);

module.exports = router;
