const posClient = require('./posMalaysiaClient');
const posAuthService = require('./posMalaysiaAuthService');
const posTrackingService = require('../tracking/posMalaysiaTrackingService');
const StoreInfo = require('../../models/StoreInfo');
const mongoose = require('mongoose');

/**
 * Pos Malaysia Order & Bulk Order Creation Service
 * Implements Pos Malaysia Standard API v2.1:
 * - Single Order: POST /api/order/v2.1/create
 * - Bulk Orders:  POST /api/order/v2.1/bulk-create
 */
class PosMalaysiaOrderService {
  /**
   * Normalize phone number to international E.164-like Malaysian format (+60...)
   */
  formatMalaysianPhone(phone) {
    if (!phone) return '+60123456789';
    const clean = phone.replace(/[^\d+]/g, '');
    if (clean.startsWith('+')) return clean;
    if (clean.startsWith('60')) return `+${clean}`;
    if (clean.startsWith('0')) return `+6${clean}`;
    return `+60${clean}`;
  }

  /**
   * Resolve default sender details from StoreInfo (MongoDB pickupAddresses) or environment variables
   */
  async getSenderDetails(customSender = {}) {
    let store = null;
    try {
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        store = await StoreInfo.findOne();
      }
    } catch (err) {
      console.warn('[Pos Malaysia Order] Failed to read StoreInfo, using fallback:', err.message);
    }

    const dbDefaultPickup = Array.isArray(store?.pickupAddresses) && store.pickupAddresses.length > 0
      ? (store.pickupAddresses.find(a => a.isDefault) || store.pickupAddresses[0])
      : null;

    const dbCleanName = dbDefaultPickup?.name
      ? dbDefaultPickup.name.replace(/^[-,\s]+|[-,\s]+$/g, '').trim()
      : '';
    const dbCleanAddr = dbDefaultPickup?.cleanAddress ||
      (dbDefaultPickup?.address ? dbDefaultPickup.address.replace(/^[-,\s]+|[-,\s]+$/g, '').trim() : '');

    const defaultAddress = {
      address1: dbCleanAddr || process.env.POS_MALAYSIA_SENDER_ADDRESS1 || '1, JALAN ISTANA, KAWASAN 1',
      address2: process.env.POS_MALAYSIA_SENDER_ADDRESS2 || '',
      area: dbDefaultPickup?.city || process.env.POS_MALAYSIA_SENDER_AREA || 'Klang',
      city: dbDefaultPickup?.city || process.env.POS_MALAYSIA_SENDER_CITY || 'KLANG',
      state: dbDefaultPickup?.state || process.env.POS_MALAYSIA_SENDER_STATE || 'Selangor',
      address_type: 'Others',
      country: process.env.POS_MALAYSIA_SENDER_COUNTRY || 'MY',
      postcode: dbDefaultPickup?.postcode || process.env.POS_MALAYSIA_SENDER_POSTCODE || '41000'
    };

