import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ChristmasScenePreset, FestiveLevel } from './types';

export type Christmas3dController = {
  setPreset: (preset: ChristmasScenePreset) => void;
  setFestiveLevel: (level: FestiveLevel) => void;
  setPaused: (paused: boolean) => void;
  resetView: () => void;
  dispose: () => void;
};

type MountOptions = {
  initialPreset?: ChristmasScenePreset;
  initialFestive?: FestiveLevel;
  onContextLossChange?: (lost: boolean) => void;
};

const GLOBE_RADIUS = 1.9;
const LOME_LAT = 6.1319;
const LOME_LON = 1.2255;

const COARSE_WORLD_RINGS: Array<Array<[number, number]>> = [
  // Africa
  [[-17,15],[-13,28],[-6,36],[11,37],[25,31],[33,31],[43,12],[51,12],[41,-1],[35,-24],[20,-35],[15,-27],[12,-14],[9,4],[3,6],[-8,5],[-17,15]],
  // Europe
  [[-9,37],[-9,43],[-2,44],[2,49],[8,54],[10,58],[5,61],[15,69],[28,71],[42,66],[48,55],[40,46],[29,41],[23,38],[16,38],[12,44],[6,43],[0,39],[-5,36]],
  [[-6,50],[-5,55],[-3,58],[0,53],[1,51]],
  // Eurasia
  [[35,32],[42,42],[54,40],[62,55],[75,68],[105,73],[135,70],[165,65],[170,60],[142,53],[130,42],[122,38],[120,25],[108,20],[104,2],[98,14],[90,22],[80,8],[72,20],[62,25],[54,24],[45,13],[35,29]],
  [[96,5],[105,-6],[115,-8],[104,1]],
  [[130,31],[136,35],[141,41],[145,44],[139,36],[132,33]],
  [[114,-22],[122,-17],[136,-12],[142,-11],[153,-26],[150,-37],[138,-35],[125,-34],[115,-34]],
  // North America
  [[-166,65],[-145,70],[-110,72],[-82,66],[-64,60],[-55,48],[-67,44],[-76,35],[-81,25],[-90,29],[-97,26],[-96,19],[-88,16],[-83,9],[-79,8],[-88,14],[-105,20],[-112,28],[-122,37],[-125,48],[-138,59],[-156,58]],
  [[-52,60],[-42,60],[-20,70],[-18,81],[-55,82],[-68,76],[-54,68]],
  // South America
  [[-79,9],[-72,12],[-61,10],[-50,0],[-35,-6],[-38,-14],[-42,-23],[-52,-33],[-65,-42],[-68,-54],[-74,-50],[-72,-35],[-70,-18],[-81,-5],[-79,9]],
];

type GeoPolygon = { pts: Array<[number, number]>; iso?: string };

function latLonToVec3(latDeg: number, lonDeg: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  const phi = Math.PI / 2 - lat;
  const theta = lon + Math.PI;
  const sinPhi = Math.sin(phi);
  return out.set(
    -radius * sinPhi * Math.cos(theta),
    radius * Math.cos(phi),
    radius * sinPhi * Math.sin(theta),
  );
}

function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const str = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    const software = /SwiftShader|llvmpipe|Software|ANGLE \(Google/i.test(str);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return software;
  } catch {
    return true;
  }
}

