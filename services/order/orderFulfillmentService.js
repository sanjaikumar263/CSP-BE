const Order = require('../../models/Order');
const Product = require('../../models/Product');
const Customer = require('../../models/Customer');
const emailService = require('../email/emailService');
const posClient = require('../courier/posMalaysiaClient');
const posOrderService = require('../courier/posMalaysiaOrderService');
const posTrackingService = require('../tracking/posMalaysiaTrackingService');

/**
 * Register Pos Malaysia shipment consignment (Single or Bulk) for a paid online order
 */
async function registerPosConsignmentForOrder(order) {
  if (!order) return { created: false };
  if (order.shipment && order.shipment.trackingNumber) {
    return {
      created: true,
      alreadyExists: true,
      shipment: order.shipment
    };
  }

  const verifiedItems = Array.isArray(order.items) ? order.items : [];
  const totalItemUnits = verifiedItems.reduce((sum, i) => sum + (i.quantity || 1), 0);
  const isBulkOrder = verifiedItems.length > 1 || totalItemUnits > 1;

  const serviceCode = order.shipment?.serviceCode || 'POS_LAJU_DOM';
  const serviceName =
    order.shipment?.serviceName ||
    (serviceCode === 'POS_LAJU_NEXTDAY'
      ? 'Pos Laju Priority Next-Day Express'
      : 'Pos Laju Domestic Standard');
  const serviceLevel = serviceCode === 'POS_LAJU_NEXTDAY' ? 'Express' : 'Standard';
  const parcelWeightKg =
    order.shipment?.weightKg ||
    Math.max(
      0.1,
      Number(
        verifiedItems
          .reduce((sum, i) => sum + ((Number(i.parcelDetails?.weight) || 1) * (i.quantity || 1)), 0)
          .toFixed(2)
      )
    );

  const shipmentData = {
    ...(order.shipment ? (order.shipment.toObject ? order.shipment.toObject() : order.shipment) : {}),
    provider: 'Pos Malaysia',
    serviceCode,
    serviceName,
    weightKg: parcelWeightKg,
    trackingNumbers: Array.isArray(order.shipment?.trackingNumbers) ? [...order.shipment.trackingNumbers] : [],
    events: Array.isArray(order.shipment?.events) ? [...order.shipment.events] : []
  };

  let posOrderCreated = false;
  const customShippingNotes = (order.shippingAddress?.notes || '').trim();

  try {
    if (!isBulkOrder) {
      console.log(`[Fulfillment] Single-item paid order -> Invoking Pos Malaysia Single Create API (/api/order/v2.1/create) for ${order.orderNumber}...`);
      const primaryParcel = verifiedItems[0]?.parcelDetails || {};
      const orderPayloadData = {
        _id: order._id,
        orderNumber: order.orderNumber,
        customerDetails: order.customerDetails,
        shippingAddress: order.shippingAddress,
        items: verifiedItems,
        totalAmount: order.totalAmount,
        paymentMethod: (order.paymentMethod || 'IPAY88').toUpperCase(),
        parcelDetails: {
          weight: parcelWeightKg,
          length: Number(primaryParcel.length) || undefined,
          width: Number(primaryParcel.width) || undefined,
          height: Number(primaryParcel.height) || undefined,
          parcelNotes: customShippingNotes || primaryParcel.parcelNotes || '',
          itemCategoryDetails: primaryParcel.itemCategoryDetails || ''
        },
        shipment: { weightKg: parcelWeightKg }
      };

      const posPayload = await posOrderService.buildOrderPayload(orderPayloadData, {
        service_level: serviceLevel,
        ...(customShippingNotes ? { parcel_notes: customShippingNotes } : {}),
        pickupRequired: false
      });

      const posResponse = await posClient.post('/api/order/v2.1/create', posPayload);
      const resData = posResponse.data || posResponse;
      const trackingNumber = resData.tracking_no || resData.consignment_no || resData.trackingNo || '';
      const routingCode = resData.routing_code || '';
      const trackingUrl = resData.tracking_url || (trackingNumber ? posTrackingService.getTrackingUrl(trackingNumber) : '');
      const consignmentPdf = resData.consignment?.pdf || resData.consignment_pdf || '';
      const posOrderNumber = resData.order_id || resData.order_number || '';

      if (!trackingNumber) {
        throw new Error(`Pos Malaysia did not return a tracking number. Response: ${JSON.stringify(resData)}`);
      }

      shipmentData.trackingNumber = trackingNumber;
      shipmentData.trackingNumbers = [trackingNumber];
      shipmentData.trackingUrl = trackingUrl;
      shipmentData.routingCode = routingCode;
      shipmentData.consignmentPdf = consignmentPdf;
      shipmentData.posOrderNumber = posOrderNumber;
      shipmentData.events.push({
        eventId: `EVT-POS-${Date.now()}`,
        status: 'Consignment Registered',
        location: posPayload.sender?.address?.city || process.env.POS_MALAYSIA_SENDER_CITY || '',
        description: `Consignment note registered with Pos Malaysia API v2.1 (${trackingNumber}). Routing: ${routingCode || 'Standard'}.`,
        timestamp: new Date(),
        source: 'api',
        rawPayload: resData
      });
      posOrderCreated = true;
    } else {
      console.log(`[Fulfillment] Multi-item paid order -> Invoking Pos Malaysia Bulk Create API (/api/order/v2.1/bulk-create) for ${order.orderNumber}...`);
      const shippingFee = Number(order.shippingFee || 0);
      const subOrders = verifiedItems.map((item, idx) => {
        const itemPd = item.parcelDetails || {};
        const itemWeightKg = Math.max(0.1, Number(((Number(itemPd.weight) || 1) * (item.quantity || 1)).toFixed(2)));
        const itemTotal = Number((Number(item.subtotal || 0) + (idx === 0 ? shippingFee : 0)).toFixed(2));
        return {
          _id: `${order.orderNumber}-${idx + 1}`,
          orderNumber: `${order.orderNumber}-${idx + 1}`,
          customerDetails: order.customerDetails,
          shippingAddress: order.shippingAddress,
          items: [item],
          totalAmount: itemTotal,
          paymentMethod: (order.paymentMethod || 'IPAY88').toUpperCase(),
          parcelDetails: {
            weight: itemWeightKg,
            length: Number(itemPd.length) || undefined,
            width: Number(itemPd.width) || undefined,
            height: Number(itemPd.height) || undefined,
            parcelNotes: customShippingNotes || itemPd.parcelNotes || '',
            itemCategoryDetails: itemPd.itemCategoryDetails || ''
          },
          shipment: { weightKg: itemWeightKg }
        };
      });

      const bulkPayload = await posOrderService.buildBulkOrderPayload(subOrders, {
        service_level: serviceLevel,
        ...(customShippingNotes ? { parcel_notes: customShippingNotes } : {}),
        pickupRequired: false
      });

      const bulkResponse = await posClient.post('/api/order/v2.1/bulk-create', bulkPayload);
      const resData = bulkResponse.data || bulkResponse;
      const successEntries = (resData.success && typeof resData.success === 'object')
        ? Object.entries(resData.success)
        : [];
      const trackingNumbers = successEntries.map(([tn]) => tn);
      const primaryTracking = trackingNumbers[0] || '';
      const primaryInfo = successEntries[0]?.[1] || {};
      const batchPdf = resData.consignment?.pdf || primaryInfo.consignment_label?.pdf || '';
      const trackingUrl = primaryInfo.tracking_url || (primaryTracking ? posTrackingService.getTrackingUrl(primaryTracking) : '');

      if (trackingNumbers.length === 0) {
        throw new Error(`Pos Malaysia Bulk Create returned no tracking numbers. Response: ${JSON.stringify(resData)}`);
      }

      shipmentData.trackingNumber = primaryTracking;
      shipmentData.trackingNumbers = trackingNumbers;
      shipmentData.trackingUrl = trackingUrl;
      shipmentData.routingCode = primaryInfo.routing_code || '';
      shipmentData.consignmentPdf = batchPdf;
      shipmentData.posOrderNumber = resData.pickup_number || '';
      shipmentData.events.push({
        eventId: `EVT-POS-BULK-${Date.now()}`,
        status: 'Bulk Consignment Registered',
        location: bulkPayload.order?.[0]?.sender?.address?.city || process.env.POS_MALAYSIA_SENDER_CITY || '',
        description: `Bulk consignments registered with Pos Malaysia API v2.1 (${trackingNumbers.join(', ')}).`,
        timestamp: new Date(),
        source: 'api',
        rawPayload: resData
      });
      posOrderCreated = true;
    }
  } catch (courierErr) {
    console.warn(`[Fulfillment] Pos Malaysia API call failed for paid order ${order.orderNumber} (order kept safe for manual/retry sync):`, courierErr.message);
    shipmentData.events.push({
      eventId: `EVT-POS-PENDING-${Date.now()}`,
      status: 'Payment Confirmed • Awaiting Courier Dispatch',
      location: process.env.POS_MALAYSIA_SENDER_CITY || '',
      description: `Online payment confirmed. Pos Malaysia consignment sync pending (${courierErr.message}).`,
      timestamp: new Date(),
      source: 'system'
    });
  }

  order.shipment = shipmentData;
  await order.save();

  return {
    created: posOrderCreated,
    shipment: order.shipment
  };
}

