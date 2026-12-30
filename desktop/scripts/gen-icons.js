// 生成应用与托盘图标（纯 Node，无第三方依赖）：暖色藏蓝圆形 + 白色进度环
// 用法：node scripts/gen-icons.js  → 输出 app/assets/icon.png (256) 与 app/assets/tray.png (32)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'app', 'assets');
fs.mkdirSync(OUT, { recursive: true });

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// 绘制：S 为边长；返回 RGBA buffer（4x 超采样抗锯齿）
function draw(S) {
  const SS = 4, out = Buffer.alloc(S * S * 4);
  const mix = (a, b, t) => a + (b - a) * t;
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    let r = 0, g = 0, b = 0, a = 0, n = SS * SS;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = (px + (sx + 0.5) / SS) / S, y = (py + (sy + 0.5) / SS) / S;
      const dx = x - 0.5, dy = y - 0.5, d = Math.hypot(dx, dy);
      let cr = 0, cg = 0, cb = 0, ca = 0;
      // 底圆：藏蓝渐变（左上亮 → 右下深）
      const R = 0.47;
      if (d <= R) {
        const t = Math.max(0, Math.min(1, (x + y) / 2));
        cr = mix(0x2f, 0x1b, t); cg = mix(0x63, 0x40, t); cb = mix(0xc2, 0x82, t); ca = 1;
        // 进度环：白色 270°（从顶部起顺时针）
        const rr = 0.295, half = 0.045;
        if (Math.abs(d - rr) <= half) {
          let ang = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360; // 0=上，顺时针
          const onArc = ang <= 272;
          if (onArc) { const aa = 0.96; cr = mix(cr, 0xff, aa); cg = mix(cg, 0xff, aa); cb = mix(cb, 0xff, aa); }
          else { const aa = 0.30; cr = mix(cr, 0xff, aa); cg = mix(cg, 0xff, aa); cb = mix(cb, 0xff, aa); }
        }
        // 中心圆点
        if (d <= 0.075) { cr = 0xff; cg = 0xff; cb = 0xff; }
      }
      r += cr; g += cg; b += cb; a += ca;
    }
    const o = (py * S + px) * 4;
    out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n); out[o + 3] = Math.round(a / n * 255);
  }
  return out;
}

for (const [name, size] of [['icon.png', 256], ['tray.png', 32]]) {
  const png = encodePNG(size, size, draw(size));
  fs.writeFileSync(path.join(OUT, name), png);
  console.log('wrote', path.join('app', 'assets', name), png.length, 'bytes');
}
