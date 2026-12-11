/* @internal provenance:NyxKy */
import type { GameEngine } from '../game/GameEngine';
import { trackRecordId, type ChapterLevelConfig, type CharacterInfo, type GameEdition, type RaceMode, type TrackCategory, type TrackInfo } from '../types';
import type { Challenges } from './Challenges';
import type { StorageManager } from './StorageManager';
import { escapeHtml, formatRaceTime, renderMedalBadgeHtml } from './uiFormat';

const LOCK_MARK = '<img class="lock-mark" src="assets/ui/lock-mark.svg" alt="" />';

export interface ChaptersHost {
  engine: GameEngine;
  storage: StorageManager;
  challenges: Challenges;
  careerDialog: HTMLDialogElement;
  chaptersDialog: HTMLDialogElement;
  getCurrentEdition: () => GameEdition;
  charIconPath: (charOrKey: CharacterInfo | string) => string;
  trackChoices: (cat: TrackCategory) => TrackInfo[];
  getMk1MedalsSummary: () => { earned: number; max: number };
  launchMk1Milestone: (track: TrackInfo, mode: RaceMode) => void;
  launchChapter: (chapter: ChapterLevelConfig) => void;
}

/**
 * Manages the Career stats dialog and the Dual-Edition Chapters / MK1 Medal Tour dialog.
 */
export class ChaptersDialogController {
  public chaptersTabEdition: GameEdition = 'mk2';
  private activeChapterArc = 'lele';

  constructor(private readonly host: ChaptersHost) {}

