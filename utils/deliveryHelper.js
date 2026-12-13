const FREE_DELIVERY_THRESHOLD = 150;

/**
 * Normalize and validate product delivery configuration on the backend.
 * Returns { valid, deliveryType, deliveryCharge, error }.
 */
function normalizeProductDeliveryConfig(input = {}) {
  const rawType = input.deliveryType;
  const rawCharge = input.deliveryCharge;

  const normalizedType =
    rawType === undefined || rawType === null || rawType === ''
      ? 'free'
      : String(rawType).trim().toLowerCase();

  if (!['free', 'paid'].includes(normalizedType)) {
    return {
      valid: false,
      error: "Invalid deliveryType. Allowed values are 'free' or 'paid'."
    };
  }

  if (normalizedType === 'free') {
    return {
      valid: true,
      deliveryType: 'free',
      deliveryCharge: 0
    };
  }

  // deliveryType === 'paid'
  if (rawCharge === undefined || rawCharge === null || rawCharge === '') {
    return {
      valid: false,
      error: 'Please enter a valid delivery charge amount in RM when Delivery Charges is selected.'
    };
  }

  const parsedCharge = Number(rawCharge);
  if (!Number.isFinite(parsedCharge) || parsedCharge <= 0) {
    return {
      valid: false,
      error: 'Delivery charge must be a valid number greater than RM 0 when Delivery Charges is selected.'
    };
  }

  return {
    valid: true,
    deliveryType: 'paid',
    deliveryCharge: Number(parsedCharge.toFixed(2))
  };
}

/**
 * Calculate order delivery charges from verified product records.
 * Rules:
 * - Free delivery threshold: RM 150 based on product subtotal (before delivery).
 * - Deduplicates by productId so multiple quantities or variants of the same product
 *   are only charged once.
 * - Free delivery products contribute RM 0.
 * - If subtotal >= RM 150, final delivery charge is RM 0 and freeDeliveryDiscount equals baseDeliveryCharge.
 *
 * @param {Array<{ productId: string, productName?: string, deliveryType?: string, deliveryCharge?: number, subtotal?: number, unitPrice?: number, quantity?: number }>} items
 * @param {number} [explicitSubtotal] Optional pre-calculated subtotal
 */
function calculateOrderDelivery(items = [], explicitSubtotal = null) {
  const safeItems = Array.isArray(items) ? items : [];

  const subtotal =
    explicitSubtotal !== null && explicitSubtotal !== undefined && Number.isFinite(Number(explicitSubtotal))
      ? Number(Number(explicitSubtotal).toFixed(2))
      : Number(
          safeItems
            .reduce((sum, item) => {
              const lineTotal =
                item.subtotal !== undefined && item.subtotal !== null
                  ? Number(item.subtotal)
                  : Number(item.unitPrice || item.price || 0) * Math.max(1, Number(item.quantity || 1));
              return sum + (Number.isFinite(lineTotal) ? lineTotal : 0);
            }, 0)
            .toFixed(2)
        );

  // Deduplicate delivery charges per unique productId
  const uniqueProductsMap = new Map();
  for (const item of safeItems) {
    const key = String(item.productId || item._id || item.id || '').trim();
    if (!key) continue;

    const dType = String(item.deliveryType || 'free').trim().toLowerCase() === 'paid' ? 'paid' : 'free';
    const rawCharge = Number(item.deliveryCharge || 0);
    const dCharge = dType === 'paid' && Number.isFinite(rawCharge) && rawCharge > 0 ? Number(rawCharge.toFixed(2)) : 0;

    if (!uniqueProductsMap.has(key)) {
      uniqueProductsMap.set(key, {
        productId: key,
        productName: item.productName || item.name || item.title || '',
        deliveryType: dCharge > 0 ? 'paid' : 'free',
        deliveryCharge: dCharge
      });
    }
  }

  const productCharges = Array.from(uniqueProductsMap.values());
  const baseDeliveryCharge = Number(
    productCharges.reduce((sum, p) => sum + p.deliveryCharge, 0).toFixed(2)
  );

  const isFreeDeliveryThresholdMet = subtotal >= FREE_DELIVERY_THRESHOLD;
  const freeDeliveryDiscount = isFreeDeliveryThresholdMet ? baseDeliveryCharge : 0;
  const finalDeliveryCharge = isFreeDeliveryThresholdMet ? 0 : baseDeliveryCharge;
  const freeDeliveryRemaining = isFreeDeliveryThresholdMet
    ? 0
    : Number(Math.max(0, FREE_DELIVERY_THRESHOLD - subtotal).toFixed(2));
  const grandTotal = Number((subtotal + finalDeliveryCharge).toFixed(2));

  return {
    currency: 'MYR',
    freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD,
    subtotal,
    baseDeliveryCharge,
    freeDeliveryDiscount: Number(freeDeliveryDiscount.toFixed(2)),
    deliveryCharge: Number(finalDeliveryCharge.toFixed(2)),
    isFreeDeliveryThresholdMet,
    isFreeDelivery: finalDeliveryCharge === 0,
    freeDeliveryRemaining,
    grandTotal,
    productCharges
  };
}

module.exports = {
  FREE_DELIVERY_THRESHOLD,
  normalizeProductDeliveryConfig,
  calculateOrderDelivery
};