/**
 * Restore product inventory for an unpaid/failed online order (idempotent via cancellation.stockRestored)
 */
async function restoreOrderInventory(orderId) {
  const lockedOrder = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentStatus: { $ne: 'Paid' },
      'cancellation.stockRestored': { $ne: true }
    },
    {
      $set: { 'cancellation.stockRestored': true }
    },
    { new: true }
  );

  if (!lockedOrder) return false;

  for (const item of lockedOrder.items || []) {
    const prodId = item.productId || item.product;
    if (!prodId) continue;
    const product = await Product.findById(prodId);
    if (!product) continue;

    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    const selColor = (item.selectedColor || '').trim();
    const selSize = (item.selectedSize || '').trim();

    if (Array.isArray(product.variants) && product.variants.length > 0) {
      let variant = product.variants.find(v => {
        const colorMatch = !selColor || (v.color && v.color.toLowerCase() === selColor.toLowerCase());
        const sizeMatch = !selSize || (v.size && v.size.toLowerCase() === selSize.toLowerCase());
        return colorMatch && sizeMatch;
      });
      if (!variant && selSize) {
        variant = product.variants.find(v => v.size && v.size.toLowerCase() === selSize.toLowerCase());
      }
      if (variant) {
        variant.stockQuantity = (parseInt(variant.stockQuantity, 10) || 0) + qty;
        variant.inStock = variant.stockQuantity > 0;
        product.stockQuantity = product.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
        product.inStock = product.stockQuantity > 0;
      } else {
        product.stockQuantity = (parseInt(product.stockQuantity, 10) || 0) + qty;
        product.inStock = product.stockQuantity > 0;
      }
    } else {
      product.stockQuantity = (parseInt(product.stockQuantity, 10) || 0) + qty;
      product.inStock = product.stockQuantity > 0;
    }

    await product.save();
  }

  return true;
}

