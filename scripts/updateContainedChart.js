const fs = require('fs');
const path = require('path');

const feDir = path.resolve(__dirname, '../../Clothing Shop FE');
const pdpJsxPath = path.join(feDir, 'src/pages/ProductDetailPage.jsx');
const pdpCssPath = path.join(feDir, 'src/pages/ProductDetailPage.css');

console.log('Targeting ProductDetailPage.jsx at:', pdpJsxPath);
console.log('Targeting ProductDetailPage.css at:', pdpCssPath);

if (!fs.existsSync(pdpJsxPath)) {
  console.error('ProductDetailPage.jsx not found!');
  process.exit(1);
}

// 1. UPDATE ProductDetailPage.jsx
let jsx = fs.readFileSync(pdpJsxPath, 'utf8');

// Add isInlineChartOpen state if not present
if (!jsx.includes('isInlineChartOpen')) {
  jsx = jsx.replace(
    'const [isSizeChartOpen, setIsSizeChartOpen] = useState(false);',
    'const [isSizeChartOpen, setIsSizeChartOpen] = useState(false);\n  const [isInlineChartOpen, setIsInlineChartOpen] = useState(false);'
  );
  console.log('Added isInlineChartOpen state');
}

// Prepare the inline chart JSX component
const inlineChartComponent = `
                {/* Contained Inline Size Chart Drawer right inside Buy Box */}
                {isInlineChartOpen && effectiveSizeChart && Array.isArray(effectiveSizeChart.sections) && effectiveSizeChart.sections.length > 0 && (
                  <div className="pd-inline-chart-box" id="pd-inline-contained-chart">
                    <div className="pd-inline-chart-header">
                      <div className="pd-inline-chart-title-area">
                        <span className="pd-inline-badge">SIZE GUIDE</span>
                        <h4 className="pd-inline-title">{effectiveSizeChart.title || 'Body Measurements'}</h4>
                      </div>

                      <div className="pd-inline-actions">
                        {/* Unit Switcher */}
                        <div className="pd-inline-unit-toggle">
                          <button
                            type="button"
                            className={\`pd-inline-unit-btn \${containedSizeUnit === 'inch' ? 'active' : ''}\`}
                            onClick={() => setContainedSizeUnit('inch')}
                          >
                            in
                          </button>
                          <button
                            type="button"
                            className={\`pd-inline-unit-btn \${containedSizeUnit === 'cm' ? 'active' : ''}\`}
                            onClick={() => setContainedSizeUnit('cm')}
                          >
                            cm
                          </button>
                        </div>

                        {/* Modal expand */}
                        <button
                          type="button"
                          className="pd-inline-expand-btn"
                          onClick={() => setIsSizeChartOpen(true)}
                          title="Open Fullscreen Dialog"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polyline points="15 3 21 3 21 9"></polyline>
                            <polyline points="9 21 3 21 3 15"></polyline>
                            <line x1="21" y1="3" x2="14" y2="10"></line>
                            <line x1="3" y1="21" x2="10" y2="14"></line>
                          </svg>
                        </button>

                        {/* Close inline */}
                        <button
                          type="button"
                          className="pd-inline-close-btn"
                          onClick={() => setIsInlineChartOpen(false)}
                          title="Close Size Chart"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    {/* Inline Measurement Tables */}
                    <div className="pd-inline-tables-list">
                      {effectiveSizeChart.sections.map((section, sIdx) => {
                        const sizes = Array.isArray(section.sizes) ? section.sizes : [];
                        const measurements = Array.isArray(section.measurements) ? section.measurements : [];

                        return (
                          <div key={section.id || \`inline-sec-\${sIdx}\`} className="pd-inline-section-wrap">
                            {section.title && (
                              <div className="pd-inline-sec-title">
                                <span>{section.title} DIMENSIONS ({containedSizeUnit === 'inch' ? 'INCHES' : 'CM'})</span>
                              </div>
                            )}

                            <div className="pd-inline-table-scroll">
                              <table className="pd-inline-table">
                                <thead>
                                  <tr>
                                    <th className="pd-inline-th-metric">Point</th>
                                    {sizes.map((sz) => {
                                      const isSelected = activeSize && sz.toLowerCase() === activeSize.toLowerCase();
                                      return (
                                        <th
                                          key={sz}
                                          className={\`pd-inline-th-size \${isSelected ? 'active-size' : ''}\`}
                                          onClick={() => setSelectedSize(sz)}
                                          title={\`Click to select size \${sz}\`}
                                        >
                                          <span className="sz-name">{sz}</span>
                                          {isSelected && <span className="sz-check">Selected</span>}
                                        </th>
                                      );
                                    })}
                                  </tr>
                                </thead>
                                <tbody>
                                  {measurements.map((m, mIdx) => (
                                    <tr key={m.id || \`inline-m-\${mIdx}\`}>
                                      <td className="pd-inline-td-metric">{m.label}</td>
                                      {sizes.map((sz) => {
                                        const isSelected = activeSize && sz.toLowerCase() === activeSize.toLowerCase();
                                        let displayVal = '';
                                        if (containedSizeUnit === 'inch') {
                                          displayVal = m.inches?.[sz] !== undefined ? m.inches[sz] : '';
                                        } else {
                                          if (m.cms?.[sz] !== undefined && m.cms[sz] !== '') {
                                            displayVal = m.cms[sz];
                                          } else if (m.inches?.[sz] !== undefined && m.inches[sz] !== '') {
                                            displayVal = inchToCm(m.inches[sz]);
                                          }
                                        }
                                        return (
                                          <td
                                            key={sz}
                                            className={\`pd-inline-td-val \${isSelected ? 'active-size' : ''}\`}
                                            onClick={() => setSelectedSize(sz)}
                                          >
                                            {displayVal || '—'}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Bottom micro note & full link */}
                    <div className="pd-inline-chart-footer">
                      <span className="pd-inline-tip">💡 Tip: Sizing up allows room for alteration.</span>
                      <button
                        type="button"
                        className="pd-inline-bottom-link"
                        onClick={() => {
                          const el = document.getElementById('pd-contained-size-chart');
                          if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            el.classList.add('pd-contained-highlight');
                            setTimeout(() => el.classList.remove('pd-contained-highlight'), 1800);
                          }
                        }}
                      >
                        View Full Guide ↓
                      </button>
                    </div>
                  </div>
                )}`;

