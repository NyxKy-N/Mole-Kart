import type {
  GameEdition,
  MinimapSetupData,
  MinimapUpdateData,
} from '../types';

interface RacerMarkerNodes {
  root: HTMLElement;
  icon: HTMLImageElement;
  arrow: HTMLElement | null;
  charId: number;
  isHero: boolean;
}

export class MinimapHUD {
  private readonly container: HTMLElement;
  private readonly map: HTMLCanvasElement;
  private readonly markersLayer: HTMLElement;
  private readonly racerNodes = new Map<number, RacerMarkerNodes>();
  private readonly itemBoxPool: HTMLElement[] = [];
  private readonly blueShellPool: HTMLElement[] = [];
  private startLineEl: HTMLElement | null = null;
  private bounds: { minX: number; minZ: number; spanX: number; spanZ: number } | null = null;
  private edition: GameEdition = 'mk2';

  public setEdition(edition: GameEdition): void {
    this.edition = edition;
  }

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

    this.container.replaceChildren(this.map, this.markersLayer);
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

    let arrow: HTMLElement | null = null;
    if (isHero) {
      arrow = document.createElement('div');
      arrow.className = 'minimap-hero-arrow';
      arrow.style.transform = 'translate(-50%, -50%) translateY(var(--minimap-arrow-r, -13px))';
      root.appendChild(arrow);
    }

    this.markersLayer.appendChild(root);
    const node: RacerMarkerNodes = { root, icon, arrow, charId, isHero };
    this.racerNodes.set(id, node);
    return node;
  }

  private drawRoute(route: MinimapSetupData['route']): void {
    this.bounds = null;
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
    for (const outline of [true, false]) {
      ctx.strokeStyle = outline ? '#102039' : '#cddaf0';
      for (const edge of route) {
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
      let el = this.itemBoxPool[i];
      if (!el) {
        el = document.createElement('div');
        el.className = 'minimap-itembox';
        this.markersLayer.insertBefore(el, this.startLineEl ? this.startLineEl.nextSibling : null);
        this.itemBoxPool.push(el);
      }
      if (!box.active) {
        el.style.display = 'none';
        continue;
      }
      const pos = this.project(box.x, box.z);
      if (!pos) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.style.left = `${pos[0].toFixed(2)}%`;
      el.style.top = `${pos[1].toFixed(2)}%`;
    }
    for (let i = activeBoxes.length; i < this.itemBoxPool.length; i++) {
      this.itemBoxPool[i].style.display = 'none';
    }

    // Live blue shell markers
    const shells = data.blueShells;
    for (let i = 0; i < shells.length; i++) {
      let el = this.blueShellPool[i];
      if (!el) {
        el = document.createElement('div');
        el.className = 'minimap-blueshell';
        const img = document.createElement('img');
        img.src = this.edition === 'mk2'
          ? 'assets/ui/mk2/props/prop_TORTOISE_BLUE.png'
          : 'assets/ui/icons/prop_TORTOISE_BLUE.png';
        img.alt = '蓝龟壳';
        img.className = 'minimap-blueshell-icon';
        img.draggable = false;
        el.appendChild(img);
        this.markersLayer.appendChild(el);
        this.blueShellPool.push(el);
      }
      const pos = this.project(shells[i].x, shells[i].z);
      if (!pos) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.style.left = `${pos[0].toFixed(2)}%`;
      el.style.top = `${pos[1].toFixed(2)}%`;
    }
    for (let i = shells.length; i < this.blueShellPool.length; i++) {
      this.blueShellPool[i].style.display = 'none';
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
          node.root.appendChild(node.arrow);
        } else if (!r.isHero && node.arrow) {
          node.arrow.remove();
          node.arrow = null;
        }
      }

      const pos = this.project(r.x, r.z);
      node.root.hidden = !pos;
      if (!pos) continue;
      node.root.style.left = `${pos[0].toFixed(2)}%`;
      node.root.style.top = `${pos[1].toFixed(2)}%`;

      if (r.isHero && node.arrow) {
        const deg = (Math.atan2(Math.sin(r.yaw), -Math.cos(r.yaw)) * 180) / Math.PI;
        node.arrow.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg) translateY(var(--minimap-arrow-r, -13px))`;
      }
    }
  }

  public clear(): void {
    this.bounds = null;
    this.map.getContext('2d')?.clearRect(0, 0, this.map.width, this.map.height);
    this.markersLayer.replaceChildren();
    this.racerNodes.clear();
    this.itemBoxPool.length = 0;
    this.blueShellPool.length = 0;
    this.startLineEl = null;
  }
}
