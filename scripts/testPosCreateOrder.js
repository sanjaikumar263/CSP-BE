require('dotenv').config();
const posOrderService = require('../services/courier/posMalaysiaOrderService');
const posAuthService = require('../services/courier/posMalaysiaAuthService');

async function runTest() {
  console.log('====================================================');
  console.log('📦 Pos Malaysia v2.1 Create Order Payload Tester');
  console.log('====================================================');

  const env = posAuthService.getEnvironment();
  const baseUrl = posAuthService.getBaseUrl();
  console.log(`Environment : ${env.toUpperCase()}`);
  console.log(`Endpoint    : ${baseUrl}/api/order/v2.1/create`);
  console.log(`Account No  : ${process.env.POS_MALAYSIA_ACCOUNT_NUMBER || 'NOT SET (Add POS_MALAYSIA_ACCOUNT_NUMBER to .env)'}\n`);

  // Sample order mock
  const sampleOrder = {
    orderNumber: `CSP-TEST-${Date.now().toString().slice(-5)}`,
    totalAmount: 180.00,
    customerDetails: {
      name: 'Priya Raman',
      phone: '0123456789',
      email: 'priya.raman@example.com'
    },
    shippingAddress: {
      address: 'No.5 Jalan P16 1/2, Presint 16',
      city: 'Putrajaya',
      state: 'WP Putrajaya',
      postcode: '62250',
      country: 'Malaysia',
      notes: 'Please leave at door if not home'
    },
    items: [
      {
        productName: 'Kanchipuram Pure Silk Saree',
        selectedColor: 'Royal Blue',
        selectedSize: 'Free Size',
        quantity: 1,
        unitPrice: 180.00,
        subtotal: 180.00
      }
    ],
    shipment: {
      weightKg: 1.2
    }
  };

  const payload = await posOrderService.buildOrderPayload(sampleOrder, {
    parcel_notes: 'Fragile: Traditional Silk Saree'
  });

  console.log('📋 Generated Pos Malaysia Payload:');
  console.log(JSON.stringify(payload, null, 2));

  console.log('\n====================================================');
  if (process.argv.includes('--send')) {
    console.log('🚀 Sending payload to Pos Malaysia Stage API...');
    try {
      const response = await require('../services/courier/posMalaysiaClient').post(
        '/api/order/v2.1/create',
        payload
      );
      console.log('✅ Response from Pos Malaysia:', JSON.stringify(response, null, 2));
    } catch (err) {
      console.error('❌ Failed to create order:', err.message);
      if (err.response) console.error('Details:', JSON.stringify(err.response, null, 2));
    }
  } else {
    console.log('💡 Tip: Run with "--send" flag to send this payload to Pos Malaysia Stage:');
    console.log('   node scripts/testPosCreateOrder.js --send');
  }
  console.log('====================================================');
}

runTest().catch(console.error);
