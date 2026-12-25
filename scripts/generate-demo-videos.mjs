#!/usr/bin/env node
/**
 * Generates Omni Christmas & Holiday Edition presentation & demo videos into /public/demo/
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

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d', { alpha: false });
const logoImg = new Image();
logoImg.src = LOGO_SRC;
window.__logoReady = new Promise((r) => { logoImg.onload = r; });

// Deterministic gentle snowflakes
const FLAKES = Array.from({ length: 58 }, (_, i) => ({
  x: (i * 197.3) % 1280,
  y0: (i * 83.7) % 720,
  r: 1.4 + (i % 4) * 0.9,
  speed: 22 + (i % 5) * 9,
  sway: 12 + (i % 3) * 8,
  alpha: 0.22 + (i % 4) * 0.14,
  phase: i * 0.7,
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
      const p = (dt + 0.22) / 0.46; // 0 -> 1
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

function drawSparkBurst(cx, cy, t, period = 3.2) {
  const u = (t % period) / period;
  if (u > 0.72) return;
  const r = 18 + easeOutCubic(u / 0.72) * 110;
  const alpha = (1 - u / 0.72) * 0.65;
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
  // Rich deep pine obsidian backdrop with subtle crimson & champagne warmth
  const bg = ctx.createRadialGradient(920, 260, 80, 640, 360, 920);
  bg.addColorStop(0, '#123126');
  bg.addColorStop(0.55, '#091712');
  bg.addColorStop(1, '#050807');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);

  // Warm gold holiday halo at bottom-left
  const goldGlow = ctx.createRadialGradient(180, 620, 20, 180, 620, 420);
  goldGlow.addColorStop(0, 'rgba(212, 162, 42, 0.13)');
  goldGlow.addColorStop(1, 'rgba(212, 162, 42, 0)');
  ctx.fillStyle = goldGlow;
  ctx.fillRect(0, 0, 1280, 720);

  // Soft crimson glow top-right
  const redGlow = ctx.createRadialGradient(1160, 90, 10, 1160, 90, 340);
  redGlow.addColorStop(0, 'rgba(185, 28, 28, 0.16)');
  redGlow.addColorStop(1, 'rgba(185, 28, 28, 0)');
  ctx.fillStyle = redGlow;
  ctx.fillRect(0, 0, 1280, 720);

  // Falling snowflakes
  for (const f of FLAKES) {
    const x = (f.x + Math.sin(t * 0.9 + f.phase) * f.sway + 1280) % 1280;
    const y = (f.y0 + t * f.speed) % 720;
    ctx.fillStyle = 'rgba(255, 252, 245, ' + f.alpha + ')';
    ctx.beginPath();
    ctx.arc(x, y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMiniPineTree(cx, baseY, scale, t) {
  ctx.save();
  ctx.translate(cx, baseY);
  ctx.scale(scale, scale);

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath(); ctx.ellipse(0, 6, 46, 9, 0, 0, Math.PI * 2); ctx.fill();

  // Trunk
  ctx.fillStyle = '#5c3d28';
  roundRectPath(-9, -18, 18, 22, 4); ctx.fill();

  // 3 Pine tiers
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

  // Gold garland curve
  ctx.strokeStyle = '#e4b84a';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-24, -66); ctx.quadraticCurveTo(0, -50, 26, -64);
  ctx.moveTo(-36, -36); ctx.quadraticCurveTo(0, -18, 38, -32);
  ctx.stroke();

  // Ornaments (red + gold blinking softly)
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

  // Glowing star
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
  // Bow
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

  // Golden orbital ring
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
    { px: 0.35, py: 0.42, title: 'Boutique Étoile · −20 % Noël', holiday: true },
    { px: 0.62, py: 0.31, title: 'Pâtisserie Soleil', holiday: false },
    { px: 0.70, py: 0.52, title: 'Cadeaux Express Bè', holiday: true },
    { px: 0.24, py: 0.58, title: 'Marché Tokoin', holiday: false },
  ];
  pins.forEach((pin, idx) => {
    const pop = easeOutCubic((t - idx * 0.12) * 2.2);
    if (pop <= 0.02) return;
    const px = x + w * pin.px;
    const py = y + h * pin.py;
    const r = 10 * pop;
    if (idx === 0) {
      const ring = (t * 1.4) % 1;
      ctx.strokeStyle = 'rgba(185,28,28,' + (1 - ring) * 0.6 + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px, py, 14 + ring * 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = pin.holiday ? '#b91c1c' : '#143d30';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    if (pop > 0.7) {
      ctx.globalAlpha = clamp01((pop - 0.7) / 0.3);
      ctx.font = '700 12.5px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(pin.title).width + 22;
      ctx.fillStyle = pin.holiday ? '#b91c1c' : 'rgba(17,22,20,0.92)';
      roundRectPath(px - tw / 2, py - 42, tw, 26, 999); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(pin.title, px, py - 29);
      ctx.globalAlpha = 1;
    }
  });
  ctx.restore();

  ctx.strokeStyle = 'rgba(212,162,42,0.4)';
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

function drawTopBar(chapterLabel, rightBadge, progress01) {
  ctx.save();
  if (logoImg.complete && logoImg.naturalWidth > 0) {
    ctx.drawImage(logoImg, 44, 28, 36, 36);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 19px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('OMNI', 90, 47);

  // Holiday pill tag
  ctx.fillStyle = 'rgba(185,28,28,0.88)';
  roundRectPath(158, 33, 122, 28, 999); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('JOYEUX NOËL', 219, 48);

  if (chapterLabel) {
    ctx.textAlign = 'left';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    const w = ctx.measureText(chapterLabel).width + 26;
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.strokeStyle = 'rgba(212,162,42,0.32)';
    ctx.lineWidth = 1;
    roundRectPath(292, 33, w, 28, 999); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f3efe6';
    ctx.fillText(chapterLabel, 305, 48);
  }

  ctx.textAlign = 'right';
  ctx.font = '700 12px Inter, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(244,210,115,0.88)';
  ctx.fillText(rightBadge, 1236, 47);

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, 714, 1280, 6);
  const barGrad = ctx.createLinearGradient(0, 0, 1280, 0);
  barGrad.addColorStop(0, '#b91c1c');
  barGrad.addColorStop(0.5, '#d4a22a');
  barGrad.addColorStop(1, '#1e8e6e');
  ctx.fillStyle = barGrad;
  ctx.fillRect(0, 714, 1280 * clamp01(progress01), 6);
  ctx.restore();
}

function drawWarmCard(x, y, w, h, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(253,252,249,0.97)';
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRectPath(x, y, w, h, 22); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(212,162,42,0.32)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// =========================================================================
// TEASER (15 seconds = 450 frames) — Direct-Response Christmas Edition
// =========================================================================
window.renderTeaserFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  const cuts = [3.2, 7.2, 11.6];
  drawFestiveBg(t);

  if (t < 3.2) {
    const s = easeInOutCubic(t / 3.2);
    drawBlackOceanGlobe(890, 390, lerp(195, 268, easeOutCubic(t / 3.2)), lerp(-30, 1.22, s), lerp(18, 6.13, s), t * 1.15);
    drawMiniPineTree(1152, 565, lerp(0.92, 1.12, easeOutBack(t / 0.85)), t);
    drawGiftBox(1070, 535, 36, '#b91c1c', '#f5c542');

    const fade = easeOutCubic(t / 0.6);
    const slideX = lerp(-46, 0, easeOutCubic(t / 0.55));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(slideX, 0);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('JOYEUX NOËL · LOMÉ', 64, 206);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 58px Georgia, serif';
    ctx.fillText('Marre de courir', 64, 282);
    ctx.fillStyle = '#f5c542';
    ctx.fillText('pour rien ?', 64, 352);

    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 21px Inter, system-ui, sans-serif';
    ctx.fillText('Trouvez ce qui est vraiment disponible', 64, 418);
    ctx.fillText('autour de vous, avant de sortir.', 64, 448);
    ctx.restore();
  } else if (t < 7.2) {
    const localT = (t - 3.2) / 4.0;
    const mapSlide = lerp(60, 0, easeOutCubic(localT * 3.5));
    ctx.save();
    ctx.translate(mapSlide, 0);
    drawLomeStreetMap(520, 108, 696, 540, localT * 1.15);
    ctx.restore();

    const appear = easeOutCubic(localT * 3.8);
    const leftSlide = lerp(-42, 0, easeOutCubic(localT * 3.5));
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.translate(leftSlide, 0);
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('01 · STOCK OUVERT AUTOUR DE VOUS', 64, 178);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 44px Georgia, serif';
    ctx.fillText('Repérez vite.', 64, 234);
    ctx.fillStyle = '#f5c542';
    ctx.fillText('Comparez mieux.', 64, 286);

    drawWarmCard(64, 344, 416, 198, appear);
    ctx.fillStyle = '#111614';
    ctx.font = '800 20px Inter, system-ui, sans-serif';
    ctx.fillText('coffret cadeau Noël', 92, 396);
    ctx.fillStyle = '#b91c1c';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('4 boutiques ouvertes · < 3 km', 92, 428);

    const chips = ['Dispo en direct', 'Retrait / Livraison', '−20 %'];
    let cx = 92;
    for (let i = 0; i < chips.length; i++) {
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      const cw = ctx.measureText(chips[i]).width + 24;
      ctx.fillStyle = i === 0 ? '#143d30' : i === 2 ? '#fef2f2' : '#f4f2ec';
      roundRectPath(cx, 462, cw, 34, 999); ctx.fill();
      ctx.fillStyle = i === 0 ? '#ffffff' : i === 2 ? '#b91c1c' : '#111614';
      ctx.fillText(chips[i], cx + 12, 483);
      cx += cw + 8;
    }
    ctx.restore();
  } else if (t < 11.6) {
    const localT = (t - 7.2) / 4.4;
    const appear = easeOutCubic(localT * 3.8);
    drawLomeStreetMap(64, 118, 560, 520, 1);

    const cardSlide = lerp(52, 0, easeOutCubic(localT * 3.6));
    ctx.save();
    ctx.translate(cardSlide, 0);
    drawWarmCard(664, 118, 552, 520, appear);
    ctx.globalAlpha = appear;
    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('02 · UN SEUL CODE POUR TOUTE LA COMMANDE', 704, 168);

    ctx.fillStyle = '#111614';
    ctx.font = '800 32px Georgia, serif';
    ctx.fillText('Boutique Étoile · Tokoin', 704, 214);

    ctx.fillStyle = '#eaf5f1';
    roundRectPath(704, 236, 134, 28, 999); ctx.fill();
    ctx.fillStyle = '#143d30';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('Stock réservé', 722, 254);

    ctx.fillStyle = '#b91c1c';
    roundRectPath(848, 236, 118, 28, 999); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText('−20 % garanti', 866, 254);

    ctx.fillStyle = '#f4f2ec';
    roundRectPath(704, 286, 472, 88, 16); ctx.fill();
    ctx.fillStyle = '#111614';
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.fillText('Panier Fêtes Gourmet', 726, 320);
    ctx.fillStyle = '#143d30';
    ctx.font = '800 22px Inter, system-ui, sans-serif';
    ctx.fillText('12 000 F CFA', 726, 352);
    ctx.fillStyle = '#b91c1c';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Retrait ou livraison', 892, 351);

    drawQrMatrix(714, 412, 132, '#143d30');
    ctx.fillStyle = '#111614';
    ctx.font = '800 12.5px Inter, system-ui, sans-serif';
    ctx.fillText('CODE DE COMMANDE', 878, 434);
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText('OMN-4821', 878, 474);
    ctx.fillStyle = '#143d30';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('Bloque stock + remise', 878, 506);
    ctx.fillStyle = '#545b57';
    ctx.font = '500 13.5px Inter, system-ui, sans-serif';
    ctx.fillText('et suit toute votre commande.', 878, 530);
    ctx.restore();
  } else {
    const localT = (t - 11.6) / 3.4;
    const pop = easeOutBack(localT * 1.9);
    drawSparkBurst(640, 232, localT, 1.8);
    drawMiniPineTree(250, 560, 1.35, t);
    drawMiniPineTree(1030, 560, 1.35, t);
    drawGiftBox(310, 520, 42, '#b91c1c', '#f5c542');
    drawGiftBox(925, 522, 40, '#143d30', '#f5c542');

    ctx.save();
    ctx.globalAlpha = clamp01(localT * 2.8);
    if (logoImg.complete && logoImg.naturalWidth > 0) {
      const sz = 108 * lerp(0.75, 1, pop);
      ctx.drawImage(logoImg, 640 - sz / 2, 168, sz, sz);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText('OMNI VOUS SOUHAITE DE BELLES FÊTES', 640, 314);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 52px Georgia, serif';
    ctx.fillText('Joyeux Noël !', 640, 374);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.fillText('Trouvez avant de sortir. Bloquez votre remise.', 640, 424);

    const pulseScale = 1 + Math.sin(localT * 6.5) * 0.028;
    ctx.save();
    ctx.translate(640, 490);
    ctx.scale(pulseScale, pulseScale);
    ctx.fillStyle = '#b91c1c';
    roundRectPath(-185, -26, 370, 52, 999); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.fillText('omni.sparkafrika.online', 0, 7);
    ctx.restore();
    ctx.restore();
  }

  drawTransitionWipe(t, cuts);
  drawTopBar('15 secondes', 'NOËL · LOMÉ', p);
};

// =========================================================================
// FULL DEMO (35 seconds = 1050 frames) — Direct-Response Christmas Edition
// =========================================================================
window.renderFullDemoFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  const cuts = [6.2, 14.2, 22.6, 29.5];
  drawFestiveBg(t);

  if (t < 6.2) {
    const s = easeInOutCubic(t / 6.2);
    drawBlackOceanGlobe(925, 385, lerp(215, 272, s), lerp(-22, 1.22, s), lerp(16, 6.13, s), t * 0.95);
    drawMiniPineTree(1165, 575, 1.05, t);
    const fade = easeOutCubic(t / 0.65);
    const slideX = lerp(-40, 0, easeOutCubic(t / 0.55));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(slideX, 0);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('JOYEUX NOËL · LOMÉ EN FÊTES', 64, 152);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 46px Georgia, serif';
    ctx.fillText('Vos achats de Noël,', 64, 212);
    ctx.fillStyle = '#f5c542';
    ctx.fillText('sans courir partout.', 64, 268);
    ctx.fillStyle = 'rgba(255,255,255,0.84)';
    ctx.font = '500 18.5px Inter, system-ui, sans-serif';
    ctx.fillText('Boutiques, artisans et voisins : tout ce qui est ouvert près de vous.', 64, 318);

    drawWarmCard(64, 368, 508, 224, fade);
    ctx.fillStyle = '#111614';
    ctx.font = '800 15px Inter, system-ui, sans-serif';
    ctx.fillText('Que cherchez-vous aujourd’hui ?', 92, 410);
    const isPlace = t > 3.1;
    ctx.fillStyle = !isPlace ? '#143d30' : '#f4f2ec';
    roundRectPath(92, 432, 212, 40, 999); ctx.fill();
    ctx.fillStyle = isPlace ? '#143d30' : '#f4f2ec';
    roundRectPath(318, 432, 212, 40, 999); ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = !isPlace ? '#ffffff' : '#111614';
    ctx.fillText('Un cadeau ou produit', 198, 457);
    ctx.fillStyle = isPlace ? '#ffffff' : '#111614';
    ctx.fillText('Une boutique précise', 424, 457);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#545b57';
    ctx.font = '600 14px Inter, system-ui, sans-serif';
    ctx.fillText(isPlace ? 'Adresse · Offres ouvertes · Remise garantie' : 'Prix en F CFA · Quantité exacte · Tout près de chez vous', 92, 512);
    ctx.fillStyle = '#b91c1c';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('Fini les allers-retours inutiles pour les fêtes.', 92, 548);
    ctx.restore();
    drawTransitionWipe(t, cuts);
    drawTopBar('01 · Cherchez', '35 SECONDES', p);
  } else if (t < 14.2) {
    const localT = (t - 6.2) / 8.0;
    const appear = easeOutCubic(localT * 3.5);
    const slideX = lerp(48, 0, easeOutCubic(localT * 3.2));
    drawLomeStreetMap(64, 118, 520, 520, localT * 1.45);

    ctx.save();
    ctx.translate(slideX, 0);
    drawWarmCard(620, 118, 596, 520, appear);
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('02 · DEMANDEZ À PLUSIEURS BOUTIQUES D’UN COUP', 660, 166);
    ctx.fillStyle = '#111614';
    ctx.font = '800 32px Georgia, serif';
    ctx.fillText('Une seule demande.', 660, 212);
    ctx.fillText('Des vraies réponses.', 660, 250);

    const progressFill = easeOutCubic(clamp01(localT * 1.5));
    ctx.fillStyle = '#f4f2ec';
    roundRectPath(660, 282, 516, 16, 8); ctx.fill();
    ctx.fillStyle = '#143d30';
    roundRectPath(660, 282, 516 * progressFill, 16, 8); ctx.fill();
    ctx.fillStyle = '#111614';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText(Math.max(1, Math.round(progressFill * 12)) + ' boutiques près de vous ont reçu votre demande', 660, 326);

    const rows = [
      { name: 'Boutique Étoile · Tokoin', status: 'Dispo maintenant · retrait ou livraison', price: '12 000 F', discount: '−20 % Noël', delay: 0.12 },
      { name: 'Pâtisserie Soleil', status: 'Prêt dans 20 minutes', price: '9 500 F', discount: '−15 % Fêtes', delay: 0.34 },
      { name: 'Cadeaux Express · Bè', status: '3 coffrets disponibles', price: '14 000 F', discount: '−10 % Omni', delay: 0.54 },
    ];
    rows.forEach((r, idx) => {
      const rp = easeOutCubic((localT - r.delay) * 3.4);
      if (rp <= 0.02) return;
      const ry = 356 + idx * 82 + lerp(18, 0, rp);
      ctx.save();
      ctx.globalAlpha = appear * rp;
      ctx.fillStyle = '#f4f2ec';
      roundRectPath(660, ry, 516, 68, 14); ctx.fill();
      ctx.fillStyle = '#111614';
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      ctx.fillText(r.name, 680, ry + 26);
      ctx.fillStyle = '#143d30';
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.status, 680, ry + 49);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#111614';
      ctx.font = '800 16px Inter, system-ui, sans-serif';
      ctx.fillText(r.price, 1156, ry + 26);
      ctx.fillStyle = '#b91c1c';
      ctx.font = '800 12.5px Inter, system-ui, sans-serif';
      ctx.fillText(r.discount, 1156, ry + 49);
      ctx.restore();
    });
    ctx.restore();
    drawTransitionWipe(t, cuts);
    drawTopBar('02 · Comparez', '35 SECONDES', p);
  } else if (t < 22.6) {
    const localT = (t - 14.2) / 8.4;
    const appear = easeOutCubic(localT * 3.5);
    const scalePop = lerp(0.95, 1, easeOutCubic(localT * 3.2));
    ctx.save();
    ctx.translate(640, 380);
    ctx.scale(scalePop, scalePop);
    ctx.translate(-640, -380);
    drawWarmCard(64, 114, 1152, 530, appear);
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b91c1c';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('03 · UN CODE QUI SUIT TOUTE LA COMMANDE', 108, 166);
    ctx.fillStyle = '#111614';
    ctx.font = '800 34px Georgia, serif';
    ctx.fillText('Tout est confirmé avant votre départ.', 108, 212);

    const steps = ['Votre demande', 'Oui du vendeur', 'Chat & OMN-4821', 'Remise bloquée'];
    const activeIdx = Math.min(3, Math.floor(localT * 4.4));
    steps.forEach((st, i) => {
      const sx = 108 + i * 265;
      ctx.fillStyle = i <= activeIdx ? '#143d30' : '#ece9e2';
      roundRectPath(sx, 248, 245, 38, 999); ctx.fill();
      ctx.fillStyle = i <= activeIdx ? '#ffffff' : '#6c726f';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText((i + 1) + '. ' + st, sx + 18, 272);
    });

    ctx.fillStyle = '#f4f2ec';
    roundRectPath(108, 314, 520, 286, 18); ctx.fill();
    ctx.fillStyle = '#111614';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText('Chat direct avec la boutique', 134, 348);

    const msg1 = easeOutCubic(localT * 3.4);
    if (msg1 > 0.05) {
      ctx.font = '500 14px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#143d30';
      roundRectPath(134, 372, 412, 52, 14); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Bonjour, vous avez encore 2 coffrets ce soir ?', 152, 403);
    }
    const msg2 = easeOutCubic((localT - 0.24) * 3.4);
    if (msg2 > 0.05) {
      ctx.font = '600 14px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#d4d0c7';
      ctx.lineWidth = 1;
      roundRectPath(154, 442, 448, 56, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#111614';
      ctx.fillText('Oui ! Réservés pour vous. Retrait ou livraison !', 174, 475);
    }
    ctx.fillStyle = '#143d30';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Contact & itinéraire ouverts dès confirmation', 134, 558);

    ctx.fillStyle = '#0e2c22';
    roundRectPath(664, 314, 508, 286, 18); ctx.fill();
    drawQrMatrix(704, 358, 174, '#111614');
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 12.5px Inter, system-ui, sans-serif';
    ctx.fillText('VOTRE CODE DE COMMANDE', 924, 378);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText('OMN-4821', 924, 422);
    ctx.fillStyle = '#e5eae7';
    ctx.font = '500 14.5px Inter, system-ui, sans-serif';
    ctx.fillText('Stock réservé + remise −20 %', 924, 464);
    ctx.fillText('Retrait ou livraison', 924, 488);
    ctx.fillStyle = localT > 0.62 ? '#1e8e6e' : '#b91c1c';
    roundRectPath(924, 520, 212, 40, 999); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText(localT > 0.62 ? '✓ Commande validée !' : 'Suit toute la commande', 944, 545);
    ctx.restore();
    drawTransitionWipe(t, cuts);
    drawTopBar('03 · Chat & Code', '35 SECONDES', p);
  } else if (t < 29.5) {
    const localT = (t - 22.6) / 6.9;
    const appear = easeOutCubic(localT * 3.5);
    const slideY = lerp(28, 0, easeOutCubic(localT * 3.2));
    ctx.save();
    ctx.translate(0, slideY);
    drawWarmCard(64, 114, 1152, 530, appear);
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#143d30';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('04 · VENDRE & ACHETER PLUS SEREINEMENT', 108, 166);
    ctx.fillStyle = '#111614';
    ctx.font = '800 34px Georgia, serif';
    ctx.fillText('Acheteurs et vendeurs gagnent ensemble.', 108, 212);

    const benefits = [
      ['1', 'Pour les acheteurs', 'Vous ne sortez que lorsque le vendeur dit oui.'],
      ['2', 'Remises garanties', 'Votre code Omni bloque votre avantage en retrait ou livraison.'],
      ['3', 'Pour les vendeurs', 'Recevez des clients déjà prêts à commander près de chez vous.'],
      ['4', 'Zéro commission cachée', 'Encaissez en espèces ou Mobile Money comme d’habitude.'],
    ];
    benefits.forEach((tr, idx) => {
      const ty = 262 + idx * 80;
      const reached = idx <= Math.min(3, Math.floor(localT * 4.6));
      ctx.fillStyle = reached ? '#eaf5f1' : '#f4f2ec';
      roundRectPath(108, ty, 560, 66, 14); ctx.fill();
      ctx.fillStyle = reached ? '#143d30' : '#b91c1c';
      roundRectPath(124, ty + 16, 34, 34, 999); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tr[0], 141, ty + 38);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#111614';
      ctx.font = '800 16px Inter, system-ui, sans-serif';
      ctx.fillText(tr[1], 174, ty + 28);
      ctx.fillStyle = '#545b57';
      ctx.font = '500 13.5px Inter, system-ui, sans-serif';
      ctx.fillText(tr[2], 174, ty + 50);
    });

    ctx.fillStyle = '#0e2c22';
    roundRectPath(704, 262, 468, 306, 20); ctx.fill();
    drawMiniPineTree(1088, 535, 0.92, t);
    drawGiftBox(1010, 502, 34, '#b91c1c', '#f5c542');
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('SPÉCIAL FIN D’ANNÉE', 736, 304);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px Georgia, serif';
    ctx.fillText('Démarrez', 736, 352);
    ctx.fillText('gratuitement.', 736, 386);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '500 15px Inter, system-ui, sans-serif';
    ctx.fillText('Publiez vos offres de Noël', 736, 434);
    ctx.fillText('en moins de 2 minutes', 736, 458);
    ctx.fillText('directement depuis votre', 736, 482);
    ctx.fillText('téléphone.', 736, 506);
    ctx.restore();
    drawTransitionWipe(t, cuts);
    drawTopBar('04 · Pour tous', '35 SECONDES', p);
  } else {
    const localT = (t - 29.5) / 5.5;
    drawSparkBurst(640, 224, localT, 2.2);
    drawMiniPineTree(230, 565, 1.4, t);
    drawMiniPineTree(1050, 565, 1.4, t);
    drawGiftBox(295, 525, 44, '#b91c1c', '#f5c542');
    drawGiftBox(940, 528, 42, '#143d30', '#f5c542');

    const fade = easeOutCubic(localT * 2.4);
    const pop = easeOutBack(localT * 1.9);
    ctx.save();
    ctx.globalAlpha = fade;
    if (logoImg.complete && logoImg.naturalWidth > 0) {
      const sz = 110 * lerp(0.78, 1, pop);
      ctx.drawImage(logoImg, 640 - sz / 2, 148, sz, sz);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f5c542';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText('BELLES FÊTES DE FIN D’ANNÉE', 640, 304);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 50px Georgia, serif';
    ctx.fillText('Joyeux Noël avec Omni', 640, 366);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.fillText('Plus de temps pour vos proches. Moins de temps à chercher.', 640, 420);

    const pulseScale = 1 + Math.sin(localT * 5.8) * 0.024;
    ctx.save();
    ctx.translate(640, 501);
    ctx.scale(pulseScale, pulseScale);
    ctx.fillStyle = '#b91c1c';
    roundRectPath(-190, -27, 380, 54, 999); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.fillText('omni.sparkafrika.online', 0, 7);
    ctx.restore();
    ctx.restore();
    drawTransitionWipe(t, cuts);
    drawTopBar('05 · Joyeux Noël', '35 SECONDES', p);
  }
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
  await page.evaluate(() => window.__logoReady);

  await encodeVideo({
    page,
    fnName: 'renderTeaserFrame',
    durationSec: 15,
    fps: 30,
    outMp4: resolve(OUT_DIR, 'omni-teaser-15s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-teaser-poster.jpg'),
    posterSec: 1.8,
    cuts: [3.2, 7.2, 11.6],
  });

  await encodeVideo({
    page,
    fnName: 'renderFullDemoFrame',
    durationSec: 35,
    fps: 30,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster.jpg'),
    posterSec: 18.5,
    cuts: [6.2, 14.2, 22.6, 29.5],
  });
} finally {
  await browser.close();
}
