export type PinPattern = 'top' | 'corners' | 'sides' | 'perimeter';

export interface SolverConfig {
  cols: number;
  rows: number;
  width: number;
  height: number;
  iterations: number;
  damping: number;
  grabFollow: number;
  grabMaxStep: number;
  damageStrain: number;
  damageRate: number;
  propagation: number;
  snapStrain: number;
}

export interface SolverNode {
  x: number;
  y: number;
  px: number;
  py: number;
  pinned: boolean;
  active: boolean;
  strain: number;
}

export interface SolverLink {
  a: number;
  b: number;
  rest: number;
  alive: boolean;
  strain: number;
  damage: number;
}

export interface SolverTriangle {
  a: number;
  b: number;
  c: number;
  ab: number;
  bc: number;
  ca: number;
  cx: number;
  cy: number;
}

export interface BreakEvent {
  x: number;
  y: number;
  strain: number;
}

export interface CoverageRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface CoverageProbe {
  x: number;
  y: number;
}

export function makeCoverageProbes(rect: CoverageRect, cols = 9, rows = 7): CoverageProbe[] {
  const probes: CoverageProbe[] = [];
  const stepX = (rect.maxX - rect.minX) / cols;
  const stepY = (rect.maxY - rect.minY) / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      probes.push({
        x: rect.minX + (col + 0.5) * stepX,
        y: rect.minY + (row + 0.5) * stepY,
      });
    }
  }
  return probes;
}

