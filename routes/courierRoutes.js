const express = require('express');
const router = express.Router();
const {
  testPosAuth,
  getCourierStatus,
  previewOrderPayload,
  createPosShipment,
  getConsignmentLabel,
  getShipmentTracking,
  syncShipmentTracking,
  cancelPosShipment,
  previewBulkOrdersPayload,
  createBulkPosShipments,
  previewPickupPayload,
  createPosPickup,
  rawCreatePickup,
  rawCreateOrder,
  rawBulkCreateOrder,
  rawCancelOrder,
  reschedulePosPickup,
  cancelPosPickup,
  rawReschedulePickup,
  rawCancelPickup,
  getPickupAddresses,
  savePickupAddress
} = require('../controllers/courierController');
const { protect, adminOnly } = require('../middleware/authMiddleware');

// All courier routes require admin authentication
router.use(protect, adminOnly);

// 1. Integration status & environment inspection
router.get('/status', getCourierStatus);

// 2. Test OAuth2 Authentication token generation
router.get('/test-auth', testPosAuth);

// 3. Single Order Operations
router.post('/orders/:orderId/preview-payload', previewOrderPayload);
router.post('/orders/:orderId/create-shipment', createPosShipment);
router.get('/orders/:orderId/label', getConsignmentLabel);
router.get('/orders/:orderId/tracking', getShipmentTracking);
router.post('/orders/:orderId/sync-tracking', syncShipmentTracking);
router.post('/orders/:orderId/cancel-shipment', cancelPosShipment);

// 4. Bulk Orders Operations (POST /api/order/v2.1/bulk-create)
router.post('/bulk/preview-payload', previewBulkOrdersPayload);
router.post('/bulk/create-shipments', createBulkPosShipments);

// 5. Courier Pickup Operations (POST /api/pickup/create)
router.get('/pickup-addresses', getPickupAddresses);
router.post('/pickup-addresses', savePickupAddress);
router.put('/pickup-addresses/:addressId', savePickupAddress);
router.post('/pickup/preview-payload', previewPickupPayload);
router.post('/pickup/create', createPosPickup);
router.post('/pickup/re-schedule', reschedulePosPickup);
router.post('/pickup/reschedule', reschedulePosPickup);
router.post('/pickup/cancel', cancelPosPickup);
router.post('/raw-create-pickup', rawCreatePickup);
router.post('/raw-reschedule-pickup', rawReschedulePickup);
router.post('/raw-cancel-pickup', rawCancelPickup);

// 6. Raw ad-hoc test payload endpoints
router.post('/raw-create-order', rawCreateOrder);
router.post('/raw-bulk-create-order', rawBulkCreateOrder);
router.post('/raw-cancel-order', rawCancelOrder);

module.exports = router;

