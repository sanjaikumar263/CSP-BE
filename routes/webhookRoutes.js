const express = require('express');
const router = express.Router();
const {
  handlePosMalaysiaWebhook,
  verifyWebhookEndpoint
} = require('../controllers/webhookController');

// Pos Malaysia / SendParcel PRO Tracking Webhook
router.post('/pos-malaysia/tracking', handlePosMalaysiaWebhook);
router.get('/pos-malaysia/tracking', verifyWebhookEndpoint);

module.exports = router;