    return {
      display_address: customSender.display_address || '',
      hide_sender_address: customSender.hide_sender_address || false,
      name:
        customSender.name ||
        dbCleanName ||
        process.env.POS_MALAYSIA_SENDER_NAME ||
        'CHENNAI SILK PALACE SDN. BHD.',
      phone_number: this.formatMalaysianPhone(
        customSender.phone_number ||
        dbDefaultPickup?.fullPhone ||
        dbDefaultPickup?.phone ||
        process.env.POS_MALAYSIA_SENDER_PHONE ||
        store?.phone ||
        store?.whatsapp ||
        '+60163271822'
      ),
      email:
        customSender.email ||
        dbDefaultPickup?.email ||
        process.env.POS_MALAYSIA_SENDER_EMAIL ||
        store?.email ||
        'chennaisilkpalace_sdn_bhd@yahoo.com',
      address: {
        ...defaultAddress,
        ...(customSender.address || {})
      }
    };
  }

  /**
   * Build an individual order item payload (used in both single create and bulk-create order array)
   */
  buildIndividualOrderItem(order, options = {}, sender) {
    const customer = order.customerDetails || {};
    const shipping = order.shippingAddress || {};

    const receiver = {
      name: customer.name || 'Valued Customer',
      phone_number: this.formatMalaysianPhone(customer.phone),
      email: customer.email || 'customer@chennaisilkpalace.com',
      address: {
        address1: (shipping.address || 'Delivery Address').slice(0, 100),
        address2: (options.receiverAddress2 || '').slice(0, 100),
        area: options.receiverArea || shipping.city || 'Kuala Lumpur',
        city: shipping.city || 'Kuala Lumpur',
        state: shipping.state || 'WP Kuala Lumpur',
        address_type: options.receiverAddressType || 'Home',
        country: shipping.country === 'Malaysia' || !shipping.country ? 'MY' : shipping.country,
        postcode: String(shipping.postcode || '50000').trim()
      }
    };

    const firstItemParcel = (order.items && order.items[0] && order.items[0].parcelDetails) || {};
    const orderParcel = order.parcelDetails || firstItemParcel || {};

    const parcelItems = (order.items && order.items.length > 0)
      ? order.items.map(it => {
          const itemParcel = it.parcelDetails || {};
          const itemNotes = it.notes !== undefined
            ? it.notes
            : (it.selectedSize ? `Size: ${it.selectedSize}${it.selectedColor ? `, Color: ${it.selectedColor}` : ''}` : '');
          return {
            item_description: it.productName ? it.productName.slice(0, 100) : 'Silk Apparel / Garments',
            quantity: Number(it.quantity) || 1,
            hscode: it.hscode !== undefined ? String(it.hscode) : (itemParcel.hscode !== undefined ? String(itemParcel.hscode) : ''),
            notes: itemNotes,
            value: Number(it.subtotal || (it.unitPrice * it.quantity) || 0)
          };
        })
      : [
          {
            item_description: 'Silk Garments',
            quantity: 1,
            hscode: '',
            notes: '',
            value: Number(order.totalAmount || 0)
          }
        ];

    const totalItemCount = parcelItems.reduce((acc, it) => acc + it.quantity, 0);

    const computedWeight = Number(
      options.weight ||
      orderParcel.weight ||
      order.shipment?.weightKg ||
      1
    );
    const computedLength = Number(options.length || orderParcel.length || 20);
    const computedWidth = Number(options.width || orderParcel.width || 15);
    const computedHeight = Number(options.height || orderParcel.height || 10);
    const computedParcelNotes = (
      options.parcel_notes ||
      shipping.notes ||
      orderParcel.parcelNotes ||
      orderParcel.parcel_notes ||
      'Handle with care'
    ).slice(0, 200);
    const computedItemCategory = String(
      options.item_category_details ||
      orderParcel.itemCategoryDetails ||
      orderParcel.item_category_details ||
      '02'
    );

    const parcelDetails = [
      {
        weight: computedWeight,
        length: computedLength,
        width: computedWidth,
        height: computedHeight,
        item_count: totalItemCount,
        parcel_notes: computedParcelNotes,
        item_category_details: computedItemCategory,
        details: parcelItems
      }
    ];

    // Set pickup.required to false with timeslot in Order Create / Bulk Create
    const pickupObj = {
      required: false,
      timeslot: options.pickup?.timeslot || {
        start_time: '09:00',
        end_time: '12:00'
      }
    };

    // Build added_services: include COD if order is Cash on Delivery (amount as string with 2 decimals)
    const isCodOrder = options.isCod !== undefined
      ? Boolean(options.isCod)
      : String(order.paymentMethod || 'COD').trim().toUpperCase() === 'COD';

    const codAmountValue = Number(options.codAmount || order.totalAmount || 0);
    let addedServices = [];
    if (Array.isArray(options.added_services)) {
      addedServices = options.added_services;
    } else if (isCodOrder && codAmountValue > 0) {
      addedServices = [
        {
          added_code: 'COD',
          amount: codAmountValue.toFixed(2)
        }
      ];
    }

    return {
      item_type: options.item_type || '1',
      reference: {
        merchant_order_number: order.orderNumber,
        merchant_reference_number: order._id ? order._id.toString() : order.orderNumber
      },
      pickup: pickupObj,
      sender,
      receiver,
      parcel_details: parcelDetails,
      added_services: addedServices
    };
  }

  /**
   * Build Single Order Payload for POST /api/order/v2.1/create
   */
  async buildOrderPayload(order, options = {}) {
    const sender = await this.getSenderDetails(options.sender);
    const individualItem = this.buildIndividualOrderItem(order, options, sender);

    const accountNumber =
      options.account_number ||
      process.env.POS_MALAYSIA_ACCOUNT_NUMBER ||
      process.env.COURIER_ACCOUNT_NUMBER ||
      (posAuthService.getEnvironment() === 'stage' ? '8800000000' : '');

    const subscriptionCode =
      options.subscription_code ||
      process.env.POS_MALAYSIA_SUBSCRIPTION_CODE ||
      'ORG.APP.VERSION';

    return {
      account_number: accountNumber,
      product_code: options.product_code || '80000000',
      return_type: options.return_type || '01',
      item_type: individualItem.item_type,
      parcel: options.parcel || 'domestic',
      webhook: options.webhook !== undefined ? options.webhook : true,
      service_level: options.service_level || 'Standard',
      subscription_code: subscriptionCode,
      platform: 'API',
      mps: Boolean(options.mps || false),
      reference: individualItem.reference,
      pickup: individualItem.pickup,
      sender: individualItem.sender,
      receiver: individualItem.receiver,
      parcel_details: individualItem.parcel_details,
      ...(Array.isArray(individualItem.added_services) && individualItem.added_services.length > 0
        ? { added_services: individualItem.added_services }
        : {})
    };
  }

  /**
   * Build Bulk Order Payload for POST /api/order/v2.1/bulk-create
   */
  async buildBulkOrderPayload(orders = [], options = {}) {
    const sender = await this.getSenderDetails(options.sender);

    const accountNumber =
      options.account_number ||
      process.env.POS_MALAYSIA_ACCOUNT_NUMBER ||
      process.env.COURIER_ACCOUNT_NUMBER ||
      (posAuthService.getEnvironment() === 'stage' ? '8800000000' : '');

    const subscriptionCode =
      options.subscription_code ||
      process.env.POS_MALAYSIA_SUBSCRIPTION_CODE ||
      'ORG.APP.VERSION';

    const productCode = options.product_code || '80000000';
    const returnType = options.return_type || '01';
    const mpsVal = Boolean(options.mps || false);

    const orderArray = orders.map(order => {
      const item = this.buildIndividualOrderItem(order, options, sender);
      return {
        product_code: productCode,
        return_type: returnType,
        mps: mpsVal,
        ...item
      };
    });

    return {
      account_number: accountNumber,
      product_code: productCode,
      return_type: returnType,
      parcel: options.parcel || 'domestic',
      webhook: options.webhook !== undefined ? options.webhook : true,
      service_level: options.service_level || 'Standard',
      subscription_code: subscriptionCode,
      platform: 'API',
      mps: mpsVal,
      order: orderArray
    };
  }

  /**
   * Call Pos Malaysia v2.1 Single Create Order API and update Order document
   */
  async createPosOrder(order, options = {}) {
    const payload = await this.buildOrderPayload(order, options);

    if (!payload.account_number) {
      throw new Error(
        'Pos Malaysia account_number is missing. Please set POS_MALAYSIA_ACCOUNT_NUMBER in your .env or provide it in the request body.'
      );
    }

    console.log(`[Pos Malaysia Order] Creating consignment for order ${order.orderNumber}...`);
    console.log('====================================================');
    console.log(`📦 [Pos Malaysia Order Create] Payload for ${order.orderNumber}:`);
    console.log(JSON.stringify(payload, null, 2));
    console.log('====================================================');

    let response;
    try {
      response = await posClient.post('/api/order/v2.1/create', payload);
    } catch (firstErr) {
      const errMsg = String(firstErr.message || firstErr.response?.message || '');
      if (/COD service is not enabled for this account/i.test(errMsg) && payload.added_services) {
        console.warn(`[Pos Malaysia Order] "${errMsg}" for account ${payload.account_number}. Retrying without added_services COD...`);
        const retryPayload = { ...payload };
        delete retryPayload.added_services;
        response = await posClient.post('/api/order/v2.1/create', retryPayload);
      } else {
        throw firstErr;
      }
    }
    console.log('[Pos Malaysia Order] Create Order Response:', JSON.stringify(response));

    const resData = response.data || response;
    const trackingNumber =
      resData.tracking_no ||
      resData.consignment_no ||
      resData.trackingNo ||
      resData.consignmentNo ||
      resData.tracking_number ||
      '';

    const trackingUrl = resData.tracking_url || posTrackingService.getTrackingUrl(trackingNumber);
    const routingCode = resData.routing_code || '';
    const consignmentPdf = resData.consignment?.pdf || resData.consignment_pdf || '';
    const posOrderNumber = resData.order_id || resData.order_number || resData.reference_no || '';

    // Update MongoDB Order Shipment Record
    order.shipment = order.shipment || {};
    order.shipment.provider = 'Pos Malaysia';
    order.shipment.serviceCode = options.product_code || '80000000';
    order.shipment.serviceName = options.service_level || 'Pos Laju Domestic Standard';
    if (trackingNumber) order.shipment.trackingNumber = trackingNumber;
    if (trackingUrl) order.shipment.trackingUrl = trackingUrl;
    if (routingCode) order.shipment.routingCode = routingCode;
    if (consignmentPdf) order.shipment.consignmentPdf = consignmentPdf;
    if (posOrderNumber) order.shipment.posOrderNumber = posOrderNumber;
    order.shipment.weightKg = Number(options.weight || 1);
    order.shipment.dispatchedAt = order.shipment.dispatchedAt || new Date();

    // Add tracking event
    order.shipment.events.push({
      eventId: `EVT-POS-${Date.now()}`,
      status: 'Consignment Registered',
      location: payload.sender?.address?.city || 'Origin Processing Facility',
      description: trackingNumber
        ? `Consignment note registered with Pos Malaysia (${trackingNumber}). Ready for handover.`
        : 'Order created with Pos Malaysia logistics.',
      timestamp: new Date(),
      source: 'api',
      rawPayload: resData
    });

    if (options.autoUpdateStatusToShipped !== false) {
      if (['Pending', 'Confirmed', 'Processing', 'Packed'].includes(order.orderStatus)) {
        order.orderStatus = 'Shipped';
        order.statusHistory.push({
          status: 'Shipped',
          note: `Dispatched via Pos Malaysia (Tracking: ${trackingNumber || 'Pending'})`,
          changedAt: new Date(),
          changedBy: options.adminName || 'Admin'
        });
      }
    }

    await order.save();

    return {
      success: true,
      orderNumber: order.orderNumber,
      trackingNumber,
      trackingUrl,
      routingCode,
      consignmentPdf,
      posOrderNumber,
      rawResponse: resData
    };
  }

  /**
   * Call Pos Malaysia v2.1 Bulk Create Order API (/api/order/v2.1/bulk-create)
   * Submits multiple orders in one call and updates all matched Order documents.
   */
  async createBulkPosOrders(orders = [], options = {}) {
    if (!Array.isArray(orders) || orders.length === 0) {
      throw new Error('No orders provided for bulk consignment creation.');
    }

    const payload = await this.buildBulkOrderPayload(orders, options);

    if (!payload.account_number) {
      throw new Error(
        'Pos Malaysia account_number is missing. Please set POS_MALAYSIA_ACCOUNT_NUMBER in your .env or provide it in the request body.'
      );
    }

    console.log(`[Pos Malaysia Bulk] Submitting ${orders.length} orders to /api/order/v2.1/bulk-create...`);

    // Call bulk-create API via authenticated client (OAuth Bearer token attached automatically)
    let response;
    try {
      response = await posClient.post('/api/order/v2.1/bulk-create', payload);
    } catch (firstErr) {
      const errMsg = String(firstErr.message || firstErr.response?.message || '');
      const hasAddedServices = Array.isArray(payload.order) && payload.order.some(it => Array.isArray(it.added_services) && it.added_services.length > 0);
      if (/COD service is not enabled for this account/i.test(errMsg) && hasAddedServices) {
        console.warn(`[Pos Malaysia Bulk] "${errMsg}" for account ${payload.account_number}. Retrying bulk-create without added_services COD...`);
        const retryPayload = {
          ...payload,
          order: payload.order.map(it => ({ ...it, added_services: [] }))
        };
        response = await posClient.post('/api/order/v2.1/bulk-create', retryPayload);
      } else {
        throw firstErr;
      }
    }
    console.log('[Pos Malaysia Bulk] Response received:', JSON.stringify(response));

    const dataObj = response?.data || response || {};
    const batchConsignmentPdf = dataObj?.consignment?.pdf || '';
    const batchPickupNumber = dataObj?.pickup_number || '';
    const errorMap = (dataObj?.error && typeof dataObj.error === 'object') ? dataObj.error : {};

    let resultsArray = [];
    if (dataObj.success && typeof dataObj.success === 'object' && !Array.isArray(dataObj.success)) {
      resultsArray = Object.entries(dataObj.success).map(([tn, info]) => ({
        tracking_no: tn,
        ...(info || {}),
        consignment_pdf: info?.consignment_label?.pdf || info?.consignment?.pdf || ''
      }));
    } else {
      const rawData = response.data || response.orders || response.order || response;
      resultsArray = Array.isArray(rawData) ? rawData : (Array.isArray(rawData.data) ? rawData.data : []);
    }

    const processedResults = [];

    for (let i = 0; i < orders.length; i++) {
      const order = orders[i];
      const orderIdStr = order._id ? String(order._id).toUpperCase() : '';
      const orderNoUpper = String(order.orderNumber || '').toUpperCase();

      // Match result by merchant_reference_number (_id or orderNumber), merchant_order_number, or index
      const itemResult = resultsArray.find(r => {
        const refCandidates = [
          r.merchant_reference_number,
          r.merchant_order_number,
          r.reference?.merchant_reference_number,
          r.reference?.merchant_order_number,
          r.order_number,
          r.reference_no
        ]
          .filter(Boolean)
          .map(v => String(v).toUpperCase());
        return refCandidates.includes(orderNoUpper) || (orderIdStr && refCandidates.includes(orderIdStr));
      }) || (resultsArray.length === orders.length ? resultsArray[i] : null) || {};

      const trackingNumber =
        itemResult.tracking_no ||
        itemResult.consignment_no ||
        itemResult.trackingNo ||
        itemResult.tracking_number ||
        '';

      const trackingUrl = itemResult.tracking_url || posTrackingService.getTrackingUrl(trackingNumber);
      const routingCode = itemResult.routing_code || '';
      const consignmentPdf =
        itemResult.consignment_label?.pdf ||
        itemResult.consignment?.pdf ||
        itemResult.consignment_pdf ||
        '';
      const posOrderNumber = itemResult.order_id || itemResult.order_number || batchPickupNumber || '';
      const itemSpecificError =
        itemResult.error ||
        itemResult.message ||
        errorMap[order.orderNumber] ||
        (order._id ? errorMap[String(order._id)] : null) ||
        null;
      const isItemSuccess = Boolean(trackingNumber);

      // Update Order document in MongoDB
      order.shipment = order.shipment || {};
      order.shipment.provider = 'Pos Malaysia';
      order.shipment.serviceName = options.service_level || 'Pos Laju Domestic Standard';
      if (trackingNumber) order.shipment.trackingNumber = trackingNumber;
      if (trackingUrl) order.shipment.trackingUrl = trackingUrl;
      if (routingCode) order.shipment.routingCode = routingCode;
      if (consignmentPdf) order.shipment.consignmentPdf = consignmentPdf;
      if (posOrderNumber) order.shipment.posOrderNumber = posOrderNumber;
      order.shipment.dispatchedAt = order.shipment.dispatchedAt || new Date();

      if (isItemSuccess && trackingNumber) {
        order.shipment.events.push({
          eventId: `EVT-BULK-${Date.now()}-${i}`,
          status: 'Consignment Registered (Bulk Dispatch)',
          location: payload.sender?.address?.city || 'Origin Processing Facility',
          description: `Bulk consignment registered with Pos Malaysia (${trackingNumber}).`,
          timestamp: new Date(),
          source: 'api',
          rawPayload: itemResult
        });

        if (options.autoUpdateStatusToShipped !== false && ['Pending', 'Confirmed', 'Processing', 'Packed'].includes(order.orderStatus)) {
          order.orderStatus = 'Shipped';
          order.statusHistory.push({
            status: 'Shipped',
            note: `Bulk dispatched via Pos Malaysia (Tracking: ${trackingNumber})`,
            changedAt: new Date(),
            changedBy: options.adminName || 'Admin'
          });
        }
      }

      await order.save();

      processedResults.push({
        orderId: order._id,
        orderNumber: order.orderNumber,
        success: isItemSuccess,
        trackingNumber: trackingNumber || null,
        trackingUrl,
        routingCode,
        consignmentPdf,
        error: itemSpecificError
      });
    }

    const successCount = processedResults.filter(r => r.success).length;

    return {
      success: true,
      totalOrders: orders.length,
      successCount,
      failedCount: orders.length - successCount,
      batchPickupNumber,
      batchConsignmentPdf,
      results: processedResults,
      rawResponse: response
    };
  }

  /**
   * Cancel / Void a consignment order via Pos Malaysia v2.1 API (/api/order/v2.1/cancel)
   */
  async cancelPosOrder(trackingNumber, options = {}) {
    const cleanTracking = String(trackingNumber || '').trim();
    if (!cleanTracking) {
      throw new Error('tracking_number is required to cancel a Pos Malaysia consignment.');
    }

    const accountNumber =
      options.account_number ||
      process.env.POS_MALAYSIA_ACCOUNT_NUMBER ||
      process.env.COURIER_ACCOUNT_NUMBER ||
      (posAuthService.getEnvironment() === 'stage' ? '8800000000' : '');

    if (!accountNumber) {
      throw new Error(
        'Pos Malaysia account_number is missing. Please set POS_MALAYSIA_ACCOUNT_NUMBER in your .env or provide it in the request.'
      );
    }

    const payload = {
      tracking_number: cleanTracking,
      account_number: accountNumber
    };

    console.log(`[Pos Malaysia Cancel] Sending cancel request for tracking ${cleanTracking}...`);

    // Call API with OAuth Bearer Token automatically attached
    const response = await posClient.post('/api/order/v2.1/cancel', payload);
    console.log(`[Pos Malaysia Cancel] Response:`, JSON.stringify(response));

    return {
      success: true,
      trackingNumber: cleanTracking,
      rawResponse: response
    };
  }

  /**
   * Cancel Pos Malaysia consignment for an existing MongoDB Order document
   */
  async cancelPosShipmentForOrder(order, options = {}) {
    const trackingNumber = order.shipment?.trackingNumber;
    if (!trackingNumber) {
      throw new Error(`Order ${order.orderNumber} does not have an active tracking number.`);
    }

    const result = await this.cancelPosOrder(trackingNumber, options);

    // Record cancellation event in order timeline
    order.shipment = order.shipment || {};
    order.shipment.events = order.shipment.events || [];
    order.shipment.events.push({
      eventId: `EVT-CANCEL-${Date.now()}`,
      status: 'Consignment Cancelled',
      location: 'Store / System',
      description: options.reason || `Pos Malaysia consignment ${trackingNumber} was cancelled.`,
      timestamp: new Date(),
      source: 'admin',
      rawPayload: result.rawResponse
    });

    await order.save();

    return {
      success: true,
      orderNumber: order.orderNumber,
      trackingNumber,
      message: `Pos Malaysia consignment ${trackingNumber} successfully cancelled.`
    };
  }
}

module.exports = new PosMalaysiaOrderService();

