import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PRESETS, SHEET, type WrapperMapping, type WrapperPreset } from './presets.ts';
import type { BreakEvent, Solver2D } from './solver2d.ts';
import type { GiftSpec, ItemSpec, Palette, WrapperSpec } from './generator.ts';
import { ParticleSystem } from './effects.ts';

const BOX_Y = -0.12;
const BOX_Z = -0.5;
const WALL_T = 0.055;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(value: number): number {
  const t = 1 - clamp01(value);
  return 1 - t * t * t;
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

export class GameView {
  readonly renderer: THREE.WebGLRenderer;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly envMap: THREE.Texture;
  private readonly particles = new ParticleSystem();
  private readonly raycaster = new THREE.Raycaster();
  private readonly sheetPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -SHEET.z);
  private readonly pointerNdc = new THREE.Vector2();
  private readonly planePoint = new THREE.Vector3();
  private readonly baseCameraPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3(0, -0.03, 0);

  private lowTier = false;
  private gift: GiftSpec | null = null;
  private boxRoot: THREE.Group | null = null;
  private lidHinge: THREE.Group | null = null;
  private itemGroup: THREE.Group | null = null;
  private itemStartY = 0;
  private itemEndY = 0;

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
    this.camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 60);

    const hemi = new THREE.HemisphereLight(0xfff1e2, 0x2b2140, 1.25);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff6e8, 2.6);
    key.position.set(-4.5, 5.5, 7.5);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x9cc4ff, 1.0);
    fill.position.set(5, 1.5, 5);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xff9bd2, 0.85);
    rim.position.set(2, 3.5, -5);
    this.scene.add(rim);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    this.envMap = envTarget.texture;
    room.dispose();
    pmrem.dispose();

    this.scene.add(this.particles.mesh);
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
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
    const fov = 30;
    const tanHalf = Math.tan((fov * Math.PI) / 360);
    const halfWidth = SHEET.width / 2 + 0.32;
    const halfHeight = SHEET.height / 2 + 0.62;
    const distHeight = halfHeight / tanHalf;
    const distWidth = halfWidth / (tanHalf * aspect);
    const distance = Math.max(distHeight, distWidth);
    this.baseCameraPos.set(0, 4.0, distance + 0.3);
    this.camera.updateProjectionMatrix();
    this.applyCamera();
  }

  setGift(gift: GiftSpec): void {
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
    geometry.setIndex(solver.visibleTriangleIndices());

    const material = this.createWrapperMaterial(preset, palette);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.scene.add(mesh);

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

  startReveal(): void {
    if (this.revealActive) return;
    this.revealActive = true;
    this.revealTime = 0;
    this.fadeWrapper(0.28);
    this.snapFlash = Math.max(this.snapFlash, 0.55);
    this.kick(0.85);

    const gift = this.gift;
    if (gift) {
      const topY = BOX_Y + gift.box.height / 2 + 0.22;
      const colors = [...gift.palette.confetti, gift.palette.accent, gift.palette.item];
      this.particles.spawnConfetti(0, topY, 0.56, colors, this.lowTier ? 18 : 32);
    }
  }

  fadeWrapper(duration: number): void {
    if (!this.wrapperMesh) return;
    this.wrapperFadeActive = true;
    this.wrapperFadeTime = 0;
    this.wrapperFadeDuration = Math.max(0.02, duration);
  }

  triggerSnap(events: BreakEvent[]): void {
    if (events.length === 0) return;
    const color = this.wrapperPalette?.wrap ?? 0xffffff;
    const sample = events.slice(0, 4);
    const solver = this.wrapperSolver;
    const grabNode = solver && solver.grabIndex !== null ? solver.nodes[solver.grabIndex] : null;

    for (const event of sample) {
      const point = this.mapSheetPoint(event.x, event.y, 0);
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
      this.particles.spawnScraps(point.x, point.y, point.z + 0.05, color, 2, dirX, dirY);
    }

    this.kick(Math.min(1, events.length / 3));
    this.snapFlash = Math.max(this.snapFlash, 0.6 + Math.min(0.4, events.length * 0.08));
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
    this.syncWrapper();
    this.updateReveal(dt);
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
    const hit = this.raycaster.ray.intersectPlane(this.sheetPlane, this.planePoint);
    if (!hit) return null;
    return { x: this.planePoint.x, y: this.planePoint.y };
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
    const opacity = 1 - t * t;
    this.wrapperMaterial.opacity = opacity;
    if (t >= 1) {
      this.wrapperMesh.visible = false;
      this.wrapperFadeActive = false;
      this.wrapperMaterial.opacity = 0;
    }
  }

  private updateReveal(dt: number): void {
    if (!this.revealActive || !this.lidHinge || !this.itemGroup) return;
    this.revealTime += dt;
    const t = this.revealTime;

    const lidT = easeOutCubic((t - 0.03) / 0.42);
    this.lidHinge.rotation.x = -1.78 * lidT;

    const itemT = clamp01((t - 0.16) / 0.58);
    const eased = easeOutCubic(itemT);
    this.itemGroup.position.y = lerp(this.itemStartY, this.itemEndY, eased);
    this.itemGroup.position.z = eased * 0.24;
    const scale = lerp(0.65, 1, eased);
    this.itemGroup.scale.setScalar(scale);
    if (t > 0.74) {
      this.itemGroup.rotation.y = Math.sin((t - 0.74) * 1.5) * 0.55;
    }
  }

  private buildBox(gift: GiftSpec): void {
    const palette = gift.palette;
    const box = gift.box;
    const root = new THREE.Group();
    root.position.set(0, BOX_Y, BOX_Z);

    const outerMat = new THREE.MeshStandardMaterial({
      color: palette.box,
      roughness: 0.5,
      metalness: 0.05,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: palette.boxInner,
      roughness: 0.9,
      metalness: 0,
      side: THREE.BackSide,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: palette.accent,
      roughness: 0.24,
      metalness: 0.78,
      envMap: this.envMap,
      envMapIntensity: 1.25,
    });

    const addBox = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      root.add(mesh);
      return mesh;
    };

    const w = box.width;
    const h = box.height;
    const d = box.depth;
    const t = WALL_T;
    const radius = 0.016;

    addBox(new RoundedBoxGeometry(w, t, d, 2, radius), outerMat, 0, -h / 2 + t / 2, 0);
    addBox(new RoundedBoxGeometry(t, h, d, 2, radius), outerMat, -w / 2 + t / 2, 0, 0);
    addBox(new RoundedBoxGeometry(t, h, d, 2, radius), outerMat, w / 2 - t / 2, 0, 0);
    addBox(new RoundedBoxGeometry(w - 2 * t, h, t, 2, radius), outerMat, 0, 0, d / 2 - t / 2);
    addBox(new RoundedBoxGeometry(w - 2 * t, h, t, 2, radius), outerMat, 0, 0, -d / 2 + t / 2);

    const lining = new THREE.Mesh(
      new THREE.BoxGeometry(w - 2 * t - 0.012, h - t - 0.012, d - 2 * t - 0.012),
      innerMat,
    );
    lining.position.y = t / 2;
    root.add(lining);

    const hinge = new THREE.Group();
    hinge.position.set(0, h / 2 + 0.035, -d / 2);
    const lid = new THREE.Mesh(
      new RoundedBoxGeometry(w + 0.06, 0.09, d + 0.06, 3, 0.026),
      outerMat,
    );
    lid.position.set(0, 0.045, d / 2);
    hinge.add(lid);

    const bandLong = new THREE.Mesh(
      new RoundedBoxGeometry(w + 0.09, 0.016, 0.13, 2, 0.007),
      accentMat,
    );
    bandLong.position.set(0, 0.096, d / 2);
    hinge.add(bandLong);

    const bandShort = new THREE.Mesh(
      new RoundedBoxGeometry(0.13, 0.016, d + 0.09, 2, 0.007),
      accentMat,
    );
    bandShort.position.set(0, 0.099, d / 2);
    hinge.add(bandShort);

    root.add(hinge);

    const item = this.buildItem(gift.item, palette);
    const startY = -h / 2 + 0.26;
    item.position.set(0, startY, 0);
    item.scale.setScalar(0.65);
    root.add(item);

    this.boxRoot = root;
    this.lidHinge = hinge;
    this.itemGroup = item;
    this.itemStartY = startY;
    this.itemEndY = h / 2 + 0.42;
    this.scene.add(root);
  }

  private buildItem(spec: ItemSpec, palette: Palette): THREE.Group {
    const group = new THREE.Group();
    const main = new THREE.MeshStandardMaterial({
      color: palette.item,
      metalness: spec.metalness,
      roughness: spec.roughness,
      flatShading: spec.shape === 'gem' || spec.shape === 'crystal',
      envMap: this.envMap,
      envMapIntensity: 1.2,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: palette.accent,
      metalness: 0.85,
      roughness: 0.2,
      envMap: this.envMap,
      envMapIntensity: 1.25,
    });

    let mesh: THREE.Mesh | null = null;

    if (spec.shape === 'gem') {
      mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 0), main);
    } else if (spec.shape === 'star') {
      const shape = new THREE.Shape();
      const spikes = 5;
      const outer = 0.27;
      const inner = 0.12;
      for (let i = 0; i < spikes * 2; i++) {
        const radius = i % 2 === 0 ? outer : inner;
        const angle = (i / (spikes * 2)) * Math.PI * 2 + Math.PI / 2;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 0.1,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
      });
      geometry.center();
      mesh = new THREE.Mesh(geometry, main);
    } else if (spec.shape === 'ring') {
      mesh = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.06, 14, 32), main);
    } else if (spec.shape === 'orb') {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), main);
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.018, 8, 36), accent);
      ringMesh.rotation.x = Math.PI / 2;
      group.add(ringMesh);
    } else {
      mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), main);
      mesh.scale.set(0.85, 1.32, 0.85);
    }

    group.add(mesh);
    return group;
  }

  private clearBox(): void {
    if (this.boxRoot) {
      this.scene.remove(this.boxRoot);
      disposeObject(this.boxRoot);
    }
    this.boxRoot = null;
    this.lidHinge = null;
    this.itemGroup = null;
  }

  private disposeWrapper(): void {
    if (this.wrapperMesh) {
      this.scene.remove(this.wrapperMesh);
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

  private createWrapperMaterial(
    preset: WrapperPreset,
    palette: Palette,
  ): THREE.MeshStandardMaterial {
    const color = new THREE.Color(palette.wrap);
    const common = {
      color,
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
      emissive: 0xffffff,
      emissiveIntensity: 0,
    };

    if (preset.look.kind === 'satin') {
      if (this.lowTier) {
        return new THREE.MeshStandardMaterial({
          ...common,
          roughness: 0.46,
          metalness: 0,
        });
      }
      return new THREE.MeshPhysicalMaterial({
        ...common,
        roughness: preset.look.roughness,
        metalness: 0,
        sheen: preset.look.sheen,
        sheenRoughness: preset.look.sheenRoughness,
        sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.5),
      });
    }

    if (preset.look.kind === 'foil') {
      return new THREE.MeshStandardMaterial({
        ...common,
        roughness: preset.look.roughness,
        metalness: 1,
        envMap: this.envMap,
        envMapIntensity: 1.55,
      });
    }

    return new THREE.MeshStandardMaterial({
      ...common,
      roughness: preset.look.roughness,
      metalness: 0,
    });
  }

  private mapSheetPoint(x: number, y: number, strain: number): { x: number; y: number; z: number } {
    const mapping = this.wrapperMapping;
    const solver = this.wrapperSolver;
    if (!mapping || !solver) return { x, y, z: SHEET.z };

    const width = solver.config.width;
    const height = solver.config.height;
    const u = clamp01(x / width + 0.5);
    const v = clamp01(y / height + 0.5);
    const bx = Math.sin(Math.PI * u);
    const by = Math.sin(Math.PI * v);
    const center = Math.max(0, bx * by);

    const bulge = mapping.bulge * Math.pow(center, 0.6);

    const edge = Math.min(u, 1 - u, v, 1 - v);
    let foldT = clamp01(edge / mapping.foldWidth);
    foldT = foldT * foldT * (3 - 2 * foldT);
    const fold = -mapping.foldDepth * (1 - foldT);

    const tension = clamp01(strain / mapping.tensionRef);
    const slack = 1 - tension * 0.85;
    const wu = u * mapping.wrinkleFreqU * Math.PI * 2;
    const wv = v * mapping.wrinkleFreqV * Math.PI * 2;
    const w1 = Math.sin(wu + Math.sin(wv * 0.8 + mapping.wrinklePhase) * 0.9);
    const w2 = Math.cos(wv * 1.13 - Math.sin(wu * 0.9 + mapping.wrinklePhase) * 0.7);
    const wrinkle = (
      w1 * w2 * 0.72
      + 0.28 * Math.sin(wu * 1.7 + wv * 1.4 + mapping.wrinklePhase * 1.9)
    ) * mapping.wrinkleAmp * slack * (0.3 + 0.7 * center);

    let lift = 0;
    if (solver.grabIndex !== null) {
      const grabNode = solver.nodes[solver.grabIndex];
      const lag = solver.grabLag();
      const dx = x - grabNode.x;
      const dy = y - grabNode.y;
      const falloff = Math.exp(-(dx * dx + dy * dy) / (2 * 0.62 * 0.62));
      lift = Math.min(1, lag / 0.6) * mapping.lift * falloff;
    }

    return { x, y, z: SHEET.z + bulge + fold + wrinkle + lift };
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
      const mapped = this.mapSheetPoint(node.x, node.y, node.strain);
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
