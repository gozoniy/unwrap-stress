import * as THREE from 'three';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rot: number;
  spin: number;
  size: number;
  r: number;
  g: number;
  b: number;
  life: number;
  ttl: number;
  gravity: number;
  drag: number;
}

const MAX_PARTICLES = 96;
const tempColor = new THREE.Color();
const tempMatrix = new THREE.Object3D();

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function channel(hex: number, channelIndex: number): number {
  return ((hex >> (16 - channelIndex * 8)) & 0xff) / 255;
}

export class ParticleSystem {
  readonly mesh: THREE.InstancedMesh;

  private readonly items: Particle[] = [];

  constructor() {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.count = 0;
  }

  spawnScraps(x: number, y: number, z: number, color: number, count: number, dirX: number, dirY: number): void {
    const baseAngle = Math.atan2(dirY, dirX);
    const baseR = channel(color, 0);
    const baseG = channel(color, 1);
    const baseB = channel(color, 2);
    for (let i = 0; i < count; i++) {
      if (this.items.length >= MAX_PARTICLES) return;
      const angle = baseAngle + (Math.random() - 0.5) * 2.1;
      const speed = 0.7 + Math.random() * 1.7;
      const lighten = Math.random() * 0.28;
      const darken = 1 - Math.random() * 0.16;
      const size = 0.035 + Math.random() * 0.055;
      this.items.push({
        x: x + (Math.random() - 0.5) * 0.06,
        y: y + (Math.random() - 0.5) * 0.06,
        z: z + Math.random() * 0.08,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 0.35,
        vz: 0.35 + Math.random() * 1.1,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 13,
        size,
        r: Math.min(1, baseR * darken + lighten),
        g: Math.min(1, baseG * darken + lighten),
        b: Math.min(1, baseB * darken + lighten),
        life: 0,
        ttl: 0.55 + Math.random() * 0.45,
        gravity: 3.6,
        drag: 0.9,
      });
    }
  }

  spawnConfetti(x: number, y: number, z: number, colors: number[], count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.items.length >= MAX_PARTICLES) return;
      const color = colors[Math.floor(Math.random() * colors.length)];
      const angle = Math.random() * Math.PI * 2;
      const horizontal = 0.5 + Math.random() * 1.7;
      this.items.push({
        x: x + (Math.random() - 0.5) * 0.5,
        y: y + (Math.random() - 0.5) * 0.25,
        z: z + (Math.random() - 0.5) * 0.2,
        vx: Math.cos(angle) * horizontal,
        vy: 0.8 + Math.random() * 2.1,
        vz: 0.4 + Math.random() * 1.2,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 10,
        size: 0.045 + Math.random() * 0.05,
        r: channel(color, 0),
        g: channel(color, 1),
        b: channel(color, 2),
        life: 0,
        ttl: 1.1 + Math.random() * 0.8,
        gravity: 3.4,
        drag: 0.75,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.life += dt;
      if (p.life >= p.ttl) {
        this.items[i] = this.items[this.items.length - 1];
        this.items.pop();
        continue;
      }
      p.vy -= p.gravity * dt;
      const dragFactor = Math.max(0, 1 - p.drag * dt);
      p.vx *= dragFactor;
      p.vz *= dragFactor;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
    }

    const count = this.items.length;
    this.mesh.count = count;
    for (let i = 0; i < count; i++) {
      const p = this.items[i];
      const fade = 1 - smoothstep(0.7, 1, p.life / p.ttl);
      tempMatrix.position.set(p.x, p.y, p.z);
      tempMatrix.rotation.set(0, 0, p.rot);
      tempMatrix.scale.setScalar(Math.max(0.0001, p.size * fade));
      tempMatrix.updateMatrix();
      this.mesh.setMatrixAt(i, tempMatrix.matrix);
      tempColor.setRGB(p.r, p.g, p.b);
      this.mesh.setColorAt(i, tempColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.items.length = 0;
    this.mesh.count = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const material = this.mesh.material;
    if (Array.isArray(material)) {
      for (const item of material) item.dispose();
    } else {
      material.dispose();
    }
  }
}