// Replace trigger button in size variant section
const targetTriggerBtnRegex = /<button\s+type="button"\s+className="pd-size-chart-trigger-btn"\s+onClick=\{\(\)\s*=>\s*\{[\s\S]*?\}\}\s+title="View Body Measurements & Size Guide in Inches & Cm"\s*>\s*<svg[\s\S]*?<\/svg>\s*<span>Size Chart<\/span>\s*<\/button>/;

const newTriggerBtn = `<button
                      type="button"
                      className={\`pd-size-chart-trigger-btn \${isInlineChartOpen ? 'active' : ''}\`}
                      onClick={() => setIsInlineChartOpen(prev => !prev)}
                      title="Toggle Contained Size Guide & Measurements"
                      aria-expanded={isInlineChartOpen}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21.3 8.7 8.7 21.3c-1 1-2.5 1-3.4 0l-2.6-2.6c-1-1-1-2.5 0-3.4L15.3 2.7c1-1 2.5-1 3.4 0l2.6 2.6c1 1 1 2.5 0 3.4Z"/>
                        <path d="m14.5 3.5 2 2"/>
                        <path d="m11.5 6.5 2 2"/>
                        <path d="m8.5 9.5 2 2"/>
                        <path d="m5.5 12.5 2 2"/>
                      </svg>
                      <span>{isInlineChartOpen ? 'Hide Size Guide ▲' : 'Size Guide ▼'}</span>
                    </button>`;

if (targetTriggerBtnRegex.test(jsx)) {
  jsx = jsx.replace(targetTriggerBtnRegex, newTriggerBtn);
  console.log('Replaced trigger button with toggle button');
} else {
  console.log('Trigger button regex did not match, checking fallback');
}

// Add inlineChartComponent right after the sizes list closing div
const targetPillsListEnd = `                    );
                  })}
                </div>
              </div>`;

if (jsx.includes(targetPillsListEnd) && !jsx.includes('pd-inline-chart-box')) {
  jsx = jsx.replace(
    targetPillsListEnd,
    `                    );
                  })}
                </div>
${inlineChartComponent}
              </div>`
  );
  console.log('Added inlineChartComponent inside pd-variant-picker-section');
}

