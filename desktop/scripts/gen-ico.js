// 生成 Windows 安装包图标 build/icon.ico（PNG 压缩的 256×256 单条目 ICO，Vista+ 支持）与 build/icon.png
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'app', 'assets', 'icon.png');
const outDir = path.join(root, 'build');
const png = fs.readFileSync(src);

if (png.length < 24 || png.toString('ascii', 1, 4) !== 'PNG') throw new Error('app/assets/icon.png 不是 PNG 文件');
const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
if (w !== 256 || h !== 256) throw new Error('icon.png 需为 256×256，当前 ' + w + '×' + h);

const header = Buffer.alloc(6 + 16);
header.writeUInt16LE(0, 0);      // reserved
header.writeUInt16LE(1, 2);      // type: icon
header.writeUInt16LE(1, 4);      // count
header.writeUInt8(0, 6);         // width 0 = 256
header.writeUInt8(0, 7);         // height 0 = 256
header.writeUInt8(0, 8);         // palette
header.writeUInt8(0, 9);         // reserved
header.writeUInt16LE(1, 10);     // planes
header.writeUInt16LE(32, 12);    // bpp
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(header.length, 18);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([header, png]));
fs.copyFileSync(src, path.join(outDir, 'icon.png'));
console.log('build/icon.ico written:', header.length + png.length, 'bytes (256x256 PNG)');
