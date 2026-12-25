#!/usr/bin/env node
/**
 * Generates Omni V2.8 presentation & demo videos into /public/demo/
 * using headless Chromium Canvas rendering piped straight into /usr/bin/ffmpeg (H.264 + AAC).
 *
 * Outputs:
 *   - public/demo/omni-teaser-15s.mp4   (1280x720, 30fps, 15s)
 *   - public/demo/omni-teaser-poster.jpg
 *   - public/demo/omni-demo-35s.mp4     (1280x720, 30fps, 35s)
 *   - public/demo/omni-demo-poster.jpg
 */
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = resolve(ROOT, 'public/demo');
mkdirSync(OUT_DIR, { recursive: true });

// Load genuine Africa polygons + Togo & Lomé geojson for cartographic fidelity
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

// Stylized continents (outside Africa) in clean lon/lat polygon loops for complete globe context
const WORLD_OUTLINES = [
  // Europe
  [[-9,37],[-9,43],[-2,44],[2,49],[8,54],[10,58],[5,61],[15,69],[28,71],[42,66],[48,55],[40,46],[29,41],[23,38],[16,38],[12,44],[6,43],[0,39],[-5,36]],
  // UK & Ireland
  [[-6,50],[-5,55],[-3,58],[0,53],[1,51]],
  // Eurasia & Middle East & India & SE Asia
  [[35,32],[42,42],[54,40],[62,55],[75,68],[105,73],[135,70],[165,65],[170,60],[142,53],[130,42],[122,38],[120,25],[108,20],[104,2],[98,14],[90,22],[80,8],[72,20],[62,25],[54,24],[45,13],[35,29]],
  // Indonesia / Japan / Australia silhouettes
  [[96,5],[105,-6],[115,-8],[104,1]],
  [[130,31],[136,35],[141,41],[145,44],[139,36],[132,33]],
  [[114,-22],[122,-17],[136,-12],[142,-11],[153,-26],[150,-37],[138,-35],[125,-34],[115,-34]],
  // North America
  [[-166,65],[-145,70],[-110,72],[-82,66],[-64,60],[-55,48],[-67,44],[-76,35],[-81,25],[-90,29],[-97,26],[-96,19],[-88,16],[-83,9],[-79,8],[-88,14],[-105,20],[-112,28],[-122,37],[-125,48],[-138,59],[-156,58]],
  // Greenland
  [[-52,60],[-42,60],[-20,70],[-18,81],[-55,82],[-68,76],[-54,68]],
  // South America
  [[-79,9],[-72,12],[-61,10],[-50,0],[-35,-6],[-38,-14],[-42,-23],[-52,-33],[-65,-42],[-68,-54],[-74,-50],[-72,-35],[-70,-18],[-81,-5],[-79,9]],
];

const SCENE_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #050608; overflow: hidden; width: 1280px; height: 720px; }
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

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutCubic = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

// Orthographic projection with smooth center + radius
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
  const x = cx + R * cosPhi * Math.sin(dLam);
  const y = cy - R * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * Math.cos(dLam));
  return { x, y, visible: cosC >= -0.05, cosC };
}