// Also update the free size chart button
const targetFreeSizeBtnRegex = /<button\s+type="button"\s+className="pd-size-chart-trigger-btn inline-btn"\s+onClick=\{\(\)\s*=>\s*\{[\s\S]*?\}\}\s+title="View Body Measurements & Size Guide in Inches & Cm"\s*>\s*<svg[\s\S]*?<\/svg>\s*<span>📏 View Size Chart &amp; Body Measurements<\/span>\s*<\/button>/;

const newFreeSizeBtn = `<button
                  type="button"
                  className={\`pd-size-chart-trigger-btn inline-btn \${isInlineChartOpen ? 'active' : ''}\`}
                  onClick={() => setIsInlineChartOpen(prev => !prev)}
                  title="Toggle Contained Size Guide & Measurements"
                  aria-expanded={isInlineChartOpen}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21.3 8.7 8.7 21.3c-1 1-2.5 1-3.4 0l-2.6-2.6c-1-1-1-2.5 0-3.4L15.3 2.7c1-1 2.5-1 3.4 0l2.6 2.6c1 1 1 2.5 0 3.4Z"/>
                    <path d="m14.5 3.5 2 2"/>
                    <path d="m11.5 6.5 2 2"/>
                    <path d="m8.5 9.5 2 2"/>
                    <path d="m5.5 12.5 2 2"/>
                  </svg>
                  <span>{isInlineChartOpen ? 'Hide Size Guide ▲' : '📏 View Size Chart & Body Measurements'}</span>
                </button>`;

if (targetFreeSizeBtnRegex.test(jsx)) {
  jsx = jsx.replace(targetFreeSizeBtnRegex, newFreeSizeBtn);
  console.log('Replaced free size button with toggle');
}

// Add return to buy box button in bottom card header
if (jsx.includes('pd-open-modal-link-btn') && !jsx.includes('pd-back-to-selector-btn')) {
  jsx = jsx.replace(
    '<button\n                  type="button"\n                  className="pd-open-modal-link-btn"',
    `<button
                  type="button"
                  className="pd-back-to-selector-btn"
                  onClick={() => {
                    const el = document.querySelector('.pd-variant-picker-section') || document.querySelector('.pd-info-section');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  title="Return up to Size Selection & Buy Box"
                >
                  ↑ Choose Size
                </button>
                <button
                  type="button"
                  className="pd-open-modal-link-btn"`
  );
  console.log('Added Back to Selector button in bottom contained chart card');
}

fs.writeFileSync(pdpJsxPath, jsx, 'utf8');
console.log('✅ Successfully updated ProductDetailPage.jsx');

// 2. UPDATE ProductDetailPage.css
let css = fs.readFileSync(pdpCssPath, 'utf8');

