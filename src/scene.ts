import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { PRESETS, type WrapperMapping, type WrapperPreset } from './presets.ts';
import type { BreakEvent, Solver2D, TornBoundaryEdge } from './solver2d.ts';
import { defaultRibbonLookFor } from './generator.ts';
import type { GiftSpec, ItemSpec, Palette, RibbonStyle, WrapperPattern, WrapperSpec } from './generator.ts';
import {
  getCustomPhotoTexture,
  getMemeAspect,
  getMemeTexture,
  getOrnamentCustomPhotoTexture,
  getOrnamentMemeTexture,
} from './memeTextures.ts';
import { getFigureTexture } from './figureTextures.ts';
import type { MemeTreeOrnament } from './memeTree.ts';
import { ParticleSystem } from './effects.ts';

const BOX_Y = -0.05;
const TREE_BASE_Y = -0.75;
const FILM_Z = 0.0005;
const UNDERLAYER_Z = -0.008;
const LID_Z = -0.014;
const LID_LIFT = 0.06;
const WALL_CARD_THICKNESS = 0.014;
const INNER_INSET = 0.018;
const BOXLESS_SHELL_DEPTH = 0.18;

const FLOOR_REFLECTION_SHADER = {
  name: 'FloorReflectionShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uBlur: { value: 0.011 },
    uOpacity: { value: 0.52 },
    uContactCenter: { value: new THREE.Vector2(0, 0.05) },
    uContactHalf: { value: new THREE.Vector2(0.68, 0.74) },
    uFadeStart: { value: 0.2 },
    uFadeEnd: { value: 0.9 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vReflectUv;
    varying vec2 vWorldXZ;

    void main() {
      vReflectUv = textureMatrix * vec4(position, 1.0);
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vWorldXZ = worldPosition.xz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBlur;
    uniform float uOpacity;
    uniform vec2 uContactCenter;
    uniform vec2 uContactHalf;
    uniform float uFadeStart;
    uniform float uFadeEnd;
    varying vec4 vReflectUv;
    varying vec2 vWorldXZ;

    vec4 sampleReflection(vec2 offset) {
      return texture2DProj(tDiffuse, vReflectUv + vec4(offset * vReflectUv.w, 0.0, 0.0));
    }

    void addTap(vec2 offset, inout vec3 colorSum, inout float alphaSum) {
      vec4 sampleColor = sampleReflection(offset);
      colorSum += sampleColor.rgb * sampleColor.a;
      alphaSum += sampleColor.a;
    }

    void main() {
      vec2 outside = max(abs(vWorldXZ - uContactCenter) - uContactHalf, vec2(0.0));
      float distanceFromContact = length(outside);
      float fade = 1.0 - smoothstep(uFadeStart, uFadeEnd, distanceFromContact);
      if (fade <= 0.001) discard;

      // Start blurring right from the contact edge and reach full softness
      // noticeably sooner than before (pow < 1 steepens the initial ramp).
      float blur = uBlur * pow(clamp(distanceFromContact / 0.32, 0.0, 1.0), 0.75);
      vec3 colorSum = vec3(0.0);
      float alphaSum = 0.0;
      addTap(vec2(0.0), colorSum, alphaSum);
      addTap(vec2(1.0, 0.0) * blur, colorSum, alphaSum);
      addTap(vec2(-1.0, 0.0) * blur, colorSum, alphaSum);
      addTap(vec2(0.0, 1.0) * blur, colorSum, alphaSum);
      addTap(vec2(0.0, -1.0) * blur, colorSum, alphaSum);

      float alpha = (alphaSum / 5.0) * uOpacity * fade;
      if (alpha <= 0.002) discard;
      vec3 color = colorSum / max(alphaSum, 0.0001);
      gl_FragColor = vec4(color, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};
const FRINGE_SEGMENTS = 14;
const FRINGE_RINGS = 4;
const FRINGE_STYLES = 4;
// Fixed texture spans (world units) so wrapper prints keep the same density on
// every box size instead of stretching with the box dimensions.
const UV_SPAN_X = 2.2;
const UV_SPAN_Y = 1.6;
const CONTACT_SHADOW_OPACITY = 0.96;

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

function easeOutBack(value: number): number {
  const t = clamp01(value);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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

function applyWorldUv(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  if (!position || !uv) return;
  for (let i = 0; i < position.count; i += 1) {
    uv.setXY(
      i,
      0.5 + position.getX(i) / UV_SPAN_X,
      0.5 + position.getY(i) / UV_SPAN_Y,
    );
  }
  uv.needsUpdate = true;
}

type WallFace = 'top' | 'bottom' | 'left' | 'right' | 'back';

function applyBoxWrapUv(
  geometry: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  face: WallFace,
  boxWidth: number,
  boxHeight: number,
  boxDepth: number,
): void {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  if (!position || !uv) return;
  const euler = new THREE.Euler(rx, ry, 0);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    vertex.set(position.getX(i), position.getY(i), position.getZ(i)).applyEuler(euler);
    const localX = vertex.x + x;
    const localY = vertex.y + y;
    const localZ = vertex.z + z;
    // Unfold the side walls outward from the front face so the printed
    // pattern continues across the fold instead of stretching a single line.
    let ux = localX;
    let vy = localY;
    if (face === 'top') {
      vy = boxHeight / 2 - localZ;
    } else if (face === 'bottom') {
      vy = -boxHeight / 2 + localZ;
    } else if (face === 'left') {
      ux = -boxWidth / 2 + localZ;
    } else if (face === 'right') {
      ux = boxWidth / 2 - localZ;
    } else if (face === 'back') {
      ux = localX;
      vy = localY;
    }
    // Keep the depth argument in the signature for clarity across all faces.
    void boxDepth;
    uv.setXY(i, 0.5 + ux / UV_SPAN_X, 0.5 + vy / UV_SPAN_Y);
  }
  uv.needsUpdate = true;
}

/** Bakes a simple soft top-to-bottom shading gradient into wall vertex colors. */
function applyBoxShadingGradient(
  geometry: THREE.BufferGeometry,
  _x: number,
  _y: number,
  z: number,
  rx: number,
  ry: number,
  depthSpan: number,
): void {
  const position = geometry.getAttribute('position');
  if (!position) return;
  const colors = new Float32Array(position.count * 3);
  const euler = new THREE.Euler(rx, ry, 0);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    vertex.set(position.getX(i), position.getY(i), position.getZ(i)).applyEuler(euler);
    const localZ = vertex.z + z;
    const t = clamp01(-localZ / Math.max(0.001, depthSpan));
    const shade = 1 - 0.46 * Math.pow(t, 1.15);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function applyBoxWorldUv(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  if (!position || !normal || !uv) return;
  for (let i = 0; i < position.count; i += 1) {
    const nx = normal.getX(i);
    const ny = normal.getY(i);
    let a = position.getX(i);
    let b = position.getY(i);
    if (Math.abs(nx) > 0.5) {
      a = position.getZ(i);
      b = position.getY(i);
    } else if (Math.abs(ny) > 0.5) {
      a = position.getX(i);
      b = position.getZ(i);
    }
    uv.setXY(i, 0.5 + a / UV_SPAN_X, 0.5 + b / UV_SPAN_Y);
  }
  uv.needsUpdate = true;
}

function createDashLineTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(44, 34, 25, 0.7)';
  let cursor = 4;
  while (cursor < canvas.width) {
    const dash = 4 + Math.random() * 4.5;
    ctx.fillRect(cursor, 5.5, dash, 4.4);
    cursor += dash + 4 + Math.random() * 5;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');

  // Baked, asymmetric contact shadow: a tight ambient-occlusion base under the
  // box plus a wider directional penumbra drifting down-right. Nothing here is
  // recalculated at runtime, so it stays cheap and stable on every frame.
  const footprint = 0.62;
  const rectSize = size * footprint;
  const x0 = (size - rectSize) / 2;
  const y0 = (size - rectSize) / 2;
  const radius = rectSize * 0.05;
  const layers: Array<[number, number, number, number]> = [
    // dx, dy, blur, alpha (all relative to canvas size)
    [0.060, 0.074, 0.040, 0.145],
    [0.041, 0.052, 0.026, 0.225],
    [0.022, 0.028, 0.015, 0.300],
    [0.006, 0.008, 0.009, 0.355],
    [0, 0, 0.005, 0.285],
  ];
  ctx.clearRect(0, 0, size, size);
  for (const [dx, dy, blur, alpha] of layers) {
    ctx.save();
    ctx.shadowColor = `rgba(43, 35, 28, ${alpha})`;
    ctx.shadowBlur = size * blur;
    ctx.shadowOffsetX = size * dx;
    ctx.shadowOffsetY = size * dy;
    ctx.fillStyle = `rgba(43, 35, 28, ${alpha})`;
    roundedRectPath(ctx, x0, y0, rectSize, rectSize, radius);
    ctx.fill();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createTreeShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  // Wide soft penumbra.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.0, 0.8);
  ctx.translate(-cx, -cy);
  const soft = ctx.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.47);
  soft.addColorStop(0, 'rgba(32, 38, 31, 0.5)');
  soft.addColorStop(0.42, 'rgba(32, 38, 31, 0.3)');
  soft.addColorStop(0.75, 'rgba(32, 38, 31, 0.1)');
  soft.addColorStop(1, 'rgba(32, 38, 31, 0)');
  ctx.fillStyle = soft;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.47, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Tighter baked AO right under the pot.
  const contact = ctx.createRadialGradient(cx, cy, size * 0.01, cx, cy, size * 0.26);
  contact.addColorStop(0, 'rgba(22, 27, 22, 0.55)');
  contact.addColorStop(0.55, 'rgba(22, 27, 22, 0.28)');
  contact.addColorStop(1, 'rgba(22, 27, 22, 0)');
  ctx.fillStyle = contact;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.26, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function applyConeAO(
  geometry: THREE.BufferGeometry,
  height: number,
  baseShade: number,
  topShade: number,
): void {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    const t = clamp01((y + height / 2) / Math.max(0.001, height));
    const shade = lerp(baseShade, topShade, Math.pow(t, 0.85));
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function createTreeFoliageTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.fillStyle = '#e6f0e9';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 160; i += 1) {
    const x = ((i * 73) % size) + ((i * 11) % 5);
    const y = ((i * 47) % size) + ((i * 7) % 5);
    const len = 5 + ((i * 13) % 7);
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255,255,255,0.45)' : 'rgba(70,105,85,0.34)';
    ctx.lineWidth = 1 + (i % 2) * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.7, y - len);
    ctx.stroke();
  }
  for (let i = 0; i < 32; i += 1) {
    const x = (i * 29) % size;
    const y = (i * 53) % size;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.7)' : 'rgba(110,145,125,0.3)';
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.anisotropy = 4;
  return texture;
}

function createTreeBarkTexture(): THREE.CanvasTexture {
  const width = 64;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.fillStyle = '#e9dfd5';
  ctx.fillRect(0, 0, width, height);
  for (let x = 0; x < width; x += 5) {
    ctx.strokeStyle = x % 10 === 0 ? 'rgba(70,45,30,0.35)' : 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let y = 0; y <= height; y += 8) {
      const px = x + Math.sin(y * 0.11 + x) * 2.2;
      if (y === 0) ctx.moveTo(px, y);
      else ctx.lineTo(px, y);
    }
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.anisotropy = 4;
  return texture;
}

function createTreePotTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.fillStyle = '#f2e9e2';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(70,25,35,0.28)';
  for (let y = 16; y < size; y += 32) {
    for (let x = 10; x < size; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(255,240,220,0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(5, 5, size - 10, size - 10);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  texture.anisotropy = 4;
  return texture;
}

function createGiftPatternTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 5;
  for (let i = -size; i < size * 2; i += 28) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(70,70,70,0.15)';
  ctx.lineWidth = 2;
  for (let i = -size; i < size * 2; i += 28) {
    ctx.beginPath();
    ctx.moveTo(i + 9, 0);
    ctx.lineTo(i + 9 + size, size);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let y = 12; y < size; y += 30) {
    for (let x = 14; x < size; x += 30) {
      ctx.beginPath();
      ctx.arc(x + ((y / 30) % 2) * 12, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.5, 1.5);
  texture.anisotropy = 4;
  return texture;
}

const CONTACT_SHADOW_FOOTPRINT = 0.62;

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
  glitterMap: THREE.CanvasTexture;
  glitterBump: THREE.CanvasTexture;
  glitterRough: THREE.CanvasTexture;
  kraftMap: THREE.CanvasTexture;
  kraftBump: THREE.CanvasTexture;
  kraftRough: THREE.CanvasTexture;
  boxMap: THREE.CanvasTexture;
  creaseNormal: THREE.DataTexture;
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

function pointInTriangle2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function isSheetPointCovered(solver: Solver2D, x: number, y: number): boolean {
  for (const triangle of solver.triangles) {
    const a = solver.nodes[triangle.a];
    const b = solver.nodes[triangle.b];
    const c = solver.nodes[triangle.c];
    if (!solver.links[triangle.ab].alive
      || !solver.links[triangle.bc].alive
      || !solver.links[triangle.ca].alive) continue;
    if (!(a.active || a.dangling)
      || !(b.active || b.dangling)
      || !(c.active || c.dangling)) continue;
    if (pointInTriangle2D(x, y, a.x, a.y, b.x, b.y, c.x, c.y)) return true;
  }
  return false;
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
  texture.wrapS = THREE.MirroredRepeatWrapping;
  texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.anisotropy = 4;
  if (colorSpace) texture.colorSpace = colorSpace;
  return texture;
}

function createCreaseNormalTexture(): THREE.DataTexture {
  const size = 256;
  const heights = new Float32Array(size * size);
  const TAU = Math.PI * 2;
  const ridge = (phase: number, sharp: number): number => (
    Math.pow(0.5 + 0.5 * Math.cos(phase), sharp)
  );
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      // Soft elongated folds running mostly along U, with sparse off-angle
      // creases and no symmetric cross-hatch / checker pattern. Lower
      // frequencies and gentler ridge exponents keep the folds from looking
      // sharp or too dense on the sheet.
      const bend = 0.2 * Math.sin(TAU * (u + 0.6 * Math.sin(TAU * v)))
        + 0.08 * Math.sin(TAU * (2 * u + v) + 0.8);
      const longFoldA = ridge(TAU * (2 * v + bend) + 0.5, 2.25);
      const longFoldB = ridge(
        TAU * (3 * v + 0.3 * Math.sin(TAU * v) + 0.14 * Math.sin(TAU * (u + 2 * v))) + 1.7,
        2.85,
      );
      const offAngle = ridge(TAU * (v - u + 0.25 * Math.sin(TAU * (u + v))) + 0.9, 3.0);
      const undulation = 0.055
        * Math.sin(TAU * (u + 0.35 * Math.sin(TAU * (v + 0.2))))
        * (0.55 + 0.45 * Math.sin(TAU * (2 * v) + 0.3));
      const fineFibre = ridge(TAU * (5 * v + 0.16 * Math.sin(TAU * (2 * u))) + 1.1, 5.0);
      heights[y * size + x] = 0.43 * longFoldA + 0.22 * longFoldB
        + 0.04 * offAngle + undulation + 0.03 * fineFibre;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => (
    heights[((y + size) % size) * size + ((x + size) % size)]
  );
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 7.4;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 7.4;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      const offset = (y * size + x) * 4;
      data[offset] = Math.round((nx * 0.5 + 0.5) * 255);
      data[offset + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[offset + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function createSurfaceTextures(): SurfaceTextures {
  const size = 512;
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
      0.025 + 0.11 * ridged(u, v, 20, 17, 4) + 0.025 * fbm(u * 46, v * 46, 2)
    )),
    glitterMap: makeGrayTexture(size, (u, v) => {
      const base = 0.68 + 0.15 * fbm(u * 8 + 1.7, v * 8 - 0.6, 3);
      const fleck = hash2(Math.floor(u * size), Math.floor(v * size));
      const sparkle = fleck > 0.9 ? 0.26 : fleck > 0.77 ? 0.12 : 0;
      return Math.min(1, base + sparkle + 0.04 * (fbm(u * 36, v * 36, 2) - 0.5));
    }, srgb),
    glitterBump: makeGrayTexture(size, (u, v) => {
      const fleck = hash2(Math.floor(u * size), Math.floor(v * size));
      return 0.4 + 0.26 * fbm(u * 12, v * 12, 3) + (fleck > 0.86 ? 0.32 : 0);
    }),
    glitterRough: makeGrayTexture(size, (u, v) => {
      const fleck = hash2(Math.floor(u * size), Math.floor(v * size));
      return 0.07 + 0.08 * fbm(u * 10, v * 10, 2) + (fleck > 0.86 ? 0 : 0.12);
    }),
    kraftMap: makeGrayTexture(size, (u, v) => (
      0.87
      + 0.09 * (fbm(u * 11, v * 58, 3) - 0.5)
      + 0.06 * (fbm(u * 44, v * 19, 2) - 0.5)
      + 0.025 * (hash2(Math.floor(u * size), Math.floor(v * size)) - 0.5)
    ), srgb),
    kraftBump: makeGrayTexture(size, (u, v) => (
      0.5
      + 0.35 * (fbm(u * 13, v * 64, 3) - 0.5)
      + 0.22 * (fbm(u * 48, v * 22, 2) - 0.5)
      + 0.1 * (hash2(Math.floor(u * size), Math.floor(v * size)) - 0.5)
    )),
    kraftRough: makeGrayTexture(size, (u, v) => (
      0.9 + 0.07 * fbm(u * 20, v * 42, 2) + 0.03 * fbm(u * 50, v * 14, 2)
    )),
    boxMap: createBoxTexture(),
    creaseNormal: createCreaseNormalTexture(),
  };
}

function createBoxTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.fillStyle = '#fbf8f2';
  ctx.fillRect(0, 0, size, size);

  // Subtle paper grain and small festive speckles; material.color tints the sheet.
  const image = ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const grain = 0.94 + 0.06 * hash2(x * 0.17 + 11, y * 0.17 + 7) + 0.03 * (fbm(x / 42, y / 42, 2) - 0.5);
      const shade = Math.max(0, Math.min(1, grain));
      const offset = (y * size + x) * 4;
      image.data[offset] = Math.round(image.data[offset] * shade);
      image.data[offset + 1] = Math.round(image.data[offset + 1] * shade);
      image.data[offset + 2] = Math.round(image.data[offset + 2] * shade);
    }
  }
  ctx.putImageData(image, 0, 0);

  ctx.save();
  ctx.strokeStyle = 'rgba(120, 96, 72, 0.1)';
  ctx.lineWidth = 2;
  for (let line = -size; line < size * 2; line += 46) {
    ctx.beginPath();
    ctx.moveTo(line, 0);
    ctx.lineTo(line + size, size);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (let y = 24; y < size; y += 64) {
    for (let x = 24; x < size; x += 64) {
      const jitterX = (hash2(x, y) - 0.5) * 18;
      const jitterY = (hash2(y + 3, x + 9) - 0.5) * 18;
      const radius = 2 + hash2(x + 5, y + 1) * 3.2;
      ctx.beginPath();
      ctx.arc(x + jitterX, y + jitterY, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function drawWrapperPattern(
  ctx: CanvasRenderingContext2D,
  canvasSize: number,
  pattern: WrapperPattern,
  darkInk = false,
): void {
  if (pattern === 'plain') return;
  const ink = darkInk ? 'rgba(48, 30, 16, 0.8)' : 'rgba(255, 249, 238, 0.88)';
  const inkStrong = darkInk ? 'rgba(48, 30, 16, 0.9)' : 'rgba(255, 249, 238, 0.94)';
  const inkSoft = darkInk ? 'rgba(48, 30, 16, 0.38)' : 'rgba(255, 249, 238, 0.52)';
  const shade = darkInk ? 'rgba(0, 0, 0, 0.16)' : 'rgba(0, 0, 0, 0.1)';
  ctx.save();
  ctx.scale(canvasSize / 256, canvasSize / 256);
  const size = 256;

  // Draw a small motif at all wrapped copies around the 256px tile so shapes
  // crossing the tile edge continue seamlessly when the texture repeats.
  const wrapped = (cx: number, cy: number, draw: () => void): void => {
    for (let oy = -1; oy <= 1; oy += 1) {
      for (let ox = -1; ox <= 1; ox += 1) {
        ctx.save();
        ctx.translate(cx + ox * size, cy + oy * size);
        draw();
        ctx.restore();
      }
    }
  };

  if (pattern === 'stripes') {
    // Diagonal bands with 64px phase; 256 is an exact multiple, so tiles wrap.
    ctx.lineCap = 'butt';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 22;
    for (let offset = -size; offset <= size * 2; offset += 64) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset - size, size);
      ctx.stroke();
    }
    ctx.strokeStyle = shade;
    ctx.lineWidth = 4;
    for (let offset = -size + 32; offset <= size * 2; offset += 64) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset - size, size);
      ctx.stroke();
    }
  } else if (pattern === 'dots') {
    ctx.fillStyle = ink;
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const cx = 16 + col * 32 + (row % 2) * 16;
        const cy = 16 + row * 32;
        wrapped(cx, cy, () => {
          ctx.beginPath();
          ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    }
  } else if (pattern === 'snowflakes') {
    ctx.strokeStyle = inkStrong;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.4;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const cx = col * 64 + 32 + (row % 2) * 32;
        const cy = row * 64 + 32;
        const r = 12;
        wrapped(cx, cy, () => {
          for (let arm = 0; arm < 6; arm += 1) {
            const angle = (arm * Math.PI) / 3 + 0.2;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
            ctx.stroke();
            for (const side of [-0.6, 0.6]) {
              ctx.beginPath();
              ctx.moveTo(Math.cos(angle) * r * 0.6, Math.sin(angle) * r * 0.6);
              ctx.lineTo(
                Math.cos(angle + side) * r * 0.95,
                Math.sin(angle + side) * r * 0.95,
              );
              ctx.stroke();
            }
          }
        });
      }
    }
  } else if (pattern === 'plaid') {
    ctx.fillStyle = inkSoft;
    for (let pos = 0; pos < size; pos += 64) {
      ctx.fillRect(pos, 0, 20, size);
      ctx.fillRect(0, pos + 22, size, 20);
    }
    ctx.strokeStyle = shade;
    ctx.lineWidth = 2;
    for (let pos = 0; pos < size; pos += 64) {
      ctx.beginPath();
      ctx.moveTo(pos + 10, 0);
      ctx.lineTo(pos + 10, size);
      ctx.moveTo(0, pos + 32);
      ctx.lineTo(size, pos + 32);
      ctx.stroke();
    }
  } else if (pattern === 'chevron') {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 10;
    ctx.lineJoin = 'miter';
    for (let row = -32; row < size + 32; row += 32) {
      ctx.beginPath();
      let first = true;
      for (let x = -64; x <= size + 64; x += 4) {
        const phase = ((x / 32) % 2 + 2) % 2;
        const y = row + 16 * Math.abs(phase - 1);
        if (first) {
          ctx.moveTo(x, y);
          first = false;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
  } else if (pattern === 'stars') {
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const cx = col * 64 + 20 + (row % 2) * 22;
        const cy = row * 64 + 28;
        const outer = 10 + ((row + col) % 3) * 2.2;
        wrapped(cx, cy, () => {
          ctx.fillStyle = ink;
          ctx.beginPath();
          for (let i = 0; i < 10; i += 1) {
            const radius = i % 2 === 0 ? outer : outer * 0.44;
            const angle = (i * Math.PI) / 5 - Math.PI / 2;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = inkSoft;
          ctx.beginPath();
          ctx.arc(28, 24, 1.8, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    }
  } else if (pattern === 'hearts') {
    ctx.fillStyle = ink;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const cx = col * 64 + 20 + (row % 2) * 20;
        const cy = row * 64 + 30;
        const heartSize = 9 + ((row + col) % 2) * 2;
        wrapped(cx, cy, () => {
          const s = heartSize;
          const top = -s * 0.32;
          ctx.beginPath();
          ctx.moveTo(0, s * 0.72);
          ctx.bezierCurveTo(-s * 1.25, -s * 0.05, -s * 0.62, top - s * 0.58, 0, top);
          ctx.bezierCurveTo(s * 0.62, top - s * 0.58, s * 1.25, -s * 0.05, 0, s * 0.72);
          ctx.closePath();
          ctx.fill();
        });
      }
    }
  } else if (pattern === 'gingham') {
    const stripe = 26;
    ctx.fillStyle = inkSoft;
    for (let pos = 0; pos < size; pos += 64) {
      ctx.fillRect(pos, 0, stripe, size);
      ctx.fillRect(0, pos, size, stripe);
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    for (let pos = 0; pos <= size; pos += 64) {
      ctx.beginPath();
      ctx.moveTo(pos + 0.5, 0);
      ctx.lineTo(pos + 0.5, size);
      ctx.moveTo(0, pos + 0.5);
      ctx.lineTo(size, pos + 0.5);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function createPatternedMap(
  baseCanvas: HTMLCanvasElement,
  pattern: WrapperPattern,
  baseColor: number,
  darkInk = false,
  shiftX = 0,
  shiftY = 0,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = baseCanvas.width;
  canvas.height = baseCanvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.drawImage(baseCanvas, 0, 0, canvas.width, canvas.height);
  // Bake the palette tint into the texture so contrasting printed patterns
  // (white stars on red, dark snowflakes on kraft, etc.) stay visible.
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `#${baseColor.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';

  // Draw the pattern in its logical 256x256 space, then tile it with a random
  // per-sheet offset so identical patterns do not line up between layers.
  const patternCanvas = document.createElement('canvas');
  patternCanvas.width = 256;
  patternCanvas.height = 256;
  const patternCtx = patternCanvas.getContext('2d');
  if (!patternCtx) throw new Error('2D context is unavailable');
  drawWrapperPattern(patternCtx, 256, pattern, darkInk);
  const size = canvas.width;
  const ox = ((((shiftX % 1) + 1) % 1) * size);
  const oy = ((((shiftY % 1) + 1) % 1) * size);
  for (let ty = -1; ty <= 1; ty += 1) {
    for (let tx = -1; tx <= 1; tx += 1) {
      ctx.drawImage(patternCanvas, tx * size + ox, ty * size + oy, size, size);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function createRibbonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.scale(2, 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = 'rgba(120, 100, 70, 0.22)';
  for (let x = -32; x < 160; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 32);
    ctx.lineTo(x + 11, 0);
    ctx.lineTo(x + 17, 0);
    ctx.lineTo(x + 6, 32);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (let x = -32; x < 160; x += 22) ctx.fillRect(x + 14, 0, 3, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 1);
  texture.anisotropy = 4;
  return texture;
}

function createTwineRibbonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.scale(2, 2);
  ctx.fillStyle = '#f4eadb';
  ctx.fillRect(0, 0, 128, 32);
  for (let x = -16; x < 144; x += 8) {
    ctx.strokeStyle = 'rgba(72, 48, 28, 0.42)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x, 32);
    ctx.lineTo(x + 10, 0);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 250, 238, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + 4, 32);
    ctx.lineTo(x + 14, 0);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(10, 2);
  texture.anisotropy = 4;
  return texture;
}

function createPlaidRibbonTexture(color: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.scale(2, 2);
  ctx.fillStyle = '#f5eddd';
  ctx.fillRect(0, 0, size, size);
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const stripe = (alpha: number): string => `rgba(${r}, ${g}, ${b}, ${alpha})`;
  const step = 32;
  const width = 16;
  ctx.fillStyle = stripe(0.72);
  for (let x = 0; x < size; x += step) ctx.fillRect(x, 0, width, size);
  ctx.fillStyle = stripe(0.5);
  for (let y = 0; y < size; y += step) ctx.fillRect(0, y, size, width);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  for (let x = 0; x < size; x += step) ctx.fillRect(x + width, 0, 2, size);
  for (let y = 0; y < size; y += step) ctx.fillRect(0, y + width, size, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 1);
  texture.anisotropy = 4;
  return texture;
}

function createStripedRibbonTexture(color: number, accentColor: number): THREE.CanvasTexture {
  const width = 128;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.scale(2, 2);
  const toCss = (value: number): string => `#${value.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = toCss(accentColor);
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = toCss(color);
  const stripe = 22;
  const gap = 30;
  for (let x = -height; x < width + height; x += gap) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + stripe, 0);
    ctx.lineTo(x + stripe + height * 0.55, height);
    ctx.lineTo(x + height * 0.55, height);
    ctx.closePath();
    ctx.fill();
  }
  // Soft silk highlight across the striped ribbon.
  const highlight = ctx.createLinearGradient(0, 0, 0, height);
  highlight.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
  highlight.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)');
  highlight.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
  ctx.fillStyle = highlight;
  ctx.fillRect(0, 0, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 1);
  texture.anisotropy = 4;
  return texture;
}

interface RibbonLatticeData {
  rows: number;
  cols: number;
  closed: boolean;
  points: Float32Array;
  uvs: Float32Array;
  triangles: number[];
}

function createRibbonLattice(
  curve: THREE.Curve<THREE.Vector3>,
  width: number,
  segments: number,
  options: {
    cup?: number;
    notch?: number;
    crossSegments?: number;
    closed?: boolean;
  } = {},
): RibbonLatticeData {
  const closed = options.closed ?? false;
  const crossSegments = Math.max(2, options.crossSegments ?? 4);
  const cup = options.cup ?? 0;
  const notch = options.notch ?? 0;
  const rows = closed ? segments : segments + 1;
  const cols = crossSegments + 1;
  const points = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();

  for (let i = 0; i < rows; i += 1) {
    const t = i / segments;
    curve.getPointAt(Math.min(1, t), point);
    curve.getTangentAt(Math.min(1, t), tangent);
    const planarLength = Math.hypot(tangent.x, tangent.y) || 1;
    const tx = tangent.x / planarLength;
    const ty = tangent.y / planarLength;
    const nx = -ty;
    const ny = tx;
    for (let j = 0; j < cols; j += 1) {
      const v = j / crossSegments;
      const cross = v - 0.5;
      const notchShift = notch > 0 && !closed && i === rows - 1
        ? -notch * (1 - Math.abs(cross * 2))
        : 0;
      const x = point.x + nx * cross * width + tx * notchShift;
      const y = point.y + ny * cross * width + ty * notchShift;
      const z = point.z + cup * (1 - Math.pow(cross * 2, 2));
      const index = i * cols + j;
      points[index * 3] = x;
      points[index * 3 + 1] = y;
      points[index * 3 + 2] = z;
      uvs[index * 2] = t;
      uvs[index * 2 + 1] = v;
    }
  }

  const triangles: number[] = [];
  const rowQuads = closed ? rows : rows - 1;
  for (let i = 0; i < rowQuads; i += 1) {
    const nextRow = closed ? (i + 1) % rows : i + 1;
    for (let j = 0; j < crossSegments; j += 1) {
      const a = i * cols + j;
      const b = a + 1;
      const c = nextRow * cols + j;
      const d = c + 1;
      triangles.push(a, c, b, b, c, d);
    }
  }
  return { rows, cols, closed, points, uvs, triangles };
}

function createStaticRibbonGroup(
  width: number,
  height: number,
  material: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  const bowScale = Math.max(
    0.35,
    Math.min(1, (width / 2 - 0.02) / 0.28, (height / 2 - 0.02) / 0.3),
  );
  const add = (
    curve: THREE.Curve<THREE.Vector3>,
    bandWidth: number,
    segments: number,
    options: { cup?: number; notch?: number; crossSegments?: number; closed?: boolean },
  ): void => {
    const lattice = createRibbonLattice(curve, bandWidth, segments, options);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(lattice.points, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(lattice.uvs, 2));
    geometry.setIndex(lattice.triangles.slice());
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    group.add(mesh);
  };
  add(new THREE.CatmullRomCurve3([
    new THREE.Vector3(-width / 2 - 0.02, 0, 0.004),
    new THREE.Vector3(0, 0, 0.004),
    new THREE.Vector3(width / 2 + 0.02, 0, 0.004),
  ]), 0.125, 20, { cup: 0.008, crossSegments: 2 });
  add(new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -height / 2 - 0.02, 0.008),
    new THREE.Vector3(0, 0, 0.008),
    new THREE.Vector3(0, height / 2 + 0.02, 0.008),
  ]), 0.125, 18, { cup: 0.008, crossSegments: 2 });
  for (const sign of [-1, 1]) {
    const loopPoints: THREE.Vector3[] = [];
    const cx = sign * 0.12 * bowScale;
    const cy = 0.03 * bowScale;
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2;
      const x = cx + Math.cos(angle) * 0.105 * bowScale;
      const y = cy + Math.sin(angle) * 0.082 * bowScale;
      const nearKnot = Math.exp(-(x * x) / (0.018 * bowScale * bowScale));
      loopPoints.push(new THREE.Vector3(
        x,
        y,
        0.018 + 0.02 * (1 - nearKnot) + sign * 0.005 * Math.sin(angle),
      ));
    }
    add(
      new THREE.CatmullRomCurve3(loopPoints, true, 'centripetal', 0.5),
      0.078 * bowScale,
      32,
      { cup: 0.01, crossSegments: 2, closed: true },
    );
    add(new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.012 * bowScale, -0.008 * bowScale, 0.024),
      new THREE.Vector3(sign * 0.055 * bowScale, -0.072 * bowScale, 0.022),
      new THREE.Vector3(sign * 0.092 * bowScale, -0.165 * bowScale, 0.014),
      new THREE.Vector3(sign * 0.122 * bowScale, -0.28 * bowScale, 0.006),
    ], false, 'centripetal', 0.5), 0.078 * bowScale, 18, {
      cup: 0.005,
      notch: 0.045 * bowScale,
      crossSegments: 2,
    });
  }
  add(new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.005 * bowScale, 0.06 * bowScale, 0.022),
    new THREE.Vector3(0, 0.03 * bowScale, 0.034),
    new THREE.Vector3(0, 0, 0.038),
    new THREE.Vector3(0, -0.03 * bowScale, 0.034),
    new THREE.Vector3(0.005 * bowScale, -0.06 * bowScale, 0.024),
  ]), 0.08 * bowScale, 5, { cup: 0.008, crossSegments: 2 });
  return group;
}

