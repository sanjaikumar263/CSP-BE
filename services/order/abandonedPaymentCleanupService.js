const Order = require('../../models/Order');
const paymentService = require('../payment/paymentService');
const {
  restoreOrderInventory,
  fulfillPaidOnlineOrder
} = require('./orderFulfillmentService');
const {
  formatMalaysiaDateTime,
  MALAYSIA_TIMEZONE
} = require('../../utils/malaysiaTime');

function getCleanupConfig() {
  return {
    expiryMinutes: Number(process.env.IPAY88_PENDING_EXPIRY_MINUTES) || 0,
    sweepIntervalMs: Number(process.env.IPAY88_SWEEP_INTERVAL_MS) || 0,
    batchLimit: Number(process.env.IPAY88_SWEEP_BATCH_LIMIT) || 25
  };
}

/**
 * Inspect a single Pending online (iPay88) order:
 * 1. Re-queries iPay88 first — if actually paid ("00"), auto-recovers & fulfills it.
 * 2. Otherwise marks it Cancelled and restores reserved product inventory.
 */
async function reconcileOrExpirePendingOnlineOrder(order, { reasonLabel, deferOnNetworkError = false } = {}) {
  if (!order || String(order.paymentMethod || '').toUpperCase() === 'COD') {
    return { action: 'skipped' };
  }
  if (order.paymentStatus === 'Paid') {
    return { action: 'already_paid' };
  }

  const refNo =
    order.paymentDetails?.gatewayResponse?.lastRefNo ||
    order.paymentDetails?.lastRefNo ||
    order.orderNumber;

  try {
    const rq = await paymentService.requeryOrderPayment('IPAY88', {
      refNo,
      amount: order.totalAmount
    });

    if (rq.isPaid) {
      const now = new Date();
      const malaysiaPaidAtText = formatMalaysiaDateTime(now);
      const nextStatus = ['Pending', 'Cancelled'].includes(order.orderStatus) ? 'Confirmed' : order.orderStatus;

      const recoveredOrder = await Order.findOneAndUpdate(
        { _id: order._id, paymentStatus: { $ne: 'Paid' } },
        {
          $set: {
            paymentStatus: 'Paid',
            orderStatus: nextStatus,
            'paymentDetails.paidAt': now,
            'paymentDetails.collectedBy': 'iPay88 Re-query',
            'paymentDetails.notes': `Paid via iPay88 (recovered by Re-query at ${malaysiaPaidAtText})`,
            'paymentDetails.gatewayResponse': {
              ...(order.paymentDetails?.gatewayResponse || {}),
              requeryCode: rq.code,
              refNo,
              timezone: MALAYSIA_TIMEZONE,
              malaysiaPaidAt: malaysiaPaidAtText
            }
          },
          $push: {
            statusHistory: {
              status: nextStatus,
              note: `Online payment verified via iPay88 Re-query (${refNo}) at ${malaysiaPaidAtText}`,
              changedAt: now,
              changedBy: 'System (iPay88 Re-query)'
            }
          }
        },
        { new: true }
      );

      if (recoveredOrder) {
        await fulfillPaidOnlineOrder(recoveredOrder);
        console.log(`✅ [iPay88 Reconcile] Auto-recovered paid order ${order.orderNumber}`);
      }
      return { action: 'recovered_paid', orderNumber: order.orderNumber };
    }
  } catch (rqErr) {
    console.warn(`[iPay88 Reconcile] Re-query unreachable for ${order.orderNumber}: ${rqErr.message}`);
    if (deferOnNetworkError) {
      return { action: 'deferred_network_error', orderNumber: order.orderNumber };
    }
  }

  await restoreOrderInventory(order._id);

  const now = new Date();
  const noteText = reasonLabel || 'Online payment not completed before session timeout';
  const expiredOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: { $ne: 'Paid' },
      orderStatus: 'Pending'
    },
    {
      $set: {
        paymentStatus: 'Cancelled',
        orderStatus: 'Cancelled',
        'paymentDetails.notes': noteText,
        'cancellation.reason': noteText,
        'cancellation.cancelledAt': now,
        'cancellation.cancelledBy': 'System (Payment Timeout)',
        'cancellation.stockRestored': true
      },
      $push: {
        statusHistory: {
          status: 'Cancelled',
          note: `${noteText}. Reserved inventory restored.`,
          changedAt: now,
          changedBy: 'System'
        }
      }
    },
    { new: true }
  );

  if (expiredOrder) {
    console.log(`♻️ [iPay88 Reconcile] Released unpaid order ${order.orderNumber} and restored stock.`);
    return { action: 'expired_and_restored', orderNumber: order.orderNumber };
  }

  return { action: 'unchanged', orderNumber: order.orderNumber };
}

/**
 * Release any previous incomplete Pending online orders by the same authenticated customer
 * when they start a new checkout attempt
 */
async function releaseSupersededCustomerOnlineOrders(userId) {
  if (!userId) return;
  const { batchLimit } = getCleanupConfig();
  try {
    const staleDrafts = await Order.find({
      userId,
      paymentMethod: { $ne: 'COD' },
      paymentStatus: 'Pending',
      orderStatus: 'Pending',
      'shipment.trackingNumber': { $in: [null, ''] }
    }).limit(batchLimit);

    for (const draft of staleDrafts) {
      await reconcileOrExpirePendingOnlineOrder(draft, {
        reasonLabel: 'Superseded by a newer checkout attempt after incomplete online payment',
        deferOnNetworkError: false
      });
    }
  } catch (err) {
    console.warn('[iPay88 Reconcile] Error releasing superseded customer draft orders:', err.message);
  }
}

/**
 * Periodic sweep for abandoned iPay88 orders older than IPAY88_PENDING_EXPIRY_MINUTES
 */
async function sweepAbandonedOnlineOrders() {
  const { expiryMinutes, batchLimit } = getCleanupConfig();
  if (expiryMinutes <= 0) return;

  try {
    const cutoff = new Date(Date.now() - expiryMinutes * 60 * 1000);
    const abandonedOrders = await Order.find({
      paymentMethod: { $ne: 'COD' },
      paymentStatus: 'Pending',
      orderStatus: 'Pending',
      createdAt: { $lte: cutoff }
    }).limit(batchLimit);

    for (const ord of abandonedOrders) {
      await reconcileOrExpirePendingOnlineOrder(ord, {
        reasonLabel: `Online payment not completed within ${expiryMinutes} minutes`,
        deferOnNetworkError: true
      });
    }
  } catch (err) {
    console.warn('[iPay88 Sweep] Abandoned payment sweep error:', err.message);
  }
}

function startAbandonedPaymentSweepJob() {
  const { expiryMinutes, sweepIntervalMs } = getCleanupConfig();
  if (expiryMinutes <= 0 || sweepIntervalMs <= 0) {
    console.log('ℹ️ iPay88 abandoned payment sweep disabled (set IPAY88_PENDING_EXPIRY_MINUTES and IPAY88_SWEEP_INTERVAL_MS in .env to enable).');
    return;
  }

  const timer = setInterval(() => {
    sweepAbandonedOnlineOrders();
  }, sweepIntervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  console.log(`🛡️ iPay88 Incomplete Payment Auto-Reconcile active (expiry: ${expiryMinutes}m, interval: ${Math.round(sweepIntervalMs / 1000)}s)`);
}

module.exports = {
  reconcileOrExpirePendingOnlineOrder,
  releaseSupersededCustomerOnlineOrders,
  sweepAbandonedOnlineOrders,
  startAbandonedPaymentSweepJob
};
