const https = require('https');
const { URL } = require('url');
const authService = require('./posMalaysiaAuthService');

/**
 * Pos Malaysia Authenticated API Client
 * 
 * Automatically attaches OAuth Bearer token to all outgoing requests.
 * Handles automatic retry once on 401 token expiration.
 */
class PosMalaysiaClient {
  /**
   * Internal HTTPS request dispatcher
   */
  _request(method, endpoint, body = null, retryOn401 = true) {
    return new Promise(async (resolve, reject) => {
      try {
        const token = await authService.getAccessToken();
        const baseUrl = authService.getBaseUrl();
        const fullUrl = new URL(endpoint.startsWith('http') ? endpoint : `${baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`);

        const payloadString = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;

        const timeoutMs = Number(process.env.POS_MALAYSIA_API_TIMEOUT_MS) || 30000;
        const options = {
          hostname: fullUrl.hostname,
          port: fullUrl.port || 443,
          path: fullUrl.pathname + fullUrl.search,
          method: method.toUpperCase(),
          family: 4, // Force IPv4 to prevent IPv6 stalls on cloud hosts
          headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 (compatible; SendParcelProClient/2.1)'
          },
          timeout: timeoutMs
        };

        if (payloadString) {
          options.headers['Content-Type'] = 'application/json';
          options.headers['Content-Length'] = Buffer.byteLength(payloadString);
        }

        if (endpoint.includes('/api/order/v2.1/create') || endpoint.includes('/api/pickup/create')) {
          console.log(`\n🌐 [Pos Malaysia Client] Dispatching ${method.toUpperCase()} ${fullUrl.href}`);
        }

        const req = https.request(options, (res) => {
          let responseBody = '';
          res.on('data', chunk => {
            responseBody += chunk;
          });

          res.on('end', async () => {
            let parsedJson = null;
            try {
              parsedJson = JSON.parse(responseBody);
            } catch {
              parsedJson = null;
            }

            // Handle token expiration / 401 retry
            if (res.statusCode === 401 && retryOn401) {
              console.warn('[Pos Malaysia Client] Received 401 Unauthorized. Clearing cached token and retrying once...');
              authService.clearTokenCache();
              try {
                const retryResult = await this._request(method, endpoint, body, false);
                return resolve(retryResult);
              } catch (retryErr) {
                return reject(retryErr);
              }
            }

            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve({
                statusCode: res.statusCode,
                data: parsedJson !== null ? parsedJson : responseBody
              });
            } else {
              const errorMsg =
                (parsedJson && (parsedJson.message || parsedJson.error_description || parsedJson.error)) ||
                `Pos Malaysia API Error (HTTP ${res.statusCode}): ${responseBody || res.statusMessage}`;
              const err = new Error(errorMsg);
              err.statusCode = res.statusCode;
              err.response = parsedJson || responseBody;
              reject(err);
            }
          });
        });

        req.on('timeout', () => {
          req.destroy();
          reject(new Error(`Pos Malaysia request to ${endpoint} timed out (${Math.round(timeoutMs / 1000)}s)`));
        });

        req.on('error', (err) => {
          reject(new Error(`Pos Malaysia network error on ${endpoint}: ${err.message}`));
        });

        if (payloadString) {
          req.write(payloadString);
        }
        req.end();
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * HTTP GET request
   */
  async get(endpoint, queryParams = {}) {
    let url = endpoint;
    const queryEntries = Object.entries(queryParams).filter(([_, v]) => v !== undefined && v !== null && v !== '');
    if (queryEntries.length > 0) {
      const searchParams = new URLSearchParams(queryEntries);
      url += (url.includes('?') ? '&' : '?') + searchParams.toString();
    }
    const res = await this._request('GET', url);
    return res.data;
  }

  /**
   * HTTP POST request
   */
  async post(endpoint, body = {}) {
    const res = await this._request('POST', endpoint, body);
    return res.data;
  }

  /**
   * HTTP PUT request
   */
  async put(endpoint, body = {}) {
    const res = await this._request('PUT', endpoint, body);
    return res.data;
  }
}

module.exports = new PosMalaysiaClient();
