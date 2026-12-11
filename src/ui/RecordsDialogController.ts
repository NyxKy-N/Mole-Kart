// nk-trace: NyxKy
import type { GameEngine } from '../game/GameEngine';
import { raceLaps } from '../game/RaceDraw';
import {
  fetchLeaderboard,
  fetchLeaderboardGhostCode,
  type LeaderboardEntry,
  type LeaderboardPeriod,
} from '../net/LeaderboardClient';
import { trackRecordId, type CharacterInfo, type TrackCategory, type TrackInfo } from '../types';
import type { StorageManager } from './StorageManager';
import { escapeHtml, formatRaceTime, renderMedalBadgeHtml } from './uiFormat';

export interface RecordsHost {
  engine: GameEngine;
  storage: StorageManager;
  recordsDialog: HTMLDialogElement;
  getSelectedTrack: () => TrackInfo | undefined;
  getReverseTrack: () => boolean;
  getMirrorTrack: () => boolean;
  getCustomLaps: () => number;
  trackChoices: (cat: TrackCategory) => TrackInfo[];
  charIconPath: (charOrKey: CharacterInfo | string) => string;
  challengeGhostCode: (code: string, options?: { legacyLayoutWarning?: boolean }) => Promise<void>;
}

/**
 * Manages `#dialog-records`: local track records/medals and cross-device online
 * time-trial leaderboards (Daily / Weekly / All-Time) with ghost downloads.
 */
export class RecordsDialogController {
  public recordsCategory: TrackCategory = 'mk2';
  private scope: 'local' | 'online' = 'local';
  private onlinePeriod: LeaderboardPeriod = 'all';
  private onlineTrackId = '';
  private onlineReversed = false;
  private onlineMirrored = false;
  private onlineLaps = 3;
  private requestToken = 0;

  constructor(private readonly host: RecordsHost) {}

