/**
 * Base Payment Provider Interface
 * All payment methods (COD, Razorpay, iPay88, Stripe) implement this interface.
 */
class BasePaymentProvider {
  constructor(name, code) {
    this.name = name;
    this.code = code;
  }

  /**
   * Process order payment initialization
   * @param {Object} order - The Order document
   * @param {Object} options - Additional payment metadata
   * @returns {Promise<Object>} Payment initiation response
   */
  async processPayment(order, options = {}) {
    throw new Error(`processPayment() not implemented for ${this.code}`);
  }

  /**
   * Verify an incoming payment confirmation/webhook
   * @param {Object} payload - Verification payload
   * @returns {Promise<Object>} Verification result
   */
  async verifyPayment(payload) {
    throw new Error(`verifyPayment() not implemented for ${this.code}`);
  }

  /**
   * Check if payment can be marked collected
   */
  canMarkCollected(order) {
    return true;
  }
}

module.exports = BasePaymentProvider;
