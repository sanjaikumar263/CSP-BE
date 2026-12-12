const posClient = require('./posMalaysiaClient');
const posAuthService = require('./posMalaysiaAuthService');
const StoreInfo = require('../../models/StoreInfo');
const Order = require('../../models/Order');
const mongoose = require('mongoose');

/**
 * Pos Malaysia Create Pickup Service
 * Implements Pos Malaysia Pickup API:
 * POST https://api-dev.pos.com.my/api/pickup/create (Staging)
 * POST https://posapi.pos.com.my/api/pickup/create (Production)
 * 
 * Header: Authorization: Bearer <token>
 */
class PosMalaysiaPickupService {
  /**
   * Format phone number to international E.164 Malaysian format
   */
  formatMalaysianPhone(phone) {
    if (!phone) return '+60333727272';
    const clean = phone.replace(/[^\d+]/g, '');
    if (clean.startsWith('+')) return clean;
    if (clean.startsWith('60')) return `+${clean}`;
    if (clean.startsWith('0')) return `+6${clean}`;
    return `+60${clean}`;
  }

  /**
   * Format pickup date string into required 'YYYY-MM-DD HH:mm:ss' in the future
   * @param {string|Date} dateInput - e.g. '2026-10-21' or ISO date
   * @param {string} timeInput - e.g. '14:00:00' or '10:00'
   */
  formatPickupDate(dateInput, timeInput = '10:00:00') {
    let baseDateStr = '';
    let timeStr = '10:00:00';

    if (timeInput) {
      const cleanTime = timeInput.split(' ')[0].trim();
      const parts = cleanTime.split(':');
      if (parts.length === 2) {
        timeStr = `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:00`;
      } else if (parts.length >= 3) {
        timeStr = `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:${parts[2].padStart(2, '0')}`;
      }
    }

    if (!dateInput) {
      // Default to tomorrow at 10:00:00
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const yyyy = tomorrow.getFullYear();
      const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
      const dd = String(tomorrow.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${timeStr}`;
    }

    if (typeof dateInput === 'string') {
      if (dateInput.includes('T')) {
        const d = new Date(dateInput);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd} ${timeStr}`;
      } else if (dateInput.includes(' ')) {
        const [dPart, tPart] = dateInput.split(' ');
        return `${dPart} ${tPart && tPart.length >= 5 ? (tPart.length === 5 ? `${tPart}:00` : tPart) : timeStr}`;
      } else {
        return `${dateInput.trim()} ${timeStr}`;
      }
    }

    if (dateInput instanceof Date) {
      const yyyy = dateInput.getFullYear();
      const mm = String(dateInput.getMonth() + 1).padStart(2, '0');
      const dd = String(dateInput.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${timeStr}`;
    }

    return `${dateInput} ${timeStr}`;
  }

  /**
   * Resolve default on-site pickup address from StoreInfo (MongoDB) or environment
   */
  async getDefaultPickupAddress(pickupAddressId = null) {
    let store = null;
    try {
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        store = await StoreInfo.findOne();
      }
    } catch (err) {
      console.warn('[Pickup Service] StoreInfo lookup warning:', err.message);
    }

    let dbDefaultPickup = null;
    if (Array.isArray(store?.pickupAddresses) && store.pickupAddresses.length > 0) {
      if (pickupAddressId) {
        dbDefaultPickup = store.pickupAddresses.find(
          a => a.id === pickupAddressId || String(a._id) === String(pickupAddressId)
        );
      }
      if (!dbDefaultPickup) {
        dbDefaultPickup = store.pickupAddresses.find(a => a.isDefault) || store.pickupAddresses[0];
      }
    }

    return {
      name:
        dbDefaultPickup?.cleanName ||
        (dbDefaultPickup?.name ? dbDefaultPickup.name.replace(/^[-,\s]+|[-,\s]+$/g, '').trim() : '') ||
        process.env.POS_MALAYSIA_PICKUP_CONTACT_NAME ||
        process.env.POS_MALAYSIA_SENDER_NAME ||
        'CHENNAI SILK PALACE SDN. BHD.',
      phone_number: this.formatMalaysianPhone(
        dbDefaultPickup?.fullPhone ||
        dbDefaultPickup?.phone ||
        process.env.POS_MALAYSIA_PICKUP_PHONE ||
        process.env.POS_MALAYSIA_SENDER_PHONE ||
        store?.phone ||
        store?.whatsapp ||
        '+60163271822'
      ),
      email:
        dbDefaultPickup?.email ||
        process.env.POS_MALAYSIA_PICKUP_EMAIL ||
        process.env.POS_MALAYSIA_SENDER_EMAIL ||
        store?.email ||
        'chennaisilkpalace_sdn_bhd@yahoo.com',
      address1:
        dbDefaultPickup?.cleanAddress ||
        (dbDefaultPickup?.address ? dbDefaultPickup.address.replace(/^[-,\s]+|[-,\s]+$/g, '').trim() : '') ||
        process.env.POS_MALAYSIA_PICKUP_ADDRESS1 ||
        process.env.POS_MALAYSIA_SENDER_ADDRESS1 ||
        '1, JALAN ISTANA, KAWASAN 1',
      address2:
        process.env.POS_MALAYSIA_PICKUP_ADDRESS2 ||
        process.env.POS_MALAYSIA_SENDER_ADDRESS2 ||
        '',
      city:
        dbDefaultPickup?.city ||
        process.env.POS_MALAYSIA_PICKUP_CITY ||
        process.env.POS_MALAYSIA_SENDER_CITY ||
        'KLANG',
      state:
        dbDefaultPickup?.state ||
        process.env.POS_MALAYSIA_PICKUP_STATE ||
        process.env.POS_MALAYSIA_SENDER_STATE ||
        'Selangor',
      country: 'MY',
      postcode:
        dbDefaultPickup?.postcode ||
        process.env.POS_MALAYSIA_PICKUP_POSTCODE ||
        process.env.POS_MALAYSIA_SENDER_POSTCODE ||
        '41000'
    };
  }

  /**
   * Resolve Pos Malaysia contract account number, preferring configured .env over placeholder '8800000000'
   */
  resolveAccountNumber(providedAccountNumber) {
    const envAccount = process.env.POS_MALAYSIA_ACCOUNT_NUMBER || process.env.COURIER_ACCOUNT_NUMBER || '';
    const cleanProvided = String(providedAccountNumber || '').trim();
    if (cleanProvided && !(cleanProvided === '8800000000' && envAccount)) {
      return cleanProvided;
    }
    if (envAccount) return envAccount;
    return posAuthService.getEnvironment() === 'stage' ? '8800000000' : '';
  }

  /**
   * Build Pos Malaysia Pickup JSON Payload
   * 
   * @param {Object} options
   * @param {string} options.account_number
   * @param {Array<string>} options.consignment_list
   * @param {Object} options.pickup_detail
   */
  async buildPickupPayload(options = {}) {
    const defaultAddress = await this.getDefaultPickupAddress(options.pickupAddressId);
    const customDetail = options.pickup_detail || {};
    const customAddr = customDetail.address || options.address || {};

    const accountNumber = this.resolveAccountNumber(options.account_number);

    if (!accountNumber) {
      throw new Error('Contract account_number is required to book a pickup with Pos Malaysia.');
    }

    const consignments = Array.isArray(options.consignment_list)
      ? options.consignment_list.map(s => String(s).trim()).filter(Boolean)
      : [];

    if (consignments.length === 0) {
      throw new Error('consignment_list is required and must contain at least 1 tracking number.');
    }

    if (consignments.length > 200) {
      throw new Error('consignment_list cannot exceed 200 tracking numbers per pickup request.');
    }

    let pickupDateFormatted = this.formatPickupDate(
      customDetail.pickup_date || options.pickup_date,
      options.pickup_time || customDetail.pickup_time || '10:00:00'
    );

    // Ensure pickup_date is always in the future (auto-adjust if user selected today with an earlier morning time)
    const parsedDate = new Date(pickupDateFormatted.replace(' ', 'T'));
    if (isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now() + 60000) {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const yyyy = tomorrow.getFullYear();
      const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
      const dd = String(tomorrow.getDate()).padStart(2, '0');
      const timePart = pickupDateFormatted.split(' ')[1] || '10:00:00';
      pickupDateFormatted = `${yyyy}-${mm}-${dd} ${timePart}`;
      console.log(`[Pos Malaysia Pickup] Auto-adjusted past/current pickup_date to future timestamp: ${pickupDateFormatted}`);
    }

    const payload = {
      account_number: accountNumber,
      pickup_detail: {
        name: (customDetail.name || options.name || defaultAddress.name).trim(),
        phone_number: this.formatMalaysianPhone(
          customDetail.phone_number || options.phone_number || defaultAddress.phone_number
        ),
        email: (customDetail.email || options.email || defaultAddress.email).trim().toLowerCase(),
        pickup_date: pickupDateFormatted,
        address: {
          address1: (customAddr.address1 || options.address1 || defaultAddress.address1).trim(),
          address2: (customAddr.address2 || options.address2 || defaultAddress.address2 || '').trim(),
          city: (customAddr.city || options.city || defaultAddress.city).trim(),
          state: (customAddr.state || options.state || defaultAddress.state).trim(),
          country: (customAddr.country || options.country || defaultAddress.country || 'MY').trim().toUpperCase(),
          postcode: (customAddr.postcode || options.postcode || defaultAddress.postcode).trim()
        }
      },
      consignment_list: consignments
    };

    return payload;
  }

  /**
   * Execute Pos Malaysia Create Pickup API with automatic Staging ESB sync retry
   * POST /api/pickup/create
   * 
   * Success: { "message": "Request completed", "code": "MW0200" }
   * Failure: { "message": "Failed to create request", "code": "MW0400", "reason": [ ... ] }
   */
  async createPickup(payload) {
    const maxAttempts = 8;
    const retryDelayMs = 12000; // 12 seconds between attempts (~84s total window for Staging ESB sync)

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        console.log(`[Pos Malaysia Pickup] Dispatching POST /api/pickup/create (Attempt ${attempt}/${maxAttempts}) with payload:`, JSON.stringify(payload));
        const response = await posClient.post('/api/pickup/create', payload);
        console.log('[Pos Malaysia Pickup] API Response:', JSON.stringify(response));
        return response;
      } catch (err) {
        const reasons = Array.isArray(err.response?.reason) ? err.response.reason.join(' ') : '';
        const isTrackingNotSyncedYet =
          err.response?.code === 'MW0400' &&
          /tracking number .* not found/i.test(reasons);

        if (isTrackingNotSyncedYet && attempt < maxAttempts) {
          console.log(`[Pos Malaysia Pickup] Tracking number not yet synced in Pos Malaysia ESB (Attempt ${attempt}/${maxAttempts}). Retrying in ${retryDelayMs / 1000}s...`);
          await new Promise(resolve => setTimeout(resolve, retryDelayMs));
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * High-Level: Book Pickup for Store Orders
   * 
   * 1. Resolves tracking numbers from Order documents or tracking numbers list
   * 2. Builds Pos Malaysia payload
   * 3. Dispatches POST /api/pickup/create
   * 4. Updates matched MongoDB orders with pickup milestone and status
   */
  async schedulePickupForOrders(options = {}) {
    const {
      orderIds = [],
      trackingNumbers = [],
      pickupDate,
      pickupTime,
      account_number,
      pickup_detail,
      address
    } = options;

    let targetConsignments = Array.from(new Set([
      ...(Array.isArray(trackingNumbers) ? trackingNumbers : []),
      ...(Array.isArray(options.consignment_list) ? options.consignment_list : [])
    ])).map(s => String(s).trim()).filter(Boolean);
    let matchedOrders = [];

    // Find orders by IDs if provided
    if (Array.isArray(orderIds) && orderIds.length > 0) {
      matchedOrders = await Order.find({ _id: { $in: orderIds } });
      for (const ord of matchedOrders) {
        const listForOrder = [
          ord.shipment?.trackingNumber,
          ...(Array.isArray(ord.shipment?.trackingNumbers) ? ord.shipment.trackingNumbers : [])
        ].filter(Boolean);
        for (const tn of listForOrder) {
          if (!targetConsignments.includes(tn)) {
            targetConsignments.push(tn);
          }
        }
      }
    }

    // Also look up orders by tracking numbers if orderIds wasn't specified
    if (matchedOrders.length === 0 && targetConsignments.length > 0) {
      matchedOrders = await Order.find({
        $or: [
          { 'shipment.trackingNumber': { $in: targetConsignments } },
          { 'shipment.trackingNumbers': { $in: targetConsignments } }
        ]
      });
    }

    if (targetConsignments.length === 0) {
      throw new Error('No consignment tracking numbers found to schedule pickup.');
    }

    // Build API payload
    const payload = await this.buildPickupPayload({
      account_number,
      consignment_list: targetConsignments,
      pickup_date: pickupDate,
      pickup_time: pickupTime,
      pickup_detail,
      address
    });

    let apiResponse = null;
    let isSuccess = false;

    try {
      apiResponse = await this.createPickup(payload);
      isSuccess = apiResponse && (apiResponse.code === 'MW0200' || apiResponse.message === 'Request completed');
    } catch (err) {
      console.error('[Pos Malaysia Pickup] Error during API call:', err.message);
      // Re-throw with detailed response if present
      const errRes = err.response || {};
      const reasons = Array.isArray(errRes.reason) ? errRes.reason.join(', ') : '';
      const fullMsg = reasons ? `${err.message} (${reasons})` : err.message;
      const errorToThrow = new Error(fullMsg);
      errorToThrow.statusCode = err.statusCode || 400;
      errorToThrow.response = errRes;
      throw errorToThrow;
    }

    // Update matched Orders in MongoDB with pickup status
    const updateTime = new Date();
    for (const order of matchedOrders) {
      if (!order.shipment) {
        order.shipment = {};
      }
      if (!Array.isArray(order.shipment.events)) {
        order.shipment.events = [];
      }

      order.shipment.pickup = {
        requested: true,
        pickupDate: payload.pickup_detail.pickup_date,
        pickupCode: apiResponse?.code || 'MW0200',
        bookedAt: updateTime,
        consignmentsCount: targetConsignments.length,
        status: 'SCHEDULED',
        pickupDetail: {
          name: payload.pickup_detail.name,
          phone: payload.pickup_detail.phone_number,
          city: payload.pickup_detail.address.city,
          state: payload.pickup_detail.address.state,
          postcode: payload.pickup_detail.address.postcode
        }
      };

      order.shipment.events.unshift({
        eventId: `EVT-PICKUP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        status: 'Pickup Requested',
        location: `${payload.pickup_detail.address.city}, ${payload.pickup_detail.address.state}`,
        description: `Pos Laju courier driver scheduled for parcel pickup on ${payload.pickup_detail.pickup_date}. Pos Malaysia Ref: ${apiResponse?.code || 'MW0200'}.`,
        timestamp: updateTime,
        source: 'api',
        rawPayload: apiResponse
      });

      if (order.orderStatus === 'Pending') {
        order.orderStatus = 'Processing';
      }

      order.statusHistory.push({
        status: order.orderStatus,
        note: `Pos Laju pickup booked for ${payload.pickup_detail.pickup_date}. (Consignment: ${order.shipment.trackingNumber})`,
        changedAt: updateTime,
        changedBy: 'Admin'
      });

      await order.save();
    }

