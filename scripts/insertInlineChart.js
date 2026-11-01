const fs = require('fs');
const path = require('path');

const pdpJsxPath = path.resolve('D:/project/Clothing Shop/Clothing Shop FE/src/pages/ProductDetailPage.jsx');
let jsx = fs.readFileSync(pdpJsxPath, 'utf8');

// Normalize line endings for replacement, then we can write back cleanly
const isCRLF = jsx.includes('\r\n');
const normalized = jsx.replace(/\r\n/g, '\n');

const inlineChartJSX = `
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

let updated = normalized;

const targetPillsClosing = `                  })}
                </div>
              </div>
            ) : (`;

if (updated.includes(targetPillsClosing)) {
  updated = updated.replace(
    targetPillsClosing,
    `                  })}
                </div>
${inlineChartJSX}
              </div>
            ) : (`
  );
  console.log('✅ Successfully matched and replaced targetPillsClosing in normalized content');
} else {
  console.log('Checking with regex for pills closing...');
  const rx = /(<div className="pd-size-pills-list"[\s\S]*?<\/div>\s*<\/div>\s*\)\s*:\s*\()/;
  if (rx.test(updated)) {
    updated = updated.replace(rx, (m) => {
      return m.replace(/<\/div>\s*<\/div>\s*\)\s*:\s*\(/, `</div>\n${inlineChartJSX}\n              </div>\n            ) : (`);
    });
    console.log('✅ Replaced via regex');
  } else {
    console.error('❌ Could not match pills closing via regex either!');
  }
}

// Convert back to original CRLF if was CRLF
if (isCRLF) {
  updated = updated.replace(/\n/g, '\r\n');
}

fs.writeFileSync(pdpJsxPath, updated, 'utf8');
console.log('Written back to ProductDetailPage.jsx');
