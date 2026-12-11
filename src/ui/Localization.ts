// @origin NyxKy
export type Language = 'zh-CN' | 'en';

const labels: Record<string, string> = Object.fromEntries(`
AI 难度|AI difficulty
比赛音效风格|Race SFX style
原版摩尔卡丁车音效|Original Mole Kart SFX
经典 8-bit 合成音效|Retro 8-bit Synth SFX
打开地图编辑器|Open Map Editor
查看当前模式道具列表|View current mode item pool
当前模式道具列表|Current Mode Item Pool
标准道具模式|Standard Item Mode
疯狂道具模式|Crazy Item Mode
疯狂新增|Crazy Only
2.6× 高频|2.6× Boosted
可用名次|Drop ranks
道具总数|Total items
幽邃地窟|Hollowdeep Cavern
深海回廊|Abyssal Circuit
驾驶视角|Driving camera
第三人称|Chase camera
第一人称|First-person camera
第一人称 (B)|First-person camera (B)
后视镜|Rear view
按住查看后方|Hold to look back
镜头跟随坡度|Follow road gradient
镜头晃动|Camera shake
版本与更新|Version and updates
构建编号|Build
本地开发|Local development
赛道布局版本|Track layout revisions
布局版本|Layout revision
待抽取赛道|Track mystery draw
杯赛随机赛道|Random cup track
完全随机|Fully random
开赛时抽取地图、圈数和 AI 难度|Track, laps, and AI difficulty are drawn at the start
每站从一代、二代和自定义地图中抽取|Each round draws from MK1, MK2, and custom tracks
粘贴房间码|Paste room code
已填入房间码|Room code filled
剪贴板里没有有效的房间码或邀请链接|The clipboard has no valid room code or invitation link
请直接在输入框粘贴房间码或邀请链接|Paste a room code or invitation link into the field
真人就绪|Players ready
AI 补位|AI seats
查看弯道速度|Corner speeds
弯道|Corner
入弯 km/h|Entry km/h
最低 km/h|Minimum km/h
出弯 km/h|Exit km/h
车辆与改装对比|Compare karts and upgrades
对比车辆|Compare with
当前车辆|Current kart
起步加速度（m/s²）|Launch acceleration (m/s²)
路面抓地响应|Road grip response
小喷蓄力（秒）|Mini-turbo charge (s)
大喷速度（km/h）|Strong turbo speed (km/h)
AI 调试视图|AI debug view
道具练习靶|Item practice target
静止靶 · 瞄准|Stationary target · aiming
移动靶 · 预判|Moving target · lead the shot
后方追车 · 香蕉防守|Chasing kart · banana defense
放置靶车|Place target
靶车已放置|Target placed
靶车命中|Target hits
已补充香蕉。按住道具键防御后方红龟壳。|Banana added. Hold the item button to block the incoming red shell.
请到足够宽敞的赛段再放置靶车。|Move to a clear stretch of road before placing a target.
靶车加载失败|Could not load the target
下载离线包|Download offline pack
正在读取离线包大小|Checking download size
已缓存，可离线游玩|Cached and ready for offline play
预计下载|Estimated download
离线包暂不可用|Offline pack unavailable
正在下载离线包|Downloading offline pack
下载未完成，可重试|Download incomplete. Try again.
总积分|Total points
第二排起步补偿|Rear-row launch assist
落点已标记 · 距起跳|Landing marked · takeoff in
坡顶后路线已标记 · 前方|Route over the crest · ahead
保存当前位置|Save current position
回到存档点 (U)|Return to checkpoint (U)
当前赛道方向已有存档点|Checkpoint saved for this track direction
请在平整、无障碍的赛道路面上保存。|Save on a level, clear part of the track.
已保存存档点|Checkpoint saved
浏览器无法保存存档点|Browser could not save the checkpoint
已回到存档点|Returned to the checkpoint
这个位置当前无法复位，可重新保存。|This checkpoint is blocked. Save a new position.
比赛事件回放|Race event replay
比赛事件俯视回放|Overhead race event replay
比赛事件|Race events
复位|Reset
撞墙|Wall hit
进攻车手|Attacking driver
被击中车手|Hit driver
事件车手|Driver involved
定位事件|Jump to event
↑ 上层 · ↓ 下层|↑ Upper road · ↓ Lower road
有玩家的赛道版本不同。请大家刷新页面后重新准备。|A player has a different track version. Refresh and ready up again.
赛道版本校验失败。请和房主一起刷新页面，再加入比赛。|Track version check failed. Refresh along with the host and then rejoin.
无法读取赛道版本，请检查连接后再试。|Could not read the track version. Check your connection and try again.
比赛规则|Race rules
赛道方向|Track direction
道具与天气|Items and weather
在线联机|Online
在线联机竞技大厅|Online Racing Arena
独立 P2P 跨版本对战 · 1代/2代角色与赛道自由混战 · 最多10人同场|Standalone P2P cross-edition arena · MK1 & MK2 drivers and tracks · Up to 10 racers
原版地图|Original tracks
自定义地图|Custom tracks
选择地图|Choose a track
手机 HUD 布局|Mobile HUD layout
拖动四个部件定位，或选中后用方向键微调。|Drag the four widgets or select one and nudge it with the arrow keys.
小地图|Minimap
时速表|Speedometer
急弯提示|Turn hint
道具按钮|Item button
透明度|Opacity
道具箱巡检|Item-box audit
道具箱可达性巡检|Item-box accessibility audit
按选图页当前方向和镜像设置，检查比赛实际使用的落点。|Check the pickup positions used by the selected course direction and mirror settings.
巡检所有赛道|Audit all tracks
正在巡检…|Checking…
巡检失败|Audit failed
可达|Reachable
不可达|Unreachable
移位|Relocated
道具命中回放|Item hit replay
道具命中俯视回放|Overhead item hit replay
命中事件|Hit event
进攻车手|Attacker
被击中车手|Target
播放进度|Playback position
重播|Replay
影子车|Ghost
领先|Ahead
落后|Behind
相较影子车耗时最多|Biggest loss against ghost

AI 车手补位|AI driver slot
空余车位|Open slot
等待其他好友加入房间...|Waiting for friends to join…
等待其他好友加入房间…|Waiting for friends to join…
滑动转向|Swipe steering
碰撞转移|Bump to pass
雷云|Thundercloud
左右滑动转向|Swipe left or right to steer
抽取中...|Drawing item…

C：后视镜|C: Look back
Esc：暂停|Esc: Pause
P2P 联机|P2P multiplayer
R：复位|R: Reset kart
Shift / K：漂移喷火|Shift / K: Drift and boost
W/A/S/D 或 方向键：驾驶|W/A/S/D or arrow keys: Drive
空格 / J：使用道具（长按拖尾）|Space / J: Use item (hold to trail)
iPhone 上的 Safari 浏览器不支持网页内直接隐藏地址栏，将本游戏添加到主屏幕后即可获得无地址栏的真全屏体验：|Add this game to your iPhone Home Screen to play full screen without Safari’s address bar.
s — 撞击对手转移！|s · Bump a rival to pass it on!
拖动展示台可旋转视角|Drag to rotate the 3D preview
重新开始|Restart
继续比赛|Resume race
上一位|Previous driver
下一位|Next driver
追踪道具逼近|Homing shell approaching
雷电乌云倒计时|Thundercloud countdown
全屏|Full screen
点击准备|Ready up
结束比赛|End race
一段|Sector 1
二段|Sector 2
三段|Sector 3
中画质（均衡）|Medium (balanced)
主音量|Master volume
乐乐|Lele
乐乐卡丁车|Lele’s Kart
低画质（流畅省电）|Low (power saving)
保存|Save
保存并关闭|Save and close
全部静音|Mute all
关闭|Close
再来一局!|Race again!
再来一局|Race again
再玩一次|Race again
冰川赛道|Glacier Circuit
准备好了!|Ready!
分享|Share
分享影子车|Share ghost
创建联机房间|Create a multiplayer room
加入好友房间|Join a friend’s room
加速|Boost
加速蘑菇|Boost mushroom
单场|Single race
单机杯赛|Single-player cup
参考走线|Racing line
反光|Metallic finish
反向赛道|Reverse course
取消|Cancel
向下滑动菜单，选择|Scroll down and choose
命中|Hits
回到房间|Return to room
困难|Hard
圈|Lap
圈数|Laps
圈速|Lap time
复制分享链接|Copy invite link
复制房间码|Copy room code
大小|Size
大师|Expert
小喷|Mini-turbos
小地图与时速表大小|Minimap and speedometer size
小地图与时速表透明度|Minimap and speedometer opacity
尾焰|Exhaust flame
屏幕触控按键|On-screen touch controls
左手镜像|Left-handed layout
幸运星无敌|Star invincibility
应用|Apply
座驾混搭 (64种)|Mix and match karts (64)
彩虹星|Rainbow star
快发车!|Start the race!
急弯方向提示|Sharp turn alerts
恢复|Reset
恢复默认|Restore defaults
我的昵称|My nickname
我知道了|Got it
房间码|Room code
手动漂移 · 按住漂移并转向，松手小喷|Manual drift · Hold while steering, then release to boost
手动漂移（进阶）|Manual drift (advanced)
拖动按键调整位置 · 选中后调节大小与透明度|Drag buttons to move them. Select one to resize it or adjust its opacity.
按钮（方框带向上箭头图标）|button (the square with an upward arrow)
换张图!|Change track!
摩尔卡丁车 Web 版 — Mole Kart|Mole Kart Web
方向相反！请掉头|Wrong way! Turn around
方案|Layout
显示实时帧率|Show frame rate
普通|Normal
最高 km/h|Top km/h
杯赛|Cup
极速|Top speed
查看分圈统计|View lap breakdown
查看操作示意图|View control diagrams
模式|Mode
正在进入赛道...|Loading course…
比赛赛道|Course
涂装工坊|Paint shop
添加|Add
添加到主屏幕|Add to Home Screen
渲染画质档位|Graphics quality
游戏暂停|Paused
游戏设置|Settings
漂移|Drift
漂移操控模式|Drift controls
漂移蓄力|Drift charge
点击 Safari 工具栏中的|In the Safari toolbar, tap
点击右上角|In the upper-right corner, tap
点击或拖动按键|Tap or drag a button
由你的浏览器担任房主，生成 6 位房间码并邀请最多 9 位好友同场竞速。|Host a room in your browser and invite up to nine friends with a six-character code.
疯狂道具|Frenzy items
白银杯 · 3 场|Silver Cup · 3 races
离开房间|Leave room
秒|sec
稳健抓地|Stable grip
空余车位自动由 AI 补满|Fill empty slots with AI
参赛车位|Racing slots
观赛席 · 有空位时可加入下一场|Spectating · Join the next race when a slot opens
等待好友准备...|Waiting for players…
简单|Easy
红龟壳|Red shell
练习道具|Practice item
经典3D竞速 · 全角色全座驾混搭 · 在线P2P联机|Classic 3D racing · Mix drivers and karts · Online multiplayer
经典惯性|Classic handling
绿龟壳|Green shell
背景音乐音量|Music volume
自动漂移 · 持续打方向即可起漂|Automatic drift · Hold steering to start a drift
自动漂移（新手友好）|Automatic drift (beginner)
自由练习|Free practice
补充道具 (V)|Restock item (V)
观战中 · --|Spectating · --
计时赛|Time trial
请将手机横置以开始摩尔卡丁车竞速|Rotate your phone to landscape to race
请横屏游玩|Play in landscape
跳过|Skip
车身|Body
轮毂|Wheels
输入好友发来的 6 位字母数字房间码，或直接打开分享链接自动加入。|Enter a friend’s six-character room code or open their invite link.
返回主页|Back to menu
进入房间|Join room
选择车手与座驾|Choose driver and kart
选赛道|Choose track
透明|Opacity
道具赛|Item race
配色代码|Paint code
重力倾斜转向|Tilt steering
重量|Weight
钻头|Drill
键盘键位设置|Keyboard bindings
镜像赛道|Mirror course
随机天气|Random weather
青铜杯 · 3 场|Bronze Cup · 3 races
音效音量|Sound effects volume
香蕉|Banana
驾驶手感|Handling
高滑移飘逸|High slip
高画质（全特效）|High (all effects)
黄金杯 · 4 场|Gold Cup · 4 races
默认|Default
，之后从桌面图标打开游戏即可全屏横屏畅玩|, then launch it from the Home Screen for full-screen landscape play
在线联机大厅|Multiplayer lobby
按键布局|Button layout
自定义触控按键布局|Custom touch layout
随机|Random
随机赛道|Random track
已有车手冲线 · 倒计时|A driver has finished · Time remaining
开始比赛|Start race
更换赛道|Change track
下一场杯赛|Next cup race
全赛道纪录榜|All track records
纪录榜|Records
赛道纪录榜|Track records
个人生涯|Career
个人生涯统计|Career stats
iPhone Safari 真全屏指引|iPhone full-screen guide
创建房间|Create room
WebRTC 连接通道状态|WebRTC connection status
上一辆座驾|Previous kart
下一辆座驾|Next kart
下一步：选择赛道|Next: Choose track
主菜单|Main menu
人物选择|Driver selection
使用道具|Use item
赛段与碰撞|Track sections and collision
赛段|Section
传送|Jump to section
碰撞视图|Collision view
路面|Road
墙与护栏|Walls and rails
起跳区|Takeoff zone
落地区|Landing zone
起点|Start
计时分段|Timing split
弯道|Corner
起跳前|Jump approach
金属圈|Rim
图标|Icon
高对比|High contrast
使用道具（上滑前抛，下滑后丢）|Use item (swipe up to throw forward or down to drop)
切换全屏|Toggle full screen
刷新个人最佳纪录|New personal record
前三名领奖台|Top-three podium
右转|Turn right
左转|Turn left
在线联机对战|Online multiplayer
完成比赛|Race complete
未完成|Did not finish
座驾性能参数|Kart performance
手动漂移的触控与倾斜操作图|Manual drift: touch and tilt controls
自动漂移的倾斜与触控操作图|Automatic drift: tilt and touch controls
换条赛道|Change track
摩尔卡丁车|Mole Kart
方向相反|Wrong way
时间|Time
暂停|Pause
暂停游戏|Pause race
漂移与减速|Drift and brake
竞速赛|Race
联机延迟|Network latency
联网对战|Online multiplayer
计时挑战赛|Time trial
设置|Settings
赛道复位|Reset kart
赛道选择|Track selection
赛道预览|Track preview
车手属性卡|Driver stats card
输入车手昵称|Enter nickname
返回主菜单|Back to main menu
返回人物选择|Back to drivers
选择座驾|Choose kart
选择我的座驾|Choose my kart
选择赛道|Choose track
道具竞速赛|Item race
尚无纪录|No record
尚无个人纪录|No personal record
极地冰川|Polar Glacier
北极冰川|Polar Glacier
烈焰火山|Blazing Volcano
熔岩火山|Blazing Volcano
天空遗迹|Sky Ruins
奇幻蘑菇|Mushroom Wonderland
摩尔牧场|Mole Farm
弗雷基港|Freki Port
枫叶山道|Maple Pass
红叶林道|Maple Pass
摩尔庄园|Mole Manor
遗忘工厂|Forgotten Factory
每日挑战|Daily challenge
成就|Achievements
干净利落|Clean Race
香蕉盾牌|Banana Shield
空中高手|Aerial Ace
全赛道金牌|All Gold
单场零撞墙完赛|Finish without touching a wall
用尾挂香蕉挡下红龟壳|Block a red shell with a trailing banana
单场完成 5 次跳台特技|Land five jump tricks in one race
九张赛道全部达到金牌用时|Earn gold times on all nine tracks
完成 3 场比赛|Finish three races
累计 12 次漂移小喷|Trigger 12 drift boosts
完成 6 次跳台特技|Land six jump tricks
两次进入前三名|Place in the top three twice
青铜杯|Bronze Cup
白银杯|Silver Cup
黄金杯|Gold Cup
积分杯赛|Points Cup
涂装已保存|Paint saved
已恢复原配色|Original paint restored
配色代码无效|Invalid paint code
影子车挑战链接已复制。|Ghost challenge link copied.
此影子车链接无效或版本不兼容。|This ghost link is invalid or incompatible.
无法生成影子车链接。|Could not generate the ghost link.
影子车挑战链接|Ghost challenge link
赛车自动起步。按住漂移并转向，蓄力后松手小喷。|The kart starts automatically. Hold drift while steering, then release to boost.
按油门起步。转向时按住漂移键，蓄力后松手小喷。|Accelerate to start. Hold drift while steering, then release to boost.
退出联机房间|Leave multiplayer room
金牌|Gold
银牌|Silver
铜牌|Bronze
未达标|Unranked
练习|Practice
最后一圈 FINAL LAP!|FINAL LAP!
摩尔海湾|Mole Bay
阳光牧场|Sunshine Ranch
蘑菇森林|Mushroom Forest
云端仙境|Cloud Kingdom
神秘古堡|Mystery Castle
机械工厂|Machine Factory
么么|Momo
库拉|Kula
菩提|Bodhi
丫丽|Yali
弗雷德|Fred
小毛毛头|Little Fluff
么么公主号|Momo’s Princess Kart
RK幽灵车|RK’s Phantom
库拉重装车|Kula’s Heavy Kart
菩提大师号|Bodhi’s Master Kart
丫丽甜心号|Yali’s Sweetheart
大白熊号|Polar Bear Kart
毛毛头飞车|Fluff’s Flyer
换条赛道|Change track
游戏设置|Settings
赛道选择|Track selection
人物选择|Driver selection
主菜单|Main menu
设置自动漂移时，持续打方向即可起漂。|In automatic mode, hold steering to start a drift.
摩尔卡丁车 1|Mole Kart 1
摩尔卡丁车 2|Mole Kart 2
1代经典车|MK1 Karts
2代进化车|MK2 Evo Karts
2代改装配件 (5槽位)|MK2 Accessories (5 Slots)
1代奖章巡回|MK1 Medal Tour
2代进化剧情|MK2 Evo Story
进化剧情与挑战|Story & Challenges
默认游戏版本|Default edition
1代|MK1
2代|MK2
自定义|Custom
本地纪录|Local records
在线排行榜|Online leaderboard
今日|Daily
本周|Weekly
总榜|All-time
刷新|Refresh
挑战影子车|Challenge ghost
上传至在线榜|Upload to leaderboard
已上传在线榜|Uploaded
正在上传...|Uploading...
下载中...|Downloading...
客户端上报|Client-reported
已验证|Verified
旧版布局|Legacy layout
挑战旧版影子|Challenge legacy ghost
影子已过期|Ghost expired
无影子车|No ghost
仅上传成绩（无影子）|Upload time only (no ghost)
重试上传|Retry upload
重试仅上传成绩|Retry time-only upload
车手|Driver
车辆与改装|Kart & Mods
车位|Racers
规则与赛道|Rules & Track
我的车库|My Garage
比赛规则|Race Rules
快捷消息|Quick Chat
`.trim().split('\n').map(line => line.split('|')));

