const emailService = require('../services/email/emailService');
const Order = require('../models/Order');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const paymentService = require('../services/payment/paymentService');
const posTrackingService = require('../services/tracking/posMalaysiaTrackingService');
const posClient = require('../services/courier/posMalaysiaClient');
const posOrderService = require('../services/courier/posMalaysiaOrderService');
const posAuthService = require('../services/courier/posMalaysiaAuthService');
const { calculateOrderDelivery } = require('../utils/deliveryHelper');
const { releaseSupersededCustomerOnlineOrders } = require('../services/order/abandonedPaymentCleanupService');
const { getMalaysiaDateCompact } = require('../utils/malaysiaTime');

// Helper to generate readable unique order number anchored to Malaysia Standard Time (MYT, UTC+8)
const generateOrderNumber = () => {
  const dateStr = getMalaysiaDateCompact(new Date());
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `CSP-${dateStr}-${rand}`;
};

// @desc    Create a new Order (COD)
// @route   POST /api/orders
// @access  Public / Customer
const createOrder = async (req, res) => {
  try {
    const {
      customerDetails,
      shippingAddress,
      items,
      paymentMethod = 'COD',
      paymentId = '',
      selectedShippingService = 'POS_LAJU_DOM',
      idempotencyKey
    } = req.body;

    const normalizedPaymentMethod = String(paymentMethod || 'COD').trim().toUpperCase();
    const isOnlinePayment = normalizedPaymentMethod !== 'COD';

    // 1. Check idempotency
    if (idempotencyKey) {
      const existing = await Order.findOne({ idempotencyKey });
      if (existing) {
        let existingPayment = null;
        if (isOnlinePayment && existing.paymentStatus !== 'Paid') {
          existingPayment = await paymentService.processOrderPayment(existing, { paymentId });
        }
        return res.status(200).json({
          success: true,
          requiresRedirect: Boolean(existingPayment?.requiresRedirect),
          message: 'Order already processed (idempotent request)',
          order: existing,
          ...(existingPayment ? { payment: existingPayment } : {})
        });
      }
    }

    // 2. Validate Customer Details
    if (!customerDetails || !customerDetails.name || !customerDetails.phone) {
      return res.status(400).json({
        success: false,
        message: 'Please provide customer recipient full name and mobile phone number.'
      });
    }

    if (isOnlinePayment && !(customerDetails.email || '').trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide your email address to receive your online payment receipt.'
      });
    }

    // 3. Validate Shipping Address
    if (
      !shippingAddress ||
      !shippingAddress.address ||
      !shippingAddress.city ||
      !shippingAddress.state ||
      !shippingAddress.postcode
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide complete delivery street address, city, state, and postcode.'
      });
    }

    // 4. Validate Items
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Order must contain at least one product item.'
      });
    }

    // Release any previous abandoned Pending iPay88 draft by this customer before checking stock
    if (req.user && req.user._id) {
      await releaseSupersededCustomerOnlineOrders(req.user._id);
    }

    // 5. Verify Products, Safe Inventory, and Snapshot Prices from DB
    const verifiedItems = [];
    const deliveryCalcItems = [];
    const productsToUpdate = [];
    let calculatedSubtotal = 0;

    for (const item of items) {
      const prodId = item.productId || item.id || item._id;
      if (!prodId) {
        return res.status(400).json({
          success: false,
          message: 'Invalid product item in order payload.'
        });
      }

      const product = await Product.findById(prodId);
      if (!product) {
        return res.status(404).json({
          success: false,
          message: `Product not found for item: ${item.name || prodId}`
        });
      }

      if (product.status && product.status !== 'published') {
        return res.status(400).json({
          success: false,
          message: `Product "${product.name}" is currently unavailable.`
        });
      }

      const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
      const selColor = (item.selectedColor || '').trim();
      const selSize = (item.selectedSize || '').trim();

      let unitPrice = 0;
      let matchedVariant = null;

      // Match variant if product has variants
      if (Array.isArray(product.variants) && product.variants.length > 0) {
        matchedVariant = product.variants.find(v => {
          const colorMatch = !selColor || (v.color && v.color.toLowerCase() === selColor.toLowerCase());
          const sizeMatch = !selSize || (v.size && v.size.toLowerCase() === selSize.toLowerCase());
          return colorMatch && sizeMatch;
        });

        if (!matchedVariant && selSize) {
          // Fallback match on size only
          matchedVariant = product.variants.find(v => v.size && v.size.toLowerCase() === selSize.toLowerCase());
        }

        if (matchedVariant) {
          if (matchedVariant.stockQuantity < qty) {
            return res.status(400).json({
              success: false,
              message: `Insufficient stock for "${product.name}" (${selColor || ''} ${selSize || ''}). Only ${matchedVariant.stockQuantity} available.`
            });
          }

          // Use secure DB price
          if (matchedVariant.salePrice !== undefined && matchedVariant.salePrice !== null && matchedVariant.salePrice > 0) {
            unitPrice = matchedVariant.salePrice;
          } else if (matchedVariant.price !== undefined && matchedVariant.price !== null && matchedVariant.price > 0) {
            unitPrice = matchedVariant.price;
          } else if (product.salePrice !== undefined && product.salePrice !== null && product.salePrice > 0) {
            unitPrice = product.salePrice;
          } else {
            unitPrice = product.price;
          }
        } else {
          // No specific variant match, check overall stock
          if (product.stockQuantity < qty) {
            return res.status(400).json({
              success: false,
              message: `Insufficient stock for "${product.name}". Only ${product.stockQuantity} available.`
            });
          }
          unitPrice = (product.salePrice !== undefined && product.salePrice !== null && product.salePrice > 0)
            ? product.salePrice
            : product.price;
        }
      } else {
        // Standalone product
        if (product.stockQuantity < qty) {
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for "${product.name}". Only ${product.stockQuantity} available.`
          });
        }
        unitPrice = (product.salePrice !== undefined && product.salePrice !== null && product.salePrice > 0)
          ? product.salePrice
          : product.price;
      }

      const itemSubtotal = Number((unitPrice * qty).toFixed(2));
      calculatedSubtotal += itemSubtotal;

      // Image snapshot
      const itemImg = item.image || item.productImage || product.image || (Array.isArray(product.images) && product.images[0]) || '';

      const prodParcel = product.parcelDetails || {};
      const matchedSizeParcel = (selSize && Array.isArray(product.sizeParcelDetails))
        ? product.sizeParcelDetails.find(
            sp => sp && sp.size && sp.size.trim().toLowerCase() === selSize.toLowerCase()
          )
        : null;

      const itemParcelDetails = {
        weight: Number(matchedSizeParcel?.weight) > 0
          ? Number(matchedSizeParcel.weight)
          : (Number(prodParcel.weight) > 0 ? Number(prodParcel.weight) : 1),
        length: Number(matchedSizeParcel?.length) > 0
          ? Number(matchedSizeParcel.length)
          : (Number(prodParcel.length) > 0 ? Number(prodParcel.length) : 20),
        width: Number(matchedSizeParcel?.width) > 0
          ? Number(matchedSizeParcel.width)
          : (Number(prodParcel.width) > 0 ? Number(prodParcel.width) : 15),
        height: Number(matchedSizeParcel?.height) > 0
          ? Number(matchedSizeParcel.height)
          : (Number(prodParcel.height) > 0 ? Number(prodParcel.height) : 10),
        parcelNotes: (prodParcel.parcelNotes || 'Handle with care').trim(),
        itemCategoryDetails: (prodParcel.itemCategoryDetails || '02').trim(),
        hscode: (prodParcel.hscode || '').trim()
      };

      verifiedItems.push({
        productId: product._id,
        productName: product.name,
        productImage: itemImg,
        selectedColor: selColor,
        colorCode: item.colorCode || (matchedVariant && matchedVariant.colorCode) || '#0A305D',
        selectedSize: selSize,
        sku: item.sku || (matchedVariant && matchedVariant.sku) || product.sku || '',
        quantity: qty,
        unitPrice: unitPrice,
        subtotal: itemSubtotal,
        hscode: itemParcelDetails.hscode,
        parcelDetails: itemParcelDetails
      });

      deliveryCalcItems.push({
        productId: product._id,
        productName: product.name,
        deliveryType: product.deliveryType === 'paid' ? 'paid' : 'free',
        deliveryCharge: product.deliveryType === 'paid' ? Number(product.deliveryCharge || 0) : 0,
        subtotal: itemSubtotal,
        unitPrice: unitPrice,
        quantity: qty
      });

      // Prepare safe stock deduction
      if (matchedVariant) {
        matchedVariant.stockQuantity = Math.max(0, matchedVariant.stockQuantity - qty);
        matchedVariant.inStock = matchedVariant.stockQuantity > 0;
        product.stockQuantity = product.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
        product.inStock = product.stockQuantity > 0;
      } else {
        product.stockQuantity = Math.max(0, product.stockQuantity - qty);
        product.inStock = product.stockQuantity > 0;
      }

      productsToUpdate.push(product);
    }

    calculatedSubtotal = Number(calculatedSubtotal.toFixed(2));

    // 6. Calculate Product-Based Delivery Charges on Server (Never trust frontend delivery values)
    let serviceName = 'Pos Laju Domestic Standard';
    let serviceCode = selectedShippingService || 'POS_LAJU_DOM';
    if (serviceCode === 'POS_LAJU_NEXTDAY') {
      serviceName = 'Pos Laju Priority Next-Day Express';
    }

    const deliveryCalc = calculateOrderDelivery(deliveryCalcItems, calculatedSubtotal);
    const shippingFee = deliveryCalc.deliveryCharge;
    const totalAmount = deliveryCalc.grandTotal;

    // 7. Generate Order Number & total parcel weight from product parcelDetails
    // (Inventory is deducted only AFTER Pos Malaysia Order Create succeeds for COD, or upfront for Online Payment)
    const orderNumber = generateOrderNumber();
    const parcelWeightKg = Math.max(
      0.1,
      Number(
        verifiedItems
          .reduce((sum, i) => sum + ((Number(i.parcelDetails?.weight) || 1) * (i.quantity || 1)), 0)
          .toFixed(2)
      )
    );

    // =========================================================================
    // ONLINE PAYMENT BRANCH (iPay88 Malaysia OPSG)
    // Reserve stock & create Pending Order; defer Pos Malaysia & email until Paid
    // =========================================================================
    if (isOnlinePayment) {
      for (const prod of productsToUpdate) {
        await prod.save();
      }

      const onlineOrder = new Order({
        orderNumber,
        userId: req.user ? req.user._id : null,
        customerDetails: {
          name: customerDetails.name.trim(),
          phone: customerDetails.phone.trim(),
          email: (customerDetails.email || '').trim().toLowerCase()
        },
        shippingAddress: {
          address: shippingAddress.address.trim(),
          city: shippingAddress.city.trim(),
          state: shippingAddress.state.trim(),
          postcode: shippingAddress.postcode.trim(),
          country: (shippingAddress.country || '').trim() || undefined,
          notes: (shippingAddress.notes || '').trim()
        },
        items: verifiedItems,
        subtotal: calculatedSubtotal,
        shippingFee,
        deliveryBreakdown: {
          freeDeliveryThreshold: deliveryCalc.freeDeliveryThreshold,
          baseDeliveryCharge: deliveryCalc.baseDeliveryCharge,
          freeDeliveryDiscount: deliveryCalc.freeDeliveryDiscount,
          finalDeliveryCharge: deliveryCalc.deliveryCharge,
          isFreeDeliveryThresholdMet: deliveryCalc.isFreeDeliveryThresholdMet,
          productCharges: deliveryCalc.productCharges
        },
        totalAmount,
        currency: (productsToUpdate[0]?.currency || process.env.IPAY88_CURRENCY || '').trim().toUpperCase() || undefined,
        paymentMethod: normalizedPaymentMethod,
        paymentStatus: 'Pending',
        orderStatus: 'Pending',
        statusHistory: [
          {
            status: 'Pending',
            note: 'Order created. Redirecting customer to iPay88 online payment gateway.',
            changedAt: new Date(),
            changedBy: 'Customer'
          }
        ],
        shipment: {
          provider: 'Pos Malaysia',
          serviceCode,
          serviceName,
          weightKg: parcelWeightKg,
          trackingNumbers: [],
          events: []
        },
        idempotencyKey: idempotencyKey || null
      });

      const savedOnlineOrder = await onlineOrder.save();

      // Save customer first-time shipping address immediately (order stats increment upon Paid)
      let addressSavedToProfile = false;
      if (req.user && req.user._id) {
        try {
          const customer = await Customer.findById(req.user._id);
          if (customer) {
            if (!customer.phone && customerDetails.phone) {
              customer.phone = customerDetails.phone.trim();
            }
            const hasSavedAddress = Array.isArray(customer.addresses) &&
              customer.addresses.some(a => a && a.address && a.address.trim().length > 0);
            if (!hasSavedAddress && shippingAddress.address && shippingAddress.address.trim()) {
              const firstAddress = {
                fullName: (customerDetails.name || customer.name || '').trim(),
                phone: (customerDetails.phone || customer.phone || '').trim(),
                address: shippingAddress.address.trim(),
                city: (shippingAddress.city || '').trim(),
                state: (shippingAddress.state || '').trim(),
                postcode: (shippingAddress.postcode || '').trim(),
                country: (shippingAddress.country || '').trim() || undefined,
                isDefault: true
              };
              if (Array.isArray(customer.addresses) && customer.addresses.length > 0) {
                customer.addresses[0] = firstAddress;
              } else {
                customer.addresses = [firstAddress];
              }
              addressSavedToProfile = true;
            }
            await customer.save({ validateBeforeSave: false });
          }
        } catch (custErr) {
          console.warn('[Order Creation] Could not save customer default address:', custErr.message);
        }
      }

      const paymentSession = await paymentService.processOrderPayment(savedOnlineOrder, {
        paymentId
      });

      return res.status(201).json({
        success: true,
        requiresRedirect: true,
        message: 'Order created. Redirecting to iPay88 secure payment gateway...',
        order: savedOnlineOrder,
        addressSavedToProfile,
        payment: paymentSession
      });
    }

    // =========================================================================
    // STEP 1: Call Pos Malaysia Order Create API (Single vs Bulk)
    // - Single item (1 item, qty 1) -> POST /api/order/v2.1/create
    // - Multiple items / qty > 1    -> POST /api/order/v2.1/bulk-create
    // =========================================================================
    const totalItemUnits = verifiedItems.reduce((sum, i) => sum + (i.quantity || 1), 0);
    const isBulkOrder = verifiedItems.length > 1 || totalItemUnits > 1;

    let shipmentData = {
      provider: 'Pos Malaysia',
      serviceCode,
      serviceName,
      weightKg: parcelWeightKg,
      trackingNumbers: [],
      events: []
    };

    let posOrderCreated = false;
    let posResponseRaw = null;
    let posApiUsed = isBulkOrder ? '/api/order/v2.1/bulk-create' : '/api/order/v2.1/create';

    try {
      const baseCustomerDetails = {
        name: customerDetails.name.trim(),
        phone: customerDetails.phone.trim(),
        email: (customerDetails.email || '').trim().toLowerCase()
      };
      const baseShippingAddress = {
        address: shippingAddress.address.trim(),
        city: shippingAddress.city.trim(),
        state: shippingAddress.state.trim(),
        postcode: shippingAddress.postcode.trim(),
        country: shippingAddress.country || 'Malaysia',
        notes: (shippingAddress.notes || '').trim()
      };
      const serviceLevel = serviceCode === 'POS_LAJU_NEXTDAY' ? 'Express' : 'Standard';
      const customShippingNotes = (shippingAddress.notes || '').trim();

      if (!isBulkOrder) {
        console.log(`[Order Creation] Single-item order -> Invoking Pos Malaysia Single Create API (/api/order/v2.1/create) for ${orderNumber}...`);

        const primaryParcel = verifiedItems[0]?.parcelDetails || {};
        const orderPayloadData = {
          orderNumber,
          customerDetails: baseCustomerDetails,
          shippingAddress: baseShippingAddress,
          items: verifiedItems,
          totalAmount,
          paymentMethod: (paymentMethod || 'COD').toUpperCase(),
          parcelDetails: {
            weight: parcelWeightKg,
            length: Number(primaryParcel.length) || 20,
            width: Number(primaryParcel.width) || 15,
            height: Number(primaryParcel.height) || 10,
            parcelNotes: customShippingNotes || primaryParcel.parcelNotes || 'Handle with care',
            itemCategoryDetails: primaryParcel.itemCategoryDetails || '02'
          },
          shipment: {
            weightKg: parcelWeightKg
          }
        };

        const posPayload = await posOrderService.buildOrderPayload(orderPayloadData, {
          service_level: serviceLevel,
          ...(customShippingNotes ? { parcel_notes: customShippingNotes } : {}),
          pickupRequired: false
        });

        console.log('====================================================');
        console.log(`📦 [Pos Malaysia Order Create] Payload for ${orderNumber}:`);
        console.log(JSON.stringify(posPayload, null, 2));
        console.log('====================================================');

        let posResponse;
        try {
          posResponse = await posClient.post('/api/order/v2.1/create', posPayload);
        } catch (firstPosErr) {
          const errMsg = String(firstPosErr.message || firstPosErr.response?.message || '');
          if (/COD service is not enabled for this account/i.test(errMsg) && posPayload.added_services) {
            console.warn(`[Order Creation] Pos Malaysia returned "${errMsg}" for account ${posPayload.account_number}. Retrying /api/order/v2.1/create without added_services COD...`);
            const fallbackPayload = { ...posPayload };
            delete fallbackPayload.added_services;
            posResponse = await posClient.post('/api/order/v2.1/create', fallbackPayload);
          } else {
            throw firstPosErr;
          }
        }
        console.log(`[Order Creation] Pos Malaysia Single API Success for ${orderNumber}:`, JSON.stringify(posResponse));

        const resData = posResponse.data || posResponse;
        const trackingNumber = resData.tracking_no || resData.consignment_no || resData.trackingNo || '';
        const routingCode = resData.routing_code || '';
        const trackingUrl = resData.tracking_url || (trackingNumber ? posTrackingService.getTrackingUrl(trackingNumber) : '');
        const consignmentPdf = resData.consignment?.pdf || resData.consignment_pdf || '';
        const posOrderNumber = resData.order_id || resData.order_number || '';

        if (!trackingNumber) {
          throw new Error(`Pos Malaysia did not return a tracking number. Response: ${JSON.stringify(resData)}`);
        }

        shipmentData.trackingNumber = trackingNumber;
        shipmentData.trackingNumbers = trackingNumber ? [trackingNumber] : [];
        shipmentData.trackingUrl = trackingUrl;
        shipmentData.routingCode = routingCode;
        shipmentData.consignmentPdf = consignmentPdf;
        shipmentData.posOrderNumber = posOrderNumber;
        shipmentData.events.push({
          eventId: `EVT-POS-${Date.now()}`,
          status: 'Consignment Registered',
          location: posPayload.sender?.address?.city || 'KLANG',
          description: trackingNumber
            ? `Consignment note registered with Pos Malaysia API v2.1 (${trackingNumber}). Routing: ${routingCode || 'Standard'}.`
            : 'Order registered with Pos Malaysia logistics API.',
          timestamp: new Date(),
          source: 'api',
          rawPayload: resData
        });

        posOrderCreated = true;
        posResponseRaw = resData;
      } else {
        console.log(`[Order Creation] Multi-item/bulk order (${verifiedItems.length} line(s), ${totalItemUnits} unit(s)) -> Invoking Pos Malaysia Bulk Create API (/api/order/v2.1/bulk-create) for ${orderNumber}...`);

        const subOrders = verifiedItems.map((item, idx) => {
          const itemPd = item.parcelDetails || {};
          const itemWeightKg = Math.max(0.1, Number(((Number(itemPd.weight) || 1) * (item.quantity || 1)).toFixed(2)));
          const itemTotal = Number((Number(item.subtotal || 0) + (idx === 0 ? shippingFee : 0)).toFixed(2));
          return {
            _id: `${orderNumber}-${idx + 1}`,
            orderNumber: `${orderNumber}-${idx + 1}`,
            customerDetails: baseCustomerDetails,
            shippingAddress: baseShippingAddress,
            items: [item],
            totalAmount: itemTotal,
            paymentMethod: (paymentMethod || 'COD').toUpperCase(),
            parcelDetails: {
              weight: itemWeightKg,
              length: Number(itemPd.length) || 20,
              width: Number(itemPd.width) || 15,
              height: Number(itemPd.height) || 10,
              parcelNotes: customShippingNotes || itemPd.parcelNotes || 'Handle with care',
              itemCategoryDetails: itemPd.itemCategoryDetails || '02'
            },
            shipment: { weightKg: itemWeightKg }
          };
        });

        const bulkPayload = await posOrderService.buildBulkOrderPayload(subOrders, {
          service_level: serviceLevel,
          ...(customShippingNotes ? { parcel_notes: customShippingNotes } : {}),
          pickupRequired: false
        });

        console.log('====================================================');
        console.log(`📦 [Pos Malaysia Bulk Order Create] Payload for ${orderNumber}:`);
        console.log(JSON.stringify(bulkPayload, null, 2));
        console.log('====================================================');

        let bulkResponse;
        try {
          bulkResponse = await posClient.post('/api/order/v2.1/bulk-create', bulkPayload);
        } catch (firstBulkErr) {
          const errMsg = String(firstBulkErr.message || firstBulkErr.response?.message || '');
          const hasAdded = Array.isArray(bulkPayload.order) && bulkPayload.order.some(it => Array.isArray(it.added_services) && it.added_services.length > 0);
          if (/COD service is not enabled for this account/i.test(errMsg) && hasAdded) {
            console.warn(`[Order Creation] Pos Malaysia Bulk returned "${errMsg}". Retrying without added_services COD...`);
            const fallbackBulk = {
              ...bulkPayload,
              order: bulkPayload.order.map(it => ({ ...it, added_services: [] }))
            };
            bulkResponse = await posClient.post('/api/order/v2.1/bulk-create', fallbackBulk);
          } else {
            throw firstBulkErr;
          }
        }
        console.log(`[Order Creation] Pos Malaysia Bulk API Success for ${orderNumber}:`, JSON.stringify(bulkResponse));

        const resData = bulkResponse.data || bulkResponse;
        const successEntries = (resData.success && typeof resData.success === 'object')
          ? Object.entries(resData.success)
          : [];
        const trackingNumbers = successEntries.map(([tn]) => tn);
        const primaryTracking = trackingNumbers[0] || '';
        const primaryInfo = successEntries[0]?.[1] || {};
        const batchPdf = resData.consignment?.pdf || primaryInfo.consignment_label?.pdf || '';
        const trackingUrl = primaryInfo.tracking_url || (primaryTracking ? posTrackingService.getTrackingUrl(primaryTracking) : '');

        if (trackingNumbers.length === 0) {
          throw new Error(`Pos Malaysia Bulk Create returned no tracking numbers. Response: ${JSON.stringify(resData)}`);
        }

        shipmentData.trackingNumber = primaryTracking;
        shipmentData.trackingNumbers = trackingNumbers;
        shipmentData.trackingUrl = trackingUrl;
        shipmentData.routingCode = primaryInfo.routing_code || '';
        shipmentData.consignmentPdf = batchPdf;
        shipmentData.posOrderNumber = resData.pickup_number || '';
        shipmentData.events.push({
          eventId: `EVT-POS-BULK-${Date.now()}`,
          status: 'Bulk Consignment Registered',
          location: bulkPayload.order?.[0]?.sender?.address?.city || 'KLANG',
          description: trackingNumbers.length > 0
            ? `Bulk consignments registered with Pos Malaysia API v2.1 (${trackingNumbers.join(', ')}).`
            : 'Bulk order registered with Pos Malaysia logistics API.',
          timestamp: new Date(),
          source: 'api',
          rawPayload: resData
        });

        posOrderCreated = true;
        posResponseRaw = resData;
      }
    } catch (courierErr) {
      console.error(`[Order Creation] Pos Malaysia API call failed (${posApiUsed}):`, courierErr.message);
      if (courierErr.response) {
        console.error(`[Order Creation] Pos Malaysia Response Details:`, JSON.stringify(courierErr.response));
      }

      const errStatus =
        courierErr.statusCode && courierErr.statusCode >= 400 && courierErr.statusCode < 600
          ? courierErr.statusCode
          : 502;

      const detailedError =
        (courierErr.response && typeof courierErr.response === 'object'
          ? (courierErr.response.Exception ||
              courierErr.response.message ||
              courierErr.response.error_description ||
              courierErr.response.error ||
              JSON.stringify(courierErr.response))
          : null) ||
        courierErr.message ||
        'Pos Malaysia Create Order API failed.';

      return res.status(errStatus).json({
        success: false,
        message: `Pos Malaysia Error: ${detailedError}`,
        apiUsed: posApiUsed,
        details: courierErr.response || courierErr.message
      });
    }

    // Deduct inventory safely only AFTER Pos Malaysia Order Create succeeds
    for (const prod of productsToUpdate) {
      await prod.save();
    }

    // =========================================================================
    // STEP 2: Store Order in Our Application (MongoDB)
    // =========================================================================
    const newOrder = new Order({
      orderNumber,
      userId: req.user ? req.user._id : null,
      customerDetails: {
        name: customerDetails.name.trim(),
        phone: customerDetails.phone.trim(),
        email: (customerDetails.email || '').trim().toLowerCase()
      },
      shippingAddress: {
        address: shippingAddress.address.trim(),
        city: shippingAddress.city.trim(),
        state: shippingAddress.state.trim(),
        postcode: shippingAddress.postcode.trim(),
        country: shippingAddress.country || 'Malaysia',
        notes: (shippingAddress.notes || '').trim()
      },
      items: verifiedItems,
      subtotal: calculatedSubtotal,
      shippingFee,
      deliveryBreakdown: {
        freeDeliveryThreshold: deliveryCalc.freeDeliveryThreshold,
        baseDeliveryCharge: deliveryCalc.baseDeliveryCharge,
        freeDeliveryDiscount: deliveryCalc.freeDeliveryDiscount,
        finalDeliveryCharge: deliveryCalc.deliveryCharge,
        isFreeDeliveryThresholdMet: deliveryCalc.isFreeDeliveryThresholdMet,
        productCharges: deliveryCalc.productCharges
      },
      totalAmount,
      currency: 'MYR',
      paymentMethod: paymentMethod || 'COD',
      paymentStatus: 'Pending',
      orderStatus: 'Pending',
      statusHistory: [
        {
          status: 'Pending',
          note: posOrderCreated
            ? `Order created from FE. Consignment registered with Pos Malaysia (${shipmentData.trackingNumber}). Stored in application.`
            : 'Order placed via Cash on Delivery (COD). Awaiting courier dispatch.',
          changedAt: new Date(),
          changedBy: 'Customer'
        }
      ],
      shipment: shipmentData,
      idempotencyKey: idempotencyKey || null
    });

    const savedOrder = await newOrder.save();

    // If customer is authenticated, update order stats and save their shipping address on first order
    let addressSavedToProfile = false;
    if (req.user && req.user._id) {
      try {
        const customer = await Customer.findById(req.user._id);
        if (customer) {
          customer.totalOrders = (customer.totalOrders || 0) + 1;
          customer.totalSpent = Number(((customer.totalSpent || 0) + totalAmount).toFixed(2));

          if (!customer.phone && customerDetails.phone) {
            customer.phone = customerDetails.phone.trim();
          }

          const hasSavedAddress = Array.isArray(customer.addresses) &&
            customer.addresses.some(a => a && a.address && a.address.trim().length > 0);

          if (!hasSavedAddress && shippingAddress.address && shippingAddress.address.trim()) {
            const firstAddress = {
              fullName: (customerDetails.name || customer.name || '').trim(),
              phone: (customerDetails.phone || customer.phone || '').trim(),
              address: shippingAddress.address.trim(),
              city: (shippingAddress.city || '').trim(),
              state: (shippingAddress.state || 'Selangor').trim(),
              postcode: (shippingAddress.postcode || '').trim(),
              country: (shippingAddress.country || 'Malaysia').trim(),
              isDefault: true
            };

            if (Array.isArray(customer.addresses) && customer.addresses.length > 0) {
              customer.addresses[0] = firstAddress;
            } else {
              customer.addresses = [firstAddress];
            }
            addressSavedToProfile = true;
          }

          await customer.save({ validateBeforeSave: false });
        }
      } catch (custErr) {
        console.warn('[Order Creation] Could not update customer profile/address:', custErr.message);
      }
    }

    // =========================================================================
    // STEP 3: Dispatch Confirmation Email with Live Tracking
    // =========================================================================
    if (savedOrder.customerDetails?.email) {
      try {
        emailService.sendOrderConfirmationEmail(savedOrder).catch(err => {
          console.warn('[Email Notification] Failed to send order confirmation email:', err.message);
        });
      } catch (emailErr) {
        console.warn('[Email Notification] Error dispatching email:', emailErr.message);
      }
    }

    return res.status(201).json({
      success: true,
      message: posOrderCreated
        ? 'Order created and registered with Pos Malaysia successfully!'
        : 'Order created successfully! Cash on Delivery registered.',
      order: savedOrder,
      addressSavedToProfile,
      posMalaysia: posOrderCreated ? {
        status: 'SUCCESS',
        apiUsed: posApiUsed,
        isBulkOrder,
        trackingNumber: shipmentData.trackingNumber,
        trackingNumbers: shipmentData.trackingNumbers,
        routingCode: shipmentData.routingCode,
        consignmentPdf: shipmentData.consignmentPdf,
        trackingUrl: shipmentData.trackingUrl
      } : {
        status: 'PENDING_SYNC',
        apiUsed: posApiUsed,
        isBulkOrder,
        trackingNumber: shipmentData.trackingNumber
      }
    });
  } catch (error) {
    console.error('Create Order Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create order. Please try again.',
      error: error.message
    });
  }
};

// @desc    Get Authenticated Customer Orders
// @route   GET /api/orders/my-orders
// @access  Private (Customer / User)
const getMyOrders = async (req, res) => {
  try {
    const userId = req.user._id;
    const userEmail = req.user.email ? req.user.email.toLowerCase() : '';
    const userPhone = req.user.phone || '';

    const query = {
      $or: [
        { userId: userId },
        ...(userEmail ? [{ 'customerDetails.email': userEmail }] : []),
        ...(userPhone ? [{ 'customerDetails.phone': userPhone }] : [])
      ]
    };

    const orders = await Order.find(query).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: orders.length,
      orders,
      data: orders
    });
  } catch (error) {
    console.error('Get My Orders Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve orders',
      error: error.message
    });
  }
};

// @desc    Get Single Order by ID or Order Number
// @route   GET /api/orders/:identifier
// @access  Public (with verification) / Authenticated
const getOrderByIdentifier = async (req, res) => {
  try {
    const { identifier } = req.params;
    const { phone, email } = req.query;

    let order = null;
    if (identifier.match(/^[0-9a-fA-F]{24}$/)) {
      order = await Order.findById(identifier);
    }
    if (!order) {
      order = await Order.findOne({ orderNumber: identifier.toUpperCase() });
    }

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Authorization check: If logged in, must be owner or admin
    if (req.user) {
      const isOwner = order.userId && String(order.userId) === String(req.user._id);
      const isEmailMatch = req.user.email && order.customerDetails.email === req.user.email.toLowerCase();
      const isAdmin = req.user.role === 'admin' || req.user.role === 'staff';

      if (!isOwner && !isEmailMatch && !isAdmin) {
        return res.status(403).json({
          success: false,
          message: 'You are not authorized to view this order.'
        });
      }
    } else {
      // Guest verification: Phone or email check
      if (phone || email) {
        const phoneMatch = phone && order.customerDetails.phone.replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-7));
        const emailMatch = email && order.customerDetails.email.toLowerCase() === email.trim().toLowerCase();
        if (!phoneMatch && !emailMatch) {
          return res.status(403).json({
            success: false,
            message: 'Verification failed. Phone or email does not match order records.'
          });
        }
      }
    }

    return res.status(200).json({
      success: true,
      order
    });
  } catch (error) {
    console.error('Get Order Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve order details',
      error: error.message
    });
  }
};

// @desc    Track Order / Shipment publicly
// @route   GET /api/orders/track/:identifier
// @access  Public
const trackOrder = async (req, res) => {
  try {
    const { identifier } = req.params;
    const cleanId = (identifier || '').trim();

    if (!cleanId) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid tracking number or order reference.'
      });
    }

    const order = await Order.findOne({
      $or: [
        { 'shipment.trackingNumber': cleanId },
        { 'shipment.trackingNumbers': cleanId },
        { orderNumber: cleanId.toUpperCase() },
        ...(cleanId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: cleanId }] : [])
      ]
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        found: false,
        message: `No shipment found matching "${cleanId}". Please check your consignment number.`
      });
    }

    // Attempt live sync from Pos Malaysia Track & Trace v4 when shipment is still active
    if (
      order.shipment?.trackingNumber &&
      !['Delivered', 'Cancelled', 'Returned'].includes(order.orderStatus)
    ) {
      try {
        await posTrackingService.syncOrderTrackingFromPos(order, {
          triggeredBy: 'Customer Tracking (Track & Trace v4)'
        });
      } catch (syncErr) {
        console.warn(`[Order Tracking] Live Track & Trace v4 sync skipped for ${order.orderNumber}:`, syncErr.message);
      }
    }

    // Mask sensitive details for public tracking view
    const maskedName = order.customerDetails.name
      ? order.customerDetails.name.split(' ').map((p, i) => (i === 0 ? p : p[0] + '***')).join(' ')
      : 'Recipient';

    const trackingResponse = {
      found: true,
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      totalAmount: order.totalAmount,
      currency: order.currency,
      createdAt: order.createdAt,
      shipment: {
        provider: order.shipment.provider,
        serviceName: order.shipment.serviceName,
        trackingNumber: order.shipment.trackingNumber,
        trackingUrl: order.shipment.trackingUrl,
        weightKg: order.shipment.weightKg,
        status: order.orderStatus,
        deliveredAt: order.shipment.deliveredAt || null,
        events: order.shipment.events || []
      },
      destination: {
        city: order.shippingAddress.city,
        state: order.shippingAddress.state,
        postcode: order.shippingAddress.postcode,
        recipientName: maskedName
      },
      items: order.items.map(i => ({
        name: i.productName,
        image: i.productImage,
        selectedColor: i.selectedColor,
        selectedSize: i.selectedSize,
        quantity: i.quantity
      }))
    };

    return res.status(200).json({
      success: true,
      data: trackingResponse,
      order: trackingResponse
    });
  } catch (error) {
    console.error('Track Order Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve tracking status',
      error: error.message
    });
  }
};

// @desc    Guest Order Lookup by Order Number & Phone/Email
// @route   POST /api/orders/lookup
// @access  Public
const lookupGuestOrder = async (req, res) => {
  try {
    const { orderNumber, phoneOrEmail } = req.body;

    if (!orderNumber || !phoneOrEmail) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both your Order Number and Mobile Number / Email.'
      });
    }

    const order = await Order.findOne({ orderNumber: orderNumber.trim().toUpperCase() });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'No order found with this order number.'
      });
    }

    const inputClean = phoneOrEmail.trim().toLowerCase();
    const phoneClean = inputClean.replace(/\D/g, '');
    const orderPhoneClean = order.customerDetails.phone.replace(/\D/g, '');

    const isPhoneMatch = phoneClean && (orderPhoneClean.endsWith(phoneClean.slice(-7)) || phoneClean.endsWith(orderPhoneClean.slice(-7)));
    const isEmailMatch = order.customerDetails.email && order.customerDetails.email.toLowerCase() === inputClean;

    if (!isPhoneMatch && !isEmailMatch) {
      return res.status(401).json({
        success: false,
        message: 'The phone number or email does not match this order.'
      });
    }

    return res.status(200).json({
      success: true,
      order
    });
  } catch (error) {
    console.error('Lookup Guest Order Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to lookup order',
      error: error.message
    });
  }
};

// @desc    Clear all orders from database (Testing phase only)
// @route   DELETE /api/orders/testing/clear
//          POST   /api/orders/testing/clear
//          DELETE /api/admin/orders/clear-all
//          POST   /api/admin/orders/clear-all
// @access  Public (Testing) / Admin
const clearOrdersForTesting = async (req, res) => {
  try {
    const { confirm, restoreInventory = false, resetCustomerStats = false } = {
      ...req.query,
      ...req.body
    };

    // Safety check: require confirmation
    const isConfirmed =
      confirm === true ||
      confirm === 'true' ||
      confirm === 'CLEAR_ORDERS' ||
      confirm === 'yes' ||
      req.headers['x-confirm-clear'] === 'true';

    if (!isConfirmed) {
      return res.status(400).json({
        success: false,
        message: 'Confirmation required to clear orders database.',
        instruction: 'Please provide { "confirm": "CLEAR_ORDERS" } in request body or ?confirm=true in query to confirm deletion.'
      });
    }

    const totalOrdersBefore = await Order.countDocuments();

    // 1. Optional Inventory Restoration before deletion
    if (restoreInventory === true || restoreInventory === 'true') {
      const activeOrders = await Order.find({
        orderStatus: { $nin: ['Cancelled', 'Refunded'] }
      });

      for (const ord of activeOrders) {
        if (Array.isArray(ord.items)) {
          for (const item of ord.items) {
            const product = await Product.findById(item.product);
            if (product) {
              if (item.selectedSize && Array.isArray(product.variants) && product.variants.length > 0) {
                const variant = product.variants.find(
                  v => v.size && v.size.toLowerCase() === item.selectedSize.toLowerCase() &&
                       (!item.selectedColor || (v.color && v.color.toLowerCase() === item.selectedColor.toLowerCase()))
                );
                if (variant) {
                  variant.stockQuantity = (variant.stockQuantity || 0) + (item.quantity || 1);
                  variant.inStock = true;
                }
                product.stockQuantity = product.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
                product.inStock = product.stockQuantity > 0;
              } else {
                product.stockQuantity = (product.stockQuantity || 0) + (item.quantity || 1);
                product.inStock = true;
              }
              await product.save();
            }
          }
        }
      }
    }

    // 2. Delete all orders from database
    const deleteResult = await Order.deleteMany({});

    // 3. Optional Customer stats reset
    if (resetCustomerStats === true || resetCustomerStats === 'true') {
      await Customer.updateMany({}, { $set: { totalOrders: 0, totalSpent: 0 } });
    }

    return res.status(200).json({
      success: true,
      message: `Orders collection cleared successfully for testing. Deleted ${deleteResult.deletedCount} orders.`,
      deletedCount: deleteResult.deletedCount,
      totalOrdersBefore,
      inventoryRestored: Boolean(restoreInventory === true || restoreInventory === 'true'),
      customerStatsReset: Boolean(resetCustomerStats === true || resetCustomerStats === 'true')
    });
  } catch (error) {
    console.error('Clear Orders DB Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to clear orders database',
      error: error.message
    });
  }
};

module.exports = {
  createOrder,
  getMyOrders,
  getOrderByIdentifier,
  trackOrder,
  lookupGuestOrder,
  clearOrdersForTesting
};
