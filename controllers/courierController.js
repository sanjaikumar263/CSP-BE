const posAuthService = require('../services/courier/posMalaysiaAuthService');
const posClient = require('../services/courier/posMalaysiaClient');
const posOrderService = require('../services/courier/posMalaysiaOrderService');
const posPickupService = require('../services/courier/posMalaysiaPickupService');
const posTrackingService = require('../services/tracking/posMalaysiaTrackingService');
const Order = require('../models/Order');

// @desc    Test Pos Malaysia OAuth2 Authentication (Stage/Prod)
// @route   GET /api/admin/courier/test-auth
// @access  Private (Admin Only)
const testPosAuth = async (req, res) => {
  try {
    const result = await posAuthService.testAuth();
    const httpStatus = result.success ? 200 : (result.statusCode || 400);

    return res.status(httpStatus).json(result);
  } catch (error) {
    console.error('[Courier Controller] Test Auth Exception:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to execute authentication test',
      error: error.message
    });
  }
};

// @desc    Get Current Courier Integration Status & Environment
// @route   GET /api/admin/courier/status
// @access  Private (Admin Only)
const getCourierStatus = async (req, res) => {
  const env = posAuthService.getEnvironment();
  const baseUrl = posAuthService.getBaseUrl();
  const isConfigured = posAuthService.isConfigured();
  const accountNumberConfigured = Boolean(
    process.env.POS_MALAYSIA_ACCOUNT_NUMBER || process.env.COURIER_ACCOUNT_NUMBER
  );

  return res.status(200).json({
    success: true,
    provider: 'Pos Malaysia',
    environment: env,
    baseUrl,
    isConfigured,
    accountNumberConfigured
  });
};

// @desc    Preview Pos Malaysia JSON Payload for an existing order before sending
// @route   POST /api/admin/courier/orders/:orderId/preview-payload
// @access  Private (Admin Only)
const previewOrderPayload = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const payload = await posOrderService.buildOrderPayload(order, req.body || {});

    return res.status(200).json({
      success: true,
      orderNumber: order.orderNumber,
      payload
    });
  } catch (error) {
    console.error('[Courier Controller] Preview Payload Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to build Pos Malaysia payload',
      error: error.message
    });
  }
};

// @desc    Create Pos Malaysia Consignment / Order for an existing store order
// @route   POST /api/admin/courier/orders/:orderId/create-shipment
// @access  Private (Admin Only)
const createPosShipment = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const options = {
      ...(req.body || {}),
      adminName: req.user?.name || 'Admin'
    };

    const result = await posOrderService.createPosOrder(order, options);

    return res.status(200).json({
      success: true,
      message: `Pos Malaysia consignment created successfully! Tracking: ${result.trackingNumber}`,
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Create Shipment Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to create Pos Malaysia shipment',
      details: error.response || null
    });
  }
};

// @desc    Get Consignment Label (PDF/JPEG) for an order
// @route   GET /api/admin/courier/orders/:orderId/label
// @access  Private (Admin Only)
const getConsignmentLabel = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const labelUrl = order.shipment?.consignmentPdf;
    if (!labelUrl) {
      return res.status(404).json({
        success: false,
        message: 'No consignment label found for this order. Please generate shipment first.'
      });
    }

    // If download/redirect requested:
    if (req.query.redirect === 'true') {
      return res.redirect(labelUrl);
    }

    return res.status(200).json({
      success: true,
      orderNumber: order.orderNumber,
      trackingNumber: order.shipment?.trackingNumber,
      routingCode: order.shipment?.routingCode,
      labelUrl
    });
  } catch (error) {
    console.error('[Courier Controller] Get Label Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve consignment label',
      error: error.message
    });
  }
};

// @desc    Get Real-Time Tracking & Scan Timeline for an order
// @route   GET /api/admin/courier/orders/:orderId/tracking
// @access  Private (Admin Only)
const getShipmentTracking = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const trackingNumber = order.shipment?.trackingNumber;
    const trackingUrl = order.shipment?.trackingUrl || posTrackingService.getTrackingUrl(trackingNumber);

    return res.status(200).json({
      success: true,
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      trackingNumber: trackingNumber || null,
      trackingUrl,
      provider: order.shipment?.provider || 'Pos Malaysia',
      serviceName: order.shipment?.serviceName || 'Pos Laju Domestic Standard',
      dispatchedAt: order.shipment?.dispatchedAt || null,
      deliveredAt: order.shipment?.deliveredAt || null,
      events: order.shipment?.events || []
    });
  } catch (error) {
    console.error('[Courier Controller] Get Tracking Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve shipment tracking',
      error: error.message
    });
  }
};