const orderedLabels = Object.keys(labels).sort((a, b) => b.length - a.length);

export function translate(text: string): string {
  const clean = text.trim();
  if (labels[clean]) return text.replace(clean, labels[clean]);
  if (!/[㐀-鿿]/.test(clean)) return text;

  const phrases: [RegExp, string][] = [
    [/正在加载赛道：/g, 'Loading track: '], [/第 (\d+) 圈/g, 'Lap $1'],
    [/第 (\d+) \/ (\d+) 场/g, 'Race $1 / $2'], [/(\d+) 场杯赛/g, '$1-race cup'],
    [/(\d+)\s*圈/g, '$1 laps'], [/(\d+)\s*人/g, '$1 players'], [/(\d+)\s*次/g, '$1'], [/(\d+)\s*米/g, '$1 m'],
    [/(\d+)\s*分/g, '$1 pts'], [/方案 (\d+)/g, 'Layout $1'],
    [/个人最佳/g, 'Personal best'], [/最佳 /g, 'Best '], [/好友影子车/g, 'Friend’s ghost'],
    [/漂移角/g, 'Drift angle'], [/滑行 /g, 'Slide '], [/连段 /g, 'Combo '],
    [/\(你\)/g, '(You)'], [/已解锁 /g, 'Unlocked '], [/\(反向\)/g, '(Reverse)'], [/\(镜像\)/g, '(Mirror)'],
    [/已退出联机房间/g, 'Left multiplayer room'], [/加载中/g, 'Loading'],
    [/房主/g, 'Host'], [/观战中/g, 'Spectating'], [/玩家/g, 'Player'],
    [/累计完赛/g, 'Finishes'], [/总场次/g, 'Races'], [/胜场/g, 'Wins'], [/登台/g, 'Podiums'],
  ];
  let output = text;
  for (const [pattern, replacement] of phrases) output = output.replace(pattern, replacement);
  for (const key of orderedLabels) {
    if (key.length >= 2 && output.includes(key)) output = output.replaceAll(key, labels[key]);
  }
  return output;
}

