const fs = require('fs');
const path = require('path');

const feSrc = path.resolve('D:/project/Clothing Shop/Clothing Shop FE/src');

function searchFiles(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat && stat.isDirectory()) {
      results = results.concat(searchFiles(fullPath));
    } else {
      if (/\.(jsx?|tsx?|css|html)$/i.test(file)) {
        const text = fs.readFileSync(fullPath, 'utf8');
        if (/chart/i.test(text) || /chart/i.test(file)) {
          results.push({
            file: fullPath.replace(feSrc, ''),
            matches: (text.match(/chart/gi) || []).length
          });
        }
      }
    }
  });
  return results;
}

const found = searchFiles(feSrc);
console.log('Found files mentioning "chart":');
console.log(JSON.stringify(found, null, 2));
