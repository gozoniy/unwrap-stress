export type PinPattern = 'top' | 'corners' | 'sides' | 'perimeter';

export interface SolverConfig {
  cols: number;
  rows: number;
  width: number;
  height: number;
  gravity: number;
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
  dangling: boolean;
  anchored: boolean;
  strain: number;
}

export interface SolverLink {
  a: number;
  b: number;
  rest: number;
  alive: boolean;
  strain: number;
  damage: number;
  shielded: boolean;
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

export interface TornBoundaryEdge {
  /** Node indices of the edge on the visible side of a tear. */
  a: number;
  b: number;
  /** Opposite (interior) vertex of the visible triangle, used to find the outward side. */
  innerNode: number;
  length: number;
  /** Outward unit normal at the time the edge list was built. */
  nx: number;
  ny: number;
  dangling: boolean;
  tension: number;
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
  private readonly linkLookup = new Map<number, number>();
  private readonly grabs = new Map<number, { index: number; targetX: number; targetY: number }>();
  private readonly grabbedNodes = new Set<number>();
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
        this.nodes.push({ x, y, px: x, py: y, pinned: false, active: true, dangling: false, anchored: false, strain: 0 });
        this.adjacency.push([]);
      }
    }

    const addLink = (a: number, b: number): number => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * total + hi;
      const existing = this.linkLookup.get(key);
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
        shielded: false,
      });
      this.linkLookup.set(key, index);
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
    const first = this.grabs.values().next();
    return first.done ? null : first.value.index;
  }

  get grabIndices(): number[] {
    return Array.from(this.grabs.values(), (grab) => grab.index);
  }

  get grabTargetX(): number {
    const first = this.grabs.values().next();
    return first.done ? 0 : first.value.targetX;
  }

  get grabTargetY(): number {
    const first = this.grabs.values().next();
    return first.done ? 0 : first.value.targetY;
  }

  grabLagFor(pointerId: number): number {
    const grab = this.grabs.get(pointerId);
    if (!grab) return 0;
    const node = this.nodes[grab.index];
    return Math.hypot(grab.targetX - node.x, grab.targetY - node.y);
  }

  indexAt(col: number, row: number): number {
    return row * this.cols + col;
  }

  isLinkAlive(a: number, b: number): boolean {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const linkId = this.linkLookup.get(lo * this.nodes.length + hi);
    return linkId !== undefined && this.links[linkId].alive;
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

  grab(index: number, pointerId = 0): boolean {
    const node = this.nodes[index];
    if (!node || !node.active || node.pinned) return false;
    if (this.grabbedNodes.has(index)) return false;
    this.grabs.set(pointerId, { index, targetX: node.x, targetY: node.y });
    this.grabbedNodes.add(index);
    this.rebuildShield();
    return true;
  }

  setGrabTarget(x: number, y: number, pointerId = 0): void {
    const grab = this.grabs.get(pointerId);
    if (!grab) return;
    grab.targetX = x;
    grab.targetY = y;
  }

  /** Releases one pointer's grab, or every active grab when no id is given. */
  release(pointerId?: number): void {
    if (pointerId === undefined) {
      if (this.grabs.size === 0) return;
      this.grabs.clear();
    } else if (!this.grabs.delete(pointerId)) {
      return;
    }
    this.grabbedNodes.clear();
    for (const grab of this.grabs.values()) this.grabbedNodes.add(grab.index);
    if (this.grabs.size === 0) this.clearShield();
    else this.rebuildShield();
    this.recomputeActive();
    this.geometryVersion += 1;
  }

  private clearShield(): void {
    for (const link of this.links) link.shielded = false;
  }

  private rebuildShield(): void {
    this.clearShield();
    // Protect compact patches around every fingertip so each grabbed piece
    // tears out as a dense flap instead of unravelling into a toothed trail.
    const radius = 0.27;
    for (const grab of this.grabs.values()) {
      const node = this.nodes[grab.index];
      for (const link of this.links) {
        if (!link.alive) continue;
        const a = this.nodes[link.a];
        const b = this.nodes[link.b];
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        if (Math.hypot(midX - node.x, midY - node.y) <= radius) link.shielded = true;
      }
    }
  }

  grabLag(): number {
    let maxLag = 0;
    for (const grab of this.grabs.values()) {
      const node = this.nodes[grab.index];
      const lag = Math.hypot(grab.targetX - node.x, grab.targetY - node.y);
      if (lag > maxLag) maxLag = lag;
    }
    return maxLag;
  }

  step(): void {
    const cfg = this.config;
    const damping = 1 - cfg.damping;

    const activeGravityStep = this.config.gravity / 3600;
    const danglingGravityStep = Math.max(6, this.config.gravity * 2.7) / 3600;
    for (const node of this.nodes) {
      if (node.pinned || node.anchored) continue;
      if (!node.active && !node.dangling) continue;
      const vx = (node.x - node.px) * damping;
      let vy = (node.y - node.py) * damping;
      if (node.dangling) vy -= danglingGravityStep;
      else if (node.active) vy -= activeGravityStep;
      node.px = node.x;
      node.py = node.y;
      node.x += vx;
      node.y += vy;
    }

    for (const grab of this.grabs.values()) {
      const node = this.nodes[grab.index];
      if (node.active && !node.pinned) {
        const dx = grab.targetX - node.x;
        const dy = grab.targetY - node.y;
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
      if (!a.active || !b.active) continue;
      const positive = Math.max(0, strain);
      if (positive > a.strain) a.strain = positive;
      if (positive > b.strain) b.strain = positive;
      if (link.shielded) {
        // Shielded links still break when overstretched, but with a tighter cap
        // so the grabbed flap keeps its density near the tension point.
        if (strain >= Math.min(cfg.snapStrain * 1.25, 0.72)) breaking.push(linkId);
        continue;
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
          if (adjacent.shielded) continue;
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
        && (a.active || a.dangling)
        && (b.active || b.dangling)
        && (c.active || c.dangling);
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

  private isTriangleVisible(triangle: SolverTriangle): boolean {
    const a = this.nodes[triangle.a];
    const b = this.nodes[triangle.b];
    const c = this.nodes[triangle.c];
    return this.links[triangle.ab].alive
      && this.links[triangle.bc].alive
      && this.links[triangle.ca].alive
      && (a.active || a.dangling)
      && (b.active || b.dangling)
      && (c.active || c.dangling);
  }

  /**
   * Edges between a still-visible triangle and its broken-away neighbour.
   * Outer border edges of the sheet are ignored; the result changes only when
   * the geometry version changes.
   */
  tornBoundaryEdges(): TornBoundaryEdge[] {
    const edgeTriangles = new Map<number, number[]>();
    for (let index = 0; index < this.triangles.length; index += 1) {
      const triangle = this.triangles[index];
      for (const linkId of [triangle.ab, triangle.bc, triangle.ca]) {
        const list = edgeTriangles.get(linkId);
        if (list) list.push(index);
        else edgeTriangles.set(linkId, [index]);
      }
    }

    const visible = this.triangles.map((triangle) => this.isTriangleVisible(triangle));
    const edges: TornBoundaryEdge[] = [];
    for (let index = 0; index < this.triangles.length; index += 1) {
      if (!visible[index]) continue;
      const triangle = this.triangles[index];
      const sides: Array<[number, number, number, number]> = [
        [triangle.ab, triangle.a, triangle.b, triangle.c],
        [triangle.bc, triangle.b, triangle.c, triangle.a],
        [triangle.ca, triangle.c, triangle.a, triangle.b],
      ];
      for (const [linkId, a, b, innerNode] of sides) {
        const neighbours = edgeTriangles.get(linkId);
        if (!neighbours || neighbours.length !== 2) continue;
        const other = neighbours[0] === index ? neighbours[1] : neighbours[0];
        if (visible[other]) continue;
        const na = this.nodes[a];
        const nb = this.nodes[b];
        const inner = this.nodes[innerNode];
        const dx = nb.x - na.x;
        const dy = nb.y - na.y;
        const length = Math.hypot(dx, dy) || 1;
        const midX = (na.x + nb.x) / 2;
        const midY = (na.y + nb.y) / 2;
        let nx = -dy / length;
        let ny = dx / length;
        if ((inner.x - midX) * nx + (inner.y - midY) * ny > 0) {
          nx = -nx;
          ny = -ny;
        }
        edges.push({
          a,
          b,
          innerNode,
          length,
          nx,
          ny,
          dangling: na.dangling || nb.dangling,
          tension: Math.max(na.strain, nb.strain),
        });
      }
    }
    return edges;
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
        && (a.active || a.dangling)
        && (b.active || b.dangling)
        && (c.active || c.dangling);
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
      if (a.active === false && a.dangling === false) continue;
      if (b.active === false && b.dangling === false) continue;
      const weightA = a.pinned || a.anchored || this.grabbedNodes.has(link.a) ? 0 : 1;
      const weightB = b.pinned || b.anchored || this.grabbedNodes.has(link.b) ? 0 : 1;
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
    const reachable = new Uint8Array(this.nodes.length);
    const queue: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.nodes[i].pinned) {
        reachable[i] = 1;
        queue.push(i);
      }
    }
    for (const index of this.grabbedNodes) {
      if (reachable[index] === 0) {
        reachable[index] = 1;
        queue.push(index);
      }
    }
    let cursor = 0;
    while (cursor < queue.length) {
      const nodeIndex = queue[cursor];
      cursor += 1;
      for (const linkId of this.adjacency[nodeIndex]) {
        const link = this.links[linkId];
        if (!link.alive) continue;
        const other = link.a === nodeIndex ? link.b : link.a;
        if (reachable[other] === 0) {
          reachable[other] = 1;
          queue.push(other);
        }
      }
    }

    const newlyDangling: number[] = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (reachable[i] === 1) {
        node.active = true;
        node.dangling = false;
        node.anchored = false;
      } else {
        node.active = false;
        if (!node.dangling) {
          node.dangling = true;
          node.anchored = false;
          newlyDangling.push(i);
        }
      }
    }

    if (newlyDangling.length === 0) return;

    const visited = new Set<number>();
    for (const start of newlyDangling) {
      if (visited.has(start)) continue;
      const component: number[] = [];
      const stack = [start];
      visited.add(start);
      while (stack.length > 0) {
        const current = stack.pop() as number;
        component.push(current);
        for (const linkId of this.adjacency[current]) {
          const link = this.links[linkId];
          if (!link.alive) continue;
          const other = link.a === current ? link.b : link.a;
          if (visited.has(other) || !this.nodes[other].dangling) continue;
          visited.add(other);
          stack.push(other);
        }
      }
      let maxY = -Infinity;
      for (const index of component) maxY = Math.max(maxY, this.nodes[index].y);
      const tolerance = 0.015;
      let anchored = 0;
      for (const index of component) {
        const node = this.nodes[index];
        if (node.y >= maxY - tolerance) {
          node.anchored = true;
          node.px = node.x;
          node.py = node.y;
          anchored += 1;
        }
      }
      if (anchored === 0) {
        const top = this.nodes[component[0]];
        top.anchored = true;
        top.px = top.x;
        top.py = top.y;
      }
    }
  }
}
