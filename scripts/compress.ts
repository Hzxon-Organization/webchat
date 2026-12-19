import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = path.join('dist', 'client', 'assets');
for (const name of fs.readdirSync(dir)) {
  if (!/\.(js|css|svg|json)$/.test(name)) continue;
  const data = fs.readFileSync(path.join(dir, name));
  fs.writeFileSync(path.join(dir, `${name}.br`), zlib.brotliCompressSync(data));
  fs.writeFileSync(path.join(dir, `${name}.gz`), zlib.gzipSync(data, { level: 9 }));
}
