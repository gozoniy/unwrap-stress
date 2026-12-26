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
const LID_Z = -0.022;
const LID_LIFT = 0.06;
const INNER_INSET = 0.018;
const MAX_BOX_WIDTH = 2.3;
const MAX_BOX_HEIGHT = 1.85;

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
  env.background = new THREE.Color(0xcfcbc5);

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

  addPanel(0xf7f4ef, 1.25, [0, 3.4, -4.8], [7.0, 2.4]);
  addPanel(0xffffff, 2.2, [0, 4.4, -4.2], [4.6, 0.45]);
  addPanel(0xbfd6ff, 1.25, [0, 3.1, -4.7], [4.2, 0.32]);
  addPanel(0xffcfe0, 1.2, [0, 2.45, -4.9], [4.0, 0.35]);
  addPanel(0xb5aea6, 0.85, [0, 3.78, -4.5], [4.4, 0.22]);
  addPanel(0xb5aea6, 0.85, [0, 2.8, -4.75], [4.4, 0.2]);
  addPanel(0xf3efe8, 1.15, [0, 0.8, 6.5], [7, 4.5]);
  addPanel(0xffffff, 1.7, [0, 2.2, 5.8], [3.4, 0.5]);
  addPanel(0xc9d8ef, 1.05, [-1.8, 1.0, 6.2], [1.2, 0.4]);
  addPanel(0xf3d7dd, 1.05, [1.8, 0.9, 6.2], [1.2, 0.4]);
  addPanel(0xede9e2, 1.15, [-6, 1.5, 1.5], [2.6, 4.5]);
  addPanel(0xede9e2, 1.15, [6, 1.5, 1.0], [2.6, 4.5]);
  addPanel(0xe2ddd6, 1.05, [0, -3.2, 5.0], [7, 3.2]);
  return env;
}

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
  const satinWave = (u: number, v: number): number => (
    0.5 + 0.5 * Math.sin((v + Math.sin(u * 2.6) * 0.28 + u * 0.2) * Math.PI * 16)
  );

  return {
    paperMap: makeGrayTexture(size, (u, v) => (
      0.86 + 0.14 * (fbm(u * 7, v * 7, 4) * 0.55 + fbm(u * 21, v * 5, 2) * 0.45)
    ), srgb),
    paperBump: makeGrayTexture(size, (u, v) => (
      0.5 + (fbm(u * 9, v * 9, 4) - 0.5) * 0.8 + (fbm(u * 30, v * 6, 2) - 0.5) * 0.4
    )),
    paperRough: makeGrayTexture(size, (u, v) => 0.86 + 0.1 * fbm(u * 11, v * 11, 3)),
    satinMap: makeGrayTexture(size, (u, v) => (
      0.84 + 0.16 * satinWave(u, v) + 0.03 * (fbm(u * 16, v * 16, 2) - 0.5)
    ), srgb),
    satinBump: makeGrayTexture(size, (u, v) => (
      0.5 + 0.32 * (satinWave(u, v) - 0.5) + 0.08 * (fbm(u * 16, v * 16, 2) - 0.5)
    )),
    satinRough: makeGrayTexture(size, (u, v) => (
      0.24 + 0.16 * satinWave(u, v) + 0.05 * fbm(u * 12, v * 12, 3)
    )),
    foilMap: makeGrayTexture(size, (u, v) => (
      0.84 + 0.16 * (0.5 + (fbm(u * 5, v * 5, 4) - 0.5) * 0.9 + (fbm(u * 17, v * 17, 2) - 0.5) * 0.25)
    ), srgb),
    foilBump: makeGrayTexture(size, (u, v) => (
      0.5 + 0.5 * (fbm(u * 5, v * 5, 4) - 0.5) + 0.22 * (fbm(u * 15, v * 15, 2) - 0.5)
    )),
    foilRough: makeGrayTexture(size, (u, v) => (
      0.04 + 0.14 * Math.pow(Math.max(0, fbm(u * 8, v * 8, 3) - 0.35) * 1.5, 1.3)
    )),
  };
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
  private readonly baseCameraPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3(0, -0.3, 0.05);
  private readonly cameraDir = new THREE.Vector3(0, 0.64, 0.77).normalize();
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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.5, 60);
    this.stage.rotation.x = -Math.PI / 2;
    this.stage.updateMatrixWorld(true);
    this.stageInverse.copy(this.stage.matrixWorld).invert();
    this.scene.add(this.stage);

    const hemi = new THREE.HemisphereLight(0xfff6ee, 0x8c837b, 0.8);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff6e8, 1.65);
    key.position.set(-3.2, 5.4, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -3.4;
    key.shadow.camera.right = 3.4;
    key.shadow.camera.top = 3.4;
    key.shadow.camera.bottom = -3.4;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 20;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    key.target.position.set(0, BOX_Y - 0.1, 0);
    this.scene.add(key, key.target);

    const shadowFloor = new THREE.Mesh(
      new THREE.CircleGeometry(5.5, 48),
      new THREE.ShadowMaterial({ color: 0x4a4038, opacity: 0.22 }),
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.set(0, -1.08, -0.1);
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);

    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.6);
    fill.position.set(5, 2.5, 5);
    this.scene.add(fill);

    const glint = new THREE.DirectionalLight(0xffffff, 0.8);
    glint.position.set(2.4, 5.2, 3.2);
    this.scene.add(glint);

    const rim = new THREE.DirectionalLight(0xffd3e6, 0.55);
    rim.position.set(2, 3.5, -5);
    this.scene.add(rim);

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
    this.resize();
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

  resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setSize(width, height, false);
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    const vHalf = (30 * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * aspect);
    const radius = Math.max(MAX_BOX_WIDTH / 2 + 0.45, MAX_BOX_HEIGHT / 2 + 0.55);
    const distance = radius / Math.sin(Math.min(vHalf, hHalf));
    this.lookTarget.set(0, -0.28, 0.05);
    this.baseCameraPos.copy(this.lookTarget).addScaledVector(this.cameraDir, distance);
    this.camera.updateProjectionMatrix();
    this.applyCamera();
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

  private applyCamera(): void {
    this.camera.position.copy(this.baseCameraPos);
    if (this.kickTime < 0.35) {
      const envelope = Math.exp(-this.kickTime * 17);
      const amplitude = this.kickAmp * envelope;
      this.camera.position.x += Math.cos(this.kickAngle) * amplitude * Math.sin(this.kickTime * 70);
      this.camera.position.y += Math.sin(this.kickAngle) * amplitude * Math.sin(this.kickTime * 58);
    }
    this.camera.lookAt(this.lookTarget);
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
    const move = easeOutCubic(t / 0.68);
    this.itemGroup.position.lerpVectors(this.itemStartLocal, this.itemEndLocal, move);
    const scale = lerp(this.itemStartScale, this.itemEndScale, move);
    this.itemGroup.scale.setScalar(scale);
    if (this.itemIsPainting && this.itemTilt) {
      // Let the painting float out lying flat first, then raise it to face the player.
      const stand = easeInOutCubic((t - 0.14) / 0.6);
      this.itemTilt.rotation.x = (Math.PI / 2) * stand;
      const settle = Math.max(0, t - 0.74);
      this.itemGroup.rotation.z = Math.sin(settle * 7.5) * Math.exp(-settle * 4.2) * 0.07;
      return;
    }
    if (t > 0.6) {
      this.itemGroup.rotation.z = Math.sin((t - 0.6) * 1.6) * 0.6;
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
    this.itemEndScale = 1.05;
    const isPainting = gift.item.kind === 'painting';
    if (isPainting) {
      // Paintings start lying flat on the bottom of the box and stand up on reveal.
      this.itemStartLocal.set(0, 0, -d + 0.065);
    } else {
      this.itemStartLocal.set(0, -h / 2 + e + 0.32, -d / 2);
    }
    this.itemEndLocal.set(0, 0.14, 0.62);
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
      color: 0x272c34,
      roughness: 0.42,
      metalness: 0.55,
      envMap: this.envMap,
      envMapIntensity: 1.1,
    });
    const darker = new THREE.MeshStandardMaterial({
      color: 0x15181d,
      roughness: 0.4,
      metalness: 0.45,
      envMap: this.envMap,
      envMapIntensity: 1,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: 0xc7ccd4,
      roughness: 0.25,
      metalness: 0.9,
      envMap: this.envMap,
      envMapIntensity: 1.3,
    });
    const body = new THREE.MeshStandardMaterial({
      color: palette.item,
      roughness: 0.42,
      metalness: 0.15,
      envMap: this.envMap,
      envMapIntensity: 0.8,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: palette.accent,
      roughness: 0.3,
      metalness: 0.7,
      envMap: this.envMap,
      envMapIntensity: 1.2,
    });
    const screen = new THREE.MeshStandardMaterial({
      color: palette.item,
      roughness: 0.15,
      metalness: 0.2,
      emissive: new THREE.Color(palette.item),
      emissiveIntensity: 0.25,
      envMap: this.envMap,
      envMapIntensity: 1,
    });
    const silicone = new THREE.MeshStandardMaterial({
      color: palette.item,
      roughness: 0.45,
      metalness: 0,
      envMap: this.envMap,
      envMapIntensity: 0.5,
    });

    switch (spec.kind) {
      case 'gpu': {
        add(new THREE.BoxGeometry(1.5, 0.32, 0.09), dark);
        add(new THREE.BoxGeometry(1.5, 0.035, 0.095), accent, 0, -0.15, 0);
        add(new THREE.BoxGeometry(0.05, 0.34, 0.11), metal, -0.76, 0, 0);
        for (const sx of [-0.36, 0.36]) {
          add(new THREE.CylinderGeometry(0.12, 0.12, 0.025, 24), darker, sx, 0.005, 0.05, Math.PI / 2);
          add(new THREE.TorusGeometry(0.1, 0.018, 8, 24), accent, sx, 0.005, 0.066);
          add(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 16), accent, sx, 0.005, 0.08, Math.PI / 2);
        }
        break;
      }
      case 'cpu': {
        add(new THREE.BoxGeometry(0.46, 0.46, 0.035), new THREE.MeshStandardMaterial({
          color: 0x1e3a32,
          roughness: 0.5,
          metalness: 0.3,
          envMap: this.envMap,
          envMapIntensity: 0.8,
        }));
        add(new THREE.BoxGeometry(0.32, 0.32, 0.02), accent, 0, 0.02, 0.026);
        add(new THREE.BoxGeometry(0.26, 0.26, 0.03), metal, 0, 0.02, 0.042);
        add(new THREE.BoxGeometry(0.36, 0.025, 0.008), accent, 0, -0.195, 0.04);
        break;
      }
      case 'smartphone': {
        add(new THREE.BoxGeometry(0.41, 0.81, 0.045), dark);
        add(new THREE.BoxGeometry(0.37, 0.73, 0.012), screen, 0, 0, 0.03);
        add(new THREE.BoxGeometry(0.08, 0.02, 0.012), darker, 0, 0.365, 0.032);
        add(new THREE.BoxGeometry(0.015, 0.12, 0.02), accent, 0.212, 0.18, 0);
        break;
      }
      case 'headphones': {
        add(new THREE.TorusGeometry(0.29, 0.045, 10, 28, Math.PI), dark, 0, 0.02, 0);
        for (const sx of [-0.29, 0.29]) {
          add(new THREE.CylinderGeometry(0.16, 0.16, 0.11, 24), dark, sx, -0.16, 0.01, Math.PI / 2);
          add(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 24), body, sx, -0.16, 0.075, Math.PI / 2);
        }
        break;
      }
      case 'gamepad': {
        add(new THREE.BoxGeometry(0.58, 0.3, 0.13), dark, 0, 0.02, 0);
        add(new THREE.BoxGeometry(0.2, 0.4, 0.12), dark, -0.35, -0.08, 0, 0, 0, 0.35);
        add(new THREE.BoxGeometry(0.2, 0.4, 0.12), dark, 0.35, -0.08, 0, 0, 0, -0.35);
        add(new THREE.BoxGeometry(0.13, 0.04, 0.03), accent, -0.22, 0.06, 0.075);
        add(new THREE.BoxGeometry(0.04, 0.13, 0.03), accent, -0.22, 0.06, 0.075);
        const buttons = [[0.18, 0.1], [0.26, 0.06], [0.18, 0.02], [0.1, 0.06]];
        for (const [px, py] of buttons) {
          add(new THREE.SphereGeometry(0.034, 12, 8), accent, px, py, 0.08);
        }
        add(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), darker, -0.09, -0.02, 0.08, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), darker, 0.09, -0.02, 0.08, Math.PI / 2);
        break;
      }
      case 'camera': {
        add(new THREE.BoxGeometry(0.72, 0.44, 0.16), dark);
        add(new THREE.BoxGeometry(0.22, 0.1, 0.12), darker, -0.17, 0.24, -0.01);
        add(new THREE.CylinderGeometry(0.04, 0.04, 0.04, 12), accent, 0.26, 0.245, 0.02);
        add(new THREE.CylinderGeometry(0.17, 0.19, 0.18, 28), darker, 0.05, 0, 0.16, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.155, 0.155, 0.035, 28), accent, 0.05, 0, 0.26, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 28), new THREE.MeshStandardMaterial({
          color: 0x274766,
          roughness: 0.08,
          metalness: 0.9,
          envMap: this.envMap,
          envMapIntensity: 1.6,
        }), 0.05, 0, 0.285, Math.PI / 2);
        break;
      }
      case 'rifle': {
        add(new THREE.BoxGeometry(0.6, 0.13, 0.075), dark, -0.05, 0.05, 0);
        add(new THREE.CylinderGeometry(0.022, 0.022, 0.6, 10), darker, 0.55, 0.06, 0, 0, 0, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.034, 0.034, 0.07, 10), accent, 0.87, 0.06, 0, 0, 0, Math.PI / 2);
        add(new THREE.BoxGeometry(0.34, 0.085, 0.07), accent, 0.33, 0.05, 0);
        add(new THREE.BoxGeometry(0.34, 0.15, 0.07), accent, -0.5, 0.02, 0, 0, 0, -0.08);
        add(new THREE.BoxGeometry(0.04, 0.18, 0.085), dark, -0.69, 0.005, 0);
        add(new THREE.BoxGeometry(0.08, 0.19, 0.06), dark, -0.08, -0.09, 0, 0, 0, -0.35);
        add(new THREE.BoxGeometry(0.1, 0.28, 0.055), dark, 0.06, -0.12, 0, 0, 0, 0.25);
        break;
      }
      case 'dildo': {
        add(new THREE.CylinderGeometry(0.105, 0.13, 0.55, 20), silicone, 0, 0.02, 0);
        add(new THREE.SphereGeometry(0.108, 20, 14), silicone, 0, 0.3, 0);
        add(new THREE.CylinderGeometry(0.17, 0.15, 0.16, 20), silicone, 0, -0.3, 0);
        add(new THREE.TorusGeometry(0.15, 0.022, 8, 24), accent, 0, -0.29, 0, Math.PI / 2);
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
        bumpScale: 0.02,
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
