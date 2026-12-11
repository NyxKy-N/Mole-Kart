/* @internal nk-ref:NyxKy */
import type {
  MinimapSetupData,
  MinimapUpdateData,
} from '../types';
import { getPropIconPath } from './ThemeManager';

interface RacerMarkerNodes {
  root: HTMLElement;
  icon: HTMLImageElement;
  arrow: HTMLElement | null;
  height: HTMLElement;
  charId: number;
  isHero: boolean;
  hidden?: boolean;
  left?: string;
  top?: string;
  layer?: number;
  arrowTransform?: string;
}

interface PooledMarkerSlot {
  el: HTMLElement;
  visible: boolean;
  left: string;
  top: string;
}

type MapEdge = MinimapSetupData['route'][number];
const layerStyles = {
  0: { label: '', color: '#cddaf0' },
  1: { label: '↓', color: '#719ada' },
  2: { label: '↑', color: '#81f0e2' },
  3: { label: '↕', color: '#c7acee' },
} as const;
type Layer = keyof typeof layerStyles;

/** Lower and upper flags are relative to the other road at the crossing. */
export function minimapLayers(route: MapEdge[]): Layer[] {
  const layers: Layer[] = route.map(() => 0);
  for (let i = 0; i < route.length; i++) {
    const a = route[i];
    if (a.ay === undefined || a.by === undefined) continue;
    for (let j = i + 1; j < route.length; j++) {
      const b = route[j];
      if (b.ay === undefined || b.by === undefined) continue;
      if (Math.max(a.ay, a.by) - Math.min(b.ay, b.by) < 4.5 &&
        Math.max(b.ay, b.by) - Math.min(a.ay, a.by) < 4.5) continue;
      const clearance = Math.min(7, Math.max(2, (a.width + b.width) * 0.26));
      if (Math.max(a.ax, a.bx) + clearance < Math.min(b.ax, b.bx) ||
        Math.max(b.ax, b.bx) + clearance < Math.min(a.ax, a.bx) ||
        Math.max(a.az, a.bz) + clearance < Math.min(b.az, b.bz) ||
        Math.max(b.az, b.bz) + clearance < Math.min(a.az, a.bz)) continue;
      const dx = a.bx - a.ax, dz = a.bz - a.az;
      const ex = b.bx - b.ax, ez = b.bz - b.az;
      const cross = dx * ez - dz * ex;
      const startsX = b.ax - a.ax, startsZ = b.az - a.az;
      const crossing = cross ? (startsX * ez - startsZ * ex) / cross : -1;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / clearance));
      for (let step = -1; step <= steps; step++) {
        const t = step < 0 ? crossing : step / steps;
        if (t < 0 || t > 1) continue;
        const x = a.ax + dx * t - b.ax, z = a.az + dz * t - b.az;
        const u = Math.max(0, Math.min(1, (x * ex + z * ez) / (ex * ex + ez * ez || 1)));
        if ((x - ex * u) ** 2 + (z - ez * u) ** 2 > clearance ** 2) continue;
        const delta = a.ay + (a.by - a.ay) * t - b.ay - (b.by - b.ay) * u;
        if (Math.abs(delta) < 4.5) continue;
        layers[i] = (layers[i] | (delta > 0 ? 2 : 1)) as Layer;
        layers[j] = (layers[j] | (delta > 0 ? 1 : 2)) as Layer;
      }
    }
  }
  return layers;
}

export class MinimapHUD {
  private readonly container: HTMLElement;
  private readonly map: HTMLCanvasElement;
  private readonly markersLayer: HTMLElement;
  private readonly layerKey: HTMLElement;
  private layers: Layer[] = [];
  private readonly racerNodes = new Map<number, RacerMarkerNodes>();
  private readonly itemBoxPool: PooledMarkerSlot[] = [];
  private readonly blueShellPool: PooledMarkerSlot[] = [];
  private startLineEl: HTMLElement | null = null;
  private bounds: { minX: number; minZ: number; spanX: number; spanZ: number } | null = null;
  private headSrc(charId: number, isHero: boolean): string {
    const suffix = isHero ? 'player' : 'npc';
    return charId >= 3300
      ? `assets/ui/mk2/heads/${charId}_${suffix}.png`
      : `assets/ui/heads/${charId}_${suffix}.png`;
  }

  constructor(container: HTMLElement) {
    this.container = container;
    this.map = document.createElement('canvas');
    this.map.className = 'minimap-img';
    this.map.setAttribute('role', 'img');
    this.map.setAttribute('aria-label', '赛道小地图');

    this.markersLayer = document.createElement('div');
    this.markersLayer.className = 'minimap-markers';

    this.layerKey = document.createElement('span');
    this.layerKey.className = 'minimap-layer-key';
    this.layerKey.textContent = '↑ 上层 · ↓ 下层';
    this.layerKey.hidden = true;
    this.container.replaceChildren(this.map, this.markersLayer, this.layerKey);
  }

