const Order = require('../models/Order');
const paymentService = require('../services/payment/paymentService');
const {
  restoreOrderInventory,
  deductOrderInventoryIfRestored,
  fulfillPaidOnlineOrder
} = require('../services/order/orderFulfillmentService');
const {
  parseIPay88TranDate,
  formatMalaysiaDateTime,
  MALAYSIA_TIMEZONE
} = require('../utils/malaysiaTime');

/**
 * Resolve Order from iPay88 RefNo (supports exact orderNumber or retry suffix like CSP-20261224-1234-R1)
 */
async function findOrderByRefNo(refNo) {
  const cleanRef = String(refNo || '').trim().toUpperCase();
  if (!cleanRef) return null;

  const baseOrderNo = cleanRef.replace(/-R\d+$/i, '');
  return await Order.findOne({
    orderNumber: { $in: [cleanRef, baseOrderNo] }
  });
}

/**
 * Build frontend redirect URL after browser ResponseURL processing
 */
function buildFrontendRedirectUrl({ status, orderNumber, transId, message }) {
  const provider = paymentService.getProvider('IPAY88');
  const cfg = provider.getConfig();
  const frontendBase = cfg.frontendUrl;
  const returnPath = cfg.frontendReturnPath;
  if (!frontendBase || !returnPath) return null;

  const params = new URLSearchParams({
    gateway: 'ipay88',
    status: status || 'failed'
  });
  if (orderNumber) params.set('orderNumber', orderNumber);
  if (transId) params.set('transId', transId);
  if (message) params.set('message', message);

  return `${frontendBase}${returnPath.startsWith('/') ? returnPath : `/${returnPath}`}?${params.toString()}`;
}

/**
 * Shared atomic processor for verified iPay88 transaction status ('1' Paid, '6' Pending, '0' Failed)
 */
async function applyVerifiedIPay88Outcome(order, verification, sourceLabel, rawPayload, { awaitFulfillment = false } = {}) {
  const now = new Date();
  const paidAtDate = parseIPay88TranDate(verification.tranDate, now);
  const malaysiaPaidAtText = formatMalaysiaDateTime(paidAtDate);

  if (verification.status === '1') {
    // Atomic idempotent transition: only ONE of ResponseURL or BackendURL wins this update
    const nextOrderStatus = ['Pending', 'Cancelled'].includes(order.orderStatus)
      ? 'Confirmed'
      : order.orderStatus;

    const updatedPaidOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: { $ne: 'Paid' }
      },
      {
        $set: {
          paymentStatus: 'Paid',
          orderStatus: nextOrderStatus,
          'paymentDetails.transactionId': verification.transId || order.paymentDetails?.transactionId || null,
          'paymentDetails.paidAt': paidAtDate,
          'paymentDetails.collectedBy': 'iPay88 Malaysia OPSG',
          'paymentDetails.notes': `Paid via iPay88 (${sourceLabel}) at ${malaysiaPaidAtText}${verification.paymentId ? ` • PaymentId: ${verification.paymentId}` : ''}${verification.authCode ? ` • AuthCode: ${verification.authCode}` : ''}`,
          'paymentDetails.gatewayResponse': {
            ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : { raw: rawPayload }),
            timezone: MALAYSIA_TIMEZONE,
            malaysiaPaidAt: malaysiaPaidAtText
          }
        },
        $push: {
          statusHistory: {
            status: nextOrderStatus,
            note: `iPay88 payment confirmed via ${sourceLabel} at ${malaysiaPaidAtText} (TransId: ${verification.transId || 'N/A'}, RefNo: ${verification.refNo})`,
            changedAt: now,
            changedBy: `iPay88 ${sourceLabel}`
          }
        }
      },
      { new: true }
    );

    if (updatedPaidOrder) {
      if (awaitFulfillment) {
        await fulfillPaidOnlineOrder(updatedPaidOrder);
      } else {
        fulfillPaidOnlineOrder(updatedPaidOrder).catch(err => {
          console.error(`[iPay88 ${sourceLabel}] Background fulfillment error for ${order.orderNumber}:`, err.message);
        });
      }
      return { transitioned: true, order: updatedPaidOrder, outcome: 'paid' };
    }

    const latestOrder = await Order.findById(order._id);
    return { transitioned: false, order: latestOrder || order, outcome: 'paid' };
  }

  if (verification.status === '6') {
    // Pending payment (e.g. Pay4Me delayed payment)
    if (order.paymentStatus !== 'Paid') {
      await Order.findOneAndUpdate(
        { _id: order._id, paymentStatus: { $ne: 'Paid' } },
        {
          $set: {
            paymentStatus: 'Pending',
            'paymentDetails.transactionId': verification.transId || order.paymentDetails?.transactionId || null,
            'paymentDetails.notes': `Payment pending at iPay88 (${sourceLabel})`,
            'paymentDetails.gatewayResponse': rawPayload
          }
        }
      );
    }
    return { transitioned: false, order, outcome: 'pending' };
  }

  // Status === '0' (Failed / Cancelled)
  // Security rule: only mutate order to Failed & restore stock if signature was verified OR requery confirms not paid
  let canMutateFail = Boolean(verification.signatureValid);
  if (!canMutateFail && order.paymentStatus !== 'Paid') {
    try {
      const rq = await paymentService.requeryOrderPayment('IPAY88', {
        refNo: verification.refNo || order.orderNumber,
        amount: order.totalAmount
      });
      if (rq.isPaid) {
        // Re-query says it IS actually paid!
        return await applyVerifiedIPay88Outcome(
          order,
          { ...verification, status: '1', signatureValid: true },
          `${sourceLabel}+Requery`,
          rawPayload,
          { awaitFulfillment }
        );
      }
      if (rq.isFailed || rq.code === 'Record not found') {
        canMutateFail = true;
      }
    } catch (rqErr) {
      console.warn(`[iPay88 ${sourceLabel}] Re-query check on unsigned fail response failed:`, rqErr.message);
    }
  }

  if (canMutateFail && order.paymentStatus !== 'Paid') {
    const failedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: { $nin: ['Paid', 'Failed'] }
      },
      {
        $set: {
          paymentStatus: 'Failed',
          'paymentDetails.transactionId': verification.transId || order.paymentDetails?.transactionId || null,
          'paymentDetails.notes': `iPay88 payment failed: ${verification.errDesc || 'Transaction declined or cancelled'}`,
          'paymentDetails.gatewayResponse': rawPayload
        },
        $push: {
          statusHistory: {
            status: order.orderStatus,
            note: `iPay88 payment failed (${verification.errDesc || 'Cancelled / Declined'})`,
            changedAt: now,
            changedBy: `iPay88 ${sourceLabel}`
          }
        }
      },
      { new: true }
    );

    if (failedOrder) {
      await restoreOrderInventory(failedOrder._id);
    }
  }

  return { transitioned: true, order, outcome: 'failed' };
}