function drawGlobeTexture(canvas: HTMLCanvasElement, africaPolys: GeoPolygon[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const toXY = (lon: number, lat: number): [number, number] => [
    ((lon + 180) / 360) * W,
    ((90 - lat) / 180) * H,
  ];

  // Pure obsidian oceans (user signature look)
  ctx.fillStyle = '#0b0e0d';
  ctx.fillRect(0, 0, W, H);

  // Subtle brushed gold cartographic grid
  ctx.strokeStyle = 'rgba(184, 134, 11, 0.14)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 180; lon += 30) {
    const x = ((lon + 180) / 360) * W;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = ((90 - lat) / 180) * H;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  const drawRing = (pts: Array<[number, number]>, fill: string, stroke: string, width: number) => {
    if (pts.length < 3) return;
    ctx.beginPath();
    pts.forEach(([lon, lat], i) => {
      const [x, y] = toXY(lon, lat);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  };

  for (const ring of COARSE_WORLD_RINGS) {
    drawRing(ring, '#ffffff', '#0b0e0d', 1.4);
  }

  for (const poly of africaPolys) {
    const isTogo = poly.iso === 'TGO';
    drawRing(poly.pts, isTogo ? '#143d30' : '#ffffff', isTogo ? '#d4a62a' : '#0b0e0d', isTogo ? 2.4 : 1.15);
  }
}

function makeQrCardTexture(opts: { bg: string; fg: string; accent: string; label: string; sub: string; seed: number }): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 680;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, c.width, c.height);

    // Outer hairline border
    ctx.strokeStyle = opts.accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(24, 24, c.width - 48, c.height - 48);

    // Label top
    ctx.fillStyle = opts.accent;
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(opts.label, c.width / 2, 92);

    // Crisp deterministic QR matrix
    const size = 15;
    const cell = 18;
    const startX = (c.width - size * cell) / 2;
    const startY = 148;
    ctx.fillStyle = opts.bg === '#0b0e0d' ? '#161b19' : '#f7f7f5';
    ctx.fillRect(startX - 20, startY - 20, size * cell + 40, size * cell + 40);

    const drawFinder = (gx: number, gy: number) => {
      ctx.fillStyle = opts.fg;
      ctx.fillRect(startX + gx * cell, startY + gy * cell, 5 * cell, 5 * cell);
      ctx.fillStyle = opts.bg;
      ctx.fillRect(startX + (gx + 1) * cell, startY + (gy + 1) * cell, 3 * cell, 3 * cell);
      ctx.fillStyle = opts.accent;
      ctx.fillRect(startX + (gx + 2) * cell, startY + (gy + 2) * cell, cell, cell);
    };

    ctx.fillStyle = opts.fg;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const inFinder = (x < 6 && y < 6) || (x > size - 7 && y < 6) || (x < 6 && y > size - 7);
        if (inFinder) continue;
        const hash = Math.sin((x + 1) * 12.9898 + (y + 1) * 78.233 + opts.seed * 31.7) * 43758.5453;
        if (hash - Math.floor(hash) > 0.44) {
          ctx.fillRect(startX + x * cell + 1, startY + y * cell + 1, cell - 2, cell - 2);
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(size - 5, 0);
    drawFinder(0, size - 5);

    ctx.fillStyle = opts.fg;
    ctx.font = '700 32px ui-monospace, monospace';
    ctx.fillText(opts.sub, c.width / 2, 540);
    ctx.fillStyle = opts.accent;
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText('OMNI 2027 · VÉRIFIÉ', c.width / 2, 594);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildChristmasTree(scale = 1): THREE.Group {
  const tree = new THREE.Group();
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x143d30, roughness: 0.58, metalness: 0.08, flatShading: true });
  const pineLightMat = new THREE.MeshStandardMaterial({ color: 0x1d5442, roughness: 0.55, metalness: 0.06, flatShading: true });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.85, metalness: 0.02 });
  const rubyMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.18, metalness: 0.72, emissive: 0x3b0808, emissiveIntensity: 0.35 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a62a, roughness: 0.22, metalness: 0.88, emissive: 0x4b3606, emissiveIntensity: 0.28 });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xfbfbfa, roughness: 0.75, metalness: 0.02 });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.45, 10), trunkMat);
  trunk.position.y = 0.22;
  trunk.castShadow = true;
  tree.add(trunk);

  const tiers = [
    { r: 0.92, h: 0.85, y: 0.78, mat: pineMat },
    { r: 0.74, h: 0.78, y: 1.28, mat: pineLightMat },
    { r: 0.56, h: 0.7, y: 1.74, mat: pineMat },
    { r: 0.38, h: 0.58, y: 2.15, mat: pineLightMat },
    { r: 0.22, h: 0.44, y: 2.48, mat: pineMat },
  ];

  tiers.forEach((tier, idx) => {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(tier.r, tier.h, 8), tier.mat);
    cone.position.y = tier.y;
    cone.rotation.y = idx * 0.38;
    cone.castShadow = true;
    cone.receiveShadow = true;
    tree.add(cone);

    // Subtle snow dusting rim on lower 3 tiers
    if (idx < 3) {
      const dust = new THREE.Mesh(new THREE.TorusGeometry(tier.r * 0.72, 0.028, 8, 16), snowMat);
      dust.rotation.x = Math.PI / 2;
      dust.position.y = tier.y - tier.h * 0.3;
      tree.add(dust);
    }

    // Ornaments around each tier
    const count = idx < 2 ? 6 : 4;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + idx * 0.7;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.068 - idx * 0.006, 14, 14), i % 2 === 0 ? rubyMat : goldMat);
      const rad = tier.r * 0.84;
      orb.position.set(Math.cos(angle) * rad, tier.y - tier.h * 0.34, Math.sin(angle) * rad);
      tree.add(orb);
    }
  });

  // Spiral golden garland ribbon
  const spiralPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 52; i++) {
    const t = i / 52;
    const angle = t * Math.PI * 6.5;
    const y = 0.55 + t * 2.02;
    const r = (1 - t) * 0.86 + 0.08;
    spiralPts.push(new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r));
  }
  const garlandGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiralPts), 80, 0.02, 6, false);
  const garland = new THREE.Mesh(garlandGeo, goldMat);
  tree.add(garland);

  // Star topper (two crossed octahedrons for crisp silhouette)
  const starGroup = new THREE.Group();
  const starA = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), goldMat);
  const starB = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), goldMat);
  starB.rotation.z = Math.PI / 4;
  starB.scale.set(0.85, 0.85, 0.85);
  starGroup.add(starA, starB);
  starGroup.position.y = 2.82;
  starGroup.name = 'tree_star';
  tree.add(starGroup);

  tree.scale.setScalar(scale);
  return tree;
}