// @desc    Preview Pos Malaysia Bulk Order Payload (/api/order/v2.1/bulk-create)
// @route   POST /api/admin/courier/bulk/preview-payload
// @access  Private (Admin Only)
const previewBulkOrdersPayload = async (req, res) => {
  try {
    const { orderIds = [], filters = {} } = req.body;
    let query = {};

    if (Array.isArray(orderIds) && orderIds.length > 0) {
      query._id = { $in: orderIds };
    } else if (filters.orderStatus) {
      query.orderStatus = filters.orderStatus;
    } else {
      query.orderStatus = { $in: ['Pending', 'Confirmed', 'Processing', 'Packed'] };
    }

    const orders = await Order.find(query).limit(50);
    if (orders.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No orders found matching criteria for bulk consignment creation'
      });
    }

    const payload = await posOrderService.buildBulkOrderPayload(orders, req.body || {});

    return res.status(200).json({
      success: true,
      totalOrders: orders.length,
      payload
    });
  } catch (error) {
    console.error('[Courier Controller] Preview Bulk Payload Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to build Pos Malaysia bulk payload',
      error: error.message
    });
  }
};

// @desc    Submit Bulk Orders to Pos Malaysia (/api/order/v2.1/bulk-create)
// @route   POST /api/admin/courier/bulk/create-shipments
// @access  Private (Admin Only)
const createBulkPosShipments = async (req, res) => {
  try {
    const { orderIds = [], filters = {} } = req.body;
    let query = {};

    if (Array.isArray(orderIds) && orderIds.length > 0) {
      query._id = { $in: orderIds };
    } else if (filters.orderStatus) {
      query.orderStatus = filters.orderStatus;
    } else {
      query.orderStatus = { $in: ['Pending', 'Confirmed', 'Processing', 'Packed'] };
    }

    const orders = await Order.find(query).limit(50);
    if (orders.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No eligible orders found for bulk consignment creation'
      });
    }

    const options = {
      ...(req.body || {}),
      adminName: req.user?.name || 'Admin'
    };

    const result = await posOrderService.createBulkPosOrders(orders, options);

    return res.status(200).json({
      success: true,
      message: `Pos Malaysia bulk consignment processed: ${result.successCount} of ${result.totalOrders} successful.`,
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Create Bulk Shipments Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to execute bulk Pos Malaysia shipment creation',
      details: error.response || null
    });
  }
};

// @desc    Direct raw order create against Pos Malaysia API (/api/order/v2.1/create)
// @route   POST /api/admin/courier/raw-create-order
// @access  Private (Admin Only)
const rawCreateOrder = async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !payload.account_number) {
      return res.status(400).json({
        success: false,
        message: 'Payload with account_number is required'
      });
    }

    const response = await posClient.post('/api/order/v2.1/create', payload);

    return res.status(200).json({
      success: true,
      message: 'Order created with Pos Malaysia',
      data: response
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Create Order Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};

// @desc    Direct raw bulk order create against Pos Malaysia API (/api/order/v2.1/bulk-create)
// @route   POST /api/admin/courier/raw-bulk-create-order
// @access  Private (Admin Only)
const rawBulkCreateOrder = async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !payload.account_number || !Array.isArray(payload.order)) {
      return res.status(400).json({
        success: false,
        message: 'Payload with account_number and order array is required'
      });
    }

    const response = await posClient.post('/api/order/v2.1/bulk-create', payload);

    return res.status(200).json({
      success: true,
      message: 'Bulk orders created with Pos Malaysia',
      data: response
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Bulk Create Order Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};

// @desc    Cancel Pos Malaysia Consignment for an Order
// @route   POST /api/admin/courier/orders/:orderId/cancel-shipment
// @access  Private (Admin Only)
const cancelPosShipment = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const result = await posOrderService.cancelPosShipmentForOrder(order, req.body || {});

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Cancel Shipment Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to cancel Pos Malaysia shipment',
      details: error.response || null
    });
  }
};

