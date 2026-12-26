#!/usr/bin/env node
/**
 * 1. Produces clean, symmetrical transparent PNGs (`public/omni-logo-transparent.png`
 *    and `public/omni-logo-compact.png`) directly from intact `public/omni-logo.png`
 *    with zero sliced edges and zero peach background smear.
 * 2. Renders high-res WebGL Three.js 3D Eye-Pin brand renders (`public/demo/omni-logo-3d.png`
 *    and `public/demo/omni-logo-3d-noel.png`) using studio PBR lighting + RoomEnvironment.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'esbuild';

const ROOT = process.cwd();
mkdirSync(resolve(ROOT, 'public/demo'), { recursive: true });

const execCandidates = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
].filter(Boolean);
const executablePath = execCandidates.find((p) => existsSync(p));

// Step 1: Bundle a minimal self-contained Three.js Eye-Pin renderer
const threeEntry = `
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

function createPinShape() {
  // Exact classic map pin silhouette centered around (0, 0.2), tip at (0, -1.32)
  const s = new THREE.Shape();
  s.moveTo(0, -1.28);
  s.bezierCurveTo(-0.34, -0.82, -1.04, -0.18, -1.04, 0.36);
  s.bezierCurveTo(-1.04, 0.96, -0.58, 1.38, 0, 1.38);
  s.bezierCurveTo(0.58, 1.38, 1.04, 0.96, 1.04, 0.36);
  s.bezierCurveTo(1.04, -0.18, 0.34, -0.82, 0, -1.28);
  return s;
}

function createInnerPinHole() {
  const h = new THREE.Path();
  h.moveTo(0, -0.88);
  h.bezierCurveTo(-0.24, -0.52, -0.74, -0.06, -0.74, 0.34);
  h.bezierCurveTo(-0.74, 0.78, -0.42, 1.08, 0, 1.08);
  h.bezierCurveTo(0.42, 1.08, 0.74, 0.78, 0.74, 0.34);
  h.bezierCurveTo(0.74, -0.06, 0.24, -0.52, 0, -0.88);
  return h;
}

function createEyeShape() {
  const s = new THREE.Shape();
  s.moveTo(-0.56, 0.0);
  s.bezierCurveTo(-0.34, 0.38, 0.34, 0.38, 0.56, 0.0);
  s.bezierCurveTo(0.34, -0.38, -0.34, -0.38, -0.56, 0.0);
  return s;
}

function createIrisHole() {
  const p = new THREE.Path();
  p.absarc(0, 0, 0.205, 0, Math.PI * 2, true);
  return p;
}

function buildSantaHat() {
  const hat = new THREE.Group();
  const velvet = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.68, metalness: 0.04 });
  const fur = new THREE.MeshStandardMaterial({ color: 0xf4f0e8, roughness: 0.92, metalness: 0.0 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc9961d, roughness: 0.22, metalness: 0.88 });

  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.12, 18, 36), fur);
  brim.rotation.x = Math.PI / 2;
  brim.scale.set(1.06, 0.92, 0.95);
  hat.add(brim);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.04, 0),
    new THREE.Vector3(0.08, 0.36, 0.02),
    new THREE.Vector3(0.32, 0.56, 0.06),
    new THREE.Vector3(0.60, 0.32, 0.10),
  ]);
  const coneBase = new THREE.Mesh(new THREE.ConeGeometry(0.40, 0.66, 28), velvet);
  coneBase.position.set(0.08, 0.33, 0);
  coneBase.rotation.z = -0.32;
  hat.add(coneBase);

  const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.135, 14, false), velvet);
  hat.add(tail);

  const trim = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.018, 8, 32), gold);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = 0.09;
  hat.add(trim);

  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.145, 22, 22), fur);
  pom.position.set(0.62, 0.28, 0.11);
  hat.add(pom);

  return hat;
}

window.renderEyePin3d = function(withHat) {
  const size = 640;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
  camera.position.set(0.55, withHat ? 0.55 : 0.25, withHat ? 7.2 : 5.8);
  camera.lookAt(0, withHat ? 0.38 : 0.04, 0);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight(0xfff6eb, 0x261a14, 0.72);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff0dc, 2.1);
  key.position.set(-4, 5.5, 5.5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffd7b0, 1.1);
  rim.position.set(4, 2, -2);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xeae0d4, 0.45);
  fill.position.set(2, -3, 4);
  scene.add(fill);

  const porcelainMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4eee5,
    roughness: 0.2,
    metalness: 0.04,
    clearcoat: 0.7,
    clearcoatRoughness: 0.14,
  });
  const coralMat = new THREE.MeshPhysicalMaterial({
    color: 0xd9561f,
    roughness: 0.3,
    metalness: 0.08,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
  });

  const pinGroup = new THREE.Group();

  // Outer porcelain beveled ring
  const outerShape = createPinShape();
  outerShape.holes.push(createInnerPinHole());
  const outerGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.065,
    bevelSegments: 10,
    curveSegments: 42,
  });
  outerGeo.center();
  const outerMesh = new THREE.Mesh(outerGeo, porcelainMat);
  outerMesh.position.z = 0;
  pinGroup.add(outerMesh);

  // Inner coral glossy backdrop
  const innerShape = createPinShape();
  const innerGeo = new THREE.ExtrudeGeometry(innerShape, {
    depth: 0.20,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.01,
    bevelSegments: 6,
    curveSegments: 42,
  });
  innerGeo.center();
  const innerMesh = new THREE.Mesh(innerGeo, coralMat);
  innerMesh.scale.set(0.84, 0.84, 1);
  innerMesh.position.set(0, 0.01, -0.05);
  pinGroup.add(innerMesh);

  // Sculpted white porcelain Eye with coral pupil hole
  const eyeShape = createEyeShape();
  eyeShape.holes.push(createIrisHole());
  const eyeGeo = new THREE.ExtrudeGeometry(eyeShape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.065,
    bevelSize: 0.045,
    bevelSegments: 10,
    curveSegments: 36,
  });
  eyeGeo.center();
  const eyeMesh = new THREE.Mesh(eyeGeo, porcelainMat);
  eyeMesh.position.set(0, 0.33, 0.14);
  pinGroup.add(eyeMesh);

  if (withHat) {
    const hat = buildSantaHat();
    hat.position.set(-0.22, 1.24, 0.06);
    hat.rotation.set(0.08, 0.18, 0.26);
    hat.scale.setScalar(1.06);
    pinGroup.add(hat);
  }

  pinGroup.rotation.y = -0.14;
  pinGroup.rotation.x = 0.04;
  scene.add(pinGroup);

  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  renderer.dispose();
  return url;
};
`;

const bundleRes = await build({
  stdin: { contents: threeEntry, resolveDir: ROOT, loader: 'js' },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2020',
});
const threeScript = bundleRes.outputFiles[0].text;

const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1254, height: 1254 } });
  const logoSrc = 'data:image/png;base64,' + readFileSync(resolve(ROOT, 'public/omni-logo.png')).toString('base64');

  // A) Clean symmetrical cutout from intact public/omni-logo.png
  const cleanPngUri = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await new Promise((r) => { img.onload = r; });

    const outSize = 512;
    const c = document.createElement('canvas');
    c.width = outSize;
    c.height = outSize;
    const ctx = c.getContext('2d');

    // Measure exact symmetric pin outline in 1254x1254 source space:
    // Top white rim crest around y=156, left/right outer shoulders x=264 / x=990, tip y=1058
    const drawPinClip = (k, offX, offY) => {
      const p = (x, y) => [offX + x * k, offY + y * k];
      ctx.beginPath();
      ctx.moveTo(...p(627, 1054));
      ctx.bezierCurveTo(...p(592, 1054), ...p(562, 1024), ...p(525, 970));
      ctx.bezierCurveTo(...p(420, 818), ...p(274, 646), ...p(274, 496));
      ctx.bezierCurveTo(...p(274, 298), ...p(428, 162), ...p(627, 162));
      ctx.bezierCurveTo(...p(826, 162), ...p(980, 298), ...p(980, 496));
      ctx.bezierCurveTo(...p(980, 646), ...p(834, 818), ...p(729, 970));
      ctx.bezierCurveTo(...p(692, 1024), ...p(662, 1054), ...p(627, 1054));
      ctx.closePath();
    };

    const srcMinX = 274, srcMaxX = 980, srcMinY = 162, srcMaxY = 1054;
    const srcW = srcMaxX - srcMinX;
    const srcH = srcMaxY - srcMinY;
    const pad = 28;
    const scale = Math.min((outSize - pad * 2) / srcW, (outSize - pad * 2) / srcH);
    const offX = (outSize - srcW * scale) / 2 - srcMinX * scale;
    const offY = (outSize - srcH * scale) / 2 - srcMinY * scale;

    ctx.save();
    drawPinClip(scale, offX, offY);
    ctx.clip();
    ctx.drawImage(img, offX, offY, img.width * scale, img.height * scale);
    ctx.restore();

    // Very subtle white inner rim feather to erase any hairline cream tint along outer edge
    ctx.save();
    drawPinClip(scale, offX, offY);
    ctx.strokeStyle = 'rgba(255,252,248,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    return c.toDataURL('image/png');
  }, logoSrc);

  const cleanBuf = Buffer.from(cleanPngUri.replace(/^data:image\/png;base64,/, ''), 'base64');
  writeFileSync(resolve(ROOT, 'public/omni-logo-transparent.png'), cleanBuf);
  writeFileSync(resolve(ROOT, 'public/omni-logo-compact.png'), cleanBuf);

  // B) Render Three.js WebGL 3D Eye-Pin PNGs (standard + festive Santa hat)
  await page.setViewportSize({ width: 640, height: 640 });
  await page.setContent('<!doctype html><html><body style="margin:0;background:transparent"></body></html>');
  await page.addScriptTag({ content: threeScript });

  const logo3dUri = await page.evaluate(() => window.renderEyePin3d(false));
  const logo3dNoelUri = await page.evaluate(() => window.renderEyePin3d(true));

  writeFileSync(resolve(ROOT, 'public/demo/omni-logo-3d.png'), Buffer.from(logo3dUri.replace(/^data:image\/png;base64,/, ''), 'base64'));
  writeFileSync(resolve(ROOT, 'public/demo/omni-logo-3d-noel.png'), Buffer.from(logo3dNoelUri.replace(/^data:image\/png;base64,/, ''), 'base64'));

  // C) Composite visual proof sheet on dark + light + pine backgrounds
  await page.setViewportSize({ width: 960, height: 340 });
  await page.evaluate(async ([clean, p3d, p3dn]) => {
    document.body.innerHTML = '';
    const c = document.createElement('canvas');
    c.width = 960; c.height = 340;
    const ctx = c.getContext('2d');
    const bgs = ['#07140f', '#ffffff', '#143d30'];
    const labels = ['PNG propre (noir)', '3D Three.js (blanc)', '3D Noël (sapin)'];
    const srcs = [clean, p3d, p3dn];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = bgs[i];
      ctx.fillRect(i * 320, 0, 320, 340);
      const im = new Image();
      im.src = srcs[i];
      await new Promise((r) => { im.onload = r; });
      ctx.drawImage(im, i * 320 + 40, 20, 240, 240);
      ctx.fillStyle = i === 1 ? '#111614' : '#ffffff';
      ctx.font = '700 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(labels[i], i * 320 + 160, 305);
    }
    document.body.appendChild(c);
  }, [cleanPngUri, logo3dUri, logo3dNoelUri]);
  await page.screenshot({ path: resolve(ROOT, '.tmp_logo_check.png') });
  console.log('Generated clean transparent PNGs and Three.js 3D Eye-Pin PNGs successfully.');
} finally {
  await browser.close();
}
