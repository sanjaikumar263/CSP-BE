const crypto = require('crypto');
const https = require('https');
const BasePaymentProvider = require('./baseProvider');

class IPay88Provider extends BasePaymentProvider {
  constructor() {
    super('iPay88 OPSG', 'IPAY88');
  }

  getConfig() {
    const baseUrl = (process.env.BASE_URL || '').trim().replace(/\/+$/, '');
    return {
      merchantCode: (process.env.IPAY88_MERCHANT_CODE || '').trim(),
      merchantKey: (process.env.IPAY88_MERCHANT_KEY || '').trim(),
      paymentUrl: (process.env.IPAY88_PAYMENT_URL || '').trim(),
      requeryUrl: (process.env.IPAY88_REQUERY_URL || '').trim(),
      responseUrl: (
        process.env.IPAY88_RESPONSE_URL ||
        (baseUrl ? `${baseUrl}/api/payments/ipay88/response` : '')
      ).trim(),
      backendUrl: (
        process.env.IPAY88_BACKEND_URL ||
        (baseUrl ? `${baseUrl}/api/payments/ipay88/backend` : '')
      ).trim(),
      frontendUrl: (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, ''),
      frontendReturnPath: (process.env.IPAY88_FRONTEND_RETURN_PATH || '').trim(),
      currency: (process.env.IPAY88_CURRENCY || '').trim().toUpperCase(),
      lang: (process.env.IPAY88_LANG || '').trim(),
      signatureType: (process.env.IPAY88_SIGNATURE_TYPE || '').trim(),
      requeryTimeoutMs: Number(process.env.IPAY88_REQUERY_TIMEOUT_MS) || 0
    };
  }

