import * as THREE from 'three';
import { PRESETS, type WrapperMapping, type WrapperPreset } from './presets.ts';
import type { BreakEvent, Solver2D } from './solver2d.ts';
import type { GiftSpec, ItemSpec, Palette, WrapperSpec } from './generator.ts';
import { getMemeTexture } from './memeTextures.ts';
import { ParticleSystem } from './effects.ts';

const BOX_Y = -0.05;
const FILM_Z = 0.0005;
const FILM_MIN_Z = 0.0002;
const UNDERLAYER_Z = -0.01;
const LID_Z = -0.004;
const LID_LIFT = 0.06;
const INNER_INSET = 0.018;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(value: number): number {
  const t = 1 - clamp01(value);
  return 1 - t * t * t;
}

function easeInOutCubic(value: number): number {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (!material) return;
    if (Array.isArray(material)) {
      for (const item of material) item.dispose();
    } else {
      material.dispose();
    }
  });
}

function createStudioEnvironment(): THREE.Scene {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x8d8780);

  const addPanel = (
    color: number,
    intensity: number,
    position: [number, number, number],
    size: [number, number],
    target: [number, number, number] = [0, 0, 0],
  ): void => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.lookAt(target[0], target[1], target[2]);
    env.add(mesh);
  };

  addPanel(0xfff5e6, 1.5, [0, 3.6, -5.0], [8.0, 3.0]);
  addPanel(0xffffff, 3.2, [0, 4.6, -4.4], [6.4, 0.55]);
  addPanel(0xbfd7ff, 1.6, [-2.9, 2.7, -4.7], [2.2, 0.5]);
  addPanel(0xffcfe0, 1.7, [2.9, 2.5, -4.7], [2.2, 0.5]);
  addPanel(0x2f3033, 1.0, [0, 5.05, -4.6], [7.4, 0.5]);
  addPanel(0x3a3835, 1.0, [-4.6, 1.6, -4.6], [1.0, 4.4]);
  addPanel(0x3a3835, 1.0, [4.6, 1.6, -4.6], [1.0, 4.4]);
  addPanel(0xf3efe8, 1.0, [0, 0.6, 6.5], [8.5, 5.0]);
  addPanel(0xffffff, 2.4, [0, 2.7, 5.8], [4.2, 0.55]);
  addPanel(0xc9d8ef, 1.3, [-2.2, 1.0, 6.2], [1.4, 0.45]);
  addPanel(0xf3d7dd, 1.3, [2.2, 0.9, 6.2], [1.4, 0.45]);
  addPanel(0xede9e2, 1.2, [-6, 1.6, 1.5], [2.8, 4.5]);
  addPanel(0xede9e2, 1.2, [6, 1.6, 1.0], [2.8, 4.5]);
  addPanel(0x3d3b38, 1.0, [-4.8, 4.2, 2.6], [2.4, 0.8]);
  addPanel(0x3d3b38, 1.0, [4.8, 4.2, 2.6], [2.4, 0.8]);
  addPanel(0xd9d2c8, 0.9, [0, -3.4, 3.6], [8.0, 4.0]);
  addPanel(0xffffff, 2.8, [0, 6.0, -2.6], [7.5, 1.1]);
  addPanel(0x232428, 0.8, [0, 5.8, -0.4], [7.5, 1.0]);
  addPanel(0xfff2e0, 2.2, [0, 5.9, 1.8], [7.5, 0.9]);
  addPanel(0x2b2c30, 0.8, [0, 5.7, 3.8], [7.5, 1.1]);
  return env;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  const pad = 40;
  ctx.save();
  ctx.shadowColor = 'rgba(58, 47, 37, 0.26)';
  ctx.shadowBlur = 44;
  ctx.fillStyle = 'rgba(58, 47, 37, 0.26)';
  roundedRectPath(ctx, pad, pad, size - pad * 2, size - pad * 2, 26);
  ctx.fill();
  ctx.shadowBlur = 14;
  ctx.fillStyle = 'rgba(52, 41, 32, 0.16)';
  ctx.fill();
  ctx.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const CONTACT_SHADOW_PAD = 0.6875;

interface SurfaceTextures {
  paperMap: THREE.CanvasTexture;
  paperBump: THREE.CanvasTexture;
  paperRough: THREE.CanvasTexture;
  satinMap: THREE.CanvasTexture;
  satinBump: THREE.CanvasTexture;
  satinRough: THREE.CanvasTexture;
  foilMap: THREE.CanvasTexture;
  foilBump: THREE.CanvasTexture;
  foilRough: THREE.CanvasTexture;
}