  bindEvents(): void {
    for (const [id, cat] of [
      ['btn-records-mk1', 'mk1'],
      ['btn-records-mk2', 'mk2'],
      ['btn-records-custom', 'custom'],
    ] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.recordsCategory = cat;
        this.renderRecordsList();
      });
    }

    document.getElementById('btn-records-scope-local')?.addEventListener('click', () => {
      this.scope = 'local';
      this.syncScopeVisibility();
      this.renderRecordsList();
    });
    document.getElementById('btn-records-scope-online')?.addEventListener('click', () => {
      this.scope = 'online';
      this.syncOnlineFiltersFromSelection();
      this.syncScopeVisibility();
      void this.loadOnlineLeaderboard();
    });

    for (const [id, period] of [
      ['btn-lb-period-daily', 'daily'],
      ['btn-lb-period-weekly', 'weekly'],
      ['btn-lb-period-all', 'all'],
    ] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.onlinePeriod = period;
        this.updatePeriodButtons();
        void this.loadOnlineLeaderboard();
      });
    }

    const trackSel = document.getElementById('lb-track-select') as HTMLSelectElement | null;
    trackSel?.addEventListener('change', () => {
      this.onlineTrackId = trackSel.value;
      const lapsSel = document.getElementById('lb-laps-select') as HTMLSelectElement | null;
      if (lapsSel) {
        const resolved = raceLaps(this.onlineTrackId, Number(lapsSel.value) || 3);
        this.onlineLaps = resolved;
        lapsSel.value = String(resolved);
        lapsSel.disabled = this.onlineTrackId === 'abyss';
      }
      void this.loadOnlineLeaderboard();
    });

    const dirSel = document.getElementById('lb-dir-select') as HTMLSelectElement | null;
    dirSel?.addEventListener('change', () => {
      this.onlineReversed = dirSel.value === 'reverse';
      void this.loadOnlineLeaderboard();
    });

    const mirrorChk = document.getElementById('lb-mirror-check') as HTMLInputElement | null;
    mirrorChk?.addEventListener('change', () => {
      this.onlineMirrored = mirrorChk.checked;
      void this.loadOnlineLeaderboard();
    });

    const lapsSel = document.getElementById('lb-laps-select') as HTMLSelectElement | null;
    lapsSel?.addEventListener('change', () => {
      this.onlineLaps = raceLaps(this.onlineTrackId, Number(lapsSel.value) || 3);
      void this.loadOnlineLeaderboard();
    });

    document.getElementById('btn-lb-refresh')?.addEventListener('click', () => {
      void this.loadOnlineLeaderboard();
    });
  }

  openModal(initialScope: 'local' | 'online' = 'local'): void {
    this.scope = initialScope;
    this.populateOnlineTrackSelect();
    if (initialScope === 'online') this.syncOnlineFiltersFromSelection();
    this.syncScopeVisibility();
    this.renderRecordsList();
    if (!this.host.recordsDialog.open) {
      this.host.recordsDialog.showModal();
    }
    if (this.scope === 'online') {
      void this.loadOnlineLeaderboard();
    }
  }

  private populateOnlineTrackSelect(): void {
    const sel = document.getElementById('lb-track-select') as HTMLSelectElement | null;
    if (!sel) return;
    const tracks = this.host.engine.loader.config.tracks;
    sel.replaceChildren(...tracks.map(t => new Option(t.name, t.id)));
    if (!this.onlineTrackId || !tracks.some(t => t.id === this.onlineTrackId)) {
      this.onlineTrackId = this.host.getSelectedTrack()?.id ?? tracks[0]?.id ?? '';
    }
    sel.value = this.onlineTrackId;
  }

  private syncOnlineFiltersFromSelection(): void {
    this.populateOnlineTrackSelect();
    this.onlineTrackId = this.host.getSelectedTrack()?.id ?? this.onlineTrackId;
    this.onlineReversed = this.host.getReverseTrack();
    this.onlineMirrored = this.host.getMirrorTrack();
    this.onlineLaps = raceLaps(this.onlineTrackId, this.host.getCustomLaps());

    const trackSel = document.getElementById('lb-track-select') as HTMLSelectElement | null;
    const dirSel = document.getElementById('lb-dir-select') as HTMLSelectElement | null;
    const mirrorChk = document.getElementById('lb-mirror-check') as HTMLInputElement | null;
    const lapsSel = document.getElementById('lb-laps-select') as HTMLSelectElement | null;
    if (trackSel) trackSel.value = this.onlineTrackId;
    if (dirSel) dirSel.value = this.onlineReversed ? 'reverse' : 'forward';
    if (mirrorChk) mirrorChk.checked = this.onlineMirrored;
    if (lapsSel) {
      lapsSel.value = String(this.onlineLaps);
      lapsSel.disabled = this.onlineTrackId === 'abyss';
    }
    this.updatePeriodButtons();
  }

  private syncScopeVisibility(): void {
    const isOnline = this.scope === 'online';
    document.getElementById('btn-records-scope-local')?.setAttribute('aria-pressed', String(!isOnline));
    document.getElementById('btn-records-scope-online')?.setAttribute('aria-pressed', String(isOnline));
    document.getElementById('records-edition-tabs')?.classList.toggle('hidden', isOnline);
    document.getElementById('records-list')?.classList.toggle('hidden', isOnline);
    document.getElementById('records-online-panel')?.classList.toggle('hidden', !isOnline);
  }

  private updatePeriodButtons(): void {
    document.getElementById('btn-lb-period-daily')?.setAttribute('aria-pressed', String(this.onlinePeriod === 'daily'));
    document.getElementById('btn-lb-period-weekly')?.setAttribute('aria-pressed', String(this.onlinePeriod === 'weekly'));
    document.getElementById('btn-lb-period-all')?.setAttribute('aria-pressed', String(this.onlinePeriod === 'all'));
  }

  renderRecordsList(): void {
    document.getElementById('btn-records-mk1')?.setAttribute('aria-pressed', String(this.recordsCategory === 'mk1'));
    document.getElementById('btn-records-mk2')?.setAttribute('aria-pressed', String(this.recordsCategory === 'mk2'));
    document.getElementById('btn-records-custom')?.setAttribute('aria-pressed', String(this.recordsCategory === 'custom'));
    const list = document.getElementById('records-list');
    if (!list) return;
    list.innerHTML = '';
    const all = this.host.storage.getAllRecords();
    const tracks = this.host.trackChoices(this.recordsCategory);
    const reversed = this.host.getReverseTrack();
    for (const t of tracks) {
      const recordId = trackRecordId(t.id, reversed);
      const propRec = all.prop[recordId];
      const timingRec = all.timing[recordId];
      const bestTier = this.host.storage.getBestMedalForTrack(recordId, t.medalTimes);
      const propStr = propRec ? `${formatRaceTime(propRec.time)} (${propRec.laps}圈)` : '--:--.--';
      const timingStr = timingRec ? `${formatRaceTime(timingRec.time)} (${timingRec.laps}圈)` : '--:--.--';
      const item = document.createElement('div');
      item.className = 'record-item';
      item.innerHTML = `
        <img class="record-thumb" src="assets/ui/${t.thumb}" alt="${escapeHtml(t.name)}" />
        <div class="record-info">
          <div class="record-title">${escapeHtml(t.name)}</div>
          <div class="record-times">
            <span>道具赛: <b>${propStr}</b></span>
            <span>计时赛: <b>${timingStr}</b></span>
          </div>
        </div>
        ${renderMedalBadgeHtml(bestTier)}
      `;
      list.appendChild(item);
    }
  }

  async loadOnlineLeaderboard(): Promise<void> {
    const token = ++this.requestToken;
    const statusEl = document.getElementById('lb-online-status');
    const listEl = document.getElementById('lb-online-list');
    if (!listEl || !statusEl) return;

    statusEl.textContent = '正在读取在线排行榜...';
    listEl.replaceChildren();

    const res = await fetchLeaderboard({
      trackId: this.onlineTrackId,
      reversed: this.onlineReversed,
      mirrored: this.onlineMirrored,
      laps: this.onlineLaps,
      period: this.onlinePeriod,
    });
    if (token !== this.requestToken) return;

    if (res.status === 'offline') {
      statusEl.textContent = '当前为离线状态，无法连接在线排行榜，仍可查看本地计时纪录与影子车挑战。';
      return;
    }

    if (res.status === 'error') {
      statusEl.textContent = '在线排行榜服务暂时故障或响应异常，请稍后重试；本地计时纪录仍可使用。';
      return;
    }

    if (res.status === 'unconfigured' || !res.configured) {
      statusEl.textContent = '在线排行榜接口尚未配置存储凭据，本地计时纪录与影子车分享仍可正常使用。';
      return;
    }

    if (res.status === 'empty' || res.entries.length === 0) {
      statusEl.textContent = `该赛道配置当前暂无上榜成绩（成绩为客户端上报，影子车保留 ${res.ghostRetentionDays} 天）。`;
      return;
    }

    const periodLabel = res.period === 'daily' ? '今日榜单' : res.period === 'weekly' ? '本周榜单' : '历史总榜';
    statusEl.textContent = `${periodLabel} · 共 ${res.entries.length} 条记录（均为客户端上报 · 影子车保留 ${res.ghostRetentionDays} 天）`;
    this.renderOnlineEntries(listEl, res.entries, statusEl);
  }

  private renderOnlineEntries(listEl: HTMLElement, entries: LeaderboardEntry[], statusEl: HTMLElement): void {
    const chars = this.host.engine.loader.config.characters;
    const cars = this.host.engine.loader.getCars();
    listEl.replaceChildren(...entries.map((entry, idx) => {
      const rank = idx + 1;
      const charInfo = chars.find(c => c.key === entry.charKey) ?? chars[0];
      const carInfo = cars.find(c => c.key === entry.carKey);
      const row = document.createElement('div');
      row.className = `record-item lb-online-row${rank <= 3 ? ` top-${rank}` : ''}`;

      const rankBadge = document.createElement('span');
      rankBadge.className = 'lb-rank-badge mono';
      rankBadge.textContent = `#${rank}`;

      const avatar = document.createElement('img');
      avatar.className = 'lb-avatar';
      avatar.src = this.host.charIconPath(charInfo);
      avatar.alt = charInfo.name;

      const info = document.createElement('div');
      info.className = 'record-info';
      const title = document.createElement('div');
      title.className = 'record-title';
      title.textContent = entry.playerName;
      const metaBadges = document.createElement('span');
      metaBadges.className = 'lb-badges';
      const sourceBadge = document.createElement('span');
      sourceBadge.className = `lb-badge ${entry.verification === 'verified' ? 'lb-badge-verified' : 'lb-badge-reported'}`;
      sourceBadge.textContent = entry.verification === 'verified' ? '已验证' : '客户端上报';
      metaBadges.appendChild(sourceBadge);
      if (entry.layoutCompatible === false) {
        const layoutBadge = document.createElement('span');
        layoutBadge.className = 'lb-badge lb-badge-legacy';
        layoutBadge.textContent = '旧版布局';
        metaBadges.appendChild(layoutBadge);
      }
      title.appendChild(metaBadges);

      const sub = document.createElement('div');
      sub.className = 'record-times';
      sub.textContent = `${charInfo.name} · ${carInfo?.name ?? entry.carKey}`;
      info.append(title, sub);

      const timeEl = document.createElement('span');
      timeEl.className = 'lb-entry-time mono';
      timeEl.textContent = formatRaceTime(entry.time);

      row.append(rankBadge, avatar, info, timeEl);

      if (entry.ghostStatus === 'available') {
        const legacy = entry.layoutCompatible === false;
        const defaultLabel = legacy ? '挑战旧版影子' : '挑战影子车';
        const ghostBtn = document.createElement('button');
        ghostBtn.type = 'button';
        ghostBtn.className = `btn-secondary btn-xs lb-ghost-btn${legacy ? ' lb-ghost-legacy' : ''}`;
        ghostBtn.textContent = defaultLabel;
        ghostBtn.addEventListener('click', async () => {
          ghostBtn.disabled = true;
          ghostBtn.textContent = '下载中...';
          try {
            const dl = await fetchLeaderboardGhostCode(entry.id);
            if (dl.status === 'expired') {
              ghostBtn.replaceWith(this.buildGhostTag('影子已过期', 'lb-ghost-expired'));
              statusEl.textContent = '该成绩对应的影子车已超过 60 天保留期而过期，历史成绩仍保留。';
              return;
            }
            if (dl.status === 'not_found') {
              ghostBtn.replaceWith(this.buildGhostTag('无影子车', 'lb-ghost-none'));
              statusEl.textContent = '未找到该成绩的影子车回放数据。';
              return;
            }
            if (dl.status === 'unconfigured' || dl.status === 'offline' || dl.status === 'error' || !dl.ghostCode) {
              statusEl.textContent = dl.status === 'offline'
                ? '当前离线，无法下载影子车数据。'
                : '影子车下载暂时失败，请稍后重试。';
              return;
            }
            const layoutWarn = legacy || dl.layoutCompatible === false;
            if (this.host.recordsDialog.open) this.host.recordsDialog.close();
            await this.host.challengeGhostCode(dl.ghostCode, { legacyLayoutWarning: layoutWarn });
          } finally {
            if (ghostBtn.isConnected) {
              ghostBtn.disabled = false;
              ghostBtn.textContent = defaultLabel;
            }
          }
        });
        row.appendChild(ghostBtn);
      } else if (entry.ghostStatus === 'expired') {
        row.appendChild(this.buildGhostTag('影子已过期', 'lb-ghost-expired'));
      } else {
        row.appendChild(this.buildGhostTag('无影子车', 'lb-ghost-none'));
      }

      return row;
    }));
  }

  private buildGhostTag(label: string, extraClass: string): HTMLSpanElement {
    const tag = document.createElement('span');
    tag.className = `lb-ghost-tag ${extraClass}`;
    tag.textContent = label;
    return tag;
  }
}
/*! @preserve nk-sig:NyxKy */