function pointInTriangle(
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

export class Solver2D {
  readonly config: SolverConfig;
  readonly cols: number;
  readonly rows: number;
  readonly nodes: SolverNode[] = [];
  readonly links: SolverLink[] = [];
  readonly triangles: SolverTriangle[] = [];
  readonly breakEvents: BreakEvent[] = [];

  geometryVersion = 1;

  private readonly adjacency: number[][] = [];
  private grabIndexInternal: number | null = null;
  private grabTargetXInternal = 0;
  private grabTargetYInternal = 0;
  private totalBrokenInternal = 0;

  constructor(config: SolverConfig) {
    this.config = config;
    this.cols = Math.max(2, Math.floor(config.cols));
    this.rows = Math.max(2, Math.floor(config.rows));

    const total = this.cols * this.rows;
    const stepX = config.width / (this.cols - 1);
    const stepY = config.height / (this.rows - 1);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const x = -config.width / 2 + col * stepX;
        const y = config.height / 2 - row * stepY;
        this.nodes.push({ x, y, px: x, py: y, pinned: false, active: true, strain: 0 });
        this.adjacency.push([]);
      }
    }

    const linkMap = new Map<number, number>();
    const addLink = (a: number, b: number): number => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * total + hi;
      const existing = linkMap.get(key);
      if (existing !== undefined) return existing;
      const na = this.nodes[a];
      const nb = this.nodes[b];
      const index = this.links.length;
      this.links.push({
        a,
        b,
        rest: Math.hypot(nb.x - na.x, nb.y - na.y),
        alive: true,
        strain: 0,
        damage: 0,
      });
      linkMap.set(key, index);
      this.adjacency[a].push(index);
      this.adjacency[b].push(index);
      return index;
    };

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const a = this.indexAt(col, row);
        if (col < this.cols - 1) addLink(a, this.indexAt(col + 1, row));
        if (row < this.rows - 1) addLink(a, this.indexAt(col, row + 1));
        if (col < this.cols - 1 && row < this.rows - 1) {
          addLink(this.indexAt(col + 1, row), this.indexAt(col, row + 1));
        }
      }
    }

    for (let row = 0; row < this.rows - 1; row++) {
      for (let col = 0; col < this.cols - 1; col++) {
        const a = this.indexAt(col, row);
        const b = this.indexAt(col + 1, row);
        const c = this.indexAt(col, row + 1);
        const d = this.indexAt(col + 1, row + 1);
        const ab = addLink(a, b);
        const bc = addLink(b, c);
        const ca = addLink(c, a);
        const bd = addLink(b, d);
        const cd = addLink(c, d);
        this.triangles.push({
          a,
          b,
          c,
          ab,
          bc,
          ca,
          cx: (this.nodes[a].x + this.nodes[b].x + this.nodes[c].x) / 3,
          cy: (this.nodes[a].y + this.nodes[b].y + this.nodes[c].y) / 3,
        });
        this.triangles.push({
          a: b,
          b: d,
          c,
          ab: bd,
          bc: cd,
          ca: bc,
          cx: (this.nodes[b].x + this.nodes[d].x + this.nodes[c].x) / 3,
          cy: (this.nodes[b].y + this.nodes[d].y + this.nodes[c].y) / 3,
        });
      }
    }

    this.recomputeActive();
  }

  get nodeCount(): number {
    return this.nodes.length;
  }

  get linkCount(): number {
    return this.links.length;
  }

  get totalBroken(): number {
    return this.totalBrokenInternal;
  }

  get grabIndex(): number | null {
    return this.grabIndexInternal;
  }

  get grabTargetX(): number {
    return this.grabTargetXInternal;
  }

  get grabTargetY(): number {
    return this.grabTargetYInternal;
  }

  indexAt(col: number, row: number): number {
    return row * this.cols + col;
  }

  applyPinPattern(pattern: PinPattern): void {
    for (const node of this.nodes) node.pinned = false;

    if (pattern === 'top') {
      const from = Math.round((this.cols - 1) * 0.4);
      const to = Math.round((this.cols - 1) * 0.6);
      for (let col = from; col <= to; col++) this.pinNode(this.indexAt(col, 0));
    } else if (pattern === 'corners') {
      this.pinNode(this.indexAt(0, 0));
      this.pinNode(this.indexAt(this.cols - 1, 0));
      this.pinNode(this.indexAt(0, this.rows - 1));
      this.pinNode(this.indexAt(this.cols - 1, this.rows - 1));
    } else if (pattern === 'perimeter') {
      for (let col = 0; col < this.cols; col++) {
        this.pinNode(this.indexAt(col, 0));
        this.pinNode(this.indexAt(col, this.rows - 1));
      }
      for (let row = 1; row < this.rows - 1; row++) {
        this.pinNode(this.indexAt(0, row));
        this.pinNode(this.indexAt(this.cols - 1, row));
      }
    } else {
      const rowA = Math.round((this.rows - 1) * 0.38);
      const rowB = Math.round((this.rows - 1) * 0.62);
      this.pinNode(this.indexAt(0, rowA));
      this.pinNode(this.indexAt(0, rowB));
      this.pinNode(this.indexAt(this.cols - 1, rowA));
      this.pinNode(this.indexAt(this.cols - 1, rowB));
    }

    this.recomputeActive();
    this.geometryVersion += 1;
  }

  nearestGrabNode(x: number, y: number, maxDistance: number): number | null {
    let best: number | null = null;
    let bestDistanceSq = maxDistance * maxDistance;
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (!node.active || node.pinned) continue;
      const dx = node.x - x;
      const dy = node.y - y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq <= bestDistanceSq) {
        bestDistanceSq = distanceSq;
        best = i;
      }
    }
    return best;
  }

  grab(index: number): boolean {
    const node = this.nodes[index];
    if (!node || !node.active || node.pinned) return false;
    this.grabIndexInternal = index;
    this.grabTargetXInternal = node.x;
    this.grabTargetYInternal = node.y;
    return true;
  }

  setGrabTarget(x: number, y: number): void {
    if (this.grabIndexInternal === null) return;
    this.grabTargetXInternal = x;
    this.grabTargetYInternal = y;
  }

  release(): void {
    if (this.grabIndexInternal === null) return;
    this.grabIndexInternal = null;
    this.recomputeActive();
    this.geometryVersion += 1;
  }

  grabLag(): number {
    if (this.grabIndexInternal === null) return 0;
    const node = this.nodes[this.grabIndexInternal];
    return Math.hypot(this.grabTargetXInternal - node.x, this.grabTargetYInternal - node.y);
  }

  step(): void {
    const cfg = this.config;
    const damping = 1 - cfg.damping;

    for (const node of this.nodes) {
      if (node.pinned || !node.active) continue;
      const vx = (node.x - node.px) * damping;
      const vy = (node.y - node.py) * damping;
      node.px = node.x;
      node.py = node.y;
      node.x += vx;
      node.y += vy;
    }

    if (this.grabIndexInternal !== null) {
      const node = this.nodes[this.grabIndexInternal];
      if (node.active && !node.pinned) {
        const dx = this.grabTargetXInternal - node.x;
        const dy = this.grabTargetYInternal - node.y;
        const distance = Math.hypot(dx, dy);
        if (distance > 1e-6) {
          const move = Math.min(distance, cfg.grabMaxStep, distance * cfg.grabFollow);
          node.x += (dx / distance) * move;
          node.y += (dy / distance) * move;
        }
        node.px = node.x;
        node.py = node.y;
      }
    }

    for (let iteration = 0; iteration < cfg.iterations; iteration++) {
      this.solveLinks();
    }

    for (const node of this.nodes) node.strain = 0;

    const breaking: number[] = [];
    for (let linkId = 0; linkId < this.links.length; linkId++) {
      const link = this.links[linkId];
      if (!link.alive) continue;
      const a = this.nodes[link.a];
      const b = this.nodes[link.b];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const strain = (length - link.rest) / link.rest;
      link.strain = strain;
      if (a.active && b.active) {
        const positive = Math.max(0, strain);
        if (positive > a.strain) a.strain = positive;
        if (positive > b.strain) b.strain = positive;
      }
      if (strain > cfg.damageStrain) {
        link.damage += (strain - cfg.damageStrain) * cfg.damageRate;
      }
      if (link.damage >= 1 || strain >= cfg.snapStrain) {
        breaking.push(linkId);
      }
    }

    let broke = false;
    for (const linkId of breaking) {
      const link = this.links[linkId];
      if (!link.alive) continue;
      link.alive = false;
      this.totalBrokenInternal += 1;
      broke = true;
      const a = this.nodes[link.a];
      const b = this.nodes[link.b];
      if (this.breakEvents.length < 24) {
        this.breakEvents.push({
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          strain: Math.max(0, link.strain),
        });
      }
      for (const nodeIndex of [link.a, link.b]) {
        for (const adjacentId of this.adjacency[nodeIndex]) {
          const adjacent = this.links[adjacentId];
          if (!adjacent.alive) continue;
          if (adjacent.strain <= cfg.damageStrain * 0.5) continue;
          adjacent.damage += cfg.propagation * (0.4 + Math.max(0, adjacent.strain));
        }
      }
    }

    if (broke) {
      this.recomputeActive();
      this.geometryVersion += 1;
    }
  }

  takeBreakEvents(): BreakEvent[] {
    const events = this.breakEvents.slice();
    this.breakEvents.length = 0;
    return events;
  }

  openness(probes: readonly CoverageProbe[]): number {
    if (probes.length === 0) return 1;
    const covered = new Uint8Array(probes.length);
    let coveredCount = 0;

    for (const triangle of this.triangles) {
      if (coveredCount === probes.length) break;
      const a = this.nodes[triangle.a];
      const b = this.nodes[triangle.b];
      const c = this.nodes[triangle.c];
      const visible = this.links[triangle.ab].alive
        && this.links[triangle.bc].alive
        && this.links[triangle.ca].alive
        && a.active
        && b.active
        && c.active;
      if (!visible) continue;
      for (let i = 0; i < probes.length; i++) {
        if (covered[i]) continue;
        const probe = probes[i];
        if (pointInTriangle(probe.x, probe.y, a.x, a.y, b.x, b.y, c.x, c.y)) {
          covered[i] = 1;
          coveredCount += 1;
        }
      }
    }

    return 1 - coveredCount / probes.length;
  }

  coverage(rect: CoverageRect): number {
    let total = 0;
    let covered = 0;
    for (const triangle of this.triangles) {
      if (
        triangle.cx < rect.minX
        || triangle.cx > rect.maxX
        || triangle.cy < rect.minY
        || triangle.cy > rect.maxY
      ) {
        continue;
      }
      total += 1;
      const a = this.nodes[triangle.a];
      const b = this.nodes[triangle.b];
      const c = this.nodes[triangle.c];
      const visible = this.links[triangle.ab].alive
        && this.links[triangle.bc].alive
        && this.links[triangle.ca].alive
        && a.active
        && b.active
        && c.active;
      if (visible) covered += 1;
    }
    if (total === 0) return 1;
    return 1 - covered / total;
  }

  visibleTriangleIndices(): number[] {
    const indices: number[] = [];
    for (const triangle of this.triangles) {
      const a = this.nodes[triangle.a];
      const b = this.nodes[triangle.b];
      const c = this.nodes[triangle.c];
      const visible = this.links[triangle.ab].alive
        && this.links[triangle.bc].alive
        && this.links[triangle.ca].alive
        && a.active
        && b.active
        && c.active;
      if (visible) indices.push(triangle.a, triangle.b, triangle.c);
    }
    return indices;
  }

  private pinNode(index: number): void {
    const node = this.nodes[index];
    node.pinned = true;
    node.px = node.x;
    node.py = node.y;
  }

  private solveLinks(): void {
    for (const link of this.links) {
      if (!link.alive) continue;
      const a = this.nodes[link.a];
      const b = this.nodes[link.b];
      if (!a.active || !b.active) continue;
      const weightA = a.pinned || link.a === this.grabIndexInternal ? 0 : 1;
      const weightB = b.pinned || link.b === this.grabIndexInternal ? 0 : 1;
      const weightSum = weightA + weightB;
      if (weightSum === 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 1e-9) continue;
      const correction = (distance - link.rest) / distance;
      if (weightA > 0) {
        const factor = (correction * weightA) / weightSum;
        a.x += dx * factor;
        a.y += dy * factor;
      }
      if (weightB > 0) {
        const factor = (correction * weightB) / weightSum;
        b.x -= dx * factor;
        b.y -= dy * factor;
      }
    }
  }

  private recomputeActive(): void {
    for (const node of this.nodes) node.active = false;
    const queue: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.nodes[i].pinned) {
        this.nodes[i].active = true;
        queue.push(i);
      }
    }
    if (this.grabIndexInternal !== null && !this.nodes[this.grabIndexInternal].active) {
      this.nodes[this.grabIndexInternal].active = true;
      queue.push(this.grabIndexInternal);
    }
    let cursor = 0;
    while (cursor < queue.length) {
      const nodeIndex = queue[cursor];
      cursor += 1;
      for (const linkId of this.adjacency[nodeIndex]) {
        const link = this.links[linkId];
        if (!link.alive) continue;
        const other = link.a === nodeIndex ? link.b : link.a;
        if (!this.nodes[other].active) {
          this.nodes[other].active = true;
          queue.push(other);
        }
      }
    }
  }
}