  /**
   * Format numeric amount according to iPay88 spec Section 2.3:
   * Two decimals and thousand comma separators (e.g. 1278.99 -> "1,278.99", 1 -> "1.00")
   */
  formatAmount(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num < 0) {
      throw new Error(`Invalid payment amount: ${amount}`);
    }
    const [intPart, decPart] = num.toFixed(2).split('.');
    const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${withCommas}.${decPart}`;
  }

  /**
   * Parse formatted amount string (e.g. "1,278.99") to a 2-decimal number
   */
  parseAmount(amountStr) {
    const cleaned = String(amountStr ?? '').replace(/,/g, '').trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : NaN;
  }

  /**
   * Strip "." and "," from amount string before hashing (Sections 3.1 & 3.2)
   */
  normalizeAmountForHash(amountStr) {
    return String(amountStr ?? '').replace(/[.,]/g, '').trim();
  }

  /**
   * Compute HMAC-SHA512 lowercase hex digest (Section 3.3)
   */
  computeHmacSha512(toEncrypt, key) {
    return crypto
      .createHmac('sha512', String(key))
      .update(String(toEncrypt), 'utf8')
      .digest('hex');
  }

  /**
   * Constant-time signature comparison
   */
  safeCompareSignature(expectedHex, receivedHex) {
    if (!expectedHex || !receivedHex) return false;
    const a = Buffer.from(String(expectedHex).trim().toLowerCase(), 'utf8');
    const b = Buffer.from(String(receivedHex).trim().toLowerCase(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /**
   * Generate Request Page Signature (Section 3.1)
   * Field order: MerchantKey & MerchantCode & RefNo & Amount(no . or ,) & Currency & Xfield1
   */
  generateRequestSignature({
    merchantKey,
    merchantCode,
    refNo,
    amount,
    currency,
    xfield1 = ''
  }) {
    const cfg = this.getConfig();
    const key = merchantKey !== undefined ? String(merchantKey) : cfg.merchantKey;
    const code = merchantCode !== undefined ? String(merchantCode) : cfg.merchantCode;
    const curr = currency !== undefined ? String(currency) : cfg.currency;
    const cleanAmount = this.normalizeAmountForHash(amount);
    const raw = `${key}${code}${String(refNo)}${cleanAmount}${curr}${String(xfield1 || '')}`;
    return this.computeHmacSha512(raw, key);
  }

  /**
   * Generate Response Page Signature (Section 3.2)
   * Field order: MerchantKey & MerchantCode & PaymentId & RefNo & Amount(no . or ,) & Currency & Status
   */
  generateResponseSignature({
    merchantKey,
    merchantCode,
    paymentId = '',
    refNo,
    amount,
    currency,
    status
  }) {
    const cfg = this.getConfig();
    const key = merchantKey !== undefined ? String(merchantKey) : cfg.merchantKey;
    const code = merchantCode !== undefined ? String(merchantCode) : cfg.merchantCode;
    const curr = currency !== undefined ? String(currency) : cfg.currency;
    const cleanAmount = this.normalizeAmountForHash(amount);
    const raw = `${key}${code}${String(paymentId ?? '')}${String(refNo)}${cleanAmount}${curr}${String(status)}`;
    return this.computeHmacSha512(raw, key);
  }

  /**
   * Build signed HTML POST form payload for iPay88 paymentUrl (Section 2.3)
   */
  async processPayment(order, options = {}) {
    const cfg = this.getConfig();

    if (!cfg.merchantCode || !cfg.merchantKey) {
      throw new Error('iPay88 credentials (IPAY88_MERCHANT_CODE / IPAY88_MERCHANT_KEY) are not configured in .env.');
    }
    if (!cfg.paymentUrl) {
      throw new Error('IPAY88_PAYMENT_URL is not configured in .env.');
    }
    if (!cfg.responseUrl || !cfg.backendUrl) {
      throw new Error('iPay88 callback URLs (IPAY88_RESPONSE_URL / IPAY88_BACKEND_URL) are not configured in .env.');
    }

    const refNo = String(options.refNo || order.orderNumber || '').trim().slice(0, 30);
    const formattedAmount = this.formatAmount(order.totalAmount);
    const currency = String(options.currency || order.currency || cfg.currency).trim().toUpperCase().slice(0, 5);
    const signatureType = String(options.signatureType || cfg.signatureType).trim();

    if (!currency) {
      throw new Error('Payment currency (order.currency or IPAY88_CURRENCY) is not configured.');
    }
    if (!signatureType) {
      throw new Error('IPAY88_SIGNATURE_TYPE is not configured in .env.');
    }

    const paymentId = options.paymentId !== undefined && options.paymentId !== null
      ? String(options.paymentId).trim()
      : '';

    const firstItemName = Array.isArray(order.items) && order.items[0]?.productName
      ? order.items[0].productName
      : refNo;
    const itemCount = Array.isArray(order.items)
      ? order.items.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0)
      : 1;
    const rawProdDesc = options.prodDesc ||
      (itemCount > 1 ? `${firstItemName} (+${itemCount - 1})` : firstItemName);
    const prodDesc = String(rawProdDesc).replace(/[<>"]/g, '').trim().slice(0, 100) || refNo;

    const userName = String(order.customerDetails?.name || '')
      .replace(/[<>"]/g, '')
      .trim()
      .slice(0, 100);
    const userEmail = String(order.customerDetails?.email || '')
      .trim()
      .slice(0, 100);
    const userContact = String(order.customerDetails?.phone || '')
      .replace(/[^\d+]/g, '')
      .trim()
      .slice(0, 20);

    if (!userName) {
      throw new Error('Customer name is required for iPay88 online payment.');
    }
    if (!userEmail) {
      throw new Error('Customer email address is required for iPay88 online payment receipts.');
    }
    if (!userContact) {
      throw new Error('Customer phone number is required for iPay88 online payment.');
    }

    const remark = String(options.remark || order.orderNumber || '').trim().slice(0, 100);
    const lang = String(options.lang || cfg.lang || '').trim().slice(0, 20);
    const xfield1 = String(options.xfield1 || '').trim().slice(0, 100);
    const optionalField = options.optional
      ? (typeof options.optional === 'string' ? options.optional : JSON.stringify(options.optional))
      : '';

    const signature = this.generateRequestSignature({
      merchantKey: cfg.merchantKey,
      merchantCode: cfg.merchantCode,
      refNo,
      amount: formattedAmount,
      currency,
      xfield1
    });

    const formFields = {
      MerchantCode: cfg.merchantCode,
      PaymentId: paymentId,
      RefNo: refNo,
      Amount: formattedAmount,
      Currency: currency,
      ProdDesc: prodDesc,
      UserName: userName,
      UserEmail: userEmail,
      UserContact: userContact,
      Remark: remark,
      Lang: lang,
      SignatureType: signatureType,
      Signature: signature,
      ResponseURL: cfg.responseUrl,
      BackendURL: cfg.backendUrl,
      Optional: optionalField,
      Xfield1: xfield1
    };

    if (options.appdeeplink) {
      formFields.appdeeplink = String(options.appdeeplink).trim().slice(0, 100);
    }

    return {
      success: true,
      paymentMethod: this.code,
      paymentStatus: 'Pending',
      requiresRedirect: true,
      paymentUrl: cfg.paymentUrl,
      method: 'POST',
      fields: formFields
    };
  }

  /**
   * Verify incoming iPay88 ResponseURL or BackendURL POST payload (Sections 2.5, 3.0, 3.2)
   */
  async verifyPayment(payload = {}, expectedOrder = null) {
    const cfg = this.getConfig();

    const merchantCode = String(payload.MerchantCode ?? '').trim();
    const paymentId = String(payload.PaymentId ?? '').trim();
    const refNo = String(payload.RefNo ?? '').trim();
    const amount = String(payload.Amount ?? '').trim();
    const currency = String(payload.Currency ?? '').trim().toUpperCase();
    const remark = String(payload.Remark ?? '').trim();
    const transId = String(payload.TransId ?? '').trim();
    const authCode = String(payload.AuthCode ?? '').trim();
    const status = String(payload.Status ?? '').trim();
    const errDesc = String(payload.ErrDesc ?? '').trim();
    const receivedSignature = String(payload.Signature ?? '').trim();

    if (!merchantCode || merchantCode !== cfg.merchantCode) {
      return {
        valid: false,
        reason: 'MerchantCode mismatch or missing',
        status,
        refNo,
        transId,
        errDesc
      };
    }

    if (expectedOrder) {
      const expectedCurrency = String(expectedOrder.currency || cfg.currency).toUpperCase();
      if (currency !== expectedCurrency) {
        return {
          valid: false,
          reason: `Currency mismatch: expected ${expectedCurrency}, got ${currency}`,
          status,
          refNo,
          transId,
          errDesc
        };
      }

      const receivedAmountNum = this.parseAmount(amount);
      const expectedAmountNum = Number(Number(expectedOrder.totalAmount).toFixed(2));
      if (!Number.isFinite(receivedAmountNum) || receivedAmountNum !== expectedAmountNum) {
        return {
          valid: false,
          reason: `Amount mismatch: expected ${expectedAmountNum.toFixed(2)}, got ${amount}`,
          status,
          refNo,
          transId,
          errDesc
        };
      }
    }

    const expectedSignature = this.generateResponseSignature({
      merchantKey: cfg.merchantKey,
      merchantCode,
      paymentId,
      refNo,
      amount,
      currency,
      status
    });

    const hasSignature = Boolean(receivedSignature);
    const signatureValid = hasSignature && this.safeCompareSignature(expectedSignature, receivedSignature);

    if ((status === '1' || status === '6') && !signatureValid) {
      return {
        valid: false,
        signatureValid: false,
        reason: 'Invalid or missing HMAC-SHA512 signature on payment response',
        status,
        refNo,
        transId,
        errDesc
      };
    }

    if (status === '0' && hasSignature && !signatureValid) {
      return {
        valid: false,
        signatureValid: false,
        reason: 'Invalid HMAC-SHA512 signature on failed payment response',
        status,
        refNo,
        transId,
        errDesc
      };
    }

    let mappedPaymentStatus = 'Failed';
    if (status === '1') mappedPaymentStatus = 'Paid';
    else if (status === '6') mappedPaymentStatus = 'Pending';

    return {
      valid: true,
      signatureValid,
      hasSignature,
      status,
      paymentStatus: mappedPaymentStatus,
      merchantCode,
      paymentId,
      refNo,
      amount,
      currency,
      remark,
      transId,
      authCode,
      errDesc,
      ccName: payload.CCName || '',
      ccNo: payload.CCNo || '',
      bankName: payload.S_bankname || '',
      bankCountry: payload.S_country || '',
      tranDate: payload.TranDate || '',
      optional: payload.Optional || payload.optional || '',
      xfield1: payload.Xfield1 || ''
    };
  }

  /**
   * Server-to-server Re-query against IPAY88_REQUERY_URL (Section 2.11)
   */
  async requeryPayment({ refNo, amount, merchantCode }) {
    const cfg = this.getConfig();
    if (!cfg.requeryUrl) {
      throw new Error('IPAY88_REQUERY_URL is not configured in .env.');
    }

    const code = (merchantCode || cfg.merchantCode || '').trim();
    const formattedAmount = typeof amount === 'number'
      ? this.formatAmount(amount)
      : this.formatAmount(this.parseAmount(amount));

    const params = new URLSearchParams({
      MerchantCode: code,
      RefNo: String(refNo).trim(),
      Amount: formattedAmount
    });

    const urlObj = new URL(cfg.requeryUrl);
    const postBody = params.toString();

    const requestOptions = {
      hostname: urlObj.hostname,
      port: urlObj.port || 443,
      path: `${urlObj.pathname}${urlObj.search || ''}`,
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postBody)
      }
    };
    if (cfg.requeryTimeoutMs > 0) {
      requestOptions.timeout = cfg.requeryTimeoutMs;
    }

    const rawReply = await new Promise((resolve, reject) => {
      const req = https.request(requestOptions, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve(body.trim());
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('iPay88 requery request timed out'));
      });
      req.on('error', reject);
      req.write(postBody);
      req.end();
    });

    const lines = rawReply.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const codeReply = lines.length > 0 ? lines[lines.length - 1] : rawReply;

    return {
      success: codeReply === '00',
      code: codeReply,
      rawReply,
      isPaid: codeReply === '00',
      isFailed: ['Payment fail', 'M88Admin'].includes(codeReply)
    };
  }

  canMarkCollected() {
    return true;
  }
}

module.exports = IPay88Provider;
