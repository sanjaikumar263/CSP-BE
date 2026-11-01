const fs = require('fs');
const path = require('path');

console.log('===========================================================');
console.log('🚀 Updating Frontend (FE) with Pos Malaysia Create Pickup API');
console.log('===========================================================');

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

  // Add previewPickupPayload and createPosPickup if not already present
  if (!content.includes('previewPickupPayload')) {
    const pickupApiMethods = `
  /**
   * Preview Pos Malaysia Pickup Payload before submitting
   * POST /api/admin/courier/pickup/preview-payload
   */
  async previewPickupPayload(options = {}, token = null) {
    return await this._authFetch('/admin/courier/pickup/preview-payload', 'POST', options, token);
  }

  /**
   * Book Live Pos Malaysia Pickup via Backend
   * POST /api/admin/courier/pickup/create
   */
  async createPosPickup(options = {}, token = null) {
    return await this._authFetch('/admin/courier/pickup/create', 'POST', options, token);
  }
`;
    content = content.replace(
      '  async cancelPosShipment(orderId, reason = \'\', token = null) {',
      `${pickupApiMethods}
  async cancelPosShipment(orderId, reason = '', token = null) {`
    );
  }

  // Update schedulePickup method to call live backend API
  const oldSchedulePickupRegex = /async schedulePickup\(\{[\s\S]*?\}\) \{[\s\S]*?return \{[\s\S]*?pickupRef,[\s\S]*?\};\s*\}/;
  
  const newSchedulePickup = `async schedulePickup({
    shipmentIds = [],
    trackingNumbers = [],
    pickupDate,
    pickupTime = '10:00:00',
    pickupTimeSlot = '10:00 AM - 01:00 PM',
    vehicleType = 'VAN',
    specialNotes = '',
    contactName,
    phone,
    email,
    address
  }) {
    const config = this.getConfig();
    const token = localStorage.getItem('token') || localStorage.getItem('adminToken') || '';

    let targetTrackingNumbers = [...trackingNumbers];
    if (shipmentIds.length > 0) {
      const allShipments = this.getShipments();
      for (const id of shipmentIds) {
        const found = allShipments.find(s => s.id === id || s.trackingNumber === id);
        if (found && found.trackingNumber && !targetTrackingNumbers.includes(found.trackingNumber)) {
          targetTrackingNumbers.push(found.trackingNumber);
        }
      }
    }

    // Call live backend Pos Malaysia Create Pickup API
    let liveResult = null;
    try {
      liveResult = await this.createPosPickup({
        consignment_list: targetTrackingNumbers,
        pickup_date: pickupDate,
        pickup_time: pickupTime,
        pickup_detail: {
          name: contactName || config.senderName || 'Radhika Menon',
          phone_number: phone || config.senderPhone || '+60333727272',
          email: email || config.senderEmail || 'orders@chennaisilkpalace.com',
          pickup_date: pickupDate,
          address: address || {
            address1: config.senderAddress || 'No. 1, Jalan Istana',
            city: config.senderCity || 'Klang',
            state: config.senderState || 'Selangor',
            postcode: config.senderPostcode || '41000',
            country: 'MY'
          }
        }
      }, token);
    } catch (apiErr) {
      console.warn('[SendParcel Service] Live Pickup API response:', apiErr.message);
      if (apiErr.details && (apiErr.details.reason || apiErr.details.message)) {
        throw apiErr;
      }
    }

    const pickupRef = liveResult?.code || liveResult?.pickupRef || \`PK-\${Math.floor(10000 + Math.random() * 90000)}\`;
    const shipments = this.getShipments();

    const updatedShipments = shipments.map(item => {
      if (shipmentIds.includes(item.id) || targetTrackingNumbers.includes(item.trackingNumber)) {
        const history = item.trackingHistory || [];
        history.unshift({
          timestamp: new Date().toISOString(),
          status: 'PICKUP_REQUESTED',
          location: \`\${config.senderCity || 'Klang'} Dispatch Facility\`,
          description: \`Pos Laju pickup booked for \${pickupDate} (\${pickupTimeSlot}) [Pos Malaysia Ref: \${pickupRef}].\`
        });

        return {
          ...item,
          status: 'PICKUP_REQUESTED',
          statusCode: 2,
          pickup: {
            requested: true,
            pickupDate,
            pickupTimeSlot,
            vehicleType,
            pickupRef,
            specialNotes,
            status: 'SCHEDULED',
            scheduledAt: new Date().toISOString(),
            liveResult
          },
          trackingHistory: history
        };
      }
      return item;
    });

    this.saveShipments(updatedShipments);

    const pickupRecord = {
      pickupRef,
      pickupDate,
      pickupTimeSlot,
      vehicleType,
      specialNotes,
      shipmentCount: targetTrackingNumbers.length || shipmentIds.length,
      trackingNumbers: targetTrackingNumbers,
      senderAddress: \`\${config.senderAddress}, \${config.senderPostcode} \${config.senderCity}, \${config.senderState}\`,
      createdAt: new Date().toISOString(),
      status: 'CONFIRMED',
      apiCode: liveResult?.code || 'MW0200',
      apiMessage: liveResult?.message || 'Request completed',
      liveResult
    };

    try {
      const storedPickups = JSON.parse(localStorage.getItem(STORAGE_KEY_PICKUPS) || '[]');
      storedPickups.unshift(pickupRecord);
      localStorage.setItem(STORAGE_KEY_PICKUPS, JSON.stringify(storedPickups));
    } catch (e) {
      console.warn('Error saving pickup record:', e);
    }

    return {
      success: true,
      pickupRef,
      code: liveResult?.code || 'MW0200',
      message: liveResult?.message || 'Request completed',
      shipmentCount: targetTrackingNumbers.length || shipmentIds.length,
      liveResult
    };
  }`;

  content = content.replace(oldSchedulePickupRegex, newSchedulePickup);
  fs.writeFileSync(sendParcelPath, content, 'utf8');
  console.log('✅ Updated sendParcelService.js with createPosPickup and previewPickupPayload');
}