    return {
      success: true,
      message: apiResponse.message || 'Pickup request completed successfully',
      code: apiResponse.code || 'MW0200',
      pickupDate: payload.pickup_detail.pickup_date,
      consignmentCount: targetConsignments.length,
      consignments: targetConsignments,
      ordersUpdated: matchedOrders.length,
      payload,
      rawResponse: apiResponse
    };
  }

  /**
   * Format date string to required 'YYYY-MM-DD' (date only)
   * Note per API specification:
   * Create Pickup accepts pickup_date as 'YYYY-MM-DD HH:mm:ss'
   * Re-schedule accepts pickup_date as 'YYYY-MM-DD' (date only)
   */
  formatDateOnly(dateInput) {
    if (!dateInput) {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const yyyy = tomorrow.getFullYear();
      const mm = String(tomorrow.getMonth() + 1).padStart(2, '0');
      const dd = String(tomorrow.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }

    if (typeof dateInput === 'string') {
      const clean = dateInput.trim();
      if (clean.includes('T')) {
        return clean.split('T')[0];
      }
      if (clean.includes(' ')) {
        return clean.split(' ')[0];
      }
      return clean;
    }

    if (dateInput instanceof Date) {
      const yyyy = dateInput.getFullYear();
      const mm = String(dateInput.getMonth() + 1).padStart(2, '0');
      const dd = String(dateInput.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }

    return String(dateInput);
  }

  /**
   * Execute Pos Malaysia Re-schedule Pickup API
   * POST /api/pickup/re-schedule
   * 
   * Request fields:
   * - account_number (string, required)
   * - consignment_list (array[string], required, min 1, max 200)
   * - pickup_date (string, required, format YYYY-MM-DD; must be in the future)
   */
  async reschedulePickup(payload) {
    console.log('[Pos Malaysia Pickup] Dispatching POST /api/pickup/re-schedule with payload:', JSON.stringify(payload));
    const response = await posClient.post('/api/pickup/re-schedule', payload);
    console.log('[Pos Malaysia Pickup] Re-schedule API Response:', JSON.stringify(response));
    return response;
  }

  /**
   * Execute Pos Malaysia Cancel Pickup API
   * POST /api/pickup/cancel
   * 
   * Request fields:
   * - account_number (string, required)
   * - consignment_list (array[string], required, min 1, max 200)
   */
  async cancelPickup(payload) {
    console.log('[Pos Malaysia Pickup] Dispatching POST /api/pickup/cancel with payload:', JSON.stringify(payload));
    const response = await posClient.post('/api/pickup/cancel', payload);
    console.log('[Pos Malaysia Pickup] Cancel Pickup API Response:', JSON.stringify(response));
    return response;
  }

  /**
   * High-Level: Re-schedule Pos Malaysia Pickup for Orders
   */
  async reschedulePickupForOrders(options = {}) {
    const {
      orderIds = [],
      trackingNumbers = [],
      consignment_list = [],
      pickup_date,
      pickup_time,
      pickup_detail,
      account_number
    } = options;

    let targetConsignments = Array.from(new Set([
      ...(Array.isArray(trackingNumbers) ? trackingNumbers : []),
      ...(Array.isArray(consignment_list) ? consignment_list : [])
    ])).map(s => String(s).trim()).filter(Boolean);

    let matchedOrders = [];
    if (Array.isArray(orderIds) && orderIds.length > 0) {
      matchedOrders = await Order.find({ _id: { $in: orderIds } });
      for (const ord of matchedOrders) {
        const tn = ord.shipment?.trackingNumber;
        if (tn && !targetConsignments.includes(tn)) {
          targetConsignments.push(tn);
        }
      }
    }

    if (matchedOrders.length === 0 && targetConsignments.length > 0) {
      matchedOrders = await Order.find({
        'shipment.trackingNumber': { $in: targetConsignments }
      });
    }

    if (targetConsignments.length === 0) {
      throw new Error('consignment_list is required and must contain at least 1 tracking number to re-schedule.');
    }

    if (targetConsignments.length > 200) {
      throw new Error('consignment_list cannot exceed 200 tracking numbers to re-schedule.');
    }

    const formattedPickupDate = this.formatPickupDate(
      pickup_detail?.pickup_date || pickup_date,
      pickup_time || pickup_detail?.pickup_time || '10:00:00'
    );
    const parsedDate = new Date(formattedPickupDate.replace(' ', 'T'));
    if (isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now()) {
      throw new Error(`pickup_date (${formattedPickupDate}) must be a valid timestamp in the future (YYYY-MM-DD HH:mm:ss).`);
    }

    const accountNumber = this.resolveAccountNumber(account_number);

    if (!accountNumber) {
      throw new Error('Contract account_number is required to re-schedule pickup with Pos Malaysia.');
    }

    const payload = {
      account_number: accountNumber,
      consignment_list: targetConsignments,
      pickup_detail: {
        pickup_date: formattedPickupDate
      }
    };

    let apiResponse = null;
    try {
      apiResponse = await this.reschedulePickup(payload);
    } catch (err) {
      console.error('[Pos Malaysia Pickup] Re-schedule API Exception:', err.message);
      const errRes = err.response || {};
      const reasons = Array.isArray(errRes.reason) ? errRes.reason.join(', ') : '';
      const fullMsg = reasons ? `${err.message} (${reasons})` : err.message;
      const errorToThrow = new Error(fullMsg);
      errorToThrow.statusCode = err.statusCode || 400;
      errorToThrow.response = errRes;
      throw errorToThrow;
    }

    const updateTime = new Date();
    for (const order of matchedOrders) {
      if (!order.shipment) order.shipment = {};
      if (!order.shipment.pickup) order.shipment.pickup = {};
      if (!Array.isArray(order.shipment.events)) order.shipment.events = [];

      order.shipment.pickup.status = 'RESCHEDULED';
      order.shipment.pickup.pickupDate = formattedPickupDate;
      order.shipment.pickup.rescheduledAt = updateTime;

      order.shipment.events.unshift({
        eventId: `EVT-RESCHEDULE-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        status: 'Pickup Re-scheduled',
        location: `${order.shippingAddress?.city || 'Warehouse'}, ${order.shippingAddress?.state || 'Selangor'}`,
        description: `Pos Laju courier pickup re-scheduled to ${formattedPickupDate}. Pos Malaysia API Ref: ${apiResponse?.code || 'MW0200'}.`,
        timestamp: updateTime,
        source: 'api',
        rawPayload: apiResponse
      });

      order.statusHistory.push({
        status: order.orderStatus,
        note: `Pos Laju pickup re-scheduled to ${formattedPickupDate} by Admin.`,
        changedAt: updateTime,
        changedBy: 'Admin'
      });

      await order.save();
    }

    return {
      success: true,
      message: apiResponse.message || 'Pickup re-scheduled successfully',
      code: apiResponse.code || 'MW0200',
      pickupDate: formattedPickupDate,
      consignmentCount: targetConsignments.length,
      consignments: targetConsignments,
      ordersUpdated: matchedOrders.length,
      payload,
      rawResponse: apiResponse
    };
  }

  /**
   * High-Level: Cancel Pos Malaysia Pickup for Orders
   */
  async cancelPickupForOrders(options = {}) {
    const {
      orderIds = [],
      trackingNumbers = [],
      consignment_list = [],
      reason = 'Cancelled by merchant',
      account_number
    } = options;

    let targetConsignments = Array.from(new Set([
      ...(Array.isArray(trackingNumbers) ? trackingNumbers : []),
      ...(Array.isArray(consignment_list) ? consignment_list : [])
    ])).map(s => String(s).trim()).filter(Boolean);

    let matchedOrders = [];
    if (Array.isArray(orderIds) && orderIds.length > 0) {
      matchedOrders = await Order.find({ _id: { $in: orderIds } });
      for (const ord of matchedOrders) {
        const tn = ord.shipment?.trackingNumber;
        if (tn && !targetConsignments.includes(tn)) {
          targetConsignments.push(tn);
        }
      }
    }

    if (matchedOrders.length === 0 && targetConsignments.length > 0) {
      matchedOrders = await Order.find({
        'shipment.trackingNumber': { $in: targetConsignments }
      });
    }

    if (targetConsignments.length === 0) {
      throw new Error('consignment_list is required and must contain at least 1 tracking number to cancel pickup.');
    }

    const accountNumber = this.resolveAccountNumber(account_number);

    if (!accountNumber) {
      throw new Error('Contract account_number is required to cancel pickup with Pos Malaysia.');
    }

    const payload = {
      account_number: accountNumber,
      consignment_list: targetConsignments
    };

    let apiResponse = null;
    try {
      apiResponse = await this.cancelPickup(payload);
    } catch (err) {
      console.error('[Pos Malaysia Pickup] Cancel API Exception:', err.message);
      const errRes = err.response || {};
      const reasons = Array.isArray(errRes.reason) ? errRes.reason.join(', ') : '';
      const fullMsg = reasons ? `${err.message} (${reasons})` : err.message;
      const errorToThrow = new Error(fullMsg);
      errorToThrow.statusCode = err.statusCode || 400;
      errorToThrow.response = errRes;
      throw errorToThrow;
    }

    const updateTime = new Date();
    for (const order of matchedOrders) {
      if (!order.shipment) order.shipment = {};
      if (!order.shipment.pickup) order.shipment.pickup = {};
      if (!Array.isArray(order.shipment.events)) order.shipment.events = [];

      order.shipment.pickup.status = 'CANCELLED';
      order.shipment.pickup.cancelledAt = updateTime;
      order.shipment.pickup.cancelReason = reason;

      order.shipment.events.unshift({
        eventId: `EVT-CANCELPICKUP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        status: 'Pickup Cancelled',
        location: `${order.shippingAddress?.city || 'Warehouse'}, ${order.shippingAddress?.state || 'Selangor'}`,
        description: `Pos Laju courier pickup cancelled. Reason: ${reason}. (Parcels must be re-scheduled or self-dropped).`,
        timestamp: updateTime,
        source: 'api',
        rawPayload: apiResponse
      });

      order.statusHistory.push({
        status: order.orderStatus,
        note: `Pos Laju pickup cancelled by Admin. Reason: ${reason}.`,
        changedAt: updateTime,
        changedBy: 'Admin'
      });

      await order.save();
    }

    return {
      success: true,
      message: apiResponse.message || 'Pickup cancelled successfully',
      code: apiResponse.code || 'MW0200',
      consignmentCount: targetConsignments.length,
      consignments: targetConsignments,
      ordersUpdated: matchedOrders.length,
      payload,
      rawResponse: apiResponse
    };
  }

}

module.exports = new PosMalaysiaPickupService();
