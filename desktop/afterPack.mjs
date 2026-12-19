import fs from 'node:fs';
import path from 'node:path';

export default ({ appOutDir, electronPlatformName, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const libraries = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Libraries');
  for (const file of ['libvk_swiftshader.dylib', 'vk_swiftshader_icd.json']) fs.rmSync(path.join(libraries, file));
};