function drawPolygonRing(pts, centerLon, centerLat, cx, cy, R, fillStyle, strokeStyle, lineWidth) {
  let started = false;
  let visibleCount = 0;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = projectPoint(pts[i][0], pts[i][1], centerLon, centerLat, cx, cy, R);
    if (p.cosC > -0.18) visibleCount++;
    // Clamp slightly outside horizon onto globe rim for clean clipped look inside globe arc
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
  // Subtle outer corona
  const halo = ctx.createRadialGradient(cx, cy, R * 0.88, cx, cy, R * 1.24);
  halo.addColorStop(0, 'rgba(255,255,255,0.09)');
  halo.addColorStop(0.45, 'rgba(30,142,110,0.08)');
  halo.addColorStop(1, 'rgba(5,6,8,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  // Deep pure black ocean
  const oceanGrad = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.28, R * 0.1, cx, cy, R);
  oceanGrad.addColorStop(0, '#0d1015');
  oceanGrad.addColorStop(0.6, '#060709');
  oceanGrad.addColorStop(1, '#020203');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  // Graticules
  ctx.strokeStyle = 'rgba(255,255,255,0.075)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 180; lon += 30) {
    ctx.beginPath();
    let open = false;
    for (let lat = -80; lat <= 80; lat += 6) {
      const p = projectPoint(lon, lat, centerLon, centerLat, cx, cy, R);
      if (p.cosC > 0) {
        if (!open) { ctx.moveTo(p.x, p.y); open = true; }
        else ctx.lineTo(p.x, p.y);
      } else { open = false; }
    }
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    ctx.beginPath();
    let open = false;
    for (let lon = -180; lon <= 180; lon += 6) {
      const p = projectPoint(lon, lat, centerLon, centerLat, cx, cy, R);
      if (p.cosC > 0) {
        if (!open) { ctx.moveTo(p.x, p.y); open = true; }
        else ctx.lineTo(p.x, p.y);
      } else { open = false; }
    }
    ctx.stroke();
  }

  // Stylized global continents (pure white + black outline)
  for (const ring of WORLD) {
    drawPolygonRing(ring, centerLon, centerLat, cx, cy, R, '#ffffff', '#0b0c0e', 1.4);
  }
  // True cartographic Africa continent + countries with crisp black borders
  for (const item of AFRICA_CONT) {
    drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#ffffff', '#0b0c0e', 1.6);
  }
  for (const item of AFRICA) {
    drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#ffffff', '#0b0c0e', 1.25);
  }
  // Highlight Togo cleanly with emerald accent border
  for (const item of TOGO) {
    drawPolygonRing(item.pts, centerLon, centerLat, cx, cy, R, '#ecfaf5', '#1e8e6e', 2.2);
  }

  // Subtle top specular rim inside sphere
  const spec = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.05, cx, cy, R);
  spec.addColorStop(0, 'rgba(255,255,255,0.12)');
  spec.addColorStop(0.55, 'rgba(255,255,255,0)');
  spec.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = spec;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  ctx.restore();

  // Crisp sphere rim
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  // Live Lomé / West Africa verified nodes
  if (togoPulse > 0) {
    const nodes = [
      { lon: 1.22, lat: 6.13, label: 'Lomé · Tokoin', emerald: true, primary: true },
      { lon: 1.18, lat: 6.20, label: 'Adidogomé', emerald: true },
      { lon: 1.32, lat: 6.15, label: 'Baguida', emerald: true },
      { lon: -0.19, lat: 5.60, label: 'Accra', emerald: false },
      { lon: 2.39, lat: 6.37, label: 'Cotonou', emerald: true },
      { lon: 3.38, lat: 6.52, label: 'Lagos', emerald: false },
    ];
    for (const node of nodes) {
      const p = projectPoint(node.lon, node.lat, centerLon, centerLat, cx, cy, R);
      if (p.cosC <= 0.08) continue;
      if (node.primary) {
        const ringR = 14 + (togoPulse % 1) * 32;
        const ringAlpha = (1 - (togoPulse % 1)) * 0.7;
        ctx.strokeStyle = 'rgba(30, 142, 110, ' + ringAlpha + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = node.emerald ? '#1e8e6e' : '#0f0f0f';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, node.primary ? 7.5 : 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

function drawLomeStreetMap(x, y, w, h, zoomFactor, t) {
  ctx.save();
  roundRectPath(x, y, w, h, 24);
  ctx.clip();
  // Pure dark ocean along the south coast + bright white land plateau above coastline
  ctx.fillStyle = '#050608';
  ctx.fillRect(x, y, w, h);

  // Coastline runs diagonally across bottom 28%
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h * 0.67);
  ctx.bezierCurveTo(x + w * 0.65, y + h * 0.72, x + w * 0.35, y + h * 0.77, x, y + h * 0.80);
  ctx.closePath();
  ctx.fill();

  // Subtle city grid + arterial avenues
  ctx.strokeStyle = '#0b0c0e';
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.14;
  for (let gx = 40; gx < w; gx += 46) {
    ctx.beginPath(); ctx.moveTo(x + gx, y); ctx.lineTo(x + gx - 35, y + h * 0.74); ctx.stroke();
  }
  for (let gy = 38; gy < h * 0.72; gy += 44) {
    ctx.beginPath(); ctx.moveTo(x, y + gy); ctx.lineTo(x + w, y + gy - 26); ctx.stroke();
  }
  // Boulevard du 13 Janvier / Route d'Atakpamé crisp black borders
  ctx.globalAlpha = 0.38;
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(x + w * 0.12, y + h * 0.74); ctx.quadraticCurveTo(x + w * 0.45, y + h * 0.48, x + w * 0.86, y + h * 0.14); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + w * 0.18, y + h * 0.18); ctx.quadraticCurveTo(x + w * 0.52, y + h * 0.46, x + w * 0.90, y + h * 0.58); ctx.stroke();
  ctx.globalAlpha = 1;

  // Map pins popping in
  const pins = [
    { px: 0.36, py: 0.42, title: 'Épicerie Chez Afi', badge: 'En stock · −20 %', verified: true },
    { px: 0.58, py: 0.32, title: 'Marché Tokoin', badge: 'Vérifié', verified: true },
    { px: 0.69, py: 0.51, title: 'Boutique Akodessewa', badge: 'À valider', verified: false },
    { px: 0.25, py: 0.56, title: 'Dépôt Hanoukopé', badge: 'En stock', verified: true },
  ];
  pins.forEach((pin, idx) => {
    const pop = easeOutCubic((t - idx * 0.12) * 2.2);
    if (pop <= 0.02) return;
    const px = x + w * pin.px;
    const py = y + h * pin.py;
    const r = (pin.verified ? 11 : 9) * pop;
    if (idx === 0) {
      const ring = ((t * 1.4) % 1);
      ctx.strokeStyle = 'rgba(30,142,110,' + (1 - ring) * 0.55 + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px, py, 14 + ring * 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = pin.verified ? '#1e8e6e' : '#0f0f0f';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    if (pop > 0.7) {
      ctx.globalAlpha = clamp01((pop - 0.7) / 0.3);
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(pin.title).width + 24;
      ctx.fillStyle = 'rgba(15,15,15,0.92)';
      roundRectPath(px - tw / 2, py - 42, tw, 26, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pin.title, px, py - 29);
      ctx.globalAlpha = 1;
    }
  });
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  roundRectPath(x, y, w, h, 24);
  ctx.stroke();
}

function drawQrMatrix(x, y, size, color = '#0f0f0f') {
  const cells = 11;
  const cell = size / cells;
  ctx.fillStyle = '#ffffff';
  roundRectPath(x - 10, y - 10, size + 20, size + 20, 12);
  ctx.fill();
  ctx.fillStyle = color;
  // Deterministic crisp QR-style matrix
  const pattern = [
    '11101010111','10100100101','11101110111','00001010000',
    '10110111010','01101001101','11010110110','00001100101',
    '11100111011','10101001100','11101101111'
  ];
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      if (pattern[r][c] === '1') {
        ctx.fillRect(x + c * cell, y + r * cell, cell - 0.6, cell - 0.6);
      }
    }
  }
}