interface RibbonLink {
  a: number;
  b: number;
  rest: number;
  alive: boolean;
  damage: number;
}

interface RibbonTriangle {
  a: number;
  b: number;
  c: number;
  ab: number;
  bc: number;
  ca: number;
}

interface RibbonPiece {
  rows: number;
  cols: number;
  closed: boolean;
  nodeCount: number;
  restX: Float32Array;
  restY: Float32Array;
  restZ: Float32Array;
  x: Float32Array;
  y: Float32Array;
  px: Float32Array;
  py: Float32Array;
  active: Uint8Array;
  pinned: Uint8Array;
  grabbed: Uint8Array;
  grabOffsetX: Float32Array;
  grabOffsetY: Float32Array;
  links: RibbonLink[];
  nodeLinks: number[][];
  triangles: RibbonTriangle[];
  geometry: THREE.BufferGeometry;
  position: THREE.BufferAttribute;
  mesh: THREE.Mesh;
  indexDirty: boolean;
}

interface WallCardLink {
  a: number;
  b: number;
  rest: number;
  alive: boolean;
  weak: boolean;
  tearGap: number;
  damage: number;
}

interface WallCardTriangle {
  a: number;
  b: number;
  c: number;
  ab: number;
  bc: number;
  ca: number;
}

interface WallCardState {
  cols: number;
  rowsHalf: number;
  nodeCount: number;
  horizontal: boolean;
  longSpan: number;
  acrossSpan: number;
  restX: Float32Array;
  restY: Float32Array;
  restZ: Float32Array;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  pinned: Uint8Array;
  strip: Uint8Array;
  grabbed: Uint8Array;
  grabOffX: Float32Array;
  grabOffY: Float32Array;
  links: WallCardLink[];
  triangles: WallCardTriangle[];
  indexDirty: boolean;
  seams: number[][];
  fronts: Array<{ left: number; right: number }>;
  geometry: THREE.BufferGeometry;
  position: THREE.BufferAttribute;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  thickness: number;
  backGeometry: THREE.BufferGeometry;
  backPosition: THREE.BufferAttribute;
  backMesh: THREE.Mesh;
  backMaterial: THREE.MeshStandardMaterial;
  sideGeometry: THREE.BufferGeometry;
  sidePosition: THREE.BufferAttribute;
  sideMesh: THREE.Mesh;
  sideMaterial: THREE.MeshStandardMaterial;
  sideEdges: Array<[number, number]>;
  tornCols: Uint8Array;
  tearStart: number;
  tearFraction: number;
  openTime: number;
  openAngle: number;
  stripNodeIds: number[];
  stripLinkIds: number[];
  overlayGeometry: THREE.BufferGeometry;
  overlayPosition: THREE.BufferAttribute;
  overlayMesh: THREE.Mesh;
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

function createFringeAlphaTexture(): THREE.CanvasTexture {
  const width = 256;
  const bands = 4;
  const bandHeight = 128;
  const height = bands * bandHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');

  // Each horizontal band is a different clean torn-paper edge style.
  // Canvas bottom of a band is the attached base (v = band / bands),
  // canvas top is the torn tip.
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  for (let band = 0; band < bands; band += 1) {
    const yBottom = height - band * bandHeight;
    const yTop = yBottom - bandHeight;
    const fractions: number[] = [];

    for (let x = 0; x < width; x += 1) {
      const u = x / (width - 1);
      let fraction = 0.55;
      if (band === 0) {
        // Soft torn edge with a gentle wavy wobble.
        fraction = 0.55
          + 0.055 * Math.sin(u * Math.PI * 2 * 1.35 + 0.4)
          + 0.026 * Math.sin(u * Math.PI * 2 * 3.4 + 1.3)
          + 0.032 * (fbm(u * 8 + 3.7, 0.9, 2) - 0.5);
      } else if (band === 1) {
        // Uneven peel with soft rounded notches.
        fraction = 0.54
          + 0.075 * Math.sin(u * Math.PI * 2 * 1.1 + 1.1)
          + 0.03 * Math.sin(u * Math.PI * 2 * 2.6 + 0.3)
          + 0.034 * (fbm(u * 7 + 1.7, 2.1, 2) - 0.5);
      } else if (band === 2) {
        // Rounded tear lobes instead of sharp spikes.
        const lobes = Math.pow(Math.abs(Math.sin(u * Math.PI * 2 * 1.35 + 0.8)), 0.85);
        fraction = 0.4 + 0.26 * lobes + 0.035 * (fbm(u * 8 + 4.3, 1.2, 2) - 0.5);
      } else {
        // Broad peeled layer with soft irregular waves.
        fraction = 0.56
          + 0.065 * Math.sin(u * Math.PI * 2 * 0.85 + 0.5)
          + 0.035 * Math.sin(u * Math.PI * 2 * 2.1 + 2.2)
          + 0.03 * (fbm(u * 8 + 7.1, 2.6, 2) - 0.5);
      }
      // Small per-pixel jitter breaks the smooth vector contour into a more
      // natural ragged paper edge.
      fraction += (hash2(x * 1.31 + band * 17.7, 5.3) - 0.5) * 0.045;
      fractions.push(Math.max(0.16, Math.min(0.86, fraction)));
    }

    ctx.fillStyle = '#ffffff';
    for (let x = 0; x < width; x += 1) {
      const cutY = yBottom - fractions[x] * bandHeight;
      ctx.fillRect(x, cutY, 1, yBottom - cutY + 1);
    }

    // Keep a subtle, short fringe: fewer and much shorter paper fibres than
    // the old fluffy tufts, just enough to break the grid-like contour.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yTop, width, bandHeight);
    ctx.clip();
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    const fibreCount = band === 3 ? 7 : 14;
    for (let i = 0; i < fibreCount; i += 1) {
      const x = hash2(i * 3.7 + band * 11.3, 1.1) * width;
      const index = Math.min(width - 1, Math.max(0, Math.round(x)));
      const cutY = yBottom - fractions[index] * bandHeight;
      const startY = cutY + bandHeight * (0.015 + hash2(i * 2.3 + band, 4.1) * 0.045);
      const maxLength = Math.max(2, cutY - yTop - 2);
      const length = Math.min(
        maxLength,
        bandHeight * (band === 3 ? 0.022 : 0.035) * (0.5 + hash2(i * 5.3 + band * 3.1, 2.2) * 0.65),
      );
      ctx.lineWidth = 0.65 + hash2(i * 7.1 + band, 3.3) * 0.65;
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.quadraticCurveTo(
        x + (hash2(i * 2.9 + band * 1.7, 4.4) - 0.5) * 3.2,
        startY - length * 0.55,
        x + (hash2(i * 4.3 + band * 2.1, 6.2) - 0.5) * 4.5,
        Math.max(yTop + 1.5, startY - length),
      );
      ctx.stroke();
    }
    // A few random deeper notches so neighbouring edges do not share the
    // same evenly trimmed shape.
    ctx.fillStyle = '#000000';
    const deepNotchCount = band === 3 ? 3 : 5;
    for (let i = 0; i < deepNotchCount; i += 1) {
      const x = hash2(i * 6.3 + band * 4.7, 9.1) * width;
      const index = Math.min(width - 1, Math.max(0, Math.round(x)));
      const cutY = yBottom - fractions[index] * bandHeight;
      const notchWidth = 2 + hash2(i * 2.1 + band * 3.7, 2.9) * 4.5;
      const notchDepth = bandHeight * (0.06 + hash2(i * 3.7 + band, 7.3) * 0.12);
      ctx.beginPath();
      ctx.moveTo(x - notchWidth, cutY - 1);
      ctx.lineTo(x + notchWidth, cutY - 1);
      ctx.lineTo(x + notchWidth * 0.25, Math.min(yBottom - 2, cutY + notchDepth));
      ctx.lineTo(x - notchWidth * 0.2, Math.min(yBottom - 2, cutY + notchDepth * 0.72));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // A few very short micro-nicks keep the contour from looking vector-perfect
    // without turning the edge into fluffy fibres.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yTop, width, bandHeight);
    ctx.clip();
    ctx.fillStyle = '#000000';
    for (let i = 0; i < 7; i += 1) {
      const x = hash2(i * 4.7 + band * 9.1, 7.7) * width;
      const index = Math.min(width - 1, Math.max(0, Math.round(x)));
      const cutY = yBottom - fractions[index] * bandHeight;
      const y = cutY + bandHeight * (0.06 + hash2(i * 3.3 + band, 1.5) * 0.09);
      ctx.beginPath();
      ctx.ellipse(
        x,
        y,
        1.4 + hash2(i * 2.2 + band, 5.5) * 1.2,
        2.2 + hash2(i * 6.1 + band * 2.3, 2.8) * 2.2,
        hash2(i * 1.7, 4.9) * Math.PI,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.channel = 1;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createShimmerGlintTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  const c = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  const glow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.9);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.24, 'rgba(255, 250, 236, 0.82)');
  glow.addColorStop(0.55, 'rgba(255, 246, 216, 0.24)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Four-point sparkle with a soft hot core.
  const ray = (x0: number, y0: number, x1: number, y1: number, width: number): void => {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  ray(size * 0.1, c, size * 0.9, c, 2.4);
  ray(c, size * 0.1, c, size * 0.9, 2.4);
  ray(size * 0.28, size * 0.28, size * 0.72, size * 0.72, 1.2);
  ray(size * 0.72, size * 0.28, size * 0.28, size * 0.72, 1.2);

  ctx.globalCompositeOperation = 'source-over';
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

interface OrnamentModelOptions {
  radius?: number;
  photos?: number[];
  customPhoto?: string;
  /** Tint colour for the semi-mirror body (hex number or `#rrggbb`). */
  tint?: number | string;
  envMap: THREE.Texture;
}

function createOrnamentModel(options: OrnamentModelOptions): THREE.Group {
  const radius = options.radius ?? 0.31;
  const group = new THREE.Group();
  const tint = new THREE.Color(0xe9edf2);
  if (options.tint !== undefined) {
    try {
      // Keep the base colour clearly readable instead of washing it out to
      // silver; the metallic/clearcoat response still supplies the semi-mirror
      // reflections on top of it.
      tint.lerp(new THREE.Color(options.tint), 0.82);
    } catch {
      // Ignore malformed tint strings and keep the silver default.
    }
  }

  // Semi-mirror body: metallic enough to reflect the studio environment while
  // still softly scattering light so it reads as a glass bauble, not chrome.
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 48, 32),
    new THREE.MeshPhysicalMaterial({
      color: tint,
      metalness: 0.8,
      roughness: 0.22,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      envMap: options.envMap,
      envMapIntensity: 1.32,
    }),
  );
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Curved picture window: use the full original image (no white paper mount)
  // and size the spherical patch to the picture's original aspect ratio.
  const hasCustomPhoto = Boolean(options.customPhoto);
  const aspect = hasCustomPhoto ? 1 : getMemeAspect(options.photos?.[0] ?? 0);
  const maxPhi = 2.28;
  const maxTheta = 2.2;
  const phiLength = aspect >= maxPhi / maxTheta
    ? maxPhi
    : maxTheta * aspect;
  const thetaLength = phiLength / aspect;
  const rimPad = 0.075;
  const rimPhi = Math.min(Math.PI - 0.08, phiLength + rimPad);
  const rimTheta = Math.min(Math.PI - 0.08, thetaLength + rimPad);
  const gold = new THREE.MeshStandardMaterial({
    color: 0xd7b26c,
    metalness: 0.92,
    roughness: 0.22,
    envMap: options.envMap,
    envMapIntensity: 1.35,
  });
  const rim = new THREE.Mesh(
    new THREE.SphereGeometry(
      radius * 1.004,
      44,
      32,
      Math.PI / 2 - rimPhi / 2,
      rimPhi,
      Math.PI / 2 - rimTheta / 2,
      rimTheta,
    ),
    gold,
  );
  rim.castShadow = true;
  group.add(rim);

  const photoTexture = options.customPhoto
    ? getOrnamentCustomPhotoTexture(options.customPhoto)
    : getOrnamentMemeTexture(options.photos?.[0] ?? 0);
  const photo = new THREE.Mesh(
    new THREE.SphereGeometry(
      radius * 1.012,
      44,
      32,
      Math.PI / 2 - phiLength / 2,
      phiLength,
      Math.PI / 2 - thetaLength / 2,
      thetaLength,
    ),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: photoTexture,
      roughness: 0.34,
      metalness: 0.04,
      envMap: options.envMap,
      envMapIntensity: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  photo.castShadow = true;
  group.add(photo);

  // Golden crown and hanging loop.
  const capHeight = radius * 0.16;
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.22, radius * 0.27, capHeight, 28),
    gold,
  );
  cap.position.y = radius + capHeight * 0.25;
  cap.castShadow = true;
  group.add(cap);

  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.16, radius * 0.028, 10, 28),
    gold,
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.y = radius + capHeight * 0.02;
  collar.castShadow = true;
  group.add(collar);

  const loop = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.105, radius * 0.028, 10, 28),
    gold,
  );
  loop.position.y = radius + capHeight * 0.95 + radius * 0.06;
  loop.castShadow = true;
  group.add(loop);

  return group;
}

// Ornaments lean their top slightly towards the trunk; rope endpoints follow.
const TREE_ORNAMENT_TILT = -0.14;
const MEME_TREE_TIERS: Array<{ radius: number; baseY: number; height: number }> = [
  { radius: 1.28, baseY: 0.72, height: 1.3 },
  { radius: 1.1, baseY: 1.24, height: 1.22 },
  { radius: 0.92, baseY: 1.78, height: 1.14 },
  { radius: 0.72, baseY: 2.32, height: 1.06 },
  { radius: 0.5, baseY: 2.86, height: 0.88 },
];

function memeTreeRadiusAt(y: number): number {
  let best = 0;
  for (const tier of MEME_TREE_TIERS) {
    if (y < tier.baseY || y > tier.baseY + tier.height) continue;
    const r = tier.radius * (tier.baseY + tier.height - y) / tier.height;
    if (r > best) best = r;
  }
  return best;
}

interface FigureModelOptions {
  /** Include the small transparent table stand; disabled when hanging on a tree. */
  showStand?: boolean;
}

function createFigureModel(
  figureTexture: THREE.Texture,
  envMap: THREE.Texture,
  options: FigureModelOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  const plateWidth = 1.04;
  const plateHeight = 1.04;
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const acrylicFront = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: figureTexture,
    transparent: true,
    alphaTest: 0.06,
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.07,
    envMap,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
  });
  add(new THREE.PlaneGeometry(plateWidth, plateHeight), acrylicFront, 0, 0.02, 0.025);
  // Stacked tinted copies fake the clear acrylic thickness edge without
  // needing a full alpha-extruded geometry.
  for (let layer = 1; layer <= 4; layer += 1) {
    const edgeMaterial = new THREE.MeshPhysicalMaterial({
      color: layer % 2 === 0 ? 0xd8f0f2 : 0xbfe0e5,
      map: figureTexture,
      transparent: true,
      opacity: 0.58 - layer * 0.07,
      alphaTest: 0.06,
      depthWrite: false,
      roughness: 0.1,
      metalness: 0.02,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      envMap,
      envMapIntensity: 1.1,
      side: THREE.DoubleSide,
    });
    add(new THREE.PlaneGeometry(plateWidth, plateHeight), edgeMaterial, 0, 0.02, 0.025 - layer * 0.008);
  }

  const clearAcrylic = new THREE.MeshPhysicalMaterial({
    color: 0xd6f0f2,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    roughness: 0.08,
    metalness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMap,
    envMapIntensity: 1.25,
  });
  // Acrylic hanging tab / eyelet (проушина) above the figure.
  add(roundedBoxGeometry(0.16, 0.08, 0.04, 0.038), clearAcrylic, 0, 0.56, 0.025);
  add(new THREE.TorusGeometry(0.044, 0.018, 12, 28), clearAcrylic, 0, 0.638, 0.025);

  if (options.showStand !== false) {
    add(roundedBoxGeometry(0.56, 0.06, 0.26, 0.025), clearAcrylic, 0, -0.49, 0.03);
    add(
      new THREE.BoxGeometry(0.3, 0.018, 0.055),
      new THREE.MeshStandardMaterial({
        color: 0x8fb8be,
        transparent: true,
        opacity: 0.55,
        roughness: 0.25,
        metalness: 0.1,
      }),
      0,
      -0.462,
      0.03,
    );
  }
  return group;
}

function createPaintingModel(
  photoTexture: THREE.Texture | null,
  accentColor: number,
  envMap: THREE.Texture,
): THREE.Group {
  const group = new THREE.Group();
  const outerW = 1.2;
  const outerH = 1.32;
  const depth = 0.1;
  const frameBar = 0.065;
  const lip = 0.013;
  const openW = outerW - 2 * frameBar - 2 * lip;
  const openH = outerH - 2 * frameBar - 2 * lip;
  const matMargin = 0.045;
  const photoW = openW - 2 * matMargin;
  const photoH = openH - 2 * matMargin;
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const wood = new THREE.MeshStandardMaterial({
    color: 0x4a3120,
    roughness: 0.36,
    metalness: 0.12,
    envMap,
    envMapIntensity: 0.7,
  });
  const gilded = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.26,
    metalness: 0.78,
    envMap,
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
  const photoMaterial = new THREE.MeshStandardMaterial({
    color: photoTexture ? 0xffffff : 0xe3dccf,
    map: photoTexture,
    roughness: 0.58,
    metalness: 0,
    envMap,
    envMapIntensity: 0.3,
  });
  add(new THREE.PlaneGeometry(photoW, photoH), photoMaterial, 0, 0, 0.0486);
  return group;
}

function shimmerLevelForKind(kind: WrapperPreset['look']['kind']): number {
  return kind === 'glitter' ? 0.95 : kind === 'foil' ? 0.55 : kind === 'satin' ? 0.32 : 0.16;
}

export interface WrapperCreaseUniforms {
  map: { value: THREE.Texture };
  dir: { value: THREE.Vector2 };
  scale: { value: THREE.Vector2 };
  strength: { value: number };
}

interface PbrDebugInfo {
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
  private readonly container: HTMLElement;
  private readonly stage = new THREE.Group();
  private readonly stageInverse = new THREE.Matrix4();
  private readonly worldPoint = new THREE.Vector3();

  private lowTier = false;
  private gift: GiftSpec | null = null;
  private boxRoot: THREE.Group | null = null;
  private innerPreview: THREE.Group | null = null;
  private itemGroup: THREE.Group | null = null;
  private itemTilt: THREE.Group | null = null;
  private itemIsPainting = false;
  private itemRevealAllowed = false;
  private frontPanel: THREE.Mesh | null = null;
  private underlayerMesh: THREE.Mesh | null = null;
  private underlayerMaterial: THREE.MeshStandardMaterial | null = null;
  private snowDynamicSolver: Solver2D | null = null;
  private snowNodeLastX: Float32Array | null = null;
  private snowNodeLastY: Float32Array | null = null;
  private boxWallMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly boxBaseColor = new THREE.Color(0xf1efea);
  private boxUnwrapPending = false;
  private boxUnwrapActive = false;
  private boxUnwrapDelay = 0;
  private boxUnwrapTime = 0;
  private dissolveRoot: THREE.Group | null = null;
  private readonly dissolveMaterials: THREE.Material[] = [];
  private dissolveActive = false;
  private dissolveTime = 0;
  private boxlessShell: THREE.Group | null = null;
  private readonly boxlessShellMaterials: THREE.Material[] = [];
  private boxlessShellFadeActive = false;
  private boxlessShellFadeTime = 0;
  private boxlessShellFadeDuration = 0.22;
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
  private readonly treeShadowTexture: THREE.CanvasTexture;
  private readonly treeFoliageTexture: THREE.CanvasTexture;
  private readonly treeBarkTexture: THREE.CanvasTexture;
  private readonly treePotTexture: THREE.CanvasTexture;
  private readonly treeGiftTexture: THREE.CanvasTexture;
  private readonly floorReflection: Reflector;
  private reflectionSkip = false;
  private wallMode: WallMode = 'idle';
  private wallT = 0;
  private readonly wallOffset = new THREE.Vector2();
  private readonly wallFrom = new THREE.Vector2();
  private readonly wallTarget = new THREE.Vector2();
  private wallTearOpen = false;
  private wallCard: WallCardState | null = null;
  private wallDragStartX = 0;
  private wallDragStartY = 0;
  private wallDragDx = 0;
  private wallDragDy = 0;
  private wallCardActive = false;
  private wallCardElapsed = 0;

  private wrapperMesh: THREE.Mesh | null = null;
  private readonly holoTimeUniforms: Array<{ value: number }> = [];
  private holoTime = 0;
  private wrapperGeometry: THREE.BufferGeometry | null = null;
  private wrapperMaterial: THREE.MeshStandardMaterial | null = null;
  private wrapperCreaseUniforms: WrapperCreaseUniforms | null = null;
  private wrapperCreaseTension = 0;
  private wrapperMapping: WrapperMapping | null = null;
  private wrapperPalette: Palette | null = null;
  private wrapperSolver: Solver2D | null = null;
  private wrapperIndexVersion = -1;
  private wrapperFadeActive = false;
  private wrapperFadeTime = 0;
  private wrapperFadeDuration = 0.25;
  private wrapperShadowCanvas: HTMLCanvasElement | null = null;
  private wrapperShadowCtx: CanvasRenderingContext2D | null = null;
  private wrapperShadowMaskCanvas: HTMLCanvasElement | null = null;
  private wrapperShadowMaskCtx: CanvasRenderingContext2D | null = null;
  private wrapperShadowTexture: THREE.CanvasTexture | null = null;
  private wrapperShadowMesh: THREE.Mesh | null = null;
  private wrapperShadowMaterial: THREE.MeshBasicMaterial | null = null;
  private wrapperShadowIndices: number[] = [];

  private revealActive = false;
  private revealTime = 0;
  private revealDelay = 0;
  private kickTime = 1;
  private kickAmp = 0;
  private kickAngle = 0;

  private readonly ribbonTexture: THREE.CanvasTexture;
  private readonly dashLineTexture: THREE.CanvasTexture;
  private readonly wrapperMaps = new Map<string, THREE.CanvasTexture>();
  private readonly ribbonMaps = new Map<string, THREE.CanvasTexture>();
  private ribbonWidthScale = 1;
  private snowMesh: THREE.Mesh | null = null;
  private snowTexture: THREE.CanvasTexture | null = null;
  private snowCanvas: HTMLCanvasElement | null = null;
  private snowCtx: CanvasRenderingContext2D | null = null;
  private snowBoxWidth = 1;
  private snowBoxHeight = 1;
  private snowRemaining = 0;
  private snowInitial = 1;
  private snowFadeActive = false;
  private snowFadeTime = 0;
  private snowSideMesh: THREE.Mesh | null = null;
  private snowSideMaterial: THREE.MeshStandardMaterial | null = null;
  private snowGroundMesh: THREE.Mesh | null = null;
  private snowGroundMaterial: THREE.MeshStandardMaterial | null = null;
  private snowGroundTexture: THREE.CanvasTexture | null = null;
  private snowEraseVersion = -1;
  private ribbonGroup: THREE.Group | null = null;
  private ribbonMaterial: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial | null = null;
  private ribbonShadowGroup: THREE.Group | null = null;
  private ribbonShadowMaterial: THREE.MeshBasicMaterial | null = null;
  private ribbonShadowSoftMaterial: THREE.MeshBasicMaterial | null = null;
  private fringeMesh: THREE.Mesh | null = null;
  private fringeMaterial: THREE.MeshStandardMaterial | null = null;
  private fringeGeometry: THREE.BufferGeometry | null = null;
  private fringePosition: THREE.BufferAttribute | null = null;
  private fringeColor: THREE.BufferAttribute | null = null;
  private fringeUv: THREE.BufferAttribute | null = null;
  private fringeAlphaUv: THREE.BufferAttribute | null = null;
  private fringeCreaseMask: THREE.BufferAttribute | null = null;
  private fringeNormal: THREE.BufferAttribute | null = null;
  private fringeEdges: TornBoundaryEdge[] = [];
  private fringeVersion = -1;
  private readonly fringeAlphaTexture: THREE.CanvasTexture;
  private readonly shimmerSpriteTexture: THREE.CanvasTexture;
  private readonly shimmerSprites: Array<{
    sprite: THREE.Sprite;
    material: THREE.SpriteMaterial;
    age: number;
    life: number;
    size: number;
    strength: number;
    phase: number;
    rotation: number;
    spin: number;
    anchorX: number;
    anchorY: number;
  }> = [];
  private shimmerLevel = 0.3;
  private shimmerAccumulator = 0;
  private readonly shimmerWorld = new THREE.Vector3();
  private readonly shimmerProjected = new THREE.Vector3();
  private readonly shimmerScene: THREE.Scene;
  private readonly shimmerCamera: THREE.OrthographicCamera;
  private readonly snowSparkles: Array<{
    sprite: THREE.Sprite;
    material: THREE.SpriteMaterial;
    age: number;
    life: number;
    size: number;
    strength: number;
    phase: number;
    rotation: number;
    spin: number;
    localX: number;
    localY: number;
    localZ: number;
  }> = [];
  private wrapperCreaseSeed = 0.35;
  private ribbonMode: 'gone' | 'idle' | 'dragging' | 'returning' | 'torn' = 'gone';
  private ribbonT = 0;
  private readonly ribbonOffset = new THREE.Vector2();
  private readonly ribbonFrom = new THREE.Vector2();
  private readonly ribbonDir = new THREE.Vector2();
  private readonly ribbonPieces: RibbonPiece[] = [];
  private ribbonDragStartX = 0;
  private ribbonDragStartY = 0;
  private ribbonDragDx = 0;
  private ribbonDragDy = 0;
  private inspectYaw = 0;
  private inspectPitch = 0;
  private targetInspectYaw = 0;
  private targetInspectPitch = 0;
  private inspecting = false;
  private inspectLastX = 0;
  private inspectLastY = 0;

  private treeRoot: THREE.Group | null = null;
  private treeVisible = false;
  private treeYaw = 0;
  private treeTargetYaw = 0;
  private treeDragging = false;
  private treeDragLastX = 0;
  private treeTime = 0;
  private treeOrnaments: Array<{
    group: THREE.Group;
    baseY: number;
    baseScale: number;
    baseRotY: number;
    tilt: number;
    roll: number;
    phase: number;
    appear: boolean;
    age: number;
    kind: 'ornament' | 'figure' | 'painting';
  }> = [];
  private treeHeldGroup: THREE.Group | null = null;
  private treePlacementMode = false;
  private treeHeldAngle = Math.PI / 2;
  private treeHeldY = 1.5;
  private treeHeldBaseScale = 1;
  private treeHeldKind: 'ornament' | 'figure' | 'painting' = 'ornament';
  private treeHeldX = 0.55;
  private treeHeldZ = 0.9;

