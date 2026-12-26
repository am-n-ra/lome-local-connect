import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  Film,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Video,
} from 'lucide-react';
import * as THREE from 'three';
import { copyTextSafely } from '../platform/capacitor-bridge';
import {
  OMNI_STORYBOARD_BEATS,
  STORYBOARD_TOTAL_SEC,
  type StoryboardBeat,
} from './omni-storyboard-spec';

interface OmniStoryboard3DProps {
  english?: boolean;
}

type ViewMode = 'cinema' | 'director';
type LookMode = 'blocking' | 'clay';

interface ActorRig {
  group: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  head: THREE.Mesh;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  baseColor: number;
}

function createActorRig(colorHex: number, isClay: boolean): ActorRig {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xc5cbc8 : colorHex,
    roughness: 0.52,
    metalness: 0.06,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: isClay ? 0xd8dbd9 : 0x5d4037,
    roughness: 0.58,
    metalness: 0.02,
  });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.72, 0.3), bodyMat);
  torso.position.y = 1.12;
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), skinMat);
  head.position.y = 1.68;
  head.castShadow = true;
  group.add(head);

  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.62, 0.16), bodyMat);
  leftArm.position.set(-0.38, 1.16, 0);
  leftArm.castShadow = true;
  group.add(leftArm);

  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.62, 0.16), bodyMat);
  rightArm.position.set(0.38, 1.16, 0);
  rightArm.castShadow = true;
  group.add(rightArm);

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.74, 0.2), new THREE.MeshStandardMaterial({
    color: isClay ? 0xaeb4b2 : 0x1d2221,
    roughness: 0.68,
  }));
  leftLeg.position.set(-0.14, 0.37, 0);
  leftLeg.castShadow = true;
  group.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.74, 0.2), new THREE.MeshStandardMaterial({
    color: isClay ? 0xaeb4b2 : 0x1d2221,
    roughness: 0.68,
  }));
  rightLeg.position.set(0.14, 0.37, 0);
  rightLeg.castShadow = true;
  group.add(rightLeg);

  return { group, leftArm, rightArm, head, leftLeg, rightLeg, bodyMat, baseColor: colorHex };
}

function getBeatAtTime(t: number): StoryboardBeat {
  const clamped = Math.max(0, Math.min(STORYBOARD_TOTAL_SEC - 0.01, t));
  return (
    OMNI_STORYBOARD_BEATS.find((b) => clamped >= b.startSec && clamped < b.startSec + b.durationSec) ??
    OMNI_STORYBOARD_BEATS[OMNI_STORYBOARD_BEATS.length - 1]
  );
}