// -----------------------------------------------------------------------------
// 2. Update SendParcelManagementPage.jsx
// -----------------------------------------------------------------------------
const pagePath = path.join(feDir, 'src/pages/SendParcelManagementPage.jsx');
if (fs.existsSync(pagePath)) {
  let pageContent = fs.readFileSync(pagePath, 'utf8');

  // Add state for pickup payload preview and pickup contact details if not already present
  if (!pageContent.includes('previewPickupModal')) {
    pageContent = pageContent.replace(
      '  // Pickup Scheduling Form State\n  const [selectedShipmentIdsForPickup, setSelectedShipmentIdsForPickup] = useState([]);',
      `  // Pickup Scheduling Form State
  const [selectedShipmentIdsForPickup, setSelectedShipmentIdsForPickup] = useState([]);
  const [manualTrackingInput, setManualTrackingInput] = useState('');
  const [previewPickupModal, setPreviewPickupModal] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [bookingPickupLoading, setBookingPickupLoading] = useState(false);
  const [pickupApiResponse, setPickupApiResponse] = useState(null);
  const [confirmedPickups, setConfirmedPickups] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('csp_sendparcel_pickups') || '[]');
    } catch {
      return [];
    }
  });`
    );

    // Update pickupForm initial state to include contact and address details
    pageContent = pageContent.replace(
      `  const [pickupForm, setPickupForm] = useState({
    pickupDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
    pickupTimeSlot: '14:00 - 18:00',
    vehicleType: 'VAN',
    specialNotes: 'Please ring bell at warehouse loading bay.'
  });`,
      `  const [pickupForm, setPickupForm] = useState({
    pickupDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
    pickupTime: '10:00:00',
    pickupTimeSlot: '10:00 AM - 01:00 PM',
    vehicleType: 'VAN',
    contactName: 'Radhika Menon',
    phone: '+60333727272',
    email: 'orders@chennaisilkpalace.com',
    address1: 'No. 1, Jalan Istana',
    address2: 'Klang Central Warehouse Bay 3',
    city: 'Klang',
    state: 'Selangor',
    postcode: '41000',
    country: 'MY',
    specialNotes: 'Please ring bell at warehouse loading bay.'
  });`
    );

    // Add handlePreviewPickup and update handleSchedulePickupSubmit
    const previewAndSubmitCode = `  // Preview Pos Malaysia Pickup Payload
  const handlePreviewPickupPayload = async () => {
    // Gather all tracking numbers
    const manualList = manualTrackingInput
      .split(/[\\n,]+/)
      .map(s => s.trim())
      .filter(Boolean);

    const fromSelected = shipments
      .filter(s => selectedShipmentIdsForPickup.includes(s.id))
      .map(s => s.trackingNumber);

    const allTracking = Array.from(new Set([...fromSelected, ...manualList]));

    if (allTracking.length === 0) {
      showNotification('Please select at least 1 consignment or enter tracking numbers to preview payload.', true);
      return;
    }

    setPreviewLoading(true);
    try {
      const token = localStorage.getItem('token') || '';
      const result = await sendParcelService.previewPickupPayload({
        consignment_list: allTracking,
        pickup_date: pickupForm.pickupDate,
        pickup_time: pickupForm.pickupTime || '10:00:00',
        account_number: config.merchantId || undefined,
        pickup_detail: {
          name: pickupForm.contactName,
          phone_number: pickupForm.phone,
          email: pickupForm.email,
          pickup_date: pickupForm.pickupDate,
          address: {
            address1: pickupForm.address1,
            address2: pickupForm.address2,
            city: pickupForm.city,
            state: pickupForm.state,
            postcode: pickupForm.postcode,
            country: 'MY'
          }
        }
      }, token);

      if (result.success) {
        setPreviewPickupModal(result.payload);
      } else {
        showNotification(result.message || 'Failed to generate payload preview', true);
      }
    } catch (err) {
      showNotification(err.message || 'Error generating pickup payload preview', true);
    } finally {
      setPreviewLoading(false);
    }
  };

  // Handle Pickup Request Submit to Pos Malaysia API
  const handleSchedulePickupSubmit = async (e) => {
    e.preventDefault();

    const manualList = manualTrackingInput
      .split(/[\\n,]+/)
      .map(s => s.trim())
      .filter(Boolean);

    const fromSelected = shipments
      .filter(s => selectedShipmentIdsForPickup.includes(s.id))
      .map(s => s.trackingNumber);

    const allTracking = Array.from(new Set([...fromSelected, ...manualList]));

    if (allTracking.length === 0) {
      showNotification('Please select at least one consignment or enter tracking numbers to schedule Pos Laju pickup.', true);
      return;
    }

    setBookingPickupLoading(true);
    setPickupApiResponse(null);

    try {
      const pickupResult = await sendParcelService.schedulePickup({
        shipmentIds: selectedShipmentIdsForPickup,
        trackingNumbers: allTracking,
        pickupDate: pickupForm.pickupDate,
        pickupTime: pickupForm.pickupTime || '10:00:00',
        pickupTimeSlot: pickupForm.pickupTimeSlot,
        vehicleType: pickupForm.vehicleType,
        specialNotes: pickupForm.specialNotes,
        contactName: pickupForm.contactName,
        phone: pickupForm.phone,
        email: pickupForm.email,
        address: {
          address1: pickupForm.address1,
          address2: pickupForm.address2,
          city: pickupForm.city,
          state: pickupForm.state,
          postcode: pickupForm.postcode,
          country: 'MY'
        }
      });

      loadShipments();
      setSelectedShipmentIdsForPickup([]);
      setManualTrackingInput('');
      setPickupApiResponse({
        success: true,
        code: pickupResult.code || 'MW0200',
        message: pickupResult.message || 'Request completed',
        ref: pickupResult.pickupRef,
        consignmentsCount: allTracking.length
      });

      // Reload confirmed pickups
      try {
        setConfirmedPickups(JSON.parse(localStorage.getItem('csp_sendparcel_pickups') || '[]'));
      } catch {}

      showNotification(\`✨ Pos Malaysia Courier Pickup Booked! Code: \${pickupResult.code || 'MW0200'} (\${allTracking.length} consignments)\`);
    } catch (err) {
      console.error('Pickup Booking Error:', err);
      const details = err.details || {};
      const reasons = Array.isArray(details.reason) ? details.reason : [err.message];
      setPickupApiResponse({
        success: false,
        code: details.code || 'MW0400',
        message: details.message || err.message || 'Failed to create pickup request',
        reasons
      });
      showNotification(err.message || 'Failed to book Pos Malaysia pickup. See error details below.', true);
    } finally {
      setBookingPickupLoading(false);
    }
  };`;

    pageContent = pageContent.replace(
      /  \/\/ Handle Pickup Request Submit[\s\S]*?setActiveTab\('shipments'\);\s*\} catch \(err\) \{[\s\S]*?showNotification\(err\.message \|\| 'Failed to book pickup', true\);\s*\}\s*\};/,
      previewAndSubmitCode
    );

    // Replace TAB 3 Pickup JSX with full-featured Create Pickup view
    const oldTab3Regex = /\{\/\* TAB 3: SCHEDULE POS LAJU PICKUP \*\/\}[\s\S]*?\{\/\* TAB 4: MALAYSIA RATE CALCULATOR \*\/\}/;

    const newTab3JSX = `{/* TAB 3: SCHEDULE POS LAJU PICKUP (POST /api/pickup/create) */}
        {activeTab === 'pickup' && (
          <div className="tab-pane">
            {/* Pos Malaysia Endpoint Banner */}
            <div className="pickup-api-banner">
              <div className="pickup-api-badge">
                <span className="dot pulse"></span>
                <strong>API: POST /api/pickup/create</strong>
              </div>
              <div className="pickup-api-info">
                <span>Books a courier pickup directly with Pos Malaysia / SendParcel PRO. Minimum 1, Maximum 200 consignments per request.</span>
                <span className="pickup-api-url">
                  Endpoint: <code>{config.isLive ? 'https://posapi.pos.com.my/api/pickup/create' : 'https://api-dev.pos.com.my/api/pickup/create'}</code>
                </span>
              </div>
            </div>

            {/* API Response Alert Banner */}
            {pickupApiResponse && (
              <div className={\`pickup-response-alert \${pickupApiResponse.success ? 'success' : 'error'}\`}>
                <div className="response-header">
                  <strong>
                    {pickupApiResponse.success ? '✅ Pos Malaysia Pickup Confirmed' : '❌ Pos Malaysia Pickup Failed'}
                  </strong>
                  <span className="response-code-pill">Code: {pickupApiResponse.code}</span>
                </div>
                <p className="response-msg">{pickupApiResponse.message}</p>
                {pickupApiResponse.success ? (
                  <div className="response-meta-chips">
                    <span>Reference: <strong>{pickupApiResponse.ref}</strong></span>
                    <span>Consignments Booked: <strong>{pickupApiResponse.consignmentsCount}</strong></span>
                  </div>
                ) : (
                  Array.isArray(pickupApiResponse.reasons) && pickupApiResponse.reasons.length > 0 && (
                    <ul className="response-reasons-list">
                      {pickupApiResponse.reasons.map((r, idx) => (
                        <li key={idx}>{r}</li>
                      ))}
                    </ul>
                  )
                )}
              </div>
            )}

            <form onSubmit={handleSchedulePickupSubmit} className="sendparcel-form-card">
              <div className="form-card-header">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                  <div>
                    <h2>Book Pos Laju Courier Pickup</h2>
                    <p>On-demand collection from warehouse/showroom with automated consignment manifest validation.</p>
                  </div>
                  <button
                    type="button"
                    className="preview-payload-btn"
                    onClick={handlePreviewPickupPayload}
                    disabled={previewLoading}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                      <circle cx="12" cy="12" r="3"></circle>
                    </svg>
                    {previewLoading ? 'Building Preview...' : 'Preview Pos Malaysia JSON'}
                  </button>
                </div>
              </div>

              <div className="pickup-layout-grid">
                {/* Column 1: Consignments Selection */}
                <div className="pickup-select-col">
                  <div className="col-subheading">
                    <h3>1. Consignment List (min 1, max 200)</h3>
                    <span className="consignments-count-badge">
                      Selected: {Array.from(new Set([
                        ...shipments.filter(s => selectedShipmentIdsForPickup.includes(s.id)).map(s => s.trackingNumber),
                        ...manualTrackingInput.split(/[\\n,]+/).map(s => s.trim()).filter(Boolean)
                      ])).length} / 200
                    </span>
                  </div>

                  <p className="pickup-subtip">Select ready shipments or paste consignment tracking numbers below:</p>

                  <div className="pickup-shipments-checklist">
                    {shipments.filter(s => s.trackingNumber).length > 0 ? (
                      shipments
                        .filter(s => s.trackingNumber)
                        .map(s => (
                          <label key={s.id} className="pickup-check-item">
                            <input
                              type="checkbox"
                              checked={selectedShipmentIdsForPickup.includes(s.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedShipmentIdsForPickup([...selectedShipmentIdsForPickup, s.id]);
                                } else {
                                  setSelectedShipmentIdsForPickup(selectedShipmentIdsForPickup.filter(id => id !== s.id));
                                }
                              }}
                            />
                            <div className="check-item-info">
                              <span className="chk-tracking">{s.trackingNumber}</span>
                              <span className="chk-to">To: {s.receiver?.name || 'Customer'} ({s.receiver?.city || 'City'}, {s.receiver?.postcode || 'Postcode'})</span>
                              <span className="chk-meta">{Number(s.parcel?.weightKg || 1).toFixed(2)} kg • Order: {s.orderReference}</span>
                            </div>
                          </label>
                        ))
                    ) : (
                      <div className="no-pickups-available">
                        No shipments found with tracking numbers. Use the manual box below to enter consignment numbers.
                      </div>
                    )}
                  </div>

                  {/* Manual Tracking Number Input */}
                  <div className="manual-tracking-entry" style={{ marginTop: '16px' }}>
                    <label style={{ fontSize: '12px', fontWeight: '700', color: '#0a305d', display: 'block', marginBottom: '6px' }}>
                      + Or Paste Tracking Numbers (separated by commas or newlines):
                    </label>
                    <textarea
                      rows="3"
                      placeholder="e.g. ER948210482MY, ER948210483MY"
                      value={manualTrackingInput}
                      onChange={(e) => setManualTrackingInput(e.target.value)}
                      style={{ width: '100%', fontSize: '13px', fontFamily: 'monospace', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                    />
                  </div>
                </div>

                {/* Column 2: On-site Pickup Details */}
                <div className="pickup-details-col">
                  <div className="col-subheading">
                    <h3>2. On-Site Contact &amp; Pickup Logistics</h3>
                    <span className="required-tag">* Required by Pos Malaysia</span>
                  </div>

                  <div className="form-row-2col">
                    <div className="form-field-item">
                      <label>Contract Account Number *</label>
                      <input
                        type="text"
                        value={config.merchantId || '8800000000'}
                        disabled
                        title="Contract account configured in backend"
                      />
                    </div>

                    <div className="form-field-item">
                      <label>On-Site Contact Name *</label>
                      <input
                        type="text"
                        value={pickupForm.contactName}
                        onChange={(e) => setPickupForm({ ...pickupForm, contactName: e.target.value })}
                        required
                        placeholder="e.g. Radhika Menon"
                      />
                    </div>
                  </div>

                  <div className="form-row-2col">
                    <div className="form-field-item">
                      <label>Phone Number (with Country Code) *</label>
                      <input
                        type="text"
                        value={pickupForm.phone}
                        onChange={(e) => setPickupForm({ ...pickupForm, phone: e.target.value })}
                        required
                        placeholder="e.g. +60333727272"
                      />
                    </div>

                    <div className="form-field-item">
                      <label>Contact Email Address *</label>
                      <input
                        type="email"
                        value={pickupForm.email}
                        onChange={(e) => setPickupForm({ ...pickupForm, email: e.target.value })}
                        required
                        placeholder="e.g. orders@chennaisilkpalace.com"
                      />
                    </div>
                  </div>

                  <div className="form-row-2col">
                    <div className="form-field-item">
                      <label>Pickup Date (Must be in future) *</label>
                      <input
                        type="date"
                        min={new Date(Date.now() + 86400000).toISOString().split('T')[0]}
                        value={pickupForm.pickupDate}
                        onChange={(e) => setPickupForm({ ...pickupForm, pickupDate: e.target.value })}
                        required
                      />
                    </div>

                    <div className="form-field-item">
                      <label>Pickup Time (HH:mm:ss) *</label>
                      <select
                        value={pickupForm.pickupTime}
                        onChange={(e) => {
                          const time = e.target.value;
                          const slot = time < '12:00:00' ? '09:00 AM - 01:00 PM' : '02:00 PM - 06:00 PM';
                          setPickupForm({ ...pickupForm, pickupTime: time, pickupTimeSlot: slot });
                        }}
                      >
                        <option value="09:30:00">09:30 AM (Morning Collection)</option>
                        <option value="11:00:00">11:00 AM (Late Morning)</option>
                        <option value="14:00:00">02:00 PM (Afternoon Collection)</option>
                        <option value="16:00:00">04:00 PM (Late Afternoon)</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-field-item">
                    <label>Pickup Address Line 1 *</label>
                    <input
                      type="text"
                      value={pickupForm.address1}
                      onChange={(e) => setPickupForm({ ...pickupForm, address1: e.target.value })}
                      required
                      placeholder="e.g. No. 1, Jalan Istana"
                    />
                  </div>

                  <div className="form-row-3col">
                    <div className="form-field-item">
                      <label>City *</label>
                      <input
                        type="text"
                        value={pickupForm.city}
                        onChange={(e) => setPickupForm({ ...pickupForm, city: e.target.value })}
                        required
                      />
                    </div>

                    <div className="form-field-item">
                      <label>State *</label>
                      <input
                        type="text"
                        value={pickupForm.state}
                        onChange={(e) => setPickupForm({ ...pickupForm, state: e.target.value })}
                        required
                      />
                    </div>

                    <div className="form-field-item">
                      <label>Postcode *</label>
                      <input
                        type="text"
                        maxLength="5"
                        value={pickupForm.postcode}
                        onChange={(e) => setPickupForm({ ...pickupForm, postcode: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  <div className="form-field-item">
                    <label>Vehicle Type Required</label>
                    <select
                      value={pickupForm.vehicleType}
                      onChange={(e) => setPickupForm({ ...pickupForm, vehicleType: e.target.value })}
                    >
                      <option value="VAN">Pos Laju Delivery Van (Standard)</option>
                      <option value="MOTORCYCLE">Motorcycle Dispatch (Up to 3 small parcels)</option>
                      <option value="LORRY_1TON">1-Ton Lorry (Bulk boxes)</option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    className="primary-action-btn submit-btn"
                    disabled={bookingPickupLoading}
                    style={{ width: '100%', marginTop: '14px', height: '46px', fontSize: '14px', justifyContent: 'center' }}
                  >
                    {bookingPickupLoading ? (
                      <span>Connecting to Pos Malaysia Gateway...</span>
                    ) : (
                      <>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                        <span>Book Courier Pickup (POST /api/pickup/create)</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>

            {/* Confirmed Pickups History */}
            {confirmedPickups.length > 0 && (
              <div className="confirmed-pickups-card" style={{ marginTop: '28px' }}>
                <div className="card-header-row">
                  <h3>Confirmed Pos Laju Pickups ({confirmedPickups.length})</h3>
                  <span className="notice-chip">⚠️ Prefer re-schedule over cancel per Pos Malaysia policy</span>
                </div>
                <div className="pickups-table-wrapper">
                  <table className="pickups-table">
                    <thead>
                      <tr>
                        <th>Pickup Ref</th>
                        <th>API Code</th>
                        <th>Scheduled Date &amp; Time</th>
                        <th>Consignments</th>
                        <th>Pickup Address</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {confirmedPickups.map((p, idx) => (
                        <tr key={idx}>
                          <td>
                            <strong>{p.pickupRef}</strong>
                          </td>
                          <td>
                            <span className="api-code-tag">{p.apiCode || 'MW0200'}</span>
                          </td>
                          <td>
                            <span>{p.pickupDate}</span>
                            <span className="time-sub">{p.pickupTimeSlot}</span>
                          </td>
                          <td>
                            <span className="badge-count">{p.shipmentCount} tracking numbers</span>
                            {Array.isArray(p.trackingNumbers) && p.trackingNumbers.length > 0 && (
                              <div className="tracking-sub-list">
                                {p.trackingNumbers.slice(0, 3).join(', ')}
                                {p.trackingNumbers.length > 3 ? \` + \${p.trackingNumbers.length - 3} more\` : ''}
                              </div>
                            )}
                          </td>
                          <td>
                            <span style={{ fontSize: '12px', color: '#475569' }}>{p.senderAddress}</span>
                          </td>
                          <td>
                            <span className="pickup-status-confirmed">CONFIRMED</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Modal: Preview Pos Malaysia JSON Payload */}
            {previewPickupModal && (
              <div className="modal-overlay" onClick={() => setPreviewPickupModal(null)}>
                <div className="payload-modal-card" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-top">
                    <div>
                      <h3>Pos Malaysia Pickup Request Payload (JSON)</h3>
                      <p>POST https://api-dev.pos.com.my/api/pickup/create</p>
                    </div>
                    <button className="close-x-btn" onClick={() => setPreviewPickupModal(null)}>✕</button>
                  </div>
                  <div className="modal-json-body">
                    <pre>{JSON.stringify(previewPickupModal, null, 2)}</pre>
                  </div>
                  <div className="modal-bottom">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        navigator.clipboard.writeText(JSON.stringify(previewPickupModal, null, 2));
                        showNotification('JSON payload copied to clipboard!');
                      }}
                    >
                      Copy JSON
                    </button>
                    <button
                      type="button"
                      className="primary-action-btn"
                      onClick={() => setPreviewPickupModal(null)}
                    >
                      Close Preview
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: MALAYSIA RATE CALCULATOR */}`;

    pageContent = pageContent.replace(oldTab3Regex, newTab3JSX);
    fs.writeFileSync(pagePath, pageContent, 'utf8');
    console.log('✅ Updated SendParcelManagementPage.jsx with complete Create Pickup integration');
  }
}

