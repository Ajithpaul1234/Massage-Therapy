import fs from 'fs';
import path from 'path';

const contentFile = path.resolve('data/content.json');

try {
  const raw = fs.readFileSync(contentFile, 'utf8');
  const data = JSON.parse(raw);
  console.log('✅ JSON syntax is valid.');

  const allIds = new Set();
  let duplicateCount = 0;
  let totalItems = 0;

  for (const [category, items] of Object.entries(data)) {
    if (!Array.isArray(items)) {
      console.error(`❌ Category "${category}" is not an array!`);
      process.exit(1);
    }
    for (const item of items) {
      totalItems++;
      if (!item.id || typeof item.id !== 'string') {
        console.error(`❌ Item missing id:`, item);
        process.exit(1);
      }
      if (allIds.has(item.id)) {
        console.error(`❌ Duplicate id detected: "${item.id}" in category "${category}"`);
        duplicateCount++;
      }
      allIds.add(item.id);

      if (!item.name || typeof item.name !== 'string') {
        console.error(`❌ Item ${item.id} missing name`);
        process.exit(1);
      }
      if (!Array.isArray(item.spot) || item.spot.length !== 2 || typeof item.spot[0] !== 'number' || typeof item.spot[1] !== 'number') {
        console.error(`❌ Item ${item.id} (${item.name}) invalid spot:`, item.spot);
        process.exit(1);
      }
      if (!item.src || typeof item.src !== 'string') {
        console.error(`❌ Item ${item.id} (${item.name}) missing src`);
        process.exit(1);
      }
      if (!item.fields || typeof item.fields !== 'object') {
        console.error(`❌ Item ${item.id} (${item.name}) missing fields`);
        process.exit(1);
      }
    }
  }

  if (duplicateCount > 0) {
    console.error(`❌ Found ${duplicateCount} duplicate IDs!`);
    process.exit(1);
  }

  console.log(`✅ All ${totalItems} items across all categories have valid shape, unique IDs, name, spot, src, and fields.`);
  console.log(`📊 Category breakdown:`);
  for (const [category, items] of Object.entries(data)) {
    console.log(`   - ${category}: ${items.length} items`);
  }
} catch (err) {
  console.error('❌ Validation failed with error:', err);
  process.exit(1);
}

