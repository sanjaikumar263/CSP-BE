const fs = require('fs');
const path = require('path');

console.log('====================================================');
console.log('🔗 Binding Pos Malaysia v2.1 APIs into Frontend (FE)');
console.log('====================================================');

const feDir = path.resolve(__dirname, '../../Clothing Shop FE');

if (!fs.existsSync(feDir)) {
  console.error(`❌ Frontend directory not found at: ${feDir}`);
  process.exit(1);
}

// -----------------------------------------------------------------------------
// 1. Update sendParcelService.js
// -----------------------------------------------------------------------------
const sendParcelPath = path.join(feDir, 'src/services/sendParcelService.js');
if (fs.existsSync(sendParcelPath)) {
  let content = fs.readFileSync(sendParcelPath, 'utf8');

  if (!content.includes('testBackendAuth')) {
    const liveMethods = `
  // =========================================================================
  // Live Pos Malaysia v2.1 Backend API Methods (Connected to /api/admin/courier)
  // =========================================================================

  /**
   * Helper to execute authenticated courier API requests to backend
   */
  async _authFetch(endpoint, method = 'GET', body = null, token = null) {
    const authToken = token || localStorage.getItem('token') || '';
    const headers = {
      'Content-Type': 'application/json',
      ...(authToken ? { 'Authorization': \`Bearer \${authToken}\` } : {})
    };

    const options = { method, headers };
    if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      options.body = JSON.stringify(body);
    }

    const res = await fetch(\`\${API_BASE_URL}\${endpoint}\`, options);
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const err = new Error(data.message || \`API Error \${res.status}: \${res.statusText}\`);
      err.status = res.status;
      err.details = data;
      throw err;
    }

    return data;
  }

  /**
   * Test OAuth 2.0 token generation with Pos Malaysia Stage/Prod via Backend
   */
  async testBackendAuth(token = null) {
    return await this._authFetch('/admin/courier/test-auth', 'GET', null, token);
  }

  /**
   * Get active Courier Integration Status & Environment from Backend
   */
  async getCourierStatus(token = null) {
    return await this._authFetch('/admin/courier/status', 'GET', null, token);
  }

  /**
   * Create Pos Malaysia v2.1 Consignment for an Order
   */
  async createPosShipment(orderId, options = {}, token = null) {
    return await this._authFetch(\`/admin/courier/orders/\${orderId}/create-shipment\`, 'POST', options, token);
  }

  /**
   * Preview Pos Malaysia v2.1 payload for an order without sending
   */
  async previewOrderPayload(orderId, options = {}, token = null) {
    return await this._authFetch(\`/admin/courier/orders/\${orderId}/preview-payload\`, 'POST', options, token);
  }

  /**
   * Create Bulk Consignments for Multiple Orders via POST /api/order/v2.1/bulk-create
   */
  async createBulkPosShipments(orderIds = [], options = {}, token = null) {
    return await this._authFetch('/admin/courier/bulk/create-shipments', 'POST', { orderIds, ...options }, token);
  }

  /**
   * Preview Bulk Orders payload without sending
   */
  async previewBulkOrdersPayload(orderIds = [], options = {}, token = null) {
    return await this._authFetch('/admin/courier/bulk/preview-payload', 'POST', { orderIds, ...options }, token);
  }

  /**
   * Get consignment label URL (PDF / JPEG)
   */
  async getConsignmentLabel(orderId, token = null) {
    return await this._authFetch(\`/admin/courier/orders/\${orderId}/label\`, 'GET', null, token);
  }

  /**
   * Get live tracking events for an order
   */
  async getShipmentTracking(orderId, token = null) {
    return await this._authFetch(\`/admin/courier/orders/\${orderId}/tracking\`, 'GET', null, token);
  }

  /**
   * Cancel Pos Malaysia consignment for an order
   */
  async cancelPosShipment(orderId, reason = '', token = null) {
    return await this._authFetch(\`/admin/courier/orders/\${orderId}/cancel-shipment\`, 'POST', { reason }, token);
  }
`;

    // Insert before closing class brace
    const lastBraceIdx = content.lastIndexOf('}');
    if (lastBraceIdx !== -1) {
      content = content.slice(0, lastBraceIdx) + liveMethods + content.slice(lastBraceIdx);
      fs.writeFileSync(sendParcelPath, content, 'utf8');
      console.log('✅ Updated sendParcelService.js with live backend courier API methods.');
    }
  } else {
    console.log('ℹ️ sendParcelService.js already contains backend courier methods.');
  }
}

