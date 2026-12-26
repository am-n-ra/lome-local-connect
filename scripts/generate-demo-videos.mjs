#!/usr/bin/env node
/**
 * Generates Omni holiday presentation & demo videos into /public/demo/
 * using headless Chromium Canvas rendering piped straight into /usr/bin/ffmpeg (H.264 + AAC).
 *
 * Outputs:
 *   - public/demo/omni-teaser-15s.mp4   (1280x720, 30fps, 15s)
 *   - public/demo/omni-teaser-poster.jpg
 *   - public/demo/omni-demo-35s.mp4     (1280x720, 30fps, 35s)
 *   - public/demo/omni-demo-poster.jpg
 */
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
if (!process.argv.includes('--legacy-silent')) {
  console.error(
    'Refusing to overwrite AI-voiced 3D videos with the legacy silent script. Run scripts/generate-demo-videos-3d.mjs instead, or pass --legacy-silent explicitly.',
  );
  process.exit(1);
}
const OUT_DIR = resolve(ROOT, 'public/demo');
mkdirSync(OUT_DIR, { recursive: true });

function loadSimplifiedPolygons(relPath, step = 1, maxRings = 999) {
  const rawText = readFileSync(resolve(ROOT, relPath), 'utf8').replace(/^\uFEFF/, '');
  const raw = JSON.parse(rawText);
  const polygons = [];
  for (const feat of raw.features ?? []) {
    const props = feat.properties ?? {};
    const name = props.NAME_0 || props.name || props.ADM0_NAME || props.ISO_A3 || '';
    const geom = feat.geometry;
    if (!geom) continue;
    const rawPolys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    for (const poly of rawPolys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      const pts = [];
      for (let i = 0; i < outer.length; i += step) {
        pts.push([Number(outer[i][0].toFixed(2)), Number(outer[i][1].toFixed(2))]);
      }
      if (pts.length >= 3) polygons.push({ name, pts });
      if (polygons.length >= maxRings) break;
    }
    if (polygons.length >= maxRings) break;
  }
  return polygons;
}

const africaPolys = loadSimplifiedPolygons('public/boundaries/africa.geojson', 5, 160);
const africaContinent = loadSimplifiedPolygons('public/boundaries/africa-continent.geojson', 2, 16);
const togoPolys = loadSimplifiedPolygons('public/boundaries/togo.geojson', 14, 12);
const logoDataUri = `data:image/png;base64,${readFileSync(resolve(ROOT, 'public/omni-logo-compact.png')).toString('base64')}`;
const logo3dNoelDataUri = `data:image/png;base64,${readFileSync(resolve(ROOT, 'public/demo/omni-logo-3d-noel.png')).toString('base64')}`;

const WORLD_OUTLINES = [
  [[-9,37],[-9,43],[-2,44],[2,49],[8,54],[10,58],[5,61],[15,69],[28,71],[42,66],[48,55],[40,46],[29,41],[23,38],[16,38],[12,44],[6,43],[0,39],[-5,36]],
  [[-6,50],[-5,55],[-3,58],[0,53],[1,51]],
  [[35,32],[42,42],[54,40],[62,55],[75,68],[105,73],[135,70],[165,65],[170,60],[142,53],[130,42],[122,38],[120,25],[108,20],[104,2],[98,14],[90,22],[80,8],[72,20],[62,25],[54,24],[45,13],[35,29]],
  [[96,5],[105,-6],[115,-8],[104,1]],
  [[130,31],[136,35],[141,41],[145,44],[139,36],[132,33]],
  [[114,-22],[122,-17],[136,-12],[142,-11],[153,-26],[150,-37],[138,-35],[125,-34],[115,-34]],
  [[-166,65],[-145,70],[-110,72],[-82,66],[-64,60],[-55,48],[-67,44],[-76,35],[-81,25],[-90,29],[-97,26],[-96,19],[-88,16],[-83,9],[-79,8],[-88,14],[-105,20],[-112,28],[-122,37],[-125,48],[-138,59],[-156,58]],
  [[-52,60],[-42,60],[-20,70],[-18,81],[-55,82],[-68,76],[-54,68]],
  [[-79,9],[-72,12],[-61,10],[-50,0],[-35,-6],[-38,-14],[-42,-23],[-52,-33],[-65,-42],[-68,-54],[-74,-50],[-72,-35],[-70,-18],[-81,-5],[-79,9]],
];

const SCENE_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #07140f; overflow: hidden; width: 1280px; height: 720px; }
  canvas { display: block; width: 1280px; height: 720px; }
