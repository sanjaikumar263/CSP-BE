const emailService = require('../services/email/emailService');
const Order = require('../models/Order');
const Product = require('../models/Product');
const posTrackingService = require('../services/tracking/posMalaysiaTrackingService');
const paymentService = require('../services/payment/paymentService');
const {
  getMalaysiaCalendarBounds,
  parseMalaysiaDayStart,
  parseMalaysiaDayEnd
} = require('../utils/malaysiaTime');

// @desc    Get all orders with pagination, search, and filters
// @route   GET /api/admin/orders
// @access  Private (Admin Only)
const getAdminOrders = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search = '',
      orderStatus,
      paymentStatus,
      paymentMethod,
      dateFrom,
      dateTo,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const query = {};

    // Search by orderNumber, customer name, phone, email, or trackingNumber
    if (search && search.trim()) {
      const s = search.trim();
      query.$or = [
        { orderNumber: { $regex: s, $options: 'i' } },
        { 'customerDetails.name': { $regex: s, $options: 'i' } },
        { 'customerDetails.phone': { $regex: s, $options: 'i' } },
        { 'customerDetails.email': { $regex: s, $options: 'i' } },
        { 'shipment.trackingNumber': { $regex: s, $options: 'i' } }
      ];
    }

    // Filter by order status
    if (orderStatus && orderStatus !== 'ALL') {
      query.orderStatus = orderStatus;
    }

    // Filter by payment status
    if (paymentStatus && paymentStatus !== 'ALL') {
      query.paymentStatus = paymentStatus;
    }

    // Filter by payment method
    if (paymentMethod && paymentMethod !== 'ALL') {
      query.paymentMethod = paymentMethod;
    }

    // Date range filter (anchored to Malaysia Standard Time, UTC+08:00)
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) query.createdAt.$gte = parseMalaysiaDayStart(dateFrom);
      if (dateTo) query.createdAt.$lte = parseMalaysiaDayEnd(dateTo);
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 20;
    const skip = (pageNum - 1) * limitNum;

    const sortOptions = {};
    sortOptions[sortBy] = sortOrder === 'asc' ? 1 : -1;

    const {
      startOfToday,
      startOfWeek,
      startOfMonth,
      startOfYear
    } = getMalaysiaCalendarBounds(new Date());

    const effectivePaidDateExpr = { $ifNull: ['$paymentDetails.paidAt', '$createdAt'] };
    const isPaidExpr = { $eq: ['$paymentStatus', 'Paid'] };

    const filteredDateConds = [isPaidExpr];
    if (dateFrom) {
      filteredDateConds.push({ $gte: ['$createdAt', parseMalaysiaDayStart(dateFrom)] });
    }
    if (dateTo) {
      filteredDateConds.push({ $lte: ['$createdAt', parseMalaysiaDayEnd(dateTo)] });
    }

    const [orders, totalOrders, statsAgg] = await Promise.all([
      Order.find(query).sort(sortOptions).skip(skip).limit(limitNum),
      Order.countDocuments(query),
      Order.aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalRevenue: {
              $sum: {
                $cond: [isPaidExpr, '$totalAmount', 0]
              }
            },
            todayRevenue: {
              $sum: {
                $cond: [{ $and: [isPaidExpr, { $gte: [effectivePaidDateExpr, startOfToday] }] }, '$totalAmount', 0]
              }
            },
            weekRevenue: {
              $sum: {
                $cond: [{ $and: [isPaidExpr, { $gte: [effectivePaidDateExpr, startOfWeek] }] }, '$totalAmount', 0]
              }
            },
            monthRevenue: {
              $sum: {
                $cond: [{ $and: [isPaidExpr, { $gte: [effectivePaidDateExpr, startOfMonth] }] }, '$totalAmount', 0]
              }
            },
            yearRevenue: {
              $sum: {
                $cond: [{ $and: [isPaidExpr, { $gte: [effectivePaidDateExpr, startOfYear] }] }, '$totalAmount', 0]
              }
            },
            filteredRevenue: {
              $sum: {
                $cond: [{ $and: filteredDateConds }, '$totalAmount', 0]
              }
            },
            pendingCODAmount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$paymentMethod', 'COD'] },
                      { $eq: ['$paymentStatus', 'Pending'] },
                      { $ne: ['$orderStatus', 'Cancelled'] }
                    ]
                  },
                  '$totalAmount',
                  0
                ]
              }
            },
            pendingCount: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] }
            },
            processingCount: {
              $sum: {
                $cond: [{ $in: ['$orderStatus', ['Confirmed', 'Processing', 'Packed']] }, 1, 0]
              }
            },
            shippedCount: {
              $sum: {
                $cond: [{ $in: ['$orderStatus', ['Shipped', 'Out for Delivery']] }, 1, 0]
              }
            },
            deliveredCount: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] }
            },
            cancelledCount: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] }
            }
          }
        }
      ])
    ]);

    const stats = statsAgg[0] || {
      totalOrders: 0,
      totalRevenue: 0,
      todayRevenue: 0,
      weekRevenue: 0,
      monthRevenue: 0,
      yearRevenue: 0,
      filteredRevenue: 0,
      pendingCODAmount: 0,
      pendingCount: 0,
      processingCount: 0,
      shippedCount: 0,
      deliveredCount: 0,
      cancelledCount: 0
    };

    return res.status(200).json({
      success: true,
      orders,
      pagination: {
        total: totalOrders,
        page: pageNum,
        pages: Math.ceil(totalOrders / limitNum) || 1,
        limit: limitNum
      },
      stats
    });
  } catch (error) {
    console.error('Get Admin Orders Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch admin orders',
      error: error.message
    });
  }
};