// @desc    Direct raw cancel order against Pos Malaysia API (/api/order/v2.1/cancel)
// @route   POST /api/admin/courier/raw-cancel-order
// @access  Private (Admin Only)
const rawCancelOrder = async (req, res) => {
  try {
    const { tracking_number, account_number } = req.body;

    if (!tracking_number) {
      return res.status(400).json({
        success: false,
        message: 'tracking_number is required'
      });
    }

    const result = await posOrderService.cancelPosOrder(tracking_number, req.body || {});

    return res.status(200).json({
      success: true,
      message: `Pos Malaysia consignment ${tracking_number} cancelled successfully.`,
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Cancel Order Error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};

// @desc    Preview Pos Malaysia Pickup Payload before submitting
// @route   POST /api/admin/courier/pickup/preview-payload
// @access  Private (Admin Only)
const previewPickupPayload = async (req, res) => {
  try {
    const { orderIds = [], trackingNumbers = [], ...rest } = req.body;
    let consignments = [...trackingNumbers];

    if (Array.isArray(orderIds) && orderIds.length > 0) {
      const orders = await Order.find({ _id: { $in: orderIds } }).select('shipment.trackingNumber orderNumber');
      for (const ord of orders) {
        const tn = ord.shipment?.trackingNumber;
        if (tn && !consignments.includes(tn)) {
          consignments.push(tn);
        }
      }
    }

    const payload = await posPickupService.buildPickupPayload({
      ...rest,
      consignment_list: rest.consignment_list || consignments
    });

    return res.status(200).json({
      success: true,
      consignmentCount: payload.consignment_list.length,
      payload
    });
  } catch (error) {
    console.error('[Courier Controller] Preview Pickup Error:', error);
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// @desc    Create / Book Pos Malaysia Courier Pickup (POST /api/pickup/create)
// @route   POST /api/admin/courier/pickup/create
// @access  Private (Admin Only)
const createPosPickup = async (req, res) => {
  try {
    const result = await posPickupService.schedulePickupForOrders(req.body);

    return res.status(200).json({
      success: true,
      message: result.message || 'Pos Laju pickup booked successfully',
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Create Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Failed to create Pos Malaysia pickup request',
      details: error.response || null
    });
  }
};

// @desc    Direct raw call to Pos Malaysia Pickup Create API (/api/pickup/create)
// @route   POST /api/admin/courier/raw-create-pickup
// @access  Private (Admin Only)
const rawCreatePickup = async (req, res) => {
  try {
    const result = await posPickupService.createPickup(req.body);
    return res.status(200).json({
      success: true,
      message: result.message || 'Request completed',
      result
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Create Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};


// @desc    Re-schedule Pos Malaysia Courier Pickup (POST /api/pickup/re-schedule)
// @route   POST /api/admin/courier/pickup/re-schedule
// @access  Private (Admin Only)
const reschedulePosPickup = async (req, res) => {
  try {
    const result = await posPickupService.reschedulePickupForOrders(req.body);
    return res.status(200).json({
      success: true,
      message: result.message || 'Pickup re-scheduled successfully',
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Re-schedule Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Failed to re-schedule pickup request',
      details: error.response || null
    });
  }
};

// @desc    Cancel Pos Malaysia Courier Pickup (POST /api/pickup/cancel)
// @route   POST /api/admin/courier/pickup/cancel
// @access  Private (Admin Only)
const cancelPosPickup = async (req, res) => {
  try {
    const result = await posPickupService.cancelPickupForOrders(req.body);
    return res.status(200).json({
      success: true,
      message: result.message || 'Pickup cancelled successfully',
      ...result
    });
  } catch (error) {
    console.error('[Courier Controller] Cancel Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Failed to cancel pickup request',
      details: error.response || null
    });
  }
};

// @desc    Direct raw call to Pos Malaysia Pickup Re-schedule API (/api/pickup/re-schedule)
// @route   POST /api/admin/courier/raw-reschedule-pickup
// @access  Private (Admin Only)
const rawReschedulePickup = async (req, res) => {
  try {
    const result = await posPickupService.reschedulePickup(req.body);
    return res.status(200).json({
      success: true,
      message: result.message || 'Request completed',
      result
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Re-schedule Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};

// @desc    Direct raw call to Pos Malaysia Pickup Cancel API (/api/pickup/cancel)
// @route   POST /api/admin/courier/raw-cancel-pickup
// @access  Private (Admin Only)
const rawCancelPickup = async (req, res) => {
  try {
    const result = await posPickupService.cancelPickup(req.body);
    return res.status(200).json({
      success: true,
      message: result.message || 'Request completed',
      result
    });
  } catch (error) {
    console.error('[Courier Controller] Raw Cancel Pickup Error:', error);
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message,
      details: error.response || null
    });
  }
};

module.exports = {
  testPosAuth,
  getCourierStatus,
  previewOrderPayload,
  createPosShipment,
  getConsignmentLabel,
  getShipmentTracking,
  previewBulkOrdersPayload,
  createBulkPosShipments,
  cancelPosShipment,
  previewPickupPayload,
  createPosPickup,
  rawCreatePickup,
  rawCreateOrder,
  rawBulkCreateOrder,
  rawCancelOrder,
  reschedulePosPickup,
  cancelPosPickup,
  rawReschedulePickup,
  rawCancelPickup
};