// -----------------------------------------------------------------------------
// 2. Update SendParcelManagementPage.jsx (Live OAuth Test)
// -----------------------------------------------------------------------------
const sendParcelPagePath = path.join(feDir, 'src/pages/SendParcelManagementPage.jsx');
if (fs.existsSync(sendParcelPagePath)) {
  let content = fs.readFileSync(sendParcelPagePath, 'utf8');

  // Replace dummy setTimeout test with real backend test
  if (content.includes('const handleTestApiConnection = () => {')) {
    const oldMethodRegex = /const handleTestApiConnection = \(\) => {[\s\S]*?setTimeout\(\(\) => {[\s\S]*?}, 1200\);\s*};/;
    const newMethod = `const handleTestApiConnection = async () => {
    setTestingApi(true);
    setApiTestResult(null);

    try {
      const token = localStorage.getItem('token') || '';
      const result = await sendParcelService.testBackendAuth(token);
      setApiTestResult({
        success: result.success,
        message: result.message || \`Successfully authenticated with Pos Malaysia \${result.environment?.toUpperCase()} Gateway.\`
      });
    } catch (err) {
      setApiTestResult({
        success: false,
        message: err.message || 'Failed to authenticate with Pos Malaysia. Please verify credentials in backend .env.'
      });
    } finally {
      setTestingApi(false);
    }
  };`;

    if (oldMethodRegex.test(content)) {
      content = content.replace(oldMethodRegex, newMethod);
      fs.writeFileSync(sendParcelPagePath, content, 'utf8');
      console.log('✅ Updated SendParcelManagementPage.jsx with live OAuth test handler.');
    }
  }
}

