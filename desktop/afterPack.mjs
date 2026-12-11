// electron-builder runs this once the app is laid out, before it signs it. The Mac app drops
// Chromium's software Vulkan, 16 MB: it only draws WebGL and WebGPU where no graphics card can,
// the page asks for neither, and Chromium no longer turns to it by itself (D-228). Only on macOS,
// where the app was tried without it.
import fs from 'node:fs';
import path from 'node:path';

export default ({ appOutDir, electronPlatformName, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const libraries = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Libraries');
  // A file Electron has moved fails the build here, rather than ship unnoticed.
  for (const file of ['libvk_swiftshader.dylib', 'vk_swiftshader_icd.json']) fs.rmSync(path.join(libraries, file));
};
