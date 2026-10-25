// Uses the image processor already installed with Next. No package install or network.
// Only compose existing captures; never manufacture or retouch application UI.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = [
  ['01-create.png', '01 / Write your take'],
  ['02-markets.png', '02 / Choose a real outcome'],
  ['03-saved-slip.png', '03 / Save exact selections and cap'],
  ['04-restored-slip.png', '04 / Restart: the same slip returns'],
];
const text = (x, y, size, value, color = '#163c2e') => `<text x="${x}" y="${y}" fill="${color}" font-family="Helvetica,Arial,sans-serif" font-size="${size}">${value}</text>`;
const labels = [text(44, 62, 32, 'GAMBO / NATIVE APP REVIEW'),
  text(44, 99, 21, 'Actual simulator captures. Current JavaScript. No money moved.', '#53604f')];
const layers = [];
for (const [index, [name, title]] of shots.entries()) {
  const x = 44 + (index % 2) * 528, y = 136 + Math.floor(index / 2) * 1110;
  labels.push(text(x, y + 24, 22, title));
  layers.push({ input: await sharp(path.join(root, 'docs/review/screenshots/native', name)).resize({ width: 480, withoutEnlargement: true }).toBuffer(), left: x, top: y + 40 });
}
labels.push(text(44, 2391, 21, 'Existing simulator development client, not a new physical-device build.', '#53604f'),
  text(44, 2421, 21, 'Sign-in, wallet readiness, trading and payouts still have explicit gates.', '#53604f'));
layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1096" height="2450">${labels.join('')}</svg>`), left: 0, top: 0 });
const target = path.join(root, 'docs/review/contact-sheet.png');
await sharp({ create: { width: 1096, height: 2450, channels: 3, background: '#f3f5ef' } }).composite(layers).png().toFile(target);
console.log(target);