const inlineStyles = `
/* ==========================================================================
   Contained Inline Size Chart Box (Right Inside Product Buy Box)
   ========================================================================== */
.pd-inline-chart-box {
  contain: inline-size;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  margin-top: 14px;
  background: #FFFFFF;
  border: 1.5px solid #CBD5E1;
  border-top: 3.5px solid #0A305D;
  border-radius: 12px;
  padding: 16px;
  animation: pdInlineSlideDown 0.24s cubic-bezier(0.16, 1, 0.3, 1);
  box-shadow: 0 4px 16px rgba(10, 48, 93, 0.08);
}

@keyframes pdInlineSlideDown {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.pd-inline-chart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid #E2E8F0;
  flex-wrap: wrap;
}

.pd-inline-chart-title-area {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pd-inline-badge {
  display: inline-block;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #0A305D;
  background: #EFF6FF;
  border: 1px solid #BFDBFE;
  padding: 2px 7px;
  border-radius: 12px;
  width: fit-content;
}

.pd-inline-title {
  font-size: 14px;
  font-weight: 700;
  color: #0F172A;
  margin: 0;
}

.pd-inline-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pd-inline-unit-toggle {
  display: inline-flex;
  background: #F1F5F9;
  padding: 2px;
  border-radius: 16px;
  border: 1px solid #CBD5E1;
}

.pd-inline-unit-btn {
  border: none;
  background: transparent;
  padding: 4px 10px;
  border-radius: 14px;
  font-size: 11px;
  font-weight: 700;
  color: #475569;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pd-inline-unit-btn.active {
  background: #0A305D;
  color: #FFFFFF;
}

.pd-inline-expand-btn,
.pd-inline-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid #CBD5E1;
  background: #FFFFFF;
  color: #475569;
  cursor: pointer;
  transition: all 0.15s ease;
  font-size: 12px;
  line-height: 1;
}

.pd-inline-expand-btn:hover {
  background: #EFF6FF;
  border-color: #0A305D;
  color: #0A305D;
}

.pd-inline-close-btn:hover {
  background: #FEE2E2;
  border-color: #F87171;
  color: #DC2626;
}

.pd-inline-tables-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 14px;
}

.pd-inline-section-wrap {
  width: 100%;
}

.pd-inline-sec-title {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  color: #0A305D;
  margin-bottom: 6px;
}

.pd-inline-table-scroll {
  contain: inline-size;
  overflow-x: auto;
  max-width: 100%;
  width: 100%;
  box-sizing: border-box;
  -webkit-overflow-scrolling: touch;
  border-radius: 8px;
  border: 1px solid #E2E8F0;
  background: #FFFFFF;
}

.pd-inline-table-scroll::-webkit-scrollbar {
  height: 5px;
}

.pd-inline-table-scroll::-webkit-scrollbar-track {
  background: #F1F5F9;
  border-radius: 4px;
}

.pd-inline-table-scroll::-webkit-scrollbar-thumb {
  background: #94A3B8;
  border-radius: 4px;
}

.pd-inline-table-scroll::-webkit-scrollbar-thumb:hover {
  background: #0A305D;
}

.pd-inline-table {
  width: 100%;
  border-collapse: collapse;
  text-align: center;
  font-size: 12px;
}

.pd-inline-table thead tr {
  background: #F8FAFC;
  border-bottom: 2px solid #E2E8F0;
}

.pd-inline-table th {
  padding: 8px 10px;
  font-size: 11px;
  font-weight: 800;
  color: #334155;
  border-right: 1px solid #E2E8F0;
  white-space: nowrap;
}

.pd-inline-table th:last-child {
  border-right: none;
}

.pd-inline-th-metric {
  text-align: left;
  min-width: 120px;
  background: #F1F5F9;
  color: #0F172A;
}

.pd-inline-th-size {
  min-width: 48px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pd-inline-th-size:hover {
  background: #EFF6FF;
}

.pd-inline-th-size.active-size {
  background: #0A305D !important;
  color: #FFFFFF !important;
}

.pd-inline-th-size .sz-name {
  display: block;
}

.pd-inline-th-size .sz-check {
  display: block;
  font-size: 8px;
  text-transform: uppercase;
  background: #D4AF37;
  color: #0A305D;
  padding: 1px 3px;
  border-radius: 2px;
  margin-top: 1px;
  font-weight: 900;
}

.pd-inline-table td {
  padding: 7px 10px;
  color: #334155;
  border-bottom: 1px solid #F1F5F9;
  border-right: 1px solid #F1F5F9;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.pd-inline-table td:last-child {
  border-right: none;
}

.pd-inline-table tr:last-child td {
  border-bottom: none;
}

.pd-inline-table td.pd-inline-td-metric {
  text-align: left;
  font-weight: 700;
  color: #0F172A;
  background: #F8FAFC;
}

.pd-inline-table td.pd-inline-td-val.active-size {
  background: #EFF6FF !important;
  color: #0A305D !important;
  font-weight: 800;
}

.pd-inline-chart-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed #E2E8F0;
  font-size: 11.5px;
  color: #64748B;
  flex-wrap: wrap;
}

.pd-inline-tip {
  font-style: italic;
}

.pd-inline-bottom-link {
  background: transparent;
  border: none;
  color: #0A305D;
  font-weight: 700;
  font-size: 11.5px;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}

.pd-inline-bottom-link:hover {
  color: #1E40AF;
}

.pd-back-to-selector-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #0A305D;
  color: #FFFFFF;
  border: 1px solid #0A305D;
  padding: 7px 14px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
}

.pd-back-to-selector-btn:hover {
  background: #11427B;
  box-shadow: 0 2px 8px rgba(10, 48, 93, 0.25);
}

.pd-size-chart-trigger-btn.active {
  background: #0A305D;
  color: #FFFFFF;
  border-color: #0A305D;
}
`;

if (!css.includes('pd-inline-chart-box')) {
  css += '\n' + inlineStyles;
  fs.writeFileSync(pdpCssPath, css, 'utf8');
  console.log('✅ Added pd-inline-chart-box styles to ProductDetailPage.css');
} else {
  console.log('pd-inline-chart-box styles already exist in ProductDetailPage.css');
}
