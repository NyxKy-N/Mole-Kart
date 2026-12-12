/* @internal provenance:NyxKy */
import { bayTrack } from '../assets/BayTrack';
import type { GameEngine } from '../game/GameEngine';
import { encodeGhostChallenge } from '../game/GhostSystem';
import { submitLeaderboardRecord } from '../net/LeaderboardClient';
import { trackRecordId, type CarInfo, type ChapterCompletionResult, type CharacterInfo, type CupState, type GameEdition, type RaceMode, type RacerResult, type TrackInfo } from '../types';
import type { Challenges } from './Challenges';
import type { KartProgress } from './KartProgress';
import type { StorageManager } from './StorageManager';
import { escapeHtml, formatRaceTime } from './uiFormat';

const CUP_POINTS = [10, 8, 6, 4, 2, 1];

export interface ResultsHost {
  engine: GameEngine;
  storage: StorageManager;
  challenges: Challenges;
  kartProgress: KartProgress;
  getSelectedMode: () => RaceMode;
  getPracticeSelected: () => boolean;
  getSelectedTrack: () => TrackInfo;
  getSelectedChar: () => CharacterInfo;
  getActiveRaceEdition: () => GameEdition;
  getNickname: () => string;
  getCupState: () => CupState | null;
  getOfflineCupTier: () => 'bronze' | 'silver' | 'gold' | null;
  getCupPointsAwardedForRace: () => number;
  setCupPointsAwardedForRace: (idx: number) => void;
  getActiveChapterRunning: () => unknown;
  getLastChapterResult: () => ChapterCompletionResult | null;
  hasNextChapter: () => boolean;
  getGrowthAwarded: () => boolean;
  setGrowthAwarded: (awarded: boolean) => void;
  getChallengeResultKey: () => object | undefined;
  setChallengeResultKey: (key: object) => void;
  charIconPath: (charOrKey: CharacterInfo | string) => string;
  carGroupKey: (car: CarInfo) => string;
  carBaseName: (car: CarInfo) => string;
  kartLevel: (car: CarInfo) => number;
  updateHostCupScores: (scores: Record<string, number>, rounds: NonNullable<CupState['rounds']>) => void;
  showRaceResultsScreen: () => void;
}

/**
 * Renders the post-race results screen: standings, lap/sector telemetry, cup history,
 * kart XP, achievements, and one-click Time Trial online leaderboard submission.
 */
export class ResultsScreenController {
  private activeResultSession = 0;
  private readonly uploadStates = new Map<string, { state: 'idle' | 'submitting' | 'uploaded' | 'error'; buttonText: string; statusText: string; disabled: boolean }>();

  constructor(private readonly host: ResultsHost) {}

  public invalidateResultSession(): void {
    this.activeResultSession += 1;
  }