// @desc    Get single order details for admin
// @route   GET /api/admin/orders/:id
// @access  Private (Admin Only)
const getAdminOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    let order = null;

    if (id.match(/^[0-9a-fA-F]{24}$/)) {
      order = await Order.findById(id).populate('userId', 'name email phone');
    }
    if (!order) {
      order = await Order.findOne({ orderNumber: id.toUpperCase() }).populate('userId', 'name email phone');
    }

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    return res.status(200).json({
      success: true,
      order
    });
  } catch (error) {
    console.error('Get Admin Order Details Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch order details',
      error: error.message
    });
  }
};

// @desc    Update Order Status
// @route   PATCH /api/admin/orders/:id/status
// @access  Private (Admin Only)
const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, note } = req.body;

    const validStatuses = [
      'Pending',
      'Confirmed',
      'Processing',
      'Packed',
      'Shipped',
      'Out for Delivery',
      'Delivered',
      'Cancelled',
      'Delivery Failed',
      'Returned'
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status '${status}'. Allowed values: ${validStatuses.join(', ')}`
      });
    }

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Guard against fulfilling/shipping an unpaid online (iPay88) order
    const fulfillmentStatuses = ['Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered'];
    if (
      String(order.paymentMethod || 'COD').toUpperCase() !== 'COD' &&
      order.paymentStatus !== 'Paid' &&
      fulfillmentStatuses.includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: `Cannot move online order ${order.orderNumber} to '${status}' because payment is '${order.paymentStatus}' (not Paid).`
      });
    }

    const previousStatus = order.orderStatus;
    order.orderStatus = status;

    // Append to status history
    order.statusHistory.push({
      status,
      note: note || `Order status updated from ${previousStatus} to ${status}`,
      changedAt: new Date(),
      changedBy: req.user?.name || 'Admin'
    });

    // If marked delivered, record delivered timestamp
    if (status === 'Delivered' && !order.shipment.deliveredAt) {
      order.shipment.deliveredAt = new Date();
    }

    // Append tracking event if applicable
    order.shipment.events.push({
      eventId: `EVT-ADM-${Date.now()}`,
      status: status,
      location: 'Klang Logistics Hub',
      description: note || `Order status updated to ${status}`,
      timestamp: new Date(),
      source: 'admin'
    });

    await order.save();

    return res.status(200).json({
      success: true,
      message: `Order status successfully updated to '${status}'.`,
      order
    });
  } catch (error) {
    console.error('Update Order Status Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update order status',
      error: error.message
    });
  }
};

// @desc    Update Shipment Details (Provider, Tracking Number, Tracking URL)
// @route   PATCH /api/admin/orders/:id/shipment
// @access  Private (Admin Only)
const updateShipmentDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      trackingNumber,
      provider = 'Pos Malaysia',
      serviceName = 'Pos Laju Domestic Standard',
      serviceCode = 'POS_LAJU_DOM',
      trackingUrl,
      autoUpdateStatusToShipped = true,
      note
    } = req.body;

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const cleanTrackingNo = (trackingNumber || '').trim();
    if (!cleanTrackingNo) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid tracking / consignment number.'
      });
    }

    if (String(order.paymentMethod || 'COD').toUpperCase() !== 'COD' && order.paymentStatus !== 'Paid') {
      return res.status(400).json({
        success: false,
        message: `Cannot dispatch online order ${order.orderNumber} while payment status is '${order.paymentStatus}'.`
      });
    }

    order.shipment.provider = provider;
    order.shipment.serviceName = serviceName;
    order.shipment.serviceCode = serviceCode;
    order.shipment.trackingNumber = cleanTrackingNo;
    order.shipment.trackingUrl = trackingUrl || posTrackingService.getTrackingUrl(cleanTrackingNo);
    order.shipment.dispatchedAt = order.shipment.dispatchedAt || new Date();

    // Add tracking event
    order.shipment.events.push({
      eventId: `EVT-DISP-${Date.now()}`,
      status: 'Dispatched via Pos Laju',
      location: 'Klang Logistics Hub',
      description: note || `Consignment ${cleanTrackingNo} registered and dispatched via ${serviceName}.`,
      timestamp: new Date(),
      source: 'admin'
    });

    if (autoUpdateStatusToShipped && ['Pending', 'Confirmed', 'Processing', 'Packed'].includes(order.orderStatus)) {
      order.orderStatus = 'Shipped';
      order.statusHistory.push({
        status: 'Shipped',
        note: `Dispatched with tracking number ${cleanTrackingNo}`,
        changedAt: new Date(),
        changedBy: req.user?.name || 'Admin'
      });
    }

    await order.save();

    return res.status(200).json({
      success: true,
      message: 'Shipment details updated successfully',
      order
    });
  } catch (error) {
    console.error('Update Shipment Details Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update shipment details',
      error: error.message
    });
  }
};

// @desc    Update Payment Status (e.g. Mark COD as Collected)
// @route   PATCH /api/admin/orders/:id/payment-status
// @access  Private (Admin Only)
const updatePaymentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentStatus, collectedBy, notes } = req.body;

    const validPaymentStatuses = ['Pending', 'Paid', 'Failed', 'Refunded', 'Cancelled'];
    if (!validPaymentStatuses.includes(paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid payment status. Allowed: ${validPaymentStatuses.join(', ')}`
      });
    }

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Validate COD collection rule
    if (order.paymentMethod === 'COD' && paymentStatus === 'Paid') {
      const canCollect = paymentService.canMarkCollected(order);
      if (!canCollect) {
        return res.status(400).json({
          success: false,
          message: 'Cannot mark COD payment as Paid before the order is processed/shipped.'
        });
      }
    }

    order.paymentStatus = paymentStatus;
    if (paymentStatus === 'Paid') {
      order.paymentDetails.paidAt = new Date();
      order.paymentDetails.collectedBy = collectedBy || req.user?.name || 'Admin';
      order.paymentDetails.notes = notes || 'Payment collected & confirmed';
    }

    await order.save();

    return res.status(200).json({
      success: true,
      message: `Payment status updated to '${paymentStatus}'.`,
      order
    });
  } catch (error) {
    console.error('Update Payment Status Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update payment status',
      error: error.message
    });
  }
};