  public setup(data: MinimapSetupData): void {
    this.drawRoute(data.route);
    this.markersLayer.replaceChildren();
    this.racerNodes.clear();
    this.itemBoxPool.length = 0;
    this.blueShellPool.length = 0;
    this.startLineEl = null;

    // Start/finish checkered line marker oriented perpendicular to track tangent
    const startEl = document.createElement('div');
    startEl.className = 'minimap-startline';
    const startUv = this.project(data.startLine.x, data.startLine.z);
    if (startUv) {
      startEl.style.left = `${startUv[0].toFixed(2)}%`;
      startEl.style.top = `${startUv[1].toFixed(2)}%`;
      const tx = data.startLine.tangentX;
      const tz = data.startLine.tangentZ;
      const deg = (Math.atan2(tx, -tz) * 180) / Math.PI;
      startEl.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
    }
    this.markersLayer.appendChild(startEl);
    this.startLineEl = startEl;

    // Driver head markers
    for (const r of data.racers) {
      this.createRacerMarker(r.id, r.charId, r.isHero, r.name);
    }
  }

  private createRacerMarker(id: number, charId: number, isHero: boolean, name: string): RacerMarkerNodes {
    const root = document.createElement('div');
    root.className = isHero ? 'minimap-dot is-hero' : 'minimap-dot is-ai';

    const icon = document.createElement('img');
    icon.src = this.headSrc(charId, isHero);
    icon.alt = name;
    icon.className = 'minimap-dot-icon';
    icon.draggable = false;
    root.appendChild(icon);
    const height = document.createElement('span');
    height.className = 'minimap-height';
    height.hidden = true;
    root.appendChild(height);

    let arrow: HTMLElement | null = null;
    if (isHero) {
      arrow = document.createElement('div');
      arrow.className = 'minimap-hero-arrow';
      arrow.style.transform = 'translate(-50%, -50%) translateY(var(--minimap-arrow-r, -13px))';
      root.appendChild(arrow);
    }

    this.markersLayer.appendChild(root);
    const node: RacerMarkerNodes = { root, icon, arrow, height, charId, isHero };
    this.racerNodes.set(id, node);
    return node;
  }

