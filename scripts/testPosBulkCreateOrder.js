require('dotenv').config();
const posOrderService = require('../services/courier/posMalaysiaOrderService');
const posAuthService = require('../services/courier/posMalaysiaAuthService');
const posClient = require('../services/courier/posMalaysiaClient');

async function runTest() {
  console.log('====================================================');
  console.log('📦 Pos Malaysia v2.1 Bulk Create Order Payload Tester');
  console.log('====================================================');

  const env = posAuthService.getEnvironment();
  const baseUrl = posAuthService.getBaseUrl();
  console.log(`Environment : ${env.toUpperCase()}`);
  console.log(`Endpoint    : ${baseUrl}/api/order/v2.1/bulk-create`);
  console.log(`Account No  : ${process.env.POS_MALAYSIA_ACCOUNT_NUMBER || 'NOT SET (Add POS_MALAYSIA_ACCOUNT_NUMBER to .env)'}\n`);

  // Sample batch orders mock
  const sampleOrders = [
    {
      orderNumber: `CSP-BULK-${Date.now().toString().slice(-4)}-01`,
      totalAmount: 220.00,
      customerDetails: {
        name: 'Siti Nurhaliza',
        phone: '0123456789',
        email: 'siti@example.com'
      },
      shippingAddress: {
        address: 'No. 12 Jalan Diplomatik 2/1, Presint 15',
        city: 'Putrajaya',
        state: 'WP Putrajaya',
        postcode: '62050',
        country: 'Malaysia'
      },
      items: [
        {
          productName: 'Banarasi Brocade Silk Saree',
          selectedColor: 'Crimson Red',
          selectedSize: 'Free Size',
          quantity: 1,
          unitPrice: 220.00,
          subtotal: 220.00
        }
      ],
      shipment: { weightKg: 1.0 }
    },
    {
      orderNumber: `CSP-BULK-${Date.now().toString().slice(-4)}-02`,
      totalAmount: 350.00,
      customerDetails: {
        name: 'Ahmad Faiz',
        phone: '0198765432',
        email: 'faiz@example.com'
      },
      shippingAddress: {
        address: 'Lot 45 Jalan Bukit Bintang',
        city: 'Kuala Lumpur',
        state: 'WP Kuala Lumpur',
        postcode: '55100',
        country: 'Malaysia'
      },
      items: [
        {
          productName: 'Men Traditional Silk Kurta Set',
          selectedColor: 'Gold Ivory',
          selectedSize: 'XL',
          quantity: 2,
          unitPrice: 175.00,
          subtotal: 350.00
        }
      ],
      shipment: { weightKg: 1.5 }
    }
  ];

  const payload = await posOrderService.buildBulkOrderPayload(sampleOrders, {
    parcel_notes: 'Chennai Silk Palace Bulk Order Dispatch'
  });

  console.log('📋 Generated Pos Malaysia Bulk Payload:');
  console.log(JSON.stringify(payload, null, 2));

  console.log('\n====================================================');
  if (process.argv.includes('--send')) {
    console.log('🚀 Sending Bulk payload to Pos Malaysia Stage API (with OAuth Token)...');
    try {
      const response = await posClient.post(
        '/api/order/v2.1/bulk-create',
        payload
      );
      console.log('✅ Response from Pos Malaysia:', JSON.stringify(response, null, 2));
    } catch (err) {
      console.error('❌ Failed to bulk create orders:', err.message);
      if (err.response) console.error('Details:', JSON.stringify(err.response, null, 2));
    }
  } else {
    console.log('💡 Tip: Run with "--send" flag to send this payload to Pos Malaysia Stage:');
    console.log('   node scripts/testPosBulkCreateOrder.js --send');
  }
  console.log('====================================================');
}

runTest().catch(console.error);
