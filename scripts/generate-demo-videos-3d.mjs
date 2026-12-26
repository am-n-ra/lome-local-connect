#!/usr/bin/env node
/**
 * Generates Omni 3D presentation videos using Three.js rendered inside headless Chromium,
 * composited with pitch-deck direct-response French typography, piped straight into ffmpeg.
 *
 * Outputs:
 *   - public/demo/omni-teaser-15s.mp4     (1280x720, 24fps, 15s) - Mini-film 15 s
 *   - public/demo/omni-teaser-poster.jpg
 *   - public/demo/omni-demo-35s.mp4       (1280x720, 24fps, 35s) - Présentation 35 s
 *   - public/demo/omni-demo-poster.jpg
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as esbuild } from 'esbuild';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = resolve(ROOT, 'public/demo');
mkdirSync(OUT_DIR, { recursive: true });

const bundledThree = await esbuild({
  stdin: { contents: 'import * as THREE from "three"; window.THREE = THREE;', resolveDir: ROOT },
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
});
const THREE_JS_BUNDLE = bundledThree.outputFiles[0].text;
const LOGO_DATA_URI = `data:image/png;base64,${readFileSync(resolve(ROOT, 'public/omni-logo-transparent.png')).toString('base64')}`;

const TEASER_SLIDES = [
  { t0: 0, t1: 5, eyebrow: 'Omni · En ligne & autour de vous', title: 'Arrêtez d’appeler dix vendeurs.', sub: 'Voyez qui a réellement ce que vous cherchez, maintenant.' },
  { t0: 5, t1: 10, eyebrow: 'Stock réel & distance exacte', title: 'Le bon prix, à la bonne distance.', sub: 'Boutiques, services et sites web réunis sur une carte vivante.' },
  { t0: 10, t1: 15, eyebrow: 'Preuve par code QR', title: 'Prix figé avant de sortir ou commander.', sub: 'Retrait ou livraison · Disponible sur Web, Android APK et iOS PWA.' },
];

const PRESENTATION_SLIDES = [
  { t0: 0, t1: 6, eyebrow: 'Présentation Omni', title: 'Fini le bouche-à-oreille pour trouver un produit.', sub: 'Tout ce qui est disponible autour de vous et en ligne, au même endroit.' },
  { t0: 6, t1: 13, eyebrow: 'Une seule recherche', title: 'Prix, distance et stock réel à l’instant T.', sub: 'Parcourez la liste : la carte suit et met chaque repère en avant.' },
  { t0: 13, t1: 20, eyebrow: 'Zéro déplacement à vide', title: 'Prévenu tôt si un vendeur ne répond pas.', sub: 'Comparez en un geste et choisissez une alternative prête.' },
  { t0: 20, t1: 27, eyebrow: 'Double QR à rôle clair', title: 'Votre code QR verrouille prix et avantages.', sub: 'Retrait au comptoir ou livraison, sans frais cachés.' },
  { t0: 27, t1: 35, eyebrow: 'Acheteur · Vendeur · Pro+', title: 'Un seul compte. Gratuit pour démarrer.', sub: 'Vendez, sponsorisez vos offres avec vos données QR ou passez en Pro+ sans pub.' },
];

function buildHtml(slides, durationSec) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { width: 1280px; height: 720px; overflow: hidden; background: #0b0e0d; font-family: system-ui, -apple-system, sans-serif; }
  #out { display: block; width: 1280px; height: 720px; }
</style>
<script>${THREE_JS_BUNDLE.replace(/<\/script/gi, '<\\/script')}</script>
</head>
<body>
<canvas id="out" width="1280" height="720"></canvas>
<script>
const SLIDES = ${JSON.stringify(slides)};
const DURATION = ${durationSec};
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
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b0e0d');
scene.fog = new THREE.FogExp2('#0b0e0d', 0.045);

const camera = new THREE.PerspectiveCamera(40, 1280 / 720, 0.1, 60);
camera.position.set(0, 0.65, 5.4);

scene.add(new THREE.HemisphereLight('#fffaf5', '#1a2822', 1.35));
const key = new THREE.DirectionalLight('#fff2e4', 2.4);
key.position.set(4, 5, 5);
scene.add(key);
const rim = new THREE.DirectionalLight('#2e8b6f', 1.3);
rim.position.set(-5, 2, -4);
scene.add(rim);
const coralRim = new THREE.DirectionalLight('#f27e45', 0.9);
coralRim.position.set(3, -2, -3);
scene.add(coralRim);

// Subtle wireframe obsidian globe behind the sculpted 3D APK logo
const globeGroup = new THREE.Group();
globeGroup.position.set(1.65, -0.25, -1.8);
const globeMesh = new THREE.Mesh(
  new THREE.SphereGeometry(2.1, 36, 24),
  new THREE.MeshStandardMaterial({ color: '#14201c', roughness: 0.72, metalness: 0.25 }),
);
globeGroup.add(globeMesh);
const wireMesh = new THREE.Mesh(
  new THREE.SphereGeometry(2.12, 24, 16),
  new THREE.MeshBasicMaterial({ color: '#2e8b6f', wireframe: true, transparent: true, opacity: 0.22 }),
);
globeGroup.add(wireMesh);
const orbit = new THREE.Mesh(
  new THREE.TorusGeometry(2.65, 0.012, 8, 96),
  new THREE.MeshBasicMaterial({ color: '#d4a62a', transparent: true, opacity: 0.42 }),
);
orbit.rotation.x = Math.PI * 0.42;
orbit.rotation.y = 0.25;
globeGroup.add(orbit);
scene.add(globeGroup);

// Sculpted redesigned Omni APK Eye-Pin 3D hero
const pinGroup = new THREE.Group();
pinGroup.position.set(1.85, -0.45, 0.4);
pinGroup.scale.setScalar(1.95);

const dropShape = new THREE.Shape();
dropShape.moveTo(0, 0);
dropShape.bezierCurveTo(0.24, 0.24, 0.34, 0.42, 0.34, 0.62);
dropShape.absarc(0, 0.62, 0.34, 0, Math.PI, false);
dropShape.bezierCurveTo(-0.34, 0.42, -0.24, 0.24, 0, 0);
const shellGeo = new THREE.ExtrudeGeometry(dropShape, { depth: 0.09, curveSegments: 32, bevelEnabled: true, bevelSegments: 6, bevelSize: 0.03, bevelThickness: 0.025 });
shellGeo.center();
const shell = new THREE.Mesh(shellGeo, new THREE.MeshStandardMaterial({ color: '#fcf7f2', roughness: 0.2, metalness: 0.05 }));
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
const eye = new THREE.Mesh(eyeGeo, new THREE.MeshStandardMaterial({ color: '#fdf9f5', roughness: 0.16, metalness: 0.04 }));
eye.position.set(0, 0.48, 0);
pinGroup.add(eye);

const irisGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.228, 36);
irisGeo.rotateX(Math.PI / 2);
const iris = new THREE.Mesh(irisGeo, new THREE.MeshStandardMaterial({ color: '#e66c32', roughness: 0.3, metalness: 0.1 }));
iris.position.set(0, 0.48, 0);
pinGroup.add(iris);

const ringGeo = new THREE.TorusGeometry(0.072, 0.012, 16, 48);
const ringMat = new THREE.MeshStandardMaterial({ color: '#2e8b6f', emissive: '#2e8b6f', emissiveIntensity: 0.38 });
const ringF = new THREE.Mesh(ringGeo, ringMat);
ringF.position.set(0, 0.48, 0.118);
pinGroup.add(ringF);
const ringB = ringF.clone();
ringB.position.set(0, 0.48, -0.118);
pinGroup.add(ringB);
scene.add(pinGroup);

const logoImg = new Image();
logoImg.src = LOGO_URI;

function wrapText(text, maxWidth, font) {
  ctx.font = font;
  const words = text.split(' ');
  const lines = [];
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
  return lines;
}

window.renderAt = function(t) {
  const p = t / DURATION;
  globeGroup.rotation.y = t * 0.22;
  orbit.rotation.z = t * 0.32;
  pinGroup.rotation.y = Math.sin(t * 0.7) * 0.48 + (p * Math.PI * 0.45);
  pinGroup.position.y = -0.35 + Math.sin(t * 1.4) * 0.08;

  camera.position.x = Math.sin(p * Math.PI * 2) * 0.25;
  camera.position.y = 0.55 + Math.cos(p * Math.PI) * 0.14;
  camera.lookAt(0.35, 0.05, 0);

  renderer.render(scene, camera);

  // Composite WebGL 3D frame onto 2D output canvas
  ctx.drawImage(glCanvas, 0, 0);

  // Subtle dark left gradient vignette so pitch-deck headlines stay ultra-crisp
  const grad = ctx.createLinearGradient(0, 0, 860, 0);
  grad.addColorStop(0, 'rgba(11,14,13,0.92)');
  grad.addColorStop(0.65, 'rgba(11,14,13,0.68)');
  grad.addColorStop(1, 'rgba(11,14,13,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 860, 720);

  // Active slide
  const slide = SLIDES.find((s) => t >= s.t0 && t < s.t1) || SLIDES[SLIDES.length - 1];
  const localT = t - slide.t0;
  const localDur = slide.t1 - slide.t0;
  const fadeIn = Math.min(1, localT / 0.45);
  const fadeOut = Math.min(1, Math.max(0, (localDur - localT) / 0.35));
  const alpha = Math.min(fadeIn, fadeOut);
  const shiftY = (1 - fadeIn) * 18;

  // Brand lockup top-left
  if (logoImg.complete) {
    ctx.drawImage(logoImg, 64, 52, 42, 42);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('OMNI', 118, 81);

  // Slide copy
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, shiftY);

  ctx.fillStyle = '#f27e45';
  ctx.font = '800 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(slide.eyebrow.toUpperCase(), 66, 250);

  ctx.fillStyle = '#ffffff';
  const titleLines = wrapText(slide.title, 620, '800 54px system-ui, -apple-system, sans-serif');
  ctx.font = '800 54px system-ui, -apple-system, sans-serif';
  let y = 324;
  for (const ln of titleLines) {
    ctx.fillText(ln, 64, y);
    y += 62;
  }

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  const subLines = wrapText(slide.sub, 560, '500 24px system-ui, -apple-system, sans-serif');
  ctx.font = '500 24px system-ui, -apple-system, sans-serif';
  y += 14;
  for (const ln of subLines) {
    ctx.fillText(ln, 64, y);
    y += 34;
  }
  ctx.restore();

  // Thin progress bar along bottom edge
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(64, 658, 1152, 4);
  ctx.fillStyle = '#f27e45';
  ctx.fillRect(64, 658, Math.round(1152 * Math.min(1, p)), 4);
};

window.renderAt(0);
</script>
</body>
</html>`;
}

async function renderTrack(browser, { name, slides, durationSec, fps, outMp4, outPoster }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (err) => { console.error(`[${name} pageerror]`, err.message); });
  await page.setContent(buildHtml(slides, durationSec), { waitUntil: 'load' });
  await page.evaluate(() => new Promise((r) => {
    if (typeof logoImg === 'undefined' || logoImg.complete) r();
    else { logoImg.onload = r; logoImg.onerror = r; }
  }));
  await page.waitForTimeout(150);

  const totalFrames = durationSec * fps;
  const ffmpeg = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-r', String(fps),
    '-i', '-',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-preset', 'veryfast',
    '-crf', '23',
    outMp4,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });

  let ffErr = '';
  ffmpeg.stderr.on('data', (chunk) => { ffErr += chunk.toString(); });

  const posterFrame = Math.min(totalFrames - 1, Math.floor(fps * 2.2));
  const { writeFileSync } = await import('node:fs');
  for (let i = 0; i < totalFrames; i += 1) {
    const t = i / fps;
    const dataUrl = await page.evaluate((time) => {
      window.renderAt(time);
      return document.getElementById('out').toDataURL('image/jpeg', 0.88);
    }, t);
    const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (i === posterFrame) {
      writeFileSync(outPoster, buf);
    }
    if (!ffmpeg.stdin.write(buf)) {
      await new Promise((r) => ffmpeg.stdin.once('drain', r));
    }
  }
  ffmpeg.stdin.end();
  const exitCode = await new Promise((resolveExit) => ffmpeg.on('close', resolveExit));
  await page.close();
  if (exitCode !== 0) {
    throw new Error(`ffmpeg failed for ${name} (code ${exitCode}): ${ffErr.slice(-400)}`);
  }
  console.log(`Generated ${name}: ${outMp4} (${Math.round(statSync(outMp4).size / 1024)} KB)`);
}

import { existsSync, readdirSync } from 'node:fs';
function findChromiumExecutable() {
  const roots = ['/ms-playwright'];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      if (!entry.startsWith('chromium')) continue;
      const candidates = [
        resolve(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        resolve(root, entry, 'chrome-linux', 'chrome'),
      ];
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}
const executablePath = findChromiumExecutable();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  await renderTrack(browser, {
    name: 'Mini-film 15s',
    slides: TEASER_SLIDES,
    durationSec: 15,
    fps: 18,
    outMp4: resolve(OUT_DIR, 'omni-teaser-15s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-teaser-poster.jpg'),
  });
  await renderTrack(browser, {
    name: 'Présentation 35s',
    slides: PRESENTATION_SLIDES,
    durationSec: 35,
    fps: 15,
    outMp4: resolve(OUT_DIR, 'omni-demo-35s.mp4'),
    outPoster: resolve(OUT_DIR, 'omni-demo-poster.jpg'),
  });
} finally {
  await browser.close();
}