export function OmniStoryboard3D({ english = false }: OmniStoryboard3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playing, setPlaying] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('cinema');
  const [lookMode, setLookMode] = useState<LookMode>('blocking');
  const [timeSec, setTimeSec] = useState(0);
  const [webglError, setWebglError] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  const timeRef = useRef(0);
  const playingRef = useRef(playing);
  const viewModeRef = useRef(viewMode);
  const lookModeRef = useRef(lookMode);
  const lastUiSyncRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);

  playingRef.current = playing;
  viewModeRef.current = viewMode;
  lookModeRef.current = lookMode;

  const activeBeat = getBeatAtTime(timeSec);

  const jumpToBeat = useCallback((beat: StoryboardBeat) => {
    timeRef.current = beat.startSec + 0.05;
    setTimeSec(beat.startSec + 0.05);
  }, []);

  const stepBeat = useCallback((delta: number) => {
    const curIdx = getBeatAtTime(timeRef.current).index - 1;
    const nextIdx = (curIdx + delta + OMNI_STORYBOARD_BEATS.length) % OMNI_STORYBOARD_BEATS.length;
    jumpToBeat(OMNI_STORYBOARD_BEATS[nextIdx]);
  }, [jumpToBeat]);

  const handleCopy = useCallback(async (key: string, text: string) => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  }, []);

  const handleRecordWebm = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || recording || typeof MediaRecorder === 'undefined') return;
    const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream?.(24);
    if (!stream) return;

    const chunks: BlobPart[] = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    recorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `omni-storyboard-3d-${english ? 'en' : 'fr'}.webm`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setRecording(false);
    };

    timeRef.current = 0;
    setTimeSec(0);
    setPlaying(true);
    setRecording(true);
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, 6500);
  }, [recording, english]);

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    canvasRef.current = renderer.domElement;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf2f4f3);
    scene.fog = new THREE.Fog(0xf2f4f3, 22, 48);

    const cinemaCam = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 100);
    const directorCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.2, 120);
    directorCam.position.set(16.5, 13.5, 17.5);
    directorCam.lookAt(0, 1.0, 0);

    // Lighting (3:1 daylight ratio matching estilo.md)
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcad3cf, 0.95));
    const sun = new THREE.DirectionalLight(0xffffff, 1.65);
    sun.position.set(12, 18, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 45;
    const d = 14;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    // Ground plane: white minimalist Lomé + dark charcoal ocean coastline
    const cityGround = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 24),
      new THREE.MeshStandardMaterial({ color: 0xf7f8f7, roughness: 0.92 }),
    );
    cityGround.rotation.x = -Math.PI / 2;
    cityGround.position.z = 2;
    cityGround.receiveShadow = true;
    scene.add(cityGround);

    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(42, 14),
      new THREE.MeshStandardMaterial({ color: 0x0b0e0d, roughness: 0.35, metalness: 0.2 }),
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(0, -0.02, -11.5);
    scene.add(ocean);

    // Thin obsidian road grid
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.85 });
    const mainRoad = new THREE.Mesh(new THREE.PlaneGeometry(30, 1.7), roadMat);
    mainRoad.rotation.x = -Math.PI / 2;
    mainRoad.position.set(0, 0.01, 2.2);
    scene.add(mainRoad);

    const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 16), roadMat);
    crossRoad.rotation.x = -Math.PI / 2;
    crossRoad.position.set(-0.2, 0.012, 1.0);
    scene.add(crossRoad);

    // Minimalist city blocks / storefronts
    const blockMat = new THREE.MeshStandardMaterial({ color: 0xe6e8e7, roughness: 0.86 });
    const shopPositions: Array<[number, number, number, number, number, number]> = [
      [-6.8, 1.2, -1.5, 2.6, 2.4, 2.2],
      [-3.8, 1.5, -2.0, 2.4, 3.0, 2.4],
      [-1.1, 1.1, -2.8, 2.2, 2.2, 2.0],
      [3.1, 1.3, -1.2, 3.2, 2.6, 2.4],
      [7.2, 1.6, -1.8, 2.8, 3.2, 2.4],
      [-7.4, 1.1, 5.2, 2.4, 2.2, 2.0],
      [6.4, 1.25, 5.4, 2.8, 2.5, 2.2],
    ];
    shopPositions.forEach(([x, y, z, w, h, dz]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dz), blockMat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
    });

    // Boutique counter (Shot 3 & 4)
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.92, 0.72),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }),
    );
    counter.position.set(2.8, 0.46, 0.1);
    counter.castShadow = true;
    scene.add(counter);

    const parcel = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.34, 0.38),
      new THREE.MeshStandardMaterial({ color: 0xc29b6f, roughness: 0.8 }),
    );
    parcel.position.set(2.55, 1.09, 0.12);
    parcel.castShadow = true;
    scene.add(parcel);

    // 5 Emerald Omni pins (Shot 2)
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0x2e8b6f,
      emissive: 0x164a3b,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const pinCoords: Array<[number, number]> = [
      [-6.8, -1.5],
      [-3.8, -2.0],
      [3.1, -1.2],
      [7.2, -1.8],
      [-0.2, 4.8],
    ];
    const pins = pinCoords.map(([x, z]) => {
      const p = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 1), pinMat);
      p.position.set(x, 3.6, z);
      scene.add(p);
      return p;
    });

    // Pulse ring (Shot 2)
    const pulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.05, 48),
      new THREE.MeshBasicMaterial({ color: 0x2e8b6f, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.set(-3.0, 0.04, 0.4);
    scene.add(pulseRing);

    // Actors: Amina (buyer coral), Awa (seller emerald), Tobi (courier blue)
    const amina = createActorRig(0xe67e45, false);
    amina.group.position.set(-3.0, 0, 0.4);
    scene.add(amina.group);

    const awa = createActorRig(0x2e8b6f, false);
    awa.group.position.set(2.8, 0, -0.55);
    scene.add(awa.group);

    const tobi = createActorRig(0x3b82f6, false);
    tobi.group.position.set(-1.2, 0, 2.2);
    scene.add(tobi.group);

    // Delivery van (Shot 5 & 6)
    const vanGroup = new THREE.Group();
    const vanBody = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.15, 1.1),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }),
    );
    vanBody.position.y = 0.72;
    vanBody.castShadow = true;
    vanGroup.add(vanBody);
    const vanBand = new THREE.Mesh(
      new THREE.BoxGeometry(2.24, 0.16, 1.12),
      new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.35 }),
    );
    vanBand.position.y = 0.62;
    vanGroup.add(vanBand);
    vanGroup.position.set(-9, 0, 2.2);
    scene.add(vanGroup);

    // Pre-acceptance lock barrier -> emerald open gate (Shot 4)
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.52,
      roughness: 0.25,
    });
    const barrier = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.4, 2.8), barrierMat);
    barrier.position.set(0.0, 1.2, 0.0);
    scene.add(barrier);

    // Floating Dual-QR crystal prism (Shot 5)
    const qrPrismMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x2e8b6f,
      emissiveIntensity: 0.28,
      roughness: 0.12,
      metalness: 0.15,
      transparent: true,
      opacity: 0.88,
    });
    const qrPrism = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), qrPrismMat);
    qrPrism.position.set(0, 1.75, 0);
    scene.add(qrPrism);

    // Network arcs (Shot 6)
    const arcCurves = [
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-6.8, 2.4, -1.5), new THREE.Vector3(-2, 5.4, -3.5), new THREE.Vector3(3.1, 2.4, -1.2)),
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(3.1, 2.4, -1.2), new THREE.Vector3(5.6, 5.2, 2.4), new THREE.Vector3(6.4, 2.4, 5.4)),
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-6.8, 2.4, -1.5), new THREE.Vector3(-1.5, 4.8, 4.8), new THREE.Vector3(6.4, 2.4, 5.4)),
    ];
    const arcMat = new THREE.MeshBasicMaterial({ color: 0x2e8b6f, transparent: true, opacity: 0.0 });
    const arcs = arcCurves.map((c) => {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(c, 32, 0.06, 8, false), arcMat);
      scene.add(tube);
      return tube;
    });

    // Director camera rig + visible frustum (shown in 'director' mode)
    const camRig = new THREE.Group();
    const camBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.45, 0.8),
      new THREE.MeshStandardMaterial({ color: 0x111312, roughness: 0.4 }),
    );
    camRig.add(camBox);
    const camLens = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.5, 16),
      new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.3 }),
    );
    camLens.rotation.x = Math.PI / 2;
    camLens.position.z = -0.58;
    camRig.add(camLens);
    const frustumHelper = new THREE.CameraHelper(cinemaCam);
    scene.add(camRig);
    scene.add(frustumHelper);

    const resize = () => {
      const w = Math.max(260, host.clientWidth);
      const h = Math.max(180, Math.round(w * (9 / 16)));
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = `${h}px`;
      cinemaCam.aspect = w / h;
      cinemaCam.updateProjectionMatrix();
      directorCam.aspect = w / h;
      directorCam.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let rafId = 0;
    let lastTs = performance.now();

    const animate = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (playingRef.current) {
        timeRef.current = (timeRef.current + dt) % STORYBOARD_TOTAL_SEC;
        if (ts - lastUiSyncRef.current > 120) {
          lastUiSyncRef.current = ts;
          setTimeSec(timeRef.current);
        }
      }

      const t = timeRef.current;
      const beat = getBeatAtTime(t);
      const localT = Math.max(0, Math.min(1, (t - beat.startSec) / beat.durationSec));
      const smooth = localT * localT * (3 - 2 * localT);
      const isClay = lookModeRef.current === 'clay';

      // Material look mode toggle
      amina.bodyMat.color.setHex(isClay ? 0xc8cecb : amina.baseColor);
      awa.bodyMat.color.setHex(isClay ? 0xaab2ae : awa.baseColor);
      tobi.bodyMat.color.setHex(isClay ? 0xb8bfbc : tobi.baseColor);
      pinMat.color.setHex(isClay ? 0x8e9693 : 0x2e8b6f);

      // Update cinema camera from numeric storyboard spec
      cinemaCam.fov = beat.camera.fov;
      cinemaCam.updateProjectionMatrix();
      cinemaCam.position.set(
        THREE.MathUtils.lerp(beat.camera.from[0], beat.camera.to[0], smooth),
        THREE.MathUtils.lerp(beat.camera.from[1], beat.camera.to[1], smooth),
        THREE.MathUtils.lerp(beat.camera.from[2], beat.camera.to[2], smooth),
      );
      const lx = THREE.MathUtils.lerp(beat.camera.lookFrom[0], beat.camera.lookTo[0], smooth);
      const ly = THREE.MathUtils.lerp(beat.camera.lookFrom[1], beat.camera.lookTo[1], smooth);
      const lz = THREE.MathUtils.lerp(beat.camera.lookFrom[2], beat.camera.lookTo[2], smooth);
      cinemaCam.lookAt(lx, ly, lz);

      // Director helper mirrors active cinema camera
      camRig.position.copy(cinemaCam.position);
      camRig.lookAt(lx, ly, lz);
      const showDir = viewModeRef.current === 'director';
      camRig.visible = showDir;
      frustumHelper.visible = showDir;

      // Subtle living dialogue animation across shots
      const talkWave = Math.sin(t * 7.5);
      amina.head.rotation.x = beat.index === 1 || beat.index === 4 ? talkWave * 0.08 : 0;
      amina.rightArm.rotation.x = beat.index === 1 ? -0.9 + talkWave * 0.08 : beat.index === 4 ? -0.6 : -0.15;
      amina.group.position.x = beat.index === 4 ? -1.85 : beat.index >= 5 ? -2.2 : -3.0;
      amina.group.rotation.y = beat.index >= 4 ? Math.PI / 2 : 0.25;

      awa.head.rotation.x = beat.index === 3 || beat.index === 4 ? Math.cos(t * 6.8) * 0.08 : 0;
      awa.rightArm.rotation.x = beat.index === 4 && localT > 0.3 ? -1.65 : -0.35 + Math.sin(t * 2.5) * 0.08;
      awa.group.position.x = beat.index === 4 ? 1.85 : 2.8;
      awa.group.rotation.y = beat.index >= 4 ? -Math.PI / 2 : -0.35;

      // Pins cascade on Shot 2
      pins.forEach((pin, idx) => {
        const active = beat.index === 2 || beat.index >= 5;
        const scale = beat.index === 2 ? Math.min(1, Math.max(0.01, (localT - idx * 0.1) * 3.5)) : active ? 0.9 : 0.2;
        pin.scale.setScalar(scale);
        pin.rotation.y = t * 1.4 + idx;
        pin.position.y = 3.2 + Math.sin(t * 2.2 + idx) * 0.22;
      });

      // Pulse ring on Shot 2
      pulseRing.visible = beat.index === 2;
      if (pulseRing.visible) {
        const p = (localT * 2.2) % 1;
        pulseRing.scale.setScalar(0.5 + p * 6.2);
        (pulseRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.72;
      }

      // Lock barrier transforms amber -> emerald open arch on Shot 4
      barrier.visible = beat.index === 4;
      if (barrier.visible) {
        const opened = localT > 0.38;
        barrierMat.color.setHex(opened ? 0x2e8b6f : 0xd97706);
        barrier.position.y = THREE.MathUtils.lerp(1.2, 3.6, opened ? Math.min(1, (localT - 0.38) * 3.2) : 0);
        barrierMat.opacity = opened ? 0.28 : 0.56;
      }

      // Floating QR prism visible on Shot 5
      qrPrism.visible = beat.index === 5;
      if (qrPrism.visible) {
        qrPrism.rotation.y = t * 1.15;
        qrPrism.rotation.x = Math.sin(t * 1.3) * 0.22;
        qrPrism.position.y = 1.78 + Math.sin(t * 2.6) * 0.16;
      }

      // Delivery van glides on Shot 5 & 6
      vanGroup.visible = beat.index >= 5;
      vanGroup.position.x = beat.index === 5 ? THREE.MathUtils.lerp(-7.5, 5.5, localT) : Math.sin(t * 0.4) * 5.2;

      // Network arcs on Shot 6
      const arcOpacity = beat.index === 6 ? Math.min(0.88, localT * 2.1) : 0;
      arcMat.opacity = arcOpacity;
      arcs.forEach((a) => { a.visible = arcOpacity > 0.02; });

      frustumHelper.update();
      renderer.render(scene, showDir ? directorCam : cinemaCam);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        recorderRef.current.stop();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
      canvasRef.current = null;
    };
  }, []);

  const promptToCopy = english ? activeBeat.veoPromptEn : activeBeat.veoPromptFr;

  return (
    <div className="sb3d-wrap" data-testid="omni-storyboard-3d">
      <div className="sb3d-topbar">
        <div>
          <div className="eyebrow">{english ? 'Omni Content One · 3D Previs' : 'Omni Content One · Previs 3D'}</div>
          <h3>{english ? 'Interactive 6-shot storyboard' : 'Storyboard 3D interactif (6 plans)'}</h3>
        </div>
        <div className="sb3d-toggles">
          <button
            type="button"
            className={`v25-ws-pill${viewMode === 'cinema' ? ' on' : ''}`}
            onClick={() => setViewMode('cinema')}
          >
            <Video size={12} /> {english ? 'Cinema cam' : 'Caméra cinéma'}
          </button>
          <button
            type="button"
            className={`v25-ws-pill${viewMode === 'director' ? ' on' : ''}`}
            onClick={() => setViewMode('director')}
          >
            <Camera size={12} /> {english ? 'Director view' : 'Vue réalisateur'}
          </button>
          <button
            type="button"
            className={`v25-ws-pill${lookMode === 'clay' ? ' on' : ''}`}
            onClick={() => setLookMode((m) => (m === 'blocking' ? 'clay' : 'blocking'))}
          >
            {lookMode === 'blocking' ? (english ? 'Color block' : 'Blocking') : (english ? 'Clay' : 'Argile')}
          </button>
        </div>
      </div>

      <div className="sb3d-stage">
        {webglError ? (
          <div className="sb3d-fallback">
            <Film size={24} />
            <p className="tiny muted">
              {english
                ? '3D preview unavailable on this device. All shot specs and Veo / Nano Banana prompts remain accessible below.'
                : 'Prévisualisation 3D indisponible sur cet appareil. Toutes les fiches plans et prompts Veo / Nano Banana restent accessibles ci-dessous.'}
            </p>
          </div>
        ) : (
          <div ref={mountRef} className="sb3d-canvas-host" />
        )}
        <div className="sb3d-hud-caption" aria-live="polite">
          <span className="sb3d-kicker">{english ? activeBeat.kickerEn : activeBeat.kickerFr} · {activeBeat.camera.specLabel}</span>
          <p className="sb3d-dialogue">
            <b>{english ? activeBeat.speakerEn : activeBeat.speakerFr} :</b>{' '}
            {english ? activeBeat.dialogueEn : activeBeat.dialogueFr}
          </p>
        </div>
      </div>

      <div className="sb3d-controls">
        <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => stepBeat(-1)} aria-label="Plan précédent">
          <SkipBack size={14} />
        </button>
        <button type="button" className="btn sm btn-xs-auto" onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? (english ? 'Pause' : 'Pause') : (english ? 'Play' : 'Lire')}
        </button>
        <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => stepBeat(1)} aria-label="Plan suivant">
          <SkipForward size={14} />
        </button>
        <span className="tiny muted tabular sb3d-timer">
          {timeSec.toFixed(1)} s / {STORYBOARD_TOTAL_SEC.toFixed(0)} s
        </span>
        <button
          type="button"
          className="btn ghost sm btn-xs-auto"
          disabled={recording || webglError}
          onClick={handleRecordWebm}
        >
          <Download size={13} /> {recording ? (english ? 'Recording...' : 'Capture...') : (english ? 'Export WebM' : 'Exporter WebM')}
        </button>
      </div>

      <div className="sb3d-beat-grid" role="list" aria-label={english ? 'Storyboard shots' : 'Plans du storyboard'}>
        {OMNI_STORYBOARD_BEATS.map((beat) => {
          const active = beat.id === activeBeat.id;
          return (
            <button
              key={beat.id}
              type="button"
              role="listitem"
              className={`sb3d-beat-card${active ? ' on' : ''}`}
              onClick={() => jumpToBeat(beat)}
            >
              <span className="sb3d-beat-num tabular">{beat.index} · {beat.durationSec.toFixed(1)}s</span>
              <b>{english ? beat.titleEn : beat.titleFr}</b>
              <small>{english ? beat.speakerEn : beat.speakerFr}</small>
            </button>
          );
        })}
      </div>

      <div className="cardbox mt-8 sb3d-prompts">
        <div className="inline-row-between">
          <div>
            <div className="eyebrow">{english ? 'Ready for Veo & Nano Banana' : 'Prêt pour Veo & Nano Banana'}</div>
            <b className="tiny">{english ? activeBeat.breathNoteEn : activeBeat.breathNoteFr}</b>
          </div>
          <button
            type="button"
            className="btn ghost sm btn-xs-auto"
            onClick={() => void handleCopy(`veo-${activeBeat.id}`, promptToCopy)}
          >
            {copiedKey === `veo-${activeBeat.id}` ? <Check size={13} /> : <Copy size={13} />}
            {copiedKey === `veo-${activeBeat.id}` ? (english ? 'Copied' : 'Copié') : (english ? 'Copy Veo' : 'Copier Veo')}
          </button>
        </div>
        <p className="tiny muted mt-6 sb3d-prompt-text">{promptToCopy}</p>
        <div className="inline-row-between mt-8">
          <span className="tiny muted"><b>Nano Banana ref :</b> {activeBeat.nanoBananaRef}</span>
          <button
            type="button"
            className="btn ghost sm btn-xs-auto"
            onClick={() => void handleCopy(`nb-${activeBeat.id}`, activeBeat.nanoBananaRef)}
          >
            {copiedKey === `nb-${activeBeat.id}` ? <Check size={13} /> : <Copy size={13} />}
            {copiedKey === `nb-${activeBeat.id}` ? (english ? 'Copied' : 'Copié') : 'Ref'}
          </button>
        </div>
      </div>
    </div>
  );
}