const attributes = ['aria-label', 'alt', 'title', 'placeholder', 'src'];
interface SavedValue { original: string; last: string }

export class Localization {
  private language: Language = 'zh-CN';
  private started = false;
  private observing = false;
  private readonly content = new WeakMap<Node, SavedValue>();
  private readonly attributes = new WeakMap<Element, Map<string, SavedValue>>();
  private readonly observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData' || record.type === 'attributes') this.scan(record.target, false);
      else for (const node of record.addedNodes) this.scan(node);
    }
  });

  start(language: Language): void {
    this.started = true;
    this.apply(language);
  }

  private ensureObserving(): void {
    if (!this.started || this.observing) return;
    this.observing = true;
    this.observer.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes,
    });
  }

  private stopObserving(): void {
    if (!this.observing) return;
    this.observing = false;
    this.observer.disconnect();
  }

  apply(language: Language): void {
    const previous = this.language;
    this.language = language;
    document.documentElement.lang = language;
    if (language === 'zh-CN') {
      this.stopObserving();
      if (previous !== 'zh-CN') this.scan(document.body);
    } else {
      this.scan(document.body);
      this.ensureObserving();
    }
    document.title = language === 'en' ? 'Mole Kart Web' : '摩尔卡丁车 Web 版 — Mole Kart';
  }

  private value(current: string, previous: SavedValue | undefined, attribute?: string): SavedValue {
    const original = current === previous?.last ? previous.original : current;
    let last = original;
    if (this.language === 'en') {
      last = attribute === 'src' ? original.replace(/ui_rank_zh-hans_/g, 'ui_rank_en_') : translate(original);
    }
    return { original, last };
  }

  private scan(node: Node, deep = true): void {
    if (node instanceof Text) {
      if (node.parentElement?.closest('script,style,[data-no-translate]')) return;
      const current = node.data;
      if (!current.trim()) return;
      const saved = this.value(current, this.content.get(node));
      if (current === saved.last && saved.original === saved.last) return;
      this.content.set(node, saved);
      if (node.data !== saved.last) node.data = saved.last;
      return;
    }
    if (!(node instanceof Element) || node.closest('script,style,[data-no-translate]')) return;
    let saved = this.attributes.get(node);
    for (const name of attributes) {
      const current = node.getAttribute(name);
      if (current === null) continue;
      const value = this.value(current, saved?.get(name), name);
      if (current === value.last && value.original === value.last) continue;
      if (!saved) {
        saved = new Map<string, SavedValue>();
        this.attributes.set(node, saved);
      }
      saved.set(name, value);
      if (current !== value.last) node.setAttribute(name, value.last);
    }
    if (deep) for (const child of node.childNodes) this.scan(child);
  }
}
/*! nk-origin:NyxKy */