function buildSantaHat(scale = 1): THREE.Group {
  const hat = new THREE.Group();
  const rubyVelvet = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.72, metalness: 0.04 });
  const furMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.0 });

  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.085, 14, 28), furMat);
  brim.rotation.x = Math.PI / 2;
  hat.add(brim);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02, 0),
    new THREE.Vector3(0.06, 0.28, 0),
    new THREE.Vector3(0.24, 0.44, 0.05),
    new THREE.Vector3(0.42, 0.28, 0.08),
  ]);
  // Build tapered cone + curved tail
  const baseCone = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.56, 20), rubyVelvet);
  baseCone.position.set(0.06, 0.26, 0);
  baseCone.rotation.z = -0.28;
  hat.add(baseCone);

  const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.1, 10, false), rubyVelvet);
  tail.scale.set(0.88, 0.88, 0.88);
  hat.add(tail);

  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 16), furMat);
  pom.position.set(0.42, 0.24, 0.07);
  hat.add(pom);

  hat.scale.setScalar(scale);
  return hat;
}

function buildEyePinWithHat(): THREE.Group {
  const group = new THREE.Group();
  const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x0b0e0d, roughness: 0.22, metalness: 0.45 });
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x143d30, roughness: 0.26, metalness: 0.35 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a62a, roughness: 0.22, metalness: 0.88 });
  const ivoryMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0.05 });

  // Pin head (rounded disc/sphere)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.48, 28, 24), pineMat);
  head.scale.set(1, 1, 0.62);
  head.position.y = 0.88;
  head.castShadow = true;
  group.add(head);

  // Pin lower taper
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.72, 20), pineMat);
  tip.rotation.x = Math.PI;
  tip.position.y = 0.34;
  tip.castShadow = true;
  group.add(tip);

  // Gold bezel ring around eye
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.036, 12, 32), goldMat);
  bezel.position.set(0, 0.89, 0.26);
  group.add(bezel);

  // Eye sclera + iris + pupil
  const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.26, 22, 18), ivoryMat);
  sclera.scale.set(1, 0.68, 0.4);
  sclera.position.set(0, 0.89, 0.22);
  group.add(sclera);

  const iris = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 16), goldMat);
  iris.scale.set(1, 1, 0.45);
  iris.position.set(0, 0.89, 0.31);
  group.add(iris);

  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 14), obsidianMat);
  pupil.scale.set(1, 1, 0.48);
  pupil.position.set(0, 0.89, 0.345);
  group.add(pupil);

  // Festive Santa Hat perched at a joyful tilt
  const hat = buildSantaHat(1.18);
  hat.position.set(-0.08, 1.32, 0.02);
  hat.rotation.set(0.06, 0.24, -0.22);
  hat.name = 'santa_hat';
  group.add(hat);

  return group;
}

