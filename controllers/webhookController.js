const Order = require('../models/Order');
const posTrackingService = require('../services/tracking/posMalaysiaTrackingService');

// @desc    Receive and process Pos Malaysia / SendParcel PRO Tracking Webhook
// @route   POST /api/webhooks/pos-malaysia/tracking
// @access  Public (Webhook signature verified)
const handlePosMalaysiaWebhook = async (req, res) => {
  try {
    console.log('[Pos Malaysia Webhook] Incoming event received:', JSON.stringify(req.body));

    // 1. Signature Verification
    const sigCheck = posTrackingService.verifyWebhookSignature(req);
    if (!sigCheck.valid) {
      console.warn('[Pos Malaysia Webhook] Signature verification failed:', sigCheck.reason);
      return res.status(401).json({
        success: false,
        message: `Webhook verification failed: ${sigCheck.reason}`
      });
    }

    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({
        success: false,
        message: 'Empty or invalid JSON payload'
      });
    }

    // Support single event, nested data object, or batch events array from SendParcel PRO
    const rawEvents = Array.isArray(payload.events)
      ? payload.events
      : (Array.isArray(payload.data)
        ? payload.data
        : (payload.data && typeof payload.data === 'object' ? [payload.data] : [payload]));

    const results = [];

    for (const rawEvt of rawEvents) {
      // Extract tracking number or order reference (supports both camelCase & Pos Malaysia snake_case)
      const trackingNumber = String(
        rawEvt.tracking_number ||
        rawEvt.tracking_no ||
        rawEvt.connote_no ||
        rawEvt.consignment_no ||
        rawEvt.trackingNumber ||
        rawEvt.consignmentNo ||
        rawEvt.connoteNumber ||
        payload.tracking_number ||
        payload.tracking_no ||
        payload.trackingNumber ||
        payload.consignmentNo ||
        ''
      ).trim();

      const orderRef = String(
        rawEvt.merchant_order_number ||
        rawEvt.merchant_reference_number ||
        rawEvt.order_number ||
        rawEvt.orderReference ||
        rawEvt.orderRef ||
        rawEvt.orderId ||
        payload.merchant_order_number ||
        payload.order_number ||
        payload.orderReference ||
        payload.orderId ||
        ''
      ).trim();

      if (!trackingNumber && !orderRef) {
        continue;
      }

      // Find order in MongoDB
      const order = await Order.findOne({
        $or: [
          ...(trackingNumber ? [{ 'shipment.trackingNumber': trackingNumber }, { 'shipment.trackingNumbers': trackingNumber }] : []),
          ...(orderRef ? [{ orderNumber: orderRef.toUpperCase() }] : [])
        ]
      });

      if (!order) {
        console.warn(`[Pos Malaysia Webhook] No matching order found for tracking '${trackingNumber}' / order '${orderRef}'`);
        continue;
      }

      // Normalize event
      const parsedEvent = posTrackingService.normalizeScanEvent(rawEvt);

      // Check idempotency (prevent duplicate scan events)
      if (posTrackingService.isDuplicateEvent(order.shipment.events, parsedEvent)) {
        console.log(`[Pos Malaysia Webhook] Duplicate scan event ignored for order ${order.orderNumber}`);
        results.push({ orderNumber: order.orderNumber, status: 'skipped_duplicate' });
        continue;
      }

      // Append tracking event
      order.shipment.events.push({
        eventId: parsedEvent.eventId,
        status: parsedEvent.status,
        location: parsedEvent.location,
        description: parsedEvent.description,
        timestamp: parsedEvent.timestamp,
        source: 'webhook',
        rawPayload: rawEvt
      });

      // Update shipment tracking number if not yet set
      if (trackingNumber && !order.shipment.trackingNumber) {
        order.shipment.trackingNumber = trackingNumber;
        order.shipment.trackingUrl = posTrackingService.getTrackingUrl(trackingNumber);
      }

      // Safe state transition if valid
      if (parsedEvent.orderStatusTransition && order.orderStatus !== 'Cancelled') {
        const newStatus = parsedEvent.orderStatusTransition;
        if (order.orderStatus !== newStatus) {
          order.orderStatus = newStatus;
          order.statusHistory.push({
            status: newStatus,
            note: `Updated via Pos Malaysia Webhook: ${parsedEvent.description}`,
            changedAt: new Date(),
            changedBy: 'Pos Malaysia Webhook'
          });
        }
      }

      // If delivered
      if (parsedEvent.status === 'Delivered') {
        if (!order.shipment.deliveredAt) {
          order.shipment.deliveredAt = parsedEvent.timestamp || new Date();
        }
        if (String(order.paymentMethod || 'COD').toUpperCase() === 'COD' && order.paymentStatus === 'Pending') {
          order.paymentStatus = 'Paid';
          order.paymentDetails = {
            ...(order.paymentDetails?.toObject ? order.paymentDetails.toObject() : (order.paymentDetails || {})),
            paidAt: order.shipment.deliveredAt,
            collectedBy: 'Pos Malaysia COD Courier'
          };
        }
      }

      await order.save();
      results.push({ orderNumber: order.orderNumber, status: 'updated' });
      console.log(`[Pos Malaysia Webhook] Successfully processed event for order ${order.orderNumber} -> ${parsedEvent.status}`);
    }

    return res.status(200).json({
      success: true,
      message: 'Pos Malaysia tracking webhook processed successfully',
      processed: results.length,
      results
    });
  } catch (error) {
    console.error('[Pos Malaysia Webhook Error]:', error);
    // Webhook should return safe 500 without leaking internals
    return res.status(500).json({
      success: false,
      message: 'Error processing tracking webhook'
    });
  }
};

// @desc    Webhook Verification / Health check endpoint for SendParcel PRO dashboard registration
// @route   GET /api/webhooks/pos-malaysia/tracking
// @access  Public
const verifyWebhookEndpoint = (req, res) => {
  return res.status(200).json({
    status: 'ACTIVE',
    service: 'Pos Malaysia / SendParcel PRO Tracking Webhook Handler',
    endpoint: '/api/webhooks/pos-malaysia/tracking',
    supportedMethods: ['POST'],
    timestamp: new Date().toISOString()
  });
};

module.exports = {
  handlePosMalaysiaWebhook,
  verifyWebhookEndpoint
};
