import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type Omni3dPresetId = 'globe' | 'west_africa' | 'lome_hub' | 'eye_pin';

export type Omni3dController = {
  setPreset: (preset: Omni3dPresetId) => void;
  setPaused: (paused: boolean) => void;
  resetView: () => void;
  dispose: () => void;
};

type MountOptions = {
  initialPreset?: Omni3dPresetId;
  onContextLossChange?: (lost: boolean) => void;
};

type CameraPreset = {
  pos: [number, number, number];
  target: [number, number, number];
};

const GLOBE_RADIUS = 2.0;
const LOME_LAT = 6.1319;
const LOME_LON = 1.2255;

function latLonToVec3(latDeg: number, lonDeg: number, radius: number, out: THREE.Vector3): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  // Three.js SphereGeometry UV mapping: u=0.5 is lon=0 along +X? Standard Three SphereGeometry starts seam at -X,
  // with equirectangular x = (lon + 180)/360. With phi = (90 - lat), theta = (lon + 180):
  const phi = (Math.PI / 2) - lat;
  const theta = lon + Math.PI;
  const sinPhi = Math.sin(phi);
  out.set(
    -radius * sinPhi * Math.cos(theta),
    radius * Math.cos(phi),
    radius * sinPhi * Math.sin(theta),
  );
  return out;
}

function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    const software = /SwiftShader|llvmpipe|Software|ANGLE \(Google/i.test(rendererStr);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return software;
  } catch {
    return true;
  }
}

// Pre-computed rough continents so frame 1 is sharp immediately before GeoJSON finishes loading.
const COARSE_WORLD_RINGS: Array<Array<[number, number]>> = [
  // Africa silhouette fallback
  [[-17,15],[-13,28],[-6,36],[11,37],[25,31],[33,31],[43,12],[51,12],[41,-1],[35,-24],[20,-35],[15,-27],[12,-14],[9,4],[3,6],[-8,5],[-17,15]],
  // Europe
  [[-9,37],[-9,43],[-2,44],[2,49],[8,54],[10,58],[5,61],[15,69],[28,71],[42,66],[48,55],[40,46],[29,41],[23,38],[16,38],[12,44],[6,43],[0,39],[-5,36]],
  [[-6,50],[-5,55],[-3,58],[0,53],[1,51]],
  // Eurasia / India / SE Asia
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

function drawEquirectangularMap(
  canvas: HTMLCanvasElement,
  africaCountryPolys: GeoPolygon[],
  togoPolys: GeoPolygon[],
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const toXY = (lon: number, lat: number): [number, number] => [
    ((lon + 180) / 360) * W,
    ((90 - lat) / 180) * H,
  ];

  // Deep obsidian ocean background
  ctx.fillStyle = '#0b0e0d';
  ctx.fillRect(0, 0, W, H);

  // Subtle champagne-tinted lat/lon cartographic grid lines over oceans
  ctx.strokeStyle = 'rgba(184,134,11,0.16)';
  ctx.lineWidth = 1.1;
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

  const drawRing = (pts: Array<[number, number]>, fill: string, stroke: string, lineWidth: number) => {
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
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  // World continents: pure white with sharp black border
  for (let i = 0; i < COARSE_WORLD_RINGS.length; i++) {
    // Skip coarse Africa if detailed polygons already loaded
    if (i === 0 && africaCountryPolys.length > 0) continue;
    drawRing(COARSE_WORLD_RINGS[i], '#ffffff', '#111614', 2.8);
  }

  // Real GeoJSON Africa countries
  for (const poly of africaCountryPolys) {
    drawRing(poly.pts, '#ffffff', '#111614', 2.6);
  }

  // Real Togo boundary highlight
  for (const poly of togoPolys) {
    drawRing(poly.pts, '#edf7f2', '#143d30', 3.4);
  }
}

function extractGeoPolygons(raw: unknown, step: number): GeoPolygon[] {
  const doc = raw as { features?: Array<{ properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } }> };
  const out: GeoPolygon[] = [];
  for (const feat of doc.features ?? []) {
    const geom = feat.geometry;
    if (!geom || !geom.coordinates) continue;
    const rawPolys = geom.type === 'Polygon'
      ? [geom.coordinates as Array<Array<[number, number]>>]
      : geom.type === 'MultiPolygon'
        ? (geom.coordinates as Array<Array<Array<[number, number]>>>)
        : [];
    const iso = String(feat.properties?.ISO_A3 ?? '');
    for (const poly of rawPolys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < outer.length; i += step) {
        pts.push([outer[i][0], outer[i][1]]);
      }
      if (pts.length >= 3) out.push({ pts, iso });
    }
  }
  return out;
}