  constructor(container: HTMLElement) {
    this.container = container;
    const initialSize = this.viewportSize();
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(initialSize.width, initialSize.height, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      30,
      initialSize.width / Math.max(1, initialSize.height),
      0.5,
      60,
    );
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
    this.treeShadowTexture = createTreeShadowTexture();
    this.treeFoliageTexture = createTreeFoliageTexture();
    this.treeBarkTexture = createTreeBarkTexture();
    this.treePotTexture = createTreePotTexture();
    this.treeGiftTexture = createGiftPatternTexture();
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowMap,
        transparent: true,
        opacity: CONTACT_SHADOW_OPACITY,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.visible = false;
    this.scene.add(this.contactShadow);

    this.surface = createSurfaceTextures();
    this.ribbonTexture = createRibbonTexture();
    this.dashLineTexture = createDashLineTexture();
    this.fringeAlphaTexture = createFringeAlphaTexture();

    this.shimmerScene = new THREE.Scene();
    const initialAspect = initialSize.width / Math.max(1, initialSize.height);
    this.shimmerCamera = new THREE.OrthographicCamera(
      -initialAspect / 2,
      initialAspect / 2,
      0.5,
      -0.5,
      0.1,
      10,
    );
    this.shimmerCamera.position.set(0, 0, 1);
    this.shimmerSpriteTexture = createShimmerGlintTexture();
    this.initShimmerGlints();
    this.initSnowSparkles();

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

    this.floorReflection = new Reflector(new THREE.PlaneGeometry(3.9, 4.1), {
      clipBias: 0.003,
      textureWidth: 320,
      textureHeight: 320,
      color: 0xffffff,
      multisample: 0,
      shader: FLOOR_REFLECTION_SHADER,
    });
    this.floorReflection.rotation.x = -Math.PI / 2;
    this.floorReflection.visible = false;
    this.floorReflection.renderOrder = 1;
    const reflectionMaterial = this.floorReflection.material as THREE.ShaderMaterial;
    reflectionMaterial.transparent = true;
    reflectionMaterial.depthWrite = false;
    const originalReflectRender = this.floorReflection.onBeforeRender.bind(this.floorReflection);
    this.floorReflection.onBeforeRender = (renderer, scene, camera, geometry, material, group) => {
      if (this.lowTier) {
        // Low-tier devices still get a reflection, refreshed at half rate.
        if (this.reflectionSkip) {
          this.reflectionSkip = false;
          return;
        }
        this.reflectionSkip = true;
      }
      originalReflectRender(renderer, scene, camera, geometry, material, group);
    };
    this.scene.add(this.floorReflection);
    this.resize(true);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getPbrDebugInfo(): PbrDebugInfo | null {
    return this.pbrDebug;
  }

  private viewportSize(): { width: number; height: number } {
    const width = Math.max(1, Math.round(this.container.clientWidth || window.innerWidth));
    const height = Math.max(1, Math.round(this.container.clientHeight || window.innerHeight));
    return { width, height };
  }

  setQuality(low: boolean): void {
    this.lowTier = low;
    const ratio = low ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(ratio);
    const { width, height } = this.viewportSize();
    this.renderer.setSize(width, height, false);
    const reflectionSize = low ? 160 : 288;
    this.floorReflection.getRenderTarget().setSize(reflectionSize, reflectionSize);
    this.resize();
  }

  resize(instant = false): void {
    const { width, height } = this.viewportSize();
    this.renderer.setSize(width, height, false);
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.shimmerCamera.left = -aspect / 2;
    this.shimmerCamera.right = aspect / 2;
    this.shimmerCamera.top = 0.5;
    this.shimmerCamera.bottom = -0.5;
    this.shimmerCamera.updateProjectionMatrix();
    this.updateCameraFit(instant);
  }

  private updateFloorReflection(gift: GiftSpec): void {
    const floorY = -(gift.boxless ? BOXLESS_SHELL_DEPTH : gift.box.depth);
    this.floorReflection.position.set(0, floorY, -BOX_Y);
    const material = this.floorReflection.material as THREE.ShaderMaterial;
    material.uniforms.uContactCenter.value.set(0, -BOX_Y);
    material.uniforms.uContactHalf.value.set(gift.box.width / 2, gift.box.height / 2);
    material.uniforms.uBlur.value = 0.011;
    material.uniforms.uOpacity.value = 0.52;
    material.uniforms.uFadeStart.value = 0.2;
    material.uniforms.uFadeEnd.value = 0.9;
    this.floorReflection.visible = true;
  }


  setGift(gift: GiftSpec): void {
    this.clearUnderlayer();
    this.disposeWrapper();
    this.clearDissolve();
    this.clearBox();
    this.particles.clear();
    this.revealActive = false;
    this.revealTime = 0;
    this.revealDelay = 0;
    this.resetInspect();
    this.gift = gift;
    this.buildBox(gift);
    this.buildSnow(gift);
    this.updateFloorReflection(gift);
    this.updateCameraFit(true);
  }

  /**
   * Swaps in a box found inside the current one: the old outer box stays in
   * place as a fading shell, so its walls appear to dissolve around the mini box.
   */
  setInnerGift(gift: GiftSpec): void {
    this.clearUnderlayer();
    this.disposeWrapper();
    this.clearDissolve();
    this.detachOuterBoxForDissolve();
    this.particles.clear();
    this.revealActive = false;
    this.revealTime = 0;
    this.revealDelay = 0;
    this.resetInspect();
    this.gift = gift;
    this.buildBox(gift);
    this.buildSnow(gift);
    this.updateFloorReflection(gift);
    this.updateCameraFit(false);

    const origin = this.worldPoint.set(0, BOX_Y, 0.2).applyMatrix4(this.stage.matrixWorld);
    const colors = [...gift.palette.confetti, gift.palette.accent];
    this.particles.spawnConfetti(origin.x, origin.y, origin.z, colors, this.lowTier ? 10 : 18);
  }

  private detachOuterBoxForDissolve(): void {
    this.disposeSnow();
    this.disposeRibbon();
    const root = this.boxRoot;
    if (this.itemGroup) this.itemGroup.visible = false;
    if (this.innerPreview) this.innerPreview.visible = false;
    this.innerPreview = null;
    this.boxRoot = null;
    this.itemGroup = null;
    this.itemTilt = null;
    this.itemIsPainting = false;
    this.itemRevealAllowed = false;
    this.frontPanel = null;
    this.boxWallMaterial = null;
    this.boxUnwrapPending = false;
    this.boxUnwrapActive = false;
    this.wallMode = 'idle';
    this.wallT = 0;
    this.wallTearOpen = false;
    this.wallCard = null;
    this.wallCardActive = false;
    this.wallOffset.set(0, 0);

    if (!root) return;
    this.dissolveRoot = root;
    this.dissolveMaterials.length = 0;
    const seen = new Set<THREE.Material>();
    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material || seen.has(material)) continue;
        seen.add(material);
        material.transparent = true;
        material.depthWrite = false;
        material.needsUpdate = true;
        this.dissolveMaterials.push(material);
        material.opacity = 1;
      }
    });
    this.dissolveActive = true;
    this.dissolveTime = 0;
  }

  fadeBoxlessShell(duration = 0.22): void {
    if (!this.boxlessShell) return;
    this.boxlessShellFadeActive = true;
    this.boxlessShellFadeTime = 0;
    this.boxlessShellFadeDuration = Math.max(0.02, duration);
    this.boxlessShellMaterials.length = 0;
    const seen = new Set<THREE.Material>();
    this.boxlessShell.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material || seen.has(material)) continue;
        seen.add(material);
        material.transparent = true;
        material.depthWrite = false;
        material.needsUpdate = true;
        material.opacity = 1;
        this.boxlessShellMaterials.push(material);
      }
    });
  }

  private updateBoxlessShellFade(dt: number): void {
    if (!this.boxlessShellFadeActive || !this.boxlessShell) return;
    this.boxlessShellFadeTime += dt;
    const k = clamp01(this.boxlessShellFadeTime / this.boxlessShellFadeDuration);
    const opacity = 1 - k * k;
    for (const material of this.boxlessShellMaterials) material.opacity = opacity;
    if (k >= 1) {
      const shell = this.boxlessShell;
      this.boxlessShell = null;
      this.boxlessShellFadeActive = false;
      this.boxlessShellFadeTime = 0;
      this.boxlessShellMaterials.length = 0;
      if (shell.parent) shell.parent.remove(shell);
      disposeObject(shell);
      this.boxWallMaterial = null;
    }
  }

  private updateDissolve(dt: number): void {
    if (!this.dissolveActive || !this.dissolveRoot) return;
    this.dissolveTime += dt;
    const k = clamp01(this.dissolveTime / 0.68);
    const eased = k * k * (3 - 2 * k);
    const opacity = 1 - eased;
    for (const material of this.dissolveMaterials) material.opacity = opacity;
    this.dissolveRoot.position.z = -0.14 * eased * eased;
    if (k >= 1) this.clearDissolve();
  }

  private clearDissolve(): void {
    if (this.dissolveRoot) {
      this.stage.remove(this.dissolveRoot);
      disposeObject(this.dissolveRoot);
    }
    this.dissolveRoot = null;
    this.dissolveMaterials.length = 0;
    this.dissolveActive = false;
    this.dissolveTime = 0;
  }

  setWrapper(spec: WrapperSpec, solver: Solver2D): void {
    this.disposeWrapper();
    this.syncBoxWallMaterial(spec);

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
    geometry.setAttribute(
      'creaseMask',
      new THREE.BufferAttribute(new Float32Array(nodeCount), 1).setUsage(THREE.DynamicDrawUsage),
    );
    const uvs = new Float32Array(nodeCount * 2);
    for (let i = 0; i < nodeCount; i++) {
      const col = i % solver.cols;
      const row = Math.floor(i / solver.cols);
      const restX = (col / (solver.cols - 1) - 0.5) * solver.config.width;
      const restY = (0.5 - row / (solver.rows - 1)) * solver.config.height;
      uvs[i * 2] = 0.5 + restX / UV_SPAN_X;
      uvs[i * 2 + 1] = 0.5 + restY / UV_SPAN_Y;
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const alphaUvs = new Float32Array(nodeCount * 2);
    for (let i = 0; i < nodeCount; i += 1) {
      alphaUvs[i * 2] = 0.5;
      alphaUvs[i * 2 + 1] = 0.005;
    }
    geometry.setAttribute('uv1', new THREE.BufferAttribute(alphaUvs, 2));
    geometry.setIndex(solver.visibleTriangleIndices());

    const material = this.createCoverMaterial(preset, palette, {
      transparent: true,
      vertexColors: true,
      side: THREE.DoubleSide,
    }, spec.pattern, spec.patternShift);
    // The same material is shared by the main sheet and its fringe. The
    // wrapper samples a constant opaque texel from uv1; fringe geometry maps
    // uv1 onto the torn-edge alpha mask.
    material.alphaMap = this.fringeAlphaTexture;
    material.alphaTest = 0.02;
    this.shimmerLevel = shimmerLevelForKind(preset.look.kind);
    const physical = material instanceof THREE.MeshPhysicalMaterial ? material : null;
    this.pbrDebug = {
      preset: spec.presetId,
      kind: preset.look.kind,
      lowTier: this.lowTier,
      metalness: material.metalness,
      roughness: material.roughness,
      roughnessMap: Boolean(material.roughnessMap),
      roughnessRange: preset.look.kind === 'satin'
        ? '0.24-0.45'
        : preset.look.kind === 'foil'
          ? '0.04-0.18'
          : preset.look.kind === 'glitter'
            ? '0.08-0.30'
            : '0.86-0.96',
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
    const creaseUniforms: WrapperCreaseUniforms = {
      map: { value: this.surface.creaseNormal },
      dir: { value: new THREE.Vector2(1, 0) },
      scale: { value: new THREE.Vector2(1, 1) },
      strength: { value: 0 },
    };
    this.wrapperCreaseUniforms = creaseUniforms;
    this.wrapperCreaseTension = 0;
    this.attachHoloToMaterial(material, 0.78, creaseUniforms);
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
    this.wrapperCreaseSeed = (((spec.patternShift?.[0] ?? 0.17) * 6.283)
      + ((spec.patternShift?.[1] ?? 0.36) * 4.712)) % 6.283;
    this.wrapperSolver = solver;
    this.wrapperIndexVersion = solver.geometryVersion;
    this.fringeEdges = [];
    this.fringeVersion = -1;
    this.wrapperFadeActive = false;
    this.wrapperFadeTime = 0;
    this.snowEraseVersion = -1;
    this.snowDynamicSolver = null;
    this.snowNodeLastX = null;
    this.snowNodeLastY = null;

    this.buildWrapperShadow(solver);
    this.syncWrapper();
    if (this.gift && this.gift.ribbon && this.gift.layers[0] === spec) {
      this.buildRibbon();
    } else {
      this.disposeRibbon();
    }
  }

  fadeWrapper(duration: number): void {
    if (!this.wrapperMesh) return;
    this.wrapperFadeActive = true;
    this.wrapperFadeTime = 0;
    this.wrapperFadeDuration = Math.max(0.02, duration);
  }

  private createWallCard(
    w: number,
    h: number,
    boxColor: number,
    root: THREE.Group,
  ): WallCardState {
    const colsSeg = this.lowTier ? 7 : 11;
    const cols = colsSeg + 1;
    const rowsInRegion = 3;
    const doubleLine = Math.random() < 0.36;
    const regionCount = doubleLine ? 3 : 2;
    const rowCount = regionCount * rowsInRegion;
    const nodeCount = rowCount * cols;

    const horizontal = w >= h;
    const longSpan = horizontal ? w : h;
    const acrossSpan = horizontal ? h : w;
    // Inset the card slightly from the outer box walls. Its thickness edge
    // strips then sit just inside the wall plane instead of being coplanar
    // with the wrapper side walls (which caused the box card to flicker/show
    // through the sides on perforated boxes).
    const cardInset = 0.003;
    const cardLongSpan = Math.max(0.1, longSpan - 2 * cardInset);
    const cardAcrossSpan = Math.max(0.1, acrossSpan - 2 * cardInset);
    const stripCenter = (Math.random() - 0.5) * cardAcrossSpan * 0.3;
    const stripHeight = doubleLine ? 0.09 + Math.random() * 0.045 : 0;
    const bounds: number[] = doubleLine
      ? [cardAcrossSpan / 2, stripCenter + stripHeight / 2, stripCenter - stripHeight / 2, -cardAcrossSpan / 2]
      : [cardAcrossSpan / 2, stripCenter, -cardAcrossSpan / 2];

    const restX = new Float32Array(nodeCount);
    const restY = new Float32Array(nodeCount);
    const restZ = new Float32Array(nodeCount).fill(LID_Z);
    for (let row = 0; row < rowCount; row += 1) {
      const region = Math.floor(row / rowsInRegion);
      const localRow = row % rowsInRegion;
      const t = localRow / (rowsInRegion - 1);
      const across = bounds[region] + (bounds[region + 1] - bounds[region]) * t;
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        const along = -cardLongSpan / 2 + (col / colsSeg) * cardLongSpan;
        restX[index] = horizontal ? along : across;
        restY[index] = horizontal ? across : along;
        restZ[index] = LID_Z;
      }
    }
    const x = restX.slice();
    const y = restY.slice();
    const z = restZ.slice();
    const px = restX.slice();
    const py = restY.slice();
    const pz = restZ.slice();
    const pinned = new Uint8Array(nodeCount);
    const strip = new Uint8Array(nodeCount);
    for (let row = 0; row < rowCount; row += 1) {
      const region = Math.floor(row / rowsInRegion);
      const localRow = row % rowsInRegion;
      const isTop = region === 0;
      const isBottom = region === regionCount - 1;
      const isStrip = !isTop && !isBottom;
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        if (isStrip) strip[index] = 1;
        // Only the sides parallel to the perforation line are fixed, so the
        // torn panels can swing open like box flaps.
        const atParallelSide = (isTop && localRow === 0)
          || (isBottom && localRow === rowsInRegion - 1);
        if (atParallelSide) pinned[index] = 1;
      }
    }

    const links: WallCardLink[] = [];
    const linkMap = new Map<number, number>();
    const addInternal = (a: number, b: number): number => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * nodeCount + hi;
      const existing = linkMap.get(key);
      if (existing !== undefined) return existing;
      const index = links.length;
      linkMap.set(key, index);
      links.push({
        a: lo,
        b: hi,
        rest: Math.hypot(restX[lo] - restX[hi], restY[lo] - restY[hi], restZ[lo] - restZ[hi]),
        alive: true,
        weak: false,
        tearGap: 0,
        damage: 0,
      });
      return index;
    };
    const triangles: WallCardTriangle[] = [];
    for (let region = 0; region < regionCount; region += 1) {
      const rowStart = region * rowsInRegion;
      for (let row = 0; row < rowsInRegion - 1; row += 1) {
        for (let col = 0; col < colsSeg; col += 1) {
          const a = (rowStart + row) * cols + col;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          const ab = addInternal(a, b);
          const ac = addInternal(a, c);
          const bc = addInternal(b, c);
          const bd = addInternal(b, d);
          const cd = addInternal(c, d);
          triangles.push({ a, b: c, c: b, ab: ac, bc, ca: ab });
          triangles.push({ a: b, b: c, c: d, ab: bc, bc: cd, ca: bd });
        }
      }
      // Cross-links keep every cardboard piece stiff: it can flex slightly,
      // but resists bending like thick cardboard.
      const first = rowStart * cols;
      const lastRow = (rowStart + rowsInRegion - 1) * cols;
      addInternal(first, lastRow + colsSeg);
      addInternal(first + colsSeg, lastRow);
      addInternal(first, lastRow);
      addInternal(first + colsSeg, lastRow + colsSeg);
      for (let col = 0; col < cols; col += 1) {
        const topNode = first + col;
        const bottomNode = lastRow + col;
        const skewRight = Math.min(colsSeg, col + 2);
        const skewLeft = Math.max(0, col - 2);
        addInternal(topNode, lastRow + skewRight);
        addInternal(topNode, lastRow + skewLeft);
        addInternal(bottomNode, first + skewRight);
        addInternal(bottomNode, first + skewLeft);
      }
    }
    const seams: number[][] = [];
    for (let seam = 0; seam < regionCount - 1; seam += 1) {
      const aRow = (seam + 1) * rowsInRegion - 1;
      const bRow = (seam + 1) * rowsInRegion;
      const seamLinks: number[] = [];
      for (let col = 0; col < cols; col += 1) {
        const a = aRow * cols + col;
        const b = bRow * cols + col;
        seamLinks.push(links.length);
        links.push({
          a,
          b,
          rest: 0,
          alive: true,
          weak: true,
          tearGap: 0.26 + Math.random() * 0.08,
          damage: 0,
        });
      }
      seams.push(seamLinks);
    }
    const stripNodeIds: number[] = [];
    for (let i = 0; i < nodeCount; i += 1) {
      if (strip[i]) stripNodeIds.push(i);
    }
    const stripSet = new Set(stripNodeIds);
    const stripLinkIds: number[] = [];
    for (let linkId = 0; linkId < links.length; linkId += 1) {
      const link = links[linkId];
      if (!link.weak && stripSet.has(link.a) && stripSet.has(link.b)) {
        stripLinkIds.push(linkId);
      }
    }

    const positions = new Float32Array(nodeCount * 3);
    const uvs = new Float32Array(nodeCount * 2);
    for (let i = 0; i < nodeCount; i += 1) {
      positions[i * 3] = restX[i];
      positions[i * 3 + 1] = restY[i];
      positions[i * 3 + 2] = restZ[i];
      uvs[i * 2] = 0.5 + restX[i] / UV_SPAN_X;
      uvs[i * 2 + 1] = 0.5 + restY[i] / UV_SPAN_Y;
    }
    const indices: number[] = [];
    for (const triangle of triangles) {
      indices.push(triangle.a, triangle.b, triangle.c);
    }
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(positions, 3);
    position.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', position);
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: boxColor,
      map: this.surface.boxMap,
      roughness: 0.68,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);

    // Cardboard thickness: a darker back face plus thin edge strips around
    // every cardboard panel (including both sides of each perforation seam).
    // This keeps the perforated lid looking like cardboard when it lifts and
    // tears instead of a paper-thin plane.
    const thickness = WALL_CARD_THICKNESS;
    const backPositions = new Float32Array(nodeCount * 3);
    for (let i = 0; i < nodeCount; i += 1) {
      backPositions[i * 3] = restX[i];
      backPositions[i * 3 + 1] = restY[i];
      backPositions[i * 3 + 2] = restZ[i] - thickness;
    }
    const backGeometry = new THREE.BufferGeometry();
    const backPosition = new THREE.BufferAttribute(backPositions, 3);
    backPosition.setUsage(THREE.DynamicDrawUsage);
    backGeometry.setAttribute('position', backPosition);
    backGeometry.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(), 2));
    backGeometry.setIndex(indices.slice());
    backGeometry.computeVertexNormals();
    const backMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(boxColor).multiplyScalar(0.82),
      map: this.surface.boxMap,
      roughness: 0.76,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const backMesh = new THREE.Mesh(backGeometry, backMaterial);
    backMesh.frustumCulled = false;
    backMesh.renderOrder = 2;
    backMesh.castShadow = true;
    backMesh.receiveShadow = true;
    root.add(backMesh);

    const sideEdges: Array<[number, number]> = [];
    for (let region = 0; region < regionCount; region += 1) {
      const rowStart = region * rowsInRegion;
      const rowEnd = rowStart + rowsInRegion - 1;
      for (let col = 0; col < colsSeg; col += 1) {
        sideEdges.push([rowStart * cols + col, rowStart * cols + col + 1]);
        sideEdges.push([rowEnd * cols + col, rowEnd * cols + col + 1]);
      }
      for (let row = 0; row < rowsInRegion - 1; row += 1) {
        sideEdges.push([(rowStart + row) * cols, (rowStart + row + 1) * cols]);
        sideEdges.push([(rowStart + row) * cols + colsSeg, (rowStart + row + 1) * cols + colsSeg]);
      }
    }
    const sidePositions = new Float32Array(sideEdges.length * 4 * 3);
    const sideIndices: number[] = [];
    for (let edge = 0; edge < sideEdges.length; edge += 1) {
      const base = edge * 4;
      sideIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const sideGeometry = new THREE.BufferGeometry();
    const sidePosition = new THREE.BufferAttribute(sidePositions, 3);
    sidePosition.setUsage(THREE.DynamicDrawUsage);
    sideGeometry.setAttribute('position', sidePosition);
    sideGeometry.setIndex(sideIndices);
    const sideMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(boxColor).multiplyScalar(0.88),
      roughness: 0.8,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const sideMesh = new THREE.Mesh(sideGeometry, sideMaterial);
    sideMesh.frustumCulled = false;
    sideMesh.renderOrder = 2;
    sideMesh.castShadow = true;
    sideMesh.receiveShadow = true;
    root.add(sideMesh);

    // Perforation dots are a decal attached to the seam nodes, not a separate
    // strip: it stretches/moves with the seam and disappears on opening.
    const segmentCount = seams.length * colsSeg;
    const overlayPositions = new Float32Array(segmentCount * 4 * 3);
    const overlayUvs = new Float32Array(segmentCount * 4 * 2);
    const overlayIndices: number[] = [];
    for (let seam = 0; seam < seams.length; seam += 1) {
      for (let seg = 0; seg < colsSeg; seg += 1) {
        const base = (seam * colsSeg + seg) * 4;
        overlayIndices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        const along0 = -cardLongSpan / 2 + (seg / colsSeg) * cardLongSpan;
        const along1 = -cardLongSpan / 2 + ((seg + 1) / colsSeg) * cardLongSpan;
        const u0 = along0 / 0.42;
        const u1 = along1 / 0.42;
        overlayUvs.set([u0, 0, u0, 1, u1, 0, u1, 1], base * 2);
      }
    }
    const overlayGeometry = new THREE.BufferGeometry();
    const overlayPosition = new THREE.BufferAttribute(overlayPositions, 3);
    overlayPosition.setUsage(THREE.DynamicDrawUsage);
    overlayGeometry.setAttribute('position', overlayPosition);
    overlayGeometry.setAttribute('uv', new THREE.BufferAttribute(overlayUvs, 2));
    overlayGeometry.setIndex(overlayIndices);
    const overlayMaterial = new THREE.MeshBasicMaterial({
      map: this.dashLineTexture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const overlayMesh = new THREE.Mesh(overlayGeometry, overlayMaterial);
    overlayMesh.frustumCulled = false;
    overlayMesh.renderOrder = 4;
    root.add(overlayMesh);

    const card: WallCardState = {
      cols,
      rowsHalf: rowsInRegion,
      nodeCount,
      horizontal,
      longSpan,
      acrossSpan,
      restX,
      restY,
      restZ,
      x,
      y,
      z,
      px,
      py,
      pz,
      pinned,
      strip,
      grabbed: new Uint8Array(nodeCount),
      grabOffX: new Float32Array(nodeCount),
      grabOffY: new Float32Array(nodeCount),
      links,
      triangles,
      indexDirty: false,
      seams,
      fronts: seams.map(() => ({ left: 0, right: 0 })),
      geometry,
      position,
      mesh,
      material,
      thickness,
      backGeometry,
      backPosition,
      backMesh,
      backMaterial,
      sideGeometry,
      sidePosition,
      sideMesh,
      sideMaterial,
      sideEdges,
      tornCols: new Uint8Array(cols),
      tearStart: Math.floor(cols / 2),
      tearFraction: 0,
      openTime: 0,
      openAngle: 0,
      stripNodeIds,
      stripLinkIds,
      overlayGeometry,
      overlayPosition,
      overlayMesh,
    };
    this.updateWallCardGeometry(card);
    this.wallCard = card;
    return card;
  }

  private updateWallCardGeometry(card: WallCardState): void {
    for (let i = 0; i < card.nodeCount; i += 1) {
      card.position.setXYZ(i, card.x[i], card.y[i], card.z[i]);
      card.backPosition.setXYZ(i, card.x[i], card.y[i], card.z[i] - card.thickness);
    }
    card.position.needsUpdate = true;
    card.backPosition.needsUpdate = true;
    if (card.indexDirty) {
      const indices: number[] = [];
      for (const triangle of card.triangles) {
        if (card.links[triangle.ab].alive
          && card.links[triangle.bc].alive
          && card.links[triangle.ca].alive) {
          indices.push(triangle.a, triangle.b, triangle.c);
        }
      }
      card.geometry.setIndex(indices);
      card.backGeometry.setIndex(indices.slice());
      card.indexDirty = false;
    }
    card.geometry.computeVertexNormals();
    card.backGeometry.computeVertexNormals();
    for (let edgeIndex = 0; edgeIndex < card.sideEdges.length; edgeIndex += 1) {
      const [a, b] = card.sideEdges[edgeIndex];
      const base = edgeIndex * 4;
      const ax = card.x[a]; const ay = card.y[a]; const az = card.z[a];
      const bx = card.x[b]; const by = card.y[b]; const bz = card.z[b];
      card.sidePosition.setXYZ(base, ax, ay, az);
      card.sidePosition.setXYZ(base + 1, bx, by, bz);
      card.sidePosition.setXYZ(base + 2, bx, by, bz - card.thickness);
      card.sidePosition.setXYZ(base + 3, ax, ay, az - card.thickness);
    }
    card.sidePosition.needsUpdate = true;
    card.sideGeometry.computeVertexNormals();

    const halfWidth = 0.009;
    for (let seam = 0; seam < card.seams.length; seam += 1) {
      for (let seg = 0; seg < card.cols - 1; seg += 1) {
        const base = (seam * (card.cols - 1) + seg) * 4;
        const l0 = card.links[card.seams[seam][seg]];
        const l1 = card.links[card.seams[seam][seg + 1]];
        if (!l0.alive || !l1.alive) {
          const fallback = l0.alive ? l0 : l1;
          const cx = (card.x[fallback.a] + card.x[fallback.b]) / 2;
          const cy = (card.y[fallback.a] + card.y[fallback.b]) / 2;
          const cz = (card.z[fallback.a] + card.z[fallback.b]) / 2;
          for (let k = 0; k < 4; k += 1) {
            card.overlayPosition.setXYZ(base + k, cx, cy, cz);
          }
          continue;
        }
        const x0 = (card.x[l0.a] + card.x[l0.b]) / 2;
        const y0 = (card.y[l0.a] + card.y[l0.b]) / 2;
        const z0 = (card.z[l0.a] + card.z[l0.b]) / 2;
        const x1 = (card.x[l1.a] + card.x[l1.b]) / 2;
        const y1 = (card.y[l1.a] + card.y[l1.b]) / 2;
        const z1 = (card.z[l1.a] + card.z[l1.b]) / 2;
        const tx = x1 - x0;
        const ty = y1 - y0;
        const len = Math.hypot(tx, ty) || 1;
        const nx = -ty / len;
        const ny = tx / len;
        const z = Math.max(z0, z1) + 0.004;
        card.overlayPosition.setXYZ(base, x0 - nx * halfWidth, y0 - ny * halfWidth, z);
        card.overlayPosition.setXYZ(base + 1, x0 + nx * halfWidth, y0 + ny * halfWidth, z);
        card.overlayPosition.setXYZ(base + 2, x1 - nx * halfWidth, y1 - ny * halfWidth, z);
        card.overlayPosition.setXYZ(base + 3, x1 + nx * halfWidth, y1 + ny * halfWidth, z);
      }
    }
    card.overlayPosition.needsUpdate = true;
    card.overlayGeometry.computeVertexNormals();
  }

  private stepWallCard(returning = false, dt = 1 / 60): void {
    const card = this.wallCard;
    if (!card) return;
    if (returning) {
      card.tornCols.fill(0);
      card.tearFraction = 0;
      card.openTime = 0;
      card.openAngle = 0;
      for (const link of card.links) {
        if (link.weak) {
          link.alive = true;
          link.damage = 0;
        }
      }
      this.layoutWallCard(card, false, 0);
      this.updateWallCardGeometry(card);
      return;
    }

    if (this.wallMode !== 'opening') {
      if (card.stripNodeIds.length > 0) {
        // Double perforation: the pull-strip is a real Verlet polygon mesh,
        // grabbed by the pointer and torn away from its seam anchors.
        this.stepWallStripTear(card, dt);
        this.updateWallCardGeometry(card);
        return;
      }
      // Single perforation (no strip): tear progressively along the line from
      // the grab column outward, like pulling a sheet of wrapping paper.
      const dragMag = Math.hypot(this.wallDragDx, this.wallDragDy);
      const target = clamp01((dragMag - 0.03) / 0.56);
      const desired = target > 0.005
        ? Math.max(1, Math.round(target * card.cols))
        : 0;
      const order: Array<[number, number]> = [];
      for (let col = 0; col < card.cols; col += 1) {
        order.push([Math.abs(col - card.tearStart), col]);
      }
      order.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
      card.tornCols.fill(0);
      for (let k = 0; k < desired && k < order.length; k += 1) {
        card.tornCols[order[k][1]] = 1;
      }
      for (const seam of card.seams) {
        for (let col = 0; col < card.cols; col += 1) {
          const link = card.links[seam[col]];
          link.alive = card.tornCols[col] === 0;
          if (!link.alive) link.damage = 1;
        }
      }
      card.tearFraction = card.cols > 0 ? desired / card.cols : 0;
      const peelLift = 0.03 + 0.07 * card.tearFraction;
      this.layoutWallCard(card, false, peelLift, this.wallDragDx, this.wallDragDy);
    } else {
      // Opening: finish the tear and swing the cardboard flaps open rigidly
      // around their outer hinges (no stretching or rubber-banding).
      card.openTime += dt;
      const progress = clamp01(card.openTime / 0.58);
      card.openAngle = easeOutCubic(progress) * 1.48;
      card.tornCols.fill(1);
      card.tearFraction = 1;
      for (const seam of card.seams) {
        for (const linkId of seam) {
          const link = card.links[linkId];
          link.alive = false;
          link.damage = 1;
        }
      }
      this.layoutWallCard(card, true, 0);
      this.stepWallStrip(card);
    }
    this.updateWallCardGeometry(card);
  }

  /**
   * Analytic cardboard pose: during dragging only the freshly torn seam edge
   * peels up locally; when opening, whole panels rotate around their pinned
   * outer edges. This replaces the old soft-body simulation that could
   * stretch the lid wildly.
   */
  private layoutWallCard(
    card: WallCardState,
    opening: boolean,
    peelLift: number,
    dragX = 0,
    dragY = 0,
  ): void {
    const rowsInRegion = card.rowsHalf;
    const totalRows = Math.floor(card.nodeCount / card.cols);
    const regionCount = Math.max(2, Math.floor(totalRows / rowsInRegion));
    let tornMin = card.cols;
    let tornMax = -1;
    for (let col = 0; col < card.cols; col += 1) {
      if (card.tornCols[col]) {
        if (col < tornMin) tornMin = col;
        if (col > tornMax) tornMax = col;
      }
    }

    for (let row = 0; row < totalRows; row += 1) {
      const region = Math.floor(row / rowsInRegion);
      const isStrip = regionCount > 2 && region > 0 && region < regionCount - 1;
      for (let col = 0; col < card.cols; col += 1) {
        const i = row * card.cols + col;
        const rx = card.restX[i];
        const ry = card.restY[i];
        let x = rx;
        let y = ry;
        let z = card.restZ[i];
        const acrossRest = card.horizontal ? ry : rx;
        const longRest = card.horizontal ? rx : ry;

        if (opening) {
          // The middle strip (if any) is simulated as a physical polygon mesh
          // separately in stepWallStrip; only the outer cardboard panels are
          // laid out analytically here.
          if (isStrip) continue;
          const isTopPanel = region === 0;
          const hingeRow = isTopPanel ? 0 : totalRows - 1;
          const hingeIdx = hingeRow * card.cols + col;
          const hingeAcross = card.horizontal ? card.restY[hingeIdx] : card.restX[hingeIdx];
          const midRow = region * rowsInRegion + Math.floor((rowsInRegion - 1) / 2);
          const midIdx = midRow * card.cols + col;
          const midAcross = card.horizontal ? card.restY[midIdx] : card.restX[midIdx];
          const sign = Math.sign(midAcross - hingeAcross) || (isTopPanel ? -1 : 1);
          const theta = sign * card.openAngle;
          const delta = acrossRest - hingeAcross;
          const newAcross = hingeAcross + delta * Math.cos(theta);
          z = card.restZ[i] + delta * Math.sin(theta);
          if (card.horizontal) {
            y = newAcross;
            x = longRest;
          } else {
            x = newAcross;
            y = longRest;
          }
        } else if (peelLift > 0 && tornMin <= tornMax) {
          let colWeight = 0;
          if (col >= tornMin && col <= tornMax) colWeight = 1;
          else if (col === tornMin - 1 || col === tornMax + 1) colWeight = 0.35;
          if (colWeight > 0) {
            if (isStrip) {
              // The torn pull-strip is visibly grabbed: it lifts and follows
              // the pointer while its unbroken ends stay on the perforation.
              const follow = Math.min(1, colWeight);
              x += dragX * 0.85 * follow;
              y += dragY * 0.85 * follow;
              z += peelLift * 2.2 * colWeight + 0.04 * colWeight;
            } else {
              const isTopPanel = region === 0;
              const hingeRow = isTopPanel ? 0 : totalRows - 1;
              const hingeIdx = hingeRow * card.cols + col;
              const hingeAcross = card.horizontal ? card.restY[hingeIdx] : card.restX[hingeIdx];
              const seamRow = isTopPanel
                ? rowsInRegion - 1
                : region * rowsInRegion;
              const seamIdx = seamRow * card.cols + col;
              const seamAcross = card.horizontal ? card.restY[seamIdx] : card.restX[seamIdx];
              const depth = Math.max(0.001, Math.abs(seamAcross - hingeAcross));
              const norm = clamp01(Math.abs(acrossRest - hingeAcross) / depth);
              z += peelLift * colWeight * Math.pow(norm, 1.7);
            }
          }
        }

        card.x[i] = x;
        card.y[i] = y;
        card.z[i] = z;
        card.px[i] = x;
        card.py[i] = y;
        card.pz[i] = z;
      }
    }
  }

  private stepWallStripTear(card: WallCardState, dt: number): void {
    const dragMag = Math.hypot(this.wallDragDx, this.wallDragDy);
    const damping = 0.93;
    const gravity = 0.0017;
    const targetZ = LID_Z + 0.025 + Math.min(0.36, dragMag * 0.85);
    for (const i of card.stripNodeIds) {
      if (card.grabbed[i]) {
        const tx = this.wallDragStartX + this.wallDragDx + card.grabOffX[i];
        const ty = this.wallDragStartY + this.wallDragDy + card.grabOffY[i];
        const oldX = card.x[i];
        const oldY = card.y[i];
        const oldZ = card.z[i];
        card.x[i] += (tx - card.x[i]) * 0.36;
        card.y[i] += (ty - card.y[i]) * 0.36;
        card.z[i] += (targetZ - card.z[i]) * 0.32;
        card.px[i] = oldX;
        card.py[i] = oldY;
        card.pz[i] = oldZ;
      } else {
        const vx = (card.x[i] - card.px[i]) * damping;
        const vy = (card.y[i] - card.py[i]) * damping;
        const vz = (card.z[i] - card.pz[i]) * damping;
        card.px[i] = card.x[i];
        card.py[i] = card.y[i];
        card.pz[i] = card.z[i];
        card.x[i] += vx;
        card.y[i] += vy;
        card.z[i] += vz - gravity;
      }
    }
    for (let iteration = 0; iteration < 8; iteration += 1) {
      for (const linkId of card.stripLinkIds) {
        const link = card.links[linkId];
        const a = link.a;
        const b = link.b;
        const dx = card.x[b] - card.x[a];
        const dy = card.y[b] - card.y[a];
        const dz = card.z[b] - card.z[a];
        const distance = Math.hypot(dx, dy, dz);
        if (distance < 1e-8) continue;
        const correction = (distance - link.rest) / distance * 0.5;
        card.x[a] += dx * correction;
        card.y[a] += dy * correction;
        card.z[a] += dz * correction;
        card.x[b] -= dx * correction;
        card.y[b] -= dy * correction;
        card.z[b] -= dz * correction;
      }
    }
    const clampedDt = Math.min(2.2, Math.max(0.35, dt * 60));
    let total = 0;
    let broken = 0;
    for (const seam of card.seams) {
      for (let col = 0; col < card.cols; col += 1) {
        const link = card.links[seam[col]];
        total += 1;
        if (!link.alive) {
          broken += 1;
          continue;
        }
        const stripNode = card.strip[link.a] ? link.a : link.b;
        const anchorNode = stripNode === link.a ? link.b : link.a;
        const ax = card.restX[anchorNode];
        const ay = card.restY[anchorNode];
        const az = card.restZ[anchorNode];
        let dx = card.x[stripNode] - ax;
        let dy = card.y[stripNode] - ay;
        let dz = card.z[stripNode] - az;
        const gap = Math.hypot(dx, dy, dz);
        if (gap > 0.07) {
          link.damage += Math.min(0.35, (gap - 0.07) * 3.4) * clampedDt;
        }
        if (gap > link.tearGap) link.damage = 1;
        if (link.damage >= 1) {
          link.alive = false;
          broken += 1;
          continue;
        }
        // Alive perforation links hold the strip softly to the seam; under a
        // strong pull they stretch and eventually reach their tear threshold.
        const pull = 0.18;
        card.x[stripNode] -= dx * pull;
        card.y[stripNode] -= dy * pull;
        card.z[stripNode] -= dz * pull;
        dx = 0; dy = 0; dz = 0;
        void dx; void dy; void dz;
      }
    }
    for (let col = 0; col < card.cols; col += 1) {
      let allDead = card.seams.length > 0;
      for (const seam of card.seams) {
        if (card.links[seam[col]].alive) {
          allDead = false;
          break;
        }
      }
      card.tornCols[col] = allDead ? 1 : 0;
    }
    card.tearFraction = total > 0 ? broken / total : 0;
  }

  private stepWallStrip(card: WallCardState): void {
    if (card.stripNodeIds.length === 0) return;
    const damping = 0.988;
    const gravity = 0.0015;
    for (const i of card.stripNodeIds) {
      const vx = (card.x[i] - card.px[i]) * damping;
      const vy = (card.y[i] - card.py[i]) * damping;
      const vz = (card.z[i] - card.pz[i]) * damping;
      card.px[i] = card.x[i];
      card.py[i] = card.y[i];
      card.pz[i] = card.z[i];
      card.x[i] += vx;
      card.y[i] += vy;
      card.z[i] += vz - gravity;
    }
    // Keep the cardboard strip shape via its internal polygon links while it
    // flutters/tumbles physically.
    for (let iteration = 0; iteration < 8; iteration += 1) {
      for (const linkId of card.stripLinkIds) {
        const link = card.links[linkId];
        const a = link.a;
        const b = link.b;
        const dx = card.x[b] - card.x[a];
        const dy = card.y[b] - card.y[a];
        const dz = card.z[b] - card.z[a];
        const distance = Math.hypot(dx, dy, dz);
        if (distance < 1e-8) continue;
        const correction = (distance - link.rest) / distance * 0.5;
        card.x[a] += dx * correction;
        card.y[a] += dy * correction;
        card.z[a] += dz * correction;
        card.x[b] -= dx * correction;
        card.y[b] -= dy * correction;
        card.z[b] -= dz * correction;
      }
    }
  }

  beginWallDrag(x: number, y: number): void {
    if (!this.frontPanel) return;
    if (!this.wallTearOpen || !this.wallCard) {
      this.setWallDrag(0, 0);
      return;
    }
    this.wallMode = 'dragging';
    this.wallOffset.set(0, 0);
    this.wallDragStartX = x;
    this.wallDragStartY = y;
    this.wallDragDx = 0;
    this.wallDragDy = 0;
    this.wallCardActive = false;
    this.wallCardElapsed = 0;
    const card = this.wallCard;
    const alongPos = card.horizontal ? x : y;
    const colTarget = Math.max(0, Math.min(
      card.cols - 1,
      Math.round(((alongPos + card.longSpan / 2) / card.longSpan) * (card.cols - 1)),
    ));
    card.tearStart = colTarget;
    card.tornCols.fill(0);
    card.tearFraction = 0;
    card.openTime = 0;
    card.openAngle = 0;
    card.grabbed.fill(0);
    card.overlayMesh.visible = true;
    for (const link of card.links) {
      link.alive = true;
      link.damage = 0;
    }
    this.layoutWallCard(card, false, 0);
    if (card.stripNodeIds.length > 0) {
      for (const i of card.stripNodeIds) {
        const col = i % card.cols;
        if (Math.abs(col - colTarget) <= 1) {
          card.grabbed[i] = 1;
          card.grabOffX[i] = card.restX[i] - x;
          card.grabOffY[i] = card.restY[i] - y;
        } else {
          card.grabbed[i] = 0;
        }
        card.x[i] = card.restX[i];
        card.y[i] = card.restY[i];
        card.z[i] = card.restZ[i];
        card.px[i] = card.x[i];
        card.py[i] = card.y[i];
        card.pz[i] = card.z[i];
      }
    }
    this.updateWallCardGeometry(card);
  }

  wallTearStarted(): boolean {
    if (!this.wallTearOpen || !this.wallCard) return false;
    const card = this.wallCard;
    for (const seam of card.seams) {
      for (const linkId of seam) {
        if (!card.links[linkId].alive) return true;
      }
    }
    return false;
  }

  wallOpenProgress(): number {
    if (!this.wallTearOpen || !this.wallCard) return 0;
    return clamp01(this.wallCard.tearFraction);
  }

  setWallDrag(dx: number, dy: number): void {
    if (!this.frontPanel) return;
    if (this.wallMode === 'opening' || this.wallMode === 'returning') return;
    this.wallMode = 'dragging';
    this.wallOffset.set(dx, dy);
    if (this.wallTearOpen && this.wallCard) {
      this.wallDragDx = dx;
      this.wallDragDy = dy;
      if (Math.hypot(dx, dy) > 0.012) this.wallCardActive = true;
      return;
    }
    this.frontPanel.position.set(dx, dy, LID_Z + LID_LIFT);
  }

  returnWall(): void {
    if (this.wallMode !== 'dragging') return;
    this.wallMode = 'returning';
    this.wallFrom.copy(this.wallOffset);
    this.wallT = 0;
    if (this.wallTearOpen && this.wallCard) {
      const card = this.wallCard;
      card.grabbed.fill(0);
      card.tornCols.fill(0);
      card.tearFraction = 0;
      card.openTime = 0;
      card.openAngle = 0;
      card.overlayMesh.visible = true;
      for (const link of card.links) {
        link.alive = true;
        link.damage = 0;
      }
      card.indexDirty = true;
      this.wallCardActive = false;
      this.layoutWallCard(card, false, 0);
      this.updateWallCardGeometry(card);
    }
  }

  beginBoxlessReveal(): void {
    this.wallMode = 'idle';
    this.revealActive = true;
    this.revealTime = 0;
    this.revealDelay = 0;
    if (this.gift) {
      const colors = [...this.gift.palette.confetti, this.gift.palette.accent, this.gift.palette.item];
      const origin = this.worldPoint.set(0, BOX_Y, 0.55).applyMatrix4(this.stage.matrixWorld);
      this.particles.spawnConfetti(origin.x, origin.y, origin.z, colors, this.lowTier ? 18 : 32);
    }
    this.kick(0.9);
  }

  openWall(dx: number, dy: number): void {
    if (!this.frontPanel || this.wallMode === 'opening') return;
    this.wallMode = 'opening';
    // The nested box is already present in the cavity before the lid opens.
    this.wallT = 0;
    this.wallCardElapsed = 0;
    this.wallFrom.copy(this.wallOffset);
    const length = Math.hypot(dx, dy);
    let ux = 1;
    let uy = 0;
    if (length > 1e-4) {
      ux = dx / length;
      uy = dy / length;
    }
    this.wallTarget.set(ux * 3.9, uy * 3.9);
    if (this.wallTearOpen && this.wallCard) {
      const card = this.wallCard;
      card.grabbed.fill(0);
      card.overlayMesh.visible = false;
      card.openTime = 0;
      card.openAngle = 0;
      card.tornCols.fill(1);
      card.tearFraction = 1;
      for (const link of card.links) {
        if (link.weak) {
          link.alive = false;
          link.damage = 1;
        }
      }
      const force = Math.max(0.4, Math.min(1.2, length / 0.28));
      const halfW = Math.max(0.2, (this.gift?.box.width ?? 1.2) / 2);
      const halfH = Math.max(0.2, (this.gift?.box.height ?? 1.0) / 2);
      for (const i of card.stripNodeIds) {
        const rx = card.restX[i] / halfW;
        const ry = card.restY[i] / halfH;
        const curVx = card.x[i] - card.px[i];
        const curVy = card.y[i] - card.py[i];
        const curVz = card.z[i] - card.pz[i];
        const vx = curVx * 0.6 + (ux * 0.012 * force + (-ry) * 0.003) * 0.5;
        const vy = curVy * 0.6 + (uy * 0.012 * force + rx * 0.003) * 0.5;
        const vz = curVz * 0.6 + (0.028 * force + Math.abs(rx) * 0.008) * 0.5;
        card.px[i] = card.x[i] - vx;
        card.py[i] = card.y[i] - vy;
        card.pz[i] = card.z[i] - vz;
      }
      this.layoutWallCard(card, true, 0);
      this.updateWallCardGeometry(card);
      this.wallCardActive = true;
    }

    this.revealActive = true;
    this.revealTime = 0;
    // Keep the item inside the box until the lid has slid away; otherwise a
    // painting rises through the still-closing lid and visibly pokes out of it.
    this.revealDelay = this.wallTearOpen ? 0.32 : 0.44;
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

    // Snow melts away exactly where the wrapping tears open.
    if (this.snowMesh && this.snowTexture && this.snowCtx && this.snowCanvas) {
      let snowChanged = false;
      const snowEvents = events.slice(0, 10);
      for (const event of snowEvents) {
        if (this.eraseSnowCluster(event.x, event.y, 0.13, true)) snowChanged = true;
      }
      if (snowChanged) {
        this.snowTexture.needsUpdate = true;
        this.snowRemaining = this.measureSnow(this.snowCtx, this.snowCanvas.width);
        if (this.snowRemaining <= Math.max(0.03, this.snowInitial * 0.45)) {
          this.sweepAwaySnow();
        }
      }
    }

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
  }

  update(dt: number): void {
    this.kickTime += dt;
    this.holoTime += dt;
    for (const uniform of this.holoTimeUniforms) {
      uniform.value = this.holoTime;
    }
    if (this.treeVisible) {
      this.updateTree(dt);
      const treeBlend = 1 - Math.exp(-dt * 10);
      this.cameraFocus.lerp(this.desiredFocus, treeBlend);
      this.cameraDistance += (this.desiredDistance - this.cameraDistance) * treeBlend;
      this.applyCamera();
      return;
    }
    this.particles.update(dt);

    this.updateWrapperFade(dt);
    this.updateBoxUnwrap(dt);
    this.updateDissolve(dt);
    this.updateBoxlessShellFade(dt);
    this.updateSnow(dt);
    this.updateRibbon(dt);
    this.syncWrapper(dt);
    this.updateWall(dt);
    const inspectBlend = 1 - Math.exp(-dt * 14);
    this.inspectYaw += (this.targetInspectYaw - this.inspectYaw) * inspectBlend;
    this.inspectPitch += (this.targetInspectPitch - this.inspectPitch) * inspectBlend;
    this.updateItemReveal(dt);
    const blend = 1 - Math.exp(-dt * 10);
    this.cameraFocus.lerp(this.desiredFocus, blend);
    this.cameraDistance += (this.desiredDistance - this.cameraDistance) * blend;
    this.applyCamera();
    this.updateShimmer(dt);
    this.updateSnowSparkles(dt);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
    if (this.treeVisible) return;
    let anyGlint = false;
    for (const glint of this.shimmerSprites) {
      if (glint.sprite.visible) {
        anyGlint = true;
        break;
      }
    }
    if (!anyGlint) {
      for (const sparkle of this.snowSparkles) {
        if (sparkle.sprite.visible) {
          anyGlint = true;
          break;
        }
      }
    }
    if (!anyGlint) return;
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.shimmerScene, this.shimmerCamera);
    this.renderer.autoClear = autoClear;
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
    if (this.treeVisible) {
      this.fitTreeCamera(instant);
      return;
    }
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
    const opacity = 1 - t * t;
    this.wrapperMaterial.opacity = opacity;
    if (this.fringeMaterial) this.fringeMaterial.opacity = opacity;
    if (this.wrapperShadowMaterial) this.wrapperShadowMaterial.opacity = opacity;
    if (t >= 1) {
      this.wrapperMesh.visible = false;
      if (this.fringeMesh) this.fringeMesh.visible = false;
      if (this.wrapperShadowMesh) this.wrapperShadowMesh.visible = false;
      this.wrapperFadeActive = false;
      this.wrapperMaterial.opacity = 0;
      if (this.fringeMaterial) this.fringeMaterial.opacity = 0;
    }
  }

  private updateWall(dt: number): void {
    if (!this.frontPanel) return;

    if (this.wallTearOpen && this.wallCard) {
      const card = this.wallCard;
      if (this.wallMode === 'returning') {
        this.wallT += dt;
        this.stepWallCard(true, dt);
        let maxOffset = 0;
        for (let i = 0; i < card.nodeCount; i += 1) {
          maxOffset = Math.max(
            maxOffset,
            Math.hypot(
              card.x[i] - card.restX[i],
              card.y[i] - card.restY[i],
              card.z[i] - card.restZ[i],
            ),
          );
        }
        if (this.wallT >= 0.32 || maxOffset < 0.006) {
          for (let i = 0; i < card.nodeCount; i += 1) {
            card.x[i] = card.restX[i];
            card.y[i] = card.restY[i];
            card.z[i] = card.restZ[i];
            card.px[i] = card.x[i];
            card.py[i] = card.y[i];
            card.pz[i] = card.z[i];
          }
          for (const link of card.links) {
            link.alive = true;
            link.damage = 0;
          }
          card.indexDirty = true;
          card.overlayMesh.visible = true;
          this.updateWallCardGeometry(card);
          this.wallMode = 'idle';
          this.wallT = 0;
          this.wallOffset.set(0, 0);
        }
        return;
      }
      if (this.wallMode === 'dragging') {
        if (this.wallCardActive) this.stepWallCard(false, dt);
        return;
      }
      if (this.wallMode === 'opening') {
        this.wallT += dt;
        this.wallCardElapsed += dt;
        this.stepWallCard(false, dt);
        if (this.wallCardElapsed >= 2.2) {
          this.wallMode = 'idle';
        }
        return;
      }
      return;
    }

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
      if (raw >= 1) {
        this.frontPanel.visible = false;
        this.wallMode = 'idle';
      }
    }
  }

  private updateItemReveal(dt: number): void {
    if (!this.revealActive || !this.itemGroup) return;
    if (this.revealDelay > 0) {
      this.revealDelay = Math.max(0, this.revealDelay - dt);
      return;
    }
    if (this.itemRevealAllowed) this.itemGroup.visible = true;
    this.revealTime += dt;
    const t = this.revealTime;
    const move = easeOutCubic(t / 0.72);
    this.itemGroup.position.lerpVectors(this.itemStartLocal, this.itemEndLocal, move);
    const scale = lerp(this.itemStartScale, this.itemEndScale, move);
    this.itemGroup.scale.setScalar(scale);
    if (this.itemIsPainting && this.itemTilt) {
      if (this.gift?.boxless) {
        const fade = 1 - clamp01((t - 0.08) / 0.32);
        const shadowMaterial = this.contactShadow.material as THREE.MeshBasicMaterial;
        shadowMaterial.opacity = CONTACT_SHADOW_OPACITY * fade;
        this.contactShadow.visible = fade > 0.01;
      }
      // Let the item float out lying flat first, then raise it to face the player.
      const stand = easeInOutCubic((t - 0.14) / 0.6);
      this.itemTilt.rotation.x = (Math.PI / 2) * stand;
      const settle = Math.max(0, t - 0.74);
      const damping = Math.exp(-settle * 5.5);
      if (this.gift?.item.kind === 'ornament') {
        // The bauble receives a slower, wider spin so the printed meme and
        // mirror reflections catch the light before it settles facing front.
        this.itemGroup.rotation.z = Math.sin(settle * 3.1) * Math.exp(-settle * 1.6) * 0.42
          + this.inspectYaw;
        this.itemGroup.rotation.x = Math.sin(settle * 2.4) * damping * 0.05 + this.inspectPitch;
      } else {
        this.itemGroup.rotation.z = Math.sin(settle * 7.5) * damping * 0.07 + this.inspectYaw;
        this.itemGroup.rotation.x = this.inspectPitch;
      }
      return;
    }
    const settle = t - 0.42;
    let baseYaw = 0;
    let basePitch = 0;
    if (settle > 0) {
      const damping = Math.exp(-settle * 5.5);
      baseYaw = Math.sin(settle * 9.5) * 0.2 * damping;
      basePitch = Math.sin(settle * 7.2 + 0.6) * 0.035 * damping;
    }
    this.itemGroup.rotation.z = baseYaw + this.inspectYaw;
    this.itemGroup.rotation.x = basePitch + this.inspectPitch;
  }

  private attachHoloToMaterial(
    material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
    strength: number,
    crease?: WrapperCreaseUniforms,
  ): void {
    const timeUniform = { value: this.holoTime };
    this.holoTimeUniforms.push(timeUniform);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uHoloTime = timeUniform;
      shader.uniforms.uHoloStrength = { value: strength };
      if (crease) {
        shader.uniforms.uCreaseMap = crease.map;
        shader.uniforms.uCreaseDir = crease.dir;
        shader.uniforms.uCreaseScale = crease.scale;
        shader.uniforms.uCreaseStrength = crease.strength;
      }
      const creaseVaryings = crease
        ? `
          attribute float creaseMask;
          varying vec2 vCreaseUv;
          varying float vCreaseMask;
          varying vec3 vCreaseTangent;
          varying vec3 vCreaseBitangent;
          uniform vec2 uCreaseDir;
          uniform vec2 uCreaseScale;`
        : '';
      const creaseVertex = crease
        ? `
          {
            vec2 creaseSheet = (uv - vec2(0.5)) * vec2(2.2, 1.6);
            vec2 creasePull = normalize(uCreaseDir + vec2(0.0001));
            vec2 creasePerp = vec2(-creasePull.y, creasePull.x);
            vec2 creaseAligned = vec2(
              dot(creaseSheet, creasePull),
              dot(creaseSheet, creasePerp)
            ) * uCreaseScale;
            vCreaseUv = creaseAligned * 1.35 + vec2(0.37, 0.61);
            vCreaseMask = creaseMask;
            vCreaseTangent = normalize((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
            vCreaseBitangent = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          }`
        : '';
      const creaseFragmentVaryings = crease
        ? `
          uniform sampler2D uCreaseMap;
          uniform float uCreaseStrength;
          varying vec2 vCreaseUv;
          varying float vCreaseMask;
          varying vec3 vCreaseTangent;
          varying vec3 vCreaseBitangent;`
        : '';
      const creaseFragmentPatch = crease
        ? `#include <normal_fragment_maps>
          {
            vec2 creaseUv = vCreaseUv;
            vec3 creaseN = texture2D(uCreaseMap, creaseUv).xyz * 2.0 - 1.0;
            float creaseMask = clamp(vCreaseMask, 0.0, 1.0);
            creaseN.xy *= uCreaseStrength * creaseMask;
            vec3 N = normal;
            // Smooth tangent frame from the sheet axes instead of screen-space
            // position derivatives, so neighbouring triangles never show seams
            // in the crease shading.
            vec3 T = normalize(vCreaseTangent - N * dot(N, vCreaseTangent));
            vec3 B0 = vCreaseBitangent - N * dot(N, vCreaseBitangent);
            vec3 B = normalize(B0 - T * dot(B0, T));
            if (dot(cross(T, B), N) < 0.0) B = -B;
            normal = normalize(T * creaseN.x + B * creaseN.y + N * creaseN.z);
          }`
        : '#include <normal_fragment_maps>';
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vHoloUv;
          varying vec3 vHoloWorldNormal;
          varying vec3 vHoloWorldView;
          varying vec3 vSheetNormal;${creaseVaryings}`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vHoloUv = uv;
          vHoloWorldNormal = normalize(mat3(modelMatrix) * normal);
          vHoloWorldView = normalize(cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz);
          vSheetNormal = normalize(normalMatrix * normal);${creaseVertex}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uHoloTime;
          uniform float uHoloStrength;
          varying vec2 vHoloUv;
          varying vec3 vHoloWorldNormal;
          varying vec3 vHoloWorldView;
          varying vec3 vSheetNormal;${creaseFragmentVaryings}`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          // Use the smooth physical sheet normal instead of DoubleSide winding
          // flips; folded/projected triangles and fringe strips then keep the
          // same lighting and holo gradient as the surrounding sheet.
          normal = normalize(vSheetNormal);
          nonPerturbedNormal = normal;
          faceDirection = 1.0;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          creaseFragmentPatch,
        )
        .replace(
          '#include <alphamap_fragment>',
          `#ifdef USE_ALPHAMAP
          {
            float alphaMaskSample = texture2D(alphaMap, vAlphaMapUv).g;
            if (alphaMaskSample < 0.35) discard;
          }
          #endif`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            vec3 holoWorldNormal = normalize(vHoloWorldNormal) * faceDirection;
            float holoFacing = clamp(dot(holoWorldNormal, normalize(vHoloWorldView)), 0.0, 1.0);
            float holoDiagonal = vHoloUv.x * 0.62 - vHoloUv.y * 0.46;
            float holoShift = holoDiagonal + (1.0 - holoFacing) * 0.5 + uHoloTime * 0.012;
            float holoBand = 0.5 + 0.5 * sin((holoShift * 0.95 + 0.12) * 6.2831853);
            float holoBand2 = 0.5 + 0.5 * sin((holoShift * 1.55 - 0.2) * 6.2831853);
            vec3 holoRainbow = 0.5 + 0.5 * cos(
              6.2831853 * (vec3(0.0, 0.33, 0.67) + holoShift * 1.15 + holoFacing * 0.35)
            );
            vec3 holoColor = mix(
              mix(vec3(0.97, 0.98, 1.0), holoRainbow, 0.36),
              mix(vec3(0.8, 0.95, 1.0), vec3(0.98, 0.85, 1.0), holoBand2),
              0.36
            );
            float holoAlpha = uHoloStrength
              * (0.065 + 0.24 * pow(holoBand, 1.7))
              * (0.85 + 0.3 * (1.0 - holoFacing));
            outgoingLight = mix(outgoingLight, holoColor, clamp(holoAlpha, 0.0, 0.58));
          }
          #include <opaque_fragment>`,
        );
    };
    material.customProgramCacheKey = () => (crease ? 'holo-cover-v2-crease' : 'holo-cover-v1');
    material.needsUpdate = true;
  }

  setUnderlayer(spec: WrapperSpec | null): void {
    this.clearUnderlayer();
    if (!spec || !this.gift) return;
    const preset = PRESETS[spec.presetId];
    const material = this.createCoverMaterial(preset, spec.palette, {
      transparent: false,
      vertexColors: false,
      side: THREE.FrontSide,
    }, spec.pattern, spec.patternShift);
    this.attachHoloToMaterial(material, 0.74);
    const underlayerGeometry = new THREE.PlaneGeometry(this.gift.box.width, this.gift.box.height);
    applyWorldUv(underlayerGeometry);
    const mesh = new THREE.Mesh(underlayerGeometry, material);
    mesh.position.set(0, BOX_Y, UNDERLAYER_Z);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2.4;
    this.stage.add(mesh);
    this.underlayerMesh = mesh;
    this.underlayerMaterial = material;
  }

  private clearUnderlayer(): void {
    if (this.underlayerMesh) {
      this.stage.remove(this.underlayerMesh);
      this.underlayerMesh.geometry.dispose();
    }
    if (this.underlayerMaterial) this.underlayerMaterial.dispose();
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
    material.map = this.surface.boxMap;
    material.bumpMap = this.surface.paperBump;
    material.bumpScale = 0.008;
    material.roughnessMap = this.surface.paperRough;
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

    const w = box.width;
    const h = box.height;
    const d = box.depth;
    const e = INNER_INSET;
    const boxless = gift.boxless;
    this.wallTearOpen = false;
    this.wallCard = null;
    this.wallCardActive = false;
    this.wallT = 0;
    let coverMat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial | null = null;
    let panel: THREE.Mesh | null = null;
    let frontMat: THREE.MeshStandardMaterial | null = null;
    this.boxBaseColor.setHex(gift.boxColor);
    this.boxlessShell = null;
    coverMat = this.createCoverMaterial(preset, palette, {
      transparent: false,
      vertexColors: true,
      side: THREE.FrontSide,
    }, outerSpec.pattern, outerSpec.patternShift);
    const wrapMat = coverMat;

    if (boxless) {
      // Boxless painting is wrapped into a thin parcel: the same wrap texture
      // also covers its side walls and bottom while the film is on.
      const shell = new THREE.Group();
      const shellDepth = BOXLESS_SHELL_DEPTH;
      const addShellWall = (
        geometry: THREE.BufferGeometry,
        x: number,
        y: number,
        z: number,
        rx: number,
        ry: number,
        face: WallFace,
      ): void => {
        applyBoxWrapUv(geometry, x, y, z, rx, ry, face, w, h, shellDepth);
        applyBoxShadingGradient(geometry, x, y, z, rx, ry, shellDepth);
        const mesh = new THREE.Mesh(geometry, wrapMat);
        mesh.position.set(x, y, z);
        mesh.rotation.set(rx, ry, 0);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        shell.add(mesh);
      };
      addShellWall(new THREE.PlaneGeometry(w, shellDepth), 0, h / 2, -shellDepth / 2, -Math.PI / 2, 0, 'top');
      addShellWall(new THREE.PlaneGeometry(w, shellDepth), 0, -h / 2, -shellDepth / 2, Math.PI / 2, 0, 'bottom');
      addShellWall(new THREE.PlaneGeometry(shellDepth, h), -w / 2, 0, -shellDepth / 2, 0, -Math.PI / 2, 'left');
      addShellWall(new THREE.PlaneGeometry(shellDepth, h), w / 2, 0, -shellDepth / 2, 0, Math.PI / 2, 'right');
      addShellWall(new THREE.PlaneGeometry(w, h), 0, 0, -shellDepth, 0, Math.PI, 'back');
      root.add(shell);
      this.boxlessShell = shell;
    } else {
      const innerMat = new THREE.MeshStandardMaterial({
        color: palette.boxInner,
        roughness: 0.92,
        metalness: 0,
        side: THREE.FrontSide,
      });
      frontMat = new THREE.MeshStandardMaterial({
        color: gift.boxColor,
        map: this.surface.boxMap,
        roughness: 0.66,
        metalness: 0.03,
        side: THREE.FrontSide,
        transparent: false,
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
        wrapFace?: WallFace,
      ): THREE.Mesh => {
        if (material === wrapMat && wrapFace) {
          applyBoxWrapUv(geometry, x, y, z, rx, ry, wrapFace, w, h, d);
          applyBoxShadingGradient(geometry, x, y, z, rx, ry, d);
        } else {
          applyWorldUv(geometry);
        }
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(x, y, z);
        mesh.rotation.set(rx, ry, 0);
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        root.add(mesh);
        return mesh;
      };

      addPlane(new THREE.PlaneGeometry(w, d), wrapMat, 0, h / 2, -d / 2, -Math.PI / 2, 0, true, 'top');
      addPlane(new THREE.PlaneGeometry(w, d), wrapMat, 0, -h / 2, -d / 2, Math.PI / 2, 0, true, 'bottom');
      addPlane(new THREE.PlaneGeometry(d, h), wrapMat, -w / 2, 0, -d / 2, 0, -Math.PI / 2, true, 'left');
      addPlane(new THREE.PlaneGeometry(d, h), wrapMat, w / 2, 0, -d / 2, 0, Math.PI / 2, true, 'right');
      addPlane(new THREE.PlaneGeometry(w, h), wrapMat, 0, 0, -d, 0, Math.PI, true, 'back');

      // Permanent cardboard rim around the front opening: closes the wall
      // thickness so an opened or torn lid never reveals a see-through gap,
      // especially on the hinge side of the punch-open card.
      const rimMat = new THREE.MeshStandardMaterial({
        color: gift.boxColor,
        map: this.surface.boxMap,
        roughness: 0.7,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      const rimZ = LID_Z - 0.0008;
      addPlane(new THREE.PlaneGeometry(w, e), rimMat, 0, h / 2 - e / 2, rimZ);
      addPlane(new THREE.PlaneGeometry(w, e), rimMat, 0, -h / 2 + e / 2, rimZ);
      addPlane(new THREE.PlaneGeometry(e, h - 2 * e), rimMat, -w / 2 + e / 2, 0, rimZ);
      addPlane(new THREE.PlaneGeometry(e, h - 2 * e), rimMat, w / 2 - e / 2, 0, rimZ);

      addPlane(new THREE.PlaneGeometry(w - 2 * e, h - 2 * e), innerMat, 0, 0, -d + e, 0, 0, false);
      addPlane(new THREE.PlaneGeometry(w - 2 * e, d - 2 * e), innerMat, 0, h / 2 - e, -d / 2, Math.PI / 2, 0, false);
      addPlane(new THREE.PlaneGeometry(w - 2 * e, d - 2 * e), innerMat, 0, -h / 2 + e, -d / 2, -Math.PI / 2, 0, false);
      addPlane(new THREE.PlaneGeometry(d - 2 * e, h - 2 * e), innerMat, -w / 2 + e, 0, -d / 2, 0, Math.PI / 2, false);
      addPlane(new THREE.PlaneGeometry(d - 2 * e, h - 2 * e), innerMat, w / 2 - e, 0, -d / 2, 0, -Math.PI / 2, false);

      this.wallTearOpen = Boolean(gift.tearOpen);
      if (this.wallTearOpen) {
        // Perforated tear-open card: perimeter stays fixed to the box, while a
        // narrow strip between two irregular perforation lines is torn out.
        const card = this.createWallCard(w, h, gift.boxColor, root);
        frontMat = card.material;
        panel = card.mesh as unknown as THREE.Mesh;
      } else {
        const panelGeometry = new THREE.PlaneGeometry(w, h);
        applyWorldUv(panelGeometry);
        panel = new THREE.Mesh(panelGeometry, frontMat);
        panel.position.set(0, 0, LID_Z);
        panel.castShadow = true;
        panel.receiveShadow = true;
        root.add(panel);
      }
    }

    const item = this.buildItem(gift.item, palette);
    item.updateMatrixWorld(true);
    const itemBounds = new THREE.Box3().setFromObject(item);
    const itemSize = itemBounds.getSize(new THREE.Vector3());
    const itemCenter = itemBounds.getCenter(new THREE.Vector3());
    item.position.sub(itemCenter);
    const fitX = (w - 2 * e - 0.04) / Math.max(0.001, itemSize.x);
    const fitDepth = (h - 2 * e - 0.04) / Math.max(0.001, itemSize.z);
    const fitY = (d - 2 * e - 0.03) / Math.max(0.001, itemSize.y);
    const isPainting = gift.item.kind === 'painting';
    const isOrnament = gift.item.kind === 'ornament';
    const isFigure = gift.item.kind === 'figure';
    const isUpright = isPainting || isOrnament || isFigure;
    if (isUpright) {
      // A painting or ornament keeps its real size in a normal box, but
      // shrinks to fit a small nested box on the way in, then returns to full
      // size on reveal.
      const paintFitX = (w - 2 * e - 0.04) / Math.max(0.001, itemSize.x);
      const paintFitY = (h - 2 * e - 0.04) / Math.max(0.001, itemSize.y);
      const paintFitZ = (d - 2 * e - 0.03) / Math.max(0.001, itemSize.z);
      this.itemStartScale = Math.max(0.2, Math.min(1, paintFitX, paintFitY, paintFitZ));
      this.itemEndScale = 1;
    } else {
      this.itemStartScale = Math.max(0.2, Math.min(1, fitX, fitDepth, fitY) * 0.95);
      this.itemEndScale = Math.min(1.55, Math.max(0.95, this.itemStartScale * 1.35));
    }
    if (boxless) {
      // Keep the whole frame behind the multi-layer underlayer plane
      // (UNDERLAYER_Z) so it cannot show through the second wrapping layer.
      this.itemStartLocal.set(0, 0, -0.085);
    } else if (isUpright) {
      // Centre the item in the depth of the box so it never pokes through the card.
      this.itemStartLocal.set(0, 0, (LID_Z - d + e) / 2);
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
    itemTilt.rotation.x = isUpright ? 0 : Math.PI / 2;
    itemTilt.add(item);
    const itemMount = new THREE.Group();
    itemMount.position.copy(this.itemStartLocal);
    itemMount.scale.setScalar(this.itemStartScale);
    itemMount.add(itemTilt);
    // With a second box inside, the outer gift item must never be shown.
    // Otherwise the item already sits inside the box before opening, hidden
    // by the opaque lid, and is visible as soon as the lid moves aside.
    this.itemRevealAllowed = !gift.inner;
    itemMount.visible = !gift.inner;
    root.add(itemMount);

    // Show the wrapped nested box sitting inside the outer box as soon as the
    // front card is removed, instead of an empty cavity.
    this.innerPreview = null;
    if (gift.inner && !boxless) {
      const inner = gift.inner;
      const innerLayer = inner.layers[0];
      const innerPreset = PRESETS[innerLayer.presetId];
      const innerMaterial = this.createCoverMaterial(innerPreset, innerLayer.palette, {
        transparent: false,
        vertexColors: false,
        side: THREE.FrontSide,
      }, innerLayer.pattern, innerLayer.patternShift);
      this.attachHoloToMaterial(innerMaterial, 0.75);
      const preview = new THREE.Group();
      const innerDepth = Math.min(inner.box.depth, Math.max(0.1, d - 2 * e - 0.025));
      const previewCenterZ = (LID_Z - d + e) / 2;
      const previewGeometry = new THREE.BoxGeometry(inner.box.width, inner.box.height, innerDepth);
      applyBoxWorldUv(previewGeometry);
      const previewMesh = new THREE.Mesh(previewGeometry, innerMaterial);
      previewMesh.castShadow = true;
      previewMesh.receiveShadow = true;
      preview.add(previewMesh);
      if (inner.ribbon) {
        const previewFallback = defaultRibbonLookFor(inner.boxColor, inner.palette);
        const previewRibbonMaterial = this.createRibbonMaterial(
          inner.ribbonStyle ?? previewFallback.style,
          inner.ribbonColor ?? previewFallback.color,
          inner.ribbonAccentColor ?? previewFallback.accent,
        );
        const previewBow = createStaticRibbonGroup(
          inner.box.width,
          inner.box.height,
          previewRibbonMaterial,
        );
        // Keep the bow behind the outer card so it can never show through it.
        const availableZ = Math.max(0.004, (LID_Z - 0.008 - previewCenterZ) - innerDepth / 2);
        const bowZScale = Math.max(0.1, Math.min(0.5, availableZ / 0.04));
        previewBow.position.set(0, 0, innerDepth / 2 - 0.001);
        previewBow.scale.set(1, 1, bowZScale);
        preview.add(previewBow);
      }
      // Centre the mini box in the depth of the outer cavity. It exists from
      // the start so dragging/opening the lid reveals a real box already in
      // place instead of spawning one once the opening threshold is reached.
      preview.position.set(0, 0, previewCenterZ);
      preview.visible = true;
      root.add(preview);
      this.innerPreview = preview;
    }

    this.boxRoot = root;
    this.itemGroup = itemMount;
    this.itemTilt = itemTilt;
    this.itemIsPainting = isUpright;
    this.frontPanel = panel;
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
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = CONTACT_SHADOW_OPACITY;
    this.contactShadow.position.set(0.02, BOX_Y - (boxless ? BOXLESS_SHELL_DEPTH + 0.008 : d + 0.03), 0.03);
    this.contactShadow.scale.set(
      (w + 0.06) / CONTACT_SHADOW_FOOTPRINT,
      (h + 0.06) / CONTACT_SHADOW_FOOTPRINT,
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
      case 'painting': {
        const photoIndex = spec.photos?.[0];
        const photoTexture = spec.customPhoto
          ? getCustomPhotoTexture(spec.customPhoto)
          : photoIndex === undefined
            ? null
            : getMemeTexture(photoIndex);
        group.add(createPaintingModel(photoTexture, palette.accent, this.envMap));
        break;
      }
      case 'ornament': {
        const ornament = createOrnamentModel({
          radius: 0.31,
          photos: spec.photos,
          customPhoto: spec.customPhoto,
          tint: spec.tint ?? palette.item,
          envMap: this.envMap,
        });
        group.add(ornament);
        break;
      }
      case 'figure': {
        const figureIndex = spec.photos?.[0] ?? 0;
        const figureTexture = spec.customPhoto
          ? getCustomPhotoTexture(spec.customPhoto)
          : getFigureTexture(figureIndex);
        group.add(createFigureModel(figureTexture, this.envMap));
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

  private buildSnow(gift: GiftSpec): void {
    this.disposeSnow();
    if (!gift.snow) return;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const blob = (cx: number, cy: number, rx: number, ry: number): void => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const gradient = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
      gradient.addColorStop(0.68, 'rgba(244, 250, 255, 0.95)');
      gradient.addColorStop(0.86, 'rgba(232, 244, 255, 0.72)');
      gradient.addColorStop(1, 'rgba(220, 235, 255, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Snow drifts stick to the edges and dust the middle; swiping or tearing
    // the wrapping erases the mask.
    for (let i = 0; i < 18; i += 1) {
      const alongX = i % 2 === 0;
      const edge = i % 4 < 2 ? 0.07 : 0.93;
      const along = 0.05 + Math.random() * 0.9;
      const cx = (alongX ? along : edge + (Math.random() - 0.5) * 0.16) * size;
      const cy = (alongX ? edge + (Math.random() - 0.5) * 0.16 : along) * size;
      blob(cx, cy, size * (0.1 + Math.random() * 0.09), size * (0.075 + Math.random() * 0.06));
    }
    for (let i = 0; i < 13; i += 1) {
      blob(
        size * (0.14 + Math.random() * 0.72),
        size * (0.14 + Math.random() * 0.72),
        size * (0.065 + Math.random() * 0.085),
        size * (0.05 + Math.random() * 0.065),
      );
    }
    for (let i = 0; i < 60; i += 1) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.45 + Math.random() * 0.45})`;
      ctx.beginPath();
      ctx.arc(Math.random() * size, Math.random() * size, 0.8 + Math.random() * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Make the snow cut at the wrapping boundary solid white instead of fading
    // to transparent on the outer slice of the canvas.
    const edgeImage = ctx.getImageData(0, 0, size, size);
    const edgeData = edgeImage.data;
    const border = 7;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dist = Math.min(x, size - 1 - x, y, size - 1 - y);
        if (dist >= border) continue;
        const offset = (y * size + x) * 4;
        const alpha = edgeData[offset + 3];
        if (alpha <= 8) continue;
        const t = 1 - dist / border;
        const blended = Math.min(255, Math.round(alpha + (255 - alpha) * Math.pow(t, 1.6) * 0.94));
        edgeData[offset] = 255;
        edgeData[offset + 1] = 255;
        edgeData[offset + 2] = 255;
        edgeData[offset + 3] = blended;
      }
    }
    ctx.putImageData(edgeImage, 0, 0);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;

    const boxW = gift.box.width;
    const boxH = gift.box.height;
    const image = ctx.getImageData(0, 0, size, size).data;
    const heightAt = (u: number, v: number): number => {
      const px = Math.max(0, Math.min(size - 1, Math.round(u * (size - 1))));
      const py = Math.max(0, Math.min(size - 1, Math.round((1 - v) * (size - 1))));
      const alpha = image[(py * size + px) * 4 + 3] / 255;
      const lump = 0.55 * fbm(u * 6.2 + 1.3, (1 - v) * 6.2 + 4.7, 3)
        + 0.45 * valueNoise(u * 13 + 5.1, (1 - v) * 13 + 2.9);
      return Math.pow(alpha, 1.12) * (0.018 + 0.044 * lump);
    };

    // Build a displaced surface instead of a flat card: the same snow mask
    // drives vertex height, so drifts read as soft 3D mounds under the lights.
    const segX = this.lowTier ? 30 : 52;
    const segY = this.lowTier ? 24 : 40;
    const geometry = new THREE.PlaneGeometry(boxW, boxH, segX, segY);
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i += 1) {
      position.setZ(i, heightAt(uv.getX(i), uv.getY(i)));
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();

    const material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.72,
      metalness: 0,
      color: 0xffffff,
      emissive: new THREE.Color(0xdfeeff),
      emissiveIntensity: 0.1,
      envMap: this.envMap,
      envMapIntensity: 0.55,
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, BOX_Y, 0.016);
    mesh.renderOrder = 4;
    this.stage.add(mesh);

    // Solid snow slice along the wrapping boundary so the cut edge stays
    // opaque white instead of showing a transparent plane cross-section.
    const sidePositions: number[] = [];
    const sideUvs: number[] = [];
    const sideIndices: number[] = [];
    const addWallSegment = (
      x0: number, y0: number, h0: number,
      x1: number, y1: number, h1: number,
      u0: number, v0: number, u1: number, v1: number,
      ox: number, oy: number,
    ): void => {
      if (Math.max(h0, h1) < 0.004) return;
      const base = sidePositions.length / 3;
      const bottomZ = -0.009;
      sidePositions.push(
        x0 + ox, y0 + oy, bottomZ,
        x1 + ox, y1 + oy, bottomZ,
        x0, y0, Math.max(0.001, h0 - 0.001),
        x1, y1, Math.max(0.001, h1 - 0.001),
      );
      sideUvs.push(u0, v0, u1, v1, u0, v0, u1, v1);
      sideIndices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    for (let i = 0; i < segX; i += 1) {
      const x0 = -boxW / 2 + (i / segX) * boxW;
      const x1 = -boxW / 2 + ((i + 1) / segX) * boxW;
      const u0 = x0 / boxW + 0.5;
      const u1 = x1 / boxW + 0.5;
      addWallSegment(
        x0, -boxH / 2, heightAt(u0, 0),
        x1, -boxH / 2, heightAt(u1, 0),
        u0, 0, u1, 0,
        0, -0.012,
      );
      addWallSegment(
        x0, boxH / 2, heightAt(u0, 1),
        x1, boxH / 2, heightAt(u1, 1),
        u0, 1, u1, 1,
        0, 0.012,
      );
    }
    for (let i = 0; i < segY; i += 1) {
      const y0 = -boxH / 2 + (i / segY) * boxH;
      const y1 = -boxH / 2 + ((i + 1) / segY) * boxH;
      const v0 = y0 / boxH + 0.5;
      const v1 = y1 / boxH + 0.5;
      addWallSegment(
        -boxW / 2, y0, heightAt(0, v0),
        -boxW / 2, y1, heightAt(0, v1),
        0, v0, 0, v1,
        -0.012, 0,
      );
      addWallSegment(
        boxW / 2, y0, heightAt(1, v0),
        boxW / 2, y1, heightAt(1, v1),
        1, v0, 1, v1,
        0.012, 0,
      );
    }
    if (sidePositions.length > 0) {
      const sideGeometry = new THREE.BufferGeometry();
      sideGeometry.setAttribute('position', new THREE.Float32BufferAttribute(sidePositions, 3));
      sideGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(sideUvs, 2));
      sideGeometry.setIndex(sideIndices);
      sideGeometry.computeVertexNormals();
      const sideMaterial = new THREE.MeshStandardMaterial({
        map: texture,
        color: 0xf0f6ff,
        emissive: new THREE.Color(0xcfe2ff),
        emissiveIntensity: 0.06,
        roughness: 0.8,
        metalness: 0,
        envMap: this.envMap,
        envMapIntensity: 0.35,
        transparent: true,
        opacity: 1,
        alphaTest: 0.06,
        side: THREE.DoubleSide,
        depthWrite: true,
      });
      const sideMesh = new THREE.Mesh(sideGeometry, sideMaterial);
      sideMesh.position.set(0, BOX_Y, 0.016);
      sideMesh.renderOrder = 4;
      this.stage.add(sideMesh);
      this.snowSideMesh = sideMesh;
      this.snowSideMaterial = sideMaterial;
    }

    // A larger snow patch on the surface around the gift continues the top
    // pattern, but only as separate rounded clumps that fade out before the
    // texture boundary (no clipped scraps at the plane edge).
    const groundCanvas = document.createElement('canvas');
    groundCanvas.width = 256;
    groundCanvas.height = 256;
    const groundCtx = groundCanvas.getContext('2d');
    const groundTexture = new THREE.CanvasTexture(groundCanvas);
    groundTexture.colorSpace = THREE.SRGBColorSpace;
    groundTexture.anisotropy = 4;
    let groundMaterial: THREE.MeshStandardMaterial | null = null;
    let groundMesh: THREE.Mesh | null = null;
    if (groundCtx) {
      const gs = 256;
      const groundMargin = 0.22;
      const groundW = boxW + groundMargin * 2;
      const groundH = boxH + groundMargin * 2;
      const marginPxX = (groundMargin / groundW) * gs;
      const marginPxY = (groundMargin / groundH) * gs;
      const groundBlob = (cx: number, cy: number, rx: number, ry: number, alpha: number): void => {
        groundCtx.save();
        groundCtx.translate(cx, cy);
        groundCtx.scale(rx, ry);
        const gradient = groundCtx.createRadialGradient(0, 0, 0.08, 0, 0, 1);
        gradient.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
        gradient.addColorStop(0.66, `rgba(244, 250, 255, ${alpha * 0.94})`);
        gradient.addColorStop(0.86, `rgba(232, 244, 255, ${alpha * 0.56})`);
        gradient.addColorStop(1, 'rgba(220, 235, 255, 0)');
        groundCtx.fillStyle = gradient;
        groundCtx.beginPath();
        groundCtx.arc(0, 0, 1, Math.PI * 2, 0, true);
        groundCtx.fill();
        groundCtx.restore();
      };
      for (let i = 0; i < 34; i += 1) {
        const side = i % 4;
        const rx = 8 + Math.random() * 9;
        const ry = 7 + Math.random() * 8;
        const horizontal = side < 2;
        const edgeMargin = horizontal ? marginPxY : marginPxX;
        const alongMargin = horizontal ? marginPxX : marginPxY;
        const maxOut = Math.max(0, edgeMargin - (horizontal ? ry : rx) - 1.5);
        const out = Math.random() * maxOut;
        let cx = 0;
        let cy = 0;
        if (side === 0) {
          cx = marginPxX + Math.random() * (gs - marginPxX * 2);
          cy = marginPxY - out;
        } else if (side === 1) {
          cx = marginPxX + Math.random() * (gs - marginPxX * 2);
          cy = gs - marginPxY + out;
        } else if (side === 2) {
          cx = marginPxX - out;
          cy = marginPxY + Math.random() * (gs - marginPxY * 2);
        } else {
          cx = gs - marginPxX + out;
          cy = marginPxY + Math.random() * (gs - marginPxY * 2);
        }
        const alongMin = alongMargin + rx + 1;
        const alongMax = gs - alongMargin - rx - 1;
        if (horizontal) cx = Math.max(alongMin, Math.min(alongMax, cx));
        else cy = Math.max(alongMin, Math.min(alongMax, cy));
        groundBlob(cx, cy, rx, ry, 0.82 + Math.random() * 0.16);
      }
      for (let i = 0; i < 18; i += 1) {
        groundCtx.fillStyle = `rgba(255, 255, 255, ${0.35 + Math.random() * 0.35})`;
        groundCtx.beginPath();
        groundCtx.arc(
          marginPxX + Math.random() * (gs - marginPxX * 2),
          marginPxY + Math.random() * (gs - marginPxY * 2),
          0.8 + Math.random() * 1.4,
          0,
          Math.PI * 2,
        );
        groundCtx.fill();
      }
      groundTexture.needsUpdate = true;

      groundMaterial = new THREE.MeshStandardMaterial({
        map: groundTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0.82,
        alphaTest: 0.06,
        roughness: 0.86,
        metalness: 0,
        emissive: new THREE.Color(0xdfeeff),
        emissiveIntensity: 0.05,
        envMap: this.envMap,
        envMapIntensity: 0.35,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const groundGeometry = new THREE.PlaneGeometry(groundW, groundH);
      groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
      groundMesh.position.set(0, BOX_Y, -gift.box.depth - 0.045);
      groundMesh.renderOrder = 3;
      this.stage.add(groundMesh);
    }
    this.snowGroundMesh = groundMesh;
    this.snowGroundMaterial = groundMaterial;
    this.snowGroundTexture = groundTexture;

    this.snowCanvas = canvas;
    this.snowCtx = ctx;
    this.snowTexture = texture;
    this.snowMesh = mesh;
    this.snowBoxWidth = boxW;
    this.snowBoxHeight = boxH;
    this.snowFadeActive = false;
    this.snowFadeTime = 0;
    this.snowEraseVersion = -1;
    this.snowDynamicSolver = null;
    this.snowNodeLastX = null;
    this.snowNodeLastY = null;
    this.snowRemaining = this.measureSnow(ctx, size);
    this.snowInitial = Math.max(0.05, this.snowRemaining);
    for (let i = 0; i < this.snowSparkles.length; i += 1) {
      this.spawnSnowSparkle(i, true);
    }
  }

  private measureSnow(ctx: CanvasRenderingContext2D, size: number): number {
    const data = ctx.getImageData(0, 0, size, size).data;
    let covered = 0;
    let total = 0;
    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        total += 1;
        if (data[(y * size + x) * 4 + 3] > 24) covered += 1;
      }
    }
    return total > 0 ? covered / total : 0;
  }

  hasSnow(): boolean {
    return Boolean(
      this.snowMesh
      && this.snowTexture
      && !this.snowFadeActive
      && this.snowRemaining > 0.02,
    );
  }

  snowPointHasSnow(x: number, y: number): boolean {
    if (!this.hasSnow() || !this.snowCtx || !this.snowCanvas) return false;
    const size = this.snowCanvas.width;
    const px = Math.max(0, Math.min(size - 1, Math.floor((x / this.snowBoxWidth + 0.5) * size)));
    const py = Math.max(0, Math.min(size - 1, Math.floor((0.5 - y / this.snowBoxHeight) * size)));
    return this.snowCtx.getImageData(px, py, 1, 1).data[3] > 28;
  }

  private eraseSnowCluster(x: number, y: number, radius: number, simple = false): boolean {
    if (!this.hasSnow() || !this.snowCtx || !this.snowCanvas) return false;
    const size = this.snowCanvas.width;
    const ctx = this.snowCtx;
    const rx = Math.max(5, (radius / this.snowBoxWidth) * size);
    const ry = Math.max(5, (radius / this.snowBoxHeight) * size);
    const px = (x / this.snowBoxWidth + 0.5) * size;
    const py = (0.5 - y / this.snowBoxHeight) * size;

    const eraseBlob = (cx: number, cy: number, sx: number, sy: number, alpha: number): void => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(Math.max(1, sx), Math.max(1, sy));
      const gradient = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1);
      gradient.addColorStop(0, `rgba(0, 0, 0, ${alpha})`);
      gradient.addColorStop(0.6, `rgba(0, 0, 0, ${alpha * 0.9})`);
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Organic swipe: a cluster of overlapping random blobs and crumbs instead
    // of a clean circular radius. Simpler clusters are used for automatic
    // clearing along wrapping tears.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    eraseBlob(
      px,
      py,
      rx * 0.48 * (0.82 + Math.random() * 0.35),
      ry * 0.48 * (0.82 + Math.random() * 0.35),
      1,
    );
    const lobes = simple ? 3 : 5 + Math.floor(Math.random() * 3);
    for (let i = 0; i < lobes; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 0.28 + Math.random() * 0.5;
      const scale = 0.26 + Math.random() * 0.36;
      eraseBlob(
        px + Math.cos(angle) * rx * distance,
        py + Math.sin(angle) * ry * distance,
        rx * scale * (0.75 + Math.random() * 0.5),
        ry * scale * (0.75 + Math.random() * 0.5),
        0.95,
      );
    }
    const crumbs = simple ? 1 : 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < crumbs; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 0.62 + Math.random() * 0.48;
      const scale = 0.08 + Math.random() * 0.13;
      eraseBlob(
        px + Math.cos(angle) * rx * distance,
        py + Math.sin(angle) * ry * distance,
        rx * scale,
        ry * scale,
        0.8,
      );
    }
    ctx.restore();
    // Anything cleared under a snow sparkle makes it pick a fresh spot.
    for (const sparkle of this.snowSparkles) {
      if (Math.hypot(sparkle.localX - x, sparkle.localY - y) <= radius * 1.35) {
        sparkle.age = sparkle.life;
      }
    }
    return true;
  }

  wipeSnowAt(x: number, y: number, radius = 0.2): void {
    if (!this.hasSnow() || !this.snowCtx || !this.snowCanvas || !this.snowTexture) return;
    if (!this.eraseSnowCluster(x, y, radius, false)) return;
    this.snowTexture.needsUpdate = true;
    this.snowRemaining = this.measureSnow(this.snowCtx, this.snowCanvas.width);
    if (this.snowRemaining <= Math.max(0.03, this.snowInitial * 0.45)) {
      this.sweepAwaySnow();
    }
  }

  sweepAwaySnow(instant = false): void {
    if (!this.snowMesh || !this.snowTexture) return;
    if (instant) {
      this.disposeSnow();
      return;
    }
    if (this.snowFadeActive) return;
    this.snowFadeActive = true;
    this.snowFadeTime = 0;
    const world = this.worldPoint.set(0, BOX_Y, 0.35).applyMatrix4(this.stage.matrixWorld);
    this.particles.spawnConfetti(world.x, world.y, world.z, [0xffffff, 0xe6f2ff, 0xcfe4ff], this.lowTier ? 10 : 18);
  }

  private updateSnow(dt: number): void {
    if (!this.snowFadeActive || !this.snowMesh) return;
    this.snowFadeTime += dt;
    const t = clamp01(this.snowFadeTime / 0.22);
    const opacity = 1 - t;
    (this.snowMesh.material as THREE.MeshStandardMaterial).opacity = opacity;
    if (this.snowSideMaterial) this.snowSideMaterial.opacity = opacity;
    if (this.snowGroundMaterial) this.snowGroundMaterial.opacity = 0.82 * opacity;
    if (t >= 1) this.disposeSnow();
  }

  private disposeSnow(): void {
    if (this.snowMesh) {
      this.stage.remove(this.snowMesh);
      this.snowMesh.geometry.dispose();
      const material = this.snowMesh.material as THREE.MeshStandardMaterial;
      material.dispose();
    }
    if (this.snowSideMesh) {
      this.stage.remove(this.snowSideMesh);
      this.snowSideMesh.geometry.dispose();
    }
    this.snowSideMaterial?.dispose();
    if (this.snowGroundMesh) {
      this.stage.remove(this.snowGroundMesh);
      this.snowGroundMesh.geometry.dispose();
    }
    this.snowGroundMaterial?.dispose();
    this.snowGroundTexture?.dispose();
    if (this.snowTexture) this.snowTexture.dispose();
    this.snowMesh = null;
    this.snowSideMesh = null;
    this.snowSideMaterial = null;
    this.snowGroundMesh = null;
    this.snowGroundMaterial = null;
    this.snowGroundTexture = null;
    this.snowTexture = null;
    this.snowCanvas = null;
    this.snowCtx = null;
    this.snowEraseVersion = -1;
    this.snowDynamicSolver = null;
    this.snowNodeLastX = null;
    this.snowNodeLastY = null;
    this.snowRemaining = 0;
    this.snowFadeActive = false;
    this.snowFadeTime = 0;
    for (const sparkle of this.snowSparkles) sparkle.sprite.visible = false;
  }

  private initSnowSparkles(): void {
    for (let index = 0; index < 9; index += 1) {
      const material = new THREE.SpriteMaterial({
        map: this.shimmerSpriteTexture,
        transparent: true,
        opacity: 0,
        color: 0xe8f4ff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.renderOrder = 7;
      sprite.visible = false;
      this.shimmerScene.add(sprite);
      this.snowSparkles.push({
        sprite,
        material,
        age: 0,
        life: 1.5,
        size: 0.03,
        strength: 0.7,
        phase: 0,
        rotation: 0,
        spin: 0,
        localX: 0,
        localY: 0,
        localZ: 0.05,
      });
      this.spawnSnowSparkle(index, true);
    }
  }

  private spawnSnowSparkle(index: number, initial: boolean): void {
    const sparkle = this.snowSparkles[index];
    sparkle.life = 1.4 + Math.random() * 1.8;
    sparkle.age = initial ? Math.random() * sparkle.life : 0;
    sparkle.size = 0.026 + Math.random() * 0.032;
    sparkle.strength = 0.55 + Math.random() * 0.45;
    sparkle.phase = Math.random() * Math.PI * 2;
    sparkle.rotation = Math.random() * Math.PI * 2;
    sparkle.spin = (Math.random() - 0.5) * 0.3;
    sparkle.localX = 0;
    sparkle.localY = 0;
    sparkle.localZ = 0.055;
    sparkle.material.opacity = 0;
    sparkle.sprite.visible = false;
    const ctx = this.snowCtx;
    const canvas = this.snowCanvas;
    if (!ctx || !canvas) return;
    const size = canvas.width;
    for (let attempt = 0; attempt < 28; attempt += 1) {
      const px = Math.floor(Math.random() * size);
      const py = Math.floor(Math.random() * size);
      const alpha = ctx.getImageData(px, py, 1, 1).data[3] / 255;
      if (alpha > 0.18) {
        const u = px / (size - 1);
        const v = 1 - py / (size - 1);
        const lump = 0.55 * fbm(u * 6.2 + 1.3, (1 - v) * 6.2 + 4.7, 3)
          + 0.45 * valueNoise(u * 13 + 5.1, (1 - v) * 13 + 2.9);
        const height = Math.pow(alpha, 1.12) * (0.018 + 0.044 * lump);
        sparkle.localX = (px / size - 0.5) * this.snowBoxWidth;
        sparkle.localY = (0.5 - py / size) * this.snowBoxHeight;
        sparkle.localZ = 0.016 + height + 0.006;
        return;
      }
    }
  }

  private updateSnowSparkles(dt: number): void {
    if (
      this.snowSparkles.length === 0
      || !this.snowMesh
      || !this.snowCanvas
      || !this.snowCtx
      || !this.hasSnow()
    ) {
      for (const sparkle of this.snowSparkles) sparkle.sprite.visible = false;
      return;
    }
    this.camera.updateMatrixWorld();
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    const aspect = this.camera.aspect;
    const visibleHeight = 2
      * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      * Math.max(1, this.cameraDistance);
    for (let index = 0; index < this.snowSparkles.length; index += 1) {
      const sparkle = this.snowSparkles[index];
      sparkle.age += dt;
      if (sparkle.age >= sparkle.life) this.spawnSnowSparkle(index, false);
      const progress = sparkle.age / sparkle.life;
      const envelope = Math.pow(Math.sin(Math.PI * clamp01(progress)), 1.4);
      const flicker = 0.78 + 0.22 * Math.sin(sparkle.age * 12 + sparkle.phase);
      const alpha = Math.min(1, envelope * flicker * sparkle.strength * 0.78);
      if (alpha < 0.015) {
        sparkle.sprite.visible = false;
        continue;
      }
      this.shimmerWorld
        .set(sparkle.localX, BOX_Y + sparkle.localY, sparkle.localZ)
        .applyMatrix4(this.stage.matrixWorld);
      this.shimmerProjected.copy(this.shimmerWorld).project(this.camera);
      sparkle.sprite.position.set(
        this.shimmerProjected.x * aspect * 0.5,
        this.shimmerProjected.y * 0.5,
        0,
      );
      const scale = (sparkle.size * (0.55 + 0.65 * Math.sin(Math.PI * clamp01(progress))))
        / visibleHeight;
      sparkle.sprite.scale.setScalar(scale);
      sparkle.material.opacity = alpha;
      sparkle.material.rotation = sparkle.rotation + sparkle.age * sparkle.spin;
      sparkle.sprite.visible = true;
    }
  }

  private addRibbonPiece(
    group: THREE.Group,
    material: THREE.Material,
    curve: THREE.Curve<THREE.Vector3>,
    width: number,
    segments: number,
    options: { cup?: number; notch?: number; crossSegments?: number; closed?: boolean },
    pinPredicate: (row: number, col: number, rows: number, cols: number) => boolean,
  ): void {
    const lattice = createRibbonLattice(curve, width * this.ribbonWidthScale, segments, options);
    const nodeCount = lattice.rows * lattice.cols;
    const restX = new Float32Array(nodeCount);
    const restY = new Float32Array(nodeCount);
    const restZ = new Float32Array(nodeCount);
    for (let i = 0; i < nodeCount; i += 1) {
      restX[i] = lattice.points[i * 3];
      restY[i] = lattice.points[i * 3 + 1];
      restZ[i] = lattice.points[i * 3 + 2];
    }
    const x = restX.slice();
    const y = restY.slice();
    const px = restX.slice();
    const py = restY.slice();
    const pinned = new Uint8Array(nodeCount);
    for (let row = 0; row < lattice.rows; row += 1) {
      for (let col = 0; col < lattice.cols; col += 1) {
        if (pinPredicate(row, col, lattice.rows, lattice.cols)) {
          pinned[row * lattice.cols + col] = 1;
        }
      }
    }

    const links: RibbonLink[] = [];
    const linkMap = new Map<number, number>();
    const addLink = (a: number, b: number): number => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * nodeCount + hi;
      const existing = linkMap.get(key);
      if (existing !== undefined) return existing;
      const index = links.length;
      links.push({
        a: lo,
        b: hi,
        rest: Math.hypot(restX[lo] - restX[hi], restY[lo] - restY[hi]),
        alive: true,
        damage: 0,
      });
      linkMap.set(key, index);
      return index;
    };
    const triangles: RibbonTriangle[] = [];
    for (let i = 0; i < lattice.triangles.length; i += 3) {
      const a = lattice.triangles[i];
      const b = lattice.triangles[i + 1];
      const c = lattice.triangles[i + 2];
      triangles.push({
        a,
        b,
        c,
        ab: addLink(a, b),
        bc: addLink(b, c),
        ca: addLink(c, a),
      });
    }
    const nodeLinks: number[][] = Array.from({ length: nodeCount }, () => []);
    for (let i = 0; i < links.length; i += 1) {
      nodeLinks[links[i].a].push(i);
      nodeLinks[links[i].b].push(i);
    }

    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(nodeCount * 3);
    for (let i = 0; i < nodeCount; i += 1) {
      positions[i * 3] = restX[i];
      positions[i * 3 + 1] = restY[i];
      positions[i * 3 + 2] = restZ[i];
    }
    const positionAttribute = new THREE.BufferAttribute(positions, 3);
    positionAttribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positionAttribute);
    geometry.setAttribute('uv', new THREE.BufferAttribute(lattice.uvs, 2));
    geometry.setIndex(lattice.triangles.slice());
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    group.add(mesh);

    if (this.ribbonShadowGroup && this.ribbonShadowMaterial && this.ribbonShadowSoftMaterial) {
      const offset = Math.max(0.72, this.ribbonWidthScale);
      const shadowNear = new THREE.Mesh(geometry, this.ribbonShadowMaterial);
      shadowNear.position.set(0.011 * offset, -0.011 * offset, -0.011);
      shadowNear.frustumCulled = false;
      shadowNear.renderOrder = 4;
      const shadowFar = new THREE.Mesh(geometry, this.ribbonShadowSoftMaterial);
      shadowFar.position.set(0.019 * offset, -0.017 * offset, -0.012);
      shadowFar.frustumCulled = false;
      shadowFar.renderOrder = 4;
      this.ribbonShadowGroup.add(shadowNear, shadowFar);
    }

    const piece: RibbonPiece = {
      rows: lattice.rows,
      cols: lattice.cols,
      closed: lattice.closed,
      nodeCount,
      restX,
      restY,
      restZ,
      x,
      y,
      px,
      py,
      active: new Uint8Array(nodeCount).fill(1),
      pinned,
      grabbed: new Uint8Array(nodeCount),
      grabOffsetX: new Float32Array(nodeCount),
      grabOffsetY: new Float32Array(nodeCount),
      links,
      nodeLinks,
      triangles,
      geometry,
      position: positionAttribute,
      mesh,
      indexDirty: false,
    };
    this.recomputeRibbonActive(piece);
    this.ribbonPieces.push(piece);
  }

  private buildRibbon(): void {
    this.disposeRibbon();
    if (!this.gift) return;
    const w = this.gift.box.width;
    const h = this.gift.box.height;
    const d = this.gift.box.depth;
    const bowScale = Math.max(
      0.35,
      Math.min(1, (w / 2 - 0.02) / 0.28, (h / 2 - 0.02) / 0.3),
    );
    const group = new THREE.Group();
    group.position.set(0, BOX_Y, 0);
    const fallbackLook = defaultRibbonLookFor(this.gift.boxColor, this.gift.palette);
    const ribbonStyle = this.gift.ribbonStyle ?? fallbackLook.style;
    const ribbonColor = this.gift.ribbonColor ?? fallbackLook.color;
    const ribbonAccent = this.gift.ribbonAccentColor ?? fallbackLook.accent;
    this.ribbonWidthScale = ribbonStyle === 'twine' ? 0.55 : ribbonStyle === 'plaid' ? 0.94 : 1;
    const material = this.createRibbonMaterial(ribbonStyle, ribbonColor, ribbonAccent);

    const shadowGroup = new THREE.Group();
    shadowGroup.position.set(0, BOX_Y, 0);
    const shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x1a120c,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const shadowSoftMaterial = shadowMaterial.clone();
    shadowSoftMaterial.opacity = 0.1;
    this.ribbonShadowGroup = shadowGroup;
    this.ribbonShadowMaterial = shadowMaterial;
    this.ribbonShadowSoftMaterial = shadowSoftMaterial;
    this.stage.add(shadowGroup);

    // Cross bands are anchored at the box edges and will stretch/tear like the film.
    this.addRibbonPiece(
      group,
      material,
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-w / 2 - 0.02, 0, 0.03),
        new THREE.Vector3(0, 0, 0.03),
        new THREE.Vector3(w / 2 + 0.02, 0, 0.03),
      ]),
      0.132,
      26,
      { cup: 0, crossSegments: 3 },
      (row, _col, rows) => row === 0 || row === rows - 1,
    );
    this.addRibbonPiece(
      group,
      material,
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -h / 2 - 0.02, 0.036),
        new THREE.Vector3(0, 0, 0.036),
        new THREE.Vector3(0, h / 2 + 0.02, 0.036),
      ]),
      0.132,
      22,
      { cup: 0, crossSegments: 3 },
      (row, _col, rows) => row === 0 || row === rows - 1,
    );

    // The bow is deliberately a little imperfect: slightly tilted, unequal
    // loops and tails, with a small offset knot.
    const bowTilt = (Math.random() - 0.5) * 0.24;
    const bowShiftX = (Math.random() - 0.5) * 0.022;
    const bowShiftY = (Math.random() - 0.5) * 0.014;
    const bowCos = Math.cos(bowTilt);
    const bowSin = Math.sin(bowTilt);
    const rotateBow = (x: number, y: number): [number, number] => [
      x * bowCos - y * bowSin + bowShiftX,
      x * bowSin + y * bowCos + bowShiftY,
    ];
    const loopLeftScale = 0.86 + Math.random() * 0.18;
    const loopRightScale = 0.86 + Math.random() * 0.18;
    const tailAsymmetry = (Math.random() - 0.5) * 0.18;

    // Bow loops are closed ribbon lattices anchored near the knot.
    const makeLoop = (sign: number): void => {
      const points: THREE.Vector3[] = [];
      const sideScale = sign < 0 ? loopLeftScale : loopRightScale;
      const cx = sign * 0.125 * bowScale * sideScale + (sign < 0 ? -0.003 : 0.004);
      const cy = 0.03 * bowScale + sign * 0.004 * bowScale;
      const rx = 0.112 * bowScale * sideScale;
      const ry = 0.086 * bowScale * (sign < 0 ? loopLeftScale : loopRightScale * 0.94 + 0.06);
      for (let i = 0; i < 10; i += 1) {
        const angle = (i / 10) * Math.PI * 2;
        const rawX = cx + Math.cos(angle) * rx;
        const rawY = cy + Math.sin(angle) * ry;
        const [x, y] = rotateBow(rawX, rawY);
        const nearKnot = Math.exp(-(x * x) / (0.018 * bowScale * bowScale));
        const z = 0.071 + 0.024 * (1 - nearKnot)
          + sign * 0.007 * Math.sin(angle)
          + (sign < 0 ? 0.002 : -0.001);
        points.push(new THREE.Vector3(x, y, z));
      }
      const segments = 44;
      const pinRow = sign < 0 ? 0 : Math.floor(segments / 2);
      this.addRibbonPiece(
        group,
        material,
        new THREE.CatmullRomCurve3(points, true, 'centripetal', 0.5),
        0.084 * bowScale * (0.92 + Math.abs(sideScale - 1) * 0.2),
        segments,
        { cup: 0.013, crossSegments: 3, closed: true },
        (row) => row === pinRow || row === (pinRow + 1) % segments,
      );
    };
    makeLoop(-1);
    makeLoop(1);

    // Tails are anchored at the knot and have a swallow-tail cut.
    const makeTail = (sign: number): void => {
      const tailScale = 1 + (sign < 0 ? -tailAsymmetry : tailAsymmetry);
      const raw = [
        [sign * 0.012 * bowScale, -0.008 * bowScale, 0.084],
        [sign * 0.058 * bowScale, -0.075 * bowScale * tailScale, 0.082],
        [sign * 0.098 * bowScale * tailScale, -0.175 * bowScale * tailScale, 0.071],
        [sign * 0.132 * bowScale * tailScale, -0.30 * bowScale * tailScale, 0.058],
      ] as const;
      const points = raw.map(([px, py, pz]) => {
        const [x, y] = rotateBow(px, py);
        return new THREE.Vector3(x, y, pz);
      });
      this.addRibbonPiece(
        group,
        material,
        new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5),
        0.084 * bowScale,
        22,
        { cup: 0.007, notch: 0.05 * bowScale, crossSegments: 3 },
        (row) => row === 0,
      );
    };
    makeTail(-1);
    makeTail(1);

    // Folded knot strip: the middle ring is anchored, the rest can stretch and break.
    const knotShift = 0.006 * bowScale * Math.sin(bowTilt * 2.3);
    const knotPoints = [
      [-0.005 * bowScale + knotShift, 0.065 * bowScale, 0.086],
      [knotShift * 0.55, 0.032 * bowScale, 0.101],
      [knotShift * 0.3, 0.002 * bowScale, 0.106],
      [-knotShift * 0.2, -0.032 * bowScale, 0.101],
      [0.005 * bowScale - knotShift, -0.065 * bowScale, 0.088],
    ].map(([px, py, pz]) => {
      const [x, y] = rotateBow(px, py);
      return new THREE.Vector3(x, y, pz);
    });
    this.addRibbonPiece(
      group,
      material,
      new THREE.CatmullRomCurve3(knotPoints, false, 'centripetal', 0.5),
      0.088 * bowScale,
      6,
      { cup: 0.012, crossSegments: 3 },
      (row) => row === 3,
    );

    // Thin ribbon bands continue down the four side walls of the gift.
    // A boxless painting is wrapped in a thin parcel instead of the full box,
    // so its side ribbons must use the parcel thickness rather than box.depth.
    const sideDepth = this.gift.boxless ? BOXLESS_SHELL_DEPTH : d;
    const bandWidth = 0.132 * this.ribbonWidthScale;
    const edgeWidth = Math.max(0.006, 0.01 * this.ribbonWidthScale);
    const addSideBand = (
      bx: number, by: number, bw: number, bh: number, topZ: number,
    ): void => {
      const depth = sideDepth + topZ;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, depth), material);
      mesh.position.set(bx, by, topZ - depth / 2);
      mesh.renderOrder = 5;
      group.add(mesh);
    };
    addSideBand(-w / 2 - 0.003, 0, edgeWidth, bandWidth, 0.03);
    addSideBand(w / 2 + 0.003, 0, edgeWidth, bandWidth, 0.03);
    addSideBand(0, -h / 2 - 0.003, bandWidth, edgeWidth, 0.036);
    addSideBand(0, h / 2 + 0.003, bandWidth, edgeWidth, 0.036);

    this.stage.add(group);
    this.ribbonGroup = group;
    this.ribbonMaterial = material;
    this.ribbonMode = 'idle';
    this.ribbonOffset.set(0, 0);
    this.ribbonFrom.set(0, 0);
    this.ribbonT = 0;
  }

  hasRibbon(): boolean {
    return this.ribbonGroup !== null
      && (this.ribbonMode === 'idle' || this.ribbonMode === 'dragging' || this.ribbonMode === 'returning');
  }

  hitRibbon(x: number, y: number): boolean {
    if (!this.hasRibbon() || !this.gift) return false;
    const halfW = this.gift.box.width / 2 + 0.05;
    const halfH = this.gift.box.height / 2 + 0.05;
    const band = 0.105;
    return (Math.abs(x) <= halfW && Math.abs(y) <= band)
      || (Math.abs(y) <= halfH && Math.abs(x) <= band)
      || Math.hypot(x, y) <= 0.2;
  }

  beginRibbonDrag(x: number, y: number): void {
    if (!this.ribbonGroup || this.ribbonMode === 'torn' || this.ribbonMode === 'gone') return;
    this.ribbonMode = 'dragging';
    this.ribbonDragStartX = x;
    this.ribbonDragStartY = y;
    this.ribbonDragDx = 0;
    this.ribbonDragDy = 0;
    this.ribbonOffset.set(0, 0);
    this.ribbonT = 0;
    for (const piece of this.ribbonPieces) piece.grabbed.fill(0);

    const grabRadius = 0.095;
    let grabbedAny = false;
    let nearest: { piece: RibbonPiece; index: number; distance: number } | null = null;
    for (const piece of this.ribbonPieces) {
      for (let i = 0; i < piece.nodeCount; i += 1) {
        if (piece.pinned[i]) continue;
        const distance = Math.hypot(piece.x[i] - x, piece.y[i] - y);
        if (!nearest || distance < nearest.distance) {
          nearest = { piece, index: i, distance };
        }
        if (distance <= grabRadius) {
          piece.grabbed[i] = 1;
          piece.grabOffsetX[i] = piece.x[i] - x;
          piece.grabOffsetY[i] = piece.y[i] - y;
          grabbedAny = true;
        }
      }
    }
    if (!grabbedAny && nearest && nearest.distance <= 0.32) {
      const piece = nearest.piece;
      piece.grabbed[nearest.index] = 1;
      piece.grabOffsetX[nearest.index] = piece.x[nearest.index] - x;
      piece.grabOffsetY[nearest.index] = piece.y[nearest.index] - y;
    }
  }

  setRibbonDrag(dx: number, dy: number): void {
    if (!this.ribbonGroup || this.ribbonMode === 'torn' || this.ribbonMode === 'gone') return;
    this.ribbonMode = 'dragging';
    this.ribbonDragDx = dx;
    this.ribbonDragDy = dy;
    this.ribbonOffset.set(dx, dy);
  }

  returnRibbon(): void {
    if (this.ribbonMode !== 'dragging') return;
    this.ribbonMode = 'returning';
    this.ribbonT = 0;
    this.ribbonDragDx = 0;
    this.ribbonDragDy = 0;
    this.ribbonOffset.set(0, 0);
    for (const piece of this.ribbonPieces) {
      piece.grabbed.fill(0);
      for (const link of piece.links) {
        link.alive = true;
        link.damage = 0;
      }
      piece.indexDirty = true;
      this.recomputeRibbonActive(piece);
    }
  }

  tearRibbon(): void {
    if (!this.ribbonGroup || !this.ribbonMaterial || this.ribbonMode === 'torn' || this.ribbonMode === 'gone') return;
    const length = this.ribbonOffset.length();
    this.ribbonDir.set(length > 0.02 ? this.ribbonOffset.x / length : 1, length > 0.02 ? this.ribbonOffset.y / length : 0);
    this.ribbonMode = 'torn';
    this.ribbonT = 0;
    this.ribbonMaterial.opacity = 1;
    if (this.ribbonShadowMaterial) this.ribbonShadowMaterial.opacity = 0.2;
    if (this.ribbonShadowSoftMaterial) this.ribbonShadowSoftMaterial.opacity = 0.1;
    const dirX = this.ribbonDir.x;
    const dirY = this.ribbonDir.y;
    for (const piece of this.ribbonPieces) {
      piece.grabbed.fill(0);
      piece.pinned.fill(0);
      piece.active.fill(0);
      for (let i = 0; i < piece.nodeCount; i += 1) {
        const speed = 0.024 + Math.random() * 0.008;
        piece.px[i] = piece.x[i] - dirX * speed - (Math.random() - 0.5) * 0.012;
        piece.py[i] = piece.y[i] - dirY * speed - (Math.random() - 0.5) * 0.012;
      }
    }
    const color = this.gift?.palette.accent ?? 0xe6b04a;
    const world = this.worldPoint
      .set(this.ribbonOffset.x, BOX_Y + this.ribbonOffset.y, 0.12)
      .applyMatrix4(this.stage.matrixWorld);
    this.particles.spawnScraps(world.x, world.y, world.z, color, this.lowTier ? 5 : 9, dirX, dirY);
  }

  removeRibbon(): void {
    if (this.ribbonGroup) this.tearRibbon();
  }

  private recomputeRibbonActive(piece: RibbonPiece): void {
    const reachable = new Uint8Array(piece.nodeCount);
    const queue: number[] = [];
    for (let i = 0; i < piece.nodeCount; i += 1) {
      if (piece.pinned[i] || piece.grabbed[i]) {
        reachable[i] = 1;
        queue.push(i);
      }
    }
    let cursor = 0;
    while (cursor < queue.length) {
      const node = queue[cursor];
      cursor += 1;
      for (const linkId of piece.nodeLinks[node]) {
        const link = piece.links[linkId];
        if (!link.alive) continue;
        const other = link.a === node ? link.b : link.a;
        if (reachable[other] === 0) {
          reachable[other] = 1;
          queue.push(other);
        }
      }
    }
    piece.active.set(reachable);
  }

  private updateRibbonGeometry(piece: RibbonPiece): void {
    for (let i = 0; i < piece.nodeCount; i += 1) {
      piece.position.setXYZ(i, piece.x[i], piece.y[i], piece.restZ[i]);
    }
    piece.position.needsUpdate = true;
    if (piece.indexDirty) {
      const indices: number[] = [];
      for (const triangle of piece.triangles) {
        if (
          piece.links[triangle.ab].alive
          && piece.links[triangle.bc].alive
          && piece.links[triangle.ca].alive
        ) {
          indices.push(triangle.a, triangle.b, triangle.c);
        }
      }
      piece.geometry.setIndex(indices);
      piece.mesh.visible = indices.length > 0;
      piece.indexDirty = false;
    }
    piece.geometry.computeVertexNormals();
  }

  private resetRibbonRest(): void {
    for (const piece of this.ribbonPieces) {
      for (let i = 0; i < piece.nodeCount; i += 1) {
        piece.x[i] = piece.restX[i];
        piece.y[i] = piece.restY[i];
        piece.px[i] = piece.x[i];
        piece.py[i] = piece.y[i];
        piece.grabbed[i] = 0;
      }
      for (const link of piece.links) {
        link.alive = true;
        link.damage = 0;
      }
      piece.active.fill(1);
      piece.indexDirty = true;
      piece.mesh.visible = true;
      this.recomputeRibbonActive(piece);
      this.updateRibbonGeometry(piece);
    }
  }

  private stepRibbon(): void {
    const damping = 0.9;
    const iterations = 4;
    const restore = this.ribbonMode === 'returning' ? 0.085 : 0.006;
    const gravityStep = this.ribbonMode === 'torn' ? 0.0045 : 0.0012;

    for (const piece of this.ribbonPieces) {
      const { nodeCount, x, y, px, py, restX, restY, pinned, grabbed } = piece;
      for (let i = 0; i < nodeCount; i += 1) {
        if (pinned[i]) {
          x[i] = restX[i];
          y[i] = restY[i];
          px[i] = x[i];
          py[i] = y[i];
          continue;
        }
        if (grabbed[i]) {
          const tx = this.ribbonDragStartX + this.ribbonDragDx + piece.grabOffsetX[i];
          const ty = this.ribbonDragStartY + this.ribbonDragDy + piece.grabOffsetY[i];
          x[i] += (tx - x[i]) * 0.38;
          y[i] += (ty - y[i]) * 0.38;
          px[i] = x[i];
          py[i] = y[i];
          continue;
        }
        let vx = (x[i] - px[i]) * damping;
        let vy = (y[i] - py[i]) * damping;
        if (this.ribbonMode === 'torn' || piece.active[i] === 0) {
          vy -= gravityStep * (this.ribbonMode === 'torn' ? 1.3 : 1);
        }
        if (this.ribbonMode !== 'torn' && (piece.active[i] === 1 || this.ribbonMode === 'returning')) {
          vx += (restX[i] - x[i]) * restore;
          vy += (restY[i] - y[i]) * restore;
        }
        px[i] = x[i];
        py[i] = y[i];
        x[i] += vx;
        y[i] += vy;
      }

      for (let iteration = 0; iteration < iterations; iteration += 1) {
        for (const link of piece.links) {
          if (!link.alive) continue;
          const a = link.a;
          const b = link.b;
          const weightA = pinned[a] || grabbed[a] ? 0 : 1;
          const weightB = pinned[b] || grabbed[b] ? 0 : 1;
          const weightSum = weightA + weightB;
          if (weightSum === 0) continue;
          const dx = x[b] - x[a];
          const dy = y[b] - y[a];
          const distance = Math.hypot(dx, dy);
          if (distance < 1e-9) continue;
          const correction = (distance - link.rest) / distance;
          if (weightA > 0) {
            const factor = (correction * weightA) / weightSum;
            x[a] += dx * factor;
            y[a] += dy * factor;
          }
          if (weightB > 0) {
            const factor = (correction * weightB) / weightSum;
            x[b] -= dx * factor;
            y[b] -= dy * factor;
          }
        }
      }

      let broke = false;
      if (this.ribbonMode !== 'returning') {
        for (let linkId = 0; linkId < piece.links.length; linkId += 1) {
          const link = piece.links[linkId];
          if (!link.alive) continue;
          const a = link.a;
          const b = link.b;
          const distance = Math.hypot(x[b] - x[a], y[b] - y[a]);
          const strain = (distance - link.rest) / Math.max(1e-3, link.rest);
          if (strain > 0.14) link.damage += (strain - 0.14) * 0.3;
          if (strain > 0.68 || link.damage >= 1) {
            link.alive = false;
            broke = true;
            piece.indexDirty = true;
            for (const adjacentId of [...piece.nodeLinks[a], ...piece.nodeLinks[b]]) {
              const adjacent = piece.links[adjacentId];
              if (adjacent.alive) adjacent.damage += 0.14;
            }
          }
        }
      }
      if (broke) {
        this.recomputeRibbonActive(piece);
      }
      this.updateRibbonGeometry(piece);
    }
  }

  private updateRibbon(dt: number): void {
    if (!this.ribbonGroup || !this.ribbonMaterial) return;
    if (this.ribbonMode === 'idle' || this.ribbonMode === 'gone') return;
    if (this.ribbonMode === 'returning') {
      this.ribbonT += dt;
      this.stepRibbon();
      let maxOffset = 0;
      for (const piece of this.ribbonPieces) {
        for (let i = 0; i < piece.nodeCount; i += 1) {
          maxOffset = Math.max(
            maxOffset,
            Math.hypot(piece.x[i] - piece.restX[i], piece.y[i] - piece.restY[i]),
          );
        }
      }
      if ((this.ribbonT > 0.12 && maxOffset < 0.008) || this.ribbonT > 1.2) {
        this.resetRibbonRest();
        this.ribbonMode = 'idle';
        this.ribbonOffset.set(0, 0);
      }
      return;
    }
    if (this.ribbonMode === 'dragging') {
      this.stepRibbon();
      return;
    }
    if (this.ribbonMode === 'torn') {
      this.ribbonT += dt;
      this.stepRibbon();
      const fade = 1 - clamp01((this.ribbonT - 0.1) / 0.38);
      this.ribbonMaterial.opacity = fade;
      if (this.ribbonShadowMaterial) this.ribbonShadowMaterial.opacity = 0.2 * fade;
      if (this.ribbonShadowSoftMaterial) this.ribbonShadowSoftMaterial.opacity = 0.1 * fade;
      if (this.ribbonT >= 0.5) this.disposeRibbon();
    }
  }

  private disposeRibbon(): void {
    if (this.ribbonShadowGroup) {
      this.stage.remove(this.ribbonShadowGroup);
      disposeObject(this.ribbonShadowGroup);
      this.ribbonShadowGroup = null;
    }
    this.ribbonShadowMaterial?.dispose();
    this.ribbonShadowSoftMaterial?.dispose();
    this.ribbonShadowMaterial = null;
    this.ribbonShadowSoftMaterial = null;
    if (this.ribbonGroup) {
      this.stage.remove(this.ribbonGroup);
      disposeObject(this.ribbonGroup);
    }
    this.ribbonGroup = null;
    this.ribbonMaterial = null;
    this.ribbonPieces.length = 0;
    this.ribbonMode = 'gone';
    this.ribbonOffset.set(0, 0);
    this.ribbonT = 0;
  }

  beginInspect(clientX: number, clientY: number): void {
    if (!this.revealActive) return;
    this.inspecting = true;
    this.inspectLastX = clientX;
    this.inspectLastY = clientY;
  }

  updateInspect(clientX: number, clientY: number): void {
    if (!this.inspecting) return;
    const dx = clientX - this.inspectLastX;
    const dy = clientY - this.inspectLastY;
    this.inspectLastX = clientX;
    this.inspectLastY = clientY;
    this.targetInspectYaw += dx * 0.011;
    this.targetInspectPitch = Math.max(-0.85, Math.min(0.85, this.targetInspectPitch + dy * 0.008));
  }

  endInspect(): void {
    this.inspecting = false;
  }

  showTree(ornaments: MemeTreeOrnament[], newestIndex = -1, keepYaw = false): void {
    const previousYaw = this.treeYaw;
    const previousTargetYaw = this.treeTargetYaw;
    this.clearTreePlacement();
    this.disposeTree();
    this.treeRoot = this.buildMemeTree(ornaments, newestIndex);
    this.scene.add(this.treeRoot);
    this.treeVisible = true;
    this.treeTime = 0;
    this.treeYaw = keepYaw ? previousYaw : -0.32;
    this.treeTargetYaw = keepYaw ? previousTargetYaw : -0.32;
    this.treeDragging = false;
    this.stage.visible = false;
    this.floorReflection.visible = false;
    this.contactShadow.visible = false;
    this.particles.clear();
    this.fitTreeCamera(false);
  }

  hideTree(): void {
    if (!this.treeVisible) return;
    this.treeVisible = false;
    this.treeDragging = false;
    this.clearTreePlacement();
    this.disposeTree();
    this.stage.visible = true;
    if (this.gift) {
      this.updateFloorReflection(this.gift);
      this.contactShadow.visible = !this.gift.boxless;
    } else {
      this.floorReflection.visible = false;
    }
    this.updateCameraFit(false);
  }

  beginTreeDrag(clientX: number): void {
    if (!this.treeVisible) return;
    this.treeDragging = true;
    this.treeDragLastX = clientX;
  }

  updateTreeDrag(clientX: number): void {
    if (!this.treeVisible || !this.treeDragging) return;
    const dx = clientX - this.treeDragLastX;
    this.treeDragLastX = clientX;
    this.treeTargetYaw += dx * 0.011;
  }

  endTreeDrag(): void {
    this.treeDragging = false;
  }

  beginTreePlacement(entry: MemeTreeOrnament): void {
    if (!this.treeRoot) return;
    this.clearTreePlacement();
    const isFigure = entry.kind === 'figure';
    const isPainting = entry.kind === 'painting';
    this.treeHeldKind = isPainting ? 'painting' : isFigure ? 'figure' : 'ornament';
    const sizeMul = typeof entry.scale === 'number' ? Math.min(1.35, Math.max(0.65, entry.scale)) : 1;
    this.treeHeldBaseScale = (isPainting ? 0.42 : isFigure ? 0.48 : 1) * sizeMul;
    const held = isPainting
      ? createPaintingModel(
        entry.customPhoto ? getCustomPhotoTexture(entry.customPhoto) : getMemeTexture(entry.meme),
        0xd9b36c,
        this.envMap,
      )
      : isFigure
        ? createFigureModel(
          entry.customPhoto ? getCustomPhotoTexture(entry.customPhoto) : getFigureTexture(entry.meme),
          this.envMap,
          { showStand: false },
        )
        : createOrnamentModel({
          radius: 0.225,
          photos: [entry.meme],
          customPhoto: entry.customPhoto,
          tint: entry.tint,
          envMap: this.envMap,
        });
    held.scale.setScalar(this.treeHeldBaseScale * 1.06);
    this.treeHeldGroup = held;
    this.treePlacementMode = true;
    this.treeHeldY = 1.55;
    this.treeHeldAngle = Math.PI / 2;
    this.treeHeldX = 0.55;
    this.treeHeldZ = 0.9;
    this.applyTreeHeldPose();
    this.treeRoot.add(held);
  }

  endTreePlacement(): void {
    this.clearTreePlacement();
  }

  previewTreePlacement(clientX: number, clientY: number): boolean {
    if (!this.treePlacementMode || !this.treeRoot || !this.treeHeldGroup) return false;
    if (this.treeHeldKind === 'painting') {
      const spot = this.treeGroundPlacementAt(clientX, clientY);
      if (!spot) return false;
      this.treeHeldX = spot.x;
      this.treeHeldZ = spot.z;
      this.treeHeldAngle = spot.angle;
      this.applyTreeHeldPose();
      return true;
    }
    const spot = this.treePlacementAt(clientX, clientY);
    if (!spot) return false;
    this.treeHeldY = spot.y;
    this.treeHeldAngle = spot.angle;
    this.applyTreeHeldPose();
    return true;
  }

  placeTreeOrnament(clientX: number, clientY: number): {
    y?: number;
    angle: number;
    x?: number;
    z?: number;
  } | null {
    if (!this.treePlacementMode || !this.treeRoot) return null;
    if (this.treeHeldKind === 'painting') {
      const spot = this.treeGroundPlacementAt(clientX, clientY);
      if (!spot) return null;
      this.treeHeldX = spot.x;
      this.treeHeldZ = spot.z;
      this.treeHeldAngle = spot.angle;
      this.applyTreeHeldPose();
      return spot;
    }
    const spot = this.treePlacementAt(clientX, clientY);
    if (!spot) return null;
    this.treeHeldY = spot.y;
    this.treeHeldAngle = spot.angle;
    this.applyTreeHeldPose();
    return spot;
  }

  private treeGroundPlacementAt(clientX: number, clientY: number): { x: number; z: number; angle: number } | null {
    if (!this.treeRoot) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.treeRoot.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(this.treeRoot.matrixWorld).invert();
    const origin = this.raycaster.ray.origin.clone().applyMatrix4(inverse);
    const direction = this.raycaster.ray.direction.clone().transformDirection(inverse).normalize();
    if (Math.abs(direction.y) < 1e-4) return null;
    const t = -origin.y / direction.y;
    if (t <= 0) return null;
    let x = origin.x + direction.x * t;
    let z = origin.z + direction.z * t;
    let radius = Math.hypot(x, z);
    if (radius > 1.65) return null;
    const clampedRadius = Math.max(0.62, Math.min(1.32, radius));
    if (radius < 1e-4) {
      x = 0;
      z = clampedRadius;
    } else if (Math.abs(clampedRadius - radius) > 1e-4) {
      x *= clampedRadius / radius;
      z *= clampedRadius / radius;
      radius = clampedRadius;
    }
    return { x, z, angle: Math.atan2(z, x) };
  }

  private applyTreeHeldPose(): void {
    const held = this.treeHeldGroup;
    if (!held) return;
    if (this.treeHeldKind === 'painting') {
      const tiltX = -0.12;
      held.position.set(
        this.treeHeldX,
        0.66 * this.treeHeldBaseScale * Math.cos(tiltX) + 0.02,
        this.treeHeldZ,
      );
      held.rotation.set(tiltX, Math.PI / 2 - this.treeHeldAngle, 0.03, 'YXZ');
      return;
    }
    const y = Math.max(0.88, Math.min(3.12, this.treeHeldY));
    const angle = this.treeHeldAngle;
    const itemRadius = (this.treeHeldKind === 'figure' ? 0.52 : 0.225) * this.treeHeldBaseScale;
    const surface = memeTreeRadiusAt(y) + itemRadius * 0.55;
    held.position.set(Math.cos(angle) * surface, y, Math.sin(angle) * surface);
    held.rotation.set(TREE_ORNAMENT_TILT, Math.PI / 2 - angle, 0, 'YXZ');
  }

  private clearTreePlacement(): void {
    if (this.treeHeldGroup) {
      if (this.treeHeldGroup.parent) this.treeHeldGroup.parent.remove(this.treeHeldGroup);
      disposeObject(this.treeHeldGroup);
      this.treeHeldGroup = null;
    }
    this.treePlacementMode = false;
  }

  private treePlacementAt(clientX: number, clientY: number): { y: number; angle: number } | null {
    if (!this.treeRoot) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.treeRoot.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(this.treeRoot.matrixWorld).invert();
    const origin = this.raycaster.ray.origin.clone().applyMatrix4(inverse);
    const direction = this.raycaster.ray.direction.clone().transformDirection(inverse).normalize();
    // Minimal y of the tree relative to ray origin; march along the ray until
    // it enters the silhouette of the stacked cones.
    let previousInside = false;
    let hit: THREE.Vector3 | null = null;
    for (let t = 0.5; t < 32; t += 0.03) {
      const px = origin.x + direction.x * t;
      const py = origin.y + direction.y * t;
      const pz = origin.z + direction.z * t;
      const radius = memeTreeRadiusAt(py);
      const inside = radius > 0.02 && Math.hypot(px, pz) <= radius
        && py > 0.8 && py < 3.65;
      if (inside && !previousInside) {
        hit = new THREE.Vector3(px, py, pz);
        break;
      }
      previousInside = inside;
    }
    if (!hit) return null;
    const y = Math.max(0.88, Math.min(3.12, hit.y));
    return { y, angle: Math.atan2(hit.z, hit.x) };
  }

  private disposeTree(): void {
    if (this.treeRoot) {
      this.scene.remove(this.treeRoot);
      disposeObject(this.treeRoot);
      this.treeRoot = null;
    }
    this.treeOrnaments.length = 0;
  }

  private buildMemeTree(ornaments: MemeTreeOrnament[], newestIndex: number): THREE.Group {
    const root = new THREE.Group();
    root.position.set(0, TREE_BASE_Y, 0);

    const treeShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.3, 3.3),
      new THREE.MeshBasicMaterial({
        map: this.treeShadowTexture,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    treeShadow.rotation.x = -Math.PI / 2;
    treeShadow.position.set(0, 0.004, 0.02);
    treeShadow.renderOrder = 2;
    root.add(treeShadow);

    const tiers = MEME_TREE_TIERS;
    const radiusAt = memeTreeRadiusAt;

    const potMat = new THREE.MeshStandardMaterial({
      color: 0x8e2f3c,
      map: this.treePotTexture,
      roughness: 0.55,
      metalness: 0.08,
      envMap: this.envMap,
      envMapIntensity: 0.45,
    });
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.3, 0.46, 28), potMat);
    pot.position.y = 0.23;
    root.add(pot);
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd7b26c,
      metalness: 0.9,
      roughness: 0.24,
      envMap: this.envMap,
      envMapIntensity: 1.3,
    });
    const potRim = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.03, 10, 32), goldMat);
    potRim.rotation.x = Math.PI / 2;
    potRim.position.y = 0.46;
    root.add(potRim);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x593e2a, map: this.treeBarkTexture, roughness: 0.85, metalness: 0 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.55, 14), trunkMat);
    trunk.position.y = 0.62;
    root.add(trunk);

    const foliageMats = [
      new THREE.MeshStandardMaterial({
        color: 0x2c5943,
        map: this.treeFoliageTexture,
        roughness: 0.86,
        metalness: 0.02,
        flatShading: true,
        vertexColors: true,
        envMap: this.envMap,
        envMapIntensity: 0.22,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x32664d,
        map: this.treeFoliageTexture,
        roughness: 0.86,
        metalness: 0.02,
        flatShading: true,
        vertexColors: true,
        envMap: this.envMap,
        envMapIntensity: 0.22,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x234b38,
        map: this.treeFoliageTexture,
        roughness: 0.9,
        metalness: 0.02,
        flatShading: true,
        vertexColors: true,
        envMap: this.envMap,
        envMapIntensity: 0.18,
      }),
    ];
    const branchMat = new THREE.MeshStandardMaterial({
      color: 0x244f3a,
      roughness: 0.9,
      metalness: 0.02,
      envMap: this.envMap,
      envMapIntensity: 0.18,
    });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f3, roughness: 0.92, metalness: 0 });
    const dummy = new THREE.Object3D();
    const upVector = new THREE.Vector3(0, 1, 0);
    tiers.forEach((tier, index) => {
      const centerY = tier.baseY + tier.height / 2;
      const coneGeo = new THREE.ConeGeometry(tier.radius, tier.height, 20, 1);
      applyConeAO(coneGeo, tier.height, 0.58, 1.0);
      const cone = new THREE.Mesh(coneGeo, foliageMats[index % 2]);
      cone.position.y = centerY;
      cone.rotation.y = index * 0.31;
      root.add(cone);
      // Flared darker skirt under every tier to give the branches depth.
      const skirtHeight = tier.height * 0.24;
      const skirtGeo = new THREE.ConeGeometry(tier.radius * 1.045, skirtHeight, 20, 1, true);
      applyConeAO(skirtGeo, skirtHeight, 0.5, 0.82);
      const skirt = new THREE.Mesh(skirtGeo, foliageMats[2]);
      skirt.position.y = tier.baseY + skirtHeight / 2;
      skirt.rotation.y = index * 0.31;
      root.add(skirt);
      // Frosted tip on each tier.
      const snowHeight = tier.height * 0.22;
      const snowRadius = tier.radius * 0.22;
      const snow = new THREE.Mesh(
        new THREE.ConeGeometry(snowRadius, snowHeight, 20, 1),
        snowMat,
      );
      snow.position.y = centerY + tier.height / 2 - snowHeight / 2 + 0.012;
      snow.rotation.y = index * 0.31;
      root.add(snow);
    });

    // Lots of short branch twigs poking out of the silhouette for a less flat,
    // more organic pine tree.
    const twigCount = 72;
    const twigGeo = new THREE.ConeGeometry(0.022, 0.22, 5);
    const twigMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
      envMap: this.envMap,
      envMapIntensity: 0.18,
    });
    const twigs = new THREE.InstancedMesh(twigGeo, twigMat, twigCount);
    const twigColors = [new THREE.Color(0x2a5a43), new THREE.Color(0x367054), new THREE.Color(0x224c37)];
    for (let i = 0; i < twigCount; i += 1) {
      const y = 0.82 + ((i * 0.3819660112501051) % 1) * 2.72;
      const angle = i * 2.399963229728653 + 0.2;
      const baseRadius = Math.max(0.04, radiusAt(y) * 0.94);
      const dir = new THREE.Vector3(
        Math.cos(angle) * 0.92,
        -0.26 - ((i % 5) * 0.025),
        Math.sin(angle) * 0.92,
      ).normalize();
      const lengthScale = 0.72 + ((i * 37) % 13) / 20;
      dummy.position.set(
        Math.cos(angle) * baseRadius + dir.x * 0.11 * lengthScale,
        y + dir.y * 0.11 * lengthScale,
        Math.sin(angle) * baseRadius + dir.z * 0.11 * lengthScale,
      );
      dummy.quaternion.setFromUnitVectors(upVector, dir);
      dummy.scale.set(1, lengthScale, 1);
      dummy.updateMatrix();
      twigs.setMatrixAt(i, dummy.matrix);
      twigs.setColorAt(i, twigColors[i % twigColors.length]);
    }
    twigs.instanceMatrix.needsUpdate = true;
    if (twigs.instanceColor) twigs.instanceColor.needsUpdate = true;
    root.add(twigs);

    // Small snow clumps resting on branch tips.
    const snowClumpCount = 34;
    const snowClumpGeo = new THREE.IcosahedronGeometry(0.042, 1);
    const snowClumps = new THREE.InstancedMesh(snowClumpGeo, snowMat, snowClumpCount);
    for (let i = 0; i < snowClumpCount; i += 1) {
      const y = 0.86 + ((i * 0.61803398875) % 1) * 2.68;
      const angle = i * 2.399963229728653 + 1.4;
      const r = Math.max(0.05, radiusAt(y) * 1.01);
      const scale = 0.65 + ((i * 29) % 11) / 16;
      dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      dummy.rotation.set(i * 0.7, i * 1.3, 0);
      dummy.scale.set(scale, scale * 0.62, scale);
      dummy.quaternion.setFromEuler(dummy.rotation);
      dummy.updateMatrix();
      snowClumps.setMatrixAt(i, dummy.matrix);
    }
    snowClumps.instanceMatrix.needsUpdate = true;
    root.add(snowClumps);

    // Gold/red/ivory bead garland winding around the silhouette.
    const beadCount = 126;
    const beadGeo = new THREE.SphereGeometry(0.026, 8, 6);
    const beadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.55,
      roughness: 0.28,
      envMap: this.envMap,
      envMapIntensity: 1.2,
    });
    const beads = new THREE.InstancedMesh(beadGeo, beadMat, beadCount);
    const beadColors = [new THREE.Color(0xe0b55c), new THREE.Color(0xb53a46), new THREE.Color(0xf4ead2)];
    for (let i = 0; i < beadCount; i += 1) {
      const t = i / (beadCount - 1);
      const y = 0.86 + t * 2.72;
      const angle = t * Math.PI * 2 * 5.6 + 0.4;
      const r = radiusAt(y) + 0.03;
      dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      dummy.rotation.set(0, 0, 0);
      dummy.quaternion.identity();
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      beads.setMatrixAt(i, dummy.matrix);
      beads.setColorAt(i, beadColors[i % beadColors.length]);
    }
    beads.instanceMatrix.needsUpdate = true;
    if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
    root.add(beads);

    // Warm fairy lights scattered between the branches.
    const lightCount = 52;
    const bulbGeo = new THREE.SphereGeometry(0.03, 8, 6);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lightCount);
    const bulbColors = [
      new THREE.Color(0xffe2a0),
      new THREE.Color(0xffb3a6),
      new THREE.Color(0xd7e9ff),
      new THREE.Color(0xffd36e),
    ];
    for (let i = 0; i < lightCount; i += 1) {
      const t = (i + 0.35) / lightCount;
      const y = 0.88 + t * 2.68;
      const angle = i * 2.399963229728653 + 1.1;
      const r = radiusAt(y) + 0.065;
      dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      dummy.quaternion.identity();
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
      bulbs.setColorAt(i, bulbColors[i % bulbColors.length]);
    }
    bulbs.instanceMatrix.needsUpdate = true;
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    root.add(bulbs);

    // A few wrapped presents around the pot.
    const giftSpecs: Array<[number, number, number, number, number, number, number]> = [
      [-0.62, 0.17, 0.3, 0.38, 0.34, 0.3, 0x9e2a45],
      [0.66, 0.14, 0.18, 0.32, 0.28, 0.28, 0x2b7a63],
      [0.42, 0.12, -0.38, 0.28, 0.24, 0.26, 0x3c5c9e],
    ];
    for (const [gx, gy, gz, gw, gh, gd, color] of giftSpecs) {
      const boxMat = new THREE.MeshStandardMaterial({
        color,
        map: this.treeGiftTexture,
        roughness: 0.62,
        metalness: 0.02,
        envMap: this.envMap,
        envMapIntensity: 0.35,
      });
      const box = new THREE.Mesh(new THREE.BoxGeometry(gw, gh, gd), boxMat);
      box.position.set(gx, gy, gz);
      box.rotation.y = gx * 0.5;
      root.add(box);
      const ribbonA = new THREE.Mesh(new THREE.BoxGeometry(gw * 0.14, gh + 0.012, gd + 0.012), goldMat);
      ribbonA.position.copy(box.position);
      ribbonA.rotation.y = box.rotation.y;
      root.add(ribbonA);
      const ribbonB = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.012, gh + 0.012, gd * 0.14), goldMat);
      ribbonB.position.copy(box.position);
      ribbonB.rotation.y = box.rotation.y;
      root.add(ribbonB);
    }

    // Star on top.
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i += 1) {
      const angle = (i * Math.PI) / 5 - Math.PI / 2;
      const r = i % 2 === 0 ? 0.21 : 0.09;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      if (i === 0) starShape.moveTo(x, y);
      else starShape.lineTo(x, y);
    }
    starShape.closePath();
    const starGeo = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelSize: 0.012,
      bevelThickness: 0.012,
      bevelSegments: 1,
    });
    starGeo.center();
    const starMat = new THREE.MeshStandardMaterial({
      color: 0xe8bd60,
      metalness: 0.78,
      roughness: 0.24,
      emissive: 0x6b4712,
      emissiveIntensity: 0.55,
      envMap: this.envMap,
      envMapIntensity: 1.25,
    });
    const star = new THREE.Mesh(starGeo, starMat);
    star.position.y = 3.93;
    root.add(star);
    const starLight = new THREE.PointLight(0xffd79a, 0.65, 5.0);
    starLight.position.set(0, 3.68, 0.35);
    root.add(starLight);

    // Hung meme ornaments, placed deterministically around the branches.
    const stringMat = new THREE.LineBasicMaterial({ color: 0xd8b773, transparent: true, opacity: 0.8 });
    ornaments.forEach((entry, index) => {
      if (entry.kind === 'painting') {
        const storedScale = typeof entry.scale === 'number' ? clamp01((entry.scale - 0.65) / 0.7) : -1;
        const sizeMul = storedScale >= 0
          ? lerp(0.65, 1.35, storedScale)
          : 1 + ((((index * 37 + 11) % 13) - 6) / 20);
        const frameScale = 0.42 * sizeMul;
        let fx: number;
        let fz: number;
        let fangle: number;
        if (typeof entry.x === 'number' && typeof entry.z === 'number') {
          fx = entry.x;
          fz = entry.z;
          fangle = typeof entry.angle === 'number' ? entry.angle : Math.atan2(fz, fx);
        } else {
          fangle = index * 2.399963229728653 + 0.85;
          const fr = 0.74 + (index % 3) * 0.17;
          fx = Math.cos(fangle) * fr;
          fz = Math.sin(fangle) * fr;
        }
        const frame = createPaintingModel(
          entry.customPhoto ? getCustomPhotoTexture(entry.customPhoto) : getMemeTexture(entry.meme),
          0xd9b36c,
          this.envMap,
        );
        frame.scale.setScalar(frameScale);
        const tiltX = -0.12 + (((index % 5) - 2) * 0.012);
        const roll = (((index * 17 + 5) % 9) - 4) * 0.012;
        const baseY = 0.66 * frameScale * Math.cos(tiltX) + 0.02;
        const baseRotY = Math.PI / 2 - fangle;
        frame.position.set(fx, baseY, fz);
        frame.rotation.set(tiltX, baseRotY, roll, 'YXZ');
        const appear = index === newestIndex;
        if (appear) frame.scale.setScalar(0.001);
        root.add(frame);
        this.treeOrnaments.push({
          group: frame,
          baseY,
          baseScale: frameScale,
          baseRotY,
          tilt: tiltX,
          roll,
          phase: index * 1.73,
          appear,
          age: 0,
          kind: 'painting',
        });
        return;
      }
      const placed = typeof entry.y === 'number' && typeof entry.angle === 'number';
      const y = placed
        ? Math.max(0.88, Math.min(3.12, entry.y as number))
        : 0.98 + ((index * 0.3819660112501051) % 1) * 2.08;
      const angle = placed ? entry.angle as number : index * 2.399963229728653 + 0.45;
      const isFigure = entry.kind === 'figure';
      const storedScale = typeof entry.scale === 'number' ? clamp01((entry.scale - 0.65) / 0.7) : -1;
      const sizeMul = storedScale >= 0
        ? lerp(0.65, 1.35, storedScale)
        : 1 + ((((index * 37 + 11) % 13) - 6) / 20);
      const baseScale = (isFigure ? 0.48 : 1) * sizeMul;
      const itemRadius = (isFigure ? 0.52 : 0.225) * baseScale;
      const surface = radiusAt(y) + itemRadius * 0.55;
      const x = Math.cos(angle) * surface;
      const z = Math.sin(angle) * surface;
      const ornament = isFigure
        ? createFigureModel(
          entry.customPhoto ? getCustomPhotoTexture(entry.customPhoto) : getFigureTexture(entry.meme),
          this.envMap,
          { showStand: false },
        )
        : createOrnamentModel({
          radius: 0.225,
          photos: [entry.meme],
          customPhoto: entry.customPhoto,
          tint: entry.tint,
          envMap: this.envMap,
        });
      const baseRotY = Math.PI / 2 - angle;
      ornament.position.set(x, y, z);
      ornament.rotation.set(TREE_ORNAMENT_TILT, baseRotY, 0, 'YXZ');
      ornament.scale.setScalar(baseScale);
      root.add(ornament);

      const topLocal = isFigure ? 0.69 * baseScale : 0.225 * 1.35 * baseScale;
      const topY = y + Math.cos(TREE_ORNAMENT_TILT) * topLocal;
      // Keep the string nearly vertical (only a slight lean towards the trunk),
      // starting at the tilted eyelet instead of spanning far inwards.
      const topRadius = Math.max(0.02, surface + Math.sin(TREE_ORNAMENT_TILT) * topLocal);
      const anchorY = Math.min(3.66, y + 0.38);
      const branchBaseRadius = Math.max(0.03, radiusAt(anchorY) * 0.94);
      const anchorRadius = Math.max(0.05, Math.max(surface - 0.14, branchBaseRadius + 0.035));
      const stringGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(Math.cos(angle) * topRadius, topY, Math.sin(angle) * topRadius),
        new THREE.Vector3(
          Math.cos(angle) * anchorRadius,
          anchorY,
          Math.sin(angle) * anchorRadius,
        ),
      ]);
      root.add(new THREE.Line(stringGeo, stringMat));
      // A visible twig branch connects the string anchor to the tree surface,
      // so upper ornaments never look like they float in mid-air.
      const branchBase = new THREE.Vector3(
        Math.cos(angle) * branchBaseRadius,
        anchorY - 0.035,
        Math.sin(angle) * branchBaseRadius,
      );
      const branchTip = new THREE.Vector3(
        Math.cos(angle) * anchorRadius,
        anchorY,
        Math.sin(angle) * anchorRadius,
      );
      const branchVec = branchTip.clone().sub(branchBase);
      const branchLength = branchVec.length();
      if (branchLength > 0.02) {
        const branch = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.022, branchLength, 6),
          branchMat,
        );
        branch.position.copy(branchBase).addScaledVector(branchVec, 0.5);
        branch.quaternion.setFromUnitVectors(upVector, branchVec.normalize());
        root.add(branch);
        // tiny snow cap on the supporting branch
        const branchSnow = new THREE.Mesh(new THREE.IcosahedronGeometry(0.035, 1), snowMat);
        branchSnow.position.copy(branchTip).add(new THREE.Vector3(0, 0.018, 0));
        root.add(branchSnow);
      }

      const appear = index === newestIndex;
      this.treeOrnaments.push({
        group: ornament,
        baseY: y,
        baseScale,
        baseRotY,
        tilt: TREE_ORNAMENT_TILT,
        roll: 0,
        phase: index * 1.73,
        appear,
        age: 0,
        kind: isFigure ? 'figure' : 'ornament',
      });
      if (appear) {
        ornament.scale.setScalar(0.001);
        ornament.position.y = y + 0.55;
      }
    });

    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    return root;
  }

  private updateTree(dt: number): void {
    this.treeTime += dt;
    if (this.treeRoot) {
      const blend = 1 - Math.exp(-dt * 12);
      this.treeYaw += (this.treeTargetYaw - this.treeYaw) * blend;
      this.treeRoot.rotation.y = this.treeYaw;
    }
    if (this.treePlacementMode && this.treeHeldGroup) {
      const pulse = this.treeHeldBaseScale * (1.06 + Math.sin(this.treeTime * 4.2) * 0.05);
      this.treeHeldGroup.scale.setScalar(pulse);
    }
    for (const item of this.treeOrnaments) {
      if (item.appear) {
        item.age += dt;
        const progress = Math.min(1, item.age / 0.7);
        const k = easeOutBack(progress);
        item.group.scale.setScalar(Math.max(0.001, item.baseScale * k));
        item.group.position.y = item.kind === 'painting'
          ? item.baseY
          : item.baseY + (1 - progress) * 0.55;
        if (progress >= 1) {
          item.appear = false;
          item.group.position.y = item.baseY;
          item.group.scale.setScalar(item.baseScale);
        }
      }
      if (item.kind === 'painting') {
        item.group.rotation.x = item.tilt;
        item.group.rotation.y = item.baseRotY;
        item.group.rotation.z = item.roll;
        continue;
      }
      item.group.rotation.x = item.tilt + Math.sin(this.treeTime * 1.15 + item.phase) * 0.035;
      item.group.rotation.y = item.baseRotY + Math.sin(this.treeTime * 0.7 + item.phase) * 0.05;
    }
  }

  private fitTreeCamera(instant: boolean): void {
    const focusX = 0;
    const focusY = 0.95;
    const focusZ = 0;
    const aspect = Math.max(0.2, this.camera.aspect);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * aspect;
    const marginX = 0.82;
    const marginY = 0.74;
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
    for (const x of [-1.45, 1.45]) {
      for (const y of [-0.8, 3.6]) {
        for (const z of [-1.45, 1.45]) consider(x, y, z);
      }
    }
    this.desiredFocus.set(focusX, focusY, focusZ);
    this.desiredDistance = distance * 1.02;
    if (instant) {
      this.cameraFocus.copy(this.desiredFocus);
      this.cameraDistance = this.desiredDistance;
      this.applyCamera();
    }
  }

  private resetInspect(): void {
    this.inspecting = false;
    this.inspectYaw = 0;
    this.inspectPitch = 0;
    this.targetInspectYaw = 0;
    this.targetInspectPitch = 0;
  }

  private clearBox(): void {
    this.disposeSnow();
    this.disposeRibbon();
    if (this.boxRoot) {
      this.stage.remove(this.boxRoot);
      disposeObject(this.boxRoot);
    }
    for (const texture of this.itemTextures) texture.dispose();
    this.itemTextures.length = 0;
    this.revealFitPoints.length = 0;
    this.boxRoot = null;
    this.innerPreview = null;
    this.itemGroup = null;
    this.itemTilt = null;
    this.itemIsPainting = false;
    this.itemRevealAllowed = false;
    this.frontPanel = null;
    this.boxWallMaterial = null;
    this.boxlessShell = null;
    this.boxlessShellMaterials.length = 0;
    this.boxlessShellFadeActive = false;
    this.boxlessShellFadeTime = 0;
    this.boxUnwrapPending = false;
    this.boxUnwrapActive = false;
    this.wallMode = 'idle';
    this.wallT = 0;
    this.wallTearOpen = false;
    this.wallCard = null;
    this.wallCardActive = false;
    this.wallOffset.set(0, 0);
  }

  private wrapperShadowPlaneZ(): number {
    if (this.underlayerMesh) return UNDERLAYER_Z + 0.00035;
    if (this.frontPanel) return LID_Z + 0.00035;
    // Boxless painting: its top face sits just under the film.
    return -0.0065;
  }

  private buildWrapperShadow(solver: Solver2D): void {
    this.disposeWrapperShadow();
    const width = solver.config.width;
    const height = solver.config.height;
    const canvasW = 256;
    const canvasH = Math.max(96, Math.min(320, Math.round(canvasW * (height / width))));
    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mask = document.createElement('canvas');
    mask.width = canvasW;
    mask.height = canvasH;
    const maskCtx = mask.getContext('2d');
    if (!maskCtx) return;

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.position.set(0, 0, this.wrapperShadowPlaneZ());
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    this.stage.add(mesh);

    this.wrapperShadowCanvas = canvas;
    this.wrapperShadowCtx = ctx;
    this.wrapperShadowMaskCanvas = mask;
    this.wrapperShadowMaskCtx = maskCtx;
    this.wrapperShadowTexture = texture;
    this.wrapperShadowMesh = mesh;
    this.wrapperShadowMaterial = material;
    this.wrapperShadowIndices = solver.visibleTriangleIndices();
  }

  private updateWrapperShadow(solver: Solver2D): void {
    const ctx = this.wrapperShadowCtx;
    const maskCtx = this.wrapperShadowMaskCtx;
    const canvas = this.wrapperShadowCanvas;
    const mask = this.wrapperShadowMaskCanvas;
    const texture = this.wrapperShadowTexture;
    const mesh = this.wrapperShadowMesh;
    if (!ctx || !maskCtx || !canvas || !mask || !texture || !mesh) return;

    const width = solver.config.width;
    const height = solver.config.height;
    const cw = canvas.width;
    const ch = canvas.height;
    const indices = this.wrapperShadowIndices;

    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.globalCompositeOperation = 'source-over';
    maskCtx.clearRect(0, 0, cw, ch);
    if (indices.length > 0) {
      maskCtx.fillStyle = '#ffffff';
      maskCtx.beginPath();
      for (let i = 0; i < indices.length; i += 3) {
        const na = solver.nodes[indices[i]];
        const nb = solver.nodes[indices[i + 1]];
        const nc = solver.nodes[indices[i + 2]];
        maskCtx.moveTo((na.x / width + 0.5) * cw, (0.5 - na.y / height) * ch);
        maskCtx.lineTo((nb.x / width + 0.5) * cw, (0.5 - nb.y / height) * ch);
        maskCtx.lineTo((nc.x / width + 0.5) * cw, (0.5 - nc.y / height) * ch);
        maskCtx.closePath();
      }
      maskCtx.fill();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.clearRect(0, 0, cw, ch);

    // Shift right and down on screen (solver y grows up, canvas y grows down).
    const offsetX = (0.055 / width) * cw;
    const offsetY = (0.09 / height) * ch;
    ctx.save();
    if (typeof ctx.filter === 'string') {
      // Almost unblurred polygon silhouette: just enough edge softness to
      // avoid a raw 1px stair-step, with no wide penumbra.
      ctx.filter = `blur(${Math.max(0.6, cw * 0.002).toFixed(1)}px)`;
      ctx.globalAlpha = 0.45;
      ctx.drawImage(mask, offsetX, offsetY);
      ctx.filter = `blur(${Math.max(1.2, cw * 0.0045).toFixed(1)}px)`;
      ctx.globalAlpha = 0.18;
      ctx.drawImage(mask, offsetX * 1.1, offsetY * 1.1);
    } else {
      // Fallback for browsers without canvas filters: stack offset soft copies.
      for (let i = 0; i < 6; i += 1) {
        const t = i / 5;
        ctx.globalAlpha = 0.1 + 0.05 * (1 - t);
        const spreadX = offsetX * (0.5 + t * 1.1);
        const spreadY = offsetY * (0.5 + t * 1.1);
        ctx.drawImage(mask, spreadX, spreadY);
      }
    }
    ctx.restore();

    // Recolor the blurred silhouette to a warm dark shadow tone.
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#221912';
    ctx.fillRect(0, 0, cw, ch);

    // Fade softly before the canvas edge so the shadow never spills outside
    // the packaging bounds and has no hard cut line.
    ctx.globalCompositeOperation = 'destination-in';
    const fadeX = cw * 0.03;
    const fadeY = ch * 0.035;
    const horizontal = ctx.createLinearGradient(0, 0, cw, 0);
    horizontal.addColorStop(0, 'rgba(0, 0, 0, 0)');
    horizontal.addColorStop(fadeX / cw, 'rgba(0, 0, 0, 1)');
    horizontal.addColorStop(1 - fadeX / cw, 'rgba(0, 0, 0, 1)');
    horizontal.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = horizontal;
    ctx.fillRect(0, 0, cw, ch);
    const vertical = ctx.createLinearGradient(0, 0, 0, ch);
    vertical.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vertical.addColorStop(fadeY / ch, 'rgba(0, 0, 0, 1)');
    vertical.addColorStop(1 - fadeY / ch, 'rgba(0, 0, 0, 1)');
    vertical.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = vertical;
    ctx.fillRect(0, 0, cw, ch);
    ctx.globalCompositeOperation = 'source-over';

    texture.needsUpdate = true;
    mesh.position.z = this.wrapperShadowPlaneZ();
  }

  private disposeWrapperShadow(): void {
    if (this.wrapperShadowMesh) {
      this.stage.remove(this.wrapperShadowMesh);
      this.wrapperShadowMesh.geometry.dispose();
    }
    this.wrapperShadowMaterial?.dispose();
    this.wrapperShadowTexture?.dispose();
    this.wrapperShadowCanvas = null;
    this.wrapperShadowCtx = null;
    this.wrapperShadowMaskCanvas = null;
    this.wrapperShadowMaskCtx = null;
    this.wrapperShadowTexture = null;
    this.wrapperShadowMesh = null;
    this.wrapperShadowMaterial = null;
    this.wrapperShadowIndices.length = 0;
  }

  private disposeWrapper(): void {
    if (this.wrapperMesh) {
      this.stage.remove(this.wrapperMesh);
    }
    if (this.wrapperGeometry) this.wrapperGeometry.dispose();
    if (this.wrapperMaterial) this.wrapperMaterial.dispose();
    this.disposeFringe();
    this.disposeWrapperShadow();
    this.wrapperMesh = null;
    this.wrapperGeometry = null;
    this.wrapperMaterial = null;
    this.wrapperCreaseUniforms = null;
    this.wrapperCreaseTension = 0;
    this.wrapperMapping = null;
    this.wrapperPalette = null;
    this.wrapperSolver = null;
    this.wrapperIndexVersion = -1;
    this.wrapperFadeActive = false;
  }

  private disposeFringe(): void {
    if (this.fringeMesh) this.stage.remove(this.fringeMesh);
    if (this.fringeGeometry) this.fringeGeometry.dispose();
    if (this.fringeMaterial && this.fringeMaterial !== this.wrapperMaterial) {
      this.fringeMaterial.dispose();
    }
    this.fringeMesh = null;
    this.fringeGeometry = null;
    this.fringeMaterial = null;
    this.fringePosition = null;
    this.fringeColor = null;
    this.fringeUv = null;
    this.fringeAlphaUv = null;
    this.fringeCreaseMask = null;
    this.fringeNormal = null;
    this.fringeEdges = [];
    this.fringeVersion = -1;
  }

  private baseMapFor(preset: WrapperPreset): THREE.CanvasTexture {
    if (preset.look.kind === 'satin') return this.surface.satinMap;
    if (preset.look.kind === 'foil') return this.surface.foilMap;
    if (preset.look.kind === 'glitter') return this.surface.glitterMap;
    if (preset.look.kind === 'kraft') return this.surface.kraftMap;
    return this.surface.paperMap;
  }

  private getWrapperMap(
    preset: WrapperPreset,
    pattern: WrapperPattern,
    wrapColor: number,
    patternShift: readonly [number, number] = [0, 0],
  ): THREE.CanvasTexture {
    const base = this.baseMapFor(preset);
    if (pattern === 'plain') return base;
    const r = (wrapColor >> 16) & 0xff;
    const g = (wrapColor >> 8) & 0xff;
    const b = wrapColor & 0xff;
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    const darkInk = preset.look.kind === 'kraft' || luminance > 158;
    const shiftX = Math.round(patternShift[0] * 1000) / 1000;
    const shiftY = Math.round(patternShift[1] * 1000) / 1000;
    const key = `${preset.id}:${pattern}:${wrapColor}:${darkInk ? 'dark' : 'light'}:${shiftX}:${shiftY}`;
    const cached = this.wrapperMaps.get(key);
    if (cached) return cached;
    const map = createPatternedMap(
      base.image as HTMLCanvasElement,
      pattern,
      wrapColor,
      darkInk,
      shiftX,
      shiftY,
    );
    this.wrapperMaps.set(key, map);
    while (this.wrapperMaps.size > 24) {
      const oldestKey = this.wrapperMaps.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.wrapperMaps.get(oldestKey);
      oldest?.dispose();
      this.wrapperMaps.delete(oldestKey);
    }
    return map;
  }

  private getRibbonMap(style: RibbonStyle, color: number, accent?: number): THREE.CanvasTexture {
    if (style === 'satin' || style === 'foil') return this.ribbonTexture;
    const effectiveAccent = accent ?? 0xf4ecd9;
    const key = `${style}:${color}:${effectiveAccent}`;
    const cached = this.ribbonMaps.get(key);
    if (cached) return cached;
    let map: THREE.CanvasTexture;
    if (style === 'twine') map = createTwineRibbonTexture();
    else if (style === 'plaid') map = createPlaidRibbonTexture(color);
    else map = createStripedRibbonTexture(color, effectiveAccent);
    this.ribbonMaps.set(key, map);
    return map;
  }

  private createRibbonMaterial(
    style: RibbonStyle,
    color: number,
    accent?: number,
  ): THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial {
    const base = new THREE.Color(color);
    if (style === 'striped') {
      return new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: this.getRibbonMap('striped', color, accent),
        roughness: 0.32,
        metalness: 0.12,
        clearcoat: 0.32,
        clearcoatRoughness: 0.3,
        sheen: 0.86,
        sheenRoughness: 0.28,
        sheenColor: new THREE.Color(0xfff4e2),
        envMap: this.envMap,
        envMapIntensity: 0.8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
      });
    }
    if (style === 'twine') {
      return new THREE.MeshStandardMaterial({
        color: base.clone().lerp(new THREE.Color(0xffffff), 0.05),
        map: this.getRibbonMap('twine', color, accent),
        roughness: 0.94,
        metalness: 0,
        envMap: this.envMap,
        envMapIntensity: 0.12,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
      });
    }
    if (style === 'plaid') {
      return new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.getRibbonMap('plaid', color, accent),
        roughness: 0.82,
        metalness: 0.02,
        envMap: this.envMap,
        envMapIntensity: 0.2,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
      });
    }
    if (style === 'foil') {
      return new THREE.MeshPhysicalMaterial({
        color: base.clone().lerp(new THREE.Color(0xffffff), 0.12),
        map: this.ribbonTexture,
        roughness: 0.24,
        metalness: 0.86,
        clearcoat: 0.28,
        clearcoatRoughness: 0.18,
        sheen: 0.35,
        sheenRoughness: 0.3,
        sheenColor: new THREE.Color(0xfff3d8),
        envMap: this.envMap,
        envMapIntensity: 1.5,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
      });
    }
    return new THREE.MeshPhysicalMaterial({
      color: base.clone().lerp(new THREE.Color(0xffffff), 0.05),
      map: this.ribbonTexture,
      roughness: 0.3,
      metalness: 0.16,
      clearcoat: 0.34,
      clearcoatRoughness: 0.28,
      sheen: 0.88,
      sheenRoughness: 0.28,
      sheenColor: base.clone().lerp(new THREE.Color(0xffffff), 0.45),
      envMap: this.envMap,
      envMapIntensity: 0.75,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    });
  }

  private syncBoxWallMaterial(spec: WrapperSpec): void {
    if (!this.boxRoot || !this.boxWallMaterial) return;
    const preset = PRESETS[spec.presetId];
    const wallMaterial = this.createCoverMaterial(preset, spec.palette, {
      transparent: false,
      vertexColors: true,
      side: THREE.FrontSide,
    }, spec.pattern, spec.patternShift);
    const previous = this.boxWallMaterial;
    this.boxRoot.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && mesh.material === previous) mesh.material = wallMaterial;
    });
    previous?.dispose();
    this.boxWallMaterial = wallMaterial;
  }

  private createCoverMaterial(
    preset: WrapperPreset,
    palette: Palette,
    options: { transparent: boolean; vertexColors: boolean; side: THREE.Side },
    pattern: WrapperPattern = 'plain',
    patternShift?: readonly [number, number],
  ): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
    const baseColor = new THREE.Color(palette.wrap);
    const map = this.getWrapperMap(preset, pattern, palette.wrap, patternShift);
    // Patterned maps already contain the palette tint; keep the material white
    // so the ink colour is not multiplied by the wrap colour a second time.
    const color = pattern === 'plain' ? baseColor : new THREE.Color(0xffffff);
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
          map,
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
        map,
        bumpMap: this.surface.satinBump,
        bumpScale: 0.012,
        roughnessMap: this.surface.satinRough,
        roughness: 1,
        metalness: 0,
        clearcoat: 0.4,
        clearcoatRoughness: 0.3,
        sheen: 0.8,
        sheenRoughness: 0.35,
        sheenColor: baseColor.clone().lerp(new THREE.Color(0xffffff), 0.4),
        envMapIntensity: 0.55,
      });
    }

    if (preset.look.kind === 'foil') {
      return new THREE.MeshPhysicalMaterial({
        ...common,
        color: color.clone().lerp(new THREE.Color(0xffffff), 0.04),
        map,
        bumpMap: this.surface.foilBump,
        bumpScale: 0.05,
        roughnessMap: this.surface.foilRough,
        roughness: 1,
        metalness: 1,
        clearcoat: 0.38,
        clearcoatRoughness: 0.08,
        envMapIntensity: 2.05,
      });
    }

    if (preset.look.kind === 'glitter') {
      return new THREE.MeshPhysicalMaterial({
        ...common,
        map,
        bumpMap: this.surface.glitterBump,
        bumpScale: 0.035,
        roughnessMap: this.surface.glitterRough,
        roughness: 1,
        metalness: 0.7,
        clearcoat: 0.72,
        clearcoatRoughness: 0.13,
        sheen: 0.9,
        sheenRoughness: 0.3,
        sheenColor: baseColor.clone().lerp(new THREE.Color(0xffffff), 0.5),
        envMapIntensity: 1.85,
      });
    }

    if (preset.look.kind === 'kraft') {
      return new THREE.MeshStandardMaterial({
        ...common,
        map,
        bumpMap: this.surface.kraftBump,
        bumpScale: 0.024,
        roughnessMap: this.surface.kraftRough,
        roughness: 1,
        metalness: 0,
        envMapIntensity: 0.08,
      });
    }

    return new THREE.MeshStandardMaterial({
      ...common,
      map,
      bumpMap: this.surface.paperBump,
      bumpScale: 0.01,
      roughnessMap: this.surface.paperRough,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.12,
    });
  }

  private mapSheetPoint(
    x: number,
    y: number,
    strain: number,
    dangling = false,
    restX?: number,
    restY?: number,
  ): { x: number; y: number; z: number } {
    const mapping = this.wrapperMapping;
    const solver = this.wrapperSolver;
    if (!mapping || !solver) return { x, y: y + BOX_Y, z: FILM_Z };
    return this.mapSheetPointFor(x, y, strain, dangling, mapping, solver, FILM_Z, restX, restY);
  }

  private mapSheetPointFor(
    x: number,
    y: number,
    strain: number,
    dangling: boolean,
    mapping: WrapperMapping,
    solver: Solver2D,
    zBase: number,
    restX?: number,
    restY?: number,
  ): { x: number; y: number; z: number } {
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
      // Keep the wrapping glued to the box walls at the perimeter: the lift
      // from the finger fades to zero before reaching the sheet edges.
      const edgeBand = clamp01(Math.min(u, 1 - u, v, 1 - v) / 0.11);
      const edgeFade = edgeBand * edgeBand * (3 - 2 * edgeBand);
      lift = Math.min(1, lag / 0.5) * mapping.lift * falloff * edgeFade;
    }

    // Light diagonal creases and fold lines across the paper. They are
    // strongest in the middle and flatten out where the wrap is glued to edges.
    const creaseSeed = this.wrapperCreaseSeed;
    const diagA = u * 0.78 + v * 0.62 + creaseSeed;
    const diagB = u * 0.62 - v * 0.78 - creaseSeed * 0.7;
    const diagC = u * 1.02 - v * 0.58 + creaseSeed * 0.45;
    const foldA = Math.exp(-Math.pow((diagA - 0.98) / 0.06, 2));
    const foldB = Math.exp(-Math.pow((diagB - 0.12) / 0.05, 2));
    const foldC = Math.exp(-Math.pow((diagC - 0.54) / 0.038, 2));
    const creases = (
      0.0072 * foldA
      - 0.0054 * foldB
      + 0.0042 * foldC
      + 0.0015 * Math.sin(diagA * 17.0 + creaseSeed * 3.1) * foldA
    ) * slack * center;

    // A folded flap can overlap another part of the same sheet in 2D. A smooth
    // rest-space relief plus a lift proportional to displacement from rest
    // keeps the moved flap consistently above the sheet below, so overlapping
    // layers never become exactly coplanar and stop flickering / z-fighting.
    let layerOffset = 0;
    if (restX !== undefined && restY !== undefined) {
      const restU = restX / Math.max(0.01, width) + 0.5;
      const restV = restY / Math.max(0.01, height) + 0.5;
      const displacement = Math.hypot(x - restX, y - restY);
      const foldLift = clamp01(displacement / Math.max(0.12, Math.min(width, height) * 0.32)) * 0.0048;
      const restRelief = 0.0011 * restV
        + 0.00055 * Math.sin(restU * 7.3 + restV * 5.1 + creaseSeed)
        + 0.00035 * Math.sin(restU * 13.0 - restV * 9.0 + creaseSeed * 2.3);
      layerOffset = foldLift + restRelief;
    }

    const z = Math.max(zBase + bulge + wrinkle + creases + lift, zBase - 0.0003)
      + (dangling ? 0.008 : 0)
      + layerOffset;
    return { x, y: y + BOX_Y, z };
  }

  private spawnShimmerGlint(index: number, initial: boolean): void {
    const glint = this.shimmerSprites[index];
    const life = 1.1 + Math.random() * 1.7;
    glint.life = life;
    glint.age = initial ? Math.random() * life : 0;
    glint.size = 0.055 + Math.random() * 0.105;
    glint.strength = 0.55 + Math.random() * 0.45;
    glint.phase = Math.random() * Math.PI * 2;
    glint.rotation = Math.random() * Math.PI * 2;
    glint.spin = (Math.random() - 0.5) * 0.32;
    const solver = this.wrapperSolver;
    const width = solver?.config.width ?? this.gift?.box.width ?? 2.05;
    const height = solver?.config.height ?? this.gift?.box.height ?? 1.55;
    let anchorX = (Math.random() - 0.5) * width * 0.9;
    let anchorY = (Math.random() - 0.5) * height * 0.9;
    if (solver) {
      for (let attempt = 0; attempt < 24; attempt += 1) {
        const cx = (Math.random() - 0.5) * width * 0.92;
        const cy = (Math.random() - 0.5) * height * 0.92;
        if (isSheetPointCovered(solver, cx, cy)) {
          anchorX = cx;
          anchorY = cy;
          break;
        }
      }
    }
    glint.anchorX = anchorX;
    glint.anchorY = anchorY;
    glint.material.opacity = 0;
    glint.sprite.visible = false;
  }

  private initShimmerGlints(): void {
    for (let index = 0; index < 11; index += 1) {
      const material = new THREE.SpriteMaterial({
        map: this.shimmerSpriteTexture,
        transparent: true,
        opacity: 0,
        color: 0xffffff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.renderOrder = 6;
      sprite.visible = false;
      this.shimmerScene.add(sprite);
      this.shimmerSprites.push({
        sprite,
        material,
        age: 0,
        life: 1,
        size: 0.08,
        strength: 1,
        phase: 0,
        rotation: 0,
        spin: 0,
        anchorX: 0,
        anchorY: 0,
      });
      this.spawnShimmerGlint(index, true);
    }
  }

  private updateShimmer(dt: number): void {
    const active = Boolean((this.wrapperMesh?.visible && this.wrapperMaterial) || this.underlayerMesh);
    if (!active) {
      for (const glint of this.shimmerSprites) {
        glint.sprite.visible = false;
      }
      return;
    }
    this.shimmerAccumulator += dt;
    if (this.shimmerAccumulator < 0.034) return;
    const step = Math.min(0.1, this.shimmerAccumulator);
    this.shimmerAccumulator = 0;

    const solver = this.wrapperSolver;
    const wrapperVisible = Boolean(this.wrapperMesh?.visible && this.wrapperMapping && solver);
    const opacityScale = wrapperVisible ? (this.wrapperMaterial?.opacity ?? 1) : 0.85;
    const levelBoost = 0.35 + this.shimmerLevel * 0.9;
    const aspect = this.camera.aspect;
    const visibleHeight = 2
      * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      * Math.max(1, this.cameraDistance);
    this.camera.updateMatrixWorld();
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();

    for (let index = 0; index < this.shimmerSprites.length; index += 1) {
      const glint = this.shimmerSprites[index];
      glint.age += step;
      if (glint.age >= glint.life) this.spawnShimmerGlint(index, false);
      const progress = glint.age / glint.life;
      const envelope = Math.pow(Math.sin(Math.PI * clamp01(progress)), 1.4);
      const flicker = 0.76 + 0.24 * Math.sin(glint.age * 13 + glint.phase);
      const alpha = Math.min(
        1,
        envelope * flicker * glint.strength * levelBoost * 0.74,
      ) * opacityScale;
      if (alpha < 0.015) {
        glint.sprite.visible = false;
        continue;
      }

      // Sparkles stay fixed on the packaging plane (do not ride the deforming
      // wrapper) and disappear as soon as wrapping no longer covers that spot.
      if (wrapperVisible && solver && !isSheetPointCovered(solver, glint.anchorX, glint.anchorY)) {
        glint.sprite.visible = false;
        glint.age = glint.life;
        continue;
      }
      const px = glint.anchorX;
      const py = BOX_Y + glint.anchorY;
      const pz = wrapperVisible ? 0.032 : 0.03;

      this.shimmerWorld.set(px, py, pz).applyMatrix4(this.stage.matrixWorld);
      // Project the surface anchor into screen space and draw the glint in a
      // separate orthographic overlay scene on top of the whole frame.
      this.shimmerProjected.copy(this.shimmerWorld).project(this.camera);
      glint.sprite.position.set(
        this.shimmerProjected.x * aspect * 0.5,
        this.shimmerProjected.y * 0.5,
        0,
      );
      const scale = (glint.size * (0.55 + 0.65 * Math.sin(Math.PI * clamp01(progress))))
        / visibleHeight;
      glint.sprite.scale.setScalar(scale);
      glint.material.opacity = alpha;
      glint.material.rotation = glint.rotation + glint.age * glint.spin;
      glint.sprite.visible = true;
    }
  }

  private ensureFringeMaterial(): THREE.MeshStandardMaterial | null {
    if (!this.wrapperMaterial) return null;
    // Fringe and main sheet share one material instance, so every shader
    // effect (holo gradient, crease normals, lighting) is guaranteed identical.
    this.fringeMaterial = this.wrapperMaterial;
    return this.wrapperMaterial;
  }

  private rebuildFringeGeometry(): void {
    if (this.fringeGeometry) this.fringeGeometry.dispose();
    this.fringeGeometry = null;
    this.fringePosition = null;
    this.fringeColor = null;
    this.fringeUv = null;
    this.fringeAlphaUv = null;
    this.fringeCreaseMask = null;
    this.fringeNormal = null;
    if (this.fringeMesh) this.fringeMesh.visible = false;
    if (this.fringeEdges.length === 0) return;

    const verticesPerEdge = (FRINGE_SEGMENTS + 1) * FRINGE_RINGS;
    const vertexCount = this.fringeEdges.length * verticesPerEdge;
    const indices: number[] = [];
    for (let edgeIndex = 0; edgeIndex < this.fringeEdges.length; edgeIndex += 1) {
      const base = edgeIndex * verticesPerEdge;
      for (let alongIndex = 0; alongIndex < FRINGE_SEGMENTS; alongIndex += 1) {
        for (let crossIndex = 0; crossIndex < FRINGE_RINGS - 1; crossIndex += 1) {
          const v00 = base + alongIndex * FRINGE_RINGS + crossIndex;
          const v10 = base + (alongIndex + 1) * FRINGE_RINGS + crossIndex;
          const v01 = v00 + 1;
          const v11 = v10 + 1;
          indices.push(v00, v10, v11, v00, v11, v01);
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
    color.setUsage(THREE.DynamicDrawUsage);
    const uv = new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2);
    uv.setUsage(THREE.DynamicDrawUsage);
    const alphaUv = new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2);
    alphaUv.setUsage(THREE.DynamicDrawUsage);
    const creaseMask = new THREE.BufferAttribute(new Float32Array(vertexCount), 1);
    creaseMask.setUsage(THREE.DynamicDrawUsage);
    const normal = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3);
    normal.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', normal);
    geometry.setAttribute('color', color);
    geometry.setAttribute('uv', uv);
    geometry.setAttribute('uv1', alphaUv);
    geometry.setAttribute('creaseMask', creaseMask);
    geometry.setIndex(indices);

    const material = this.ensureFringeMaterial();
    if (!material) {
      geometry.dispose();
      return;
    }
    if (!this.fringeMesh) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3.5;
      this.stage.add(mesh);
      this.fringeMesh = mesh;
    } else {
      this.fringeMesh.geometry = geometry;
      this.fringeMesh.visible = true;
    }
    this.fringeGeometry = geometry;
    this.fringePosition = position;
    this.fringeColor = color;
    this.fringeUv = uv;
    this.fringeAlphaUv = alphaUv;
    this.fringeCreaseMask = creaseMask;
    this.fringeNormal = normal;
  }


  private updateFringe(solver: Solver2D): void {
    if (
      !this.fringeGeometry
      || !this.fringePosition
      || !this.fringeColor
      || !this.fringeUv
      || !this.fringeAlphaUv
      || !this.fringeCreaseMask
      || !this.fringeNormal
      || this.fringeEdges.length === 0
    ) return;
    const mapping = this.wrapperMapping;
    const tensionRef = mapping?.tensionRef ?? 0.5;
    const highlight = mapping?.highlight ?? 0.3;
    const cell = Math.min(
      solver.config.width / Math.max(1, solver.cols - 1),
      solver.config.height / Math.max(1, solver.rows - 1),
    );
    const baseWidth = Math.max(0.03, Math.min(0.085, cell * 0.78));
    const width = solver.config.width;
    const height = solver.config.height;
    const restPosition = (nodeIndex: number): { x: number; y: number } => {
      const col = nodeIndex % solver.cols;
      const row = Math.floor(nodeIndex / solver.cols);
      return {
        x: -width / 2 + (col / Math.max(1, solver.cols - 1)) * width,
        y: height / 2 - (row / Math.max(1, solver.rows - 1)) * height,
      };
    };

    const wrapperNormals = this.wrapperGeometry?.getAttribute('normal') as THREE.BufferAttribute | null;
    const wrapperMasks = this.wrapperGeometry?.getAttribute('creaseMask') as THREE.BufferAttribute | null;
    const edgeNormals: Array<{ nx: number; ny: number }> = new Array(this.fringeEdges.length);
    const vertexNormals = new Map<number, { x: number; y: number }>();
    const addVertexNormal = (nodeIndex: number, x: number, y: number): void => {
      const current = vertexNormals.get(nodeIndex);
      if (current) {
        current.x += x;
        current.y += y;
      } else {
        vertexNormals.set(nodeIndex, { x, y });
      }
    };

    // Compute one outward normal per torn edge, then share averaged normals at
    // boundary vertices. Adjacent fringe strips therefore meet along the same
    // ray instead of leaving triangular grid-shaped gaps at every corner.
    for (let edgeIndex = 0; edgeIndex < this.fringeEdges.length; edgeIndex += 1) {
      const edge = this.fringeEdges[edgeIndex];
      const na = solver.nodes[edge.a];
      const nb = solver.nodes[edge.b];
      const inner = solver.nodes[edge.innerNode];
      const dx = nb.x - na.x;
      const dy = nb.y - na.y;
      const length = Math.hypot(dx, dy) || 1;
      let nx = -dy / length;
      let ny = dx / length;
      const midX = (na.x + nb.x) / 2;
      const midY = (na.y + nb.y) / 2;
      if ((inner.x - midX) * nx + (inner.y - midY) * ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      edgeNormals[edgeIndex] = { nx, ny };
      addVertexNormal(edge.a, nx * length, ny * length);
      addVertexNormal(edge.b, nx * length, ny * length);
    }
    for (const value of vertexNormals.values()) {
      const length = Math.hypot(value.x, value.y) || 1;
      value.x /= length;
      value.y /= length;
    }

    for (let edgeIndex = 0; edgeIndex < this.fringeEdges.length; edgeIndex += 1) {
      const edge = this.fringeEdges[edgeIndex];
      const na = solver.nodes[edge.a];
      const nb = solver.nodes[edge.b];
      const inner = solver.nodes[edge.innerNode];
      const dx = nb.x - na.x;
      const dy = nb.y - na.y;
      const length = Math.hypot(dx, dy) || 1;
      const tx = dx / length;
      const ty = dy / length;
      const midX = (na.x + nb.x) / 2;
      const midY = (na.y + nb.y) / 2;
      const edgeNormal = edgeNormals[edgeIndex];
      const startNormal = vertexNormals.get(edge.a);
      const endNormal = vertexNormals.get(edge.b);
      const startNx = startNormal ? startNormal.x : edgeNormal.nx;
      const startNy = startNormal ? startNormal.y : edgeNormal.ny;
      const endNx = endNormal ? endNormal.x : edgeNormal.nx;
      const endNy = endNormal ? endNormal.y : edgeNormal.ny;

      const restA = restPosition(edge.a);
      const restB = restPosition(edge.b);
      const restInner = restPosition(edge.innerNode);
      const restDx = restB.x - restA.x;
      const restDy = restB.y - restA.y;
      const restLength = Math.hypot(restDx, restDy) || 1;
      const restTx = restDx / restLength;
      const restTy = restDy / restLength;
      let restNx = -restTy;
      let restNy = restTx;
      const restMidX = (restA.x + restB.x) / 2;
      const restMidY = (restA.y + restB.y) / 2;
      if ((restInner.x - restMidX) * restNx + (restInner.y - restMidY) * restNy > 0) {
        restNx = -restNx;
        restNy = -restNy;
      }
      const tensionA = clamp01(na.strain / tensionRef) * highlight;
      const tensionB = clamp01(nb.strain / tensionRef) * highlight;
      const maskA = wrapperMasks ? wrapperMasks.getX(edge.a) : 0;
      const maskB = wrapperMasks ? wrapperMasks.getX(edge.b) : 0;
      let normalAx = 0;
      let normalAy = 0;
      let normalAz = 1;
      let normalBx = 0;
      let normalBy = 0;
      let normalBz = 1;
      if (wrapperNormals) {
        // Fringe inherits the exact smooth physical normal of the adjacent
        // wrapper boundary (no winding-dependent flip).
        normalAx = wrapperNormals.getX(edge.a);
        normalAy = wrapperNormals.getY(edge.a);
        normalAz = wrapperNormals.getZ(edge.a);
        normalBx = wrapperNormals.getX(edge.b);
        normalBy = wrapperNormals.getY(edge.b);
        normalBz = wrapperNormals.getZ(edge.b);
      }

      // Four deterministic edge styles: wavy tufts, curls, deep shreds, wide peel.
      const seed = hash2(edge.a * 1.37 + edge.b * 2.11 + edge.innerNode * 0.73, 3.3) * 17;
      const style = Math.min(
        FRINGE_STYLES - 1,
        Math.floor(hash2(seed * 1.93 + 4.1, 5.7) * FRINGE_STYLES),
      );
      const waveFreq = 1.0 + hash2(seed * 2.7 + 2.2, 4.9) * (style === 2 ? 1.2 : 1.05);
      const wavePhase = hash2(seed * 2.3 + 1.1, 8.1) * Math.PI * 2;
      const skewFreq = 0.9 + hash2(seed * 3.1 + 4.4, 7.2) * 1.1;
      const skewPhase = hash2(seed * 1.7 + 6.3, 2.4) * Math.PI * 2;
      const amplitude = style === 0 ? 0.2 : style === 1 ? 0.26 : style === 2 ? 0.28 : 0.22;
      const baseReach = style === 0 ? 0.6 : style === 1 ? 0.78 : style === 2 ? 0.68 : 0.98;
      const curl = (edge.dangling ? 0.022 : 0.009) + (style === 3 ? 0.005 : 0);
      const repeats = Math.max(1, Math.round(length / 0.06));
      const edgePhase = hash2(seed * 3.7 + 5.1, 7.9);
      const edgeScale = 0.68 + hash2(seed * 4.7 + 1.9, 6.3) * 0.7;
      const edgeVShift = hash2(seed * 5.3 + 2.8, 4.4);
      const vBase = (style + 0.02) / FRINGE_STYLES;
      const vSpan = (0.9 - edgeVShift * 0.07) / FRINGE_STYLES;
      const mappedA = this.mapSheetPoint(na.x, na.y, na.strain, na.dangling, restA.x, restA.y);
      const mappedB = this.mapSheetPoint(nb.x, nb.y, nb.strain, nb.dangling, restB.x, restB.y);
      const mappedInner = this.mapSheetPoint(inner.x, inner.y, inner.strain, inner.dangling, restInner.x, restInner.y);
      const restUx = restB.x - restA.x;
      const restUy = restB.y - restA.y;
      const restVx = restInner.x - restMidX;
      const restVy = restInner.y - restMidY;
      const physUx = nb.x - na.x;
      const physUy = nb.y - na.y;
      const physVx = inner.x - midX;
      const physVy = inner.y - midY;
      const basisDet = physUx * physVy - physUy * physVx;
      const invDet = Math.abs(basisDet) > 1e-7 ? 1 / basisDet : 0;
      const zMid = (mappedA.z + mappedB.z) / 2;
      const zU = mappedB.z - mappedA.z;
      const zV = mappedInner.z - zMid;

      for (let alongIndex = 0; alongIndex <= FRINGE_SEGMENTS; alongIndex += 1) {
        const along = alongIndex / FRINGE_SEGMENTS;
        // Blend from the shared vertex normals at the ends into this edge's
        // own normal in the middle, so neighbouring strips overlap smoothly.
        const fromStart = along < 0.5 ? 1 - along * 2 : 0;
        const fromEnd = along > 0.5 ? (along - 0.5) * 2 : 0;
        let outX = edgeNormal.nx;
        let outY = edgeNormal.ny;
        if (fromStart > 0) {
          outX = outX * (1 - fromStart) + startNx * fromStart;
          outY = outY * (1 - fromStart) + startNy * fromStart;
        }
        if (fromEnd > 0) {
          outX = outX * (1 - fromEnd) + endNx * fromEnd;
          outY = outY * (1 - fromEnd) + endNy * fromEnd;
        }
        const outLength = Math.hypot(outX, outY) || 1;
        outX /= outLength;
        outY /= outLength;

        const waveA = Math.sin(along * Math.PI * 2 * waveFreq + wavePhase);
        const waveB = Math.sin(along * Math.PI * 2 * (waveFreq * 0.47 + 0.6) + wavePhase * 1.7);
        const crinkle = hash2(edgeIndex * 1.37 + along * 7.3 + seed, 4.7) - 0.5;
        const tatter = hash2(edgeIndex * 2.17 + along * 14.3 + seed, 8.3) - 0.5;
        // Keep the base wide at edge endpoints so corners are fully covered;
        // only slightly narrow it mid-edge to keep shreds varied.
        const vertexPinch = 0.84 + 0.16 * Math.pow(Math.max(0, Math.sin(Math.PI * along)), 0.5);
        const reach = baseWidth * edgeScale * vertexPinch * Math.max(
          0.24,
          baseReach + amplitude * waveA + amplitude * 0.36 * waveB + 0.17 * crinkle + 0.26 * tatter,
        );
        const skew = baseWidth * (
          0.5 * Math.sin(along * Math.PI * 2 * skewFreq + skewPhase)
          + 0.36 * (hash2(edgeIndex * 1.93 + along * 9.7 + seed, 6.3) - 0.5)
          + 0.12 * tatter
        ) * (0.35 + 0.65 * along);
        const lateralWave = (style === 1 || style === 3)
          ? Math.sin(along * Math.PI * 2 * (waveFreq * 0.8 + 0.4) + skewPhase * 0.8) * baseWidth * 0.22
          : 0;
        const shadeAlong = 1 + (tensionA + (tensionB - tensionA) * along);
        // The wrapper edge is a straight segment between its two vertices;
        // match it exactly at cross=0 so the fringe grows out without a seam.
        const baseX3 = mappedA.x + (mappedB.x - mappedA.x) * along;
        const baseY3 = mappedA.y + (mappedB.y - mappedA.y) * along;
        const baseZ3 = mappedA.z + (mappedB.z - mappedA.z) * along;
        const maskAlong = maskA + (maskB - maskA) * along;
        let nxNorm = normalAx + (normalBx - normalAx) * along;
        let nyNorm = normalAy + (normalBy - normalAy) * along;
        let nzNorm = normalAz + (normalBz - normalAz) * along;
        const nLen = Math.hypot(nxNorm, nyNorm, nzNorm) || 1;
        nxNorm /= nLen; nyNorm /= nLen; nzNorm /= nLen;

        for (let crossIndex = 0; crossIndex < FRINGE_RINGS; crossIndex += 1) {
          const cross = crossIndex / (FRINGE_RINGS - 1);
          const distance = reach * cross;
          const lateral = (skew + lateralWave) * cross * cross;
          const dispX = outX * distance + tx * lateral;
          const dispY = outY * distance + ty * lateral;
          // Express the outward displacement in the adjacent wrapper
          // triangle's physical basis, then continue the triangle's rest UV
          // and plane linearly. This makes position, UV and bump derivatives
          // C1-continuous across the tear edge.
          const alpha = invDet !== 0 ? (dispX * physVy - dispY * physVx) * invDet : 0;
          const beta = invDet !== 0 ? (physUx * dispY - physUy * dispX) * invDet : 0;
          const curlNoise = 0.82
            + 0.18 * Math.sin(along * Math.PI * 2 * (waveFreq * 0.6 + 0.5) + wavePhase * 1.3);
          const px = baseX3 + dispX;
          const py = baseY3 + dispY;
          const pz = baseZ3 + alpha * zU + beta * zV
            + curl * cross * cross * curlNoise + 0.0002 * cross * cross;
          const vertex = edgeIndex * (FRINGE_SEGMENTS + 1) * FRINGE_RINGS
            + alongIndex * FRINGE_RINGS
            + crossIndex;
          this.fringePosition.setXYZ(vertex, px, py, pz);
          const shade = shadeAlong;
          this.fringeColor.setXYZ(vertex, shade, shade, shade);
          // Continue the wrapping pattern from the sheet boundary in rest UV
          // space, so the fringe is the same material instead of a differently
          // sampled texture strip glued next to the sheet.
          const restX = restA.x + restUx * along + alpha * restUx + beta * restVx;
          const restY = restA.y + restUy * along + alpha * restUy + beta * restVy;
          this.fringeUv.setXY(vertex, 0.5 + restX / UV_SPAN_X, 0.5 + restY / UV_SPAN_Y);
          // Vary the horizontal phase of the alpha texture per edge too, so
          // every edge gets a different random torn silhouette.
          this.fringeAlphaUv.setXY(
            vertex,
            along * repeats + edgePhase,
            vBase + cross * vSpan,
          );
          this.fringeCreaseMask.setX(vertex, maskAlong);
          this.fringeNormal.setXYZ(vertex, nxNorm, nyNorm, nzNorm);
        }
      }
    }
    this.fringePosition.needsUpdate = true;
    this.fringeColor.needsUpdate = true;
    this.fringeUv.needsUpdate = true;
    this.fringeAlphaUv.needsUpdate = true;
    this.fringeCreaseMask.needsUpdate = true;
    this.fringeNormal.needsUpdate = true;
  }

  private syncFringe(solver: Solver2D): void {
    if (solver.geometryVersion !== this.fringeVersion) {
      this.fringeVersion = solver.geometryVersion;
      this.fringeEdges = solver.tornBoundaryEdges();
      this.rebuildFringeGeometry();
    }
    this.updateFringe(solver);
  }

  private eraseSnowDisc(x: number, y: number, radius: number): boolean {
    if (!this.hasSnow() || !this.snowCtx || !this.snowCanvas) return false;
    const size = this.snowCanvas.width;
    const ctx = this.snowCtx;
    const rx = Math.max(4, (radius / this.snowBoxWidth) * size);
    const ry = Math.max(4, (radius / this.snowBoxHeight) * size);
    const px = (x / this.snowBoxWidth + 0.5) * size;
    const py = (0.5 - y / this.snowBoxHeight) * size;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    const gradient = ctx.createRadialGradient(
      px,
      py,
      Math.min(rx, ry) * 0.45,
      px,
      py,
      Math.max(rx, ry),
    );
    gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
    gradient.addColorStop(0.72, 'rgba(0, 0, 0, 0.96)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    for (const sparkle of this.snowSparkles) {
      if (Math.hypot(sparkle.localX - x, sparkle.localY - y) <= radius * 1.3) {
        sparkle.age = sparkle.life;
      }
    }
    return true;
  }

  private syncSnowWithWrapper(solver: Solver2D): void {
    if (!this.snowMesh || !this.snowTexture || !this.snowCtx || !this.snowCanvas || this.snowFadeActive) {
      return;
    }
    let changed = false;

    if (this.snowDynamicSolver !== solver) {
      this.snowDynamicSolver = solver;
      this.snowNodeLastX = new Float32Array(solver.nodeCount).fill(Number.NaN);
      this.snowNodeLastY = new Float32Array(solver.nodeCount).fill(Number.NaN);
      this.snowEraseVersion = -1;
    }

    const width = solver.config.width;
    const height = solver.config.height;

    // Whenever a tear appears, clear snow over every part of the sheet that is
    // no longer covered by a visible triangle (not just right next to one node).
    if (solver.geometryVersion !== this.snowEraseVersion) {
      this.snowEraseVersion = solver.geometryVersion;
      const cols = 16;
      const rows = 16;
      for (let gy = 0; gy < rows; gy += 1) {
        for (let gx = 0; gx < cols; gx += 1) {
          const x = ((gx + 0.5) / cols - 0.5) * width;
          const y = (0.5 - (gy + 0.5) / rows) * height;
          if (!isSheetPointCovered(solver, x, y)) {
            this.eraseSnowDisc(x, y, 0.105);
            changed = true;
          }
        }
      }
    }

    // Stretched, grabbed or displaced film is no longer a static base for the
    // snow lying on top of it, so melt the snow off that area as soon as it moves.
    const lastX = this.snowNodeLastX;
    const lastY = this.snowNodeLastY;
    if (lastX && lastY) {
      const cell = Math.min(
        width / Math.max(1, solver.cols - 1),
        height / Math.max(1, solver.rows - 1),
      );
      const radius = Math.max(0.1, cell * 1.05);
      for (let i = 0; i < solver.nodeCount; i += 1) {
        const node = solver.nodes[i];
        const restX = -width / 2 + (i % solver.cols) * (width / Math.max(1, solver.cols - 1));
        const row = Math.floor(i / solver.cols);
        const restY = height / 2 - row * (height / Math.max(1, solver.rows - 1));
        const moved = Math.hypot(node.x - restX, node.y - restY);
        const dynamic = node.dangling
          || !node.active
          || node.strain > 0.025
          || moved > cell * 0.12;
        if (!dynamic) continue;
        const prevX = lastX[i];
        const prevY = lastY[i];
        if (Number.isNaN(prevX) || Math.hypot(node.x - prevX, node.y - prevY) > radius * 0.48) {
          this.eraseSnowDisc(node.x, node.y, radius);
          lastX[i] = node.x;
          lastY[i] = node.y;
          changed = true;
        }
      }
    }

    if (changed) {
      this.snowTexture.needsUpdate = true;
      this.snowRemaining = this.measureSnow(this.snowCtx, this.snowCanvas.width);
      if (this.snowRemaining <= Math.max(0.03, this.snowInitial * 0.45)) {
        this.sweepAwaySnow();
      }
    }
  }

  private syncWrapper(dt = 0): void {
    if (!this.wrapperMesh || !this.wrapperGeometry || !this.wrapperSolver || !this.wrapperMapping) return;
    if (!this.wrapperMesh.visible) return;

    const geometry = this.wrapperGeometry;
    const solver = this.wrapperSolver;

    if (solver.geometryVersion !== this.wrapperIndexVersion) {
      const indices = solver.visibleTriangleIndices();
      geometry.setIndex(indices);
      this.wrapperShadowIndices = indices;
      this.wrapperIndexVersion = solver.geometryVersion;
    }

    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
    const color = geometry.getAttribute('color') as THREE.BufferAttribute;
    const creaseMask = geometry.getAttribute('creaseMask') as THREE.BufferAttribute;
    const mapping = this.wrapperMapping;
    const grabNode = solver.grabIndex !== null ? solver.nodes[solver.grabIndex] : null;
    const grabPull = clamp01(solver.grabLag() / 0.16);
    const grabRadius = Math.min(solver.config.width, solver.config.height) * 0.2;
    const strainRef = Math.max(0.02, mapping.tensionRef * 0.85);

    for (let i = 0; i < solver.nodeCount; i++) {
      const node = solver.nodes[i];
      const col = i % solver.cols;
      const row = Math.floor(i / solver.cols);
      const restX = (col / Math.max(1, solver.cols - 1) - 0.5) * solver.config.width;
      const restY = (0.5 - row / Math.max(1, solver.rows - 1)) * solver.config.height;
      const mapped = this.mapSheetPoint(node.x, node.y, node.strain, node.dangling, restX, restY);
      position.setXYZ(i, mapped.x, mapped.y, mapped.z);
      const tension = clamp01(node.strain / mapping.tensionRef);
      const factor = 1 + tension * mapping.highlight;
      color.setXYZ(i, factor, factor, factor);
      let mask = clamp01((node.strain / strainRef - 0.42) / 0.58);
      if (grabNode && grabPull > 0) {
        const dist = Math.hypot(node.x - grabNode.x, node.y - grabNode.y);
        const falloff = Math.max(0, 1 - dist / Math.max(0.05, grabRadius));
        const grabMask = falloff * falloff * falloff * falloff * grabPull;
        if (grabMask > mask) mask = grabMask;
      }
      const clampedMask = clamp01(mask);
      const smoothMask = clampedMask * clampedMask * (3 - 2 * clampedMask);
      creaseMask.setX(i, smoothMask);
    }

    position.needsUpdate = true;
    color.needsUpdate = true;
    creaseMask.needsUpdate = true;
    this.computeWrapperNormals(position, normal, solver);
    normal.needsUpdate = true;
    this.updateWrapperCrease(solver, mapping, dt);
    this.updateWrapperShadow(solver);
    this.syncSnowWithWrapper(solver);
    this.syncFringe(solver);
  }

  private computeWrapperNormals(
    position: THREE.BufferAttribute,
    normal: THREE.BufferAttribute,
    solver: Solver2D,
  ): void {
    const cols = solver.cols;
    const rows = solver.rows;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const i = row * cols + col;
        const x = position.getX(i);
        const y = position.getY(i);
        const z = position.getZ(i);
        let lx = x; let ly = y; let lz = z;
        let rx = x; let ry = y; let rz = z;
        let ux = x; let uy = y; let uz = z;
        let dx = x; let dy = y; let dz = z;
        if (col > 0 && solver.isLinkAlive(i, i - 1)) {
          lx = position.getX(i - 1); ly = position.getY(i - 1); lz = position.getZ(i - 1);
        }
        if (col < cols - 1 && solver.isLinkAlive(i, i + 1)) {
          const j = i + 1;
          rx = position.getX(j); ry = position.getY(j); rz = position.getZ(j);
        }
        if (row > 0 && solver.isLinkAlive(i, i - cols)) {
          const j = i - cols;
          ux = position.getX(j); uy = position.getY(j); uz = position.getZ(j);
        }
        if (row < rows - 1 && solver.isLinkAlive(i, i + cols)) {
          const j = i + cols;
          dx = position.getX(j); dy = position.getY(j); dz = position.getZ(j);
        }
        const ax = rx - lx; const ay = ry - ly; const az = rz - lz;
        const bx = ux - dx; const by = uy - dy; const bz = uz - dz;
        // Smooth physical normal of the sheet (grid axes +U x +V). The
        // shader uses it directly instead of flipping by face winding, so
        // folded or projected-flipped triangles keep consistent lighting.
        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        const length = Math.hypot(nx, ny, nz);
        if (length < 1e-8) {
          normal.setXYZ(i, 0, 0, 1);
        } else {
          normal.setXYZ(i, nx / length, ny / length, nz / length);
        }
      }
    }
  }

  private updateWrapperCrease(
    solver: Solver2D,
    mapping: WrapperMapping,
    dt: number,
  ): void {
    const crease = this.wrapperCreaseUniforms;
    if (!crease) return;
    let maxStrain = 0;
    for (let i = 0; i < solver.nodeCount; i += 1) {
      if (solver.nodes[i].strain > maxStrain) maxStrain = solver.nodes[i].strain;
    }
    const strainTension = clamp01(maxStrain / Math.max(0.01, mapping.tensionRef * 1.15));
    const lagTension = clamp01(solver.grabLag() / 0.45);
    const target = Math.max(strainTension * 0.92, lagTension * 0.85);
    if (solver.grabIndex !== null) {
      const node = solver.nodes[solver.grabIndex];
      const lagX = solver.grabTargetX - node.x;
      const lagY = solver.grabTargetY - node.y;
      const lagLength = Math.hypot(lagX, lagY);
      // Use the stable radial direction from the box centre to the pull point
      // instead of the jittery instantaneous finger lag, and turn it slowly.
      let dirX = solver.grabTargetX;
      let dirY = solver.grabTargetY;
      let dirLength = Math.hypot(dirX, dirY);
      if (dirLength < 0.12) {
        dirX = node.x;
        dirY = node.y;
        dirLength = Math.hypot(dirX, dirY);
      }
      if (dirLength > 0.08 && lagLength > 0.004) {
        const tx = dirX / dirLength;
        const ty = dirY / dirLength;
        const k = dt > 0 ? 1 - Math.exp(-dt * 1.8) : 1;
        const nx = crease.dir.value.x + (tx - crease.dir.value.x) * k;
        const ny = crease.dir.value.y + (ty - crease.dir.value.y) * k;
        const nLength = Math.hypot(nx, ny) || 1;
        crease.dir.value.set(nx / nLength, ny / nLength);
      }
    }
    const blend = dt > 0 ? 1 - Math.exp(-dt * 3.8) : 1;
    this.wrapperCreaseTension += (target - this.wrapperCreaseTension) * blend;
    const tension = clamp01(this.wrapperCreaseTension);
    const eased = tension * tension * (3 - 2 * tension);
    crease.strength.value = 1.55 * eased;
    crease.scale.value.set(1 - 0.36 * eased, 1 + 0.055 * eased);
  }
}