function buildGiftBox(w: number, h: number, d: number, boxColor: number, ribbonColor: number): THREE.Group {
  const g = new THREE.Group();
  const boxMat = new THREE.MeshStandardMaterial({ color: boxColor, roughness: 0.38, metalness: 0.12 });
  const ribMat = new THREE.MeshStandardMaterial({ color: ribbonColor, roughness: 0.24, metalness: 0.78 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), boxMat);
  body.position.y = h / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const lid = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, h * 0.22, d * 1.06), boxMat);
  lid.position.y = h * 0.92;
  g.add(lid);

  const ribX = new THREE.Mesh(new THREE.BoxGeometry(w * 1.08, h * 1.04, d * 0.16), ribMat);
  ribX.position.y = h * 0.52;
  g.add(ribX);

  const ribZ = new THREE.Mesh(new THREE.BoxGeometry(w * 0.16, h * 1.04, d * 1.08), ribMat);
  ribZ.position.y = h * 0.52;
  g.add(ribZ);

  const bowL = new THREE.Mesh(new THREE.TorusGeometry(w * 0.18, 0.025, 8, 18), ribMat);
  bowL.position.set(-w * 0.14, h * 1.1, 0);
  bowL.rotation.z = 0.55;
  g.add(bowL);

  const bowR = bowL.clone();
  bowR.position.x = w * 0.14;
  bowR.rotation.z = -0.55;
  g.add(bowR);

  return g;
}