/**
 * Builds the 7-part procedural 3D Omni Eye-Pin hero assembly
 * aligned cleanly with +Y pointing outward along the sphere surface normal.
 */
function buildEyePinAssembly(softwareGl: boolean, registerDisposable: (obj: THREE.Object3D) => void): {
  group: THREE.Group;
  pulseRings: THREE.Mesh[];
  irisMesh: THREE.Mesh;
} {
  const root = new THREE.Group();
  root.name = 'OmniEyePinHero';

  // 1. Sculpted Porcelain-White Teardrop Pin Shell (matches redesigned APK logo)
  const dropShape = new THREE.Shape();
  dropShape.moveTo(0, 0);
  dropShape.bezierCurveTo(0.24, 0.24, 0.34, 0.42, 0.34, 0.62);
  dropShape.absarc(0, 0.62, 0.34, 0, Math.PI, false);
  dropShape.bezierCurveTo(-0.34, 0.42, -0.24, 0.24, 0, 0);

  const shellGeo = new THREE.ExtrudeGeometry(dropShape, {
    depth: 0.095,
    bevelEnabled: true,
    bevelSegments: 5,
    steps: 1,
    bevelSize: 0.03,
    bevelThickness: 0.03,
  });
  shellGeo.center();
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: '#fcf7f2',
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });
  const shellMesh = new THREE.Mesh(shellGeo, shellMat);
  shellMesh.position.set(0, 0.48, 0);
  shellMesh.castShadow = !softwareGl;
  root.add(shellMesh);

  // 2. Warm Coral-Terracotta Recessed Teardrop Cavity (matches redesigned APK logo)
  const innerDrop = new THREE.Shape();
  innerDrop.moveTo(0, 0.11);
  innerDrop.bezierCurveTo(0.17, 0.29, 0.24, 0.44, 0.24, 0.61);
  innerDrop.absarc(0, 0.61, 0.24, 0, Math.PI, false);
  innerDrop.bezierCurveTo(-0.24, 0.44, -0.17, 0.29, 0, 0.11);
  const innerDishGeo = new THREE.ExtrudeGeometry(innerDrop, {
    depth: 0.115,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: 0.014,
    bevelThickness: 0.012,
  });
  innerDishGeo.center();
  const innerDishMat = new THREE.MeshPhysicalMaterial({
    color: '#f27e45',
    roughness: 0.28,
    metalness: 0.08,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
  });
  const innerDishMesh = new THREE.Mesh(innerDishGeo, innerDishMat);
  innerDishMesh.position.set(0, 0.50, 0);
  root.add(innerDishMesh);

  // 3. Sculpted Porcelain Almond Eye Rim (proud on front & back)
  const almond = new THREE.Shape();
  almond.moveTo(-0.195, 0);
  almond.quadraticCurveTo(0, 0.14, 0.195, 0);
  almond.quadraticCurveTo(0, -0.14, -0.195, 0);
  const scleraGeo = new THREE.ExtrudeGeometry(almond, {
    depth: 0.155,
    bevelEnabled: true,
    bevelSegments: 4,
    bevelSize: 0.018,
    bevelThickness: 0.016,
  });
  scleraGeo.center();
  const scleraMat = new THREE.MeshPhysicalMaterial({
    color: '#fdf9f5',
    roughness: 0.14,
    metalness: 0.04,
    clearcoat: 0.92,
    clearcoatRoughness: 0.1,
  });
  const scleraMesh = new THREE.Mesh(scleraGeo, scleraMat);
  scleraMesh.position.set(0, 0.59, 0);
  root.add(scleraMesh);

  // 4. Recessed Warm Coral Eye Cavity (true to the APK emblem silhouette)
  const cavityGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.192, 32);
  cavityGeo.rotateX(Math.PI / 2);
  const cavityMat = new THREE.MeshStandardMaterial({
    color: '#e66c32',
    roughness: 0.3,
    metalness: 0.12,
  });
  const cavityMesh = new THREE.Mesh(cavityGeo, cavityMat);
  cavityMesh.position.set(0, 0.59, 0);
  root.add(cavityMesh);

  // 5. Crisp Emerald/Gold Verification Halo Ring (Front & Back)
  const irisGeo = new THREE.TorusGeometry(0.072, 0.011, 16, 40);
  const irisMat = new THREE.MeshStandardMaterial({
    color: '#1e8e6e',
    emissive: '#1e8e6e',
    emissiveIntensity: 0.25,
    roughness: 0.22,
    metalness: 0.45,
  });
  const irisMesh = new THREE.Mesh(irisGeo, irisMat);
  irisMesh.position.set(0, 0.59, 0.098);
  root.add(irisMesh);

  const irisBack = irisMesh.clone();
  irisBack.position.set(0, 0.59, -0.098);
  root.add(irisBack);

  // 6. Subtle Ceramic Cornea Highlight Dome (Front & Back)
  const lensGeo = new THREE.SphereGeometry(0.078, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.46);
  lensGeo.rotateX(Math.PI / 2);
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: '#fff4ec',
    roughness: 0.08,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transmission: softwareGl ? 0 : 0.45,
    opacity: softwareGl ? 0.26 : 0.85,
    transparent: true,
  });
  const lensMesh = new THREE.Mesh(lensGeo, lensMat);
  lensMesh.position.set(0, 0.59, 0.074);
  root.add(lensMesh);

  const lensBack = lensMesh.clone();
  lensBack.rotation.y = Math.PI;
  lensBack.position.set(0, 0.59, -0.074);
  root.add(lensBack);

  // 7. Ground Anchor Pedestal & Concentric Radar Beacon Rings
  const anchorGeo = new THREE.CylinderGeometry(0.042, 0.058, 0.05, 24);
  const anchorMat = new THREE.MeshStandardMaterial({ color: '#1e8e6e', roughness: 0.3, metalness: 0.5 });
  const anchorMesh = new THREE.Mesh(anchorGeo, anchorMat);
  anchorMesh.position.set(0, 0.025, 0);
  root.add(anchorMesh);

  const pulseRings: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const rGeo = new THREE.RingGeometry(0.11, 0.145, 48);
    rGeo.rotateX(-Math.PI / 2);
    const rMat = new THREE.MeshBasicMaterial({
      color: i === 0 ? '#1e8e6e' : '#b8860b',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(rGeo, rMat);
    ring.position.set(0, 0.015 + i * 0.004, 0);
    ring.userData.phase = i * 0.5;
    root.add(ring);
    pulseRings.push(ring);
  }

  registerDisposable(root);
  return { group: root, pulseRings, irisMesh };
}

