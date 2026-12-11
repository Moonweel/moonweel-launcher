const path = require('node:path');
const fs = require('node:fs');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icoPath = path.resolve(context.packager.projectDir, 'build', 'icon.ico');
  const ver = context.packager.appInfo.version || '1.0.1';

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    throw new Error(`afterPack: missing exe (${exePath}) or icon (${icoPath})`);
  }

  const rceditMod = require('rcedit');
  const rcedit = rceditMod.rcedit || rceditMod.default || rceditMod;
  await rcedit(exePath, {
    icon: icoPath,
    'file-version': ver,
    'product-version': ver,
    'version-string': {
      CompanyName: 'Moonweel Network',
      FileDescription: 'Moonweel Network Resmi Minecraft Launcher',
      ProductName: 'Moonweel Launcher',
      InternalName: 'MoonweelLauncher',
      OriginalFilename: 'Moonweel Launcher.exe',
      LegalCopyright: 'Copyright © 2026 Moonweel Network'
    }
  });
  console.log(`  • afterPack       embedded icon.ico & Windows metadata into ${path.basename(exePath)} (v${ver})`);
};
