const fs = require('fs');
const path = require('path');

console.log('====================================================');
console.log('🎨 Updating Frontend Chart Containment & Checkout Flow');
console.log('====================================================');

const feDir = path.resolve(__dirname, '../../Clothing Shop FE');

// 1. Update SizeChartModal.css to ensure strict chart containment
const sizeChartCssPath = path.join(feDir, 'src/components/SizeChartModal.css');
if (fs.existsSync(sizeChartCssPath)) {
  let css = fs.readFileSync(sizeChartCssPath, 'utf8');

  // Replace contain: content with safe layout/paint containment
  css = css.replace('contain: content;', 'contain: layout paint;\n  max-width: 100%;');

  // Ensure table scroll wrapper strictly contains wide tables without blowout
  if (css.includes('.scm-table-scroll-wrapper {')) {
    css = css.replace(
      '.scm-table-scroll-wrapper {',
      `.scm-table-scroll-wrapper {
  contain: inline-size;
  max-width: 100%;
  width: 100%;
  box-sizing: border-box;`
    );
  }

  // Ensure table has clean layout containment
  if (css.includes('.scm-measurement-table {')) {
    css = css.replace(
      '.scm-measurement-table {',
      `.scm-measurement-table {
  width: 100%;
  min-width: 480px;
  table-layout: auto;`
    );
  }

  fs.writeFileSync(sizeChartCssPath, css, 'utf8');
  console.log('✅ Updated SizeChartModal.css for perfect chart containment and responsive scrolling.');
}

// 2. Update CheckoutPage.jsx to show routing code & PDF label on order confirmation
const checkoutPagePath = path.join(feDir, 'src/pages/CheckoutPage.jsx');
if (fs.existsSync(checkoutPagePath)) {
  let content = fs.readFileSync(checkoutPagePath, 'utf8');

  const oldBannerTarget = `<div className="tracking-num-col">
                  <span className="lbl">Consignment / Tracking Number:</span>
                  <strong className="tracking-id">{trackingNo}</strong>
                </div>
                <div className="track-action-col">
                  <Link to={\`/track-order?tracking=\${trackingNo}\`} className="track-now-btn">
                    Track Parcel Live →
                  </Link>
                </div>`;

  const newBannerReplacement = `<div className="tracking-num-col">
                  <span className="lbl">Consignment / Tracking Number:</span>
                  <strong className="tracking-id">{trackingNo}</strong>
                  {orderSuccess.shipment?.routingCode && (
                    <span style={{
                      display: 'inline-block',
                      marginLeft: '10px',
                      fontSize: '11px',
                      background: '#dcfce7',
                      color: '#166534',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontWeight: 700
                    }}>
                      Routing: {orderSuccess.shipment.routingCode}
                    </span>
                  )}
                </div>
                <div className="track-action-col" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <Link to={\`/track-order?tracking=\${trackingNo}\`} className="track-now-btn">
                    Track Parcel Live →
                  </Link>
                  {orderSuccess.shipment?.consignmentPdf && (
                    <a
                      href={orderSuccess.shipment.consignmentPdf}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="track-now-btn"
                      style={{ background: '#0284c7' }}
                    >
                      Consignment Note (PDF) 📄
                    </a>
                  )}
                </div>`;

  if (content.includes(oldBannerTarget)) {
    content = content.replace(oldBannerTarget, newBannerReplacement);
    fs.writeFileSync(checkoutPagePath, content, 'utf8');
    console.log('✅ Updated CheckoutPage.jsx with Pos Malaysia routing code and PDF consignment note button.');
  } else {
    console.log('ℹ️ CheckoutPage.jsx already up to date or custom formatted.');
  }
}

console.log('🎉 Done updating frontend files!');
