// @origin NyxKy
import type { ReplayClip, ReplayFrame } from '../game/HitReplay';

function frameAt(frames: ReplayFrame[], time: number): number {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (frames[mid].time <= time) low = mid;
    else high = mid - 1;
  }
  return low;
}

interface ClipLayout {
  subjects: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export class HitReplayViewer {
  private readonly dialog = document.getElementById('dialog-item-replay') as HTMLDialogElement;
  private readonly canvas = document.getElementById('item-replay-canvas') as HTMLCanvasElement;
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly select = document.getElementById('item-replay-select') as HTMLSelectElement;
  private readonly seek = document.getElementById('item-replay-seek') as HTMLInputElement;
  private readonly clipLayouts = new WeakMap<ReplayClip, ClipLayout>();
  private clips: readonly ReplayClip[] = [];
  private raf = 0;
  private start = 0;

  constructor() {
    this.select.onchange = () => this.play();
    this.seek.oninput = () => {
      cancelAnimationFrame(this.raf);
      this.draw(this.seek.valueAsNumber);
    };
    document.getElementById('item-replay-play')!.onclick = () => this.play();
    document.getElementById('item-replay-event')!.onclick = () => {
      const clip = this.clip();
      if (!clip?.frames.length) return;
      cancelAnimationFrame(this.raf);
      this.seek.value = String(clip.impact);
      this.draw(this.seek.valueAsNumber);
    };
    this.dialog.addEventListener('close', () => cancelAnimationFrame(this.raf));
  }

  open(clips: readonly ReplayClip[], describe: (clip: ReplayClip) => string): void {
    this.clips = [...clips].reverse();
    this.select.replaceChildren(...this.clips.map((clip, index) => new Option(describe(clip), String(index))));
    this.dialog.showModal();
    this.play();
  }

  private clip(): ReplayClip | undefined { return this.clips[this.select.selectedIndex]; }

  private play(): void {
    cancelAnimationFrame(this.raf);
    const clip = this.clip();
    if (!clip?.frames.length) return;
    document.getElementById('item-replay-attacker')!.hidden = clip.kind !== 'item';
    document.getElementById('item-replay-subject')!.textContent = clip.kind === 'item' ? '被击中车手' : '事件车手';
    const min = clip.frames[0].time;
    const max = clip.frames.at(-1)!.time;
    this.seek.min = String(min);
    this.seek.max = String(max);
    this.start = performance.now();
    const tick = (now: number) => {
      const current = Math.min(max, min + (now - this.start) / 1000);
      this.seek.value = String(current);
      this.draw(current);
      if (current < max) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private layoutFor(clip: ReplayClip): ClipLayout {
    const existing = this.clipLayouts.get(clip);
    if (existing) return existing;
    const subjects = clip.kind === 'item' ? [clip.attacker, clip.victim] : [clip.victim];
    let minX = clip.point.x, maxX = clip.point.x;
    let minZ = clip.point.z, maxZ = clip.point.z;
    for (let f = 0; f < clip.frames.length; f++) {
      const karts = clip.frames[f].karts;
      for (let k = 0; k < karts.length; k++) {
        const pt = karts[k];
        if (!subjects.includes(pt.id)) continue;
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.z < minZ) minZ = pt.z;
        if (pt.z > maxZ) maxZ = pt.z;
      }
    }
    const layout = { subjects, minX, maxX, minZ, maxZ };
    this.clipLayouts.set(clip, layout);
    return layout;
  }

  private draw(time: number): void {
    const clip = this.clip();
    if (!clip?.frames.length) return;
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    const { subjects, minX, maxX, minZ, maxZ } = this.layoutFor(clip);
    const scale = Math.min((width - 72) / Math.max(12, maxX - minX), (height - 72) / Math.max(12, maxZ - minZ));
    const midX = (minX + maxX) * 0.5;
    const midZ = (minZ + maxZ) * 0.5;
    const px = (x: number) => width / 2 + (x - midX) * scale;
    const py = (z: number) => height / 2 + (z - midZ) * scale;
    ctx.fillStyle = '#12243f';
    ctx.fillRect(0, 0, width, height);

    const last = frameAt(clip.frames, time);
    for (const id of subjects) {
      ctx.strokeStyle = ctx.fillStyle = id === clip.victim ? '#ffd178' : '#81dfff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let previous: { x: number; z: number } | undefined;
      for (let i = 0; i <= last; i++) {
        const point = clip.frames[i].karts.find(kart => kart.id === id);
        if (!point) continue;
        if (previous && Math.hypot(point.x - previous.x, point.z - previous.z) < 14) ctx.lineTo(px(point.x), py(point.z));
        else ctx.moveTo(px(point.x), py(point.z));
        previous = point;
      }
      ctx.stroke();
    }
    const a = clip.frames[Math.max(0, last)], b = clip.frames[Math.min(clip.frames.length - 1, last + 1)];
    const mix = Math.max(0, (time - a.time) / Math.max(0.001, b.time - a.time));
    for (const point of a.karts) {
      const next = b.karts.find(kart => kart.id === point.id) ?? point;
      const blend = Math.hypot(next.x - point.x, next.z - point.z) < 14 ? mix : 0;
      const x = px(point.x + (next.x - point.x) * blend);
      const y = py(point.z + (next.z - point.z) * blend);
      ctx.fillStyle = point.id === clip.victim ? '#ffd178' : clip.kind === 'item' && point.id === clip.attacker ? '#81dfff' : '#8593a9';
      ctx.beginPath();
      ctx.arc(x, y, subjects.includes(point.id) ? 6.5 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (time >= clip.impact) {
      ctx.strokeStyle = clip.kind === 'recovery' ? '#9eb6ff' : '#ff795f';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px(clip.point.x), py(clip.point.z), 13 + Math.min(1, time - clip.impact) * 11, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
/*! @preserve nk-sig:NyxKy */
