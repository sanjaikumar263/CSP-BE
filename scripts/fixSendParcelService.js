const fs = require('fs');
const path = require('path');

const feFile = path.resolve(__dirname, '../../Clothing Shop FE/src/services/sendParcelService.js');
let content = fs.readFileSync(feFile, 'utf8');

const duplicateBlock = `  }
      return item;
    });

    this.saveShipments(updatedShipments);

    const pickupRecord = {
      pickupRef,
      pickupDate,
      pickupTimeSlot,
      vehicleType,
      specialNotes,
      shipmentCount: shipmentIds.length,
      shipmentIds,
      senderAddress: \`\${config.senderAddress}, \${config.senderPostcode} \${config.senderCity}, \${config.senderState}\`,
      createdAt: new Date().toISOString(),
      status: 'CONFIRMED'
    };

    try {
      const storedPickups = JSON.parse(localStorage.getItem(STORAGE_KEY_PICKUPS) || '[]');
      storedPickups.unshift(pickupRecord);
      localStorage.setItem(STORAGE_KEY_PICKUPS, JSON.stringify(storedPickups));
    } catch (e) {
      console.warn('Error saving pickup record:', e);
    }

    return pickupRecord;
  }`;

if (content.includes(duplicateBlock)) {
  content = content.replace(duplicateBlock, '  }');
  fs.writeFileSync(feFile, content, 'utf8');
  console.log('✅ Cleaned up duplicate block in sendParcelService.js');
} else {
  console.log('Duplicate block not found exactly as string, attempting regex replacement');
  const targetRegex = /liveResult\s*\n\s*\};\s*\n\s*\}\s*\n\s*return item;\s*\n\s*\}\);\s*[\s\S]*?return pickupRecord;\s*\n\s*\}/;
  content = content.replace(targetRegex, 'liveResult\n    };\n  }');
  fs.writeFileSync(feFile, content, 'utf8');
  console.log('✅ Cleaned via regex');
}
