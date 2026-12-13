const CODProvider = require('./providers/codProvider');

class PaymentService {
  constructor() {
    this.providers = new Map();
    // Register Default COD Provider
    this.registerProvider(new CODProvider());
  }

  registerProvider(provider) {
    this.providers.set(provider.code.toUpperCase(), provider);
  }

  getProvider(code) {
    const provider = this.providers.get((code || 'COD').toUpperCase());
    if (!provider) {
      throw new Error(`Payment provider '${code}' is not supported or configured.`);
    }
    return provider;
  }

  /**
   * Initialize order payment with appropriate provider
   */
  async processOrderPayment(order, options = {}) {
    const provider = this.getProvider(order.paymentMethod);
    return await provider.processPayment(order, options);
  }

  /**
   * Validate if payment can be marked collected
   */
  canMarkCollected(order) {
    const provider = this.getProvider(order.paymentMethod);
    return provider.canMarkCollected(order);
  }
}

module.exports = new PaymentService();