// -----------------------------------------------------------------------------
// 3. Update AdminOrdersPage.jsx (1-Click & Bulk Dispatch UI)
// -----------------------------------------------------------------------------
const adminOrdersPagePath = path.join(feDir, 'src/pages/AdminOrdersPage.jsx');
if (fs.existsSync(adminOrdersPagePath)) {
  let content = fs.readFileSync(adminOrdersPagePath, 'utf8');

  // A. Ensure sendParcelService is imported
  if (!content.includes('sendParcelService')) {
    content = content.replace(
      "import { API_BASE_URL } from '../config';",
      "import { API_BASE_URL } from '../config';\nimport { sendParcelService } from '../services/sendParcelService';"
    );
  }

  // B. Add state for bulk selection if not present
  if (!content.includes('selectedOrderIds')) {
    content = content.replace(
      "const [actionLoading, setActionLoading] = useState(false);",
      "const [actionLoading, setActionLoading] = useState(false);\n  const [selectedOrderIds, setSelectedOrderIds] = useState([]);\n  const [bulkLoading, setBulkLoading] = useState(false);"
    );
  }

  // C. Add dispatch handlers if not present
  if (!content.includes('handleCreatePosMalaysiaShipment')) {
    const handlers = `
  // 1-Click Automated Pos Malaysia v2.1 Consignment Creation
  const handleCreatePosMalaysiaShipment = async () => {
    if (!selectedOrder) return;
    setActionLoading(true);
    try {
      const res = await sendParcelService.createPosShipment(
        selectedOrder._id,
        {
          service_level: shipmentForm.serviceName,
          autoUpdateStatusToShipped: true
        },
        token
      );

      showNotification(\`Pos Malaysia consignment created! Tracking: \${res.trackingNumber}\`);
      await fetchOrders();
      setSelectedOrder(prev => ({
        ...prev,
        orderStatus: 'Shipped',
        shipment: {
          ...prev.shipment,
          trackingNumber: res.trackingNumber,
          trackingUrl: res.trackingUrl,
          consignmentPdf: res.consignmentPdf,
          routingCode: res.routingCode
        }
      }));
    } catch (err) {
      showNotification(err.message || 'Failed to create Pos Malaysia shipment', true);
    } finally {
      setActionLoading(false);
    }
  };

  // Bulk Ship Selected Orders with Pos Malaysia v2.1
  const handleBulkShipPosMalaysia = async () => {
    if (selectedOrderIds.length === 0) return;
    if (!window.confirm(\`Create Pos Malaysia consignments for \${selectedOrderIds.length} selected orders?\`)) return;

    setBulkLoading(true);
    try {
      const res = await sendParcelService.createBulkPosShipments(selectedOrderIds, {}, token);
      showNotification(\`Bulk Consignments complete: \${res.successCount} of \${res.totalOrders} orders shipped!\`);
      setSelectedOrderIds([]);
      await fetchOrders();
    } catch (err) {
      showNotification(err.message || 'Failed to process bulk shipments', true);
    } finally {
      setBulkLoading(false);
    }
  };
`;
    content = content.replace(
      "const handleUpdateShipment = async (e) => {",
      `${handlers}\n  const handleUpdateShipment = async (e) => {`
    );
  }

  // D. Add Pos Malaysia Dispatch Card & PDF Download into Modal Shipment Tab
  if (!content.includes('handleCreatePosMalaysiaShipment') || !content.includes('pos-auto-dispatch-box')) {
    const modalTarget = '<div className="shipment-manage-card">\n                    <h3>Pos Malaysia / SendParcel PRO Consignment</h3>';
    const modalReplacement = `<div className="shipment-manage-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
                      <h3 style={{ margin: 0 }}>Pos Malaysia / SendParcel PRO Consignment</h3>
                      {selectedOrder.shipment?.consignmentPdf && (
                        <a
                          href={selectedOrder.shipment.consignmentPdf}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            padding: '8px 16px',
                            backgroundColor: '#16a34a',
                            color: '#fff',
                            borderRadius: '6px',
                            textDecoration: 'none',
                            fontWeight: 'bold',
                            fontSize: '13px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          📄 Download Shipping Label (PDF)
                        </a>
                      )}
                    </div>

                    {/* Automated Pos Malaysia v2.1 Dispatch Box */}
                    <div className="pos-auto-dispatch-box" style={{
                      backgroundColor: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: '8px',
                      padding: '16px',
                      marginBottom: '20px'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
                        <div>
                          <strong style={{ color: '#1e40af', fontSize: '15px' }}>⚡ Automated Pos Malaysia v2.1 Dispatch</strong>
                          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#3b82f6' }}>
                            Automatically register this order with Pos Malaysia, generate the tracking number, routing code, and consignment label.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleCreatePosMalaysiaShipment}
                          disabled={actionLoading}
                          style={{
                            padding: '10px 20px',
                            backgroundColor: '#0A305D',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '6px',
                            fontWeight: 'bold',
                            cursor: 'pointer',
                            fontSize: '13px',
                            boxShadow: '0 2px 6px rgba(10,48,93,0.2)'
                          }}
                        >
                          {actionLoading ? 'Connecting to Pos Malaysia...' : '🚀 Generate Consignment (API v2.1)'}
                        </button>
                      </div>

                      {selectedOrder.shipment?.trackingNumber && (
                        <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px dashed #bfdbfe', display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontSize: '13px', color: '#1e3a8a' }}>
                            Active Tracking: <strong>{selectedOrder.shipment.trackingNumber}</strong>
                          </span>
                          {selectedOrder.shipment?.routingCode && (
                            <span style={{ fontSize: '12px', backgroundColor: '#dbeafe', color: '#1e40af', padding: '2px 8px', borderRadius: '4px' }}>
                              Routing: {selectedOrder.shipment.routingCode}
                            </span>
                          )}
                          {selectedOrder.shipment?.trackingUrl && (
                            <a
                              href={selectedOrder.shipment.trackingUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: '13px', color: '#2563eb', textDecoration: 'underline' }}
                            >
                              Open Pos Laju Tracking ↗
                            </a>
                          )}
                        </div>
                      )}
                    </div>`;

    if (content.includes(modalTarget)) {
      content = content.replace(modalTarget, modalReplacement);
    }
  }

  // E. Add Bulk Action Toolbar above table
  if (!content.includes('handleBulkShipPosMalaysia') || !content.includes('bulk-pos-toolbar')) {
    const tableTarget = '{/* Orders Table */}';
    const tableReplacement = `{/* Orders Table */}
        {selectedOrderIds.length > 0 && (
          <div className="bulk-pos-toolbar" style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: '#0A305D',
            color: '#fff',
            padding: '12px 20px',
            borderRadius: '8px',
            marginBottom: '16px',
            boxShadow: '0 4px 12px rgba(10,48,93,0.15)'
          }}>
            <span style={{ fontSize: '14px' }}>
              Selected: <strong>{selectedOrderIds.length}</strong> orders for bulk shipment
            </span>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setSelectedOrderIds([])}
                style={{
                  padding: '8px 14px',
                  backgroundColor: 'transparent',
                  color: '#cbd5e1',
                  border: '1px solid #475569',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontSize: '13px'
                }}
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleBulkShipPosMalaysia}
                disabled={bulkLoading}
                style={{
                  padding: '8px 18px',
                  backgroundColor: '#f59e0b',
                  color: '#0f172a',
                  border: 'none',
                  borderRadius: '6px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  fontSize: '13px'
                }}
              >
                {bulkLoading ? 'Processing with Pos Malaysia...' : '📦 Bulk Ship Selected with Pos Malaysia (v2.1)'}
              </button>
            </div>
          </div>
        )}`;

    if (content.includes(tableTarget)) {
      content = content.replace(tableTarget, tableReplacement);
    }
  }

  // F. Add Table Checkboxes for Row Selection
  if (!content.includes('selectedOrderIds.length === orders.length')) {
    content = content.replace(
      '<th>Order Number</th>',
      '<th style={{ width: "36px", textAlign: "center" }}><input type="checkbox" checked={orders.length > 0 && selectedOrderIds.length === orders.length} onChange={(e) => { if (e.target.checked) setSelectedOrderIds(orders.map(o => o._id)); else setSelectedOrderIds([]); }} /></th>\n                    <th>Order Number</th>'
    );

    content = content.replace(
      '<tr key={order._id}>\n                        <td>\n                          <button\n                            type="button"\n                            className="order-link-btn"',
      '<tr key={order._id}>\n                        <td style={{ textAlign: "center" }}><input type="checkbox" checked={selectedOrderIds.includes(order._id)} onChange={(e) => { if (e.target.checked) setSelectedOrderIds(prev => [...prev, order._id]); else setSelectedOrderIds(prev => prev.filter(id => id !== order._id)); }} /></td>\n                        <td>\n                          <button\n                            type="button"\n                            className="order-link-btn"'
    );
  }

  fs.writeFileSync(adminOrdersPagePath, content, 'utf8');
  console.log('✅ Updated AdminOrdersPage.jsx with automated Pos Malaysia dispatch, PDF labels & bulk shipping.');
}

console.log('\n🎉 Done! All Frontend files have been successfully bound to the Pos Malaysia APIs.');
console.log('====================================================');
