const CODProvider = require('./providers/codProvider');
const IPay88Provider = require('./providers/ipay88Provider');

class PaymentService {
  constructor() {
    this.providers = new Map();
    // Register Supported Payment Providers
    this.registerProvider(new CODProvider());
    const ipay88 = new IPay88Provider();
    this.registerProvider(ipay88);
    // Alias ONLINE_BANKING and CREDIT_CARD to iPay88 OPSG gateway
    this.providers.set('ONLINE_BANKING', ipay88);
    this.providers.set('CREDIT_CARD', ipay88);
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
   * Verify incoming gateway response / callback
   */
  async verifyOrderPayment(code, payload, expectedOrder = null) {
    const provider = this.getProvider(code);
    return await provider.verifyPayment(payload, expectedOrder);
  }

  /**
   * Re-query payment status from gateway
   */
  async requeryOrderPayment(code, params = {}) {
    const provider = this.getProvider(code);
    if (typeof provider.requeryPayment !== 'function') {
      throw new Error(`Re-query is not supported for provider '${code}'.`);
    }
    return await provider.requeryPayment(params);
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
