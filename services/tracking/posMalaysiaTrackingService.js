const crypto = require('crypto');
const posClient = require('../courier/posMalaysiaClient');
const posAuthService = require('../courier/posMalaysiaAuthService');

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

    const customHeaderName = (process.env.POS_MALAYSIA_WEBHOOK_HEADER || '').trim().toLowerCase();
    const rawHeader =
      (customHeaderName && req.headers[customHeaderName]) ||
      req.headers['x-pos-signature'] ||
      req.headers['x-sendparcel-signature'] ||
      req.headers['x-hub-signature-256'] ||
      req.headers['x-webhook-secret'] ||
      req.headers['x-api-key'] ||
      req.headers['authorization'] ||
      '';

    if (!rawHeader) {
      return {
        valid: false,
        reason: `Missing signature header (expected ${customHeaderName || 'x-pos-signature'}, x-sendparcel-signature, x-api-key, or authorization)`
      };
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
    const rawCodeCandidate =
      rawEvent.EventType ||
      rawEvent.event_type ||
      rawEvent.event_code ||
      rawEvent.eventCode ||
      rawEvent.statusCode ||
      rawEvent.status_code ||
      rawEvent.status ||
      rawEvent.code ||
      '';
    const code = String(rawCodeCandidate).trim().toUpperCase();

    const eventName = String(
      rawEvent.event_name ||
      rawEvent.eventName ||
      rawEvent.statusName ||
      ''
    ).trim();

    const rawDesc = String(
      rawEvent.event_description ||
      rawEvent.description ||
      rawEvent.statusDescription ||
      rawEvent.eventDescription ||
      rawEvent.message ||
      eventName ||
      ''
    ).trim();

    const rawLoc = String(
      rawEvent.location ||
      rawEvent.office ||
      rawEvent.station ||
      rawEvent.hub ||
      rawEvent.facility ||
      rawEvent.branch ||
      'Pos Malaysia Facility'
    ).trim();

    const rawTimestamp =
      rawEvent.event_date ||
      rawEvent.event_datetime ||
      rawEvent.eventDate ||
      rawEvent.timestamp ||
      rawEvent.dateTime ||
      rawEvent.date ||
      rawEvent.created_at ||
      new Date();

    const parsedDate = new Date(rawTimestamp);
    const timestamp = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    let status = 'In Transit';
    let description = rawDesc;
    let orderStatusTransition = null;

    // Pos Malaysia SendParcel PRO v2.1, Track & Trace v4 (Axis), & legacy scan code mapping
    switch (code) {
      case 'O_CRE':
      case 'ORDER_CREATED':
      case 'P_ASSIGN':
      case 'P_RESCH':
      case 'P_NOTATTEMPT':
      case 'P_FAILED':
      case 'EMA':
      case 'ITEM_ACCEPTED':
      case 'POSTED':
      case 'ACCEPTED':
      case 'MANIFEST_CREATED':
      case 'LABEL_GENERATED':
        status = eventName || 'Item Accepted';
        description = rawDesc || 'Item registered/accepted at Pos Malaysia.';
        orderStatusTransition = 'Processing';
        break;

      case 'P_SUCCESS':
      case 'PICKUP_SUCCESS':
      case 'DRP_OFF':
      case 'DRP_OFF_AGENT':
      case 'PUP':
      case 'PICKED_UP':
      case 'COLLECTED':
        status = eventName || 'Picked Up';
        description = rawDesc || 'Shipment picked up / received by Pos Malaysia.';
        orderStatusTransition = 'Shipped';
        break;

      case 'SIP_INBOUND':
      case 'SHIPMENT_INBOUNDED_AT_FACILITY':
      case 'T_DISPATCH':
      case 'TRIP_DISPATCHING':
      case 'HIP':
      case 'HIP_INBOUND':
      case 'LMI':
      case 'FORCE_INBOUNDED':
      case 'DEP':
      case 'DISPATCHED':
      case 'DEPARTED':
      case 'HUB_DISPATCH':
      case 'IN_TRANSIT':
      case 'TRANSIT':
      case 'SORTING':
      case 'PROCESSED':
        status = eventName || 'In Transit';
        description = rawDesc || 'Item in transit between Pos Malaysia processing hubs.';
        orderStatusTransition = 'Shipped';
        break;

      case 'ARR':
      case 'ARRIVED':
      case 'ARRIVAL_DESTINATION':
        status = eventName || 'Arrived at Delivery Hub';
        description = rawDesc || 'Item arrived at destination delivery branch.';
        orderStatusTransition = 'Shipped';
        break;

      case 'LM_ASSIGN':
      case 'DELIVERY_ASSIGNED':
      case 'LM_OFD':
      case 'EPC':
      case 'OFD':
      case 'OUT_FOR_DELIVERY':
      case 'COURIER_ASSIGNED':
      case 'WITH_COURIER':
        status = 'Out for Delivery';
        description = rawDesc || 'Parcel is out for delivery with Pos Malaysia rider.';
        orderStatusTransition = 'Out for Delivery';
        break;

      case 'LM_DEL':
      case 'DELIVERY_SUCCESS':
      case 'D_SUCCESS':
      case 'DEL':
      case 'DELIVERED':
      case 'POD':
      case 'SUCCESS':
      case 'ITEM_DELIVERED':
        status = 'Delivered';
        description = rawDesc || 'Item successfully delivered to recipient.';
        orderStatusTransition = 'Delivered';
        break;

      case 'LM_FAILED':
      case 'LM_UNSUCCESS':
      case 'LM_NOTATTEMPT':
      case 'DELIVERY_UNSUCCESSFUL':
      case 'D_FAILED':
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

      case 'RTO':
      case 'LM_RTS':
      case 'RTS':
      case 'RET':
      case 'RETURNED':
      case 'RETURN_TO_SENDER':
        status = 'Returned to Sender';
        description = rawDesc || 'Item returned to sender warehouse.';
        orderStatusTransition = 'Returned';
        break;

      default: {
        const combinedText = `${code} ${eventName} ${rawDesc}`.toLowerCase();
        if (combinedText.includes('out for delivery')) {
          status = 'Out for Delivery';
          orderStatusTransition = 'Out for Delivery';
        } else if (
          (combinedText.includes('delivered') || combinedText.includes('delivery success')) &&
          !combinedText.includes('not delivered') &&
          !combinedText.includes('unsuccessful') &&
          !combinedText.includes('failed')
        ) {
          status = 'Delivered';
          orderStatusTransition = 'Delivered';
        } else if (combinedText.includes('failed') || combinedText.includes('unsuccessful')) {
          status = 'Delivery Failed';
          orderStatusTransition = 'Delivery Failed';
        } else if (combinedText.includes('return')) {
          status = 'Returned to Sender';
          orderStatusTransition = 'Returned';
        } else {
          status = eventName || (rawDesc ? (rawDesc.length > 35 ? 'In Transit' : rawDesc) : 'Tracking Update');
        }
        description = rawDesc || `Status update: ${code || 'Update'}`;
        break;
      }
    }

    return {
      eventId: rawEvent.event_id || rawEvent.eventId || rawEvent.id || `EVT-${code || 'POS'}-${timestamp.getTime()}`,
      status,
      location: rawLoc,
      description,
      timestamp,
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
   * Call Pos Malaysia Track & Trace v4 API
   * GET /api/tracking-external/v4?id=<trackingNumber>&accountNo=<accountNo>
   */
  async fetchLiveTracking(trackingNumber, accountNo = null) {
    const cleanTracking = String(trackingNumber || '').trim();
    if (!cleanTracking) {
      throw new Error('Tracking number is required to query Pos Malaysia Track & Trace v4.');
    }

    const resolvedAccountNo = String(
      accountNo ||
      process.env.POS_MALAYSIA_ACCOUNT_NUMBER ||
      process.env.COURIER_ACCOUNT_NUMBER ||
      (posAuthService.getEnvironment() === 'stage' ? '8800000000' : '')
    ).trim();

    if (!resolvedAccountNo) {
      throw new Error('POS_MALAYSIA_ACCOUNT_NUMBER is required for Track & Trace v4.');
    }

    console.log(`[Pos Malaysia Track v4] Fetching GET /api/tracking-external/v4?id=${cleanTracking}&accountNo=${resolvedAccountNo}...`);
    const rawResponse = await posClient.get('/api/tracking-external/v4', {
      id: cleanTracking,
      accountNo: resolvedAccountNo
    });

    // Extract event list from common Pos Malaysia Track & Trace v4 response shapes
    let rawEvents = [];
    if (Array.isArray(rawResponse)) {
      rawEvents = rawResponse;
    } else if (rawResponse && typeof rawResponse === 'object') {
      const dataNode = rawResponse.data;
      if (Array.isArray(dataNode)) {
        rawEvents = dataNode;
      } else if (dataNode && typeof dataNode === 'object') {
        rawEvents =
          dataNode.tracking_details ||
          dataNode.trackingDetails ||
          dataNode.events ||
          dataNode.scans ||
          dataNode.history ||
          dataNode.process ||
          (Array.isArray(dataNode.results) ? dataNode.results : []);
        if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
          if (dataNode.event_code || dataNode.status || dataNode.process || dataNode.description) {
            rawEvents = [dataNode];
          }
        }
      } else {
        rawEvents =
          rawResponse.tracking_details ||
          rawResponse.trackingDetails ||
          rawResponse.events ||
          rawResponse.scans ||
          rawResponse.history ||
          [];
      }
    }

    return {
      success: true,
      trackingNumber: cleanTracking,
      accountNo: resolvedAccountNo,
      eventsCount: Array.isArray(rawEvents) ? rawEvents.length : 0,
      rawEvents: Array.isArray(rawEvents) ? rawEvents : [],
      rawResponse
    };
  }

  /**
   * Sync an Order document in MongoDB with live Pos Malaysia Track & Trace v4 events
   */
  async syncOrderTrackingFromPos(order, options = {}) {
    if (!order) {
      throw new Error('Order document is required for tracking sync.');
    }

    const trackingNumber = String(order.shipment?.trackingNumber || '').trim();
    if (!trackingNumber) {
      throw new Error('This order does not have a Pos Malaysia tracking number yet.');
    }

    const liveResult = await this.fetchLiveTracking(trackingNumber, options.accountNo);
    const rawEvents = liveResult.rawEvents || [];

    if (!order.shipment) {
      order.shipment = { events: [] };
    }
    if (!Array.isArray(order.shipment.events)) {
      order.shipment.events = [];
    }

    // Sort chronologically (oldest first) so status transitions progress cleanly
    const normalizedEvents = rawEvents
      .map(evt => {
        const parsed = this.normalizeScanEvent({
          ...evt,
          EventType: evt.EventType || evt.event_type,
          event_code: evt.EventType || evt.event_type || evt.event_code || evt.eventCode || evt.statusCode || evt.code,
          event_name: evt.event_name || evt.eventName || evt.process || evt.status,
          event_description: evt.event_description || evt.description || evt.process || evt.message,
          location: evt.location || evt.office || evt.station || evt.hub,
          event_date: evt.event_date || evt.date || evt.dateTime || evt.timestamp || evt.eventDate
        });
        return { ...parsed, source: 'api' };
      })
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    let addedEventsCount = 0;
    let statusUpdated = false;
    const previousStatus = order.orderStatus;

    const statusRank = {
      Pending: 1,
      Confirmed: 2,
      Processing: 3,
      Packed: 4,
      Shipped: 5,
      'Out for Delivery': 6,
      'Delivery Failed': 6,
      Delivered: 7,
      Returned: 8
    };

    for (const parsedEvent of normalizedEvents) {
      if (!this.isDuplicateEvent(order.shipment.events, parsedEvent)) {
        order.shipment.events.push({
          eventId: parsedEvent.eventId,
          status: parsedEvent.status,
          location: parsedEvent.location,
          description: parsedEvent.description,
          timestamp: parsedEvent.timestamp,
          source: 'api',
          rawPayload: parsedEvent.rawPayload
        });
        addedEventsCount++;
      }

      if (parsedEvent.orderStatusTransition && order.orderStatus !== 'Cancelled') {
        const nextStatus = parsedEvent.orderStatusTransition;
        const curRank = statusRank[order.orderStatus] || 0;
        const nextRank = statusRank[nextStatus] || 0;

        if (nextRank > curRank || (nextRank === curRank && nextStatus !== order.orderStatus)) {
          order.orderStatus = nextStatus;
          statusUpdated = true;
          order.statusHistory.push({
            status: nextStatus,
            note: `Synced from Pos Malaysia Track & Trace v4: ${parsedEvent.description}`,
            changedAt: new Date(),
            changedBy: options.triggeredBy || 'Pos Malaysia Track v4'
          });
        }
      }

      if (parsedEvent.status === 'Delivered' && !order.shipment.deliveredAt) {
        order.shipment.deliveredAt = parsedEvent.timestamp || new Date();
      }
    }

    // For COD orders, Pos Malaysia only completes delivery after collecting cash -> auto-mark Paid
    let paymentUpdated = false;
    if (
      order.orderStatus === 'Delivered' &&
      String(order.paymentMethod || 'COD').toUpperCase() === 'COD' &&
      order.paymentStatus === 'Pending'
    ) {
      order.paymentStatus = 'Paid';
      order.paymentDetails = {
        ...(order.paymentDetails?.toObject ? order.paymentDetails.toObject() : (order.paymentDetails || {})),
        paidAt: order.shipment.deliveredAt || new Date(),
        collectedBy: 'Pos Malaysia COD Courier'
      };
      paymentUpdated = true;
    }

    if (addedEventsCount > 0 || statusUpdated || paymentUpdated) {
      await order.save();
    }

    return {
      success: true,
      trackingNumber,
      addedEventsCount,
      totalPosEvents: normalizedEvents.length,
      previousStatus,
      currentStatus: order.orderStatus,
      statusUpdated,
      order,
      rawResponse: liveResult.rawResponse
    };
  }
}

module.exports = new PosMalaysiaTrackingService();