// @desc    iPay88 Browser Redirect Response Handler (ResponseURL - Section 2.5 & 3.0)
// @route   POST /api/payments/ipay88/response
// @access  Public (Browser Form POST from iPay88)
const handleIPay88Response = async (req, res) => {
  try {
    const payload = req.body || {};
    const referer = req.get('referer') || req.get('referrer') || '';

    if (referer) {
      try {
        const provider = paymentService.getProvider('IPAY88');
        const expectedHost = new URL(provider.getConfig().paymentUrl).hostname.toLowerCase();
        const refererHost = new URL(referer).hostname.toLowerCase();
        if (expectedHost && refererHost !== expectedHost) {
          console.warn(`[iPay88 ResponseURL] Referer host '${refererHost}' differs from configured '${expectedHost}'`);
        }
      } catch {
        // Ignore malformed referer or URL parsing errors
      }
    }

    console.log(`[iPay88 ResponseURL] Received response for RefNo='${payload.RefNo || ''}', Status='${payload.Status || ''}', TransId='${payload.TransId || ''}'`);

    const order = await findOrderByRefNo(payload.RefNo);
    if (!order) {
      console.warn(`[iPay88 ResponseURL] Order not found for RefNo='${payload.RefNo || ''}'`);
      const fallbackUrl = buildFrontendRedirectUrl({
        status: 'failed',
        orderNumber: payload.RefNo || '',
        message: 'Order reference not found.'
      });
      if (fallbackUrl) return res.redirect(303, fallbackUrl);
      return res.status(404).json({ success: false, message: 'Order not found for RefNo' });
    }

    const verification = await paymentService.verifyOrderPayment('IPAY88', payload, order);
    if (!verification.valid) {
      console.warn(`[iPay88 ResponseURL] Verification failed for ${order.orderNumber}: ${verification.reason}`);
      const failRedirect = buildFrontendRedirectUrl({
        status: order.paymentStatus === 'Paid' ? 'paid' : 'failed',
        orderNumber: order.orderNumber,
        transId: payload.TransId || '',
        message: order.paymentStatus === 'Paid' ? '' : (payload.ErrDesc || 'Payment verification failed.')
      });
      if (failRedirect) return res.redirect(303, failRedirect);
      return res.status(400).json({ success: false, message: verification.reason });
    }

    const result = await applyVerifiedIPay88Outcome(order, verification, 'ResponseURL', payload, {
      awaitFulfillment: true
    });

    const redirectUrl = buildFrontendRedirectUrl({
      status: result.outcome,
      orderNumber: order.orderNumber,
      transId: verification.transId,
      message: result.outcome === 'failed' ? (verification.errDesc || 'Payment was not completed.') : ''
    });

    if (redirectUrl) {
      return res.redirect(303, redirectUrl);
    }

    return res.status(200).json({
      success: result.outcome === 'paid',
      status: result.outcome,
      orderNumber: order.orderNumber,
      transactionId: verification.transId || null,
      message: result.outcome === 'paid'
        ? 'Thank you for your payment.'
        : (verification.errDesc || 'Payment failed.')
    });
  } catch (error) {
    console.error('[iPay88 ResponseURL Error]:', error);
    const errRedirect = buildFrontendRedirectUrl({
      status: 'failed',
      orderNumber: req.body?.RefNo || '',
      message: 'An unexpected error occurred while verifying payment.'
    });
    if (errRedirect) return res.redirect(303, errRedirect);
    return res.status(500).json({ success: false, message: 'Error processing payment response' });
  }
};