</style>
</head>
<body>
<canvas id="c" width="1280" height="720"></canvas>
<script>
const AFRICA = ${JSON.stringify(africaPolys)};
const AFRICA_CONT = ${JSON.stringify(africaContinent)};
const TOGO = ${JSON.stringify(togoPolys)};
const WORLD = ${JSON.stringify(WORLD_OUTLINES)};
const LOGO_SRC = ${JSON.stringify(logoDataUri)};
const LOGO_3D_NOEL_SRC = ${JSON.stringify(logo3dNoelDataUri)};

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d', { alpha: false });
const logoImg = new Image();
const logo3dImg = new Image();
const p1 = new Promise((r) => { logoImg.onload = r; logoImg.onerror = r; });
const p2 = new Promise((r) => { logo3dImg.onload = r; logo3dImg.onerror = r; });
logoImg.src = LOGO_SRC;
logo3dImg.src = LOGO_3D_NOEL_SRC;
window.__assetsReady = Promise.all([p1, p2]);

// Deterministic gentle snowflakes
const FLAKES = Array.from({ length: 62 }, (_, i) => ({
  x: (i * 197.3) % 1280,
  y0: (i * 83.7) % 720,
  r: 1.4 + (i % 4) * 0.9,
  speed: 20 + (i % 5) * 9,
  sway: 12 + (i % 3) * 8,
  alpha: 0.20 + (i % 4) * 0.14,
  phase: i * 0.7,
  gold: i % 5 === 0,
}));

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutBack = (t) => {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
const easeInOutCubic = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

function drawTransitionWipe(t, cutTimes) {
  for (const ct of cutTimes) {
    const dt = t - ct;
    if (dt >= -0.22 && dt <= 0.24) {
      const p = (dt + 0.22) / 0.46;
      ctx.save();
      const xCenter = lerp(-360, 1640, easeInOutCubic(p));
      const bandW = 320;
      const grad = ctx.createLinearGradient(xCenter - bandW / 2, 0, xCenter + bandW / 2, 0);
      grad.addColorStop(0, 'rgba(185,28,28,0)');
      grad.addColorStop(0.32, 'rgba(185,28,28,0.88)');
      grad.addColorStop(0.55, 'rgba(245,197,66,0.92)');
      grad.addColorStop(0.76, 'rgba(20,61,48,0.85)');
      grad.addColorStop(1, 'rgba(20,61,48,0)');
      ctx.fillStyle = grad;
      ctx.translate(xCenter, 360);
      ctx.rotate(-0.22);
      ctx.fillRect(-bandW / 2, -620, bandW, 1240);
      ctx.restore();
      break;
    }
  }
}

function drawSparkBurst(cx, cy, t, period = 2.8) {
  const u = (t % period) / period;
  if (u > 0.72) return;
  const r = 36 + easeOutCubic(u / 0.72) * 116;
  const alpha = (1 - u / 0.72) * 0.62;
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + u * 0.4;
    ctx.fillStyle = i % 2 === 0 ? '#f5c542' : '#ffffff';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawFestiveBg(t) {
  const bg = ctx.createRadialGradient(900, 250, 80, 640, 360, 920);
  bg.addColorStop(0, '#133529');
  bg.addColorStop(0.55, '#091712');
  bg.addColorStop(1, '#050807');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);

  const goldGlow = ctx.createRadialGradient(180, 620, 20, 180, 620, 440);
  goldGlow.addColorStop(0, 'rgba(212, 162, 42, 0.14)');
  goldGlow.addColorStop(1, 'rgba(212, 162, 42, 0)');
  ctx.fillStyle = goldGlow;
  ctx.fillRect(0, 0, 1280, 720);

  const redGlow = ctx.createRadialGradient(1140, 90, 10, 1140, 90, 360);
  redGlow.addColorStop(0, 'rgba(185, 28, 28, 0.17)');
  redGlow.addColorStop(1, 'rgba(185, 28, 28, 0)');
  ctx.fillStyle = redGlow;
  ctx.fillRect(0, 0, 1280, 720);

  for (const f of FLAKES) {
    const x = (f.x + Math.sin(t * 0.9 + f.phase) * f.sway + 1280) % 1280;
    const y = (f.y0 + t * f.speed) % 720;
    ctx.fillStyle = f.gold
      ? 'rgba(245, 208, 104, ' + (f.alpha * 0.9) + ')'
      : 'rgba(255, 252, 245, ' + f.alpha + ')';
    ctx.beginPath();
    ctx.arc(x, y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMiniPineTree(cx, baseY, scale, t) {
  ctx.save();
  ctx.translate(cx, baseY);
  ctx.scale(scale, scale);

  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath(); ctx.ellipse(0, 6, 46, 9, 0, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = '#5c3d28';
  roundRectPath(-9, -18, 18, 22, 4); ctx.fill();

  const tiers = [
    { y: -12, w: 54, h: 48, c: '#114734' },
    { y: -44, w: 44, h: 44, c: '#165b43' },
    { y: -74, w: 32, h: 40, c: '#1e7456' },
  ];
  tiers.forEach((tr) => {
    ctx.fillStyle = tr.c;
    ctx.beginPath();
    ctx.moveTo(0, tr.y - tr.h);
    ctx.lineTo(tr.w, tr.y);
    ctx.quadraticCurveTo(0, tr.y + 8, -tr.w, tr.y);
    ctx.closePath();
    ctx.fill();
  });

  ctx.strokeStyle = '#e4b84a';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-24, -66); ctx.quadraticCurveTo(0, -50, 26, -64);
  ctx.moveTo(-36, -36); ctx.quadraticCurveTo(0, -18, 38, -32);
  ctx.stroke();

  const twinkle = 0.78 + Math.sin(t * 4.5) * 0.22;
  const baubles = [
    [-16, -54, '#dc2626'], [14, -48, '#fbbf24'], [0, -76, '#dc2626'],
    [-26, -24, '#fbbf24'], [18, -22, '#dc2626'], [-4, -36, '#ffffff'],
  ];
  baubles.forEach(([bx, by, col]) => {
    ctx.fillStyle = col;
    ctx.globalAlpha = col === '#fbbf24' ? twinkle : 0.95;
    ctx.beginPath(); ctx.arc(bx, by, 4.5, 0, Math.PI * 2); ctx.fill();
  });
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#f5c542';
  ctx.shadowColor = 'rgba(245, 197, 66, 0.85)';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 11 : 4.5;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, -118 + Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, -118 + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.restore();
}

function drawGiftBox(x, y, size, boxColor, ribbonColor) {
  ctx.save();
  ctx.fillStyle = boxColor;
  roundRectPath(x, y, size, size * 0.82, 6); ctx.fill();
  ctx.fillStyle = ribbonColor;
  ctx.fillRect(x + size * 0.44, y, size * 0.12, size * 0.82);
  ctx.fillRect(x, y + size * 0.34, size, size * 0.12);
  ctx.strokeStyle = ribbonColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x + size * 0.38, y - 3, size * 0.14, size * 0.08, -0.35, 0, Math.PI * 2);
  ctx.ellipse(x + size * 0.62, y - 3, size * 0.14, size * 0.08, 0.35, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function projectPoint(lon, lat, centerLon, centerLat, cx, cy, R) {
  const rad = Math.PI / 180;
  const lam = lon * rad;
  const phi = lat * rad;
  const lam0 = centerLon * rad;
  const phi0 = centerLat * rad;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosPhi0 = Math.cos(phi0);
  const sinPhi0 = Math.sin(phi0);
  const dLam = lam - lam0;
  const cosC = sinPhi0 * sinPhi + cosPhi0 * cosPhi * Math.cos(dLam);
  return {
    x: cx + R * cosPhi * Math.sin(dLam),
    y: cy - R * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * Math.cos(dLam)),
    cosC,
  };
}

function drawPolygonRing(pts, centerLon, centerLat, cx, cy, R, fillStyle, strokeStyle, lineWidth) {
  let started = false;
  let visibleCount = 0;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = projectPoint(pts[i][0], pts[i][1], centerLon, centerLat, cx, cy, R);
    if (p.cosC > -0.18) visibleCount++;
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dist = Math.hypot(dx, dy);
    let px = p.x;
    let py = p.y;
    if (p.cosC < 0 && dist > 1) {
      px = cx + (dx / dist) * R * 1.01;
      py = cy + (dy / dist) * R * 1.01;
    }
    if (!started) { ctx.moveTo(px, py); started = true; }
    else ctx.lineTo(px, py);
  }
  if (visibleCount < 2) return;
  ctx.closePath();
  if (fillStyle) { ctx.fillStyle = fillStyle; ctx.fill(); }
  if (strokeStyle) { ctx.strokeStyle = strokeStyle; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function drawBlackOceanGlobe(cx, cy, R, centerLon, centerLat, togoPulse = 0) {
  const halo = ctx.createRadialGradient(cx, cy, R * 0.88, cx, cy, R * 1.24);
  halo.addColorStop(0, 'rgba(212,162,42,0.16)');
  halo.addColorStop(0.5, 'rgba(30,142,110,0.09)');
  halo.addColorStop(1, 'rgba(5,8,7,0)');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2); ctx.fill();

  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();

  const oceanGrad = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.28, R * 0.1, cx, cy, R);
  oceanGrad.addColorStop(0, '#121816');
  oceanGrad.addColorStop(0.6, '#070a09');
  oceanGrad.addColorStop(1, '#020303');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  ctx.strokeStyle = 'rgba(212,162,42,0.14)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 180; lon += 30) {
    ctx.beginPath();
    let open = false;
    for (let lat = -80; lat <= 80; lat += 6) {
      const p = projectPoint(lon, lat, centerLon, centerLat, cx, cy, R);
      if (p.cosC > 0) { if (!open) { ctx.moveTo(p.x, p.y); open = true; } else ctx.lineTo(p.x, p.y); }
      else open = false;
    }
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    ctx.beginPath();
    let open = false;
    for (let lon = -180; lon <= 180; lon += 6) {
      const p = projectPoint(lon, lat, centerLon, centerLat, cx, cy, R);
      if (p.cosC > 0) { if (!open) { ctx.moveTo(p.x, p.y); open = true; } else ctx.lineTo(p.x, p.y); }
      else open = false;
    }
    ctx.stroke();
  }

  for (const ring of WORLD) drawPolygonRing(ring, centerLon, centerLat, cx, cy, R, '#f8faf8', '#0b0c0e', 1.3);
  for (const item of AFRICA_CONT) drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#ffffff', '#0b0c0e', 1.5);
  for (const item of AFRICA) drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#ffffff', '#0b0c0e', 1.2);
  for (const item of TOGO) drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#e4f7ef', '#143d30', 2.4);

  const spec = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.05, cx, cy, R);
  spec.addColorStop(0, 'rgba(255,255,255,0.12)');
  spec.addColorStop(0.55, 'rgba(255,255,255,0)');
  spec.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = spec;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.restore();

  ctx.strokeStyle = 'rgba(212,162,42,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  if (togoPulse > 0) {
    const p = projectPoint(1.22, 6.13, centerLon, centerLat, cx, cy, R);
    if (p.cosC > 0.08) {
      const ringR = 14 + (togoPulse % 1) * 34;
      const ringAlpha = (1 - (togoPulse % 1)) * 0.8;
      ctx.strokeStyle = 'rgba(220, 38, 38, ' + ringAlpha + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2); ctx.stroke();

      ctx.fillStyle = '#b91c1c';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
}

function drawLomeStreetMap(x, y, w, h, t) {
  ctx.save();
  roundRectPath(x, y, w, h, 24); ctx.clip();
  ctx.fillStyle = '#07120e';
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = '#fdfcf9';
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h * 0.67);
  ctx.bezierCurveTo(x + w * 0.65, y + h * 0.72, x + w * 0.35, y + h * 0.77, x, y + h * 0.80);
  ctx.closePath(); ctx.fill();

  ctx.strokeStyle = '#143d30';
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.14;
  for (let gx = 40; gx < w; gx += 46) {
    ctx.beginPath(); ctx.moveTo(x + gx, y); ctx.lineTo(x + gx - 35, y + h * 0.74); ctx.stroke();
  }
  for (let gy = 38; gy < h * 0.72; gy += 44) {
    ctx.beginPath(); ctx.moveTo(x, y + gy); ctx.lineTo(x + w, y + gy - 26); ctx.stroke();
  }
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(x + w * 0.12, y + h * 0.74); ctx.quadraticCurveTo(x + w * 0.45, y + h * 0.48, x + w * 0.86, y + h * 0.14); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h * 0.18); ctx.quadraticCurveTo(x + w * 0.52, y + h * 0.46, x + w * 0.90, y + h * 0.58); ctx.stroke();
  ctx.globalAlpha = 1;

  const pins = [
    { px: 0.34, py: 0.42, title: 'Boutique Étoile', holiday: true },
    { px: 0.62, py: 0.30, title: 'Pâtisserie Soleil', holiday: false },
    { px: 0.72, py: 0.54, title: 'Cadeaux Express', holiday: true },
    { px: 0.24, py: 0.59, title: 'Marché Tokoin', holiday: false },
  ];
  pins.forEach((pin, idx) => {
    const pop = easeOutCubic((t - idx * 0.14) * 2.4);
    if (pop <= 0.02) return;
    const px = x + w * pin.px;
    const py = y + h * pin.py;
    const r = 11 * pop;
    if (idx === 0) {
      const ring = (t * 1.2) % 1;
      ctx.strokeStyle = 'rgba(185,28,28,' + (1 - ring) * 0.55 + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px, py, 16 + ring * 30, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = pin.holiday ? '#b91c1c' : '#143d30';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    if (pop > 0.75) {
      ctx.globalAlpha = clamp01((pop - 0.75) / 0.25);
      ctx.font = '700 13.5px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(pin.title).width + 26;
      ctx.fillStyle = pin.holiday ? '#b91c1c' : 'rgba(17,22,20,0.92)';
      roundRectPath(px - tw / 2, py - 46, tw, 28, 999); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(pin.title, px, py - 32);
      ctx.globalAlpha = 1;
    }
  });
  ctx.restore();

  ctx.strokeStyle = 'rgba(212,162,42,0.38)';
  ctx.lineWidth = 1.6;
  roundRectPath(x, y, w, h, 24); ctx.stroke();
}

