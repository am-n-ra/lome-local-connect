import { useEffect, useRef } from 'react';
import * as THREE from 'three';

interface FestiveSnowOverlayProps {
  enabled?: boolean;
  paused?: boolean;
}

interface CubeFlake {
  x: number;
  y: number;
  z: number;
  scale: number;
  vy: number;
  vx: number;
  rotX: number;
  rotY: number;
  spinX: number;
  spinY: number;
  wobble: number;
  wobbleSpeed: number;
}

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

function createVoxelGeometry(): THREE.BufferGeometry {
  // Clean chamfered-feel miniature block matching the Omni 3D Storyboard aesthetic
  return new THREE.BoxGeometry(1, 1, 1);
}

/**
 * Lightweight transparent Three.js overlay rendering drifting 3D voxel snow cubes
 * (matte white, pale emerald, and soft gold). Zero 2D corner snow piles.
 */
export function FestiveSnowOverlay({ enabled = true, paused = false }: FestiveSnowOverlayProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled || paused) return;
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
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      return;
    }

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.domElement.className = 'festive-snow-canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 40);
    camera.position.set(0, 0, 14);

    // Subtle crisp lighting matching the 3D Storyboard palette
    scene.add(new THREE.HemisphereLight(0xf6faf8, 0x9aa6a1, 1.05));
    const key = new THREE.DirectionalLight(0xfff6e5, 1.35);
    key.position.set(6, 9, 10);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x7ee2be, 0.45);
    rim.position.set(-8, -4, 6);
    scene.add(rim);

    let width = window.innerWidth || 1280;
    let height = window.innerHeight || 720;
    let halfW = 10;
    let halfH = 6;

    const updateBounds = () => {
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      halfH = Math.tan(fovRad / 2) * camera.position.z;
      halfW = halfH * camera.aspect;
    };

    const resize = () => {
      width = window.innerWidth || 1280;
      height = window.innerHeight || 720;
      camera.aspect = Math.max(0.4, width / Math.max(1, height));
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = `${width}px`;
      renderer.domElement.style.height = `${height}px`;
      updateBounds();
    };
    resize();

    const baseCount = prefersReduced ? 16 : isSoftwareGl ? 28 : Math.min(54, Math.max(26, Math.round(width / 32)));
    const geo = createVoxelGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.08,
      transparent: true,
      opacity: 0.88,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, baseCount);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const palette = [
      new THREE.Color(0xf8faf9), // matte snow white
      new THREE.Color(0xeef4f2), // cool alabaster
      new THREE.Color(0xd7f5e8), // pale Omni emerald
      new THREE.Color(0xf3d47d), // soft festive gold
    ];

    const flakes: CubeFlake[] = Array.from({ length: baseCount }, (_, i) => {
      const c = i % 7 === 0 ? palette[3] : i % 5 === 0 ? palette[2] : palette[i % 2];
      mesh.setColorAt(i, c);
      return {
        x: (Math.random() * 2 - 1) * halfW * 1.15,
        y: (Math.random() * 2 - 1) * halfH * 1.15,
        z: -4.5 + Math.random() * 6.5,
        scale: 0.1 + Math.random() * 0.16,
        vy: (prefersReduced ? 0.35 : 0.72) + Math.random() * (prefersReduced ? 0.25 : 0.85),
        vx: -0.18 + Math.random() * 0.36,
        rotX: Math.random() * Math.PI * 2,
        rotY: Math.random() * Math.PI * 2,
        spinX: (Math.random() * 2 - 1) * (prefersReduced ? 0.2 : 0.85),
        spinY: (Math.random() * 2 - 1) * (prefersReduced ? 0.2 : 0.95),
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.6 + Math.random() * 1.1,
      };
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);

    const dummy = new THREE.Object3D();
    let windTarget = 0;
    let windCurrent = 0;
    let contextLost = false;
    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let lastTs = performance.now();

    const onPointerMove = (ev: PointerEvent) => {
      const norm = (ev.clientX / Math.max(1, width)) * 2 - 1;
      windTarget = norm * (prefersReduced ? 0.12 : 0.52);
    };

    const onLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onRestored = () => {
      contextLost = false;
      scheduleNext();
    };

    const stepAndDraw = (dt: number) => {
      windCurrent += (windTarget - windCurrent) * Math.min(1, dt * 3.0);
      for (let i = 0; i < baseCount; i += 1) {
        const f = flakes[i];
        f.wobble += f.wobbleSpeed * dt;
        f.x += (f.vx + windCurrent + Math.sin(f.wobble) * 0.22) * dt;
        f.y -= f.vy * dt;
        f.rotX += f.spinX * dt;
        f.rotY += f.spinY * dt;

        const padY = halfH + 1.4;
        const padX = halfW + 1.6;
        if (f.y < -padY) {
          f.y = padY;
          f.x = (Math.random() * 2 - 1) * padX;
        }
        if (f.x < -padX) f.x = padX;
        if (f.x > padX) f.x = -padX;

        dummy.position.set(f.x, f.y, f.z);
        dummy.rotation.set(f.rotX, f.rotY, 0);
        dummy.scale.setScalar(f.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
    };

    const afterDraw = (done: () => void) => {
      if (!isSoftwareGl) {
        rafId = requestAnimationFrame(done);
        return;
      }
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          if (sync) {
            const start = performance.now();
            const poll = () => {
              if (disposed) {
                gl.deleteSync(sync);
                return;
              }
              const status = gl.clientWaitSync(sync, 0, 0);
              if (status === gl.TIMEOUT_EXPIRED && performance.now() - start < 100) {
                timerId = window.setTimeout(poll, 16);
                return;
              }
              gl.deleteSync(sync);
              timerId = window.setTimeout(done, 80);
            };
            timerId = window.setTimeout(poll, 16);
            return;
          }
        }
      } catch {
        // Fallback pacing on restricted WebGL contexts
      }
      timerId = window.setTimeout(done, 80);
    };

    const loop = () => {
      if (disposed || contextLost) return;
      const now = performance.now();
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;
      stepAndDraw(dt);
      afterDraw(loop);
    };

    const scheduleNext = () => {
      if (disposed || contextLost) return;
      lastTs = performance.now();
      afterDraw(loop);
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    renderer.domElement.addEventListener('webglcontextlost', onLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored, false);

    stepAndDraw(0.016);
    scheduleNext();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      geo.dispose();
      mat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, [enabled, paused]);

  if (!enabled || paused) return null;

  return <div ref={hostRef} className="festive-snow-layer" aria-hidden="true" />;
}