function hash2(x: number, y: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function makeGrayTexture(
  size: number,
  sampler: (u: number, v: number) => number,
  colorSpace?: THREE.ColorSpace,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = Math.max(0, Math.min(1, sampler(x / (size - 1), y / (size - 1))));
      const gray = Math.round(value * 255);
      const offset = (y * size + x) * 4;
      image.data[offset] = gray;
      image.data[offset + 1] = gray;
      image.data[offset + 2] = gray;
      image.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  if (colorSpace) texture.colorSpace = colorSpace;
  return texture;
}

function createSurfaceTextures(): SurfaceTextures {
  const size = 256;
  const srgb = THREE.SRGBColorSpace;
  const ridged = (u: number, v: number, fu: number, fv: number, octaves = 4): number => {
    const value = fbm(u * fu + 2.3, v * fv - 1.7, octaves);
    return 1 - Math.abs(value * 2 - 1);
  };
  const satinRib = (u: number, v: number): number => (
    0.5 + 0.5 * Math.sin((v * 46 + Math.sin(u * 8) * 1.3 + u * 5) * Math.PI * 2)
  );

  return {
    paperMap: makeGrayTexture(size, (u, v) => (
      0.88 + 0.1 * (fbm(u * 22, v * 26, 3) * 0.6 + fbm(u * 58, v * 16, 2) * 0.4)
    ), srgb),
    paperBump: makeGrayTexture(size, (u, v) => (
      0.5 + 0.42 * (fbm(u * 26, v * 30, 4) - 0.5) + 0.22 * (fbm(u * 70, v * 18, 2) - 0.5)
    )),
    paperRough: makeGrayTexture(size, (u, v) => 0.87 + 0.09 * fbm(u * 28, v * 28, 3)),
    satinMap: makeGrayTexture(size, (u, v) => (
      0.86 + 0.1 * satinRib(u, v) + 0.06 * (fbm(u * 16, v * 16, 3) - 0.5)
    ), srgb),
    satinBump: makeGrayTexture(size, (u, v) => (
      0.5 + 0.3 * (satinRib(u, v) - 0.5) + 0.16 * (fbm(u * 20, v * 20, 3) - 0.5)
    )),
    satinRough: makeGrayTexture(size, (u, v) => (
      0.2 + 0.18 * satinRib(u, v) + 0.06 * fbm(u * 18, v * 18, 3)
    )),
    foilMap: makeGrayTexture(size, (u, v) => (
      0.86 + 0.14 * (0.5 * ridged(u, v, 18, 14, 4) + 0.5 * fbm(u * 42, v * 42, 2))
    ), srgb),
    foilBump: makeGrayTexture(size, (u, v) => (
      0.3 + 0.44 * ridged(u, v, 18, 15, 4) + 0.18 * (fbm(u * 44, v * 44, 2) - 0.5)
    )),
    foilRough: makeGrayTexture(size, (u, v) => (
      0.05 + 0.2 * ridged(u, v, 20, 17, 4) + 0.04 * fbm(u * 46, v * 46, 2)
    )),
  };
}

function roundedBoxGeometry(width: number, height: number, depth: number, radius = 0.04): THREE.BufferGeometry {
  const r = Math.min(radius, width / 2, height / 2);
  const x = -width / 2;
  const y = -height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  shape.closePath();
  const bevel = Math.min(depth * 0.18, 0.015);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.004, depth - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geometry.translate(0, 0, -depth / 2 + bevel);
  geometry.computeVertexNormals();
  return geometry;
}

function createScreenTexture(base: number, accent: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  const baseColor = new THREE.Color(base);
  const accentColor = new THREE.Color(accent);
  const gradient = ctx.createLinearGradient(0, 0, 128, 256);
  gradient.addColorStop(0, `#${baseColor.clone().lerp(new THREE.Color(0xffffff), 0.32).getHexString()}`);
  gradient.addColorStop(0.55, `#${baseColor.getHexString()}`);
  gradient.addColorStop(1, `#${accentColor.clone().lerp(new THREE.Color(0x1c2130), 0.25).getHexString()}`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 256);
  const glow = ctx.createRadialGradient(86, 54, 2, 86, 54, 96);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export interface PbrDebugInfo {
  preset: string;
  kind: string;
  lowTier: boolean;
  metalness: number;
  roughness: number;
  roughnessMap: boolean;
  roughnessRange: string;
  envMap: boolean;
  envMapIntensity: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenRoughness: number;
  bumpScale: number;
  bumpMap: boolean;
  colorMap: boolean;
}

type WallMode = 'idle' | 'dragging' | 'returning' | 'opening';

export class GameView {
  readonly renderer: THREE.WebGLRenderer;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly envMap: THREE.Texture;
  private readonly surface: SurfaceTextures;
  private readonly particles = new ParticleSystem();
  private readonly raycaster = new THREE.Raycaster();
  private readonly sheetPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -FILM_Z);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly planePoint = new THREE.Vector3();
  private readonly cameraDir = new THREE.Vector3(0, 0.64, 0.77).normalize();
  private readonly cameraFocus = new THREE.Vector3(0, -0.28, 0.05);
  private readonly desiredFocus = new THREE.Vector3(0, -0.28, 0.05);
  private cameraDistance = 6;
  private desiredDistance = 6;
  private readonly stage = new THREE.Group();
  private readonly stageInverse = new THREE.Matrix4();
  private readonly worldPoint = new THREE.Vector3();

  private lowTier = false;
  private gift: GiftSpec | null = null;
  private boxRoot: THREE.Group | null = null;
  private itemGroup: THREE.Group | null = null;
  private itemTilt: THREE.Group | null = null;
  private itemIsPainting = false;
  private frontPanel: THREE.Mesh | null = null;
  private frontPanelMaterial: THREE.MeshStandardMaterial | null = null;
  private underlayerMesh: THREE.Mesh | null = null;
  private underlayerMaterial: THREE.MeshStandardMaterial | null = null;
  private boxWallMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly boxBaseColor = new THREE.Color(0xf1efea);
  private boxUnwrapPending = false;
  private boxUnwrapActive = false;
  private boxUnwrapDelay = 0;
  private boxUnwrapTime = 0;
  private readonly boxFromColor = new THREE.Color();
  private boxFromMetalness = 0;
  private boxFromRoughness = 0;
  private boxFromEnv = 0;
  private boxFromClearcoat = 0;
  private boxFromClearcoatRoughness = 0;
  private boxFromSheen = 0;
  private boxFromSheenRoughness = 0;
  private pbrDebug: PbrDebugInfo | null = null;
  private readonly itemStartLocal = new THREE.Vector3();
  private readonly itemEndLocal = new THREE.Vector3();
  private itemStartScale = 0.72;
  private itemEndScale = 1.05;
  private readonly revealFitPoints: Array<[number, number, number]> = [];
  private readonly itemTextures: THREE.Texture[] = [];
  private readonly contactShadow: THREE.Mesh;
  private readonly contactShadowMap: THREE.CanvasTexture;
  private wallMode: WallMode = 'idle';
  private wallT = 0;
  private readonly wallOffset = new THREE.Vector2();
  private readonly wallFrom = new THREE.Vector2();
  private readonly wallTarget = new THREE.Vector2();

  private wrapperMesh: THREE.Mesh | null = null;
  private wrapperGeometry: THREE.BufferGeometry | null = null;
  private wrapperMaterial: THREE.MeshStandardMaterial | null = null;
  private wrapperMapping: WrapperMapping | null = null;
  private wrapperPalette: Palette | null = null;
  private wrapperSolver: Solver2D | null = null;
  private wrapperIndexVersion = -1;
  private wrapperFadeActive = false;
  private wrapperFadeTime = 0;
  private wrapperFadeDuration = 0.25;

  private revealActive = false;
  private revealTime = 0;
  private snapFlash = 0;
  private kickTime = 1;
  private kickAmp = 0;
  private kickAngle = 0;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.5, 60);
    this.stage.rotation.x = -Math.PI / 2;
    this.stage.updateMatrixWorld(true);
    this.stageInverse.copy(this.stage.matrixWorld).invert();
    this.scene.add(this.stage);

    const hemi = new THREE.HemisphereLight(0xfff4e6, 0x9c9184, 0.75);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff3e2, 1.9);
    key.position.set(-2.6, 5.6, 5.8);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xd6e4ff, 0.5);
    fill.position.set(5, 2.5, 5);
    this.scene.add(fill);

    const glint = new THREE.DirectionalLight(0xffffff, 0.9);
    glint.position.set(2.4, 5.2, 3.2);
    this.scene.add(glint);

    const rim = new THREE.DirectionalLight(0xffd3e6, 0.6);
    rim.position.set(2, 3.5, -5);
    this.scene.add(rim);

    this.contactShadowMap = createContactShadowTexture();
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowMap,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.visible = false;
    this.scene.add(this.contactShadow);

    this.surface = createSurfaceTextures();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = createStudioEnvironment();
    const envTarget = pmrem.fromScene(envScene, 0.03);
    this.envMap = envTarget.texture;
    envScene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | undefined;
      if (material) material.dispose();
    });
    pmrem.dispose();

    this.scene.add(this.particles.mesh);
    this.resize(true);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getPbrDebugInfo(): PbrDebugInfo | null {
    return this.pbrDebug;
  }

  setQuality(low: boolean): void {
    this.lowTier = low;
    const ratio = low ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  resize(instant = false): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setSize(width, height, false);
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.updateCameraFit(instant);
  }

  setGift(gift: GiftSpec): void {
    this.clearUnderlayer();
    this.disposeWrapper();
    this.clearBox();
    this.particles.clear();
    this.revealActive = false;
    this.revealTime = 0;
    this.snapFlash = 0;
    this.gift = gift;
    this.buildBox(gift);
    this.updateCameraFit(true);
  }

  setWrapper(spec: WrapperSpec, solver: Solver2D): void {
    this.disposeWrapper();

    const preset = PRESETS[spec.presetId];
    const palette = spec.palette;
    const nodeCount = solver.nodeCount;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(nodeCount * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      'normal',
      new THREE.BufferAttribute(new Float32Array(nodeCount * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(nodeCount * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    const uvs = new Float32Array(nodeCount * 2);
    for (let i = 0; i < nodeCount; i++) {
      const col = i % solver.cols;
      const row = Math.floor(i / solver.cols);
      uvs[i * 2] = col / (solver.cols - 1);
      uvs[i * 2 + 1] = 1 - row / (solver.rows - 1);
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(solver.visibleTriangleIndices());

    const material = this.createCoverMaterial(preset, palette, {
      transparent: true,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const physical = material instanceof THREE.MeshPhysicalMaterial ? material : null;
    this.pbrDebug = {
      preset: spec.presetId,
      kind: preset.look.kind,
      lowTier: this.lowTier,
      metalness: material.metalness,
      roughness: material.roughness,
      roughnessMap: Boolean(material.roughnessMap),
      roughnessRange: preset.look.kind === 'satin' ? '0.24-0.45' : preset.look.kind === 'foil' ? '0.04-0.18' : '0.86-0.96',
      envMap: Boolean(material.envMap),
      envMapIntensity: material.envMapIntensity,
      clearcoat: physical ? physical.clearcoat : 0,
      clearcoatRoughness: physical ? physical.clearcoatRoughness : 0,
      sheen: physical ? physical.sheen : 0,
      sheenRoughness: physical ? physical.sheenRoughness : 0,
      bumpScale: material.bumpScale,
      bumpMap: Boolean(material.bumpMap),
      colorMap: Boolean(material.map),
    };
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 3;
    this.stage.add(mesh);

    this.wrapperMesh = mesh;
    this.wrapperGeometry = geometry;
    this.wrapperMaterial = material;
    this.wrapperMapping = preset.mapping;
    this.wrapperPalette = palette;
    this.wrapperSolver = solver;
    this.wrapperIndexVersion = solver.geometryVersion;
    this.wrapperFadeActive = false;
    this.wrapperFadeTime = 0;

    this.syncWrapper();
  }

  fadeWrapper(duration: number): void {
    if (!this.wrapperMesh) return;
    this.wrapperFadeActive = true;
    this.wrapperFadeTime = 0;
    this.wrapperFadeDuration = Math.max(0.02, duration);
  }

  setWallDrag(dx: number, dy: number): void {
    if (!this.frontPanel) return;
    if (this.wallMode === 'opening' || this.wallMode === 'returning') return;
    this.wallMode = 'dragging';
    this.wallOffset.set(dx, dy);
    this.frontPanel.position.set(dx, dy, LID_Z + LID_LIFT);
  }

  returnWall(): void {
    if (this.wallMode !== 'dragging') return;
    this.wallMode = 'returning';
    this.wallFrom.copy(this.wallOffset);
    this.wallT = 0;
  }

  openWall(dx: number, dy: number): void {
    if (!this.frontPanel || this.wallMode === 'opening') return;
    this.wallMode = 'opening';
    this.wallT = 0;
    this.wallFrom.copy(this.wallOffset);
    const length = Math.hypot(dx, dy);
    let ux = 1;
    let uy = 0;
    if (length > 1e-4) {
      ux = dx / length;
      uy = dy / length;
    }
    this.wallTarget.set(ux * 3.9, uy * 3.9);

    this.revealActive = true;
    this.revealTime = 0;
    if (this.gift) {
      const colors = [...this.gift.palette.confetti, this.gift.palette.accent, this.gift.palette.item];
      const origin = this.worldPoint.set(0, BOX_Y, 0.55).applyMatrix4(this.stage.matrixWorld);
      this.particles.spawnConfetti(origin.x, origin.y, origin.z, colors, this.lowTier ? 18 : 32);
    }
    this.kick(0.9);
  }

  triggerSnap(events: BreakEvent[]): void {
    if (events.length === 0) return;
    const color = this.wrapperPalette?.wrap ?? 0xffffff;
    const sample = events.slice(0, 4);
    const solver = this.wrapperSolver;
    const grabNode = solver && solver.grabIndex !== null ? solver.nodes[solver.grabIndex] : null;

    for (const event of sample) {
      const mapped = this.mapSheetPoint(event.x, event.y, 0);
      const world = this.worldPoint.set(mapped.x, mapped.y, mapped.z + 0.02).applyMatrix4(this.stage.matrixWorld);
      let dirX = Math.cos(Math.random() * Math.PI * 2);
      let dirY = Math.sin(Math.random() * Math.PI * 2);
      if (grabNode) {
        const dx = event.x - grabNode.x;
        const dy = event.y - grabNode.y;
        const len = Math.hypot(dx, dy);
        if (len > 0.04) {
          dirX = dx / len;
          dirY = dy / len;
        }
      }
      this.particles.spawnScraps(world.x, world.y, world.z, color, 2, dirX, dirY);
    }

    this.kick(Math.min(1, events.length / 3));
    this.snapFlash = Math.max(this.snapFlash, 0.55 + Math.min(0.4, events.length * 0.08));
  }

  update(dt: number): void {
    this.kickTime += dt;
    this.particles.update(dt);

    if (this.snapFlash > 0) {
      this.snapFlash = Math.max(0, this.snapFlash - dt * 4.5);
      if (this.wrapperMaterial) {
        this.wrapperMaterial.emissiveIntensity = this.snapFlash * 0.5;
      }
    }

    this.updateWrapperFade(dt);
    this.updateBoxUnwrap(dt);
    this.syncWrapper();
    this.updateWall(dt);
    this.updateItemReveal(dt);
    const blend = 1 - Math.exp(-dt * 10);
    this.cameraFocus.lerp(this.desiredFocus, blend);
    this.cameraDistance += (this.desiredDistance - this.cameraDistance) * blend;
    this.applyCamera();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  screenToSheet(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.raycaster.ray.applyMatrix4(this.stageInverse);
    const hit = this.raycaster.ray.intersectPlane(this.sheetPlane, this.planePoint);
    if (!hit) return null;
    return { x: this.planePoint.x, y: this.planePoint.y - BOX_Y };
  }

  private updateCameraFit(instant: boolean): void {
    const box = this.gift?.box ?? { width: 2.05, height: 1.55, depth: 0.55 };
    const halfWidth = box.width / 2;
    const halfHeight = box.height / 2;
    const focusX = 0;
    const focusY = BOX_Y - box.depth / 2 + 0.16;
    const focusZ = -0.02;
    const aspect = Math.max(0.2, this.camera.aspect);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * aspect;
    const marginX = 0.8;
    const marginY = 0.68;
    const dir = this.cameraDir;
    const upY = dir.z;
    const upZ = -dir.y;
    let distance = 1.2;

    const consider = (x: number, y: number, z: number): void => {
      const qx = x - focusX;
      const qy = y - focusY;
      const qz = z - focusZ;
      const along = qx * dir.x + qy * dir.y + qz * dir.z;
      const right = Math.abs(qx);
      const up = Math.abs(qy * upY + qz * upZ);
      distance = Math.max(
        distance,
        along + right / (tanH * marginX),
        along + up / (tanV * marginY),
      );
    };

    for (const x of [-halfWidth, halfWidth]) {
      for (const y of [BOX_Y - box.depth, BOX_Y]) {
        for (const z of [-halfHeight, halfHeight]) consider(x, y, z);
      }
    }
    for (const [x, y, z] of this.revealFitPoints) consider(x, y, z);

    this.desiredFocus.set(focusX, focusY, focusZ);
    this.desiredDistance = distance * 1.02;
    if (instant) {
      this.cameraFocus.copy(this.desiredFocus);
      this.cameraDistance = this.desiredDistance;
      this.applyCamera();
    }
  }

  private applyCamera(): void {
    this.camera.position.copy(this.cameraFocus).addScaledVector(this.cameraDir, this.cameraDistance);
    if (this.kickTime < 0.35) {
      const envelope = Math.exp(-this.kickTime * 17);
      const amplitude = this.kickAmp * envelope;
      this.camera.position.x += Math.cos(this.kickAngle) * amplitude * Math.sin(this.kickTime * 70) * 0.6;
      this.camera.position.y += Math.sin(this.kickAngle) * amplitude * Math.sin(this.kickTime * 58) * 0.6;
    }
    this.camera.lookAt(this.cameraFocus);
  }

  private kick(strength: number): void {
    this.kickTime = 0;
    this.kickAmp = 0.016 + clamp01(strength) * 0.05;
    this.kickAngle = Math.random() * Math.PI * 2;
  }

  private updateWrapperFade(dt: number): void {
    if (!this.wrapperFadeActive || !this.wrapperMaterial || !this.wrapperMesh) return;
    this.wrapperFadeTime += dt;
    const t = clamp01(this.wrapperFadeTime / this.wrapperFadeDuration);
    this.wrapperMaterial.opacity = 1 - t * t;
    if (t >= 1) {
      this.wrapperMesh.visible = false;
      this.wrapperFadeActive = false;
      this.wrapperMaterial.opacity = 0;
    }
  }

  private updateWall(dt: number): void {
    if (!this.frontPanel) return;

    if (this.wallMode === 'returning') {
      this.wallT += dt;
      const k = easeOutCubic(this.wallT / 0.18);
      const x = lerp(this.wallFrom.x, 0, k);
      const y = lerp(this.wallFrom.y, 0, k);
      const z = lerp(LID_Z + LID_LIFT, LID_Z, k);
      this.wallOffset.set(x, y);
      this.frontPanel.position.set(x, y, z);
      if (k >= 1) {
        this.wallMode = 'idle';
        this.wallOffset.set(0, 0);
      }
      return;
    }

    if (this.wallMode === 'opening') {
      this.wallT += dt;
      const raw = clamp01(this.wallT / 0.4);
      const k = raw * raw;
      const x = lerp(this.wallFrom.x, this.wallTarget.x, k);
      const y = lerp(this.wallFrom.y, this.wallTarget.y, k);
      this.wallOffset.set(x, y);
      this.frontPanel.position.set(x, y, LID_Z + LID_LIFT);
      if (this.frontPanelMaterial) {
        this.frontPanelMaterial.opacity = 1 - clamp01((raw - 0.55) / 0.45);
      }
      if (raw >= 1) {
        this.frontPanel.visible = false;
        this.wallMode = 'idle';
      }
    }
  }

  private updateItemReveal(dt: number): void {
    if (!this.revealActive || !this.itemGroup) return;
    this.revealTime += dt;
    const t = this.revealTime;
    const move = easeOutCubic(t / 0.72);
    this.itemGroup.position.lerpVectors(this.itemStartLocal, this.itemEndLocal, move);
    const scale = lerp(this.itemStartScale, this.itemEndScale, move);
    this.itemGroup.scale.setScalar(scale);
    if (this.itemIsPainting && this.itemTilt) {
      // Let the painting float out lying flat first, then raise it to face the player.
      const stand = easeInOutCubic((t - 0.14) / 0.6);
      this.itemTilt.rotation.x = (Math.PI / 2) * stand;
      const settle = Math.max(0, t - 0.74);
      const damping = Math.exp(-settle * 5.5);
      this.itemGroup.rotation.z = Math.sin(settle * 7.5) * damping * 0.07;
      return;
    }
    const settle = t - 0.42;
    if (settle > 0) {
      const damping = Math.exp(-settle * 5.5);
      this.itemGroup.rotation.z = Math.sin(settle * 9.5) * 0.2 * damping;
      this.itemGroup.rotation.x = Math.sin(settle * 7.2 + 0.6) * 0.035 * damping;
    }
  }

  setUnderlayer(spec: WrapperSpec | null): void {
    this.clearUnderlayer();
    if (!spec || !this.gift) return;
    const preset = PRESETS[spec.presetId];
    const material = this.createCoverMaterial(preset, spec.palette, {
      transparent: false,
      vertexColors: false,
      side: THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(this.gift.box.width, this.gift.box.height),
      material,
    );
    mesh.position.set(0, BOX_Y, UNDERLAYER_Z);
    mesh.receiveShadow = true;
    this.stage.add(mesh);
    this.underlayerMesh = mesh;
    this.underlayerMaterial = material;
  }

  private clearUnderlayer(): void {
    if (this.underlayerMesh) {
      this.stage.remove(this.underlayerMesh);
      this.underlayerMesh.geometry.dispose();
    }
    if (this.underlayerMaterial) {
      this.underlayerMaterial.dispose();
    }
    this.underlayerMesh = null;
    this.underlayerMaterial = null;
  }

  unwrapBox(delay = 0): void {
    if (!this.boxWallMaterial) return;
    this.boxUnwrapPending = true;
    this.boxUnwrapActive = false;
    this.boxUnwrapDelay = Math.max(0, delay);
    this.boxUnwrapTime = 0;
    if (this.boxUnwrapDelay === 0) this.beginBoxUnwrap();
  }

  private beginBoxUnwrap(): void {
    this.boxUnwrapPending = false;
    const material = this.boxWallMaterial;
    if (!material) return;
    this.boxFromColor.copy(material.color);
    this.boxFromMetalness = material.metalness;
    this.boxFromRoughness = material.roughness;
    this.boxFromEnv = material.envMapIntensity;
    if (material instanceof THREE.MeshPhysicalMaterial) {
      this.boxFromClearcoat = material.clearcoat;
      this.boxFromClearcoatRoughness = material.clearcoatRoughness;
      this.boxFromSheen = material.sheen;
      this.boxFromSheenRoughness = material.sheenRoughness;
    } else {
      this.boxFromClearcoat = 0;
      this.boxFromClearcoatRoughness = 0.5;
      this.boxFromSheen = 0;
      this.boxFromSheenRoughness = 0.5;
    }
    material.map = null;
    material.bumpMap = null;
    material.roughnessMap = null;
    material.bumpScale = 0;
    material.needsUpdate = true;
    this.boxUnwrapTime = 0;
    this.boxUnwrapActive = true;
  }

  private updateBoxUnwrap(dt: number): void {
    if (this.boxUnwrapPending) {
      this.boxUnwrapDelay -= dt;
      if (this.boxUnwrapDelay <= 0) this.beginBoxUnwrap();
    }
    if (!this.boxUnwrapActive) return;
    const material = this.boxWallMaterial;
    if (!material) {
      this.boxUnwrapActive = false;
      return;
    }
    this.boxUnwrapTime += dt;
    const t = Math.min(1, this.boxUnwrapTime / 0.36);
    const k = t * t * (3 - 2 * t);
    material.color.copy(this.boxFromColor).lerp(this.boxBaseColor, k);
    material.metalness = lerp(this.boxFromMetalness, 0.04, k);
    material.roughness = lerp(this.boxFromRoughness, 0.62, k);
    material.envMapIntensity = lerp(this.boxFromEnv, 0, k);
    if (material instanceof THREE.MeshPhysicalMaterial) {
      material.clearcoat = lerp(this.boxFromClearcoat, 0, k);
      material.clearcoatRoughness = lerp(this.boxFromClearcoatRoughness, 0.5, k);
      material.sheen = lerp(this.boxFromSheen, 0, k);
      material.sheenRoughness = lerp(this.boxFromSheenRoughness, 0.5, k);
    }
    if (t >= 1) {
      material.color.copy(this.boxBaseColor);
      material.metalness = 0.04;
      material.roughness = 0.62;
      material.envMapIntensity = 0;
      if (material instanceof THREE.MeshPhysicalMaterial) {
        material.clearcoat = 0;
        material.clearcoatRoughness = 0.5;
        material.sheen = 0;
        material.sheenRoughness = 0.5;
      }
      this.boxUnwrapActive = false;
    }
  }

  private buildBox(gift: GiftSpec): void {
    const palette = gift.palette;
    const box = gift.box;
    const outerSpec = gift.layers[0];
    const preset = PRESETS[outerSpec.presetId];

    const root = new THREE.Group();
    root.position.set(0, BOX_Y, 0);

    const coverMat = this.createCoverMaterial(preset, palette, {
      transparent: false,
      vertexColors: false,
      side: THREE.FrontSide,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: palette.boxInner,
      roughness: 0.92,
      metalness: 0,
      side: THREE.FrontSide,
    });
    this.boxBaseColor.setHex(gift.boxColor);
    const frontMat = new THREE.MeshStandardMaterial({
      color: gift.boxColor,
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 1,
    });

    const addPlane = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      cast = true,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, 0);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      root.add(mesh);
      return mesh;
    };

    const w = box.width;
    const h = box.height;
    const d = box.depth;
    const e = INNER_INSET;

    addPlane(new THREE.PlaneGeometry(w, d), coverMat, 0, h / 2, -d / 2, -Math.PI / 2, 0);
    addPlane(new THREE.PlaneGeometry(w, d), coverMat, 0, -h / 2, -d / 2, Math.PI / 2, 0);
    addPlane(new THREE.PlaneGeometry(d, h), coverMat, -w / 2, 0, -d / 2, 0, -Math.PI / 2);
    addPlane(new THREE.PlaneGeometry(d, h), coverMat, w / 2, 0, -d / 2, 0, Math.PI / 2);
    addPlane(new THREE.PlaneGeometry(w, h), coverMat, 0, 0, -d, 0, Math.PI);

    addPlane(new THREE.PlaneGeometry(w - 2 * e, h - 2 * e), innerMat, 0, 0, -d + e, 0, 0, false);
    addPlane(new THREE.PlaneGeometry(w - 2 * e, d - 2 * e), innerMat, 0, h / 2 - e, -d / 2, Math.PI / 2, 0, false);
    addPlane(new THREE.PlaneGeometry(w - 2 * e, d - 2 * e), innerMat, 0, -h / 2 + e, -d / 2, -Math.PI / 2, 0, false);
    addPlane(new THREE.PlaneGeometry(d - 2 * e, h - 2 * e), innerMat, -w / 2 + e, 0, -d / 2, 0, Math.PI / 2, false);
    addPlane(new THREE.PlaneGeometry(d - 2 * e, h - 2 * e), innerMat, w / 2 - e, 0, -d / 2, 0, -Math.PI / 2, false);

    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), frontMat);
    panel.position.set(0, 0, LID_Z);
    panel.castShadow = true;
    panel.receiveShadow = true;
    root.add(panel);

    const item = this.buildItem(gift.item, palette);
    item.updateMatrixWorld(true);
    const itemBounds = new THREE.Box3().setFromObject(item);
    const itemSize = itemBounds.getSize(new THREE.Vector3());
    const itemCenter = itemBounds.getCenter(new THREE.Vector3());
    item.position.sub(itemCenter);
    const fitX = (w - 2 * e - 0.04) / Math.max(0.001, itemSize.x);
    const fitDepth = (h - 2 * e - 0.04) / Math.max(0.001, itemSize.z);
    const fitY = (d - 2 * e - 0.03) / Math.max(0.001, itemSize.y);
    this.itemStartScale = Math.max(0.2, Math.min(1, fitX, fitDepth, fitY) * 0.95);
    this.itemEndScale = Math.min(1.55, Math.max(0.95, this.itemStartScale * 1.35));
    const isPainting = gift.item.kind === 'painting';
    if (isPainting) {
      // Paintings start lying flat on the bottom of the box and stand up on reveal.
      this.itemStartLocal.set(0, 0, -d + 0.065);
    } else {
      this.itemStartLocal.set(0, -h / 2 + e + 0.32, -d / 2);
    }
    this.itemEndLocal.set(0, 0.14, 0.62);
    this.revealFitPoints.length = 0;
    const end = this.itemEndScale;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          if (isPainting) {
            this.revealFitPoints.push([
              (sx * itemSize.x * end) / 2,
              BOX_Y + this.itemEndLocal.z + (sz * itemSize.z * end) / 2,
              -this.itemEndLocal.y - (sy * itemSize.y * end) / 2,
            ]);
          } else {
            this.revealFitPoints.push([
              (sx * itemSize.x * end) / 2,
              BOX_Y + this.itemEndLocal.z + (sy * itemSize.y * end) / 2,
              -this.itemEndLocal.y + (sz * itemSize.z * end) / 2,
            ]);
          }
        }
      }
    }
    const itemTilt = new THREE.Group();
    itemTilt.rotation.x = isPainting ? 0 : Math.PI / 2;
    itemTilt.add(item);
    const itemMount = new THREE.Group();
    itemMount.position.copy(this.itemStartLocal);
    itemMount.scale.setScalar(this.itemStartScale);
    itemMount.add(itemTilt);
    root.add(itemMount);

    this.boxRoot = root;
    this.itemGroup = itemMount;
    this.itemTilt = itemTilt;
    this.itemIsPainting = isPainting;
    this.frontPanel = panel;
    this.frontPanelMaterial = frontMat;
    this.boxWallMaterial = coverMat;
    this.boxUnwrapPending = false;
    this.boxUnwrapActive = false;
    this.boxUnwrapDelay = 0;
    this.boxUnwrapTime = 0;
    this.wallMode = 'idle';
    this.wallT = 0;
    this.wallOffset.set(0, 0);
    this.stage.add(root);

    this.contactShadow.visible = true;
    this.contactShadow.position.set(0.02, BOX_Y - d - 0.03, 0.03);
    this.contactShadow.scale.set(
      (w + 0.32) / CONTACT_SHADOW_PAD,
      (h + 0.32) / CONTACT_SHADOW_PAD,
      1,
    );
  }

  private buildItem(spec: ItemSpec, palette: Palette): THREE.Group {
    const group = new THREE.Group();
    const add = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      x = 0,
      y = 0,
      z = 0,
      rx = 0,
      ry = 0,
      rz = 0,
    ): void => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      group.add(mesh);
    };

    const dark = new THREE.MeshStandardMaterial({
      color: 0x232931,
      roughness: 0.42,
      metalness: 0.55,
      envMap: this.envMap,
      envMapIntensity: 1.0,
    });
    const darker = new THREE.MeshStandardMaterial({
      color: 0x14171c,
      roughness: 0.36,
      metalness: 0.5,
      envMap: this.envMap,
      envMapIntensity: 0.9,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: 0xc9ced6,
      roughness: 0.22,
      metalness: 0.92,
      envMap: this.envMap,
      envMapIntensity: 1.35,
    });
    const body = new THREE.MeshStandardMaterial({
      color: palette.item,
      roughness: 0.38,
      metalness: 0.18,
      envMap: this.envMap,
      envMapIntensity: 0.85,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: palette.accent,
      roughness: 0.28,
      metalness: 0.7,
      envMap: this.envMap,
      envMapIntensity: 1.25,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x1c2c40,
      roughness: 0.06,
      metalness: 0.85,
      envMap: this.envMap,
      envMapIntensity: 1.8,
    });
    const silicone = new THREE.MeshPhysicalMaterial({
      color: palette.item,
      roughness: 0.42,
      metalness: 0,
      envMap: this.envMap,
      envMapIntensity: 0.55,
      clearcoat: 0.35,
      clearcoatRoughness: 0.45,
      sheen: 0.4,
      sheenRoughness: 0.5,
    });

    switch (spec.kind) {
      case 'gpu': {
        add(new THREE.BoxGeometry(1.5, 0.34, 0.085), dark);
        add(new THREE.BoxGeometry(1.44, 0.3, 0.02), darker, 0, 0, -0.05);
        add(new THREE.BoxGeometry(0.05, 0.37, 0.105), metal, -0.755, 0, 0);
        add(new THREE.BoxGeometry(0.03, 0.28, 0.03), metal, -0.735, 0, 0.04);
        add(new THREE.BoxGeometry(0.18, 0.03, 0.035), darker, 0.48, 0.19, 0);
        add(new THREE.BoxGeometry(0.12, 0.012, 0.012), accent, 0.48, 0.207, 0);
        for (const sx of [-0.36, 0.36]) {
          add(new THREE.CylinderGeometry(0.135, 0.135, 0.024, 28), darker, sx, 0.005, 0.045, Math.PI / 2);
          for (const angle of [0, Math.PI / 3, -Math.PI / 3]) {
            add(new THREE.BoxGeometry(0.215, 0.02, 0.008), accent, sx, 0.005, 0.052, 0, 0, angle);
          }
          add(new THREE.TorusGeometry(0.118, 0.013, 8, 28), accent, sx, 0.005, 0.06);
          add(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 16), accent, sx, 0.005, 0.065, Math.PI / 2);
        }
        break;
      }
      case 'cpu': {
        add(roundedBoxGeometry(0.5, 0.5, 0.032, 0.03), new THREE.MeshStandardMaterial({
          color: 0x1c3d33,
          roughness: 0.55,
          metalness: 0.25,
          envMap: this.envMap,
          envMapIntensity: 0.6,
        }));
        add(roundedBoxGeometry(0.28, 0.28, 0.03, 0.02), metal, 0, 0, 0.028);
        add(new THREE.BoxGeometry(0.05, 0.05, 0.008), accent, -0.1, -0.1, 0.05, 0, 0, Math.PI / 4);
        add(new THREE.BoxGeometry(0.36, 0.02, 0.008), accent, 0, 0.22, 0.02);
        add(new THREE.BoxGeometry(0.07, 0.012, 0.008), darker, -0.17, -0.215, 0.03);
        add(new THREE.BoxGeometry(0.012, 0.07, 0.008), darker, -0.215, -0.17, 0.03);
        break;
      }
      case 'smartphone': {
        const screenTexture = createScreenTexture(palette.item, palette.accent);
        this.itemTextures.push(screenTexture);
        const screen = new THREE.MeshStandardMaterial({
          map: screenTexture,
          emissiveMap: screenTexture,
          emissive: 0xffffff,
          emissiveIntensity: 0.32,
          roughness: 0.16,
          metalness: 0.05,
          envMap: this.envMap,
          envMapIntensity: 0.6,
        });
        add(roundedBoxGeometry(0.43, 0.83, 0.05, 0.07), dark);
        add(new THREE.PlaneGeometry(0.385, 0.765), screen, 0, 0, 0.0262);
        add(new THREE.CircleGeometry(0.016, 14), darker, 0, 0.345, 0.027);
        add(new THREE.BoxGeometry(0.012, 0.13, 0.024), accent, 0.224, 0.12, 0);
        break;
      }
      case 'headphones': {
        add(new THREE.TorusGeometry(0.3, 0.048, 12, 32, Math.PI), dark, 0, -0.02, 0);
        add(new THREE.TorusGeometry(0.27, 0.026, 8, 24, Math.PI), body, 0, -0.02, 0.03);
        for (const sx of [-0.3, 0.3]) {
          add(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 28), dark, sx, -0.17, 0.01, Math.PI / 2);
          add(new THREE.CylinderGeometry(0.142, 0.142, 0.03, 28), body, sx, -0.17, 0.075, Math.PI / 2);
          add(new THREE.TorusGeometry(0.122, 0.022, 10, 24), accent, sx, -0.17, 0.092);
          add(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 24), darker, sx, -0.17, 0.094, Math.PI / 2);
        }
        break;
      }
      case 'gamepad': {
        add(roundedBoxGeometry(0.62, 0.28, 0.14, 0.08), dark, 0, 0.04, 0);
        add(roundedBoxGeometry(0.2, 0.42, 0.13, 0.09), dark, -0.33, -0.05, 0, 0, 0, 0.3);
        add(roundedBoxGeometry(0.2, 0.42, 0.13, 0.09), dark, 0.33, -0.05, 0, 0, 0, -0.3);
        add(roundedBoxGeometry(0.2, 0.07, 0.1, 0.03), darker, -0.2, 0.195, 0);
        add(roundedBoxGeometry(0.2, 0.07, 0.1, 0.03), darker, 0.2, 0.195, 0);
        add(new THREE.BoxGeometry(0.13, 0.04, 0.03), accent, -0.22, 0.07, 0.078);
        add(new THREE.BoxGeometry(0.04, 0.13, 0.03), accent, -0.22, 0.07, 0.078);
        const buttons = [[0.18, 0.11], [0.26, 0.07], [0.18, 0.03], [0.1, 0.07]];
        for (const [px, py] of buttons) {
          add(new THREE.SphereGeometry(0.034, 14, 10), accent, px, py, 0.08);
        }
        add(new THREE.CylinderGeometry(0.052, 0.052, 0.035, 18), darker, -0.09, -0.01, 0.075, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.052, 0.052, 0.035, 18), darker, 0.09, -0.01, 0.075, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 18), accent, 0.09, -0.01, 0.098, Math.PI / 2);
        add(new THREE.BoxGeometry(0.07, 0.018, 0.03), darker, 0, 0.06, 0.078);
        add(new THREE.BoxGeometry(0.018, 0.07, 0.03), darker, -0.07, 0.06, 0.078);
        add(new THREE.BoxGeometry(0.018, 0.07, 0.03), darker, 0.07, 0.06, 0.078);
        break;
      }
      case 'camera': {
        add(roundedBoxGeometry(0.72, 0.46, 0.18, 0.05), dark);
        add(new THREE.BoxGeometry(0.3, 0.02, 0.185), metal, 0, 0.24, 0);
        add(roundedBoxGeometry(0.22, 0.1, 0.15, 0.03), dark, -0.16, 0.275, 0);
        add(new THREE.CylinderGeometry(0.04, 0.04, 0.045, 16), accent, 0.27, 0.265, 0.02);
        add(new THREE.CylinderGeometry(0.195, 0.2, 0.17, 32), darker, 0.04, 0, 0.15, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.18, 0.18, 0.035, 32), metal, 0.04, 0, 0.238, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 32), darker, 0.04, 0, 0.265, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.125, 0.125, 0.02, 32), glass, 0.04, 0, 0.278, Math.PI / 2);
        add(new THREE.BoxGeometry(0.11, 0.07, 0.05), accent, -0.24, 0.19, 0.08);
        add(roundedBoxGeometry(0.14, 0.3, 0.09, 0.04), dark, 0.35, -0.06, 0.045);
        add(new THREE.BoxGeometry(0.06, 0.02, 0.02), metal, -0.4, 0.14, 0);
        add(new THREE.BoxGeometry(0.06, 0.02, 0.02), metal, 0.4, 0.14, 0);
        break;
      }
      case 'rifle': {
        add(new THREE.BoxGeometry(0.62, 0.14, 0.08), dark, -0.06, 0.05, 0);
        add(new THREE.CylinderGeometry(0.024, 0.024, 0.62, 12), darker, 0.55, 0.06, 0, 0, 0, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.036, 0.036, 0.08, 12), accent, 0.9, 0.06, 0, 0, 0, Math.PI / 2);
        add(new THREE.BoxGeometry(0.34, 0.1, 0.08), accent, 0.32, 0.06, 0);
        add(new THREE.BoxGeometry(0.36, 0.16, 0.08), accent, -0.52, 0.02, 0, 0, 0, -0.1);
        add(new THREE.BoxGeometry(0.04, 0.2, 0.09), dark, -0.71, 0, 0);
        add(new THREE.BoxGeometry(0.09, 0.2, 0.07), dark, -0.1, -0.09, 0, 0, 0, -0.35);
        add(new THREE.BoxGeometry(0.11, 0.3, 0.065), dark, 0.03, -0.13, 0, 0, 0, 0.22);
        add(new THREE.BoxGeometry(0.16, 0.05, 0.05), metal, 0.06, 0.15, 0);
        add(new THREE.BoxGeometry(0.03, 0.07, 0.05), metal, 0.12, 0.19, 0);
        break;
      }
      case 'dildo': {
        add(new THREE.CylinderGeometry(0.11, 0.135, 0.56, 24), silicone, 0, 0.03, 0);
        add(new THREE.SphereGeometry(0.112, 24, 16), silicone, 0, 0.32, 0);
        add(new THREE.CylinderGeometry(0.175, 0.155, 0.17, 24), silicone, 0, -0.3, 0);
        add(new THREE.TorusGeometry(0.158, 0.02, 10, 28), accent, 0, -0.29, 0, Math.PI / 2);
        break;
      }
      case 'painting': {
        // A wooden collage frame with a cream mount and a 2x2 grid of meme photos.
        const outerW = 1.24;
        const outerH = 1.44;
        const depth = 0.1;
        const frameBar = 0.065;
        const lip = 0.013;
        const openW = outerW - 2 * frameBar - 2 * lip;
        const openH = outerH - 2 * frameBar - 2 * lip;
        const matMargin = 0.04;
        const photoGap = 0.036;
        const photoW = (openW - 2 * matMargin - photoGap) / 2;
        const photoH = (openH - 2 * matMargin - photoGap) / 2;

        const wood = new THREE.MeshStandardMaterial({
          color: 0x4a3120,
          roughness: 0.36,
          metalness: 0.12,
          envMap: this.envMap,
          envMapIntensity: 0.7,
        });
        const gilded = new THREE.MeshStandardMaterial({
          color: palette.accent,
          roughness: 0.26,
          metalness: 0.78,
          envMap: this.envMap,
          envMapIntensity: 1.3,
        });
        const mount = new THREE.MeshStandardMaterial({
          color: 0xf3eee3,
          roughness: 0.94,
          metalness: 0,
        });
        const backing = new THREE.MeshStandardMaterial({
          color: 0x2f2118,
          roughness: 0.72,
          metalness: 0.05,
        });

        add(new THREE.BoxGeometry(outerW, frameBar, depth), wood, 0, outerH / 2 - frameBar / 2, 0);
        add(new THREE.BoxGeometry(outerW, frameBar, depth), wood, 0, -outerH / 2 + frameBar / 2, 0);
        add(new THREE.BoxGeometry(frameBar, outerH - 2 * frameBar, depth), wood, -outerW / 2 + frameBar / 2, 0, 0);
        add(new THREE.BoxGeometry(frameBar, outerH - 2 * frameBar, depth), wood, outerW / 2 - frameBar / 2, 0, 0);

        const lipX = outerW / 2 - frameBar - lip / 2;
        const lipY = outerH / 2 - frameBar - lip / 2;
        const lipZ = 0.004;
        const lipDepth = depth - 0.004;
        add(new THREE.BoxGeometry(outerW - 2 * frameBar, lip, lipDepth), gilded, 0, lipY, lipZ);
        add(new THREE.BoxGeometry(outerW - 2 * frameBar, lip, lipDepth), gilded, 0, -lipY, lipZ);
        add(new THREE.BoxGeometry(lip, outerH - 2 * frameBar - 2 * lip, lipDepth), gilded, -lipX, 0, lipZ);
        add(new THREE.BoxGeometry(lip, outerH - 2 * frameBar - 2 * lip, lipDepth), gilded, lipX, 0, lipZ);

        add(new THREE.BoxGeometry(outerW - 0.004, outerH - 0.004, 0.02), backing, 0, 0, -depth / 2 + 0.01);
        add(new THREE.PlaneGeometry(outerW - 2 * frameBar, outerH - 2 * frameBar), mount, 0, 0, 0.0452);

        const photos = spec.photos ?? [];
        const offsetX = (photoW + photoGap) / 2;
        const offsetY = (photoH + photoGap) / 2;
        const slots: Array<[number, number]> = [
          [-offsetX, offsetY],
          [offsetX, offsetY],
          [-offsetX, -offsetY],
          [offsetX, -offsetY],
        ];
        for (let slot = 0; slot < slots.length; slot += 1) {
          const photoIndex = photos[slot];
          const photoMaterial = new THREE.MeshStandardMaterial({
            color: photoIndex === undefined ? 0xe3dccf : 0xffffff,
            map: photoIndex === undefined ? null : getMemeTexture(photoIndex),
            roughness: 0.58,
            metalness: 0,
            envMap: this.envMap,
            envMapIntensity: 0.3,
          });
          const [px, py] = slots[slot];
          add(new THREE.PlaneGeometry(photoW, photoH), photoMaterial, px, py, 0.0486);
        }
        break;
      }
    }

    group.traverse((child) => {
      const childMesh = child as THREE.Mesh;
      if (childMesh.isMesh) {
        childMesh.castShadow = true;
        childMesh.receiveShadow = true;
      }
    });
    return group;
  }

  private clearBox(): void {
    if (this.boxRoot) {
      this.stage.remove(this.boxRoot);
      disposeObject(this.boxRoot);
    }
    for (const texture of this.itemTextures) texture.dispose();
    this.itemTextures.length = 0;
    this.revealFitPoints.length = 0;
    this.boxRoot = null;
    this.itemGroup = null;
    this.itemTilt = null;
    this.itemIsPainting = false;
    this.frontPanel = null;
    this.frontPanelMaterial = null;
    this.boxWallMaterial = null;
    this.boxUnwrapPending = false;
    this.boxUnwrapActive = false;
    this.wallMode = 'idle';
    this.wallT = 0;
    this.wallOffset.set(0, 0);
  }

  private disposeWrapper(): void {
    if (this.wrapperMesh) {
      this.stage.remove(this.wrapperMesh);
    }
    if (this.wrapperGeometry) this.wrapperGeometry.dispose();
    if (this.wrapperMaterial) this.wrapperMaterial.dispose();
    this.wrapperMesh = null;
    this.wrapperGeometry = null;
    this.wrapperMaterial = null;
    this.wrapperMapping = null;
    this.wrapperPalette = null;
    this.wrapperSolver = null;
    this.wrapperIndexVersion = -1;
    this.wrapperFadeActive = false;
  }

  private createCoverMaterial(
    preset: WrapperPreset,
    palette: Palette,
    options: { transparent: boolean; vertexColors: boolean; side: THREE.Side },
  ): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
    const color = new THREE.Color(palette.wrap);
    const common = {
      color,
      vertexColors: options.vertexColors,
      side: options.side,
      transparent: options.transparent,
      opacity: 1,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0,
      envMap: this.envMap,
    };

    if (preset.look.kind === 'satin') {
      if (this.lowTier) {
        return new THREE.MeshStandardMaterial({
          ...common,
          map: this.surface.satinMap,
          bumpMap: this.surface.satinBump,
          bumpScale: 0.01,
          roughnessMap: this.surface.satinRough,
          roughness: 1,
          metalness: 0,
          envMapIntensity: 0.4,
        });
      }
      return new THREE.MeshPhysicalMaterial({
        ...common,
        map: this.surface.satinMap,
        bumpMap: this.surface.satinBump,
        bumpScale: 0.012,
        roughnessMap: this.surface.satinRough,
        roughness: 1,
        metalness: 0,
        clearcoat: 0.4,
        clearcoatRoughness: 0.3,
        sheen: 0.8,
        sheenRoughness: 0.35,
        sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.4),
        envMapIntensity: 0.55,
      });
    }

    if (preset.look.kind === 'foil') {
      return new THREE.MeshStandardMaterial({
        ...common,
        color: color.clone().lerp(new THREE.Color(0xffffff), 0.04),
        map: this.surface.foilMap,
        bumpMap: this.surface.foilBump,
        bumpScale: 0.05,
        roughnessMap: this.surface.foilRough,
        roughness: 1,
        metalness: 1,
        envMapIntensity: 1.45,
      });
    }

    return new THREE.MeshStandardMaterial({
      ...common,
      map: this.surface.paperMap,
      bumpMap: this.surface.paperBump,
      bumpScale: 0.01,
      roughnessMap: this.surface.paperRough,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.12,
    });
  }

  private mapSheetPoint(x: number, y: number, strain: number, dangling = false): { x: number; y: number; z: number } {
    const mapping = this.wrapperMapping;
    const solver = this.wrapperSolver;
    if (!mapping || !solver) return { x, y: y + BOX_Y, z: FILM_Z };

    const width = solver.config.width;
    const height = solver.config.height;
    const u = clamp01(x / width + 0.5);
    const v = clamp01(y / height + 0.5);
    const bx = Math.sin(Math.PI * u);
    const by = Math.sin(Math.PI * v);
    const center = Math.max(0, bx * by);

    const bulge = mapping.bulge * Math.pow(center, 0.7);

    const tension = clamp01(strain / mapping.tensionRef);
    const slack = 1 - tension * 0.85;
    const wu = u * mapping.wrinkleFreqU * Math.PI * 2;
    const wv = v * mapping.wrinkleFreqV * Math.PI * 2;
    const w1 = Math.sin(wu + Math.sin(wv * 0.8 + mapping.wrinklePhase) * 0.9);
    const w2 = Math.cos(wv * 1.13 - Math.sin(wu * 0.9 + mapping.wrinklePhase) * 0.7);
    const wrinkle = (
      w1 * w2 * 0.72
      + 0.28 * Math.sin(wu * 1.7 + wv * 1.4 + mapping.wrinklePhase * 1.9)
    ) * mapping.wrinkleAmp * slack * center;

    let lift = 0;
    if (solver.grabIndex !== null) {
      const grabNode = solver.nodes[solver.grabIndex];
      const lag = solver.grabLag();
      const dx = x - grabNode.x;
      const dy = y - grabNode.y;
      const falloff = Math.exp(-(dx * dx + dy * dy) / (2 * 0.5 * 0.5));
      lift = Math.min(1, lag / 0.5) * mapping.lift * falloff;
    }

    const z = Math.max(FILM_Z + bulge + wrinkle + lift, FILM_MIN_Z) + (dangling ? 0.008 : 0);
    return { x, y: y + BOX_Y, z };
  }

  private syncWrapper(): void {
    if (!this.wrapperMesh || !this.wrapperGeometry || !this.wrapperSolver || !this.wrapperMapping) return;
    if (!this.wrapperMesh.visible) return;

    const geometry = this.wrapperGeometry;
    const solver = this.wrapperSolver;

    if (solver.geometryVersion !== this.wrapperIndexVersion) {
      geometry.setIndex(solver.visibleTriangleIndices());
      this.wrapperIndexVersion = solver.geometryVersion;
    }

    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const color = geometry.getAttribute('color') as THREE.BufferAttribute;
    const mapping = this.wrapperMapping;

    for (let i = 0; i < solver.nodeCount; i++) {
      const node = solver.nodes[i];
      const mapped = this.mapSheetPoint(node.x, node.y, node.strain, node.dangling);
      position.setXYZ(i, mapped.x, mapped.y, mapped.z);
      const tension = clamp01(node.strain / mapping.tensionRef);
      const factor = 1 + tension * mapping.highlight;
      color.setXYZ(i, factor, factor, factor);
    }

    position.needsUpdate = true;
    color.needsUpdate = true;
    geometry.computeVertexNormals();
  }
}
