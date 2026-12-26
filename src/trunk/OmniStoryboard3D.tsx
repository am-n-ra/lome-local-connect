import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  Copy,
  Download,
  Film,
  Images,
  Layers,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  UserCheck,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { copyTextSafely } from '../platform/capacitor-bridge';
import {
  OMNI_CHARACTER_SHEETS,
  OMNI_PROP_SHEETS,
  OMNI_SCENE_SHEETS,
  OMNI_STORYBOARD_BEATS,
  STORYBOARD_TOTAL_SEC,
  buildFullDossierText,
  type StoryboardBeat,
} from './omni-storyboard-spec';

interface OmniStoryboard3DProps {
  english?: boolean;
  captureMode?: boolean;
}

interface ManifestSegment {
  speaker: string;
  text: string;
  relStart: number;
  relEnd: number;
  absStart: number;
  absEnd: number;
}

interface ManifestShot {
  index: number;
  id: string;
  actIndex: number;
  titleFr: string;
  kickerFr: string;
  captionFr: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  segments: ManifestSegment[];
}

interface StoryboardAudioManifest {
  engine: string;
  totalDuration: number;
  audioUrl: string;
  vttUrl: string;
  shots: ManifestShot[];
}

declare global {
  interface Window {
    __omniSb3dReady?: boolean;
    __omniSb3dTotalSec?: number;
    __omniSb3dSetTime?: (sec: number) => void;
  }
}

const SB3D_MEDIA_VER = '20261226-sb3d2';
const SB3D_POSTER_SRC = `/demo/omni-storyboard-3d-poster.jpg?v=${SB3D_MEDIA_VER}`;

function sb3dMediaFor(english: boolean) {
  const loc = english ? 'en' : 'fr';
  return {
    loc,
    videoSrc: `/demo/omni-storyboard-3d-${loc}.mp4?v=${SB3D_MEDIA_VER}`,
    audioSrc: `/demo/omni-storyboard-3d-${loc}.m4a?v=${SB3D_MEDIA_VER}`,
    vttSrc: `/demo/omni-storyboard-3d-${loc}.vtt?v=${SB3D_MEDIA_VER}`,
    manifestSrc: `/demo/omni-storyboard-3d-manifest-${loc}.json?v=${SB3D_MEDIA_VER}`,
    downloadName: english ? 'omni-3d-film-en.mp4' : 'omni-film-3d-fr.mp4',
  };
}

const SPEAKER_COLOR_MAP: Record<string, string> = {
  Amina: '#f6a87a',
  Awa: '#7ee2be',
  Tobi: '#93c5fd',
  Narrateur: '#d7f5e8',
  Narrator: '#d7f5e8',
  'Voix off': '#d7f5e8',
};

type ViewMode = 'cinema' | 'director';
type LookMode = 'blocking' | 'clay';
type StageMode = 'video3d' | 'previs';
type DossierTab = 'veo' | 'scenes' | 'characters' | 'props' | 'pairs';

interface ActorRig {
  group: THREE.Group;
  torso: THREE.Mesh;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  heldProp: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  hairMat: THREE.MeshStandardMaterial;
  baseColor: number;
  baseAccent: number;
  baseSkin: number;
  baseHair: number;
}

const _tmpTarget = new THREE.Vector3();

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
    return false;
  }
}

function createContactShadow(radius: number): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    color: 0x0b0e0d,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), mat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.015;
  return disc;
}

function createActorRig(
  colorHex: number,
  accentHex: number,
  hairStyle: 'braids' | 'bun' | 'short',
  propType: 'phone' | 'none' | 'parcel',
): ActorRig {
  const group = new THREE.Group();
  const baseSkin = 0x5c3c2e;
  const baseHair = 0x1a1716;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.52,
    metalness: 0.05,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    roughness: 0.72,
    metalness: 0.02,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: baseSkin,
    roughness: 0.58,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: baseHair,
    roughness: 0.78,
    metalness: 0.05,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: 0xf4f5f4,
    roughness: 0.42,
    metalness: 0.08,
  });

  // Ground contact shadow
  group.add(createContactShadow(0.46));

  // Legs pivoted at hips (bottom of shoes sits flush at y = 0)
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.13, 0.74, 0);
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.64, 0.19), accentMat);
  leftLeg.position.y = -0.32;
  leftLeg.castShadow = true;
  leftLegPivot.add(leftLeg);
  const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.1, 0.28), shoeMat);
  leftShoe.position.set(0, -0.69, 0.04);
  leftShoe.castShadow = true;
  leftLegPivot.add(leftShoe);
  group.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.13, 0.74, 0);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.64, 0.19), accentMat);
  rightLeg.position.y = -0.32;
  rightLeg.castShadow = true;
  rightLegPivot.add(rightLeg);
  const rightShoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.1, 0.28), shoeMat);
  rightShoe.position.set(0, -0.69, 0.04);
  rightShoe.castShadow = true;
  rightLegPivot.add(rightShoe);
  group.add(rightLegPivot);

  // Pelvis & torso
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.26), accentMat);
  pelvis.position.y = 0.79;
  pelvis.castShadow = true;
  group.add(pelvis);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.58, 0.28), bodyMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  group.add(torso);

  // Subtle collar / neck
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.08, 12), accentMat);
  collar.position.y = 1.46;
  group.add(collar);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.11, 10), skinMat);
  neck.position.y = 1.52;
  group.add(neck);

  // Head group with hair silhouette
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.66, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.3, 0.28), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  if (hairStyle === 'braids') {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.3), hairMat);
    cap.position.y = 0.11;
    headGroup.add(cap);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.32, 0.1), hairMat);
    back.position.set(0, -0.02, -0.14);
    headGroup.add(back);
  } else if (hairStyle === 'bun') {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), hairMat);
    cap.position.y = 0.11;
    headGroup.add(cap);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), hairMat);
    bun.position.set(0, 0.05, -0.18);
    headGroup.add(bun);
  } else {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.1, 0.29), hairMat);
    cap.position.y = 0.12;
    headGroup.add(cap);
  }
  group.add(headGroup);

  // Articulated arms pivoted at shoulders
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.34, 1.38, 0);
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.15), bodyMat);
  leftArm.position.y = -0.25;
  leftArm.castShadow = true;
  leftArmPivot.add(leftArm);
  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
  leftHand.position.y = -0.54;
  leftArmPivot.add(leftHand);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.34, 1.38, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.15), bodyMat);
  rightArm.position.y = -0.25;
  rightArm.castShadow = true;
  rightArmPivot.add(rightArm);
  const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
  rightHand.position.y = -0.54;
  rightArmPivot.add(rightHand);

  const heldProp = new THREE.Group();
  if (propType === 'phone') {
    const phone = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.16, 0.018),
      new THREE.MeshStandardMaterial({ color: 0x111312, roughness: 0.22, metalness: 0.65 }),
    );
    phone.position.set(0, -0.56, 0.11);
    phone.rotation.x = -0.45;
    heldProp.add(phone);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.075, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x2e8b6f, emissiveIntensity: 0.35 }),
    );
    screen.position.set(0, -0.56, 0.121);
    screen.rotation.x = -0.45;
    heldProp.add(screen);
  } else if (propType === 'parcel') {
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.26, 0.32),
      new THREE.MeshStandardMaterial({ color: 0xc29b6f, roughness: 0.8 }),
    );
    box.position.set(-0.22, -0.48, 0.26);
    box.castShadow = true;
    heldProp.add(box);
    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(0.39, 0.05, 0.33),
      new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.45 }),
    );
    tape.position.set(-0.22, -0.48, 0.26);
    heldProp.add(tape);
  }
  rightArmPivot.add(heldProp);
  group.add(rightArmPivot);

  return {
    group,
    torso,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    heldProp,
    bodyMat,
    accentMat,
    skinMat,
    hairMat,
    baseColor: colorHex,
    baseAccent: accentHex,
    baseSkin,
    baseHair,
  };
}