// @desc    Cancel Order & Restore Inventory
// @route   POST /api/admin/orders/:id/cancel
// @access  Private (Admin Only)
const cancelOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason = 'Cancelled by store admin' } = req.body;

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Order is already cancelled.'
      });
    }

    if (order.orderStatus === 'Delivered') {
      return res.status(400).json({
        success: false,
        message: 'Cannot cancel an order that has already been delivered.'
      });
    }

    // Restore stock in MongoDB if not already restored
    if (!order.cancellation?.stockRestored) {
      for (const item of order.items) {
        const product = await Product.findById(item.productId);
        if (product) {
          const selColor = item.selectedColor || '';
          const selSize = item.selectedSize || '';

          if (Array.isArray(product.variants) && product.variants.length > 0) {
            const variant = product.variants.find(v => {
              const colorMatch = !selColor || (v.color && v.color.toLowerCase() === selColor.toLowerCase());
              const sizeMatch = !selSize || (v.size && v.size.toLowerCase() === selSize.toLowerCase());
              return colorMatch && sizeMatch;
            });

            if (variant) {
              variant.stockQuantity = (variant.stockQuantity || 0) + item.quantity;
              variant.inStock = true;
            }
            product.stockQuantity = product.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
            product.inStock = product.stockQuantity > 0;
          } else {
            product.stockQuantity = (product.stockQuantity || 0) + item.quantity;
            product.inStock = true;
          }

          await product.save();
        }
      }
    }

    order.orderStatus = 'Cancelled';
    order.paymentStatus = order.paymentStatus === 'Paid' ? 'Refunded' : 'Cancelled';
    order.cancellation = {
      reason,
      cancelledAt: new Date(),
      cancelledBy: req.user?.name || 'Admin',
      stockRestored: true
    };

    order.statusHistory.push({
      status: 'Cancelled',
      note: `Order cancelled: ${reason}. Inventory restored.`,
      changedAt: new Date(),
      changedBy: req.user?.name || 'Admin'
    });

    order.shipment.events.push({
      eventId: `EVT-CANC-${Date.now()}`,
      status: 'Cancelled',
      location: 'Store Administration',
      description: `Order cancelled: ${reason}`,
      timestamp: new Date(),
      source: 'admin'
    });

    // If order was dispatched with Pos Malaysia, attempt to cancel consignment via API v2.1
    if (order.shipment?.trackingNumber && order.shipment?.provider === 'Pos Malaysia') {
      try {
        const posOrderService = require('../services/courier/posMalaysiaOrderService');
        await posOrderService.cancelPosOrder(order.shipment.trackingNumber);
        console.log(`[Admin Cancel Order] Pos Malaysia consignment ${order.shipment.trackingNumber} voided successfully.`);
      } catch (courierErr) {
        console.warn(`[Admin Cancel Order] Could not auto-void Pos Malaysia consignment:`, courierErr.message);
      }
    }

    await order.save();

    return res.status(200).json({
      success: true,
      message: 'Order cancelled successfully and inventory restored.',
      order
    });
  } catch (error) {
    console.error('Cancel Order Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to cancel order',
      error: error.message
    });
  }
};

module.exports = {
  getAdminOrders,
  getAdminOrderById,
  updateOrderStatus,
  updateShipmentDetails,
  updatePaymentStatus,
  cancelOrder
};