function drawTopBar(chapterLabel, timeBadge, progress01) {
  // Minimal monochrome HUD header
  ctx.save();
  if (logoImg.complete && logoImg.naturalWidth > 0) {
    ctx.drawImage(logoImg, 44, 30, 34, 34);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('OMNI', 88, 48);

  if (chapterLabel) {
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    const w = ctx.measureText(chapterLabel).width + 28;
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    roundRectPath(162, 34, w, 28, 8);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e5e9e7';
    ctx.fillText(chapterLabel, 176, 48);
  }

  ctx.textAlign = 'right';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.56)';
  ctx.fillText(timeBadge, 1236, 48);

  // Thin progress hairline at very bottom
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, 715, 1280, 5);
  ctx.fillStyle = '#1e8e6e';
  ctx.fillRect(0, 715, 1280 * clamp01(progress01), 5);
  ctx.restore();
}

function drawGlassCard(x, y, w, h, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  roundRectPath(x, y, w, h, 20);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// =========================================================================
// TEASER (15 seconds = 450 frames)
// =========================================================================
window.renderTeaserFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, 1280, 720);

  if (t < 3.8) {
    const s = easeInOutCubic(t / 3.8);
    const spinLon = lerp(-34, 1.22, s);
    const spinLat = lerp(18, 6.13, s);
    const R = lerp(225, 290, easeOutCubic(t / 3.8));
    drawBlackOceanGlobe(840, 385, R, spinLon, spinLat, t > 1.5 ? t * 0.8 : 0);

    const fade = easeOutCubic(t / 1.1);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('INDEX COMMERCIAL VIVANT · LOMÉ & AFRIQUE', 64, 215);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px Inter, system-ui, sans-serif';
    ctx.fillText('Chaque lieu.', 64, 285);
    ctx.fillText('Chaque offre.', 64, 348);
    ctx.fillStyle = '#1e8e6e';
    ctx.fillText('En stock réel.', 64, 411);

    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '500 19px Inter, system-ui, sans-serif';
    ctx.fillText('Commerces fixes, particuliers et vendeurs', 64, 466);
    ctx.fillText('mobiles réunis sur un globe unifié.', 64, 494);
    ctx.restore();
  } else if (t < 8.2) {
    const localT = (t - 3.8) / 4.4;
    const zoom = easeInOutCubic(localT);
    // Live Lomé vector canvas + search bar
    drawLomeStreetMap(520, 108, 696, 540, zoom, localT);

    const appear = easeOutCubic(localT * 3);
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('01 · RECHERCHE CONTEXTUELLE', 64, 178);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 40px Inter, system-ui, sans-serif';
    ctx.fillText('Trouvez ce qui', 64, 230);
    ctx.fillText('existe autour', 64, 276);
    ctx.fillText('de vous.', 64, 322);

    // Simulated floating search & constraints box
    drawGlassCard(64, 370, 416, 178, appear);
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.fillText('riz parfumé 5 kg', 92, 416);
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('4 lieux disponibles · < 3 km', 92, 444);

    // Clean filter badges
    const chips = ['En stock', 'Retrait ou livraison', 'Offre'];
    let cx = 92;
    for (let i = 0; i < chips.length; i++) {
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      const cw = ctx.measureText(chips[i]).width + 24;
      ctx.fillStyle = i === 0 ? '#0f0f0f' : '#f3f4f3';
      roundRectPath(cx, 474, cw, 34, 8); ctx.fill();
      ctx.fillStyle = i === 0 ? '#ffffff' : '#0f0f0f';
      ctx.fillText(chips[i], cx + 12, 496);
      cx += cw + 10;
    }
    ctx.restore();
  } else if (t < 12.2) {
    const localT = (t - 8.2) / 4.0;
    const appear = easeOutCubic(localT * 3);
    drawLomeStreetMap(64, 118, 560, 520, 1, 1);

    drawGlassCard(664, 118, 552, 520, appear);
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('02 · TRANSACTION ROOM & QR OMNI', 704, 168);

    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 30px Inter, system-ui, sans-serif';
    ctx.fillText('Épicerie Chez Afi', 704, 212);

    // Status + Promo pill cleanly wrapped
    ctx.fillStyle = '#e7f5f0';
    roundRectPath(704, 234, 108, 28, 7); ctx.fill();
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('Confirmée', 722, 252);

    ctx.fillStyle = '#0f0f0f';
    roundRectPath(822, 234, 120, 28, 7); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText('−20 % Omni', 842, 252);

    // Offer price + live freshness
    ctx.fillStyle = '#f6f7f6';
    roundRectPath(704, 284, 472, 86, 14); ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.fillText('Riz parfumé local 5 kg', 726, 318);
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 22px Inter, system-ui, sans-serif';
    ctx.fillText('5 200 F CFA', 726, 350);
    ctx.fillStyle = '#737875';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('Frais 4 h · 3 sacs alloués', 874, 349);

    // QR + Express code
    drawQrMatrix(714, 412, 132, '#0f0f0f');
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('CODE EXPRESS CLIENT', 878, 434);
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText('OMN-4821', 878, 474);
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('Usage unique vérifié en caisse', 878, 506);
    ctx.fillStyle = '#5a605d';
    ctx.font = '500 13px Inter, system-ui, sans-serif';
    ctx.fillText('Chat direct + remise instantanée', 878, 532);
    ctx.restore();
  } else {
    const localT = (t - 12.2) / 2.8;
    const pop = easeOutCubic(localT * 1.8);
    drawBlackOceanGlobe(640, 360, 460, 1.22, 6.13, 0);
    ctx.fillStyle = 'rgba(5,6,8,0.72)';
    ctx.fillRect(0, 0, 1280, 720);

    ctx.save();
    ctx.globalAlpha = pop;
    if (logoImg.complete && logoImg.naturalWidth > 0) {
      const sz = 104 * lerp(0.85, 1, pop);
      ctx.drawImage(logoImg, 640 - sz / 2, 185, sz, sz);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 44px Inter, system-ui, sans-serif';
    ctx.fillText('Cherchez. Vérifiez. Économisez.', 640, 355);
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '700 22px Inter, system-ui, sans-serif';
    ctx.fillText('L’offre locale, prouvée sur le terrain.', 640, 405);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundRectPath(455, 452, 370, 46, 12); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.fillText('omni.sparkafrika.online · Lomé', 640, 480);
    ctx.restore();
  }

  drawTopBar('Teaser 15 s', 'LOMÉ · PILOTE ACTIF', p);
};

