const https = require('https');
const { URL } = require('url');

/**
 * Pos Malaysia OAuth 2.0 Authentication Service
 * 
 * Handles client_credentials grant type, in-memory token caching with automated refresh,
 * and environment switching (Stage vs Production).
 */
class PosMalaysiaAuthService {
  constructor() {
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
    this.inflightTokenPromise = null;
  }

  /**
   * Determine current active environment ('stage' or 'production')
   */
  getEnvironment() {
    const env = (process.env.POS_MALAYSIA_ENV || process.env.COURIER_ENV || 'stage').toLowerCase();
    return env === 'production' || env === 'prod' ? 'production' : 'stage';
  }

  /**
   * Get Base URL according to active environment
   */
  getBaseUrl() {
    const isProd = this.getEnvironment() === 'production';
    if (isProd) {
      return (
        process.env.POS_MALAYSIA_PROD_BASE_URL ||
        process.env.COURIER_PROD_BASE_URL ||
        'https://posapi.pos.com.my'
      ).replace(/\/+$/, '');
    }
    return (
      process.env.POS_MALAYSIA_STAGE_BASE_URL ||
      process.env.COURIER_STAGE_BASE_URL ||
      'https://api-dev.pos.com.my'
    ).replace(/\/+$/, '');
  }

  /**
   * Get Client ID based on active environment
   */
  getClientId() {
    const isProd = this.getEnvironment() === 'production';
    if (isProd) {
      return (
        process.env.POS_MALAYSIA_PROD_CLIENT_ID ||
        process.env.COURIER_PROD_CLIENT_ID ||
        process.env.POS_MALAYSIA_CLIENT_ID ||
        process.env.COURIER_CLIENT_ID ||
        ''
      ).trim();
    }
    return (
      process.env.POS_MALAYSIA_STAGE_CLIENT_ID ||
      process.env.COURIER_STAGE_CLIENT_ID ||
      process.env.POS_MALAYSIA_CLIENT_ID ||
      process.env.COURIER_CLIENT_ID ||
      ''
    ).trim();
  }

  /**
   * Get Client Secret based on active environment
   */
  getClientSecret() {
    const isProd = this.getEnvironment() === 'production';
    if (isProd) {
      return (
        process.env.POS_MALAYSIA_PROD_CLIENT_SECRET ||
        process.env.COURIER_PROD_CLIENT_SECRET ||
        process.env.POS_MALAYSIA_CLIENT_SECRET ||
        process.env.COURIER_CLIENT_SECRET ||
        ''
      ).trim();
    }
    return (
      process.env.POS_MALAYSIA_STAGE_CLIENT_SECRET ||
      process.env.COURIER_STAGE_CLIENT_SECRET ||
      process.env.POS_MALAYSIA_CLIENT_SECRET ||
      process.env.COURIER_CLIENT_SECRET ||
      ''
    ).trim();
  }

  /**
   * Check if credentials are configured in .env
   */
  isConfigured() {
    return Boolean(this.getClientId() && this.getClientSecret());
  }

  /**
   * Clear the in-memory cached token (useful on 401 Unauthorized retry)
   */
  clearTokenCache() {
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
  }

