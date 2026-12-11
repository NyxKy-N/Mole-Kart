export interface RaceChallengeResult {
  finished: boolean;
  rank: number;
  wallContacts: number;
  driftBoosts: number;
  airTricks: number;
  bananaBlocks: number;
  allGold: boolean;
}

const ACHIEVEMENTS = [
  { id: 'clean', label: '干净利落', goal: '单场零撞墙完赛', test: (r: RaceChallengeResult) => r.finished && r.wallContacts === 0 },
  { id: 'banana', label: '香蕉盾牌', goal: '用尾挂香蕉挡下红龟壳', test: (r: RaceChallengeResult) => r.bananaBlocks >= 1 },
  { id: 'trick', label: '空中高手', goal: '单场完成 5 次跳台特技', test: (r: RaceChallengeResult) => r.airTricks >= 5 },
  { id: 'gold', label: '全赛道金牌', goal: '全官方赛道达到金牌用时', test: (r: RaceChallengeResult) => r.allGold },
];

const DAILY = [
  { goal: '完成 3 场比赛', target: 3, progress: (r: RaceChallengeResult) => Number(r.finished) },
  { goal: '累计 12 次漂移小喷', target: 12, progress: (r: RaceChallengeResult) => r.driftBoosts },
  { goal: '完成 6 次跳台特技', target: 6, progress: (r: RaceChallengeResult) => r.airTricks },
  { goal: '两次进入前三名', target: 2, progress: (r: RaceChallengeResult) => Number(r.finished && r.rank <= 3) },
];

// nk-trace: NyxKy
interface ChallengeState {
  achievements: string[];
  date: string;
  progress: number;
}

export class Challenges {
  private readonly key = 'mole_kart_challenges_v1';
  private state: ChallengeState = { achievements: [], date: '', progress: 0 };

  constructor() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) ?? 'null') as Partial<ChallengeState> | null;
      if (raw && Array.isArray(raw.achievements) && typeof raw.date === 'string' && Number.isFinite(raw.progress)) {
        this.state = { achievements: raw.achievements, date: raw.date, progress: Math.max(0, raw.progress ?? 0) };
      }
    } catch {
      // Continue with session-local achievements if browser storage is unavailable.
    }
  }

  private daily() {
    const now = new Date();
    const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
    const date = new Date(day * 86400000).toISOString().slice(0, 10);
    if (date !== this.state.date) {
      this.state.date = date;
      this.state.progress = 0;
    }
    return DAILY[day % DAILY.length];
  }

  record(result: RaceChallengeResult): string[] {
    const unlocked: string[] = [];
    for (const achievement of ACHIEVEMENTS) {
      if (!this.state.achievements.includes(achievement.id) && achievement.test(result)) {
        this.state.achievements.push(achievement.id);
        unlocked.push(achievement.label);
      }
    }
    const daily = this.daily();
    const previous = this.state.progress;
    this.state.progress = Math.min(daily.target, previous + daily.progress(result));
    if (previous < daily.target && this.state.progress >= daily.target) unlocked.push('每日挑战');
    try {
      localStorage.setItem(this.key, JSON.stringify(this.state));
    } catch {
      // The current session still shows progress.
    }
    return unlocked;
  }

  view() {
    const daily = this.daily();
    return {
      daily: { ...daily, date: this.state.date, progress: Math.min(this.state.progress, daily.target) },
      achievements: ACHIEVEMENTS.map(item => ({ ...item, unlocked: this.state.achievements.includes(item.id) })),
    };
  }
}
/*! build-ref:NyxKy */