  renderResultsRows(results: RacerResult[]): void {
    const list = document.getElementById('results-list')!;
    list.replaceChildren();
    const validCharKeys = new Set(this.host.engine.loader.config.characters.map(c => c.key));
    const fallbackKey = validCharKeys.has(this.host.engine.currentCharInfo?.key ?? '') ? this.host.engine.currentCharInfo!.key : 'molele';
    const raceEd = this.host.getActiveRaceEdition();
    for (const r of results) {
      const isMe = this.host.engine.isOnline
        ? r.id === this.host.engine.getLocalKart()?.id
        : r.isPlayer;
      const row = document.createElement('div');
      row.className = `result-row${isMe ? ' player' : ''}`;
      const aiTag = r.isAi ? ' [AI]' : '';
      const charKey = validCharKeys.has(r.charKey) ? r.charKey : fallbackKey;
      const safeRank = Math.max(1, Math.trunc(Number(r.rank) || 1));
      const rankNum = Math.min(6, safeRank);
      const rankSrc = raceEd === 'mk2'
        ? `assets/ui/mk2/hud/rank_${rankNum}.png`
        : `assets/ui/ui_rank_ipad_${rankNum}th.png`;

      if (safeRank <= 6) {
        const rankImg = document.createElement('img');
        rankImg.className = 'result-rank-img';
        rankImg.src = rankSrc;
        rankImg.alt = `#${safeRank}`;
        row.appendChild(rankImg);
      } else {
        const rankSpan = document.createElement('span');
        rankSpan.className = 'result-rank-img rank-number';
        rankSpan.textContent = `#${safeRank}`;
        row.appendChild(rankSpan);
      }

      const avatar = document.createElement('img');
      avatar.className = 'result-avatar';
      avatar.src = this.host.charIconPath(charKey);
      avatar.alt = String(r.name ?? '');
      row.appendChild(avatar);

      const driver = document.createElement('div');
      driver.className = 'result-driver';
      const nameDiv = document.createElement('div');
      nameDiv.className = 'result-name';
      nameDiv.textContent = `${String(r.name ?? '')}${isMe ? ' (你)' : aiTag}`;
      const carSmall = document.createElement('small');
      carSmall.className = 'result-car';
      carSmall.textContent = String(r.carName ?? '');
      driver.append(nameDiv, carSmall);
      row.appendChild(driver);

      if (r.finished) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'result-time mono';
        timeSpan.textContent = formatRaceTime(r.finishTime);
        row.appendChild(timeSpan);
      } else {
        const dnfSpan = document.createElement('span');
        dnfSpan.className = 'result-time result-dnf';
        const dnfImg = document.createElement('img');
        dnfImg.className = 'result-unfinished-img';
        dnfImg.src = 'assets/ui/ui_rank_zh-hans_unfinished_bar.png';
        dnfImg.alt = '未完成';
        dnfSpan.appendChild(dnfImg);
        row.appendChild(dnfSpan);
      }
      list.appendChild(row);
    }
  }

  showResults(results: RacerResult[]): void {
    this.renderResultsRows(results);
    document.getElementById('btn-item-replay')!.classList.toggle('hidden', this.host.engine.hitReplay.getClips().length === 0);
    const telemetry = document.getElementById('results-laps') as HTMLDetailsElement;
    const laps = this.host.engine.raceTelemetry.getCompletedLaps();
    telemetry.open = false;
    telemetry.classList.toggle('hidden', laps.length === 0);
    const losses: { lap: number; sector: number; delta: number }[] = [];
    const rows = laps.map(lap => {
      const sectors = lap.sectors.map((sector, i) => {
        if (sector === null) return '<td>—</td>';
        const index = (lap.lap - 1) * 3 + i + 1;
        const ghostStart = this.host.engine.getGhostSectorTime(index - 1);
        const ghostEnd = this.host.engine.getGhostSectorTime(index);
        if (ghostStart === undefined || ghostEnd === undefined) return `<td>${formatRaceTime(sector)}</td>`;
        const delta = sector - (ghostEnd - ghostStart);
        if (delta > 0) losses.push({ lap: lap.lap, sector: i + 1, delta });
        return `<td>${formatRaceTime(sector)} <small class="ghost-delta ${delta <= 0 ? 'leading' : ''}">${delta > 0 ? '+' : ''}${delta.toFixed(2)}s</small></td>`;
      });
      return `<tr><th scope="row">${lap.lap}</th><td>${formatRaceTime(lap.time)}</td>${sectors.join('')}
        <td>${lap.topSpeed}</td><td>${lap.driftBoosts}</td><td>${lap.itemHits}</td></tr>`;
    });
    telemetry.querySelector('tbody')!.innerHTML = rows.join('');
    const corners = document.getElementById('results-corners') as HTMLDetailsElement;
    const cornerRows = laps.flatMap(lap => lap.corners.map(corner => `<tr><th scope="row">${lap.lap}</th>
      <td>${corner.direction === 'left' ? '↶' : '↷'} ${corner.index} · ${Math.round(corner.distance)} m</td>
      <td>${corner.entry}</td><td>${corner.minimum}</td><td>${corner.exit}</td></tr>`));
    corners.open = false;
    corners.classList.toggle('hidden', cornerRows.length === 0);
    corners.querySelector('tbody')!.innerHTML = cornerRows.join('');
    const summary = document.getElementById('results-ghost-sector')!;
    const loss = losses.sort((a, b) => b.delta - a.delta)[0];
    summary.textContent = loss ? `相较影子车耗时最多 · 第 ${loss.lap} 圈第 ${loss.sector} 段 · +${loss.delta.toFixed(2)}s` : '';

    const cupState = this.host.getCupState();
    const cupBox = document.getElementById('results-cup-standings');
    const cupNextBtn = document.getElementById('btn-cup-next') as HTMLButtonElement | null;
    const selectedTrack = this.host.getSelectedTrack();
    if (cupState && cupState.enabled) {
      if (this.host.getCupPointsAwardedForRace() !== cupState.currentRaceIndex) {
        this.host.setCupPointsAwardedForRace(cupState.currentRaceIndex);
        const gained = new Map<string, number>();
        for (const r of results) {
          const pts = CUP_POINTS[r.rank - 1] ?? 0;
          const previous = Object.hasOwn(cupState.scores, r.name) ? cupState.scores[r.name] : 0;
          cupState.scores = { ...cupState.scores, [r.name]: previous + pts };
          gained.set(r.name, (gained.get(r.name) ?? 0) + pts);
        }
        const ordered = Object.entries(cupState.scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const standings = ordered.map(([name, total], i) => ({
          name, gained: gained.get(name) ?? 0, total, rank: i > 0 && ordered[i - 1][1] === total
            ? ordered.findIndex(row => row[1] === total) + 1 : i + 1,
        }));
        const rounds = cupState.rounds ??= [];
        rounds[cupState.currentRaceIndex] = { index: cupState.currentRaceIndex, trackId: selectedTrack.id, standings };
        this.host.updateHostCupScores(cupState.scores, rounds);
      }
      if (cupBox) {
        const sortedCup = Object.entries(cupState.scores).sort((a, b) => b[1] - a[1]);
        const offlineTier = this.host.getOfflineCupTier();
        const tier = this.host.engine.isOnline || !offlineTier ? '积分杯赛'
          : { bronze: '青铜杯', silver: '白银杯', gold: '黄金杯' }[offlineTier];
        const roundText = `${tier} 第 ${cupState.currentRaceIndex + 1} / ${cupState.totalRaces} 场`;
        const rounds = cupState.rounds ?? [];
        const roundsHeader = Array.from({ length: cupState.totalRaces }, (_, index) => {
          const track = this.host.engine.loader.config.tracks.find(entry => entry.id === rounds[index]?.trackId);
          return `<th scope="col">${index + 1}${track ? ` · ${escapeHtml(track.name)}` : ''}</th>`;
        });
        cupBox.innerHTML = `
          <div class="cup-head">${roundText}</div>
          <div class="cup-chips">
            ${sortedCup.map(([nm, pts]) => `<span class="cup-chip">#${sortedCup.findIndex(entry => entry[1] === pts) + 1} ${escapeHtml(nm)}: <b>${Number(pts)}分</b></span>`).join('')}
          </div>
          <div class="results-laps-scroll"><table class="cup-history">
            <thead><tr><th scope="col">车手</th>${roundsHeader.join('')}<th scope="col">总积分</th></tr></thead>
            <tbody>${sortedCup.map(([name, total]) => {
              const cells = Array.from({ length: cupState.totalRaces }, (_, index) => {
                const row = rounds[index]?.standings.find(entry => entry.name === name);
                const before = rounds[index - 1]?.standings.find(entry => entry.name === name)?.rank;
                return row ? `<td>+${Number(row.gained)} <span>#${Number(row.rank)}${before && before !== row.rank ? before > row.rank ? ' ↑' : ' ↓' : ''}</span></td>`
                  : '<td>—</td>';
              });
              return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.join('')}<td>${Number(total)}</td></tr>`;
            }).join('')}</tbody></table></div>
        `;
        cupBox.classList.remove('hidden');
      }
      const hasNext = cupState.currentRaceIndex + 1 < cupState.totalRaces;
      if (cupNextBtn) {
        cupNextBtn.classList.toggle('hidden', !hasNext || (this.host.engine.isOnline && !this.host.engine.isOnlineHost));
        if (hasNext) {
          cupNextBtn.textContent = `下一场杯赛 (${cupState.currentRaceIndex + 2}/${cupState.totalRaces})`;
        }
      }
    } else {
      cupBox?.classList.add('hidden');
      cupNextBtn?.classList.add('hidden');
    }

    const playAgainBtn = document.getElementById('btn-play-again') as HTMLButtonElement;
    const changeTrackBtn = document.getElementById('btn-change-track') as HTMLButtonElement;
    const backTitleBtn = document.getElementById('btn-back-title') as HTMLButtonElement;
    if (this.host.engine.isOnline) {
      playAgainBtn.classList.remove('hidden');
      playAgainBtn.textContent = '回到房间';
      changeTrackBtn.classList.add('hidden');
      backTitleBtn.textContent = '退出联机房间';
    } else {
      playAgainBtn.classList.remove('hidden');
      playAgainBtn.classList.toggle('hidden', !!cupState);
      playAgainBtn.textContent = '再玩一次';
      changeTrackBtn.classList.remove('hidden');
      backTitleBtn.textContent = '返回主页';
    }

    const playerRes = results.find((r) => (this.host.engine.isOnline ? r.id === this.host.engine.getLocalKart()?.id : r.isPlayer));
    const xpNote = document.getElementById('results-kart-xp')!;
    const practice = this.host.getPracticeSelected();
    if (!this.host.getGrowthAwarded()) {
      this.host.setGrowthAwarded(true);
      const car = this.host.engine.currentCarInfo;
      const xp = playerRes?.finished && car && !this.host.engine.isSpectating && !practice
        ? this.host.kartProgress.award(this.host.carGroupKey(car), playerRes.rank, results.length) : 0;
      xpNote.classList.toggle('hidden', xp === 0);
      if (xp && car) xpNote.textContent = `${this.host.carBaseName(car)} +${xp} 经验 · Lv.${this.host.kartLevel(car)}`;
    }
    const bannerEl = document.getElementById('results-banner') as HTMLImageElement | null;
    if (bannerEl) {
      const didFinish = !playerRes || playerRes.finished;
      const finishImg = this.host.getActiveRaceEdition() === 'mk2'
        ? 'assets/ui/mk2/hud/finish.png'
        : 'assets/ui/ui_rank_zh-hans_finish.png';
      bannerEl.src = didFinish ? finishImg : 'assets/ui/ui_rank_zh-hans_unfinished.png';
      bannerEl.alt = didFinish ? '完成比赛' : '未完成';
    }

    const activeChapter = this.host.getActiveChapterRunning();
    const recBadge = document.getElementById('results-record-badge')!;
    let isNewRecord = false;
    const selectedMode = this.host.getSelectedMode();
    if (!activeChapter && !this.host.engine.isSpectating && playerRes && selectedTrack) {
      if (playerRes.finished) {
        isNewRecord = this.host.storage.saveRecord(
          trackRecordId(selectedTrack.id, this.host.engine.isReversedTrack),
          selectedMode,
          playerRes.finishTime,
          this.host.engine.raceTotalLaps,
        );
      }
      this.host.storage.recordRaceResult({
        trackId: selectedTrack.id,
        charKey: playerRes.charKey || this.host.getSelectedChar().key,
        rank: playerRes.rank,
        finished: playerRes.finished,
        bestLapSec: this.host.engine.getBestLocalLapSec(),
      });
    }
    recBadge.classList.toggle('hidden', !isNewRecord);

    this.configureOnlineTimeTrialUpload(playerRes, selectedTrack, activeChapter, practice, selectedMode);

    const evoSummary = document.getElementById('results-evo-summary');
    const nextChapBtn = document.getElementById('btn-results-next-chapter') as HTMLButtonElement | null;
    if (evoSummary) {
      const chapRes = this.host.getLastChapterResult();
      if (chapRes) {
        const starsStr = `${chapRes.stars}/3星`;
        evoSummary.classList.remove('hidden');
        evoSummary.innerHTML = `
          <div class="evo-res-row">
            <span class="evo-res-status ${chapRes.cleared ? 'cleared' : 'failed'}">${chapRes.cleared ? '关卡通过' : '未达 1星'}</span>
            <span class="evo-res-stars mono">${starsStr}</span>
            <span class="evo-res-metric">${escapeHtml(chapRes.metricLabel)}</span>
          </div>`;
      } else {
        evoSummary.classList.add('hidden');
        evoSummary.innerHTML = '';
      }
    }
    if (nextChapBtn) {
      nextChapBtn.classList.toggle('hidden', !this.host.hasNextChapter());
    }

    const kart = this.host.engine.getLocalKart();
    const unlock = document.getElementById('results-achievements')!;
    unlock.classList.add('hidden');
    if (!activeChapter && kart && playerRes && !this.host.engine.isSpectating && this.host.getChallengeResultKey() !== results) {
      this.host.setChallengeResultKey(results);
      const unlocked = this.host.challenges.record({
        finished: playerRes.finished,
        rank: playerRes.rank,
        wallContacts: kart.wallContactCount,
        driftBoosts: kart.driftBoostCount,
        airTricks: kart.completedAirTricks,
        bananaBlocks: this.host.engine.bananaBlockCount,
        allGold: this.host.engine.loader.config.tracks
          .filter(track => !track.custom && Boolean(track.medalTimes))
          .every(track => this.host.storage.getBestMedalForTrack(track.id, track.medalTimes) === 'gold'),
      });
      if (unlocked.length) {
        unlock.querySelector('span')!.textContent = `已解锁 ${unlocked.join('、')}`;
        unlock.classList.remove('hidden');
      }
    }
    this.host.showRaceResultsScreen();
    this.host.engine.showResultsPodium(results);
  }

  private configureOnlineTimeTrialUpload(
    playerRes: RacerResult | undefined,
    selectedTrack: TrackInfo | undefined,
    activeChapter: unknown,
    practice: boolean,
    selectedMode: RaceMode,
  ): void {
    const uploadBtn = document.getElementById('btn-results-upload-record') as HTMLButtonElement | null;
    const statusEl = document.getElementById('results-leaderboard-status');
    if (!uploadBtn || !statusEl) return;

    this.activeResultSession += 1;
    const sessionToken = this.activeResultSession;
    const run = this.host.engine.getLastCompletedTimingRun();
    const eligible = selectedTrack?.id !== bayTrack.id && !activeChapter && !practice && !this.host.engine.isOnline && !this.host.engine.isSpectating &&
      selectedMode === 'timing' && Boolean(playerRes?.finished) && Boolean(selectedTrack) && Boolean(run);
    uploadBtn.classList.toggle('hidden', !eligible);
    statusEl.classList.add('hidden');
    statusEl.textContent = '';

    if (!eligible || !run) return;

    const prior = this.uploadStates.get(run.runId);
    if (prior) {
      uploadBtn.disabled = prior.disabled;
      uploadBtn.textContent = prior.buttonText;
      if (prior.statusText) {
        statusEl.classList.remove('hidden');
        statusEl.textContent = prior.statusText;
      }
    } else {
      uploadBtn.disabled = false;
      uploadBtn.textContent = run.ghostRecord ? '上传至在线榜' : '仅上传成绩（无影子）';
    }

    uploadBtn.onclick = async () => {
      const submittingState = {
        state: 'submitting' as const,
        buttonText: '正在上传...',
        statusText: '正在提交本场成绩（客户端上报）...',
        disabled: true,
      };
      this.uploadStates.set(run.runId, submittingState);
      if (this.activeResultSession === sessionToken) {
        uploadBtn.disabled = true;
        uploadBtn.textContent = submittingState.buttonText;
        statusEl.classList.remove('hidden');
        statusEl.textContent = submittingState.statusText;
      }

      let ghostCode: string | undefined;
      let ghostNotice = '';
      if (!run.ghostRecord) {
        ghostNotice = '本场未生成可挑战影子，已仅上传本场成绩（客户端上报）。';
      } else {
        try {
          const encoded = await encodeGhostChallenge({
            track: run.trackId,
            mirrored: run.mirrored,
            reversed: run.reversed,
            laps: run.laps,
            record: run.ghostRecord,
          });
          if (encoded.length <= 65_536) {
            ghostCode = encoded;
          } else {
            ghostNotice = '本场影子数据超出上限，已仅上传成绩（无可挑战影子，客户端上报）。';
          }
        } catch {
          ghostNotice = '本场影子编码失败，已仅上传成绩（无可挑战影子，客户端上报）。';
        }
      }

      const result = await submitLeaderboardRecord({
        trackId: run.trackId,
        reversed: run.reversed,
        mirrored: run.mirrored,
        laps: run.laps,
        time: run.finishTime,
        playerName: this.host.getNickname() || playerRes?.name || '车手',
        charKey: run.charKey,
        carKey: run.carKey,
        clientSubmissionId: run.runId,
        layoutVersion: run.layoutVersion || undefined,
        ghostCode,
      });

      let finalState: { state: 'uploaded' | 'error'; buttonText: string; statusText: string; disabled: boolean };
      if (result.ok) {
        const statusText = ghostCode
          ? (result.deduplicated
            ? '本场成绩与影子车已保存（重复提交已合并，客户端上报）。'
            : '本场成绩与影子车已上传至今日/本周/总榜（客户端上报 · 影子保留 60 天）！')
          : (ghostNotice || '本场成绩已上传至在线排行榜（客户端上报 · 无可挑战影子）！');
        finalState = {
          state: 'uploaded',
          buttonText: '已上传在线榜',
          statusText,
          disabled: true,
        };
      } else {
        const errorText = result.status === 'unconfigured'
          ? '在线排行榜服务尚未配置或当前离线，本地成绩与影子车已保留。'
          : result.status === 'rate_limited'
            ? `上传过于频繁，请在 ${result.retryAfterSec ?? 60} 秒后重试。`
            : result.error === 'LAYOUT_VERSION_MISMATCH'
              ? '当前客户端赛道布局版本已更新，请刷新页面后再上传。'
              : '上传失败，可点击重试（不会重复计入成绩）。';
        finalState = {
          state: 'error',
          buttonText: run.ghostRecord ? '重试上传' : '重试仅上传成绩',
          statusText: errorText,
          disabled: false,
        };
      }

      this.uploadStates.set(run.runId, finalState);
      if (this.activeResultSession !== sessionToken) return;
      uploadBtn.disabled = finalState.disabled;
      uploadBtn.textContent = finalState.buttonText;
      statusEl.classList.remove('hidden');
      statusEl.textContent = finalState.statusText;
    };
  }
}
/*! nk-origin:NyxKy */