export function mountOmni3dShowcase(container: HTMLElement, options: MountOptions = {}): Omni3dController {
  const softwareGl = detectSoftwareGl();
  const width = Math.max(280, container.clientWidth || 640);
  const height = Math.max(220, container.clientHeight || 360);

  const renderer = new THREE.WebGLRenderer({
    antialias: !softwareGl,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(softwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !softwareGl;
  if (!softwareGl) renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ffffff');
  scene.fog = new THREE.FogExp2('#ffffff', 0.022);

  // PMREM studio environment lighting
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRt = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRt.texture;

  const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);

  // Pre-compute Lomé normal & presets on the sphere
  const lomeSurface = new THREE.Vector3();
  latLonToVec3(LOME_LAT, LOME_LON, GLOBE_RADIUS, lomeSurface);
  const lomeNormal = lomeSurface.clone().normalize();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const sideAxis = new THREE.Vector3(1, 0, 0).crossVectors(upAxis, lomeNormal).normalize();

  const presets: Record<Omni3dPresetId, CameraPreset> = {
    globe: {
      pos: lomeNormal.clone().multiplyScalar(5.9).addScaledVector(upAxis, 1.0).addScaledVector(sideAxis, -1.9).toArray() as [number, number, number],
      target: [0, 0, 0],
    },
    west_africa: {
      pos: lomeNormal.clone().multiplyScalar(4.85).addScaledVector(upAxis, 1.05).addScaledVector(sideAxis, 1.45).toArray() as [number, number, number],
      target: lomeNormal.clone().multiplyScalar(0.85).toArray() as [number, number, number],
    },
    lome_hub: {
      pos: lomeSurface.clone().addScaledVector(lomeNormal, 1.45).addScaledVector(sideAxis, 0.92).addScaledVector(upAxis, 0.48).toArray() as [number, number, number],
      target: lomeSurface.clone().addScaledVector(lomeNormal, 0.14).toArray() as [number, number, number],
    },
    eye_pin: {
      pos: lomeSurface.clone().addScaledVector(lomeNormal, 0.46).addScaledVector(sideAxis, 0.84).addScaledVector(upAxis, 0.34).toArray() as [number, number, number],
      target: lomeSurface.clone().addScaledVector(lomeNormal, 0.24).toArray() as [number, number, number],
    },
  };

  const startPresetId: Omni3dPresetId = options.initialPreset ?? 'west_africa';
  camera.position.set(...presets[startPresetId].pos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !softwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 0.65;
  controls.maxDistance = 9.5;
  controls.target.set(...presets[startPresetId].target);
  controls.update();

  // Studio Daylight + Festive Rim Lighting
  const hemiLight = new THREE.HemisphereLight('#ffffff', '#e6e2d8', 1.18);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight('#fff8eb', 2.05);
  keyLight.position.copy(lomeNormal).multiplyScalar(7).add(new THREE.Vector3(3.5, 4.5, 2.5));
  if (!softwareGl) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#1e8e6e', 0.95);
  rimLight.position.copy(lomeNormal).multiplyScalar(-5).add(new THREE.Vector3(-4, 2, -3));
  scene.add(rimLight);

  const disposables: THREE.Object3D[] = [];
  const registerDisposable = (obj: THREE.Object3D) => { disposables.push(obj); };

  // World spinning pivot
  const worldPivot = new THREE.Group();
  scene.add(worldPivot);

  // Equirectangular Globe Canvas Texture
  const texCanvas = document.createElement('canvas');
  texCanvas.width = 2048;
  texCanvas.height = 1024;
  drawEquirectangularMap(texCanvas, [], []);
  const globeTex = new THREE.CanvasTexture(texCanvas);
  globeTex.colorSpace = THREE.SRGBColorSpace;
  globeTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const globeGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 72, 48);
  const globeMat = new THREE.MeshStandardMaterial({
    map: globeTex,
    roughness: 0.68,
    metalness: 0.08,
  });
  const globeMesh = new THREE.Mesh(globeGeo, globeMat);
  globeMesh.receiveShadow = !softwareGl;
  worldPivot.add(globeMesh);
  registerDisposable(globeMesh);

  // Subtle Pine Atmospheric Halo Ring
  const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.032, 48, 32);
  const haloMat = new THREE.MeshBasicMaterial({
    color: '#143d30',
    transparent: true,
    opacity: 0.06,
    side: THREE.BackSide,
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  worldPivot.add(haloMesh);
  registerDisposable(haloMesh);

  // Champagne Gold Orbital Meridian Ring
  const orbitRingGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.18, 0.005, 8, 96);
  const orbitRingMat = new THREE.MeshBasicMaterial({ color: '#b8860b', transparent: true, opacity: 0.38 });
  const orbitRing = new THREE.Mesh(orbitRingGeo, orbitRingMat);
  orbitRing.rotation.x = Math.PI * 0.42;
  orbitRing.rotation.y = Math.PI * 0.16;
  worldPivot.add(orbitRing);
  registerDisposable(orbitRing);

  // Festive Winter Sparkle Particles around the globe
  const sparkleCount = 96;
  const sparklePos = new Float32Array(sparkleCount * 3);
  for (let i = 0; i < sparkleCount; i++) {
    const r = GLOBE_RADIUS * (1.22 + ((i * 37) % 100) / 140);
    const phi = Math.acos(1 - (2 * (i + 0.5)) / sparkleCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    sparklePos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    sparklePos[i * 3 + 1] = r * Math.cos(phi);
    sparklePos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const sparkleGeo = new THREE.BufferGeometry();
  sparkleGeo.setAttribute('position', new THREE.BufferAttribute(sparklePos, 3));
  const sparkleMat = new THREE.PointsMaterial({ color: '#b8860b', size: 0.042, transparent: true, opacity: 0.55 });
  const sparklePoints = new THREE.Points(sparkleGeo, sparkleMat);
  worldPivot.add(sparklePoints);
  registerDisposable(sparklePoints);

  // Mount composite Eye-Pin at Lomé
  const eyePin = buildEyePinAssembly(softwareGl, registerDisposable);
  eyePin.group.scale.setScalar(0.46);
  eyePin.group.position.copy(lomeSurface);
  eyePin.group.quaternion.setFromUnitVectors(upAxis, lomeNormal);
  worldPivot.add(eyePin.group);

  // Regional West African Hub Nodes & Verification Arcs (TubeGeometry)
  const regionalHubs: Array<[number, number]> = [
    [6.3703, 2.3912],  // Cotonou
    [5.6037, -0.1870], // Accra
    [5.3599, -4.0083], // Abidjan
    [6.5244, 3.3792],  // Lagos
    [9.5511, 1.1861],  // Kara
  ];
  const nodeGeo = new THREE.SphereGeometry(0.026, 16, 12);
  const nodeMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', emissive: '#b91c1c', emissiveIntensity: 0.35, roughness: 0.25 });
  const arcMat = new THREE.MeshBasicMaterial({ color: '#b8860b', transparent: true, opacity: 0.7 });
  const vStart = new THREE.Vector3();
  const vEnd = new THREE.Vector3();
  const vMid = new THREE.Vector3();

  for (const [lat, lon] of regionalHubs) {
    latLonToVec3(lat, lon, GLOBE_RADIUS + 0.012, vEnd);
    const nodeMesh = new THREE.Mesh(nodeGeo, nodeMat);
    nodeMesh.position.copy(vEnd);
    worldPivot.add(nodeMesh);
    registerDisposable(nodeMesh);

    vStart.copy(lomeSurface);
    vMid.copy(vStart).add(vEnd).multiplyScalar(0.5).normalize().multiplyScalar(GLOBE_RADIUS + 0.26);
    const curve = new THREE.QuadraticBezierCurve3(vStart.clone(), vMid.clone(), vEnd.clone());
    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.007, 8, false);
    const arcMesh = new THREE.Mesh(tubeGeo, arcMat);
    worldPivot.add(arcMesh);
    registerDisposable(arcMesh);
  }

  // Animation & Coalesced Rendering State (Zero-alloc scratch objects)
  let disposed = false;
  let paused = false;
  let contextLost = false;
  let dirty = true;
  let rafId: number | null = null;
  let paceTimer: number | null = null;
  let transitionActive = false;
  const targetPos = new THREE.Vector3(...presets.west_africa.pos);
  const targetLook = new THREE.Vector3(...presets.west_africa.target);
  const tmpColor = new THREE.Color();
  void tmpColor;

  const scheduleNextFrame = (drawDurationMs = 0) => {
    if (disposed || contextLost) return;
    if (rafId !== null || paceTimer !== null) return;
    const kick = () => {
      paceTimer = null;
      if (disposed || contextLost) return;
      rafId = window.requestAnimationFrame(tick);
    };
    if (softwareGl) {
      const waitMs = Math.max(16, Math.round(drawDurationMs * 2));
      paceTimer = window.setTimeout(kick, waitMs);
    } else {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const requestRender = () => {
    dirty = true;
    scheduleNextFrame(0);
  };

  // Load crisp real Africa + Togo GeoJSON asynchronously onto the globe CanvasTexture
  const abortCtrl = new AbortController();
  void (async () => {
    try {
      const [africaRes, togoRes] = await Promise.all([
        fetch('/boundaries/africa.geojson', { signal: abortCtrl.signal }),
        fetch('/boundaries/togo.geojson', { signal: abortCtrl.signal }),
      ]);
      if (disposed) return;
      const parseBom = async (res: Response) => JSON.parse((await res.text()).replace(/^\uFEFF/, ''));
      const africaJson = africaRes.ok ? await parseBom(africaRes) : null;
      const togoJson = togoRes.ok ? await parseBom(togoRes) : null;
      if (disposed) return;
      const africaPolys = africaJson ? extractGeoPolygons(africaJson, 2) : [];
      const togoPolys = togoJson ? extractGeoPolygons(togoJson, 2) : [];
      drawEquirectangularMap(texCanvas, africaPolys, togoPolys);
      globeTex.needsUpdate = true;
      requestRender();
    } catch {
      /* Fallback coarse polygons already rendered synchronously on frame 1 */
    }
  })();

  let lastTime = performance.now();

  function tick(now: number) {
    rafId = null;
    if (disposed || contextLost) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (transitionActive) {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, targetPos.x, 6.2, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, targetPos.y, 6.2, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, targetPos.z, 6.2, dt);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, targetLook.x, 6.2, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, targetLook.y, 6.2, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, targetLook.z, 6.2, dt);
      if (camera.position.distanceToSquared(targetPos) < 0.0004 && controls.target.distanceToSquared(targetLook) < 0.0004) {
        transitionActive = false;
      }
      dirty = true;
    }

    if (!paused) {
      // Gentle living spin of orbital ring + eye beacon pulse
      orbitRing.rotation.z += dt * 0.16;
      worldPivot.rotation.y += dt * 0.045;
      const tSec = now * 0.001;
      for (const ring of eyePin.pulseRings) {
        const phase = (tSec * 0.55 + (ring.userData.phase as number)) % 1;
        const scale = 1 + phase * 2.2;
        ring.scale.set(scale, 1, scale);
        (ring.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.72;
      }
      dirty = true;
    }

    const controlsChanged = controls.update();
    if (controlsChanged) dirty = true;

    let drawMs = 0;
    if (dirty) {
      dirty = false;
      const t0 = performance.now();
      renderer.render(scene, camera);
      drawMs = performance.now() - t0;
    }

    if (!paused || transitionActive || controlsChanged || dirty) {
      scheduleNextFrame(drawMs);
    }
  }

  const handleControlStart = () => {
    transitionActive = false;
    requestRender();
  };
  const handleControlChange = () => {
    requestRender();
  };
  controls.addEventListener('start', handleControlStart);
  controls.addEventListener('change', handleControlChange);

  const handleResize = () => {
    if (disposed) return;
    const w = Math.max(240, container.clientWidth || 640);
    const h = Math.max(200, container.clientHeight || 360);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    requestRender();
  };
  const ro = new ResizeObserver(handleResize);
  ro.observe(container);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    if (rafId !== null) { window.cancelAnimationFrame(rafId); rafId = null; }
    if (paceTimer !== null) { window.clearTimeout(paceTimer); paceTimer = null; }
    options.onContextLossChange?.(true);
  };
  const handleContextRestored = () => {
    contextLost = false;
    options.onContextLossChange?.(false);
    requestRender();
  };
  renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

  requestRender();

  return {
    setPreset: (presetId: Omni3dPresetId) => {
      const preset = presets[presetId];
      // Reset gentle pivot rotation smoothly when targeting a specific geographic view
      if (presetId !== 'globe') worldPivot.rotation.y = 0;
      targetPos.set(...preset.pos);
      targetLook.set(...preset.target);
      transitionActive = true;
      requestRender();
    },
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (!paused) requestRender();
    },
    resetView: () => {
      worldPivot.rotation.y = 0;
      targetPos.set(...presets.west_africa.pos);
      targetLook.set(...presets.west_africa.target);
      transitionActive = true;
      requestRender();
    },
    dispose: () => {
      disposed = true;
      abortCtrl.abort();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (paceTimer !== null) window.clearTimeout(paceTimer);
      ro.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('change', handleControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      for (const obj of disposables) {
        obj.traverse((child) => {
          const m = child as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              const std = mat as THREE.MeshStandardMaterial;
              std.map?.dispose();
              mat.dispose();
            }
          }
        });
      }
      globeTex.dispose();
      envRt.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
