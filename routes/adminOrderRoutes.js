const express = require('express');
const router = express.Router();
const {
  getAdminOrders,
  getAdminOrderById,
  updateOrderStatus,
  updateShipmentDetails,
  updatePaymentStatus,
  cancelOrder
} = require('../controllers/adminOrderController');
const { clearOrdersForTesting } = require('../controllers/orderController');
const { protect, adminOnly } = require('../middleware/authMiddleware');

// All admin order routes require JWT protect and admin role
router.use(protect, adminOnly);

// List & filter all orders
router.get('/', getAdminOrders);

// Clear all orders (Testing & Admin Reset - Supports DELETE and POST)
router.delete('/clear-all', clearOrdersForTesting);
router.post('/clear-all', clearOrdersForTesting);

// View order details
router.get('/:id', getAdminOrderById);

// Update order status
router.patch('/:id/status', updateOrderStatus);

// Update shipment details & tracking number
router.patch('/:id/shipment', updateShipmentDetails);

// Update payment status (e.g. mark COD collected)
router.patch('/:id/payment-status', updatePaymentStatus);

// Cancel order and restore inventory
router.post('/:id/cancel', cancelOrder);

module.exports = router;