  /**
   * Make an HTTPS POST request with urlencoded body (Node native compatible)
   */
  _postFormUrlEncoded(urlString, params) {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(urlString);
      const postData = new URLSearchParams(params).toString();

      const timeoutMs = Number(process.env.POS_MALAYSIA_OAUTH_TIMEOUT_MS) || 30000;
      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || 443,
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'POST',
        family: 4, // Force IPv4 to avoid IPv6 connection hangs on cloud containers (Render)
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
          'Accept': 'application/json',
          'Connection': 'close',
          'User-Agent': 'Mozilla/5.0 (compatible; SendParcelProClient/2.1)'
        },
        timeout: timeoutMs
      };

      const req = https.request(options, (res) => {
        let responseBody = '';
        res.on('data', chunk => {
          responseBody += chunk;
        });

        res.on('end', () => {
          let parsedJson = null;
          try {
            parsedJson = JSON.parse(responseBody);
          } catch {
            parsedJson = null;
          }

          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({
              statusCode: res.statusCode,
              data: parsedJson || responseBody
            });
          } else {
            const errorMsg =
              (parsedJson && (parsedJson.message || parsedJson.error_description || parsedJson.error)) ||
              `HTTP Error ${res.statusCode}: ${responseBody || res.statusMessage}`;
            const err = new Error(errorMsg);
            err.statusCode = res.statusCode;
            err.response = parsedJson || responseBody;
            reject(err);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        const timeoutErr = new Error(
          `Pos Malaysia OAuth request to ${parsedUrl.hostname} timed out (${Math.round(timeoutMs / 1000)}s)`
        );
        timeoutErr.isTimeout = true;
        reject(timeoutErr);
      });

      req.on('error', (err) => {
        reject(new Error(`Pos Malaysia network error: ${err.message}`));
      });

      req.write(postData);
      req.end();
    });
  }

  /**
   * Get a valid OAuth Access Token
   * Checks memory cache first. If missing or expiring within 5 minutes, fetches a new one.
   */
  async getAccessToken(forceRefresh = false) {
    const now = Date.now();
    const safetyWindowMs = 5 * 60 * 1000; // 5 minutes safety margin

    // Return cached token if still valid
    if (!forceRefresh && this.cachedToken && this.tokenExpiresAt > now + safetyWindowMs) {
      return this.cachedToken;
    }

    // Share in-flight OAuth handshake across concurrent requests on cold start
    if (!forceRefresh && this.inflightTokenPromise) {
      return this.inflightTokenPromise;
    }

    const clientId = this.getClientId();
    const clientSecret = this.getClientSecret();
    const environment = this.getEnvironment();
    const baseUrl = this.getBaseUrl();
    const tokenUrl = `${baseUrl}/oauth2/token`;

    if (!clientId || !clientSecret) {
      throw new Error(
        `Pos Malaysia (${environment.toUpperCase()}) credentials missing. Please set POS_MALAYSIA_STAGE_CLIENT_ID and POS_MALAYSIA_STAGE_CLIENT_SECRET (or POS_MALAYSIA_CLIENT_ID/SECRET) in your .env file.`
      );
    }

    console.log(`[Pos Malaysia] Requesting OAuth access token from ${tokenUrl} (${environment} mode)...`);

    this.inflightTokenPromise = (async () => {
      try {
        let response;
        try {
          response = await this._postFormUrlEncoded(tokenUrl, {
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret
          });
        } catch (firstErr) {
          if (firstErr.isTimeout || /ECONNRESET|ETIMEDOUT|socket hang up/i.test(firstErr.message)) {
            console.warn(`[Pos Malaysia] First OAuth attempt failed (${firstErr.message}). Retrying once...`);
            response = await this._postFormUrlEncoded(tokenUrl, {
              grant_type: 'client_credentials',
              client_id: clientId,
              client_secret: clientSecret
            });
          } else {
            throw firstErr;
          }
        }

        const data = response.data;
        const accessToken = data.access_token || data.token;
        const expiresInSeconds = Number(data.expires_in) || 86400; // default 24h

        if (!accessToken) {
          throw new Error('OAuth endpoint returned 200 OK, but access_token is missing in response body.');
        }

        // Cache token
        this.cachedToken = accessToken;
        this.tokenExpiresAt = Date.now() + (expiresInSeconds * 1000);

        console.log(`[Pos Malaysia] Access token acquired successfully. Valid for ~${Math.round(expiresInSeconds / 60)} minutes.`);
        return this.cachedToken;
      } catch (err) {
        this.clearTokenCache();
        console.error(`[Pos Malaysia] OAuth Token Generation Failed (${tokenUrl}):`, err.message);
        throw err;
      } finally {
        this.inflightTokenPromise = null;
      }
    })();

    return this.inflightTokenPromise;
  }

  /**
   * Safe authentication test method (does NOT expose secrets or full token)
   */
  async testAuth() {
    const environment = this.getEnvironment();
    const baseUrl = this.getBaseUrl();
    const clientId = this.getClientId();

    if (!this.isConfigured()) {
      return {
        success: false,
        environment,
        baseUrl,
        configured: false,
        message: 'Client ID or Client Secret is not set in .env.'
      };
    }

    try {
      const token = await this.getAccessToken(true); // force fresh request
      const maskedToken = token.length > 10 ? `${token.slice(0, 6)}...${token.slice(-4)}` : '***';
      const expiresInMinutes = Math.max(0, Math.round((this.tokenExpiresAt - Date.now()) / 60000));

      return {
        success: true,
        environment,
        baseUrl,
        configured: true,
        tokenAcquired: true,
        maskedToken,
        expiresInMinutes,
        message: `Successfully authenticated with Pos Malaysia ${environment.toUpperCase()} OAuth2 API!`
      };
    } catch (err) {
      return {
        success: false,
        environment,
        baseUrl,
        configured: true,
        tokenAcquired: false,
        error: err.message,
        statusCode: err.statusCode || 500,
        message: `Failed to authenticate with Pos Malaysia: ${err.message}`
      };
    }
  }
}

module.exports = new PosMalaysiaAuthService();