// @desc    iPay88 Server-to-Server Backend Post Callback (BackendURL - Section 2.7)
// @route   POST /api/payments/ipay88/backend
// @access  Public (No session/auth; MUST output exact plain text "RECEIVEOK" on success)
const handleIPay88BackendPost = async (req, res) => {
  try {
    const payload = req.body || {};
    console.log(`[iPay88 BackendURL] Incoming server callback for RefNo='${payload.RefNo || ''}', Status='${payload.Status || ''}', TransId='${payload.TransId || ''}'`);

    const order = await findOrderByRefNo(payload.RefNo);
    if (!order) {
      console.warn(`[iPay88 BackendURL] Order not found for RefNo='${payload.RefNo || ''}'`);
      return res.status(404).set('Content-Type', 'text/plain').send('ORDER_NOT_FOUND');
    }

    const verification = await paymentService.verifyOrderPayment('IPAY88', payload, order);
    if (!verification.valid) {
      console.warn(`[iPay88 BackendURL] Verification failed for ${order.orderNumber}: ${verification.reason}`);
      return res.status(400).set('Content-Type', 'text/plain').send('INVALID_SIGNATURE');
    }

    // Apply verified status atomically; run fulfillment asynchronously so RECEIVEOK returns immediately
    await applyVerifiedIPay88Outcome(order, verification, 'BackendURL', payload, {
      awaitFulfillment: false
    });

    if (verification.status === '1') {
      // Exact acknowledgement required by Section 2.7 (no HTML tags, no quotes, no extra text)
      return res.status(200).set('Content-Type', 'text/plain').send('RECEIVEOK');
    }

    return res.status(200).set('Content-Type', 'text/plain').send('OK');
  } catch (error) {
    console.error('[iPay88 BackendURL Error]:', error);
    return res.status(500).set('Content-Type', 'text/plain').send('ERROR');
  }
};

// @desc    Re-query iPay88 payment status for an Order (Section 2.11 enquiry.asp)
// @route   POST /api/payments/ipay88/requery/:identifier
// @access  Public / Authenticated
const requeryIPay88Order = async (req, res) => {
  try {
    const { identifier } = req.params;
    let order = null;
    if (identifier.match(/^[0-9a-fA-F]{24}$/)) {
      order = await Order.findById(identifier);
    }
    if (!order) {
      order = await findOrderByRefNo(identifier);
    }

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Use the latest RefNo attempted if stored, otherwise orderNumber
    const lastAttemptRefNo =
      order.paymentDetails?.gatewayResponse?.lastRefNo ||
      order.paymentDetails?.lastRefNo ||
      order.orderNumber;
    const requeryResult = await paymentService.requeryOrderPayment('IPAY88', {
      refNo: lastAttemptRefNo,
      amount: order.totalAmount
    });

    if (requeryResult.isPaid && order.paymentStatus !== 'Paid') {
      await applyVerifiedIPay88Outcome(
        order,
        {
          valid: true,
          signatureValid: true,
          status: '1',
          refNo: lastAttemptRefNo,
          transId: order.paymentDetails?.transactionId || '',
          paymentId: '',
          authCode: ''
        },
        'Requery',
        { requeryCode: requeryResult.code, refNo: lastAttemptRefNo },
        { awaitFulfillment: true }
      );
    }

    const refreshedOrder = await Order.findById(order._id);

    return res.status(200).json({
      success: true,
      requery: requeryResult,
      paymentStatus: refreshedOrder.paymentStatus,
      orderStatus: refreshedOrder.orderStatus,
      order: refreshedOrder
    });
  } catch (error) {
    console.error('[iPay88 Requery Error]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to re-query payment status from iPay88',
      error: error.message
    });
  }
};

