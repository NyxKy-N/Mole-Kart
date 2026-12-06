import type { ReplayClip, ReplayFrame } from '../game/HitReplay';

function frameAt(frames: ReplayFrame[], time: number): number {
  let index = 0;
  while (index + 1 < frames.length && frames[index + 1].time <= time) index++;
  return index;
}

export class HitReplayViewer {
  private readonly dialog = document.getElementById('dialog-item-replay') as HTMLDialogElement;
  private readonly canvas = document.getElementById('item-replay-canvas') as HTMLCanvasElement;
  private readonly select = document.getElementById('item-replay-select') as HTMLSelectElement;
  private readonly seek = document.getElementById('item-replay-seek') as HTMLInputElement;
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

  private draw(time: number): void {
    const clip = this.clip();
    if (!clip?.frames.length) return;
    const ctx = this.canvas.getContext('2d')!;
    const { width, height } = this.canvas;
    const subjects = [clip.attacker, clip.victim];
    const focus = clip.frames.flatMap(frame => frame.karts.filter(point => subjects.includes(point.id)));
    if (!focus.length) return;
    const minX = Math.min(...focus.map(point => point.x));
    const maxX = Math.max(...focus.map(point => point.x));
    const minZ = Math.min(...focus.map(point => point.z));
    const maxZ = Math.max(...focus.map(point => point.z));
    const scale = Math.min((width - 72) / Math.max(12, maxX - minX), (height - 72) / Math.max(12, maxZ - minZ));
    const px = (x: number) => width / 2 + (x - (minX + maxX) / 2) * scale;
    const py = (z: number) => height / 2 + (z - (minZ + maxZ) / 2) * scale;
    ctx.fillStyle = '#12243f';
    ctx.fillRect(0, 0, width, height);

    const last = frameAt(clip.frames, time);
    for (const [index, id] of subjects.entries()) {
      ctx.strokeStyle = ctx.fillStyle = index ? '#ffd178' : '#81dfff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= last; i++) {
        const point = clip.frames[i].karts.find(kart => kart.id === id);
        if (!point) continue;
        if (started) ctx.lineTo(px(point.x), py(point.z));
        else ctx.moveTo(px(point.x), py(point.z));
        started = true;
      }
      ctx.stroke();
    }
    const a = clip.frames[Math.max(0, last)], b = clip.frames[Math.min(clip.frames.length - 1, last + 1)];
    const mix = Math.max(0, (time - a.time) / Math.max(0.001, b.time - a.time));
    for (const point of a.karts) {
      const next = b.karts.find(kart => kart.id === point.id) ?? point;
      const x = px(point.x + (next.x - point.x) * mix);
      const y = py(point.z + (next.z - point.z) * mix);
      ctx.fillStyle = point.id === clip.attacker ? '#81dfff' : point.id === clip.victim ? '#ffd178' : '#8593a9';
      ctx.beginPath();
      ctx.arc(x, y, subjects.includes(point.id) ? 6.5 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (time >= clip.impact) {
      const impact = clip.frames[frameAt(clip.frames, clip.impact)]?.karts.find(point => point.id === clip.victim);
      if (impact) {
        ctx.strokeStyle = '#ff795f';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(px(impact.x), py(impact.z), 13 + Math.min(1, time - clip.impact) * 11, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}