function drawQrMatrix(x, y, size, color = '#111614') {
  const cells = 11;
  const cell = size / cells;
  ctx.fillStyle = '#ffffff';
  roundRectPath(x - 10, y - 10, size + 20, size + 20, 12); ctx.fill();
  ctx.fillStyle = color;
  const pattern = [
    '11101010111','10100100101','11101110111','00001010000',
    '10110111010','01101001101','11010110110','00001100101',
    '11100111011','10101001100','11101101111'
  ];
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      if (pattern[r][c] === '1') ctx.fillRect(x + c * cell, y + r * cell, cell - 0.6, cell - 0.6);
    }
  }
}

function drawStepIcon(kind, cx, cy) {
  ctx.save();
  ctx.strokeStyle = '#143d30';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'search') {
    ctx.beginPath(); ctx.arc(cx - 3, cy - 3, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 7, cy + 7); ctx.lineTo(cx + 16, cy + 16); ctx.stroke();
  } else if (kind === 'check') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 17);
    ctx.lineTo(cx + 14, cy - 10);
    ctx.lineTo(cx + 12, cy + 5);
    ctx.quadraticCurveTo(cx, cy + 18, cx, cy + 18);
    ctx.quadraticCurveTo(cx, cy + 18, cx - 12, cy + 5);
    ctx.lineTo(cx - 14, cy - 10);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 1);
    ctx.lineTo(cx - 1, cy + 6);
    ctx.lineTo(cx + 8, cy - 5);
    ctx.stroke();
  } else if (kind === 'bag') {
    ctx.beginPath();
    ctx.roundRect(cx - 14, cy - 7, 28, 23, 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 7, 8, Math.PI, 0, false);
    ctx.stroke();
    ctx.fillStyle = '#b91c1c';
    ctx.beginPath(); ctx.arc(cx, cy + 5, 3.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawMinimalChrome(progress01) {
  ctx.save();
  if (logoImg.complete && logoImg.naturalWidth > 0) {
    ctx.drawImage(logoImg, 44, 26, 38, 38);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('OMNI', 92, 46);

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, 716, 1280, 4);
  const barGrad = ctx.createLinearGradient(0, 0, 1280, 0);
  barGrad.addColorStop(0, '#b91c1c');
  barGrad.addColorStop(0.5, '#d4a22a');
  barGrad.addColorStop(1, '#1e8e6e');
  ctx.fillStyle = barGrad;
  ctx.fillRect(0, 716, 1280 * clamp01(progress01), 4);
  ctx.restore();
}

function drawDarkCard(x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#0c231b';
  ctx.shadowColor = 'rgba(0,0,0,0.48)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 16;
  roundRectPath(x, y, w, h, 28); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(212,162,42,0.46)';
  ctx.lineWidth = 2;
  roundRectPath(x, y, w, h, 28); ctx.stroke();
  ctx.restore();
}

function drawWarmCard(x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#fdfcf9';
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  roundRectPath(x, y, w, h, 28); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(212,162,42,0.34)';
  ctx.lineWidth = 1.6;
  roundRectPath(x, y, w, h, 28); ctx.stroke();
  ctx.restore();
}

function drawClosingFrame(localT, t, title, subtitle) {
  const pop = easeOutBack(localT * 1.9);
  drawSparkBurst(640, 186, localT, 2.3);
  // Trees spaced cleanly from gift boxes so zero shapes overlap
  drawMiniPineTree(192, 566, 1.36, t);
  drawMiniPineTree(1088, 566, 1.36, t);
  drawGiftBox(288, 524, 44, '#b91c1c', '#f5c542');
  drawGiftBox(948, 524, 44, '#143d30', '#f5c542');

  ctx.save();
  ctx.translate(0, lerp(16, 0, easeOutCubic(localT * 3.2)));

  // Soft warm radial halo behind the Three.js 3D Santa-hat Eye-Pin
  const halo = ctx.createRadialGradient(640, 188, 18, 640, 188, 118);
  halo.addColorStop(0, 'rgba(245, 197, 66, 0.24)');
  halo.addColorStop(0.55, 'rgba(185, 28, 28, 0.12)');
  halo.addColorStop(1, 'rgba(9, 23, 18, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(640, 188, 118, 0, Math.PI * 2); ctx.fill();

  const heroImg = logo3dImg.complete && logo3dImg.naturalWidth > 0 ? logo3dImg : logoImg;
  if (heroImg.complete && heroImg.naturalWidth > 0) {
    const sz = 160 * lerp(0.84, 1, pop);
    ctx.drawImage(heroImg, 640 - sz / 2, 186 - sz / 2, sz, sz);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 52px Georgia, serif';
  ctx.fillText(title, 640, 336);

  if (subtitle) {
    ctx.fillStyle = '#f5c542';
    ctx.font = '600 22px Inter, system-ui, sans-serif';
    ctx.fillText(subtitle, 640, 388);
  }

  const ctaY = subtitle ? 464 : 428;
  const pulseScale = 1 + Math.sin(localT * 5.2) * 0.022;
  ctx.save();
  ctx.translate(640, ctaY);
  ctx.scale(pulseScale, pulseScale);
  ctx.fillStyle = '#b91c1c';
  roundRectPath(-186, -27, 372, 54, 999); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.fillText('omni.sparkafrika.online', 0, 1);
  ctx.restore();
  ctx.restore();
}

// =========================================================================
// TEASER (15 seconds = 450 frames) — One central idea per frame
// =========================================================================
window.renderTeaserFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  const cuts = [3.8, 7.6, 11.4];
  drawFestiveBg(t);

  if (t < 3.8) {
    const s = easeInOutCubic(t / 3.8);
    drawBlackOceanGlobe(640, 474, lerp(164, 196, easeOutCubic(t / 3.8)), lerp(-28, 1.22, s), lerp(16, 6.13, s), t * 1.1);

    ctx.save();
    ctx.translate(0, lerp(16, 0, easeOutCubic(t / 0.55)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 56px Georgia, serif';
    ctx.fillText('Joyeux Noël & belles fêtes', 640, 138);
    ctx.fillStyle = '#f5c542';
    ctx.font = '600 22px Inter, system-ui, sans-serif';
    ctx.fillText('Omni, votre regard sur les offres disponibles.', 640, 188);
    ctx.restore();
  } else if (t < 7.6) {
    const localT = (t - 3.8) / 3.8;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('Une remise pour vos fêtes.', 640, 122);

    drawDarkCard(280, 184, 720, 404);
    drawSparkBurst(640, 386, localT, 2.2);

    ctx.fillStyle = '#f5c542';
    ctx.font = '800 15px Inter, system-ui, sans-serif';
    ctx.fillText('OFFRE DE FIN D’ANNÉE · SANS PLAFOND', 640, 266);

    ctx.fillStyle = '#f5c542';
    ctx.font = '800 72px Georgia, serif';
    ctx.fillText('Remises libres', 640, 368);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillText('ex. −20 % · −50 % · jusqu’à −90 %', 640, 434);

    ctx.fillStyle = 'rgba(255,255,255,0.74)';
    ctx.font = '500 18px Inter, system-ui, sans-serif';
    ctx.fillText('Fixées par chaque vendeur · retrait ou livraison', 640, 496);
    ctx.restore();
  } else if (t < 11.4) {
    const localT = (t - 7.6) / 3.8;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('Comment fonctionne Omni ?', 640, 122);

    drawWarmCard(190, 184, 900, 412);

    const steps = [
      { kind: 'search', x: 350, title: '1. Cherchez', desc: 'Les offres ouvertes autour de vous' },
      { kind: 'check', x: 640, title: '2. Vérifiez', desc: 'Stock réel confirmé par la boutique' },
      { kind: 'bag', x: 930, title: '3. Commandez', desc: 'En retrait ou en livraison' },
    ];
    steps.forEach((st, idx) => {
      const pop = easeOutCubic((localT - idx * 0.14) * 3.8);
      if (pop <= 0.02) return;
      ctx.save();
      ctx.translate(0, lerp(16, 0, pop));
      ctx.fillStyle = '#f4f2ec';
      ctx.strokeStyle = 'rgba(20,61,48,0.14)';
      ctx.lineWidth = 1.4;
      roundRectPath(st.x - 122, 232, 244, 246, 22); ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#e5efe9';
      ctx.beginPath(); ctx.arc(st.x, 304, 38, 0, Math.PI * 2); ctx.fill();
      drawStepIcon(st.kind, st.x, 304);

      ctx.fillStyle = '#0c231b';
      ctx.font = '800 22px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(st.title, st.x, 384);

      ctx.fillStyle = '#4f5854';
      ctx.font = '500 15px Inter, system-ui, sans-serif';
      const words = st.desc.split(' ');
      let line1 = '';
      let line2 = '';
      for (const w of words) {
        if ((line1 + ' ' + w).trim().length <= 20) line1 = (line1 + ' ' + w).trim();
        else line2 = (line2 + ' ' + w).trim();
      }
      ctx.fillText(line1, st.x, 420);
      if (line2) ctx.fillText(line2, st.x, 442);
      ctx.restore();
    });

    ctx.fillStyle = '#143d30';
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.fillText('Avec votre code Omni, la remise des fêtes s’applique automatiquement.', 640, 536);
    ctx.restore();
  } else {
    const localT = (t - 11.4) / 3.6;
    drawClosingFrame(localT, t, 'Belles fêtes avec Omni', 'Omni, votre regard sur les offres disponibles.');
  }

  drawTransitionWipe(t, cuts);
  drawMinimalChrome(p);
};

// =========================================================================
// FULL DEMO (35 seconds = 1050 frames) — One central idea per frame
// =========================================================================
window.renderFullDemoFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  const cuts = [6.0, 12.0, 18.0, 24.0, 29.5];
  drawFestiveBg(t);

  if (t < 6.0) {
    const s = easeInOutCubic(t / 6.0);
    drawBlackOceanGlobe(640, 482, lerp(158, 188, s), lerp(-24, 1.22, s), lerp(16, 6.13, s), t * 0.95);

    ctx.save();
    ctx.translate(0, lerp(16, 0, easeOutCubic(t / 0.6)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 50px Georgia, serif';
    ctx.fillText('Omni, votre regard', 640, 126);
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 50px Georgia, serif';
    ctx.fillText('sur les offres disponibles.', 640, 186);
    ctx.fillStyle = 'rgba(255,255,255,0.84)';
    ctx.font = '500 19px Inter, system-ui, sans-serif';
    ctx.fillText('Joyeux Noël et belles fêtes de fin d’année', 640, 232);
    ctx.restore();
  } else if (t < 12.0) {
    const localT = (t - 6.0) / 6.0;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('Repérez ce qui est ouvert près de vous.', 640, 114);
    drawLomeStreetMap(170, 156, 940, 488, localT * 1.5);
    ctx.restore();
  } else if (t < 18.0) {
    const localT = (t - 12.0) / 6.0;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('La dispo réelle, confirmée par la boutique.', 640, 122);

    drawWarmCard(240, 184, 800, 412);

    const b1 = easeOutCubic(localT * 3.8);
    ctx.save();
    ctx.translate(0, lerp(16, 0, b1));
    ctx.fillStyle = '#143d30';
    roundRectPath(300, 248, 520, 74, 22); ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.fillText('Vous avez encore 2 coffrets ce soir ?', 332, 285);
    ctx.restore();

    if (localT > 0.22) {
      const b2 = easeOutCubic((localT - 0.22) * 3.8);
      ctx.save();
      ctx.translate(0, lerp(18, 0, b2));
      ctx.fillStyle = '#f3f1ea';
      ctx.strokeStyle = '#d5d0c4';
      ctx.lineWidth = 1.5;
      roundRectPath(440, 356, 540, 78, 22); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#111614';
      ctx.font = '700 20px Inter, system-ui, sans-serif';
      ctx.fillText('Oui, réservés pour vous.', 474, 395);
      ctx.restore();
    }

    if (localT > 0.48) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#143d30';
      ctx.font = '700 17px Inter, system-ui, sans-serif';
      ctx.fillText('✓ Quantité confirmée avant paiement', 640, 514);
    }
    ctx.restore();
  } else if (t < 24.0) {
    const localT = (t - 18.0) / 6.0;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('Commandez en retrait ou en livraison.', 640, 122);

    drawWarmCard(240, 184, 800, 412);

    // Order header
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('COMMANDE DE FÊTES', 300, 244);

    ctx.fillStyle = '#0c231b';
    ctx.font = '800 30px Georgia, serif';
    ctx.fillText('Panier Fêtes · 2 coffrets', 300, 286);

    ctx.fillStyle = '#55605b';
    ctx.font = '500 17px Inter, system-ui, sans-serif';
    ctx.fillText('Boutique Étoile · Lomé', 300, 322);

    // Divider
    ctx.strokeStyle = 'rgba(20,61,48,0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(300, 352); ctx.lineTo(980, 352); ctx.stroke();

    // Pickup / Delivery selector pills
    ctx.fillStyle = '#143d30';
    roundRectPath(300, 382, 224, 58, 16); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '800 19px Inter, system-ui, sans-serif';
    ctx.fillText('✓ Retrait boutique', 412, 411);

    ctx.fillStyle = '#f2efe8';
    ctx.strokeStyle = 'rgba(20,61,48,0.22)';
    ctx.lineWidth = 1.5;
    roundRectPath(544, 382, 212, 58, 16); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#143d30';
    ctx.fillText('Livraison locale', 650, 411);

    // Holiday discount callout on right
    ctx.fillStyle = '#fdf2f2';
    ctx.strokeStyle = 'rgba(185,28,28,0.28)';
    roundRectPath(776, 382, 204, 58, 16); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.fillText('Remise vendeur', 878, 411);

    // Footer payment line
    ctx.textAlign = 'left';
    ctx.fillStyle = '#4f5854';
    ctx.font = '600 17px Inter, system-ui, sans-serif';
    ctx.fillText('Paiement simple : espèces ou Mobile Money', 300, 514);
    ctx.restore();
  } else if (t < 29.5) {
    const localT = (t - 24.0) / 5.5;
    const slideY = lerp(26, 0, easeOutCubic(localT * 4.2));
    ctx.save();
    ctx.translate(0, slideY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Georgia, serif';
    ctx.fillText('Votre code débloque la remise des fêtes.', 640, 122);

    drawDarkCard(310, 184, 660, 412);
    drawQrMatrix(368, 290, 200, '#143d30');

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('OFFRE DE FIN D’ANNÉE', 622, 324);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 48px Inter, system-ui, sans-serif';
    ctx.fillText('OMN-4821', 622, 384);
    ctx.fillStyle = '#f5c542';
    ctx.font = '700 22px Inter, system-ui, sans-serif';
    ctx.fillText('Remise appliquée', 622, 436);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '500 16px Inter, system-ui, sans-serif';
    ctx.fillText('Selon l’offre du vendeur · stock réservé', 622, 476);
    ctx.restore();
  } else {
    const localT = (t - 29.5) / 5.5;
    drawClosingFrame(localT, t, 'Joyeux Noël & bonnes fêtes', 'Omni, votre regard sur les offres disponibles.');
  }

  drawTransitionWipe(t, cuts);
  drawMinimalChrome(p);
};
</script>
</body>
</html>`;

async function encodeVideo({ page, fnName, durationSec, fps, outMp4, outPoster, posterSec, cuts }) {
  const totalFrames = Math.round(durationSec * fps);
  const posterFrame = Math.round(posterSec * fps);
  console.log(`Rendering ${outMp4} (${totalFrames} frames @ ${fps}fps)...`);

  const tmpWav = `${outMp4}.tmp.wav`;
  console.log(`Synthesizing holiday soundtrack -> ${tmpWav}`);
  execFileSync('python3', [resolve(ROOT, 'scripts/generate-audio.py'), tmpWav, String(durationSec), cuts.join(',')], { stdio: 'inherit' });

  const ffmpegArgs = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-r', String(fps),
    '-i', 'pipe:0',
    '-i', tmpWav,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-profile:v', 'high',
    '-level', '4.0',
    '-pix_fmt', 'yuv420p',
    '-crf', '22',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    '-shortest',
    outMp4,
  ];

  const ff = spawn('ffmpeg', ffmpegArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderrTail = '';
  ff.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1200);
  });

  const ffDone = new Promise((resolveDone, rejectDone) => {
    ff.on('exit', (code) => {
      if (code === 0) resolveDone();
      else rejectDone(new Error(`ffmpeg exited ${code}: ${stderrTail}`));
    });
  });

  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      const b64 = await page.evaluate(
        ({ fn, f, tot }) => {
          window[fn](f, tot);
          return document.getElementById('c').toDataURL('image/jpeg', 0.9).slice(23);
        },
        { fn: fnName, f: frame, tot: totalFrames },
      );
      const buf = Buffer.from(b64, 'base64');
      if (frame === posterFrame) {
        await writeFile(outPoster, buf);
      }
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once('drain', r));
      }
    }
    ff.stdin.end();
    await ffDone;
  } finally {
    if (existsSync(tmpWav)) unlinkSync(tmpWav);
  }
  const stats = statSync(outMp4);
  console.log(`Done: ${outMp4} (${(stats.size / (1024 * 1024)).toFixed(2)} MB) + ${outPoster}`);
}

const execCandidates = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
].filter(Boolean);
const executablePath = execCandidates.find((p) => existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.setContent(SCENE_HTML, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.__assetsReady);

  await encodeVideo({
    page,
    fnName: 'renderTeaserFrame',
    durationSec: 15,
    fps: 30,
    outMp4: resolve(OUT_DIR, 'omni-teaser-15s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-teaser-poster.jpg'),
    posterSec: 1.9,
    cuts: [3.8, 7.6, 11.4],
  });

  await encodeVideo({
    page,
    fnName: 'renderFullDemoFrame',
    durationSec: 35,
    fps: 30,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster.jpg'),
    posterSec: 26.8,
    cuts: [6.0, 12.0, 18.0, 24.0, 29.5],
  });
} finally {
  await browser.close();
}