function createVanGroup(): THREE.Group {
  const van = new THREE.Group();
  van.add(createContactShadow(1.38));

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28, metalness: 0.12 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x111514, roughness: 0.08, metalness: 0.72 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.38, metalness: 0.1 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.88 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb5bcba, roughness: 0.28, metalness: 0.82 });

  // Main chassis
  const cargo = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.08, 1.12), bodyMat);
  cargo.position.set(-0.22, 0.78, 0);
  cargo.castShadow = true;
  van.add(cargo);

  // Cabin nose
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 1.08), bodyMat);
  hood.position.set(1.06, 0.57, 0);
  hood.castShadow = true;
  van.add(hood);

  // Windshield
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.98), glassMat);
  glass.position.set(0.84, 1.04, 0);
  glass.rotation.z = -0.35;
  van.add(glass);

  // Emerald stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.11, 1.15), stripeMat);
  stripe.position.set(0.05, 0.58, 0);
  van.add(stripe);

  // Headlights
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe4a0, emissiveIntensity: 0.65 });
  [-0.36, 0.36].forEach((z) => {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.11, 0.18), lampMat);
    lamp.position.set(1.37, 0.56, z);
    van.add(lamp);
  });

  // 4 wheels seated at y = 0
  const wheelCoords: Array<[number, number]> = [
    [-0.86, 0.56],
    [-0.86, -0.56],
    [0.86, 0.56],
    [0.86, -0.56],
  ];
  wheelCoords.forEach(([x, z]) => {
    const wheel = new THREE.Group();
    wheel.position.set(x, 0.25, z);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.14, 18), tireMat);
    tire.rotation.x = Math.PI / 2;
    tire.castShadow = true;
    wheel.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.16, 12), rimMat);
    rim.rotation.x = Math.PI / 2;
    wheel.add(rim);
    van.add(wheel);
  });

  return van;
}

function createPottedPlant(): THREE.Group {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.13, 0.34, 12),
    new THREE.MeshStandardMaterial({ color: 0xc8cecb, roughness: 0.78 }),
  );
  pot.position.y = 0.17;
  pot.castShadow = true;
  g.add(pot);
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.65 });
  const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), foliageMat);
  c1.position.set(0, 0.48, 0);
  c1.castShadow = true;
  g.add(c1);
  const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 0), foliageMat);
  c2.position.set(0.11, 0.62, 0.04);
  g.add(c2);
  return g;
}

interface ResolvedTiming {
  beat: StoryboardBeat;
  shot: ManifestShot | null;
  startSec: number;
  durationSec: number;
  localT: number;
  totalSec: number;
}

function resolveTimingAt(t: number, manifest: StoryboardAudioManifest | null): ResolvedTiming {
  const totalSec = manifest ? manifest.totalDuration : STORYBOARD_TOTAL_SEC;
  const clamped = Math.max(0, Math.min(Math.max(0.01, totalSec - 0.001), t));
  if (manifest && manifest.shots.length === OMNI_STORYBOARD_BEATS.length) {
    const idx = manifest.shots.findIndex((s) => clamped >= s.startSec && clamped < s.endSec);
    const shotIdx = idx >= 0 ? idx : manifest.shots.length - 1;
    const shot = manifest.shots[shotIdx];
    const beat = OMNI_STORYBOARD_BEATS[shotIdx];
    const localT = Math.max(0, Math.min(1, (clamped - shot.startSec) / Math.max(0.01, shot.durationSec)));
    return { beat, shot, startSec: shot.startSec, durationSec: shot.durationSec, localT, totalSec };
  }
  const beat =
    OMNI_STORYBOARD_BEATS.find((b) => clamped >= b.startSec && clamped < b.startSec + b.durationSec) ??
    OMNI_STORYBOARD_BEATS[OMNI_STORYBOARD_BEATS.length - 1];
  const localT = Math.max(0, Math.min(1, (clamped - beat.startSec) / Math.max(0.01, beat.durationSec)));
  return { beat, shot: null, startSec: beat.startSec, durationSec: beat.durationSec, localT, totalSec };
}

function getActiveSegment(t: number, shot: ManifestShot | null): ManifestSegment | null {
  if (!shot) return null;
  return shot.segments.find((seg) => t >= seg.absStart - 0.12 && t <= seg.absEnd + 0.25) ?? null;
}

