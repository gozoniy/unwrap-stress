// Downscale oversized PNG/WebP candidates with sharp (libvips) before the
// Python pipeline loads them, keeping peak RAM low on small hosts.
import sharp from 'sharp';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = Buffer.concat(chunks);
if (input.length === 0) {
  process.exit(2);
}
const output = await sharp(input, { animated: false, limitInputPixels: 100_000_000 })
  .rotate()
  .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
  .png({ compressionLevel: 6 })
  .toBuffer();
process.stdout.write(output);
