const express = require('express');
const router = express.Router();
const {
  handleIPay88Response,
  handleIPay88BackendPost,
  requeryIPay88Order,
  retryIPay88Payment,
  getIPay88Health
} = require('../controllers/paymentController');

// Health / readiness check
router.get('/ipay88/status', getIPay88Health);
router.get('/ipay88/response', getIPay88Health);
router.get('/ipay88/backend', getIPay88Health);

// iPay88 Browser Redirect ResponseURL (HTTPS Form POST)
router.post('/ipay88/response', handleIPay88Response);

// iPay88 Server-to-Server BackendURL (HTTPS Form POST -> plain text "RECEIVEOK")
router.post('/ipay88/backend', handleIPay88BackendPost);

// iPay88 Server Re-query & Payment Retry
router.post('/ipay88/requery/:identifier', requeryIPay88Order);
router.post('/ipay88/retry/:identifier', retryIPay88Payment);

module.exports = router;
