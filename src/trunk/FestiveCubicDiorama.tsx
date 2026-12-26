import { useEffect, useRef, useState } from 'react';
import { Gift } from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface FestiveCubicDioramaProps {
  compact?: boolean;
}

/**
 * Compact cubic Three.js festive diorama styled directly after OmniStoryboard3D:
 * white minimalist ground platform, obsidian ocean strip, blocky storefronts,
 * floating emerald Omni pin, wrapped gift cubes, layered cubic pine tree, and
 * gentle voxel snow cubes.
 */
export function FestiveCubicDiorama({ compact = false }: FestiveCubicDioramaProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const isSoftwareGl = detectSoftwareGl();
    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'low-power',
      });
    } catch {
      setFallback(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf0ef);
    scene.fog = new THREE.Fog(0xedf0ef, 12, 28);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTex;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.32;
    }
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, 16 / 10, 0.2, 60);
    camera.position.set(6.8, 5.2, 7.6);
    camera.lookAt(0, 1.0, 0);

    // 3:1 warm key + cool sky fill matching Storyboard 3D
    scene.add(new THREE.HemisphereLight(0xf1f6fa, 0xb2bbb7, 0.85));
    const key = new THREE.DirectionalLight(0xfff5e4, 1.55);
    key.position.set(7, 11, 6);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(512, 512);
    key.shadow.bias = -0.0004;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x9eead0, 0.45);
    rim.position.set(-7, 4, -8);
    scene.add(rim);

    const world = new THREE.Group();
    scene.add(world);

    // Minimalist white island platform + obsidian ocean strip
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xf7f8f7, roughness: 0.92 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.4, 5.2), baseMat);
    plinth.position.set(0, -0.2, 0.3);
    plinth.receiveShadow = true;
    world.add(plinth);

    const ocean = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 0.16, 1.8),
      new THREE.MeshStandardMaterial({ color: 0x090b0b, roughness: 0.72, metalness: 0.1 }),
    );
    ocean.position.set(0, -0.14, -2.95);
    world.add(ocean);

    // 3 blocky storefronts with white roof trims
    const blockMat = new THREE.MeshStandardMaterial({ color: 0xdce1df, roughness: 0.84 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const shopDefs: Array<[number, number, number, number, number]> = [
      [-1.7, -0.6, 1.45, 1.55, 1.3],
      [0.0, -0.95, 1.7, 2.05, 1.4],
      [1.75, -0.5, 1.35, 1.35, 1.2],
    ];
    shopDefs.forEach(([x, z, w, h, d]) => {
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blockMat);
      box.position.set(x, h / 2, z);
      box.castShadow = true;
      box.receiveShadow = true;
      world.add(box);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.12, d + 0.14), trimMat);
      roof.position.set(x, h + 0.06, z);
      roof.castShadow = true;
      world.add(roof);
    });

    // Emerald floating Omni crystal pin above central storefront
    const pinGeo = new THREE.OctahedronGeometry(0.42, 0);
    const pinMat = new THREE.MeshPhysicalMaterial({
      color: 0x2e8b6f,
      emissive: 0x164a3b,
      emissiveIntensity: 0.48,
      roughness: 0.18,
      metalness: 0.18,
      clearcoat: 0.9,
    });
    const omniPin = new THREE.Mesh(pinGeo, pinMat);
    omniPin.position.set(0, 2.85, -0.95);
    const pinEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(pinGeo),
      new THREE.LineBasicMaterial({ color: 0x0b0e0d, transparent: true, opacity: 0.45 }),
    );
    omniPin.add(pinEdges);
    world.add(omniPin);

    // Cubic layered pine tree on the left
    const treeGroup = new THREE.Group();
    treeGroup.position.set(-2.05, 0, 1.4);
    const trunk = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.45, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x5c3c2e, roughness: 0.85 }),
    );
    trunk.position.y = 0.225;
    treeGroup.add(trunk);
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x1e6b52, roughness: 0.62 });
    const layers: Array<[number, number, number]> = [
      [1.18, 0.56, 0.68],
      [0.88, 0.52, 1.18],
      [0.54, 0.48, 1.64],
    ];
    layers.forEach(([w, h, y]) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), pineMat);
      b.position.y = y;
      b.castShadow = true;
      treeGroup.add(b);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.07, w + 0.04), trimMat);
      cap.position.y = y + h / 2 + 0.015;
      treeGroup.add(cap);
    });
    const topper = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16, 0),
      new THREE.MeshStandardMaterial({ color: 0xd4a22a, emissive: 0x996d08, emissiveIntensity: 0.5, roughness: 0.25, metalness: 0.5 }),
    );
    topper.position.y = 2.08;
    treeGroup.add(topper);
    world.add(treeGroup);

    // Wrapped gift cubes on the right foreground
    const addGift = (x: number, z: number, size: number, bodyHex: number, ribbonHex: number) => {
      const g = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(size, size, size),
        new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.45, metalness: 0.08 }),
      );
      box.position.y = size / 2;
      box.castShadow = true;
      g.add(box);
      const ribMat = new THREE.MeshStandardMaterial({ color: ribbonHex, roughness: 0.28, metalness: 0.35 });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(size + 0.04, size + 0.04, size * 0.16), ribMat);
      r1.position.y = size / 2;
      g.add(r1);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(size * 0.16, size + 0.04, size + 0.04), ribMat);
      r2.position.y = size / 2;
      g.add(r2);
      g.position.set(x, 0, z);
      g.rotation.y = x * 0.35;
      world.add(g);
    };
    addGift(1.15, 1.35, 0.58, 0xb91c1c, 0xf3d47d);
    addGift(1.88, 1.15, 0.44, 0xffffff, 0x2e8b6f);
    addGift(1.55, 1.92, 0.34, 0x2e8b6f, 0xffffff);

    // Tiny instanced drifting snow cubes inside the diorama
    const snowCount = prefersReduced ? 10 : 24;
    const snowGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
    const snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, snowCount);
    const snowData = Array.from({ length: snowCount }, () => ({
      x: (Math.random() * 2 - 1) * 3.1,
      y: Math.random() * 4.2 + 0.4,
      z: (Math.random() * 2 - 1) * 2.5,
      speed: 0.45 + Math.random() * 0.55,
      rot: Math.random() * Math.PI,
    }));
    const dummy = new THREE.Object3D();
    world.add(snowMesh);

    const resize = () => {
      const w = Math.max(180, host.clientWidth || 240);
      const h = Math.max(110, host.clientHeight || (compact ? 140 : 220));
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let disposed = false;
    let contextLost = false;
    let rafId = 0;
    let timerId = 0;
    let elapsed = 0;
    let lastTs = performance.now();

    const onLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onRestored = () => {
      contextLost = false;
      scheduleNext();
    };

    const draw = (dt: number) => {
      elapsed += dt;
      if (!prefersReduced) {
        world.rotation.y = Math.sin(elapsed * 0.32) * 0.24;
      }
      omniPin.rotation.y = elapsed * 1.1;
      omniPin.position.y = 2.82 + Math.sin(elapsed * 2.1) * 0.14;

      for (let i = 0; i < snowCount; i += 1) {
        const s = snowData[i];
        s.y -= s.speed * dt;
        s.rot += dt * 1.1;
        if (s.y < 0.1) {
          s.y = 4.4;
          s.x = (Math.random() * 2 - 1) * 3.1;
        }
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(s.rot, s.rot * 0.7, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        snowMesh.setMatrixAt(i, dummy.matrix);
      }
      snowMesh.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
    };

    const afterDraw = (done: () => void) => {
      if (!isSoftwareGl) {
        rafId = requestAnimationFrame(done);
        return;
      }
      timerId = window.setTimeout(done, 80);
    };

    const loop = () => {
      if (disposed || contextLost) return;
      const now = performance.now();
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;
      draw(dt);
      afterDraw(loop);
    };

    const scheduleNext = () => {
      if (disposed || contextLost) return;
      lastTs = performance.now();
      afterDraw(loop);
    };

    renderer.domElement.addEventListener('webglcontextlost', onLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored, false);

    draw(0.016);
    scheduleNext();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
          else m.material.dispose();
        }
      });
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, [compact]);

  if (fallback) {
    return (
      <div className="festive-diorama-fallback" aria-hidden="true">
        <Gift size={26} />
      </div>
    );
  }

  return <div ref={hostRef} className="festive-cubic-diorama" aria-hidden="true" />;
}
