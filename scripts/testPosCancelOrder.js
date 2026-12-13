require('dotenv').config();
const posOrderService = require('../services/courier/posMalaysiaOrderService');
const posAuthService = require('../services/courier/posMalaysiaAuthService');

async function runTest() {
  console.log('====================================================');
  console.log('❌ Pos Malaysia v2.1 Cancel Order API Tester');
  console.log('====================================================');

  const env = posAuthService.getEnvironment();
  const baseUrl = posAuthService.getBaseUrl();
  const accountNo = process.env.POS_MALAYSIA_ACCOUNT_NUMBER;

  console.log(`Environment : ${env.toUpperCase()}`);
  console.log(`Endpoint    : ${baseUrl}/api/order/v2.1/cancel`);
  console.log(`Account No  : ${accountNo || 'NOT SET in .env'}\n`);

  // Allow tracking number from CLI argument or default sample
  const trackingNumber = process.argv[2] || 'ERD237825298MY';

  console.log(`🎯 Target Tracking Number: ${trackingNumber}`);

  const payload = {
    tracking_number: trackingNumber,
    account_number: accountNo || '{{accountNumber}}'
  };

  console.log('\n📋 Request Payload:');
  console.log(JSON.stringify(payload, null, 2));

  if (!accountNo) {
    console.log('\n⚠️ Please set POS_MALAYSIA_ACCOUNT_NUMBER in your .env to send live cancel requests.');
    process.exit(1);
  }

  console.log('\n🚀 Sending Cancellation Request to Pos Malaysia Stage API...');
  try {
    const result = await posOrderService.cancelPosOrder(trackingNumber);
    console.log('✅ Cancellation Response:', JSON.stringify(result.rawResponse, null, 2));
    console.log(`\n🎉 Consignment ${trackingNumber} successfully cancelled!`);
  } catch (err) {
    console.error('❌ Failed to cancel consignment:', err.message);
    if (err.response) {
      console.error('Details:', JSON.stringify(err.response, null, 2));
    }
  }

  console.log('====================================================');
}

runTest().catch(console.error);
