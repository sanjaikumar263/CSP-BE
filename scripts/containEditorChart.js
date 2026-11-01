const fs = require('fs');
const path = require('path');

const sceCssPath = path.resolve('D:/project/Clothing Shop/Clothing Shop FE/src/components/SizeChartEditor.css');
let css = fs.readFileSync(sceCssPath, 'utf8');

// Ensure .size-chart-editor-card has containment
css = css.replace(
  '.size-chart-editor-card {',
  '.size-chart-editor-card {\n  contain: inline-size;\n  max-width: 100%;\n  box-sizing: border-box;'
);

// Ensure .sce-table-scroll has containment
css = css.replace(
  '.sce-table-scroll {',
  '.sce-table-scroll {\n  contain: inline-size;\n  max-width: 100%;\n  box-sizing: border-box;'
);

fs.writeFileSync(sceCssPath, css, 'utf8');
console.log('✅ Updated SizeChartEditor.css with CSS containment');