  bindEvents(): void {
    for (const [id, ed] of [['btn-chapters-mk1', 'mk1'], ['btn-chapters-mk2', 'mk2']] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.chaptersTabEdition = ed;
        this.renderChaptersModal();
      });
    }
  }

  openCareerModal(): void {
    const body = document.getElementById('career-body');
    if (!body) return;
    const st = this.host.storage.getCareerStats();
    const { daily, achievements } = this.host.challenges.view();
    const chall = document.getElementById('career-challenges')!;
    chall.innerHTML = `<h2>每日挑战</h2><p>${daily.goal} · ${daily.progress}/${daily.target} · ${daily.date}</p>
      <h2>成就</h2><ul>${achievements.map(item => `<li><strong>${item.label}</strong> · ${item.goal}${item.unlocked ? '（已达成）' : ''}</li>`).join('')}</ul>`;
    const favKey = this.host.storage.getFavoriteCharacter();
    const favChar = this.host.engine.loader.config.characters.find((c) => c.key === favKey);
    const favLabel = favChar ? `${favChar.name} (${st.charUseCounts[favChar.key] ?? 0}次)` : '暂无';

    const lapRows = this.host.engine.loader.config.tracks
      .map((t) => {
        const bestLap = st.bestLapsByTrack[t.id];
        return `<div class="career-lap-row"><span>${t.name}</span><b class="mono">${bestLap ? formatRaceTime(bestLap) : '--:--.--'}</b></div>`;
      })
      .join('');

    const earnedStars = this.host.storage.getTotalChapterStars();
    const maxStars = this.host.engine.loader.chapters.length * 3;
    const mk1Medals = this.host.getMk1MedalsSummary();
    body.innerHTML = `
      <div class="career-summary-grid">
        <div class="career-stat-box"><div class="career-stat-val mono">${st.totalRaces}</div><div class="career-stat-lbl">完赛场次</div></div>
        <div class="career-stat-box"><div class="career-stat-val mono">${st.totalWins}</div><div class="career-stat-lbl">冠军次数</div></div>
        <div class="career-stat-box"><div class="career-stat-val mono">${st.totalPodiums}</div><div class="career-stat-lbl">前三领奖台</div></div>
        <div class="career-stat-box"><div class="career-stat-val mono">${mk1Medals.earned}/${mk1Medals.max}</div><div class="career-stat-lbl">1代奖章</div></div>
        <div class="career-stat-box"><div class="career-stat-val mono">${earnedStars}/${maxStars}</div><div class="career-stat-lbl">2代剧情</div></div>
        <div class="career-stat-box"><div class="career-stat-val">${escapeHtml(favLabel)}</div><div class="career-stat-lbl">常用车手</div></div>
      </div>
      <div class="lobby-section-label">各赛道单圈最快纪录</div>
      <div class="career-laps-list">${lapRows}</div>
    `;
    if (!this.host.careerDialog.open) {
      this.host.careerDialog.showModal();
    }
  }

  updateTitleEvoBadge(): void {
    const badge = document.getElementById('title-evo-badge');
    if (!badge) return;
    if (this.host.getCurrentEdition() === 'mk1') {
      const m = this.host.getMk1MedalsSummary();
      badge.textContent = `奖章 ${m.earned}/${m.max}`;
      badge.setAttribute('aria-label', '1代奖章进度');
      return;
    }
    const stars = this.host.storage.getTotalChapterStars();
    const maxStars = Math.max(210, this.host.engine.loader.chapters.length * 3);
    badge.textContent = `星级 ${stars}/${maxStars}`;
    badge.setAttribute('aria-label', '2代剧情星级进度');
  }

  openChaptersModal(): void {
    const arcs = this.host.engine.loader.chapterArcs;
    if (arcs.length && !arcs.some((a) => a.key === this.activeChapterArc)) {
      this.activeChapterArc = arcs[0].key;
    }
    this.renderChaptersModal();
    if (!this.host.chaptersDialog.open) {
      this.host.chaptersDialog.showModal();
    }
  }

  renderChaptersModal(): void {
    const tabsEl = document.getElementById('chapter-arcs-tabs');
    const gridEl = document.getElementById('chapter-stages-grid');
    const mk1Panel = document.getElementById('chapters-mk1-panel');
    const totalEl = document.getElementById('chapters-total-stars');
    if (!tabsEl || !gridEl) return;

    document.getElementById('btn-chapters-mk1')?.setAttribute('aria-pressed', String(this.chaptersTabEdition === 'mk1'));
    document.getElementById('btn-chapters-mk2')?.setAttribute('aria-pressed', String(this.chaptersTabEdition === 'mk2'));

    if (this.chaptersTabEdition === 'mk1') {
      tabsEl.classList.add('hidden');
      gridEl.classList.add('hidden');
      mk1Panel?.classList.remove('hidden');
      const m = this.host.getMk1MedalsSummary();
      if (totalEl) totalEl.textContent = `奖章 ${m.earned}/${m.max}`;
      if (mk1Panel) {
        mk1Panel.innerHTML = '';
        const mk1Tracks = this.host.trackChoices('mk1');
        const allRecs = this.host.storage.getAllRecords();
        for (const t of mk1Tracks) {
          const recId = trackRecordId(t.id, false);
          const tier = this.host.storage.getBestMedalForTrack(recId, t.medalTimes);
          const bestTiming = allRecs.timing[recId];
          const bestProp = allRecs.prop[recId];
          const bestTime = bestTiming?.time ?? bestProp?.time;
          const mTimes = t.medalTimes;
          const card = document.createElement('div');
          card.className = 'mk1-milestone-card';
          card.innerHTML = `
            <div class="mk1-milestone-head">
              <img src="assets/ui/${t.thumb}" alt="${escapeHtml(t.name)}" />
              <div>
                <div class="mk1-milestone-title">${escapeHtml(t.name)}</div>
                ${renderMedalBadgeHtml(tier)}
              </div>
            </div>
            <div class="mk1-milestone-targets mono">
              ${mTimes ? `金 ${formatRaceTime(mTimes.gold)} · 银 ${formatRaceTime(mTimes.silver)} · 铜 ${formatRaceTime(mTimes.bronze)}` : `${t.laps} 圈挑战`}
              ${bestTime ? `<br/>最佳: ${formatRaceTime(bestTime)}` : ''}
            </div>
            <div class="mk1-milestone-actions">
              <button type="button" class="btn-primary btn-mk1-timing">计时挑战</button>
              <button type="button" class="btn-secondary btn-mk1-prop">道具竞速</button>
            </div>
          `;
          const launchMk1 = (mode: RaceMode) => {
            if (this.host.chaptersDialog.open) this.host.chaptersDialog.close();
            this.host.launchMk1Milestone(t, mode);
          };
          card.querySelector('.btn-mk1-timing')!.addEventListener('click', () => launchMk1('timing'));
          card.querySelector('.btn-mk1-prop')!.addEventListener('click', () => launchMk1('prop'));
          mk1Panel.appendChild(card);
        }
      }
      return;
    }

    mk1Panel?.classList.add('hidden');
    tabsEl.classList.remove('hidden');
    gridEl.classList.remove('hidden');

    const arcs = this.host.engine.loader.chapterArcs;
    const chapters = this.host.engine.loader.chapters;
    const starMap = this.host.storage.getChapterStarsMap();
    const totalStars = this.host.storage.getTotalChapterStars();
    const maxStars = chapters.length * 3;
    if (totalEl) {
      totalEl.textContent = `星级 ${totalStars}/${maxStars}`;
    }

    tabsEl.innerHTML = '';
    for (const arc of arcs) {
      const arcChapters = chapters.filter((c) => c.arcKey === arc.key);
      const arcStars = arcChapters.reduce((sum, ch) => sum + (starMap[ch.id] ?? 0), 0);
      const charInfo = this.host.engine.loader.config.characters.find((c) => c.id === arc.charId);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chapter-arc-tab${arc.key === this.activeChapterArc ? ' active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(arc.key === this.activeChapterArc));
      btn.innerHTML = `${charInfo ? `<img src="${this.host.charIconPath(charInfo)}" alt="" />` : ''}<span>${escapeHtml(arc.name)}</span><small class="mono">${arcStars}/${arcChapters.length * 3}</small>`;
      btn.addEventListener('click', () => {
        this.activeChapterArc = arc.key;
        this.renderChaptersModal();
      });
      tabsEl.appendChild(btn);
    }

    gridEl.innerHTML = '';
    const stageList = chapters
      .filter((c) => c.arcKey === this.activeChapterArc)
      .sort((a, b) => a.stageIndex - b.stageIndex);

    for (const ch of stageList) {
      const earned = starMap[ch.id] ?? 0;
      const locked = !this.canStartChapter(ch, starMap);
      const track = this.host.engine.loader.config.tracks.find((t) => t.id === ch.trackId);
      const starsStr = `${earned}/3星`;
      const [s1, s2, s3] = ch.starReq;
      const card = document.createElement('div');
      card.className = `chapter-stage-card${earned > 0 ? ' cleared' : ''}${locked ? ' locked' : ''}`;
      card.innerHTML = `
        <div class="chapter-stage-top">
          ${track ? `<img class="chapter-stage-thumb" src="assets/ui/${track.thumb}" alt="${escapeHtml(track.name)}" />` : ''}
          <div class="chapter-stage-meta">
            <div class="chapter-stage-badges">
              <span class="chapter-mode-pill">${escapeHtml(ch.modeTag)}</span>
              <span class="chapter-stars-pill mono">${starsStr}</span>
            </div>
            <div class="chapter-stage-title">${escapeHtml(ch.title)}</div>
            <div class="chapter-stage-sub">${escapeHtml(track?.name ?? ch.trackId)} · ${ch.laps}圈 · 限时 ${ch.timeLimitSec}s · ${ch.allowItems ? '道具开启' : '竞速模式'}</div>
          </div>
        </div>
        <div class="chapter-stage-desc">${escapeHtml(ch.description)}</div>
        <div class="chapter-stage-footer">
          <span class="chapter-req-text mono">星级目标: 1星 ${s1} / 2星 ${s2} / 3星 ${s3}</span>
          <button type="button" class="btn-primary chapter-play-btn"${locked ? ' disabled' : ''}>${locked ? `${LOCK_MARK} 前一关获得至少 1 星后解锁` : earned > 0 ? '重玩挑战' : '开始挑战'}</button>
        </div>
      `;
      card.querySelector('.chapter-play-btn')!.addEventListener('click', () => {
        if (this.host.chaptersDialog.open) this.host.chaptersDialog.close();
        this.host.launchChapter(ch);
      });
      gridEl.appendChild(card);
    }
  }

  canStartChapter(chapter: ChapterLevelConfig, stars = this.host.storage.getChapterStarsMap()): boolean {
    return (stars[chapter.id] ?? 0) > 0 || chapter.releasePrev == null || (stars[chapter.releasePrev] ?? 0) > 0;
  }

  getNextChapter(current: ChapterLevelConfig | null): ChapterLevelConfig | undefined {
    if (!current) return undefined;
    const next = this.host.engine.loader.chapters.find(ch => ch.arcKey === current.arcKey && ch.stageIndex === current.stageIndex + 1);
    return next && this.canStartChapter(next) ? next : undefined;
  }
}
/*! @preserve provenance:NyxKy */
