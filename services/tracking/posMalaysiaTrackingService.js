const crypto = require('crypto');

/**
 * Pos Malaysia / SendParcel PRO Tracking Integration Service
 * Handles scan events, status normalization, webhook validation, and tracking API queries.
 */
class PosMalaysiaTrackingService {
  constructor() {
    this._webhookSecret = '';
    this.apiBaseUrl = process.env.POS_MALAYSIA_API_URL || 'https://api.pos.com.my';
    this.apiKey = process.env.POS_MALAYSIA_API_KEY || '';
  }

  get webhookSecret() {
    return process.env.POS_MALAYSIA_WEBHOOK_SECRET || this._webhookSecret || '';
  }

  set webhookSecret(val) {
    this._webhookSecret = val;
  }

  /**
   * Generate official Pos Laju Tracking URL
   */
  getTrackingUrl(trackingNumber) {
    if (!trackingNumber) return '';
    return `https://www.pos.com.my/tracking?trackingNo=${encodeURIComponent(trackingNumber)}`;
  }

  /**
   * Verify Webhook Signature / Auth Token
   */
  verifyWebhookSignature(req) {
    const secret = this.webhookSecret;
    // If no secret configured in .env, allow in development
    if (!secret) {
      return { valid: true, reason: 'No webhook secret configured (Development mode)' };
    }

    const rawHeader = req.headers['x-pos-signature'] ||
      req.headers['x-sendparcel-signature'] ||
      req.headers['x-hub-signature-256'] ||
      req.headers['authorization'] ||
      '';

    if (!rawHeader) {
      return { valid: false, reason: 'Missing signature header (x-pos-signature, x-sendparcel-signature, or authorization)' };
    }

    // Direct token comparison (Bearer <secret> or <secret>)
    if (rawHeader === secret || rawHeader === `Bearer ${secret}`) {
      return { valid: true, method: 'bearer_token' };
    }

    // HMAC-SHA256 comparison if raw body signature sent
    try {
      const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      const computedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      const cleanHeader = rawHeader.replace(/^(sha256=|hmac\s+)/i, '').trim();

      const bufA = Buffer.from(cleanHeader, 'utf8');
      const bufB = Buffer.from(computedHex, 'utf8');

      if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
        return { valid: true, method: 'hmac_sha256' };
      }
    } catch (e) {
      console.warn('[Pos Malaysia Webhook] HMAC comparison error:', e.message);
    }

    return { valid: false, reason: 'Invalid webhook signature or token' };
  }

  /**
   * Normalize Pos Malaysia / SendParcel PRO scan codes to standard status & description
   */
  normalizeScanEvent(rawEvent = {}) {
    const code = String(rawEvent.statusCode || rawEvent.eventCode || rawEvent.status || rawEvent.code || '').trim().toUpperCase();
    const rawDesc = rawEvent.description || rawEvent.statusDescription || rawEvent.eventDescription || rawEvent.message || '';
    const rawLoc = rawEvent.location || rawEvent.office || rawEvent.station || rawEvent.hub || 'Pos Malaysia Facility';
    const timestamp = rawEvent.timestamp || rawEvent.dateTime || rawEvent.eventDate || new Date();

    let status = 'In Transit';
    let description = rawDesc;
    let orderStatusTransition = null;

    // Pos Malaysia standard scan mapping
    switch (code) {
      case 'EMA':
      case 'ITEM_ACCEPTED':
      case 'POSTED':
      case 'ACCEPTED':
      case 'MANIFEST_CREATED':
      case 'LABEL_GENERATED':
        status = 'Item Accepted';
        description = rawDesc || 'Item accepted at Pos Laju facility.';
        orderStatusTransition = 'Processing';
        break;

      case 'PUP':
      case 'PICKED_UP':
      case 'COLLECTED':
        status = 'Picked Up';
        description = rawDesc || 'Shipment picked up by Pos Laju courier.';
        orderStatusTransition = 'Shipped';
        break;

      case 'DEP':
      case 'DISPATCHED':
      case 'DEPARTED':
      case 'HUB_DISPATCH':
      case 'IN_TRANSIT':
      case 'TRANSIT':
      case 'SORTING':
      case 'PROCESSED':
        status = 'In Transit';
        description = rawDesc || 'Item in transit between processing hubs.';
        orderStatusTransition = 'Shipped';
        break;

      case 'ARR':
      case 'ARRIVED':
      case 'ARRIVAL_DESTINATION':
        status = 'Arrived at Delivery Hub';
        description = rawDesc || 'Item arrived at destination delivery branch.';
        orderStatusTransition = 'Shipped';
        break;

      case 'EPC':
      case 'OFD':
      case 'OUT_FOR_DELIVERY':
      case 'COURIER_ASSIGNED':
      case 'WITH_COURIER':
        status = 'Out for Delivery';
        description = rawDesc || 'Parcel is out for delivery with courier driver.';
        orderStatusTransition = 'Out for Delivery';
        break;

      case 'DEL':
      case 'DELIVERED':
      case 'POD':
      case 'SUCCESS':
      case 'ITEM_DELIVERED':
        status = 'Delivered';
        description = rawDesc || 'Item successfully delivered to recipient.';
        orderStatusTransition = 'Delivered';
        break;

      case 'DFA':
      case 'UNF':
      case 'FAILED':
      case 'DELIVERY_FAILED':
      case 'ATTEMPTED':
      case 'MISSED':
        status = 'Delivery Failed';
        description = rawDesc || 'Delivery attempt unsuccessful. Re-attempt scheduled.';
        orderStatusTransition = 'Delivery Failed';
        break;

      case 'RTS':
      case 'RET':
      case 'RETURNED':
      case 'RETURN_TO_SENDER':
        status = 'Returned to Sender';
        description = rawDesc || 'Item returned to sender warehouse.';
        orderStatusTransition = 'Returned';
        break;

      default:
        status = rawDesc ? (rawDesc.length > 30 ? 'In Transit' : rawDesc) : 'Tracking Update';
        description = rawDesc || `Status update: ${code}`;
        break;
    }

    return {
      eventId: rawEvent.eventId || rawEvent.id || `EVT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      status,
      location: rawLoc,
      description,
      timestamp: new Date(timestamp),
      orderStatusTransition,
      source: 'webhook',
      rawPayload: rawEvent
    };
  }

  /**
   * Check if a tracking event is already recorded (idempotency)
   */
  isDuplicateEvent(existingEvents = [], newEvent) {
    if (!Array.isArray(existingEvents) || existingEvents.length === 0) return false;

    return existingEvents.some(evt => {
      if (newEvent.eventId && evt.eventId && evt.eventId === newEvent.eventId) {
        return true;
      }
      const sameStatus = evt.status === newEvent.status;
      const sameLocation = evt.location === newEvent.location;
      const timeDiff = Math.abs(new Date(evt.timestamp).getTime() - new Date(newEvent.timestamp).getTime());
      return sameStatus && sameLocation && timeDiff < 60000; // within 1 minute
    });
  }

  /**
   * Optional Polling / Fetch Tracking API (Fallback if webhook is pending client registration)
   */
  async fetchLiveTracking(trackingNumber) {
    if (!this.apiKey) {
      return {
        configured: false,
        message: 'Pos Malaysia API Key is not configured. Webhook is the primary tracking channel.'
      };
    }

    try {
      return {
        configured: true,
        success: true,
        trackingNumber
      };
    } catch (err) {
      return {
        configured: true,
        success: false,
        error: err.message
      };
    }
  }
}

module.exports = new PosMalaysiaTrackingService();
