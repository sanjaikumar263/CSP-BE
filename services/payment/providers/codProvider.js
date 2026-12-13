const BasePaymentProvider = require('./baseProvider');

class CODProvider extends BasePaymentProvider {
  constructor() {
    super('Cash on Delivery', 'COD');
  }

  /**
   * For Cash on Delivery, payment status begins as Pending
   * No immediate online transaction or redirect is required.
   */
  async processPayment(order, options = {}) {
    return {
      success: true,
      paymentMethod: 'COD',
      paymentStatus: 'Pending',
      requiresRedirect: false,
      message: 'Cash on Delivery selected. Payment to be collected upon parcel handover.'
    };
  }

  /**
   * Verify COD payment collection
   */
  async verifyPayment(payload) {
    return {
      success: true,
      paymentStatus: 'Paid',
      paidAt: new Date(),
      collectedBy: payload.collectedBy || 'Courier / Admin'
    };
  }

  /**
   * Validate if COD order can be marked collected
   */
  canMarkCollected(order) {
    // COD should only be marked collected if order is at least shipped or delivered
    const validStatuses = ['Shipped', 'Out for Delivery', 'Delivered', 'Processing', 'Packed'];
    return validStatuses.includes(order.orderStatus);
  }
}

module.exports = CODProvider;
