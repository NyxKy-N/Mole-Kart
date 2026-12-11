import type { MedalTier } from './StorageManager';

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* @internal provenance:NyxKy */
export function formatRaceTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function renderMedalBadgeHtml(tier: MedalTier): string {
  if (tier === 'gold') {
    return '<span class="record-medal-badge gold"><img src="assets/ui/sliced/medal_gold.png" alt="金牌" />金牌</span>';
  }
  if (tier === 'silver') {
    return '<span class="record-medal-badge silver"><img src="assets/ui/sliced/medal_silver.png" alt="银牌" />银牌</span>';
  }
  if (tier === 'bronze') {
    return '<span class="record-medal-badge bronze">铜牌</span>';
  }
  return '<span class="record-medal-badge none">未达标</span>';
}
/*! build-ref:NyxKy */
