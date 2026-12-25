import path from 'node:path';

// AppImage's runtime makes a temporary folder for each run of an app: `.mount_<name>`, or unpacked
// `appimage_extracted_<hash>`.
const MOUNT = /(^|\/)(\.mount_|appimage_extracted_)/;

export const withoutMounts = (dirs: string) => dirs.split(path.delimiter).filter((dir) => !MOUNT.test(dir)).join(path.delimiter);