  private drawRoute(route: MinimapSetupData['route']): void {
    this.bounds = null;
    this.layers = minimapLayers(route);
    this.layerKey.hidden = !this.layers.some(Boolean);
    if (!route.length) return;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const edge of route) {
      minX = Math.min(minX, edge.ax, edge.bx);
      maxX = Math.max(maxX, edge.ax, edge.bx);
      minZ = Math.min(minZ, edge.az, edge.bz);
      maxZ = Math.max(maxZ, edge.az, edge.bz);
    }
    const pad = Math.max(13, Math.max(maxX - minX, maxZ - minZ) * 0.045);
    const spanX = maxX - minX + pad * 2;
    const spanZ = maxZ - minZ + pad * 2;
    this.bounds = { minX: minX - pad, minZ: minZ - pad, spanX, spanZ };
    const resolution = 520 / Math.max(spanX, spanZ);
    this.map.width = Math.max(1, Math.round(spanX * resolution));
    this.map.height = Math.max(1, Math.round(spanZ * resolution));
    this.container.style.aspectRatio = `${spanX / spanZ}`;
    this.container.style.setProperty('--map-aspect', String(spanX / spanZ));
    const ctx = this.map.getContext('2d');
    if (!ctx) return;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const layer of [1, 0, 3, 2] as const) {
      for (const outline of [true, false]) {
        ctx.strokeStyle = outline ? '#102039' : layerStyles[layer].color;
        for (const [index, edge] of route.entries()) {
          if (this.layers[index] !== layer) continue;
          const a = this.project(edge.ax, edge.az)!;
          const b = this.project(edge.bx, edge.bz)!;
          ctx.lineWidth = Math.max(3, Math.min(20, edge.width * resolution * 0.82)) + (outline ? 3 : 0);
          ctx.beginPath();
          ctx.moveTo(a[0] / 100 * this.map.width, a[1] / 100 * this.map.height);
          ctx.lineTo(b[0] / 100 * this.map.width, b[1] / 100 * this.map.height);
          ctx.stroke();
        }
      }
    }
  }

  private project(x: number, z: number): [number, number] | null {
    if (!this.bounds) return null;
    const { minX, minZ, spanX, spanZ } = this.bounds;
    const u = (x - minX) / spanX;
    const v = (z - minZ) / spanZ;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return [u * 100, v * 100];
  }

  public update(data: MinimapUpdateData): void {
    if (!this.bounds) return;

    // Active item box dots
    const activeBoxes = data.itemBoxes;
    for (let i = 0; i < activeBoxes.length; i++) {
      const box = activeBoxes[i];
      let slot = this.itemBoxPool[i];
      if (!slot) {
        const el = document.createElement('div');
        el.className = 'minimap-itembox';
        this.markersLayer.insertBefore(el, this.startLineEl ? this.startLineEl.nextSibling : null);
        slot = { el, visible: true, left: '', top: '' };
        this.itemBoxPool.push(slot);
      }
      const pos = box.active ? this.project(box.x, box.z) : null;
      if (!pos) {
        if (slot.visible) {
          slot.visible = false;
          slot.el.style.display = 'none';
        }
        continue;
      }
      if (!slot.visible) {
        slot.visible = true;
        slot.el.style.display = '';
      }
      const left = `${pos[0].toFixed(2)}%`;
      const top = `${pos[1].toFixed(2)}%`;
      if (slot.left !== left) {
        slot.left = left;
        slot.el.style.left = left;
      }
      if (slot.top !== top) {
        slot.top = top;
        slot.el.style.top = top;
      }
    }
    for (let i = activeBoxes.length; i < this.itemBoxPool.length; i++) {
      const slot = this.itemBoxPool[i];
      if (slot.visible) {
        slot.visible = false;
        slot.el.style.display = 'none';
      }
    }

    // Live blue shell markers
    const shells = data.blueShells;
    for (let i = 0; i < shells.length; i++) {
      let slot = this.blueShellPool[i];
      if (!slot) {
        const el = document.createElement('div');
        el.className = 'minimap-blueshell';
        const img = document.createElement('img');
        img.src = getPropIconPath('TORTOISE_BLUE');
        img.alt = '蓝龟壳';
        img.className = 'minimap-blueshell-icon';
        img.draggable = false;
        el.appendChild(img);
        this.markersLayer.appendChild(el);
        slot = { el, visible: true, left: '', top: '' };
        this.blueShellPool.push(slot);
      }
      const pos = this.project(shells[i].x, shells[i].z);
      if (!pos) {
        if (slot.visible) {
          slot.visible = false;
          slot.el.style.display = 'none';
        }
        continue;
      }
      if (!slot.visible) {
        slot.visible = true;
        slot.el.style.display = '';
      }
      const left = `${pos[0].toFixed(2)}%`;
      const top = `${pos[1].toFixed(2)}%`;
      if (slot.left !== left) {
        slot.left = left;
        slot.el.style.left = left;
      }
      if (slot.top !== top) {
        slot.top = top;
        slot.el.style.top = top;
      }
    }
    for (let i = shells.length; i < this.blueShellPool.length; i++) {
      const slot = this.blueShellPool[i];
      if (slot.visible) {
        slot.visible = false;
        slot.el.style.display = 'none';
      }
    }

    // Racer head markers
    for (const r of data.racers) {
      let node = this.racerNodes.get(r.id);
      if (!node) {
        node = this.createRacerMarker(r.id, r.charId, r.isHero, '');
      }

      if (node.isHero !== r.isHero || node.charId !== r.charId) {
        node.isHero = r.isHero;
        node.charId = r.charId;
        node.root.className = r.isHero ? 'minimap-dot is-hero' : 'minimap-dot is-ai';
        node.icon.src = this.headSrc(r.charId, r.isHero);
        if (r.isHero && !node.arrow) {
          node.arrow = document.createElement('div');
          node.arrow.className = 'minimap-hero-arrow';
          node.arrow.style.transform = 'translate(-50%, -50%) translateY(var(--minimap-arrow-r, -13px))';
          node.arrowTransform = undefined;
          node.root.appendChild(node.arrow);
        } else if (!r.isHero && node.arrow) {
          node.arrow.remove();
          node.arrow = null;
          node.arrowTransform = undefined;
        }
      }

      const pos = this.project(r.x, r.z);
      const hidden = !pos;
      if (node.hidden !== hidden) {
        node.hidden = hidden;
        node.root.hidden = hidden;
      }
      if (!pos) continue;
      const left = `${pos[0].toFixed(2)}%`;
      const top = `${pos[1].toFixed(2)}%`;
      if (node.left !== left) {
        node.left = left;
        node.root.style.left = left;
      }
      if (node.top !== top) {
        node.top = top;
        node.root.style.top = top;
      }
      const layer = this.layers[r.edgeIndex ?? -1] ?? 0;
      if (node.layer !== layer) {
        node.layer = layer;
        node.height.hidden = layer === 0;
        if (layer) {
          node.height.textContent = layerStyles[layer].label;
          node.height.style.color = layerStyles[layer].color;
        }
      }

      if (r.isHero && node.arrow) {
        const deg = (Math.atan2(Math.sin(r.yaw), -Math.cos(r.yaw)) * 180) / Math.PI;
        const transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg) translateY(var(--minimap-arrow-r, -13px))`;
        if (node.arrowTransform !== transform) {
          node.arrowTransform = transform;
          node.arrow.style.transform = transform;
        }
      }
    }
  }

  public clear(): void {
    this.bounds = null;
    this.layers = [];
    this.layerKey.hidden = true;
    this.map.getContext('2d')?.clearRect(0, 0, this.map.width, this.map.height);
    this.markersLayer.replaceChildren();
    this.racerNodes.clear();
    this.itemBoxPool.length = 0;
    this.blueShellPool.length = 0;
    this.startLineEl = null;
  }
}
/*! build-ref:NyxKy */