/**
 * Re-deduct inventory if an order whose stock was restored is retried or paid via delayed callback
 */
async function deductOrderInventoryIfRestored(order, { strict = false } = {}) {
  if (!order.cancellation?.stockRestored) return { ok: true };

  const productsToSave = [];
  for (const item of order.items || []) {
    const prodId = item.productId || item.product;
    if (!prodId) continue;
    const product = await Product.findById(prodId);
    if (!product) {
      if (strict) return { ok: false, message: `Product "${item.productName}" is no longer available.` };
      continue;
    }

    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    const selColor = (item.selectedColor || '').trim();
    const selSize = (item.selectedSize || '').trim();

    if (Array.isArray(product.variants) && product.variants.length > 0) {
      let variant = product.variants.find(v => {
        const colorMatch = !selColor || (v.color && v.color.toLowerCase() === selColor.toLowerCase());
        const sizeMatch = !selSize || (v.size && v.size.toLowerCase() === selSize.toLowerCase());
        return colorMatch && sizeMatch;
      });
      if (!variant && selSize) {
        variant = product.variants.find(v => v.size && v.size.toLowerCase() === selSize.toLowerCase());
      }
      if (variant) {
        if (strict && variant.stockQuantity < qty) {
          return { ok: false, message: `Insufficient stock for "${product.name}". Only ${variant.stockQuantity} left.` };
        }
        variant.stockQuantity = Math.max(0, (parseInt(variant.stockQuantity, 10) || 0) - qty);
        variant.inStock = variant.stockQuantity > 0;
        product.stockQuantity = product.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
        product.inStock = product.stockQuantity > 0;
      } else {
        if (strict && product.stockQuantity < qty) {
          return { ok: false, message: `Insufficient stock for "${product.name}". Only ${product.stockQuantity} left.` };
        }
        product.stockQuantity = Math.max(0, (parseInt(product.stockQuantity, 10) || 0) - qty);
        product.inStock = product.stockQuantity > 0;
      }
    } else {
      if (strict && product.stockQuantity < qty) {
        return { ok: false, message: `Insufficient stock for "${product.name}". Only ${product.stockQuantity} left.` };
      }
      product.stockQuantity = Math.max(0, (parseInt(product.stockQuantity, 10) || 0) - qty);
      product.inStock = product.stockQuantity > 0;
    }

    productsToSave.push(product);
  }

  for (const p of productsToSave) {
    await p.save();
  }

  await Order.findByIdAndUpdate(order._id, {
    $set: { 'cancellation.stockRestored': false }
  });

  return { ok: true };
}

/**
 * Complete post-payment fulfillment for an online order (Customer stats + Pos Malaysia + Email)
 */
async function fulfillPaidOnlineOrder(order) {
  if (!order) return null;

  if (order.cancellation?.stockRestored) {
    await deductOrderInventoryIfRestored(order, { strict: false });
  }

  if (order.userId) {
    try {
      await Customer.findByIdAndUpdate(order.userId, {
        $inc: { totalOrders: 1, totalSpent: order.totalAmount }
      });
    } catch (custErr) {
      console.warn('[Fulfillment] Could not update customer statistics:', custErr.message);
    }
  }

  await registerPosConsignmentForOrder(order);

  if (order.customerDetails?.email) {
    emailService.sendOrderConfirmationEmail(order).catch(err => {
      console.warn('[Fulfillment] Failed to send paid order confirmation email:', err.message);
    });
  }

  return order;
}

module.exports = {
  registerPosConsignmentForOrder,
  restoreOrderInventory,
  deductOrderInventoryIfRestored,
  fulfillPaidOnlineOrder
};
