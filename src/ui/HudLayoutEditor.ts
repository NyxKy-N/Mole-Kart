const ITEMS = {
  'hud-minimap': { label: '小地图', x: 89, y: 27, icon: 'map' },
  'hud-speedo': { label: '时速表', x: 89, y: 52, icon: 'clock' },
  'hud-turn-hint': { label: '急弯提示', x: 50, y: 16, icon: 'turn' },
  'tc-item': { label: '道具按钮', x: 76, y: 83, icon: 'item-empty' },
};
type HudId = keyof typeof ITEMS;
type Placement = { x: number; y: number; scale: number; opacity: number };
type Layout = Partial<Record<HudId, Placement>>;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class HudLayoutEditor {
  private readonly key = 'mole_kart_hud_layout_v1';
  private readonly dialog = document.getElementById('dialog-hud-layout') as HTMLDialogElement;
  private readonly stage = document.getElementById('hud-layout-stage')!;
  private readonly scale = document.getElementById('hud-layout-scale') as HTMLInputElement;
  private readonly opacity = document.getElementById('hud-layout-opacity') as HTMLInputElement;
  private readonly markers = new Map<HudId, HTMLButtonElement>();
  private saved: Layout = {};
  private draft: Layout = {};
  private selected: HudId = 'hud-minimap';

  constructor() {
    try {
      const loaded = JSON.parse(localStorage.getItem(this.key) ?? '{}') as Layout;
      for (const id of Object.keys(ITEMS) as HudId[]) {
        const value = loaded?.[id];
        if (value && [value.x, value.y, value.scale, value.opacity].every(Number.isFinite)) {
          this.saved[id] = this.normalize(value);
        }
      }
    } catch { /* Start with the default HUD if storage is unavailable. */ }
    this.apply();

    for (const id of Object.keys(ITEMS) as HudId[]) {
      const element = document.createElement('button');
      element.type = 'button';
      const icon = document.createElement('img');
      icon.src = `assets/ui/metal-v1/${ITEMS[id].icon}.png`;
      icon.alt = '';
      element.append(icon, document.createTextNode(ITEMS[id].label));
      element.dataset.hudPart = id;
      element.className = 'hud-editor-marker';
      this.stage.append(element);
      this.markers.set(id, element);
      let pointer: number | null = null;
      let offsetX = 0, offsetY = 0;
      element.onfocus = () => this.select(id);
      element.onpointerdown = event => {
        if (pointer !== null) return;
        this.select(id);
        const box = element.getBoundingClientRect();
        offsetX = event.clientX - (box.left + box.width / 2);
        offsetY = event.clientY - (box.top + box.height / 2);
        pointer = event.pointerId;
        element.setPointerCapture(event.pointerId);
      };
      element.onpointermove = event => {
        if (event.pointerId !== pointer) return;
        const bounds = this.stage.getBoundingClientRect();
        const value = this.current(id);
        this.draft[id] = this.normalize({
          ...value,
          x: (event.clientX - bounds.left - offsetX) / bounds.width * 100,
          y: (event.clientY - bounds.top - offsetY) / bounds.height * 100,
        });
        this.refresh();
      };
      element.onlostpointercapture = () => { pointer = null; };
      element.onkeydown = event => {
        const delta: Record<string, [number, number]> = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] };
        const shift = delta[event.key];
        if (!shift) return;
        event.preventDefault();
        event.stopPropagation();
        const value = this.current(id);
        this.draft[id] = this.normalize({ ...value, x: value.x + shift[0], y: value.y + shift[1] });
        this.refresh();
      };
    }
    const change = () => {
      this.draft[this.selected] = this.normalize({
        ...this.current(this.selected), scale: this.scale.valueAsNumber, opacity: this.opacity.valueAsNumber,
      });
      this.refresh();
    };
    this.scale.oninput = change;
    this.opacity.oninput = change;
    document.getElementById('hud-layout-reset')!.onclick = () => { this.draft = {}; this.select(this.selected); };
    this.dialog.addEventListener('close', () => {
      if (this.dialog.returnValue !== 'save') return;
      this.saved = this.draft;
      try { localStorage.setItem(this.key, JSON.stringify(this.saved)); } catch { /* Keep it for this session. */ }
      this.apply();
    });
  }

  open(): void {
    this.draft = structuredClone(this.saved);
    this.dialog.returnValue = '';
    this.dialog.showModal();
    this.select('hud-minimap');
  }

  private normalize(value: Placement): Placement {
    return { x: clamp(value.x, 11, 89), y: clamp(value.y, 13, 88), scale: clamp(value.scale, 0.6, 1.4), opacity: clamp(value.opacity, 0.35, 1) };
  }

  private current(id: HudId): Placement {
    return this.draft[id] ?? { x: ITEMS[id].x, y: ITEMS[id].y, scale: 1, opacity: 1 };
  }

  private select(id: HudId): void {
    this.selected = id;
    const value = this.current(id);
    this.scale.value = String(value.scale);
    this.opacity.value = String(value.opacity);
    this.refresh();
  }

  private refresh(): void {
    for (const [id, marker] of this.markers) {
      const value = this.current(id);
      marker.style.left = `${value.x}%`;
      marker.style.top = `${value.y}%`;
      marker.style.scale = String(value.scale);
      marker.style.opacity = String(value.opacity);
      marker.setAttribute('aria-pressed', String(id === this.selected));
    }
  }

  private apply(): void {
    for (const id of Object.keys(ITEMS) as HudId[]) {
      const element = document.getElementById(id)!;
      const value = this.saved[id];
      element.classList.toggle('hud-layout-positioned', !!value);
      if (!value) continue;
      element.style.setProperty('--piece-x', `${value.x}%`);
      element.style.setProperty('--piece-y', `${value.y}%`);
      element.style.setProperty('--piece-scale', String(value.scale));
      element.style.setProperty('--piece-opacity', String(value.opacity));
    }
  }
}