export function mountOmniChristmas3d(container: HTMLElement, options: MountOptions = {}): Christmas3dController {
  const isSoftwareGl = detectSoftwareGl();
  let preset: ChristmasScenePreset = options.initialPreset ?? 'globe';
  let festiveLevel: FestiveLevel = options.initialFestive ?? 'full';
  let paused = false;
  let disposed = false;
  let contextLost = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);

  const width = Math.max(container.clientWidth || 640, 320);
  const height = Math.max(container.clientHeight || 420, 260);
  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 60);
  camera.position.set(0.9, 1.35, 5.4);

  const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.setAttribute('aria-label', 'Scène 3D interactive Omni 2027 Édition Noël');
  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 3.2;
  controls.maxDistance = 9.0;
  controls.maxPolarAngle = Math.PI * 0.72;

  // Studio luxury lighting
  const hemi = new THREE.HemisphereLight(0xf6f8fb, 0xe8e1d5, 1.0);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
  keyLight.position.set(5, 7, 5);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.radius = 4;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xd9eae3, 0.85);
  rimLight.position.set(-5, 3, -4);
  scene.add(rimLight);

  // Soft studio shadow receiver disc on pure white
  const groundMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.0 });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(7, 48), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2.18;
  ground.receiveShadow = true;
  scene.add(ground);

  // ── GROUP 1: OBSIDIAN/WHITE GLOBE + LOMÉ ARCS + FESTIVE ACCENTS ───────────
  const globeGroup = new THREE.Group();
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = 2048;
  mapCanvas.height = 1024;
  drawGlobeTexture(mapCanvas, []);
  const globeTex = new THREE.CanvasTexture(mapCanvas);
  globeTex.colorSpace = THREE.SRGBColorSpace;
  globeTex.anisotropy = 4;

  const globeMat = new THREE.MeshStandardMaterial({
    map: globeTex,
    roughness: 0.34,
    metalness: 0.14,
  });
  const globeMesh = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_RADIUS, isSoftwareGl ? 36 : 64, isSoftwareGl ? 24 : 48), globeMat);
  globeMesh.castShadow = true;
  // Rotate so Africa / Lomé faces forward comfortably
  globeGroup.rotation.y = -Math.PI * 0.52;
  globeGroup.add(globeMesh);

  // Brushed gold meridian cradle arc
  const goldArcMat = new THREE.MeshStandardMaterial({ color: 0xc59a27, roughness: 0.24, metalness: 0.88 });
  const cradle = new THREE.Mesh(new THREE.TorusGeometry(GLOBE_RADIUS + 0.14, 0.022, 12, 96, Math.PI * 1.15), goldArcMat);
  cradle.rotation.set(0, 0.25, -Math.PI * 0.58);
  globeGroup.add(cradle);

  // Lomé anchor & festive mini beacon
  const lomePos = latLonToVec3(LOME_LAT, LOME_LON, GLOBE_RADIUS + 0.02);
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x143d30, emissive: 0x1e6b53, emissiveIntensity: 0.9, roughness: 0.25 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 16), beaconMat);
  beacon.position.copy(lomePos);
  globeGroup.add(beacon);

  const lomeRing = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.015, 10, 28), new THREE.MeshStandardMaterial({ color: 0xd4a62a, roughness: 0.2, metalness: 0.9 }));
  lomeRing.position.copy(lomePos);
  lomeRing.lookAt(lomePos.clone().multiplyScalar(2));
  globeGroup.add(lomeRing);

  // Arcs from global/regional hubs into Lomé
  const hubCoords: Array<[number, number, number]> = [
    [5.35, -4.0, 0xd4a62a], // Abidjan
    [6.52, 3.38, 0x1e6b53], // Lagos
    [14.71, -17.46, 0xb91c1c], // Dakar
    [48.85, 2.35, 0xd4a62a], // Paris
    [33.57, -7.59, 0x1e6b53], // Casablanca
  ];
  hubCoords.forEach(([lat, lon, color]) => {
    const start = latLonToVec3(lat, lon, GLOBE_RADIUS + 0.01);
    const mid = start.clone().add(lomePos).multiplyScalar(0.5).normalize().multiplyScalar(GLOBE_RADIUS + 0.42);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, lomePos);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.013, 6, false),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.65 }),
    );
    globeGroup.add(tube);
  });

  // Companion Christmas pine perched gracefully next to the globe
  const sideTree = buildChristmasTree(0.76);
  sideTree.position.set(-2.22, -2.02, 0.35);
  sideTree.name = 'festive_globe_tree';

  const sideGift = buildGiftBox(0.52, 0.44, 0.52, 0xb91c1c, 0xd4a62a);
  sideGift.position.set(-1.58, -2.02, 0.92);
  sideGift.rotation.y = 0.42;

  const sideGiftB = buildGiftBox(0.38, 0.32, 0.38, 0x0b0e0d, 0xd4a62a);
  sideGiftB.position.set(1.92, -2.02, 0.85);
  sideGiftB.rotation.y = -0.35;

  // Festive Santa hat resting lightly at the top-right edge of the globe
  const globeHat = buildSantaHat(0.86);
  globeHat.position.set(0.38, GLOBE_RADIUS - 0.14, 0.2);
  globeHat.rotation.set(0.05, 0.2, -0.34);
  globeHat.name = 'festive_globe_hat';

  const globeFestiveGroup = new THREE.Group();
  globeFestiveGroup.add(sideTree, sideGift, sideGiftB, globeHat);
  globeGroup.add(globeHat);
  scene.add(globeGroup);
  scene.add(sideTree, sideGift, sideGiftB);

  // ── GROUP 2: CHRISTMAS HUB DIORAMA (Eye-Pin + Santa Hat + Tree + Gifts) ───
  const hubGroup = new THREE.Group();
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.25, 0.24, 48),
    new THREE.MeshStandardMaterial({ color: 0xf7f7f5, roughness: 0.35, metalness: 0.08 }),
  );
  plinth.position.y = -1.25;
  plinth.receiveShadow = true;
  hubGroup.add(plinth);

  const plinthRim = new THREE.Mesh(new THREE.TorusGeometry(2.16, 0.028, 10, 64), goldArcMat);
  plinthRim.rotation.x = Math.PI / 2;
  plinthRim.position.y = -1.13;
  hubGroup.add(plinthRim);

  const heroTree = buildChristmasTree(1.02);
  heroTree.position.set(-0.88, -1.13, -0.15);
  hubGroup.add(heroTree);

  const eyePin = buildEyePinWithHat();
  eyePin.position.set(0.72, -1.12, 0.32);
  eyePin.rotation.y = -0.26;
  hubGroup.add(eyePin);

  const gift1 = buildGiftBox(0.56, 0.46, 0.56, 0xb91c1c, 0xd4a62a);
  gift1.position.set(-0.1, -1.13, 0.85);
  gift1.rotation.y = 0.25;
  const gift2 = buildGiftBox(0.46, 0.38, 0.46, 0x0b0e0d, 0xd4a62a);
  gift2.position.set(1.25, -1.13, 0.88);
  gift2.rotation.y = -0.45;
  const gift3 = buildGiftBox(0.42, 0.52, 0.42, 0x143d30, 0xfbfbfa);
  gift3.position.set(-1.35, -1.13, 0.72);
  gift3.rotation.y = 0.65;
  hubGroup.add(gift1, gift2, gift3);

  hubGroup.visible = false;
  scene.add(hubGroup);

  // ── GROUP 3: DUAL QR HOLOGRAPHIC STAGE ────────────────────────────────────
  const qrGroup = new THREE.Group();
  const entityTex = makeQrCardTexture({
    bg: '#ffffff',
    fg: '#0b0e0d',
    accent: '#143d30',
    label: 'QR D’ENTITÉ · VITRINE',
    sub: 'OMNI-PLACE',
    seed: 11,
  });
  const txnTex = makeQrCardTexture({
    bg: '#0b0e0d',
    fg: '#ffffff',
    accent: '#d4a62a',
    label: 'QR DE TRANSACTION',
    sub: 'OMN-2027',
    seed: 29,
  });

  const entityCard = new THREE.Mesh(
    new THREE.BoxGeometry(1.42, 1.9, 0.08),
    [
      new THREE.MeshStandardMaterial({ color: 0xe4e6e8, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: 0xe4e6e8, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: 0xe4e6e8, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: 0xe4e6e8, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ map: entityTex, roughness: 0.25, metalness: 0.06 }),
      new THREE.MeshStandardMaterial({ color: 0x143d30, roughness: 0.3 }),
    ],
  );
  entityCard.position.set(-1.05, 0.05, 0.2);
  entityCard.rotation.y = 0.24;
  entityCard.castShadow = true;

  const txnCard = new THREE.Mesh(
    new THREE.BoxGeometry(1.42, 1.9, 0.08),
    [
      new THREE.MeshStandardMaterial({ color: 0xc59a27, roughness: 0.25, metalness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0xc59a27, roughness: 0.25, metalness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0xc59a27, roughness: 0.25, metalness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0xc59a27, roughness: 0.25, metalness: 0.85 }),
      new THREE.MeshStandardMaterial({ map: txnTex, roughness: 0.22, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: 0x0b0e0d, roughness: 0.3 }),
    ],
  );
  txnCard.position.set(1.05, 0.05, -0.1);
  txnCard.rotation.y = -0.24;
  txnCard.castShadow = true;

  const linkCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.35, 0.25, 0.35),
    new THREE.Vector3(0, 1.15, 0.65),
    new THREE.Vector3(0.35, 0.25, 0.1),
  );
  const linkTube = new THREE.Mesh(new THREE.TubeGeometry(linkCurve, 32, 0.022, 8, false), goldArcMat);
  qrGroup.add(entityCard, txnCard, linkTube);
  qrGroup.visible = false;
  scene.add(qrGroup);

  // ── GENTLE 3D SNOW PARTICLES ──────────────────────────────────────────────
  const snowCount = isSoftwareGl ? 60 : 180;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowSpeeds = new Float32Array(snowCount);
  for (let i = 0; i < snowCount; i++) {
    snowPositions[i * 3] = (Math.random() - 0.5) * 9.5;
    snowPositions[i * 3 + 1] = Math.random() * 6.5 - 2.2;
    snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 6.5;
    snowSpeeds[i] = 0.22 + Math.random() * 0.45;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xd4a62a,
    size: 0.065,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  scene.add(snowPoints);

  // Load real Africa country borders asynchronously and repaint globe canvas
  void fetch('/boundaries/africa.geojson')
    .then((r) => (r.ok ? r.json() : null))
    .then((fc: { features?: Array<{ properties?: { ISO_A3?: string }; geometry?: { type?: string; coordinates?: unknown } }> } | null) => {
      if (!fc || disposed || !Array.isArray(fc.features)) return;
      const polys: GeoPolygon[] = [];
      for (const f of fc.features) {
        const iso = f.properties?.ISO_A3;
        const geom = f.geometry;
        if (!geom || !geom.coordinates) continue;
        if (geom.type === 'Polygon') {
          const ring = (geom.coordinates as Array<Array<[number, number]>>)[0];
          if (ring) polys.push({ pts: ring, iso });
        } else if (geom.type === 'MultiPolygon') {
          for (const p of geom.coordinates as Array<Array<Array<[number, number]>>>) {
            if (p[0]) polys.push({ pts: p[0], iso });
          }
        }
      }
      drawGlobeTexture(mapCanvas, polys);
      globeTex.needsUpdate = true;
    })
    .catch(() => {
      // Coarse silhouette already painted on frame 1
    });

  const applyVisibility = () => {
    const isGlobe = preset === 'globe';
    const isHub = preset === 'christmas_hub';
    const isQr = preset === 'dual_qr';
    const showFestive = festiveLevel !== 'off';

    globeGroup.visible = isGlobe;
    sideTree.visible = isGlobe && showFestive;
    sideGift.visible = isGlobe && festiveLevel === 'full';
    sideGiftB.visible = isGlobe && festiveLevel === 'full';
    globeHat.visible = isGlobe && showFestive;

    hubGroup.visible = isHub;
    qrGroup.visible = isQr;

    snowPoints.visible = showFestive;
    snowMat.opacity = festiveLevel === 'full' ? 0.62 : 0.34;
    ground.position.y = isHub ? -1.37 : -2.18;
  };

  const applyCameraPreset = (targetPreset: ChristmasScenePreset) => {
    preset = targetPreset;
    if (targetPreset === 'globe') {
      camera.position.set(0.25, 1.05, 7.6);
      controls.target.set(-0.2, -0.18, 0);
    } else if (targetPreset === 'christmas_hub') {
      camera.position.set(0.75, 1.08, 6.25);
      controls.target.set(0, 0.16, 0);
    } else {
      camera.position.set(0, 0.55, 5.4);
      controls.target.set(0, 0.05, 0);
    }
    controls.update();
    applyVisibility();
  };

  applyCameraPreset(preset);

  const onLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    options.onContextLossChange?.(true);
  };
  const onRestored = () => {
    contextLost = false;
    options.onContextLossChange?.(false);
  };
  renderer.domElement.addEventListener('webglcontextlost', onLost, false);
  renderer.domElement.addEventListener('webglcontextrestored', onRestored, false);

  const resize = () => {
    if (disposed) return;
    const w = Math.max(container.clientWidth || 640, 260);
    const h = Math.max(container.clientHeight || 420, 240);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  const clock = new THREE.Clock();
  let rafId = 0;
  let lastSoftDraw = 0;

  const animate = (now: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    if (paused || contextLost) return;
    if (isSoftwareGl && now - lastSoftDraw < 90) return;
    lastSoftDraw = now;

    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    if (preset === 'globe') {
      globeGroup.rotation.y += dt * 0.14;
      lomeRing.scale.setScalar(1 + Math.sin(t * 2.8) * 0.14);
      sideTree.rotation.y = Math.sin(t * 0.4) * 0.08;
    } else if (preset === 'christmas_hub') {
      hubGroup.rotation.y = Math.sin(t * 0.35) * 0.24;
      eyePin.position.y = -1.12 + Math.sin(t * 2.0) * 0.04;
      const star = heroTree.getObjectByName('tree_star');
      if (star) star.rotation.y += dt * 0.9;
    } else if (preset === 'dual_qr') {
      entityCard.position.y = 0.05 + Math.sin(t * 1.4) * 0.06;
      txnCard.position.y = 0.05 + Math.sin(t * 1.4 + 1.8) * 0.06;
      entityCard.rotation.y = 0.24 + Math.sin(t * 0.7) * 0.08;
      txnCard.rotation.y = -0.24 - Math.sin(t * 0.7) * 0.08;
    }

    if (snowPoints.visible) {
      const posAttr = snowGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < snowCount; i++) {
        let y = posAttr.getY(i) - snowSpeeds[i] * dt;
        const x = posAttr.getX(i) + Math.sin(t * 0.8 + i) * 0.002;
        if (y < -2.3) y = 4.2;
        posAttr.setXY(i, x, y);
      }
      posAttr.needsUpdate = true;
    }

    controls.update();
    renderer.render(scene, camera);
  };

  renderer.render(scene, camera);
  rafId = requestAnimationFrame(animate);

  return {
    setPreset: (next) => applyCameraPreset(next),
    setFestiveLevel: (level) => {
      festiveLevel = level;
      applyVisibility();
    },
    setPaused: (value) => {
      paused = value;
    },
    resetView: () => applyCameraPreset(preset),
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      envTex.dispose();
      pmrem.dispose();
      globeTex.dispose();
      entityTex.dispose();
      txnTex.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      renderer.dispose();
    },
  };
}
