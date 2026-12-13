require('dotenv').config();
const authService = require('../services/courier/posMalaysiaAuthService');

async function runTest() {
  console.log('====================================================');
  console.log('🔍 Testing Pos Malaysia OAuth2 Authentication');
  console.log('====================================================');

  const env = authService.getEnvironment();
  const baseUrl = authService.getBaseUrl();
  const isConfigured = authService.isConfigured();

  console.log(`Environment : ${env.toUpperCase()}`);
  console.log(`Base URL    : ${baseUrl}`);
  console.log(`Configured  : ${isConfigured ? 'YES (Credentials found in .env)' : 'NO (Missing client_id or client_secret)'}`);

  if (!isConfigured) {
    console.log('\n❌ Please ensure you have set the following in your .env file:');
    console.log('POS_MALAYSIA_ENV=stage');
    console.log('POS_MALAYSIA_STAGE_CLIENT_ID=your_client_id_here');
    console.log('POS_MALAYSIA_STAGE_CLIENT_SECRET=your_client_secret_here');
    process.exit(1);
  }

  console.log('\n🚀 Sending request to /oauth2/token ...');
  const result = await authService.testAuth();

  if (result.success) {
    console.log('\n✅ SUCCESS! Authentication verified.');
    console.log(`Token Preview : ${result.maskedToken}`);
    console.log(`Valid for     : ~${result.expiresInMinutes} minutes`);
    console.log(`Message       : ${result.message}`);
  } else {
    console.log('\n❌ AUTHENTICATION FAILED');
    console.log(`Status Code   : ${result.statusCode}`);
    console.log(`Error Details : ${result.error || result.message}`);
  }
  console.log('====================================================');
}

runTest().catch(err => {
  console.error('Fatal error during test:', err);
  process.exit(1);
});
