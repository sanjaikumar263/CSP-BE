const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: [true, 'Product ID is required']
    },
    productName: {
      type: String,
      required: [true, 'Product name is required'],
      trim: true
    },
    productImage: {
      type: String,
      default: ''
    },
    selectedColor: {
      type: String,
      default: '',
      trim: true
    },
    colorCode: {
      type: String,
      default: '#0A305D',
      trim: true
    },
    selectedSize: {
      type: String,
      default: '',
      trim: true
    },
    sku: {
      type: String,
      default: '',
      trim: true
    },
    quantity: {
      type: Number,
      required: [true, 'Item quantity is required'],
      min: [1, 'Quantity must be at least 1']
    },
    unitPrice: {
      type: Number,
      required: [true, 'Unit price is required'],
      min: [0, 'Price must be non-negative']
    },
    subtotal: {
      type: Number,
      required: [true, 'Item subtotal is required'],
      min: [0, 'Subtotal must be non-negative']
    }
  },
  { _id: true }
);

const trackingEventSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      default: null,
      trim: true
    },
    status: {
      type: String,
      required: [true, 'Event status is required'],
      trim: true
    },
    location: {
      type: String,
      default: '',
      trim: true
    },
    description: {
      type: String,
      required: [true, 'Event description is required'],
      trim: true
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    source: {
      type: String,
      enum: ['webhook', 'api', 'admin', 'system'],
      default: 'system'
    },
    rawPayload: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    }
  },
  { _id: true }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      required: true
    },
    note: {
      type: String,
      default: ''
    },
    changedAt: {
      type: Date,
      default: Date.now
    },
    changedBy: {
      type: String,
      default: 'System'
    }
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      required: [true, 'Order number is required'],
      unique: true,
      trim: true,
      uppercase: true,
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
      index: true
    },
    customerDetails: {
      name: {
        type: String,
        required: [true, 'Customer name is required'],
        trim: true
      },
      phone: {
        type: String,
        required: [true, 'Phone number is required'],
        trim: true,
        index: true
      },
      email: {
        type: String,
        trim: true,
        lowercase: true,
        default: '',
        index: true
      }
    },
    shippingAddress: {
      address: {
        type: String,
        required: [true, 'Street address is required'],
        trim: true
      },
      city: {
        type: String,
        required: [true, 'City is required'],
        trim: true
      },
      state: {
        type: String,
        required: [true, 'State is required'],
        trim: true
      },
      postcode: {
        type: String,
        required: [true, 'Postcode is required'],
        trim: true
      },
      country: {
        type: String,
        default: 'Malaysia',
        trim: true
      },
      notes: {
        type: String,
        default: '',
        trim: true
      }
    },
    items: {
      type: [orderItemSchema],
      required: [true, 'Order items are required'],
      validate: [val => Array.isArray(val) && val.length > 0, 'Order must contain at least one item']
    },
    subtotal: {
      type: Number,
      required: [true, 'Subtotal is required'],
      min: [0, 'Subtotal must be non-negative']
    },
    shippingFee: {
      type: Number,
      default: 0,
      min: [0, 'Shipping fee must be non-negative']
    },
    deliveryBreakdown: {
      freeDeliveryThreshold: { type: Number, default: 150 },
      baseDeliveryCharge: { type: Number, default: 0 },
      freeDeliveryDiscount: { type: Number, default: 0 },
      finalDeliveryCharge: { type: Number, default: 0 },
      isFreeDeliveryThresholdMet: { type: Boolean, default: false },
      productCharges: [
        {
          productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
          productName: { type: String, default: '' },
          deliveryType: { type: String, enum: ['free', 'paid'], default: 'free' },
          deliveryCharge: { type: Number, default: 0 }
        }
      ]
    },
    totalAmount: {
      type: Number,
      required: [true, 'Total amount is required'],
      min: [0, 'Total amount must be non-negative']
    },
    currency: {
      type: String,
      default: 'MYR',
      uppercase: true,
      trim: true
    },
    paymentMethod: {
      type: String,
      enum: ['COD', 'ONLINE_BANKING', 'CREDIT_CARD', 'RAZORPAY', 'IPAY88', 'STRIPE'],
      default: 'COD',
      trim: true
    },
    paymentStatus: {
      type: String,
      enum: ['Pending', 'Paid', 'Failed', 'Refunded', 'Cancelled'],
      default: 'Pending',
      index: true
    },
    paymentDetails: {
      transactionId: { type: String, default: null },
      paidAt: { type: Date, default: null },
      collectedBy: { type: String, default: null },
      notes: { type: String, default: '' },
      gatewayResponse: { type: mongoose.Schema.Types.Mixed, default: null }
    },
    orderStatus: {
      type: String,
      enum: [
        'Pending',
        'Confirmed',
        'Processing',
        'Packed',
        'Shipped',
        'Out for Delivery',
        'Delivered',
        'Cancelled',
        'Delivery Failed',
        'Returned'
      ],
      default: 'Pending',
      index: true
    },
    statusHistory: [statusHistorySchema],
    shipment: {
      provider: {
        type: String,
        default: 'Pos Malaysia',
        trim: true
      },
      serviceCode: {
        type: String,
        default: 'POS_LAJU_DOM',
        trim: true
      },
      serviceName: {
        type: String,
        default: 'Pos Laju Domestic Standard',
        trim: true
      },
      trackingNumber: {
        type: String,
        default: null,
        trim: true,
        sparse: true,
        index: true
      },
      trackingNumbers: {
        type: [String],
        default: []
      },
      trackingUrl: {
        type: String,
        default: ''
      },
      consignmentId: {
        type: String,
        default: null,
        trim: true
      },
      consignmentPdf: {
        type: String,
        default: null,
        trim: true
      },
      routingCode: {
        type: String,
        default: null,
        trim: true
      },
      posOrderNumber: {
        type: String,
        default: null,
        trim: true
      },
      dispatchedAt: {
        type: Date,
        default: null
      },
      deliveredAt: {
        type: Date,
        default: null
      },
      weightKg: {
        type: Number,
        default: 1.0
      },
      pickup: {
        requested: { type: Boolean, default: false },
        pickupDate: { type: String, default: null },
        pickupCode: { type: String, default: null },
        bookedAt: { type: Date, default: null },
        rescheduledAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        cancelReason: { type: String, default: null },
        consignmentsCount: { type: Number, default: 0 },
        status: { type: String, default: null },
        pickupDetail: { type: mongoose.Schema.Types.Mixed, default: null }
      },
      events: [trackingEventSchema]
    },
    cancellation: {
      reason: { type: String, default: '' },
      cancelledAt: { type: Date, default: null },
      cancelledBy: { type: String, default: null },
      stockRestored: { type: Boolean, default: false }
    },
    idempotencyKey: {
      type: String,
      default: null,
      sparse: true,
      index: true
    }
  },
  {
    timestamps: true
  }
);

// Performance indexes
orderSchema.index({ createdAt: -1 });
orderSchema.index({ 'customerDetails.phone': 1, createdAt: -1 });
orderSchema.index({ 'customerDetails.email': 1, createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);
