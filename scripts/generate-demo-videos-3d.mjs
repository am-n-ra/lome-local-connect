#!/usr/bin/env node
/**
 * Omni Cinematic 3D Motion-Design Video Pipeline (FR & EN).
 *
 * Reads /tmp/omni-video-audio/manifest.json produced by scripts/generate-voiceovers.mjs,
 * renders bespoke scene-by-scene storytelling motion design (Three.js 3D logo + globe +
 * animated high-end ad vector overlays + kinetic typography + synced subtitles) inside
 * headless Chromium, mixes the real Gemini AI voiceovers with a procedural ambient music
 * bed (sidechain-ducked under speech), transition whooshes, and crystal chimes via ffmpeg,
 * and writes Web-ready H.264/AAC MP4s, posters, and WebVTT captions to public/demo/.
 *
 * Outputs:
 *   - public/demo/omni-teaser-15s.mp4        + omni-teaser-poster.jpg        + omni-teaser-15s.fr.vtt
 *   - public/demo/omni-teaser-15s-en.mp4     + omni-teaser-poster-en.jpg     + omni-teaser-15s.en.vtt
 *   - public/demo/omni-demo-35s.mp4          + omni-demo-poster.jpg          + omni-demo-35s.fr.vtt
 *   - public/demo/omni-demo-35s-en.mp4       + omni-demo-poster-en.jpg       + omni-demo-35s.en.vtt
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as esbuild } from 'esbuild';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = resolve(ROOT, 'public/demo');
const AUDIO_ROOT = '/tmp/omni-video-audio';
const MANIFEST_PATH = resolve(AUDIO_ROOT, 'manifest.json');
mkdirSync(OUT_DIR, { recursive: true });

if (!existsSync(MANIFEST_PATH)) {
  console.error(`Missing ${MANIFEST_PATH}. Run "node scripts/generate-voiceovers.mjs" first.`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

const bundledThree = await esbuild({
  stdin: { contents: 'import * as THREE from "three"; window.THREE = THREE;', resolveDir: ROOT },
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
});
const THREE_JS_BUNDLE = bundledThree.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const LOGO_DATA_URI = `data:image/png;base64,${readFileSync(resolve(ROOT, 'public/omni-logo-transparent.png')).toString('base64')}`;

const SCENE_COPY = {
  teaser: {
    fr: [
      {
        eyebrow: 'Omni · En ligne & autour de vous',
        title: "Arrêtez d'appeler\ndix vendeurs.",
        sub: 'Fini les allers-retours et les appels sans réponse.',
        labels: {
          bubbles: ['Occupé…', 'Pas en stock', 'Fermé', 'Rappelle demain'],
          foundBadge: 'EN DIRECT SUR OMNI',
        },
      },
      {
        eyebrow: 'Stock réel & distance exacte',
        title: 'Le bon prix,\nà la bonne distance.',
        sub: 'Boutiques, services et sites web réunis sur une carte vivante.',
        labels: {
          cards: [
            { name: 'Boutique Plateau', tag: 'En stock', price: '1 500 FCFA', dist: '450 m' },
            { name: 'Atelier Koketi', tag: 'Vérifié', price: '1 200 FCFA', dist: '820 m' },
            { name: 'Vendeur en ligne', tag: 'Livraison', price: '1 400 FCFA', dist: 'En ligne' },
          ],
        },
      },
      {
        eyebrow: 'Preuve par code QR',
        title: 'Prix figé avant\nmeme de sortir.',
        sub: 'Web · Android APK · iOS PWA. Zéro frais cachés.',
        labels: {
          qrTitle: 'CODE OMNI',
          qrCode: 'OMN-4821',
          locked: 'Prix & remise verrouillés',
          platforms: ['Web', 'Android APK', 'iOS PWA'],
        },
      },
    ],
    en: [
      {
        eyebrow: 'Omni · Online & around you',
        title: 'Stop calling\nten sellers.',
        sub: 'No more wasted trips or unanswered phone calls.',
        labels: {
          bubbles: ['Busy…', 'Out of stock', 'Closed', 'Try tomorrow'],
          foundBadge: 'LIVE ON OMNI',
        },
      },
      {
        eyebrow: 'Real stock & exact distance',
        title: 'The right price,\nthe right distance.',
        sub: 'Shops, services, and online stores on one living map.',
        labels: {
          cards: [
            { name: 'Plateau Market', tag: 'In stock', price: '$2.50', dist: '450 m' },
            { name: 'Koketi Studio', tag: 'Verified', price: '$2.00', dist: '820 m' },
            { name: 'Online Store', tag: 'Delivery', price: '$2.30', dist: 'Online' },
          ],
        },
      },
      {
        eyebrow: 'QR handover proof',
        title: 'Locked price before\nyou head out.',
        sub: 'Web · Android APK · iOS PWA. Zero hidden fees.',
        labels: {
          qrTitle: 'OMNI CODE',
          qrCode: 'OMN-4821',
          locked: 'Price & perk locked',
          platforms: ['Web', 'Android APK', 'iOS PWA'],
        },
      },
    ],
  },
  full: {
    fr: [
      {
        eyebrow: 'Dialogue · Terrain',
        title: 'Fini le\nbouche-à-oreille.',
        sub: 'Les vendeurs publient leur stock réel en direct sur Omni.',
        labels: {
          speakerA: 'Acheteur',
          speakerB: 'Vendeur',
          noise: ['Tu connais qui en a ?', 'Peut-être au marché…', 'Rupture hier'],
          liveTitle: 'Stock en direct',
          liveState: 'ACTIF · EN STOCK',
        },
      },
      {
        eyebrow: 'Une seule recherche',
        title: 'Chaque offre éclaire\nsa place sur la carte.',
        sub: 'Boutiques, services et liens en ligne réunis au même endroit.',
        labels: {
          nodes: ['Boutique', 'Service', 'Site web'],
          cards: [
            { name: 'Épicerie Centrale', dist: '380 m', status: 'En stock' },
            { name: 'Réparation Express', dist: '950 m', status: 'Ouvert' },
            { name: 'Boutique Web', dist: 'En ligne', status: 'Livraison' },
          ],
        },
      },
      {
        eyebrow: 'Zéro déplacement à vide',
        title: 'Prévenu tôt si un\nvendeur reste muet.',
        sub: 'Omni vous guide aussitôt vers une alternative prête.',
        labels: {
          speakerA: 'Acheteur',
          speakerB: 'Vendeur',
          silentLabel: 'Sans réponse',
          earlyAlert: 'Alerte tôt',
          readyLabel: 'Alternative prête · 600 m',
        },
      },
      {
        eyebrow: 'Double code QR',
        title: 'Prix, avantages et\nreçu verrouillés.',
        sub: 'Retrait au comptoir ou livraison. Zéro frais cachés.',
        labels: {
          buyerQr: 'QR Acheteur',
          sellerScan: 'Scan Vendeur',
          checks: ['Prix figé', 'Avantage actif', 'Zéro frais cachés'],
        },
      },
      {
        eyebrow: 'Gratuit pour démarrer',
        title: 'Un seul compte.\nAcheter et vendre.',
        sub: 'Rejoignez Omni sur Web, Android APK et iOS PWA.',
        labels: {
          cta: 'Essayer Omni',
          platforms: ['Web', 'Android APK', 'iOS PWA'],
        },
      },
    ],
    en: [
      {
        eyebrow: 'Story · Local life',
        title: 'No more\nword of mouth.',
        sub: 'Sellers now publish their live stock directly on Omni.',
        labels: {
          speakerA: 'Buyer',
          speakerB: 'Seller',
          noise: ['Anyone have this?', 'Maybe downtown…', 'Sold out yesterday'],
          liveTitle: 'Live stock',
          liveState: 'LIVE · IN STOCK',
        },
      },
      {
        eyebrow: 'One unified search',
        title: 'Every offer lights up\nthe map live.',
        sub: 'Shops, services, and online stores together in one place.',
        labels: {
          nodes: ['Shop', 'Service', 'Online'],
          cards: [
            { name: 'Central Grocer', dist: '380 m', status: 'In stock' },
            { name: 'Express Repair', dist: '950 m', status: 'Open now' },
            { name: 'Web Store', dist: 'Online', status: 'Delivery' },
          ],
        },
      },
      {
        eyebrow: 'Zero wasted trips',
        title: 'Warned early if a\nseller is silent.',
        sub: 'Omni routes you straight to a ready alternative nearby.',
        labels: {
          speakerA: 'Buyer',
          speakerB: 'Seller',
          silentLabel: 'No reply',
          earlyAlert: 'Early alert',
          readyLabel: 'Ready alternative · 600 m',
        },
      },
      {
        eyebrow: 'Dual QR proof',
        title: 'Price, perks, and\nreceipt locked.',
        sub: 'Counter pickup or delivery. Zero hidden fees.',
        labels: {
          buyerQr: 'Buyer QR',
          sellerScan: 'Seller Scan',
          checks: ['Price locked', 'Perk active', 'Zero hidden fees'],
        },
      },
      {
        eyebrow: 'Free to start',
        title: 'One account.\nBuy and sell.',
        sub: 'Start with Omni on Web, Android APK, and iOS PWA.',
        labels: {
          cta: 'Start with Omni',
          platforms: ['Web', 'Android APK', 'iOS PWA'],
        },
      },
    ],
  },
};

// Fix minor accent typo in FR teaser act 3 title
SCENE_COPY.teaser.fr[2].title = 'Prix figé avant\nmême de sortir.';

function formatVttTime(seconds) {
  const s = Math.max(0, seconds);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  const ms = String(Math.round((s - Math.floor(s)) * 1000)).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function writeVtt(scenes, outPath) {
  const lines = ['WEBVTT', ''];
  scenes.forEach((sc, idx) => {
    lines.push(String(idx + 1));
    lines.push(`${formatVttTime(sc.voiceStart)} --> ${formatVttTime(Math.min(sc.t1 - 0.05, sc.voiceEnd + 0.15))}`);
    lines.push(sc.caption);
    lines.push('');
  });
  writeFileSync(outPath, lines.join('\n'), 'utf8');
}

function buildHtml(trackId, lang, scenes, totalDuration) {
  const copy = SCENE_COPY[trackId][lang];
  const enriched = scenes.map((sc, i) => ({ ...sc, ...copy[i] }));
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { width: 1280px; height: 720px; overflow: hidden; background: #080b0a; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
  #out { display: block; width: 1280px; height: 720px; }
</style>
<script>${THREE_JS_BUNDLE}</script>
</head>
<body>
<canvas id="out" width="1280" height="720"></canvas>
<script>
const TRACK = ${JSON.stringify(trackId)};
const LANG = ${JSON.stringify(lang)};
const SCENES = ${JSON.stringify(enriched)};
const TOTAL = ${totalDuration};
const LOGO_URI = ${JSON.stringify(LOGO_DATA_URI)};

const outCanvas = document.getElementById('out');
const ctx = outCanvas.getContext('2d', { alpha: false });

const glCanvas = document.createElement('canvas');
glCanvas.width = 1280;
glCanvas.height = 720;

const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(1280, 720, false);
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.16;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#080b0a');
scene.fog = new THREE.FogExp2('#080b0a', 0.042);

const camera = new THREE.PerspectiveCamera(40, 1280 / 720, 0.1, 80);
camera.position.set(0, 0.5, 5.6);

scene.add(new THREE.HemisphereLight('#fffaf5', '#15251f', 1.4));
const keyLight = new THREE.DirectionalLight('#fff2e4', 2.45);
keyLight.position.set(4, 5, 5);
scene.add(keyLight);
const emeraldRim = new THREE.DirectionalLight('#2e8b6f', 1.6);
emeraldRim.position.set(-5, 2, -3);
scene.add(emeraldRim);
const coralRim = new THREE.DirectionalLight('#f27e45', 1.25);
coralRim.position.set(4, -2, -3);
scene.add(coralRim);

// Ambient star/bokeh field
const starGeo = new THREE.BufferGeometry();
const starCount = 180;
const starPos = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  const r = 4.5 + ((i * 37) % 100) * 0.09;
  const th = i * 2.39996;
  const y = (((i * 73) % 100) / 100 - 0.5) * 6.5;
  starPos[i * 3] = Math.cos(th) * r;
  starPos[i * 3 + 1] = y;
  starPos[i * 3 + 2] = Math.sin(th) * r - 2.5;
}
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
const stars = new THREE.Points(
  starGeo,
  new THREE.PointsMaterial({ color: '#d9eee6', size: 0.045, transparent: true, opacity: 0.45 }),
);
scene.add(stars);

// Subtle wireframe obsidian globe
const globeGroup = new THREE.Group();
globeGroup.position.set(1.85, -0.15, -2.1);
globeGroup.add(new THREE.Mesh(
  new THREE.SphereGeometry(2.15, 36, 24),
  new THREE.MeshStandardMaterial({ color: '#0f1916', roughness: 0.72, metalness: 0.25 }),
));
globeGroup.add(new THREE.Mesh(
  new THREE.SphereGeometry(2.17, 28, 18),
  new THREE.MeshBasicMaterial({ color: '#2e8b6f', wireframe: true, transparent: true, opacity: 0.20 }),
));
const orbit1 = new THREE.Mesh(
  new THREE.TorusGeometry(2.72, 0.012, 8, 96),
  new THREE.MeshBasicMaterial({ color: '#d4a62a', transparent: true, opacity: 0.48 }),
);
orbit1.rotation.x = Math.PI * 0.42;
orbit1.rotation.y = 0.25;
globeGroup.add(orbit1);
const orbit2 = new THREE.Mesh(
  new THREE.TorusGeometry(3.05, 0.008, 8, 96),
  new THREE.MeshBasicMaterial({ color: '#2e8b6f', transparent: true, opacity: 0.28 }),
);
orbit2.rotation.x = Math.PI * 0.56;
orbit2.rotation.y = -0.35;
globeGroup.add(orbit2);
scene.add(globeGroup);

// Sculpted redesigned Omni APK Eye-Pin 3D hero (matches public/omni-logo-transparent.png)
const pinGroup = new THREE.Group();
const dropShape = new THREE.Shape();
dropShape.moveTo(0, 0);
dropShape.bezierCurveTo(0.24, 0.24, 0.34, 0.42, 0.34, 0.62);
dropShape.absarc(0, 0.62, 0.34, 0, Math.PI, false);
dropShape.bezierCurveTo(-0.34, 0.42, -0.24, 0.24, 0, 0);
const shellGeo = new THREE.ExtrudeGeometry(dropShape, { depth: 0.09, curveSegments: 32, bevelEnabled: true, bevelSegments: 6, bevelSize: 0.03, bevelThickness: 0.025 });
shellGeo.center();
const shell = new THREE.Mesh(shellGeo, new THREE.MeshStandardMaterial({ color: '#fcf7f2', roughness: 0.18, metalness: 0.05 }));
shell.position.set(0, 0.38, 0);
pinGroup.add(shell);

const innerDrop = new THREE.Shape();
innerDrop.moveTo(0, 0.11);
innerDrop.bezierCurveTo(0.17, 0.29, 0.24, 0.44, 0.24, 0.61);
innerDrop.absarc(0, 0.61, 0.24, 0, Math.PI, false);
innerDrop.bezierCurveTo(-0.24, 0.44, -0.17, 0.29, 0, 0.11);
const dishGeo = new THREE.ExtrudeGeometry(innerDrop, { depth: 0.132, curveSegments: 32, bevelEnabled: true, bevelSegments: 4, bevelSize: 0.014, bevelThickness: 0.014 });
dishGeo.center();
const dish = new THREE.Mesh(dishGeo, new THREE.MeshStandardMaterial({ color: '#f27e45', roughness: 0.28, metalness: 0.08 }));
dish.position.set(0, 0.40, 0);
pinGroup.add(dish);

const almond = new THREE.Shape();
almond.moveTo(-0.195, 0);
almond.quadraticCurveTo(0, 0.14, 0.195, 0);
almond.quadraticCurveTo(0, -0.14, -0.195, 0);
const eyeGeo = new THREE.ExtrudeGeometry(almond, { depth: 0.176, curveSegments: 28, bevelEnabled: true, bevelSegments: 5, bevelSize: 0.016, bevelThickness: 0.016 });
eyeGeo.center();
const eye = new THREE.Mesh(eyeGeo, new THREE.MeshStandardMaterial({ color: '#fdf9f5', roughness: 0.14, metalness: 0.04 }));
eye.position.set(0, 0.48, 0);
pinGroup.add(eye);

const irisGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.228, 36);
irisGeo.rotateX(Math.PI / 2);
const iris = new THREE.Mesh(irisGeo, new THREE.MeshStandardMaterial({ color: '#e66c32', roughness: 0.3, metalness: 0.1 }));
iris.position.set(0, 0.48, 0);
pinGroup.add(iris);

const ringGeo = new THREE.TorusGeometry(0.072, 0.012, 16, 48);
const ringMat = new THREE.MeshStandardMaterial({ color: '#2e8b6f', emissive: '#2e8b6f', emissiveIntensity: 0.45 });
const ringF = new THREE.Mesh(ringGeo, ringMat);
ringF.position.set(0, 0.48, 0.118);
pinGroup.add(ringF);
const ringB = ringF.clone();
ringB.position.set(0, 0.48, -0.118);
pinGroup.add(ringB);
scene.add(pinGroup);

const logoImg = new Image();
logoImg.src = LOGO_URI;

// ---- Easing & Drawing helpers ----
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
const easeOutBack = (x) => {
  const t = clamp(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const easeInOut = (x) => {
  const t = clamp(x);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
};

function roundRectPath(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawGlassCard(x, y, w, h, r = 18, stroke = 'rgba(255,255,255,0.16)', fill = 'rgba(15,22,20,0.82)') {
  roundRectPath(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function drawCheckCircle(cx, cy, r, color = '#2e8b6f', p = 1) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(2, r * 0.18);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.42, cy + r * 0.02);
  if (p > 0.4) ctx.lineTo(cx - r * 0.12, cy + r * 0.34);
  if (p > 0.7) ctx.lineTo(cx + r * 0.44, cy - r * 0.30);
  ctx.stroke();
  ctx.restore();
}

function drawQrMatrix(x, y, size, seed = 17) {
  const n = 9;
  const cell = size / n;
  ctx.fillStyle = '#fcf7f2';
  roundRectPath(x - 10, y - 10, size + 20, size + 20, 14);
  ctx.fill();
  ctx.fillStyle = '#0f1d18';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const inCorner = (r < 3 && c < 3) || (r < 3 && c >= n - 3) || (r >= n - 3 && c < 3);
      let on = false;
      if (inCorner) {
        const lr = r >= n - 3 ? r - (n - 3) : r;
        const lc = c >= n - 3 ? c - (n - 3) : c;
        on = lr === 0 || lr === 2 || lc === 0 || lc === 2 || (lr === 1 && lc === 1);
      } else {
        on = ((r * 31 + c * 17 + seed * 13) % 5) < 2;
      }
      if (on) ctx.fillRect(x + c * cell + 1, y + r * cell + 1, cell - 2, cell - 2);
    }
  }
}

function drawWaveform(x, y, w, h, t, active, color) {
  const bars = 12;
  const gap = 3;
  const bw = (w - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const amp = active ? 0.28 + 0.72 * Math.abs(Math.sin(t * 9.5 + i * 0.82)) : 0.16;
    const bh = Math.max(4, h * amp);
    ctx.fillStyle = active ? color : 'rgba(255,255,255,0.22)';
    roundRectPath(x + i * (bw + gap), y + (h - bh) / 2, bw, bh, 3);
    ctx.fill();
  }
}

function drawPinDot(x, y, r, color, pulsePhase = 0) {
  if (pulsePhase > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + pulsePhase * 28, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = (1 - pulsePhase) * 0.65;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(x, y, r + 4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawMiniMapGrid(x, y, w, h, t) {
  ctx.save();
  roundRectPath(x, y, w, h, 24);
  ctx.clip();
  const bg = ctx.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, '#0d1814');
  bg.addColorStop(1, '#10211c');
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);

  // Stylized road grid
  ctx.strokeStyle = 'rgba(130, 195, 170, 0.14)';
  ctx.lineWidth = 1.4;
  for (let i = 1; i < 7; i++) {
    const yy = y + (h / 7) * i + Math.sin(i * 1.4) * 8;
    ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy - 18); ctx.stroke();
  }
  for (let j = 1; j < 7; j++) {
    const xx = x + (w / 7) * j;
    ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx + 26, y + h); ctx.stroke();
  }
  // Major avenue
  ctx.strokeStyle = 'rgba(46, 139, 111, 0.34)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(x - 20, y + h * 0.72);
  ctx.bezierCurveTo(x + w * 0.3, y + h * 0.55, x + w * 0.65, y + h * 0.42, x + w + 20, y + h * 0.2);
  ctx.stroke();

  // Soft radar sweep
  const sweepR = ((t * 0.45) % 1) * Math.max(w, h) * 0.72;
  ctx.beginPath();
  ctx.arc(x + w * 0.52, y + h * 0.46, sweepR, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(46, 139, 111, ' + (0.28 * (1 - (sweepR / (Math.max(w, h) * 0.72)))).toFixed(3) + ')';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  roundRectPath(x, y, w, h, 24);
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawPlatformChips(x, y, labels, p) {
  let cx = x;
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  labels.forEach((lbl, idx) => {
    const appear = easeOutBack(clamp((p - 0.12 * idx) * 2.2));
    const tw = ctx.measureText(lbl).width;
    const w = tw + 34;
    ctx.save();
    ctx.globalAlpha = clamp(appear);
    ctx.translate(cx + w / 2, y + 20 + (1 - appear) * 14);
    ctx.scale(0.9 + 0.1 * appear, 0.9 + 0.1 * appear);
    drawGlassCard(-w / 2, -20, w, 40, 20, 'rgba(255,255,255,0.22)', 'rgba(20,30,27,0.88)');
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(lbl, 0, 5);
    ctx.restore();
    cx += w + 12;
  });
}

// ---- Scene-specific motion-design animations (Right stage: x=680..1216, y=110..560) ----
function drawSceneVisual(sc, localT, dur, globalT) {
  const p = clamp(localT / Math.max(0.1, dur));
  const sx = 685;
  const sy = 118;
  const sw = 530;
  const sh = 420;

  if (sc.id === 'act1_hook') {
    // Missed calls / friction bubbles shaking, then wiped out by emerald pulse
    const wipe = easeInOut(clamp((p - 0.62) / 0.25));
    const items = sc.labels.bubbles;
    items.forEach((txt, i) => {
      const enter = easeOutBack(clamp((localT - i * 0.22) / 0.42));
      const bx = sx + 22 + (i % 2) * 228 + Math.sin(globalT * 28 + i * 2) * (1 - wipe) * 3.5;
      const by = sy + 64 + Math.floor(i / 2) * 118 + (1 - enter) * 24 - wipe * 28;
      ctx.save();
      ctx.globalAlpha = clamp(enter) * (1 - wipe);
      drawGlassCard(bx, by, 212, 74, 18, 'rgba(242,126,69,0.55)', 'rgba(38,18,14,0.86)');
      ctx.fillStyle = '#f27e45';
      ctx.beginPath(); ctx.arc(bx + 32, by + 37, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(bx + 27, by + 32); ctx.lineTo(bx + 37, by + 42); ctx.moveTo(bx + 37, by + 32); ctx.lineTo(bx + 27, by + 42); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(txt, bx + 56, by + 43);
      ctx.restore();
    });
    if (wipe > 0.02) {
      const badgeP = easeOutBack(wipe);
      ctx.save();
      ctx.globalAlpha = clamp(badgeP);
      drawGlassCard(sx + 100, sy + 278, 326, 62, 31, 'rgba(46,139,111,0.9)', 'rgba(12,34,26,0.92)');
      drawPinDot(sx + 136, sy + 309, 9, '#2e8b6f', (globalT * 1.1) % 1);
      ctx.fillStyle = '#d9fff1';
      ctx.font = '800 17px system-ui, -apple-system, sans-serif';
      ctx.fillText(sc.labels.foundBadge, sx + 162, sy + 315);
      ctx.restore();
    }
    return;
  }

  if (sc.id === 'act2_clarity') {
    const enter = easeOutCubic(clamp(localT / 0.5));
    ctx.save();
    ctx.globalAlpha = enter;
    drawMiniMapGrid(sx, sy + 8, sw, 260, globalT);
    const pins = [
      { x: sx + 130, y: sy + 95, c: '#2e8b6f' },
      { x: sx + 305, y: sy + 148, c: '#f27e45' },
      { x: sx + 425, y: sy + 86, c: '#d4a62a' },
    ];
    const activeIdx = Math.min(2, Math.floor(p * 3));
    // Connector line from active pin to card rail
    const ap = pins[activeIdx];
    const cardW = 166;
    const cardGap = 16;
    const activeCardX = sx + activeIdx * (cardW + cardGap) + cardW / 2;
    ctx.strokeStyle = '#2e8b6f';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(ap.x, ap.y);
    ctx.lineTo(activeCardX, sy + 296);
    ctx.stroke();
    ctx.setLineDash([]);

    pins.forEach((pin, i) => {
      const pop = easeOutBack(clamp((localT - 0.15 - i * 0.14) / 0.4));
      drawPinDot(pin.x, pin.y, (i === activeIdx ? 12 : 8) * pop, pin.c, i === activeIdx ? (globalT * 1.2) % 1 : 0);
    });

    sc.labels.cards.forEach((card, i) => {
      const cx = sx + i * (cardW + cardGap);
      const lift = i === activeIdx ? -10 : 0;
      const slide = easeOutBack(clamp((localT - 0.2 - i * 0.12) / 0.45));
      ctx.save();
      ctx.globalAlpha = clamp(slide);
      drawGlassCard(cx, sy + 296 + lift + (1 - slide) * 20, cardW, 114, 16, i === activeIdx ? '#2e8b6f' : 'rgba(255,255,255,0.16)', i === activeIdx ? 'rgba(16,42,33,0.95)' : 'rgba(14,20,18,0.88)');
      ctx.fillStyle = '#58d4ac';
      ctx.font = '800 11px system-ui, -apple-system, sans-serif';
      ctx.fillText(card.tag.toUpperCase(), cx + 14, sy + 322 + lift);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 15px system-ui, -apple-system, sans-serif';
      ctx.fillText(card.name, cx + 14, sy + 348 + lift);
      ctx.fillStyle = '#f2b84b';
      ctx.font = '800 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(card.price, cx + 14, sy + 375 + lift);
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.font = '600 12px system-ui, -apple-system, sans-serif';
      ctx.fillText(card.dist, cx + 14, sy + 396 + lift);
      ctx.restore();
    });
    ctx.restore();
    return;
  }

  if (sc.id === 'act3_payoff') {
    const enter = easeOutBack(clamp(localT / 0.55));
    const cardW = 468;
    const cardH = 250;
    const cx = sx + 26;
    const cy = sy + 36;
    ctx.save();
    ctx.globalAlpha = clamp(enter);
    ctx.translate(cx + cardW / 2, cy + cardH / 2 + (1 - enter) * 28);
    ctx.scale(0.92 + 0.08 * enter, 0.92 + 0.08 * enter);
    drawGlassCard(-cardW / 2, -cardH / 2, cardW, cardH, 24, 'rgba(212,166,42,0.72)', 'rgba(13,26,22,0.92)');
    drawQrMatrix(-cardW / 2 + 40, -76, 152, 23);

    // Animated scan beam
    if (p < 0.65) {
      const scanP = (localT * 1.15) % 1;
      const beamY = -80 + scanP * 162;
      ctx.fillStyle = 'rgba(46,139,111,0.34)';
      ctx.fillRect(-cardW / 2 + 28, beamY - 4, 176, 8);
      ctx.fillStyle = '#5ee6bc';
      ctx.fillRect(-cardW / 2 + 28, beamY - 1.5, 176, 3);
    } else {
      drawCheckCircle(-cardW / 2 + 116, 0, 34, '#2e8b6f', clamp((p - 0.65) / 0.18));
    }

    ctx.fillStyle = '#d4a62a';
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(sc.labels.qrTitle, 4, -46);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px system-ui, -apple-system, sans-serif';
    ctx.fillText(sc.labels.qrCode, 4, -2);
    ctx.fillStyle = p > 0.55 ? '#58d4ac' : 'rgba(255,255,255,0.78)';
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(sc.labels.locked, 4, 34);
    ctx.restore();

    drawPlatformChips(sx + 54, sy + 324, sc.labels.platforms, clamp((p - 0.25) / 0.65));
    return;
  }

  if (sc.id === 'ch1_spark') {
    const split = sc.turnSplitRatio || 0.5;
    const isBuyer = p < split;
    const isSeller = p >= split;
    // Top card: Buyer waveform + fading word-of-mouth bubbles
    const bEnter = easeOutBack(clamp(localT / 0.45));
    ctx.save();
    ctx.globalAlpha = clamp(bEnter);
    drawGlassCard(sx, sy + 20, sw, 118, 22, isBuyer ? '#f27e45' : 'rgba(255,255,255,0.14)', isBuyer ? 'rgba(38,20,14,0.92)' : 'rgba(15,22,20,0.74)');
    ctx.fillStyle = '#f27e45';
    ctx.beginPath(); ctx.arc(sx + 44, sy + 79, 24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 18px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(sc.labels.speakerA[0], sx + 44, sy + 85); ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff'; ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillText(sc.labels.speakerA, sx + 82, sy + 64);
    drawWaveform(sx + 82, sy + 78, 210, 34, globalT, isBuyer, '#f27e45');
    // Word-of-mouth noise fading out
    sc.labels.noise.forEach((n, i) => {
      const fade = isSeller ? Math.max(0.18, 1 - (p - split) * 2.4) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      roundRectPath(sx + 322 + (i % 2) * 8, sy + 32 + i * 32, 184, 24, 12);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText(n, sx + 336 + (i % 2) * 8, sy + 48 + i * 32);
      ctx.restore();
    });
    ctx.restore();

    // Bottom card: Seller waveform + LIVE switch
    const sEnter = easeOutBack(clamp((localT - 0.3) / 0.5));
    ctx.save();
    ctx.globalAlpha = clamp(sEnter);
    drawGlassCard(sx, sy + 168, sw, 140, 22, isSeller ? '#2e8b6f' : 'rgba(255,255,255,0.14)', isSeller ? 'rgba(13,34,26,0.94)' : 'rgba(15,22,20,0.74)');
    ctx.fillStyle = '#2e8b6f';
    ctx.beginPath(); ctx.arc(sx + 44, sy + 238, 24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 18px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(sc.labels.speakerB[0], sx + 44, sy + 244); ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff'; ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillText(sc.labels.speakerB, sx + 82, sy + 220);
    drawWaveform(sx + 82, sy + 236, 210, 34, globalT, isSeller, '#58d4ac');

    // Live stock toggle pill
    const toggleP = isSeller ? easeOutBack(clamp((p - split) / 0.14)) : 0;
    const tx = sx + 324;
    const ty = sy + 206;
    drawGlassCard(tx, ty, 184, 68, 16, toggleP > 0.3 ? '#2e8b6f' : 'rgba(255,255,255,0.18)', toggleP > 0.3 ? 'rgba(22,64,49,0.95)' : 'rgba(24,28,27,0.88)');
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(sc.labels.liveTitle, tx + 16, ty + 24);
    ctx.fillStyle = toggleP > 0.3 ? '#58d4ac' : 'rgba(255,255,255,0.4)';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText(toggleP > 0.3 ? sc.labels.liveState : 'OFFLINE', tx + 16, ty + 50);
    if (toggleP > 0.2) drawPinDot(tx + 164, ty + 24, 6, '#58d4ac', (globalT * 1.4) % 1);
    ctx.restore();
    return;
  }

  if (sc.id === 'ch2_map') {
    const enter = easeOutCubic(clamp(localT / 0.45));
    ctx.save();
    ctx.globalAlpha = enter;
    drawMiniMapGrid(sx, sy + 6, sw, 260, globalT);
    const activeIdx = Math.min(2, Math.floor(p * 3));
    const nodes = [
      { x: sx + 112, y: sy + 148, c: '#2e8b6f', lbl: sc.labels.nodes[0] },
      { x: sx + 266, y: sy + 82, c: '#d4a62a', lbl: sc.labels.nodes[1] },
      { x: sx + 422, y: sy + 152, c: '#f27e45', lbl: sc.labels.nodes[2] },
    ];
    // Glowing connecting arcs
    ctx.strokeStyle = 'rgba(88,212,172,0.42)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(nodes[0].x, nodes[0].y);
    ctx.quadraticCurveTo(sx + 188, sy + 52, nodes[1].x, nodes[1].y);
    ctx.quadraticCurveTo(sx + 344, sy + 52, nodes[2].x, nodes[2].y);
    ctx.stroke();

    nodes.forEach((nd, i) => {
      const active = i === activeIdx;
      drawPinDot(nd.x, nd.y, active ? 13 : 8, nd.c, active ? (globalT * 1.2) % 1 : 0);
      ctx.fillStyle = active ? '#ffffff' : 'rgba(255,255,255,0.72)';
      ctx.font = active ? '800 14px system-ui, sans-serif' : '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(nd.lbl, nd.x, nd.y + 34);
      ctx.textAlign = 'left';
    });

    // Horizontal scrolling offer strip
    sc.labels.cards.forEach((c, i) => {
      const w = 166;
      const cx = sx + i * 182;
      const active = i === activeIdx;
      const cy = sy + 294 + (active ? -8 : 0);
      drawGlassCard(cx, cy, w, 92, 16, active ? '#2e8b6f' : 'rgba(255,255,255,0.14)', active ? 'rgba(16,44,34,0.95)' : 'rgba(15,22,20,0.86)');
      ctx.fillStyle = active ? '#58d4ac' : 'rgba(255,255,255,0.58)';
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillText(c.status.toUpperCase(), cx + 14, cy + 26);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 14px system-ui, sans-serif';
      ctx.fillText(c.name, cx + 14, cy + 52);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText(c.dist, cx + 14, cy + 74);
    });
    ctx.restore();
    return;
  }

  if (sc.id === 'ch3_alert') {
    const split = sc.turnSplitRatio || 0.35;
    const isBuyer = p < split;
    drawMiniMapGrid(sx, sy + 12, sw, 266, globalT);

    // User dot
    const uX = sx + 88;
    const uY = sy + 188;
    const silentX = sx + 265;
    const silentY = sy + 78;
    const readyX = sx + 432;
    const readyY = sy + 178;

    const rerouteP = easeInOut(clamp((p - split * 0.85) / 0.32));

    // Old route fades to amber dashed
    ctx.save();
    ctx.globalAlpha = 1 - rerouteP * 0.55;
    ctx.strokeStyle = '#d4a62a';
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 7]);
    ctx.beginPath(); ctx.moveTo(uX, uY); ctx.lineTo(silentX, silentY); ctx.stroke();
    ctx.restore();

    // New emerald route draws smoothly
    if (rerouteP > 0.02) {
      ctx.save();
      ctx.strokeStyle = '#58d4ac';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(uX, uY);
      const ex = uX + (readyX - uX) * rerouteP;
      const ey = uY + (readyY - uY) * rerouteP - Math.sin(rerouteP * Math.PI) * 38;
      ctx.quadraticCurveTo((uX + ex) / 2, (uY + ey) / 2 - 22, ex, ey);
      ctx.stroke();
      ctx.restore();
    }

    drawPinDot(uX, uY, 9, '#ffffff', 0);
    drawPinDot(silentX, silentY, 10, '#d4a62a', rerouteP < 0.3 ? (globalT * 1.4) % 1 : 0);
    drawPinDot(readyX, readyY, rerouteP > 0.4 ? 13 : 9, '#2e8b6f', rerouteP > 0.4 ? (globalT * 1.2) % 1 : 0);

    // Status pills on map
    drawGlassCard(silentX - 80, silentY - 52, 160, 34, 17, '#d4a62a', 'rgba(42,32,12,0.92)');
    ctx.fillStyle = '#f8d06b'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(sc.labels.silentLabel, silentX, silentY - 30);

    if (rerouteP > 0.25) {
      drawGlassCard(readyX - 134, readyY + 26, 208, 36, 18, '#2e8b6f', 'rgba(12,36,27,0.94)');
      ctx.fillStyle = '#58d4ac'; ctx.font = '800 12px system-ui, sans-serif';
      ctx.fillText(sc.labels.readyLabel, readyX - 30, readyY + 49);
    }
    ctx.textAlign = 'left';

    // Compact duo speaker bar underneath map
    drawGlassCard(sx, sy + 306, sw, 82, 20, isBuyer ? '#f27e45' : '#2e8b6f', 'rgba(14,22,19,0.9)');
    ctx.fillStyle = isBuyer ? '#f27e45' : '#58d4ac';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText(isBuyer ? sc.labels.speakerA : sc.labels.speakerB, sx + 24, sy + 340);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(sc.labels.earlyAlert, sx + 24, sy + 365);
    drawWaveform(sx + 250, sy + 330, 250, 34, globalT, true, isBuyer ? '#f27e45' : '#58d4ac');
    return;
  }

  if (sc.id === 'ch4_qr') {
    const merge = easeOutBack(clamp(p / 0.55));
    const offset = (1 - merge) * 42;
    const locked = p > 0.52;

    // Buyer QR card
    drawGlassCard(sx + 8 - offset, sy + 34, 240, 240, 24, locked ? '#2e8b6f' : 'rgba(255,255,255,0.22)', 'rgba(15,28,23,0.94)');
    drawQrMatrix(sx + 56 - offset, sy + 72, 144, 41);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(sc.labels.buyerQr, sx + 128 - offset, sy + 252);

    // Seller Scanner card
    drawGlassCard(sx + 282 + offset, sy + 34, 240, 240, 24, locked ? '#2e8b6f' : 'rgba(242,126,69,0.55)', 'rgba(16,24,22,0.94)');
    // Scan reticle corners
    ctx.strokeStyle = locked ? '#58d4ac' : '#f27e45';
    ctx.lineWidth = 4;
    const rx = sx + 336 + offset;
    const ry = sy + 82;
    const rs = 132;
    [[0, 0, 1, 1], [rs, 0, -1, 1], [0, rs, 1, -1], [rs, rs, -1, -1]].forEach(([dx, dy, ix, iy]) => {
      ctx.beginPath(); ctx.moveTo(rx + dx + ix * 24, ry + dy); ctx.lineTo(rx + dx, ry + dy); ctx.lineTo(rx + dx, ry + dy + iy * 24); ctx.stroke();
    });
    if (!locked) {
      const scanY = ry + 14 + ((globalT * 1.4) % 1) * (rs - 28);
      ctx.fillStyle = '#f27e45';
      ctx.fillRect(rx + 8, scanY, rs - 16, 4);
    } else {
      drawCheckCircle(rx + rs / 2, ry + rs / 2, 34, '#2e8b6f', clamp((p - 0.52) / 0.2));
    }
    ctx.fillStyle = '#ffffff'; ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText(sc.labels.sellerScan, sx + 402 + offset, sy + 252);
    ctx.textAlign = 'left';

    // Three checkmark badges below
    sc.labels.checks.forEach((chk, i) => {
      const cp = easeOutBack(clamp((p - 0.35 - i * 0.14) / 0.28));
      const bw = 166;
      const bx = sx + 8 + i * 176;
      ctx.save();
      ctx.globalAlpha = clamp(cp);
      drawGlassCard(bx, sy + 308 + (1 - cp) * 16, bw, 58, 16, locked ? '#2e8b6f' : 'rgba(255,255,255,0.16)', 'rgba(13,34,26,0.92)');
      drawCheckCircle(bx + 26, sy + 337 + (1 - cp) * 16, 11, '#2e8b6f', 1);
      ctx.fillStyle = '#ffffff'; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText(chk, bx + 46, sy + 342 + (1 - cp) * 16);
      ctx.restore();
    });
    return;
  }

  if (sc.id === 'ch5_cta') {
    const enter = easeOutBack(clamp(localT / 0.6));
    ctx.save();
    ctx.globalAlpha = clamp(enter);
    // Hero CTA pill beneath floating 3D pin
    drawGlassCard(sx + 84, sy + 286, 360, 62, 31, '#f27e45', '#f27e45');
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 21px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(sc.labels.cta, sx + 264, sy + 324);
    ctx.textAlign = 'left';
    ctx.restore();
    drawPlatformChips(sx + 56, sy + 368, sc.labels.platforms, clamp((p - 0.12) / 0.5));
  }
}

function wrapText(text, maxWidth, font) {
  ctx.font = font;
  const paragraphs = text.split('\\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(' ');
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

window.renderAt = function(t) {
  const globalP = clamp(t / Math.max(0.1, TOTAL));
  let scIdx = SCENES.findIndex((s) => t >= s.t0 && t < s.t1);
  if (scIdx === -1) scIdx = SCENES.length - 1;
  const sc = SCENES[scIdx];
  const localT = t - sc.t0;
  const localDur = Math.max(0.1, sc.t1 - sc.t0);
  const localP = clamp(localT / localDur);

  // Cinematic 3D camera & sculpted pin choreography per scene
  const isFinale = sc.id === 'ch5_cta' || (sc.id === 'act3_payoff' && localP > 0.62);
  const targetPinX = isFinale ? 1.95 : (sc.id === 'act1_hook' ? 2.15 : 3.25);
  const targetPinY = isFinale ? -0.15 : (sc.id === 'act1_hook' ? -0.35 : 0.95);
  const targetPinScale = isFinale ? 1.95 : (sc.id === 'act1_hook' ? 1.55 : 0.72);

  pinGroup.position.x = targetPinX + Math.sin(t * 0.8) * 0.08;
  pinGroup.position.y = targetPinY + Math.cos(t * 1.35) * 0.08;
  pinGroup.position.z = isFinale ? 0.65 : (sc.id === 'act1_hook' ? 0.2 : -0.9);
  pinGroup.scale.setScalar(targetPinScale);
  pinGroup.rotation.y = Math.sin(t * 0.75) * 0.42 + globalP * Math.PI * 0.35;

  globeGroup.rotation.y = t * 0.16;
  orbit1.rotation.z = t * 0.24;
  orbit2.rotation.z = -t * 0.18;
  stars.rotation.y = t * 0.04;

  camera.position.x = Math.sin(globalP * Math.PI * 2) * 0.22;
  camera.position.y = 0.45 + Math.cos(t * 0.35) * 0.12;
  camera.lookAt(0.4, 0.02, 0);

  renderer.render(scene, camera);

  // Composite WebGL 3D background
  ctx.drawImage(glCanvas, 0, 0);

  // Filmic vignette left gradient for razor-sharp pitch-deck typography
  const grad = ctx.createLinearGradient(0, 0, 920, 0);
  grad.addColorStop(0, 'rgba(8,11,10,0.92)');
  grad.addColorStop(0.56, 'rgba(8,11,10,0.72)');
  grad.addColorStop(1, 'rgba(8,11,10,0.12)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 920, 720);

  // Top-left brand lockup
  if (logoImg.complete) {
    ctx.drawImage(logoImg, 58, 42, 38, 38);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('OMNI', 106, 68);

  // Scene counter badge top-right
  const stepTxt = (scIdx + 1) + ' / ' + SCENES.length;
  drawGlassCard(1134, 42, 82, 32, 16, 'rgba(255,255,255,0.2)', 'rgba(15,22,20,0.72)');
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(stepTxt, 1175, 63);
  ctx.textAlign = 'left';

  // Smooth transition fade between acts
  const fadeIn = easeOutCubic(clamp(localT / 0.36));
  const fadeOut = clamp((localDur - localT) / 0.28);
  const alpha = Math.min(fadeIn, fadeOut);
  const shiftY = (1 - fadeIn) * 20;

  // Left pitch-deck kinetic copy
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, shiftY);

  ctx.fillStyle = '#f27e45';
  ctx.font = '800 14px system-ui, -apple-system, sans-serif';
  ctx.fillText(sc.eyebrow.toUpperCase(), 62, 232);

  ctx.fillStyle = '#ffffff';
  const titleLines = wrapText(sc.title, 560, '800 54px system-ui, -apple-system, sans-serif');
  ctx.font = '800 54px system-ui, -apple-system, sans-serif';
  let y = 300;
  for (const ln of titleLines) {
    ctx.fillText(ln, 60, y);
    y += 62;
  }

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  const subLines = wrapText(sc.sub, 520, '500 22px system-ui, -apple-system, sans-serif');
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  y += 18;
  for (const ln of subLines) {
    ctx.fillText(ln, 60, y);
    y += 32;
  }
  ctx.restore();

  // Right bespoke motion-design visual
  ctx.save();
  ctx.globalAlpha = alpha;
  drawSceneVisual(sc, localT, localDur, t);
  ctx.restore();

  // Burned-in crisp subtitle bar when voice is active
  if (t >= sc.voiceStart - 0.1 && t <= sc.voiceEnd + 0.2) {
    const capAlpha = Math.min(clamp((t - (sc.voiceStart - 0.1)) / 0.18), clamp((sc.voiceEnd + 0.2 - t) / 0.18));
    ctx.save();
    ctx.globalAlpha = capAlpha;
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    const capW = Math.min(1100, ctx.measureText(sc.caption).width + 48);
    const capX = (1280 - capW) / 2;
    drawGlassCard(capX, 588, capW, 44, 22, 'rgba(255,255,255,0.18)', 'rgba(8,12,11,0.84)');
    ctx.fillStyle = '#fcf7f2';
    ctx.textAlign = 'center';
    ctx.fillText(sc.caption, 640, 616);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  // Bottom chapter-aware progress bar
  const barX = 60;
  const barW = 1160;
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  roundRectPath(barX, 662, barW, 5, 3);
  ctx.fill();
  const pg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  pg.addColorStop(0, '#f27e45');
  pg.addColorStop(1, '#2e8b6f');
  ctx.fillStyle = pg;
  roundRectPath(barX, 662, Math.max(8, barW * globalP), 5, 3);
  ctx.fill();

  // Chapter tick markers
  SCENES.slice(1).forEach((s) => {
    const tx = barX + (s.t0 / TOTAL) * barW;
    ctx.fillStyle = 'rgba(8,11,10,0.85)';
    ctx.fillRect(tx - 1, 660, 2, 9);
  });
};

window.renderAt(0);
</script>
</body>
</html>`;
}

function buildMixedAudio(trackId, scenes, totalDuration, outM4a) {
  // 1. Place each Gemini AI voiceover WAV at its exact voiceStart timestamp
  const inputs = [];
  const voiceFilters = [];
  scenes.forEach((sc, idx) => {
    inputs.push('-i', sc.wavPath);
    const delayMs = Math.round(sc.voiceStart * 1000);
    voiceFilters.push(`[${idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.0[v${idx}]`);
  });

  const voiceMixInputs = scenes.map((_, i) => `[v${i}]`).join('');
  const dur = totalDuration.toFixed(3);

  // 2. Lush warm major-9th harmonic ambient pad (pure procedural ffmpeg synthesis)
  const isTeaser = trackId === 'teaser';
  const baseHz = isTeaser ? 130.81 : 110.0; // C3 (bright upbeat teaser) vs A2 (warm story)
  const thirdHz = isTeaser ? 164.81 : 138.59;
  const fifthHz = isTeaser ? 196.0 : 164.81;
  const maj7Hz = isTeaser ? 246.94 : 207.65;
  const pulseHz = isTeaser ? 2.0 : 1.0;
  const fadeOutStart = Math.max(0.5, totalDuration - 1.6).toFixed(3);

  const musicExpr = `0.06*(sin(2*PI*${baseHz}*t)+0.55*sin(2*PI*${thirdHz}*t)+0.48*sin(2*PI*${fifthHz}*t)+0.28*sin(2*PI*${maj7Hz}*t))*(0.72+0.28*sin(2*PI*${pulseHz}*t))`;
  inputs.push('-f', 'lavfi', '-t', dur, '-i', `aevalsrc='${musicExpr}':s=48000:c=stereo`);
  const musicIdx = scenes.length;

  // 3. Transition whooshes at each scene change + subtle crystal chime at QR lock / finale
  const sfxChains = [];
  const sfxLabels = [];
  let nextInputIdx = musicIdx + 1;
  const addInput = (...args) => {
    inputs.push(...args);
    const id = nextInputIdx;
    nextInputIdx += 1;
    return id;
  };

  scenes.forEach((sc, idx) => {
    if (idx > 0) {
      const wIdx = addInput('-f', 'lavfi', '-t', '0.42', '-i', 'anoisesrc=c=pink:r=48000:a=0.18');
      const dMs = Math.max(0, Math.round((sc.t0 - 0.14) * 1000));
      sfxChains.push(`[${wIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,bandpass=f=680:width_type=h:w=520,afade=t=in:st=0:d=0.14,afade=t=out:st=0.16:d=0.26,adelay=${dMs}|${dMs},volume=0.55[sfx_w${idx}]`);
      sfxLabels.push(`[sfx_w${idx}]`);
    }
    if (sc.id === 'act3_payoff' || sc.id === 'ch4_qr' || sc.id === 'ch5_cta') {
      const cIdx = addInput('-f', 'lavfi', '-t', '1.1', '-i', `aevalsrc='0.14*exp(-3.4*t)*(sin(2*PI*880*t)+0.5*sin(2*PI*1318.5*t)+0.3*sin(2*PI*1760*t))':s=48000:c=stereo`);
      const chimeTime = sc.id === 'ch5_cta' ? sc.t0 + 0.1 : sc.t0 + sc.slotDuration * 0.56;
      const dMs = Math.round(chimeTime * 1000);
      sfxChains.push(`[${cIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=${dMs}|${dMs},volume=0.62[sfx_c${idx}]`);
      sfxLabels.push(`[sfx_c${idx}]`);
    }
  });

  const filterParts = [
    ...voiceFilters,
    `${voiceMixInputs}amix=inputs=${scenes.length}:normalize=0:dropout_transition=0,apad=whole_dur=${dur},aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[voice_main][voice_sc]`,
    `[${musicIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,lowpass=f=920,afade=t=in:st=0:d=0.9,afade=t=out:st=${fadeOutStart}:d=1.5,volume=0.85[music_raw]`,
    `[music_raw][voice_sc]sidechaincompress=threshold=0.04:ratio=4.5:attack=40:release=380:makeup=1.0[music_duck]`,
    ...sfxChains,
    `[voice_main][music_duck]${sfxLabels.join('')}amix=inputs=${2 + sfxLabels.length}:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:${dur}[final]`,
  ];

  execFileSync('ffmpeg', [
    '-y',
    ...inputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '[final]',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-ar', '48000',
    '-ac', '2',
    outM4a,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
}

function findChromiumExecutable() {
  for (const root of ['/ms-playwright']) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      if (!entry.startsWith('chromium')) continue;
      for (const candidate of [
        resolve(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        resolve(root, entry, 'chrome-linux', 'chrome'),
      ]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

async function renderVideo(browser, { trackId, lang, fps, outMp4, outPoster, outVtt }) {
  const entry = manifest[trackId][lang];
  const { scenes, totalDuration } = entry;
  const label = `${trackId}/${lang}`;
  console.log(`\n=== Rendering ${label} (${totalDuration.toFixed(2)}s @ ${fps}fps) ===`);

  const vttPath = outVtt;
  writeVtt(scenes, vttPath);

  const tmpVideo = resolve(AUDIO_ROOT, `${trackId}-${lang}-video.mp4`);
  const tmpAudio = resolve(AUDIO_ROOT, `${trackId}-${lang}-audio.m4a`);

  console.log(`  Mixing audio (Gemini AI voice + ducked music + SFX)...`);
  buildMixedAudio(trackId, scenes, totalDuration, tmpAudio);

  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (err) => console.error(`[${label} pageerror]`, err.message));
  await page.setContent(buildHtml(trackId, lang, scenes, totalDuration), { waitUntil: 'load' });
  await page.evaluate(() => new Promise((r) => {
    if (typeof logoImg === 'undefined' || logoImg.complete) r();
    else { logoImg.onload = r; logoImg.onerror = r; }
  }));
  await page.waitForTimeout(150);

  const totalFrames = Math.ceil(totalDuration * fps);
  const ffmpeg = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-r', String(fps),
    '-i', '-',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'veryfast',
    '-crf', '22',
    tmpVideo,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });

  let ffErr = '';
  ffmpeg.stderr.on('data', (chunk) => { ffErr += chunk.toString(); });

  const posterFrame = Math.min(totalFrames - 1, Math.floor(fps * (trackId === 'teaser' ? 4.8 : 13.0)));
  for (let i = 0; i < totalFrames; i += 1) {
    const t = i / fps;
    const dataUrl = await page.evaluate((time) => {
      window.renderAt(time);
      return document.getElementById('out').toDataURL('image/jpeg', 0.89);
    }, t);
    const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (i === posterFrame) writeFileSync(outPoster, buf);
    if (!ffmpeg.stdin.write(buf)) {
      await new Promise((r) => ffmpeg.stdin.once('drain', r));
    }
  }
  ffmpeg.stdin.end();
  const exitCode = await new Promise((resolveExit) => ffmpeg.on('close', resolveExit));
  await page.close();
  if (exitCode !== 0) throw new Error(`ffmpeg video failed for ${label}: ${ffErr.slice(-500)}`);

  console.log(`  Muxing final MP4 (+faststart)...`);
  execFileSync('ffmpeg', [
    '-y',
    '-i', tmpVideo,
    '-i', tmpAudio,
    '-c:v', 'copy',
    '-c:a', 'copy',
    '-shortest',
    '-movflags', '+faststart',
    outMp4,
  ], { stdio: 'ignore' });

  console.log(`  OK: ${outMp4} (${Math.round(statSync(outMp4).size / 1024)} KB)`);
}

const executablePath = findChromiumExecutable();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

try {
  await renderVideo(browser, {
    trackId: 'teaser', lang: 'fr', fps: 16,
    outMp4: resolve(OUT_DIR, 'omni-teaser-15s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-teaser-poster.jpg'),
    outVtt: resolve(OUT_DIR, 'omni-teaser-15s.fr.vtt'),
  });
  await renderVideo(browser, {
    trackId: 'teaser', lang: 'en', fps: 16,
    outMp4: resolve(OUT_DIR, 'omni-teaser-15s-en.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-teaser-poster-en.jpg'),
    outVtt: resolve(OUT_DIR, 'omni-teaser-15s.en.vtt'),
  });
  await renderVideo(browser, {
    trackId: 'full', lang: 'fr', fps: 12,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster.jpg'),
    outVtt: resolve(OUT_DIR, 'omni-demo-35s.fr.vtt'),
  });
  await renderVideo(browser, {
    trackId: 'full', lang: 'en', fps: 12,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s-en.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster-en.jpg'),
    outVtt: resolve(OUT_DIR, 'omni-demo-35s.en.vtt'),
  });
} finally {
  await browser.close();
}
