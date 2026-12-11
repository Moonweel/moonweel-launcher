import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const keepExe = `MoonweelLauncher-Setup-${pkg.version}.exe`;
const keepMap = `${keepExe}.blockmap`;
const relDir = path.join(root, 'release');

if (fs.existsSync(relDir)) {
  let removed = 0;
  for (const name of fs.readdirSync(relDir)) {
    if (
      /^MoonweelLauncher-Setup-.*\.(exe|blockmap)$/i.test(name) &&
      name !== keepExe &&
      name !== keepMap
    ) {
      try {
        fs.unlinkSync(path.join(relDir, name));
        removed++;
        console.log(`clean-old-releases: removed ${name}`);
      } catch (e) {
        console.warn(`clean-old-releases: could not remove ${name}:`, e.message);
      }
    }
  }
  console.log(`clean-old-releases OK: kept ${keepExe} (removed ${removed} old files)`);
}
