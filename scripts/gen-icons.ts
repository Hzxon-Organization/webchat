import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

// favicon.svg is the source: a rounded `tile` and the `mark` drawn over it.
const svg = fs.readFileSync(path.resolve('client', 'public', 'favicon.svg'), 'utf8');
const tile = svg.match(/<rect id="tile"[^>]*\/>/)![0];
const fullBleed = svg.replace(tile, tile.replace(/ rx="[^"]*"/, ''));
// Android draws the badge as a white silhouette in the status bar, so it is the mark alone.
const badge = svg
  .replace(tile, '<filter id="white"><feFlood flood-color="#fff"/><feComposite in2="SourceAlpha" operator="in"/></filter>')
  .replace('<g id="mark">', '<g id="mark" filter="url(#white)">');

const outputs: Record<string, [number, string]> = {
  'icon-192.png': [192, svg],
  'icon-512.png': [512, svg],
  'maskable-512.png': [512, fullBleed],
  'apple-touch-icon.png': [180, fullBleed],
  'badge-72.png': [72, badge],
};

const outDir = path.resolve('client', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const [name, [size, source]] of Object.entries(outputs)) {
  fs.writeFileSync(path.join(outDir, name), new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng());
  console.log(`wrote ${path.join('client', 'public', 'icons', name)}`);
}
