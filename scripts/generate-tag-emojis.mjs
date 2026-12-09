import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fluentData = require('@iconify-json/fluent-emoji/icons.json');

const rootDir = path.resolve(import.meta.dirname, '..');
const catalogSource = fs.readFileSync(path.join(rootDir, 'src/shared/tagEmojis.ts'), 'utf8');
const outDir = path.join(rootDir, 'public/emojis');

// Extract all item IDs from src/shared/tagEmojis.ts
const idMatches = [...catalogSource.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'\s*,\s*label:\s*'[^']+'\s*,\s*category:/g)];
const ids = [...new Set(idMatches.map((m) => m[1]))];

if (ids.length === 0) {
  throw new Error('No emoji IDs found in src/shared/tagEmojis.ts');
}

fs.mkdirSync(outDir, { recursive: true });

// Remove stale files not in the catalog
for (const file of fs.readdirSync(outDir)) {
  if (file.endsWith('.svg')) {
    const id = file.slice(0, -4);
    if (!ids.includes(id)) {
      fs.unlinkSync(path.join(outDir, file));
    }
  }
}

const defaultWidth = fluentData.width ?? 32;
const defaultHeight = fluentData.height ?? 32;

let totalBytes = 0;
for (const id of ids) {
  const icon = fluentData.icons[id];
  if (!icon) {
    throw new Error(`Missing icon "${id}" in @iconify-json/fluent-emoji`);
  }
  const w = icon.width ?? defaultWidth;
  const h = icon.height ?? defaultHeight;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${icon.body}</svg>\n`;
  fs.writeFileSync(path.join(outDir, `${id}.svg`), svg, 'utf8');
  totalBytes += Buffer.byteLength(svg, 'utf8');
}

console.log(`Generated ${ids.length} Fluent Emoji SVGs in public/emojis/ (${(totalBytes / 1024).toFixed(1)} KB total)`);