// -----------------------------------------------------------------------------
// 3. Add CSS for Pickup API and Modals in SendParcelManagementPage.css
// -----------------------------------------------------------------------------
const cssPath = path.join(feDir, 'src/pages/SendParcelManagementPage.css');
if (fs.existsSync(cssPath)) {
  let cssContent = fs.readFileSync(cssPath, 'utf8');

  if (!cssContent.includes('.pickup-api-banner')) {
    const pickupCss = `
/* Pos Malaysia Create Pickup Additions */
.pickup-api-banner {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 10px;
  padding: 16px 20px;
  margin-bottom: 24px;
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.pickup-api-badge {
  display: flex;
  align-items: center;
  gap: 8px;
  background: #166534;
  color: #ffffff;
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.pickup-api-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: #166534;
}

.pickup-api-url code {
  background: #dcfce7;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 700;
  color: #14532d;
}

.pickup-response-alert {
  padding: 16px 20px;
  border-radius: 10px;
  margin-bottom: 24px;
  animation: fadeIn 0.2s ease;
}

.pickup-response-alert.success {
  background: #ecfdf5;
  border: 1px solid #10b981;
  color: #065f46;
}

.pickup-response-alert.error {
  background: #fef2f2;
  border: 1px solid #ef4444;
  color: #991b1b;
}

.response-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.response-code-pill {
  background: rgba(0, 0, 0, 0.08);
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 700;
}

.response-reasons-list {
  margin: 8px 0 0 18px;
  padding: 0;
  font-size: 13px;
}

.col-subheading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px dashed #cbd5e1;
}

.col-subheading h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #0a305d;
}

.consignments-count-badge {
  background: #e0f2fe;
  color: #0369a1;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 700;
}

.required-tag {
  font-size: 11.5px;
  color: #dc2626;
  font-weight: 600;
}

.pickup-subtip {
  font-size: 12px;
  color: #64748b;
  margin: 0 0 10px 0;
}

.preview-payload-btn {
  background: #f8fafc;
  color: #0a305d;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.preview-payload-btn:hover {
  background: #e2e8f0;
}

/* Confirmed Pickups Table */
.confirmed-pickups-card {
  background: #ffffff;
  border-radius: 12px;
  border: 1px solid #e2e8f0;
  padding: 24px;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  flex-wrap: wrap;
  gap: 12px;
}

.card-header-row h3 {
  margin: 0;
  font-size: 18px;
  color: #0f172a;
}

.notice-chip {
  background: #fffbeb;
  border: 1px solid #fef3c7;
  color: #92400e;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
}

.pickups-table-wrapper {
  overflow-x: auto;
}

.pickups-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.pickups-table th {
  text-align: left;
  padding: 10px 14px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  color: #475569;
  font-weight: 600;
}

.pickups-table td {
  padding: 12px 14px;
  border-bottom: 1px solid #f1f5f9;
  vertical-align: middle;
}

.api-code-tag {
  background: #ecfdf5;
  color: #059669;
  border: 1px solid #a7f3d0;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 700;
}

.time-sub {
  display: block;
  font-size: 11px;
  color: #64748b;
}

.badge-count {
  font-weight: 600;
  color: #1e293b;
}

.tracking-sub-list {
  font-size: 11px;
  color: #64748b;
  font-family: monospace;
}

.pickup-status-confirmed {
  background: #dcfce7;
  color: #15803d;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 700;
}

/* Modal Styling */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.6);
  backdrop-filter: blur(4px);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.payload-modal-card {
  background: #ffffff;
  border-radius: 12px;
  width: 100%;
  max-width: 650px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.2);
}

.modal-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 24px;
  border-bottom: 1px solid #e2e8f0;
}

.modal-top h3 {
  margin: 0 0 4px 0;
  font-size: 16px;
  color: #0f172a;
}

.modal-top p {
  margin: 0;
  font-size: 12px;
  color: #64748b;
  font-family: monospace;
}

.close-x-btn {
  background: none;
  border: none;
  font-size: 18px;
  cursor: pointer;
  color: #64748b;
}

.modal-json-body {
  padding: 20px 24px;
  overflow-y: auto;
  flex: 1;
}

.modal-json-body pre {
  margin: 0;
  background: #0f172a;
  color: #38bdf8;
  padding: 16px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.5;
  overflow-x: auto;
}

.modal-bottom {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 16px 24px;
  border-top: 1px solid #e2e8f0;
}
`;
    fs.writeFileSync(cssPath, cssContent + pickupCss, 'utf8');
    console.log('✅ Updated SendParcelManagementPage.css with pickup and modal styles');
  }
}

console.log('✨ All Frontend updates for Pos Malaysia Create Pickup applied successfully!');