export function OmniStoryboard3D({ english = false, captureMode = false }: OmniStoryboard3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const capCaptionWrapRef = useRef<HTMLDivElement | null>(null);
  const capSpeakerRef = useRef<HTMLSpanElement | null>(null);
  const capTextRef = useRef<HTMLParagraphElement | null>(null);
  const capEndSlateRef = useRef<HTMLDivElement | null>(null);
  const capBarFillRef = useRef<HTMLDivElement | null>(null);

  const media = sb3dMediaFor(english);
  const [manifest, setManifest] = useState<StoryboardAudioManifest | null>(null);
  const [manifestLoaded, setManifestLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('cinema');
  const [lookMode, setLookMode] = useState<LookMode>('blocking');
  const [stageMode, setStageMode] = useState<StageMode>(captureMode ? 'previs' : 'video3d');
  const [video3dError, setVideo3dError] = useState(false);
  const [tab, setTab] = useState<DossierTab>('veo');
  const [timeSec, setTimeSec] = useState(0);
  const [webglError, setWebglError] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  const timeRef = useRef(0);
  const playingRef = useRef(playing);
  const stageModeRef = useRef(stageMode);
  const viewModeRef = useRef(viewMode);
  const lookModeRef = useRef(lookMode);
  const manifestRef = useRef<StoryboardAudioManifest | null>(null);
  const lastUiSyncRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);

  playingRef.current = playing;
  stageModeRef.current = stageMode;
  viewModeRef.current = viewMode;
  lookModeRef.current = lookMode;
  manifestRef.current = manifest;

  useEffect(() => {
    let alive = true;
    setManifestLoaded(false);
    setVideo3dError(false);
    void fetch(media.manifestSrc)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: StoryboardAudioManifest | null) => {
        if (!alive) return;
        if (data && Array.isArray(data.shots) && data.shots.length > 0) {
          setManifest(data);
          manifestRef.current = data;
        }
        setManifestLoaded(true);
      })
      .catch(() => {
        if (alive) setManifestLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [media.manifestSrc]);

  const timing = resolveTimingAt(timeSec, manifest);
  const activeBeat = timing.beat;
  const activeSeg = getActiveSegment(timeSec, timing.shot);
  const totalSec = timing.totalSec;

  const stopPlayback = useCallback(() => {
    setPlaying(false);
    const audio = audioRef.current;
    if (audio && !audio.paused) audio.pause();
  }, []);

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (playingRef.current) {
      setPlaying(false);
      if (audio && !audio.paused) audio.pause();
      return;
    }
    const maxSec = manifestRef.current ? manifestRef.current.totalDuration : STORYBOARD_TOTAL_SEC;
    if (timeRef.current >= maxSec - 0.15) {
      timeRef.current = 0;
      setTimeSec(0);
      if (audio) audio.currentTime = 0;
    } else if (audio) {
      audio.currentTime = timeRef.current;
    }
    setPlaying(true);
    if (audio) {
      void audio.play().catch(() => {
        // Silent visual fallback if autoplay is blocked by browser policy
      });
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.muted = next;
      return next;
    });
  }, []);

  const switchStage = useCallback((next: StageMode) => {
    if (next !== 'previs') stopPlayback();
    setStageMode(next);
  }, [stopPlayback]);

  const jumpToBeat = useCallback((beat: StoryboardBeat) => {
    const m = manifestRef.current;
    const shot = m && m.shots[beat.index - 1];
    const targetSec = (shot ? shot.startSec : beat.startSec) + 0.04;
    timeRef.current = targetSec;
    setTimeSec(targetSec);
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.currentTime = targetSec;
      } catch {
        // Audio metadata not yet loaded; seek applied on play
      }
    }
  }, []);

  const stepBeat = useCallback(
    (delta: number) => {
      const curIdx = resolveTimingAt(timeRef.current, manifestRef.current).beat.index - 1;
      const nextIdx = (curIdx + delta + OMNI_STORYBOARD_BEATS.length) % OMNI_STORYBOARD_BEATS.length;
      jumpToBeat(OMNI_STORYBOARD_BEATS[nextIdx]);
    },
    [jumpToBeat],
  );

  const handleCopy = useCallback(async (key: string, text: string) => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  }, []);

  const handleDownloadDossier = useCallback(() => {
    const content = buildFullDossierText(english);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omni-storyboard-dossier-${english ? 'en' : 'fr'}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, [english]);

  const handleRecordWebm = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || recording || typeof MediaRecorder === 'undefined') return;
    const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream?.(24);
    if (!stream) return;

    const chunks: BlobPart[] = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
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
      a.download = `omni-storyboard-3d-shot${activeBeat.index}-${english ? 'en' : 'fr'}.webm`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setRecording(false);
    };

    const m = manifestRef.current;
    const shot = m && m.shots[activeBeat.index - 1];
    const startSec = shot ? shot.startSec : activeBeat.startSec;
    const durSec = shot ? shot.durationSec : activeBeat.durationSec;
    timeRef.current = startSec;
    setTimeSec(startSec);
    setPlaying(true);
    setRecording(true);
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, Math.round(durSec * 1000));
  }, [recording, english, activeBeat]);

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: captureMode ? false : !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: captureMode,
      });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvasRef.current = renderer.domElement;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf0ef);
    scene.fog = new THREE.Fog(0xedf0ef, 25, 56);

    // Studio procedural reflections (subtle so whites stay crisp and obsidian ocean stays dark)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTex;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.28;
    }
    roomEnv.dispose();
    pmrem.dispose();

    const cinemaCam = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 100);
    const directorCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.2, 120);
    directorCam.position.set(17.2, 13.8, 18.2);
    directorCam.lookAt(0, 1.0, 0);

    // Warm key / cool sky fill lighting rig (ratio 3:1)
    scene.add(new THREE.HemisphereLight(0xeef4f8, 0xb6beb9, 0.78));
    const sun = new THREE.DirectionalLight(0xfff8ec, 1.55);
    sun.position.set(13, 19, 11);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 48;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    const d = 15;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    const rim = new THREE.DirectionalLight(0xbfdfd2, 0.42);
    rim.position.set(-10, 6, -12);
    scene.add(rim);

    // Ground: crisp minimalist Lomé + deep obsidian ocean coastline
    const cityGround = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 28),
      new THREE.MeshStandardMaterial({ color: 0xf4f5f4, roughness: 0.94, metalness: 0.0 }),
    );
    cityGround.rotation.x = -Math.PI / 2;
    cityGround.position.z = 2.5;
    cityGround.receiveShadow = true;
    scene.add(cityGround);

    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 22),
      new THREE.MeshStandardMaterial({ color: 0x090b0b, roughness: 0.72, metalness: 0.08 }),
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(0, -0.02, -14.5);
    scene.add(ocean);

    // Road grid (offset Y >= 0.015 to avoid z-fighting)
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.88, metalness: 0.0 });
    const mainRoad = new THREE.Mesh(new THREE.PlaneGeometry(36, 1.85), roadMat);
    mainRoad.rotation.x = -Math.PI / 2;
    mainRoad.position.set(0, 0.016, 2.25);
    mainRoad.receiveShadow = true;
    scene.add(mainRoad);

    const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 18), roadMat);
    crossRoad.rotation.x = -Math.PI / 2;
    crossRoad.position.set(-0.2, 0.02, 1.2);
    crossRoad.receiveShadow = true;
    scene.add(crossRoad);

    // Storefronts & city blocks with roof trims and closed shutters
    const blockMat = new THREE.MeshStandardMaterial({ color: 0xdce1df, roughness: 0.86, metalness: 0.0 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58 });
    const shutterMat = new THREE.MeshStandardMaterial({ color: 0x99a3a0, roughness: 0.5, metalness: 0.25 });
    const shopPositions: Array<[number, number, number, number, number, number, boolean]> = [
      [-6.8, 1.2, -1.6, 2.6, 2.4, 2.2, true],
      [-3.8, 1.5, -2.0, 2.4, 3.0, 2.4, true],
      [-1.1, 1.1, -2.8, 2.2, 2.2, 2.0, false],
      [3.1, 1.3, -1.4, 3.4, 2.6, 2.5, false],
      [7.2, 1.6, -1.9, 2.8, 3.2, 2.4, false],
      [-7.4, 1.1, 5.4, 2.4, 2.2, 2.0, false],
      [6.4, 1.25, 5.5, 2.8, 2.5, 2.2, false],
    ];
    shopPositions.forEach(([x, y, z, w, h, dz, hasShutter]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dz), blockMat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.14, dz + 0.16), trimMat);
      roof.position.set(x, h + 0.07, z);
      roof.castShadow = true;
      scene.add(roof);
      if (hasShutter) {
        const shutter = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, 1.35, 0.08), shutterMat);
        shutter.position.set(x, 0.72, z + dz / 2 + 0.03);
        scene.add(shutter);
      }
    });

    // Boutique counter, parcel, tablet & plant (Shot 4)
    const counterGroup = new THREE.Group();
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 0.92, 0.72),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.36 }),
    );
    counter.position.set(2.8, 0.46, 0.1);
    counter.castShadow = true;
    counter.receiveShadow = true;
    counterGroup.add(counter);

    const parcel = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.32, 0.36),
      new THREE.MeshStandardMaterial({ color: 0xc29b6f, roughness: 0.8 }),
    );
    parcel.position.set(2.45, 1.08, 0.1);
    parcel.castShadow = true;
    counterGroup.add(parcel);
    const parcelTape = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.05, 0.38),
      new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.42 }),
    );
    parcelTape.position.set(2.45, 1.08, 0.1);
    counterGroup.add(parcelTape);

    const tabletStand = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.24, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.3, metalness: 0.5 }),
    );
    tabletStand.position.set(3.22, 1.06, 0.12);
    tabletStand.rotation.x = -0.3;
    counterGroup.add(tabletStand);

    const plant = createPottedPlant();
    plant.position.set(4.35, 0, -0.05);
    counterGroup.add(plant);
    scene.add(counterGroup);

    // 5 Emerald Omni pins + 1 subtle unclaimed web marker (Shot 3 & 8)
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0x2e8b6f,
      emissive: 0x164a3b,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.18,
    });
    const pinCoords: Array<[number, number]> = [
      [-6.8, -1.6],
      [-3.8, -2.0],
      [3.1, -1.4],
      [7.2, -1.9],
      [-0.2, 4.9],
    ];
    const pins = pinCoords.map(([x, z]) => {
      const p = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 1), pinMat);
      p.position.set(x, 3.6, z);
      scene.add(p);
      return p;
    });
    const webPin = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.3, 1),
      new THREE.MeshStandardMaterial({ color: 0x9aa3a0, roughness: 0.45, transparent: true, opacity: 0.78 }),
    );
    webPin.position.set(-7.4, 3.1, 5.4);
    scene.add(webPin);

    // Pulse ring (Shot 2 & 3)
    const pulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.06, 48),
      new THREE.MeshBasicMaterial({ color: 0x2e8b6f, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.set(-3.0, 0.04, 0.4);
    scene.add(pulseRing);

    // Actors: Amina (coral buyer), Awa (emerald seller), Tobi (slate-blue courier)
    const amina = createActorRig(0xe67e45, 0x222625, 'braids', 'phone');
    amina.group.position.set(-3.0, 0, 0.4);
    scene.add(amina.group);

    const awa = createActorRig(0x2e8b6f, 0x181c1b, 'bun', 'none');
    awa.group.position.set(2.8, 0, -0.58);
    scene.add(awa.group);

    const tobi = createActorRig(0x3b82f6, 0x1b2024, 'short', 'parcel');
    tobi.group.position.set(-1.2, 0, 2.25);
    scene.add(tobi.group);

    // Electric delivery van (Shot 6 & 8)
    const vanGroup = createVanGroup();
    vanGroup.position.set(-8.5, 0, 2.25);
    scene.add(vanGroup);

    // Pre-acceptance lock barrier + frame (Shot 5)
    const barrierGroup = new THREE.Group();
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.45, metalness: 0.35 });
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.65, 0.14), pillarMat);
    leftPost.position.set(0, 1.325, -1.45);
    barrierGroup.add(leftPost);
    const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.65, 0.14), pillarMat);
    rightPost.position.set(0, 1.325, 1.45);
    barrierGroup.add(rightPost);
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.56,
      roughness: 0.22,
      metalness: 0.08,
    });
    const barrier = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.35, 2.76), barrierMat);
    barrier.position.set(0.0, 1.2, 0.0);
    barrierGroup.add(barrier);
    scene.add(barrierGroup);

    // Dark cylindrical stone pedestal + crystal QR prism + scan beam (Shot 7)
    const qrStage = new THREE.Group();
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.76, 0.86, 0.52, 24),
      new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.38, metalness: 0.24 }),
    );
    pedestal.position.y = 0.26;
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    qrStage.add(pedestal);
    const qrPrismMat = new THREE.MeshPhysicalMaterial({
      color: 0x3ba886,
      emissive: 0x1e6b52,
      emissiveIntensity: 0.52,
      roughness: 0.14,
      metalness: 0.18,
      transparent: true,
      opacity: isSoftwareGl ? 0.78 : 0.9,
      clearcoat: 1.0,
    });
    const qrPrismGeo = new THREE.OctahedronGeometry(0.84, 0);
    const qrPrism = new THREE.Mesh(qrPrismGeo, qrPrismMat);
    qrPrism.position.set(0, 1.72, 0);
    const qrEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(qrPrismGeo),
      new THREE.LineBasicMaterial({ color: 0x0b0e0d, transparent: true, opacity: 0.55 }),
    );
    qrPrism.add(qrEdges);
    qrStage.add(qrPrism);
    const scanRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 32),
      new THREE.MeshBasicMaterial({ color: 0x2e8b6f, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );
    scanRing.rotation.x = Math.PI / 2;
    scanRing.position.y = 1.72;
    qrStage.add(scanRing);
    scene.add(qrStage);

    // Network arcs (Shot 8)
    const arcCurves = [
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-6.8, 2.5, -1.6), new THREE.Vector3(-2, 5.6, -3.5), new THREE.Vector3(3.1, 2.5, -1.4)),
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(3.1, 2.5, -1.4), new THREE.Vector3(5.6, 5.4, 2.4), new THREE.Vector3(6.4, 2.5, 5.5)),
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-6.8, 2.5, -1.6), new THREE.Vector3(-1.5, 4.9, 5.0), new THREE.Vector3(6.4, 2.5, 5.5)),
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-6.8, 2.5, -1.6), new THREE.Vector3(-7.0, 4.6, 2.4), new THREE.Vector3(-7.4, 2.4, 5.4)),
    ];
    const arcMat = new THREE.MeshBasicMaterial({ color: 0x2e8b6f, transparent: true, opacity: 0.0 });
    const arcs = arcCurves.map((c) => {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(c, 32, 0.06, 8, false), arcMat);
      scene.add(tube);
      return tube;
    });

    // Director camera rig (visible body + reels + emerald lens + frustum)
    const camRig = new THREE.Group();
    const camBodyMat = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.42, metalness: 0.28 });
    const camBox = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.46, 0.82), camBodyMat);
    camRig.add(camBox);
    [-0.18, 0.22].forEach((z) => {
      const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 16), camBodyMat);
      reel.rotation.z = Math.PI / 2;
      reel.position.set(0, 0.4, z);
      camRig.add(reel);
    });
    const camLens = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.48, 16),
      new THREE.MeshStandardMaterial({ color: 0x2e8b6f, roughness: 0.28, metalness: 0.35 }),
    );
    camLens.rotation.x = Math.PI / 2;
    camLens.position.z = -0.58;
    camRig.add(camLens);
    const frustumHelper = new THREE.CameraHelper(cinemaCam);
    scene.add(camRig);
    scene.add(frustumHelper);

    const resize = () => {
      const w = captureMode ? 1280 : Math.max(260, host.clientWidth);
      const h = captureMode ? 720 : Math.max(180, Math.round(w * (9 / 16)));
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = captureMode ? '1280px' : '100%';
      renderer.domElement.style.height = captureMode ? '720px' : `${h}px`;
      cinemaCam.aspect = w / h;
      cinemaCam.updateProjectionMatrix();
      directorCam.aspect = w / h;
      directorCam.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const renderAtTime = (t: number) => {
      const resolved = resolveTimingAt(t, manifestRef.current);
      const { beat, shot, localT, totalSec: durTotal } = resolved;
      const smooth = localT * localT * (3 - 2 * localT);
      const isClay = lookModeRef.current === 'clay';

      // Material look mode toggle (Blocking vs Clay)
      amina.bodyMat.color.setHex(isClay ? 0xcad0ce : amina.baseColor);
      amina.accentMat.color.setHex(isClay ? 0xa3aba8 : amina.baseAccent);
      amina.skinMat.color.setHex(isClay ? 0xd8dddb : amina.baseSkin);
      amina.hairMat.color.setHex(isClay ? 0x9aa29f : amina.baseHair);

      awa.bodyMat.color.setHex(isClay ? 0xaeb6b3 : awa.baseColor);
      awa.accentMat.color.setHex(isClay ? 0x9ca4a1 : awa.baseAccent);
      awa.skinMat.color.setHex(isClay ? 0xd8dddb : awa.baseSkin);
      awa.hairMat.color.setHex(isClay ? 0x9aa29f : awa.baseHair);

      tobi.bodyMat.color.setHex(isClay ? 0xbec5c2 : tobi.baseColor);
      tobi.accentMat.color.setHex(isClay ? 0x9ca4a1 : tobi.baseAccent);
      tobi.skinMat.color.setHex(isClay ? 0xd8dddb : tobi.baseSkin);
      tobi.hairMat.color.setHex(isClay ? 0x9aa29f : tobi.baseHair);
      pinMat.color.setHex(isClay ? 0x8e9693 : 0x2e8b6f);

      // Update active cinema camera
      cinemaCam.fov = beat.camera.fov;
      cinemaCam.updateProjectionMatrix();
      cinemaCam.position.set(
        THREE.MathUtils.lerp(beat.camera.from[0], beat.camera.to[0], smooth),
        THREE.MathUtils.lerp(beat.camera.from[1], beat.camera.to[1], smooth),
        THREE.MathUtils.lerp(beat.camera.from[2], beat.camera.to[2], smooth),
      );
      _tmpTarget.set(
        THREE.MathUtils.lerp(beat.camera.lookFrom[0], beat.camera.lookTo[0], smooth),
        THREE.MathUtils.lerp(beat.camera.lookFrom[1], beat.camera.lookTo[1], smooth),
        THREE.MathUtils.lerp(beat.camera.lookFrom[2], beat.camera.lookTo[2], smooth),
      );
      cinemaCam.lookAt(_tmpTarget);

      camRig.position.copy(cinemaCam.position);
      camRig.lookAt(_tmpTarget);
      const showDir = viewModeRef.current === 'director';
      camRig.visible = showDir;
      frustumHelper.visible = showDir;

      // Living dialogue & staging per shot (Shots 1..8)
      const talk = Math.sin(t * 7.8);
      const stepSwing = beat.index === 2 ? Math.sin(t * 4.5) * 0.18 : 0;

      // Amina
      amina.group.visible = beat.index !== 4 && beat.index !== 6;
      amina.heldProp.visible = beat.index <= 2;
      amina.headGroup.rotation.x = beat.index === 1 || beat.index === 5 || beat.index === 7 ? talk * 0.08 : 0;
      amina.leftLegPivot.rotation.x = stepSwing;
      amina.rightLegPivot.rotation.x = -stepSwing;
      amina.rightArmPivot.rotation.x =
        beat.index === 1
          ? -0.92 + talk * 0.08
          : beat.index === 2
            ? -1.18
            : beat.index === 5
              ? -0.45 + talk * 0.06
              : -0.15;
      if (beat.index === 5) {
        amina.group.position.set(-1.95, 0, 0);
        amina.group.rotation.y = Math.PI / 2;
      } else if (beat.index === 7) {
        amina.group.position.set(-2.15, 0, 0.15);
        amina.group.rotation.y = Math.PI / 2;
      } else {
        amina.group.position.set(-3.0, 0, beat.index === 2 ? THREE.MathUtils.lerp(0.6, 0.1, localT) : 0.4);
        amina.group.rotation.y = 0.28;
      }

      // Awa
      awa.group.visible = beat.index >= 3 && beat.index <= 5;
      awa.headGroup.rotation.x = beat.index === 4 || beat.index === 5 ? Math.cos(t * 7.0) * 0.08 : 0;
      awa.rightArmPivot.rotation.x =
        beat.index === 5 && localT > 0.34 ? -1.75 : beat.index === 4 ? -0.68 + Math.sin(t * 3.0) * 0.12 : -0.18;
      if (beat.index === 5) {
        awa.group.position.set(1.95, 0, 0);
        awa.group.rotation.y = -Math.PI / 2;
      } else {
        awa.group.position.set(2.8, 0, -0.58);
        awa.group.rotation.y = -0.35;
      }

      // Tobi & parcel
      tobi.group.visible = beat.index === 6 || beat.index === 7;
      tobi.heldProp.visible = beat.index === 6 && localT < 0.45;
      tobi.headGroup.rotation.x = beat.index === 6 || beat.index === 7 ? talk * 0.06 : 0;
      if (beat.index === 6) {
        tobi.group.position.set(-2.8, 0, 1.15);
        tobi.group.rotation.y = 0.4;
      } else {
        tobi.group.position.set(2.15, 0, 0.15);
        tobi.group.rotation.y = -Math.PI / 2;
      }

      // Boutique counter visible on Shot 4 (and subtle in wide views)
      counterGroup.visible = beat.index === 4 || beat.index === 3 || beat.index === 8;

      // Pins cascade on Shot 3 & stay visible on Shot 8
      pins.forEach((pin, idx) => {
        const active = beat.index === 3 || beat.index === 8;
        const scale = beat.index === 3 ? Math.min(1, Math.max(0.01, (localT - idx * 0.11) * 3.4)) : active ? 0.92 : 0.18;
        pin.scale.setScalar(scale);
        pin.rotation.y = t * 1.45 + idx;
        pin.position.y = 3.35 + Math.sin(t * 2.2 + idx) * 0.22;
      });
      webPin.visible = beat.index === 3 || beat.index === 8;
      webPin.rotation.y = -t * 0.9;

      // Pulse ring on Shot 2 & 3
      pulseRing.visible = beat.index === 2 || beat.index === 3;
      if (pulseRing.visible) {
        const p = (localT * 2.2) % 1;
        pulseRing.scale.setScalar(beat.index === 2 ? 0.35 + p * 2.2 : 0.6 + p * 6.8);
        (pulseRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.72;
      }

      // Lock barrier transforms amber -> lifted emerald gate on Shot 5
      barrierGroup.visible = beat.index === 5;
      if (barrierGroup.visible) {
        const opened = localT > 0.38;
        barrierMat.color.setHex(opened ? 0x2e8b6f : 0xd97706);
        barrier.position.y = THREE.MathUtils.lerp(1.2, 3.65, opened ? Math.min(1, (localT - 0.38) * 3.2) : 0);
        barrierMat.opacity = opened ? 0.26 : 0.58;
      }

      // Crystal QR prism + laser scan ring on Shot 7
      qrStage.visible = beat.index === 7;
      if (qrStage.visible) {
        qrPrism.rotation.y = t * 1.2;
        qrPrism.rotation.x = Math.sin(t * 1.35) * 0.18;
        qrPrism.position.y = 1.72 + Math.sin(t * 2.5) * 0.14;
        scanRing.position.y = 1.72 + Math.sin(t * 3.6) * 0.58;
      }

      // Electric delivery van glides cleanly on Shot 6 & 8
      vanGroup.visible = beat.index === 6 || beat.index === 8;
      vanGroup.position.x =
        beat.index === 6 ? THREE.MathUtils.lerp(-6.8, 5.8, Math.max(0, (localT - 0.25) / 0.75)) : Math.sin(t * 0.42) * 5.6;

      // Network arcs on Shot 8
      const arcOpacity = beat.index === 8 ? Math.min(0.88, localT * 2.2) : 0;
      arcMat.opacity = arcOpacity;
      arcs.forEach((a) => {
        a.visible = arcOpacity > 0.02;
      });

      frustumHelper.update();
      renderer.render(scene, showDir ? directorCam : cinemaCam);

      if (captureMode) {
        const seg = getActiveSegment(t, shot);
        if (capBarFillRef.current) {
          capBarFillRef.current.style.width = `${Math.max(0, Math.min(100, (t / Math.max(0.01, durTotal)) * 100)).toFixed(2)}%`;
        }
        const slateAlpha = t >= durTotal - 2.65 ? Math.min(1, Math.max(0, (t - (durTotal - 2.65)) / 0.65)) : 0;
        if (capEndSlateRef.current) {
          capEndSlateRef.current.style.opacity = slateAlpha.toFixed(3);
        }
        if (capCaptionWrapRef.current) {
          const showCap = Boolean(seg) && slateAlpha < 0.35;
          capCaptionWrapRef.current.style.opacity = showCap ? '1' : '0';
        }
        if (seg && capSpeakerRef.current && capTextRef.current) {
          const isNarrator = seg.speaker === 'Narrateur' || seg.speaker === 'Narrator';
          capSpeakerRef.current.textContent = isNarrator ? '' : seg.speaker;
          capSpeakerRef.current.style.display = isNarrator ? 'none' : 'inline-block';
          capSpeakerRef.current.style.color = SPEAKER_COLOR_MAP[seg.speaker] ?? '#d7f5e8';
          capTextRef.current.textContent = seg.text;
        }
      }
    };

    let rafId = 0;
    let lastTs = performance.now();

    if (captureMode) {
      window.__omniSb3dSetTime = (sec: number) => {
        timeRef.current = sec;
        renderAtTime(sec);
      };
      window.__omniSb3dTotalSec = manifestRef.current ? manifestRef.current.totalDuration : STORYBOARD_TOTAL_SEC;
      renderAtTime(0);
    } else {
      const animate = (ts: number) => {
        const dt = Math.min(0.05, (ts - lastTs) / 1000);
        lastTs = ts;

        if (stageModeRef.current === 'previs') {
          if (playingRef.current) {
            const audio = audioRef.current;
            const maxSec = manifestRef.current ? manifestRef.current.totalDuration : STORYBOARD_TOTAL_SEC;
            if (audio && !audio.paused && !audio.ended) {
              timeRef.current = Math.min(maxSec, audio.currentTime);
            } else {
              timeRef.current = (timeRef.current + dt) % maxSec;
            }
            if (ts - lastUiSyncRef.current > 100) {
              lastUiSyncRef.current = ts;
              setTimeSec(timeRef.current);
            }
          }
          renderAtTime(timeRef.current);
        }
        rafId = requestAnimationFrame(animate);
      };
      renderAtTime(timeRef.current);
      rafId = requestAnimationFrame(animate);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      if (captureMode) {
        delete window.__omniSb3dSetTime;
        delete window.__omniSb3dReady;
        delete window.__omniSb3dTotalSec;
      }
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        recorderRef.current.stop();
      }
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
      canvasRef.current = null;
    };
  }, [captureMode]);

  useEffect(() => {
    if (!captureMode || !manifestLoaded) return;
    window.__omniSb3dTotalSec = manifestRef.current ? manifestRef.current.totalDuration : STORYBOARD_TOTAL_SEC;
    window.__omniSb3dReady = true;
    window.__omniSb3dSetTime?.(0);
  }, [captureMode, manifestLoaded]);

  if (captureMode) {
    return (
      <div className="sb3d-capture-root" data-testid="omni-storyboard-3d-capture">
        <div ref={mountRef} className="sb3d-capture-host" />
        <div className="sb3d-capture-top">
          <div className="sb3d-capture-brand">
            <span className="sb3d-capture-dot" />
            <span>Omni</span>
          </div>
        </div>
        <div ref={capCaptionWrapRef} className="sb3d-capture-caption-wrap">
          <div className="sb3d-capture-caption">
            <span ref={capSpeakerRef} className="sb3d-capture-speaker" />
            <p ref={capTextRef} className="sb3d-capture-text" />
          </div>
        </div>
        <div ref={capEndSlateRef} className="sb3d-capture-endslate">
          <span className="sb3d-capture-endslate-tag">
            {english ? 'Holiday offers · Lomé' : 'Offres des fêtes · Lomé'}
          </span>
          <div className="sb3d-capture-endslate-mark">
            <span className="sb3d-capture-dot" />
            <span>Omni.</span>
          </div>
          <p className="sb3d-capture-endslate-sub">
            {english
              ? 'Enjoy exclusive offers from your favorite suppliers via Omni.'
              : 'Profitez d’offres inédites chez vos fournisseurs préférés via Omni.'}
          </p>
        </div>
        <div className="sb3d-capture-bar-bg">
          <div ref={capBarFillRef} className="sb3d-capture-bar-fill" />
        </div>
      </div>
    );
  }

  const promptToCopy = english ? activeBeat.veoPromptEn : activeBeat.veoPromptFr;
  const fullDossier = buildFullDossierText(english);

  return (
    <div className="sb3d-wrap" data-testid="omni-storyboard-3d">
      <audio
        ref={audioRef}
        src={media.audioSrc}
        preload="metadata"
        muted={muted}
        onEnded={() => {
          setPlaying(false);
          timeRef.current = 0;
          setTimeSec(0);
        }}
      />
      <div className="sb3d-topbar">
        <div>
          <div className="eyebrow">
            {english ? 'Omni · Official 3D film' : 'Omni · Film 3D officiel'}
          </div>
          <h3>
            {english ? 'Discover Omni in 3D (English)' : 'Découvrir Omni en 3D (français)'}
          </h3>
        </div>
        <div className="sb3d-toggles">
          <button
            type="button"
            className={`v25-ws-pill${stageMode === 'video3d' ? ' on' : ''}`}
            aria-pressed={stageMode === 'video3d'}
            onClick={() => switchStage('video3d')}
          >
            <Film size={12} /> {english ? '3D Film (voiced)' : 'Film 3D (voix off)'}
          </button>
          <button
            type="button"
            className={`v25-ws-pill${stageMode === 'previs' ? ' on' : ''}`}
            aria-pressed={stageMode === 'previs'}
            onClick={() => switchStage('previs')}
          >
            <Box size={12} /> {english ? 'Interactive 3D' : 'Previs 3D live'}
          </button>
          {stageMode === 'previs' && (
            <>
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
                {lookMode === 'blocking' ? (english ? 'Color block' : 'Blocking') : english ? 'Clay' : 'Argile'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="sb3d-stage">
        {stageMode === 'video3d' && (
          video3dError ? (
            <div className="sb3d-video-fallback" role="status">
              <Film size={24} />
              <p className="tiny muted">
                {english
                  ? '3D video preview is unavailable right now. Launch the interactive 3D previs with synced voiceover.'
                  : 'La vidéo 3D n’a pas pu se charger. Lancez la previs 3D live avec voix off synchronisée.'}
              </p>
              <button type="button" className="btn sm btn-xs-auto" onClick={() => switchStage('previs')}>
                {english ? 'Open interactive 3D' : 'Ouvrir la Previs 3D live'}
              </button>
            </div>
          ) : (
            <video
              key={media.videoSrc}
              className="sb3d-cinema-video"
              controls
              playsInline
              preload="metadata"
              poster={SB3D_POSTER_SRC}
              src={media.videoSrc}
              onError={() => setVideo3dError(true)}
            >
              <track
                kind="captions"
                src={media.vttSrc}
                srcLang={media.loc}
                label={english ? 'English' : 'Français'}
                default
              />
            </video>
          )
        )}
        <div className={stageMode === 'previs' ? '' : 'sb3d-hidden-stage'}>
          {webglError ? (
            <div className="sb3d-fallback">
              <Film size={24} />
              <p className="tiny muted">
                {english
                  ? '3D preview unavailable on this device. The voiced 3D video and production dossier remain ready.'
                  : 'Prévisualisation 3D indisponible sur cet appareil. La vidéo 3D sonorisée et tout le dossier restent accessibles.'}
              </p>
            </div>
          ) : (
            <div ref={mountRef} className="sb3d-canvas-host" />
          )}
          <div className="sb3d-hud-caption" aria-live="polite">
            <span className="sb3d-kicker">
              {timing.shot
                ? timing.shot.kickerFr
                : `${english ? activeBeat.actEn : activeBeat.actFr} · ${english ? activeBeat.kickerEn : activeBeat.kickerFr}`}{' '}
              · {activeBeat.camera.specLabel}
            </span>
            <p className="sb3d-dialogue">
              <span className="sb3d-speaker-tag">
                {activeSeg ? activeSeg.speaker : english ? activeBeat.speakerEn : activeBeat.speakerFr} :
              </span>{' '}
              {activeSeg ? activeSeg.text : english ? activeBeat.dialogueEn : activeBeat.dialogueFr}
            </p>
          </div>
        </div>
      </div>

      <div className="sb3d-controls">
        {stageMode === 'previs' && (
          <>
            <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => stepBeat(-1)} aria-label="Plan précédent">
              <SkipBack size={14} />
            </button>
            <button type="button" className="btn sm btn-xs-auto" onClick={togglePlayback}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              {playing ? 'Pause' : english ? 'Play with audio' : 'Lire avec son'}
            </button>
            <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => stepBeat(1)} aria-label="Plan suivant">
              <SkipForward size={14} />
            </button>
            <button
              type="button"
              className="btn ghost sm btn-xs-auto"
              onClick={toggleMute}
              aria-pressed={muted}
              aria-label={muted ? (english ? 'Unmute' : 'Activer le son') : (english ? 'Mute' : 'Couper le son')}
            >
              {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              {muted ? (english ? 'Muted' : 'Muet') : english ? 'Audio' : 'Son'}
            </button>
            <span className="tiny muted tabular sb3d-timer">
              {timeSec.toFixed(1)} s / {totalSec.toFixed(0)} s
            </span>
            <button
              type="button"
              className="btn ghost sm btn-xs-auto"
              disabled={recording || webglError}
              onClick={handleRecordWebm}
            >
              <Download size={13} />{' '}
              {recording
                ? english
                  ? 'Recording...'
                  : 'Capture...'
                : english
                  ? `Export Shot ${activeBeat.index}`
                  : `Exporter Plan ${activeBeat.index}`}
            </button>
          </>
        )}
        <a
          className="btn ok sm btn-xs-auto no-decor"
          href={`${media.videoSrc}&download=1`}
          download={media.downloadName}
        >
          <Download size={13} />{' '}
          {english ? 'Download 3D video (MP4)' : 'Télécharger vidéo 3D (MP4)'}
        </a>
        <button
          type="button"
          className="btn ghost sm btn-xs-auto"
          onClick={handleDownloadDossier}
        >
          <Download size={13} /> {english ? 'Download dossier (.md)' : 'Dossier (.md)'}
        </button>
        <button
          type="button"
          className="btn ghost sm btn-xs-auto"
          onClick={() => void handleCopy('dossier-all', fullDossier)}
        >
          {copiedKey === 'dossier-all' ? <Check size={13} /> : <Copy size={13} />}
          {copiedKey === 'dossier-all'
            ? english
              ? 'Copied!'
              : 'Copié !'
            : english
              ? 'Copy all'
              : 'Tout copier'}
        </button>
      </div>

      <div className="sb3d-beat-grid" role="list" aria-label={english ? 'Storyboard shots' : 'Plans du storyboard'}>
        {OMNI_STORYBOARD_BEATS.map((beat, idx) => {
          const active = beat.id === activeBeat.id;
          const mShot = manifest?.shots[idx];
          const shotDur = mShot ? mShot.durationSec : beat.durationSec;
          return (
            <button
              key={beat.id}
              type="button"
              role="listitem"
              className={`sb3d-beat-card${active ? ' on' : ''}`}
              onClick={() => {
                if (stageMode !== 'previs') setStageMode('previs');
                jumpToBeat(beat);
              }}
            >
              <span className="sb3d-beat-num tabular">
                {beat.index} · {shotDur.toFixed(1)} s · {english ? `Act ${beat.actIndex}` : `Acte ${beat.actIndex}`}
              </span>
              <b>{english ? beat.titleEn : beat.titleFr}</b>
              <small>{english ? beat.speakerEn : beat.speakerFr}</small>
            </button>
          );
        })}
      </div>

      <div className="sb3d-dossier-tabs" role="tablist" aria-label={english ? 'Production dossier' : 'Dossier de production'}>
        <button type="button" role="tab" aria-selected={tab === 'scenes'} className={`v25-ws-pill${tab === 'scenes' ? ' on' : ''}`} onClick={() => setTab('scenes')}>
          <Layers size={12} /> {english ? '1. Scenes' : '1. Scènes'} ({OMNI_SCENE_SHEETS.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'characters'} className={`v25-ws-pill${tab === 'characters' ? ' on' : ''}`} onClick={() => setTab('characters')}>
          <UserCheck size={12} /> {english ? '2. Characters' : '2. Personnages'} ({OMNI_CHARACTER_SHEETS.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'props'} className={`v25-ws-pill${tab === 'props' ? ' on' : ''}`} onClick={() => setTab('props')}>
          <Box size={12} /> {english ? '3. Props' : '3. Objets'} ({OMNI_PROP_SHEETS.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'pairs'} className={`v25-ws-pill${tab === 'pairs' ? ' on' : ''}`} onClick={() => setTab('pairs')}>
          <Images size={12} /> {english ? '4. Keyframe pairs' : '4. Couples'} ({OMNI_STORYBOARD_BEATS.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'veo'} className={`v25-ws-pill${tab === 'veo' ? ' on' : ''}`} onClick={() => setTab('veo')}>
          <Film size={12} /> {english ? '5. Veo Video' : '5. Vidéo Veo'}
        </button>
      </div>

      {tab === 'veo' && (
        <div className="cardbox sb3d-prompts">
          <div className="inline-row-between">
            <div>
              <div className="eyebrow">
                {english
                  ? `Step 5 · Veo prompt · Shot ${activeBeat.index}`
                  : `Étape 5 · Prompt vidéo Veo · Plan ${activeBeat.index}`}
              </div>
              <b className="tiny">{english ? activeBeat.storyBeatEn : activeBeat.storyBeatFr}</b>
            </div>
            <button
              type="button"
              className="btn ghost sm btn-xs-auto"
              onClick={() => void handleCopy(`veo-${activeBeat.id}`, promptToCopy)}
            >
              {copiedKey === `veo-${activeBeat.id}` ? <Check size={13} /> : <Copy size={13} />}
              {copiedKey === `veo-${activeBeat.id}` ? (english ? 'Copied' : 'Copié') : english ? 'Copy Veo' : 'Copier Veo'}
            </button>
          </div>
          <div className="sb3d-ref-row mt-6">
            <span className="tiny muted"><b>{english ? 'Attach refs:' : 'Références à joindre :'}</b></span>
            <span className="status ink">{activeBeat.pairFrame.id}A</span>
            <span className="status ink">{activeBeat.pairFrame.id}B</span>
            {activeBeat.refsUsed.map((refId) => (
              <span key={refId} className="status">{refId}</span>
            ))}
          </div>
          <p className="tiny muted mt-6 sb3d-prompt-text">{promptToCopy}</p>
          <p className="tiny muted mt-6">
            <b>{english ? 'Voice / breath:' : 'Voix / respiration :'}</b>{' '}
            {english ? activeBeat.breathNoteEn : activeBeat.breathNoteFr}
          </p>
        </div>
      )}

      {tab === 'scenes' && (
        <div className="sb3d-sheet-list">
          {OMNI_SCENE_SHEETS.map((sc) => {
            const pText = english ? sc.promptEn : sc.promptFr;
            return (
              <div key={sc.id} className="cardbox sb3d-prompts">
                <div className="inline-row-between">
                  <div>
                    <div className="eyebrow">{sc.id} · {sc.lighting}</div>
                    <b className="tiny">{english ? sc.titleEn : sc.titleFr}</b>
                  </div>
                  <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => void handleCopy(sc.id, pText)}>
                    {copiedKey === sc.id ? <Check size={13} /> : <Copy size={13} />}
                    {copiedKey === sc.id ? (english ? 'Copied' : 'Copié') : english ? 'Copy' : 'Copier'}
                  </button>
                </div>
                <p className="tiny muted mt-4">{english ? sc.moodEn : sc.moodFr}</p>
                <p className="tiny muted mt-6 sb3d-prompt-text">{pText}</p>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'characters' && (
        <div className="sb3d-sheet-list">
          {OMNI_CHARACTER_SHEETS.map((ch) => {
            const headText = english ? ch.headshotPromptEn : ch.headshotPromptFr;
            const bodyText = english ? ch.bodyPromptEn : ch.bodyPromptFr;
            return (
              <div key={ch.id} className="cardbox sb3d-prompts">
                <div className="eyebrow">
                  {ch.id} · {english ? ch.roleEn : ch.roleFr} · Blocking {ch.blockingColor}
                </div>
                <b className="tiny">{english ? ch.nameEn : ch.nameFr}</b>
                <p className="tiny muted mt-4">{english ? ch.expressionNoteEn : ch.expressionNoteFr}</p>
                <div className="sb3d-subprompt mt-6">
                  <div className="inline-row-between">
                    <span className="tiny"><b>{english ? 'A. Headshot-only (identity)' : 'A. Portrait tête seule (identité)'}</b></span>
                    <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => void handleCopy(`${ch.id}-h`, headText)}>
                      {copiedKey === `${ch.id}-h` ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === `${ch.id}-h` ? (english ? 'Copied' : 'Copié') : english ? 'Copy' : 'Copier'}
                    </button>
                  </div>
                  <p className="tiny muted mt-4 sb3d-prompt-text">{headText}</p>
                </div>
                <div className="sb3d-subprompt mt-6">
                  <div className="inline-row-between">
                    <span className="tiny"><b>{english ? 'B. Headless body turnaround' : 'B. Corps entier sans tête (tenue)'}</b></span>
                    <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => void handleCopy(`${ch.id}-b`, bodyText)}>
                      {copiedKey === `${ch.id}-b` ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === `${ch.id}-b` ? (english ? 'Copied' : 'Copié') : english ? 'Copy' : 'Copier'}
                    </button>
                  </div>
                  <p className="tiny muted mt-4 sb3d-prompt-text">{bodyText}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'props' && (
        <div className="sb3d-sheet-list">
          {OMNI_PROP_SHEETS.map((pr) => {
            const pText = english ? pr.promptEn : pr.promptFr;
            return (
              <div key={pr.id} className="cardbox sb3d-prompts">
                <div className="inline-row-between">
                  <div>
                    <div className="eyebrow">{pr.id} · Nano Banana 3 angles</div>
                    <b className="tiny">{english ? pr.titleEn : pr.titleFr}</b>
                  </div>
                  <button type="button" className="btn ghost sm btn-xs-auto" onClick={() => void handleCopy(pr.id, pText)}>
                    {copiedKey === pr.id ? <Check size={13} /> : <Copy size={13} />}
                    {copiedKey === pr.id ? (english ? 'Copied' : 'Copié') : english ? 'Copy' : 'Copier'}
                  </button>
                </div>
                <p className="tiny muted mt-4">{english ? pr.specsEn : pr.specsFr}</p>
                <p className="tiny muted mt-6 sb3d-prompt-text">{pText}</p>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'pairs' && (
        <div className="sb3d-sheet-list">
          <div className="cardbox sb3d-prompts">
            <div className="eyebrow">
              {activeBeat.pairFrame.id} · {english ? `Shot ${activeBeat.index}: ${activeBeat.titleEn}` : `Plan ${activeBeat.index} : ${activeBeat.titleFr}`}
            </div>
            <div className="sb3d-ref-row mt-6">
              <span className="tiny muted"><b>{english ? 'Combine refs:' : 'Combiner les planches :'}</b></span>
              {activeBeat.pairFrame.inputRefs.map((r) => (
                <span key={r} className="status ink">{r}</span>
              ))}
            </div>
            <div className="sb3d-subprompt mt-6">
              <div className="inline-row-between">
                <span className="tiny"><b>{activeBeat.pairFrame.id}A · {english ? 'Start frame' : 'Image de départ'}</b></span>
                <button
                  type="button"
                  className="btn ghost sm btn-xs-auto"
                  onClick={() =>
                    void handleCopy(
                      `${activeBeat.pairFrame.id}-A`,
                      english ? activeBeat.pairFrame.startFramePromptEn : activeBeat.pairFrame.startFramePromptFr,
                    )
                  }
                >
                  {copiedKey === `${activeBeat.pairFrame.id}-A` ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === `${activeBeat.pairFrame.id}-A` ? (english ? 'Copied' : 'Copié') : english ? 'Copy A' : 'Copier A'}
                </button>
              </div>
              <p className="tiny muted mt-4 sb3d-prompt-text">
                {english ? activeBeat.pairFrame.startFramePromptEn : activeBeat.pairFrame.startFramePromptFr}
              </p>
            </div>
            <div className="sb3d-subprompt mt-6">
              <div className="inline-row-between">
                <span className="tiny"><b>{activeBeat.pairFrame.id}B · {english ? 'End frame' : 'Image de fin'}</b></span>
                <button
                  type="button"
                  className="btn ghost sm btn-xs-auto"
                  onClick={() =>
                    void handleCopy(
                      `${activeBeat.pairFrame.id}-B`,
                      english ? activeBeat.pairFrame.endFramePromptEn : activeBeat.pairFrame.endFramePromptFr,
                    )
                  }
                >
                  {copiedKey === `${activeBeat.pairFrame.id}-B` ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === `${activeBeat.pairFrame.id}-B` ? (english ? 'Copied' : 'Copié') : english ? 'Copy B' : 'Copier B'}
                </button>
              </div>
              <p className="tiny muted mt-4 sb3d-prompt-text">
                {english ? activeBeat.pairFrame.endFramePromptEn : activeBeat.pairFrame.endFramePromptFr}
              </p>
            </div>
          </div>
          <p className="tiny muted">
            {english
              ? 'Tip: click any shot card above to switch keyframe pair PF-01 through PF-08, or click Copy full dossier to grab all 8 pairs at once.'
              : 'Astuce : cliquez sur un plan ci-dessus pour afficher son couple PF-01 à PF-08, ou cliquez sur « Tout copier » pour récupérer tout le dossier.'}
          </p>
        </div>
      )}
    </div>
  );
}