// @desc    Generate fresh signed iPay88 form payload to retry payment on an unpaid order
// @route   POST /api/payments/ipay88/retry/:identifier
// @access  Private (Customer / Owner) or Verified Guest
const retryIPay88Payment = async (req, res) => {
  try {
    const { identifier } = req.params;
    const { paymentId = '' } = req.body || {};

    let order = null;
    if (identifier.match(/^[0-9a-fA-F]{24}$/)) {
      order = await Order.findById(identifier);
    }
    if (!order) {
      order = await findOrderByRefNo(identifier);
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (order.paymentStatus === 'Paid') {
      return res.status(400).json({
        success: false,
        message: 'This order has already been paid.'
      });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled orders cannot be paid. Please place a new order.'
      });
    }

    // Re-reserve stock if a previous failed attempt had restored it
    if (order.cancellation?.stockRestored) {
      const stockRes = await deductOrderInventoryIfRestored(order, { strict: true });
      if (!stockRes.ok) {
        return res.status(400).json({
          success: false,
          message: stockRes.message || 'Some items in this order are now out of stock.'
        });
      }
    }

    // Generate unique retry RefNo (max 30 chars) to prevent iPay88 "Duplicate reference number"
    const prevAttempts = Number(order.paymentDetails?.gatewayResponse?.retryCount || 0);
    const nextAttempt = prevAttempts + 1;
    const retryRefNo = `${order.orderNumber}-R${nextAttempt}`.slice(0, 30);

    order.paymentMethod = 'IPAY88';
    order.paymentStatus = 'Pending';
    order.paymentDetails = {
      ...(order.paymentDetails ? (order.paymentDetails.toObject ? order.paymentDetails.toObject() : order.paymentDetails) : {}),
      notes: `iPay88 retry attempt #${nextAttempt} (${retryRefNo})`,
      gatewayResponse: {
        ...(order.paymentDetails?.gatewayResponse || {}),
        retryCount: nextAttempt,
        lastRefNo: retryRefNo
      }
    };
    await order.save();

    const paymentSession = await paymentService.processOrderPayment(order, {
      refNo: retryRefNo,
      paymentId
    });

    return res.status(200).json({
      success: true,
      message: 'iPay88 payment session generated.',
      orderNumber: order.orderNumber,
      payment: paymentSession
    });
  } catch (error) {
    console.error('[iPay88 Retry Error]:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to initiate payment retry'
    });
  }
};

// @desc    Health check endpoint for iPay88 callback URLs
// @route   GET /api/payments/ipay88/status
// @access  Public
const getIPay88Health = (req, res) => {
  const provider = paymentService.getProvider('IPAY88');
  const cfg = provider.getConfig();
  return res.status(200).json({
    status: 'ACTIVE',
    gateway: provider.name,
    merchantCode: cfg.merchantCode || null,
    signatureType: cfg.signatureType,
    timezone: MALAYSIA_TIMEZONE,
    malaysiaTime: formatMalaysiaDateTime(new Date()),
    configured: Boolean(cfg.merchantCode && cfg.merchantKey && cfg.paymentUrl && cfg.responseUrl && cfg.backendUrl),
    activeUrls: {
      paymentUrl: cfg.paymentUrl || null,
      responseUrl: cfg.responseUrl || null,
      backendUrl: cfg.backendUrl || null,
      frontendUrl: cfg.frontendUrl || null
    },
    timestamp: new Date().toISOString()
  });
};

module.exports = {
  handleIPay88Response,
  handleIPay88BackendPost,
  requeryIPay88Order,
  retryIPay88Payment,
  getIPay88Health
};