// =========================================================================
// FULL DEMO (35 seconds = 1050 frames)
// =========================================================================
window.renderFullDemoFrame = function(frame, totalFrames) {
  const t = frame / 30;
  const p = frame / (totalFrames - 1);
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, 1280, 720);

  if (t < 7.0) {
    // Chapter 1: Black-ocean globe + Offer vs Entity search
    const s = easeInOutCubic(t / 7.0);
    drawBlackOceanGlobe(890, 375, lerp(230, 290, s), lerp(-22, 1.22, s), lerp(16, 6.13, s), t * 0.7);
    const fade = easeOutCubic(t / 1.0);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('CHAPITRE 01 · DÉCOUVRIR SUR LE GLOBE', 64, 155);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px Inter, system-ui, sans-serif';
    ctx.fillText('Chercher une offre', 64, 212);
    ctx.fillText('ou une entité.', 64, 264);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '500 18px Inter, system-ui, sans-serif';
    ctx.fillText('Un seul index pour les commerces, les particuliers et les vendeurs ambulants.', 64, 316);

    drawGlassCard(64, 368, 496, 224, fade);
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 15px Inter, system-ui, sans-serif';
    ctx.fillText('Recherche unifiée', 92, 410);
    // Toggle pills inside card
    const isEntity = t > 3.6;
    ctx.fillStyle = !isEntity ? '#0f0f0f' : '#eef0ef';
    roundRectPath(92, 430, 180, 38, 10); ctx.fill();
    ctx.fillStyle = isEntity ? '#0f0f0f' : '#eef0ef';
    roundRectPath(282, 430, 180, 38, 10); ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = !isEntity ? '#ffffff' : '#0f0f0f';
    ctx.fillText('Chercher une offre', 182, 454);
    ctx.fillStyle = isEntity ? '#ffffff' : '#0f0f0f';
    ctx.fillText('Chercher une entité', 372, 454);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#5a605d';
    ctx.font = '600 14px Inter, system-ui, sans-serif';
    ctx.fillText(isEntity ? 'Identité · Réputation · Toutes ses offres liées' : 'Quantité · Budget F CFA · Retrait / Livraison · Rayon 25 km', 92, 504);
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('Carte monochrome haute lisibilité · Océans noirs', 92, 544);
    ctx.restore();
    drawTopBar('01 · Découverte & Globe', 'DÉMO 35 S', p);
  } else if (t < 15.0) {
    // Chapter 2: Bulk calibration & live parallel ping
    const localT = (t - 7.0) / 8.0;
    const appear = easeOutCubic(localT * 3);
    drawLomeStreetMap(64, 118, 520, 520, 1, localT * 1.5);

    drawGlassCard(620, 118, 596, 520, appear);
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('CHAPITRE 02 · DEMANDE GROUPÉE (BULK)', 660, 166);
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText('Interroger jusqu’à 100', 660, 212);
    ctx.fillText('entités en parallèle.', 660, 250);

    // Calibration bar
    const progressFill = easeOutCubic(clamp01(localT * 1.4));
    ctx.fillStyle = '#eef0ef';
    roundRectPath(660, 282, 516, 18, 9); ctx.fill();
    ctx.fillStyle = '#1e8e6e';
    roundRectPath(660, 282, 516 * progressFill, 18, 9); ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('1 crédit Bulk calibré : ' + Math.round(progressFill * 24) + ' vendeurs pertinents interrogés', 660, 326);

    const rows = [
      { name: 'Épicerie Chez Afi · Tokoin', status: 'En stock auto (Pro)', price: '5 200 F', discount: '−20 % Omni', delay: 0.15 },
      { name: 'Boutique Akodessewa', status: 'Réponse live · 42 s', price: '5 500 F', discount: '−12 % Omni', delay: 0.38 },
      { name: 'Dépôt Hanoukopé', status: 'Disponible (3 unités)', price: '5 800 F', discount: '−10 % Omni', delay: 0.58 },
    ];
    rows.forEach((r, idx) => {
      const rp = easeOutCubic((localT - r.delay) * 3);
      if (rp <= 0.02) return;
      const ry = 356 + idx * 82;
      ctx.save();
      ctx.globalAlpha = appear * rp;
      ctx.fillStyle = '#f5f6f5';
      roundRectPath(660, ry, 516, 68, 12); ctx.fill();
      ctx.fillStyle = '#0f0f0f';
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      ctx.fillText(r.name, 680, ry + 26);
      ctx.fillStyle = '#1e8e6e';
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.status, 680, ry + 49);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#0f0f0f';
      ctx.font = '800 16px Inter, system-ui, sans-serif';
      ctx.fillText(r.price, 1156, ry + 26);
      ctx.fillStyle = '#0f0f0f';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(r.discount, 1156, ry + 49);
      ctx.restore();
    });
    ctx.restore();
    drawTopBar('02 · Demandes Bulk', 'DÉMO 35 S', p);
  } else if (t < 23.0) {
    // Chapter 3: Transaction Room + Timeline + Code Omni anti-replay
    const localT = (t - 15.0) / 8.0;
    const appear = easeOutCubic(localT * 3);
    drawGlassCard(64, 114, 1152, 530, appear);
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('CHAPITRE 03 · TRANSACTION ROOM VERROUILLÉE', 108, 166);
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText('De la discussion à la preuve QR au comptoir.', 108, 212);

    // 4-step timeline
    const steps = ['Intention', 'Accord prix', 'Code/QR OMN-4821', 'Remise & Note'];
    const activeIdx = Math.min(3, Math.floor(localT * 4.2));
    steps.forEach((st, i) => {
      const sx = 108 + i * 265;
      ctx.fillStyle = i <= activeIdx ? '#1e8e6e' : '#e6e8e7';
      roundRectPath(sx, 248, 245, 38, 10); ctx.fill();
      ctx.fillStyle = i <= activeIdx ? '#ffffff' : '#6c726f';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText((i + 1) + '. ' + st, sx + 16, 272);
    });

    // Left: Chat messages
    ctx.fillStyle = '#f5f6f5';
    roundRectPath(108, 314, 520, 286, 16); ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('Chat direct lié à la transaction', 134, 348);

    const msg1 = easeOutCubic(localT * 3);
    if (msg1 > 0.05) {
      const m1Text = 'Bonjour, je passe dans 15 min pour 2 sacs.';
      ctx.font = '500 14px Inter, system-ui, sans-serif';
      const w1 = Math.min(440, ctx.measureText(m1Text).width + 38);
      ctx.fillStyle = '#0f0f0f';
      roundRectPath(134, 372, w1, 52, 12); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(m1Text, 152, 403);
    }
    const msg2 = easeOutCubic((localT - 0.25) * 3);
    if (msg2 > 0.05) {
      const m2Text = 'Parfait ! Mis de côté au comptoir. Présentez le code.';
      ctx.font = '600 14px Inter, system-ui, sans-serif';
      const w2 = Math.min(446, ctx.measureText(m2Text).width + 38);
      const bx2 = Math.max(134, 602 - w2);
      ctx.fillStyle = '#e7f5f0';
      roundRectPath(bx2, 442, w2, 56, 12); ctx.fill();
      ctx.fillStyle = '#0f3d2f';
      ctx.fillText(m2Text, bx2 + 18, 475);
    }
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Contact vendeur révélé · Itinéraire guidé débloqué', 134, 558);

    // Right: QR + Anti-replay token
    ctx.fillStyle = '#0f0f0f';
    roundRectPath(664, 314, 508, 286, 18); ctx.fill();
    drawQrMatrix(704, 358, 174, '#0f0f0f');
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('CODE ANTI-REJEU · USAGE UNIQUE', 924, 378);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText('OMN-4821', 924, 422);
    ctx.fillStyle = '#d3dbd7';
    ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText('Avantage −20 % appliqué', 924, 464);
    ctx.fillText('Espèces ou Mobile Money', 924, 488);
    ctx.fillStyle = '#1e8e6e';
    roundRectPath(924, 520, 212, 38, 9); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText(localT > 0.65 ? '✓ Validé par vendeur' : 'Prêt pour le scan caisse', 944, 544);
    ctx.restore();
    drawTopBar('03 · Transaction Room & QR', 'DÉMO 35 S', p);
  } else if (t < 29.5) {
    // Chapter 4: Seller Workspace, Trust Ladder 0 -> 4, Freshness & Geofence
    const localT = (t - 23.0) / 6.5;
    const appear = easeOutCubic(localT * 3);
    drawGlassCard(64, 114, 1152, 530, appear);
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText('CHAPITRE 04 · VENDEUR & CONFIANCE PROUVÉE', 108, 166);
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText('Une échelle de confiance de 0 à 4, gagnée par les ventes.', 108, 212);

    const tiers = [
      ['0', 'Non revendiquée', 'Fiche issue du terrain sans gérant déclaré'],
      ['1', 'Déclarée', 'Un responsable a ouvert ou revendiqué le lieu'],
      ['2', 'Revue en cours', 'Preuves soumises à l’équipe terrain Omni'],
      ['3', 'Confirmée', '1re vente tracée ou visite terrain conforme'],
      ['4', 'Éprouvée', '3 ventes distinctes validées · Bonus débloqué'],
    ];
    tiers.forEach((tr, idx) => {
      const ty = 250 + idx * 70;
      const reached = idx <= Math.min(4, Math.floor(localT * 5.2));
      ctx.fillStyle = reached ? '#e7f5f0' : '#f5f6f5';
      roundRectPath(108, ty, 560, 58, 12); ctx.fill();
      ctx.fillStyle = reached ? '#1e8e6e' : '#0f0f0f';
      roundRectPath(122, ty + 13, 32, 32, 8); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tr[0], 138, ty + 34);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f0f0f';
      ctx.font = '700 15px Inter, system-ui, sans-serif';
      ctx.fillText(tr[1], 170, ty + 24);
      ctx.fillStyle = '#5a605d';
      ctx.font = '500 13px Inter, system-ui, sans-serif';
      ctx.fillText(tr[2], 170, ty + 44);
    });

    // Right cards: Freshness + Geofence + Pro Auto
    ctx.fillStyle = '#0f0f0f';
    roundRectPath(704, 250, 468, 170, 16); ctx.fill();
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 12px Inter, system-ui, sans-serif';
    ctx.fillText('FRAÎCHEUR & DISPO AUTO PRO', 734, 286);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 26px Inter, system-ui, sans-serif';
    ctx.fillText('4 h frais · 24 h expiré', 734, 326);
    ctx.fillStyle = '#b9c2be';
    ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText('Réponses instantanées depuis le stock alloué.', 734, 362);
    ctx.fillText('Rappel GPS si vous quittez le point fixe.', 734, 386);

    ctx.fillStyle = '#f5f6f5';
    roundRectPath(704, 442, 468, 152, 16); ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 16px Inter, system-ui, sans-serif';
    ctx.fillText('Multi-actifs & Pièces uniques', 734, 480);
    ctx.fillStyle = '#5a605d';
    ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText('Plusieurs démarcheurs sur un même bien ? Chaque', 734, 514);
    ctx.fillText('offre reste attachée au lieu exact sans doublon trompeur.', 734, 536);
    ctx.fillText('Pièce unique = retirée dès la 1re vente confirmée.', 734, 558);
    ctx.restore();
    drawTopBar('04 · Vendeur & Confiance', 'DÉMO 35 S', p);
  } else {
    // Chapter 5: Field Governance & Global Outro
    const localT = (t - 29.5) / 5.5;
    drawBlackOceanGlobe(640, 365, lerp(270, 310, localT), lerp(1.22, 14, localT), lerp(6.13, 8, localT), t);
    ctx.fillStyle = 'rgba(5,6,8,0.68)';
    ctx.fillRect(0, 0, 1280, 720);

    const fade = easeOutCubic(localT * 2.2);
    ctx.save();
    ctx.globalAlpha = fade;
    if (logoImg.complete && logoImg.naturalWidth > 0) {
      ctx.drawImage(logoImg, 586, 148, 108, 108);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1e8e6e';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.fillText('GOUVERNANCE TERRAIN · JOURNAL AUDITABLE · LOI N° 2019-014', 640, 304);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 46px Inter, system-ui, sans-serif';
    ctx.fillText('Omni · L’économie réelle, indexée.', 640, 364);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '500 20px Inter, system-ui, sans-serif';
    ctx.fillText('Acheteur, vendeur, opérateur terrain et admin dans une seule application.', 640, 418);

    ctx.fillStyle = '#ffffff';
    roundRectPath(450, 474, 380, 52, 12); ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.fillText('Démarrer sur omni.sparkafrika.online', 640, 506);
    ctx.restore();
    drawTopBar('05 · Terrain & Déploiement', 'DÉMO 35 S', p);
  }
};
</script>
</body>
</html>`;

async function encodeVideo({ page, fnName, durationSec, fps, outMp4, outPoster, posterSec }) {
  const totalFrames = Math.round(durationSec * fps);
  const posterFrame = Math.round(posterSec * fps);
  console.log(`Rendering ${outMp4} (${totalFrames} frames @ ${fps}fps)...`);

  // Subtle warm atmospheric harmonic chord with smooth fade in/out
  const ffmpegArgs = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-r', String(fps),
    '-i', 'pipe:0',
    '-f', 'lavfi',
    '-i', `sine=frequency=146.83:duration=${durationSec},volume=0.025,afade=t=in:st=0:d=1.2,afade=t=out:st=${Math.max(0.5, durationSec - 1.5)}:d=1.4`,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-profile:v', 'high',
    '-level', '4.0',
    '-pix_fmt', 'yuv420p',
    '-crf', '20',
    '-c:a', 'aac',
    '-b:a', '96k',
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

  for (let frame = 0; frame < totalFrames; frame++) {
    const b64 = await page.evaluate(
      ({ fn, f, tot }) => {
        window[fn](f, tot);
        return document.getElementById('c').toDataURL('image/jpeg', 0.92).slice(23);
      },
      { fn: fnName, f: frame, tot: totalFrames },
    );
    const buf = Buffer.from(b64, 'base64');
    if (frame === posterFrame) {
      await import('node:fs/promises').then((fs) => fs.writeFile(outPoster, buf));
    }
    if (!ff.stdin.write(buf)) {
      await new Promise((r) => ff.stdin.once('drain', r));
    }
  }
  ff.stdin.end();
  await ffDone;
  const stats = statSync(outMp4);
  console.log(`Done: ${outMp4} (${(stats.size / (1024 * 1024)).toFixed(2)} MB) + ${outPoster}`);
}

const execCandidates = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
].filter(Boolean);
const executablePath = execCandidates.find((p) => existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath });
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
    posterSec: 9.8,
  });

  await encodeVideo({
    page,
    fnName: 'renderFullDemoFrame',
    durationSec: 35,
    fps: 30,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster.jpg'),
    posterSec: 18.5,
  });
} finally {
  await browser.close();
}
