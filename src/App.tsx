import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { exportUserToken, importUserToken, loadUserProfile, loginOrRegister, logoutUser, saveAuthProfile, type UserProfile } from './core/auth';
import { getRankForXp, getRankTitle, loadProgression, mergeProgressionState, PLAYER_COLORS, recordSpectateMatch, THEMES, type AchievementDef, type ProgressionState, type ProgressionUpdateResult } from './core/progression';
import { decodeChallengeHash, type CustomChallengeConfig } from './core/challenge';
import { parseRoomHash } from './core/p2pRoom';
import { decodeShareReplayHash, reconstructShareReplaySnapshots, type ShareReplayPayload } from './core/replay';
import type { SpireTopology } from './core/roguelike';
import type { TurnSnapshot } from './core/types';
import { soundEngine } from './utils/sound';
import { useI18n } from './utils/i18n';
import { loginAccount, registerAccount, restoreCloudProfile, saveCloudProfile } from './utils/workerApi';
import { AchievementToast } from './components/AchievementToast';
import { ArenaView } from './components/ArenaView';
import { ChallengeView } from './components/ChallengeView';
import { CoopView } from './components/CoopView';
import { FriendRoomView } from './components/FriendRoomView';
import { Modal } from './components/Modal';
import { OnboardingModal } from './components/OnboardingModal';
import { PlayView } from './components/PlayView';
import { ProgressionModal } from './components/ProgressionModal';
import { Replay } from './components/Replay';
import { RoguelikeView } from './components/RoguelikeView';
import { SpectateView } from './components/SpectateView';
import { TitleScreen } from './components/TitleScreen';
import type { SpectateConfig } from './components/gameSetup';

const WorkshopView = lazy(async () => {
  try {
    const module = await import('./components/WorkshopView');
    try { sessionStorage.removeItem('pw_chunk_reloaded'); } catch { /* ignore */ }
    return { default: module.WorkshopView };
  } catch (err) {
    try {
      if (!sessionStorage.getItem('pw_chunk_reloaded')) {
        sessionStorage.setItem('pw_chunk_reloaded', '1');
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
    throw err;
  }
});

const tabs = [
  // Group 1: Core Play
  { id: 'play', icon: '◈', title: '人机对战', label: 'PLAYER VS AI', detail: '集结舰队、占领星球，在有限回合内扩张你的星际势力。' },
  { id: 'roguelike', icon: '⚔️', title: '星海肉鸽', label: 'ROGUELIKE SPIRE', detail: '三十五层星海爬塔（7 幕 + 无限 NG+）与每日种子挑战，32 件可升级遗物与动态法则博弈。' },
  { id: 'coop', icon: '🤝', title: '2v2 合作', label: '2V2 CO-OP', detail: '与友军 AI 组成蓝方同盟，在四方对称星图上协同对抗红方双将。' },
  // Group 2: Scripts & Arena
  { id: 'workshop', icon: '🛠️', title: '脚本工坊', label: 'SCRIPT WORKSHOP', detail: '调试可视化策略或编写无上限 JS 脚本，本地实时试跑并发布至云端。' },
  { id: 'star-arena', icon: '🏟️', title: '星海竞技场', label: 'STAR ARENA', detail: '一键匹配全服玩家与 AI Agent 实时对战，随时支持人工干预。' },
  { id: 'friend-room', icon: '🔗', title: '好友房间', titleEn: 'Friend Room', label: 'FRIEND ROOM', detail: '创建 6 位房间码，通过 WebRTC 与好友锁步 1v1。' },
  { id: 'challenge', icon: '🎯', title: '自定义挑战', titleEn: 'Custom Challenge', label: 'CHALLENGE', detail: '编辑挑战并分享 #challenge= 链接，打开即开战。' },
  { id: 'arena', icon: '▦', title: 'AI 评测室', label: 'AI BENCHMARK', detail: '在浏览器中运行循环赛，比较各位 AI 指挥官的 Elo 和对阵胜率。' },
  { id: 'spectate', icon: '◎', title: '赛博斗蛐蛐', label: 'AI VS AI', detail: '让两位 AI 指挥官实时同场较量，随时支持蓝方人工介入。' },
  // Group 3: Rankings & Profile
  { id: 'leaderboard', icon: '🏆', title: '战力榜', titleEn: 'Leaderboards', label: 'LEADERBOARDS', detail: '全服 Top 100 PVE 速通榜、爬塔天梯榜与 PVP 脚本排位榜。' },
  { id: 'profile', icon: '🎖️', title: '档案与皮肤', titleEn: 'Profile & Skins', label: 'PROFILE & SKINS', detail: '查看军衔经验、30 项成就与星球/舰队/星域外观皮肤。' },
] as const;
type Tab = typeof tabs[number]['id'];

const NAV_GROUPS = [
  { id: 'quick', icon: '🚀', labelZh: '快速对战', labelEn: 'Quick Play', tabs: ['play', 'coop'] as readonly Tab[] },
  { id: 'roguelike', icon: '⚔️', labelZh: '星海肉鸽', labelEn: 'Cosmic Spire', tabs: ['roguelike'] as readonly Tab[] },
  { id: 'arena-hub', icon: '🏟️', labelZh: '竞技场', labelEn: 'Arena', tabs: ['star-arena', 'friend-room', 'challenge', 'spectate'] as readonly Tab[] },
  { id: 'ranks', icon: '🏆', labelZh: '榜单与档案', labelEn: 'Ranks & Profile', tabs: ['leaderboard', 'profile'] as readonly Tab[] },
  { id: 'lab', icon: '🧪', labelZh: '极客工坊', labelEn: 'Geek Lab', tabs: ['workshop', 'arena'] as readonly Tab[] },
] as const;

const shortUid = (userId: string) => `#${userId.replace(/^usr_/, '').slice(0, 6)}`;
const ONBOARDED_KEY = 'pw_onboarded_v1';
const skipsTitle = (hash: string) =>
  hash.startsWith('#replay=') || hash.startsWith('#challenge=') || hash.startsWith('#room=');

const CHANGELOG_ENTRIES = [
  {
    version: 'v2.1.0',
    date: '2026-12-19',
    titleZh: '真 3D 坐标与空战截击 · Fresnel 大气光晕 · 120Hz 丝滑 3D · 2v2/竞技场修复',
    titleEn: 'True 3D XYZ & Fleet Interception · Fresnel Shaders · 120Hz Smooth 3D · Coop/Arena Fixes',
    itemsZh: [
      '真 3D (x, y, z) 坐标：引擎距离升级为三维欧氏距离（兼容旧 2D），地图生成支持对称高程，爬塔 F24/28/34/35 与自定义/挑战模式均可开启。',
      '同航线迎面空战截击（fleetIntercept）：双方在相反航线半空相逢互毁兵力并触发爆炸冲击波 VFX；solChampion / deepseekBlitz 支持主动迎面拦截。',
      '3D 视觉与手感全面升级：真实 dt 修复 120Hz 飞船卡帧 + 落地补帧，右键拖空白处旋转 + 新增「🔄 旋转」按钮，Fresnel 大气边缘光 Shader、512×256 凹凸与动态云层贴图、飞船离子尾焰。',
      '修复星海竞技场渲染两张图（移除重复 PlayView），2v2 合作升级为全屏悬浮 HUD + 可折叠战况抽屉（消除右侧文字裁切）。',
    ],
    itemsEn: [
      'True 3D (x, y, z) coordinates: 3D Euclidean planetDistance (2D backward-compatible), symmetric assign3DElevation, enabled on Spire F24/28/34/35 and toggleable in Quick Play & Challenges.',
      'Head-on lane fleet interception (fleetIntercept): opposing fleets collide mid-lane with shockwave VFX; solChampion & deepseekBlitz upgraded with counter-intercept logic.',
      '3D art & smoothness overhaul: real performance.now() dt fixes 120Hz fleet stutter + final-hop glide, right-drag orbit + explicit Orbit toggle, Fresnel atmosphere shaders, 512×256 bump/cloud textures, and ion thruster trails.',
      'Fixed duplicate PlayView in Star Arena and upgraded 2v2 Co-op to fullscreen floating HUD with collapsible scoreboard drawer.',
    ],
  },
  {
    version: 'v2.0.0',
    date: '2026-12-19',
    titleZh: '全屏客户端游戏壳 · Three.js 3D 星海 · 自定义挑战 · WebRTC 好友房',
    titleEn: 'Fullscreen Game Shell · Three.js 3D Star Map · Custom Challenges · WebRTC Friend Room',
    itemsZh: [
      'Phase A 全屏游戏壳：移除网页页头/页脚文档流，默认进入 100vw×100vh 动态星海主菜单与 3 大入口按钮；局内采用 44px 悬浮顶栏、底部技能/出兵 dock 与默认折叠的战况抽屉。',
      'Phase B Three.js 3D 立体星海：独立 code-split 懒加载，支持 ~32° 战术俯视角、自转光照星球、抛物弧线舰队、黑洞吸积盘、超空间光束、战争迷雾与 2D/3D 一键切换。',
      'Phase C 社交与 UGC：新增 #challenge= 自定义残局编辑器/分享链接，以及基于 Cloudflare KV 信令 + WebRTC DataChannel 的 1v1 好友联机房（#room=）。',
    ],
    itemsEn: [
      'Phase A Fullscreen Shell: 100vw×100vh client viewport with live animated Title Screen, 3 primary CTAs, 44px floating HUD, bottom dock, and collapsible Tactical Feed drawer.',
      'Phase B Three.js 3D Star Map: code-split WebGL 3D renderer with ~32° tactical tilt, rotating lit planets, parabolic-arc fleets, black-hole accretion disk, hyperspace beams, fog shroud, and instant 3D/2D toggle.',
      'Phase C Social & UGC: #challenge= Custom Challenge Editor & shareable URLs, plus WebRTC P2P 1v1 Friend Rooms (#room=) backed by Cloudflare KV signaling.',
    ],
  },
  {
    version: 'v1.6.0',
    date: '2026-12-19',
    titleZh: '自定义挑战链接 · WebRTC 好友房间',
    titleEn: 'Custom Challenge Links · WebRTC Friend Rooms',
    itemsZh: [
      '新增自定义挑战编辑器：可配置星图、地形、30 个对手 Bot、敌方兵力与可选 Act VII 法则，并复制 #challenge= 分享链接，打开即进入实时对战。',
      '新增轻量 WebRTC 好友 1v1 房间：房主创建 6 位房间码，访客通过 #room= 链接加入，DataChannel 锁步结算回合。',
    ],
    itemsEn: [
      'Added a custom challenge editor with map, terrain, all 30 bots, enemy setup, optional Act VII laws, and a shareable #challenge= link that launches straight into a live battle.',
      'Added a lightweight WebRTC friend 1v1 room: hosts create a 6-character code, guests join via #room=, and turns resolve lockstep over a DataChannel.',
    ],
  },
  {
    version: 'v1.5.0',
    date: '2026-12-19',
    titleZh: '35层七幕爬塔 · 无限NG+ · 32件遗物/8流派 · A+B战争迷雾 · 全模式Live实时',
    titleEn: '35F 7-Act Spire · Infinite NG+ · 32 Relics / 8 Archetypes · A+B Fog · All-Live Modes',
    itemsZh: [
      '星海爬塔扩展至 35 层（7 幕）+ 无限 NG+ 轮回：新增 Act VI 宏大星域（36→52 星、双/三星夹击、120T 闪电战）与 Act VII 法则重构（赏金星 / 电磁静默限指令 / 过载停产 / 太阳耀斑 / 中立苏醒），全部通过 view.rules API 透明暴露，并新增「📖 玩法与 API 百科」弹窗。',
      '遗物构筑大升级（移除重叠的星尘天赋树）：扩充至 32 件 / 8 大流派（新增蜂群流、奇点流），三选一支持已有遗物直接升级 Lv.1→Lv.3 + 2/4 级流派羁绊 + 每次免费换一批 1 次。',
      'A+B 混合战争迷雾上线：全图暗幕柔边联合视野挖孔 + 随机不规则紫色干扰星云多边形（仅 2.6 格内近距侦察可见）。',
      '全模式统一默认 Live 实时推进：人机 / 2v2 / 爬塔 / 星海竞技场（匹配后自动开战）/ 赛博斗蛐蛐 / 工坊本地试跑全部支持实时演算与随时人工干预；工坊新增「极速模拟 + 热力图复盘」按钮与 340 点战术属性预算。',
      '全局默认回合上限提升至 500；彻底移除占点夺旗（koth）模式；顶部导航重排为三大分区（核心游玩 | 脚本与竞技 | 榜单与档案）并增加分组分隔线。',
    ],
    itemsEn: [
      'Expanded Cosmic Spire to 35 Floors (7 Acts) + Infinite NG+: Act VI Mega-Galaxy (36→52 planets, twin/triple cores, 120T blitz) & Act VII Lawbreaker Protocol (Bounty planets, EM Silence order cap, Ship Cap, Solar Flare, Neutral Awakening) all exposed transparently via view.rules, plus a new Rules & API Guide modal.',
      'Overhauled Roguelike Relics (removed overlapping Starlight Talent Tree): 32 relics across 8 archetypes (+Swarm & Singularity), upgradeable Lv.1→Lv.3 directly inside the 3-choice draft, 2/4pt synergies, and 1 free reroll per draft.',
      'Upgraded Fog of War to A+B hybrid: classic RTS dark shroud with organic united vision cutouts + random irregular jamming nebula polygons (2.6-unit close-range detection).',
      'Unified all modes to Live real-time interactive mode (Play, 2v2, Spire, 1-click Star Arena auto-start, Spectate live override, Workshop live test + dedicated instant heatmap replay button) and enforced a 340-point tactical attribute budget in Workshop.',
      'Raised default maxTurns to 500, removed King of the Hill (koth), and reorganized top navigation into 3 visual zones (Play | Scripts & Arena | Leaderboards & Profile).',
    ],
  },
  {
    version: 'v1.4.0',
    date: '2026-12-18',
    titleZh: '压倒性提前判胜 · 星尘天赋树 · 占点夺旗模式 · 爬塔天梯榜',
    titleEn: 'Mercy Rule · Starlight Talent Tree · King of the Hill · Spire Ladder',
    itemsZh: [
      '星海爬塔新增「星尘天赋树」（经济 / 战术 / 航道 3 系 9 节点，支持 100% 返还重置与零天赋纯净挑战）与 5 回合「压倒性提前判胜」机制。',
      '人机对战与赛博斗蛐蛐新增「占点夺旗（King of the Hill）」模式：争夺中央 0 产信标星，每回合 +1 占领分，先达 60 分或回合上限分高者获胜。',
      '战力榜升级为三榜切换（PVE 速通榜 / 爬塔天梯榜 / PVP 脚本榜），爬塔通关自动上榜并支持历史最高层数回填。',
      '2v2 合作新增蓝方 1 号位脚本选择器，人机/爬塔/2v2 全部支持「玩家手动指令优先 + AI 协同补位」。',
      '重平衡指挥官技能能耗与冷却，限制仅加载个人脚本并去重，修复遗物悬浮提示、Act IV→V 推进、T1–T9 Elo 定标与高产词缀僵局问题。',
    ],
    itemsEn: [
      'Added 3-branch × 9-node Starlight Talent Tree (100% refund reset + 0-talent Pure Mode), relic rerolls, and 5-turn crushing Mercy Rule in Roguelike Spire.',
      'Added King of the Hill (koth) mode in PvE & AI Spectate: hold the central 0-growth beacon planet (+1 pt/turn, first to 60 pts wins).',
      'Upgraded Leaderboards to 3 tabs (PVE Speedrun / Spire Ladder / PVP Arena) with auto-submission on Spire clear and legacy floor backfill.',
      'Added Blue Pilot script selector in 2v2 Co-op and player-priority co-pilot order merging across Play, Spire, and 2v2.',
      'Rebalanced Commander skills, restricted script selectors to own scripts with deduplication, fixed relic hover tooltips, Act IV→V progression, T1–T9 Elo calibration, and growth-1.5 endgame stalls.',
    ],
  },
  {
    version: 'v1.3.0',
    date: '2026-12-18',
    titleZh: '竞技场赛季地形 · 思考热力图 · 战报分享 · 迷雾情报',
    titleEn: 'Arena Seasonal Terrain · Decision Heatmap · Replay Sharing · Fog Intel',
    itemsZh: [
      '星海竞技场支持每周自动轮换赛季地形（经典 / 陨石带 / 黑洞 / 战争迷雾），人机与斗蛐蛐模式同步新增「战争迷雾」地形。',
      '脚本工坊与竞技场回放新增「🔥 思考热力图」开关，直观可视化每回合 AI 选点兵力分布。',
      '回放工具栏新增「🔗 复制战报链接（#replay=）」与「📥 导出录像 JSON」，打开分享链接即可直接弹窗复盘。',
      '战争迷雾对局新增实时「FOG INTEL」情报辅助条，监测雷达覆盖数、敌方产能与疑似迷雾出兵预警。',
    ],
    itemsEn: [
      'Added weekly rotating seasonal terrain (Classic / Asteroid Belt / Black Hole / Fog of War) in Star Arena, plus Fog of War terrain in PvE & AI Spectate.',
      'Added toggleable Decision Heatmap (🔥) in Workshop & Arena replays to visualize per-turn target allocation.',
      'Added one-click Share Link (#replay=...) and Export JSON buttons to Replay, with automatic shared-replay modal playback.',
      'Added live FOG INTEL strip in Fog of War battles tracking radar coverage, enemy growth, and suspected hidden launches.',
    ],
  },
  {
    version: 'v1.2.0',
    date: '2026-12-18',
    titleZh: '星海爬塔 Act V（视界迷雾）· 25 层算法考题 · 游戏化 HUD',
    titleEn: 'Spire Act V (Horizon Fog) · 25-Floor Algo Tags · Game HUD',
    itemsZh: [
      '新增第五幕「视界迷雾」（F21–F25）：实装战争迷雾（雷达半径 9）、单跳航程上限（稀疏图多跳接力）与动态漂移天体（风暴每 10 回合公转、虫洞每 20 回合重连）。',
      '全部 25 层爬塔新增算法考题标签（Voronoi、0-1 背包、Floyd-Warshall、图割点、不完全信息推理等）。',
      '将「档案与皮肤」与「战力榜」拆分为独立顶级 Tab，升级深空战术网格与指挥官 HUD 视觉。',
      '修复黑洞/超航程 Infinity 距离导致的未来模拟死循环，以及 QuickJS 沙箱 view.distance 矩阵同步问题。',
    ],
    itemsEn: [
      'Added Act V: Horizon Fog (Floors 21–25) with Fog of War (R=9), Bounded Fuel Range relays, and Dynamic Graph hazards (10T orbiting storm, 20T shifting wormholes).',
      'Added per-floor Algorithmic Exam tags across all 25 Spire stages.',
      'Split Profile & Skins and Leaderboards into dedicated top-level tabs with an upgraded Sci-Fi Command HUD.',
      'Fixed Infinity horizon loop in future.ts and QuickJS view.distance topology matrix sync in isolatedBot.ts.',
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-12-17',
    titleZh: '星域地形模式 · 独立脚本工坊 · 7 套星球与舰队皮肤',
    titleEn: 'Sector Terrain Modes · Dedicated Workshop · 7 Planet & Fleet Skins',
    itemsZh: [
      '人机与观战模式新增「经典 / 陨石带 / 黑洞」星域地形选择，爬塔 Act III–IV 接入陨石带、超空间航道与黑洞禁飞区。',
      '将「脚本工坊」与「星海竞技场」拆分为独立 Tab，新增 7 款星球皮肤、7 款舰队皮肤与 5 套星域背景。',
    ],
    itemsEn: [
      'Added Classic / Asteroid Belt / Black Hole terrain modes in PvE & Spectate, plus Act III–IV topology hazards in Cosmic Spire.',
      'Separated Script Workshop and Star Arena tabs, and expanded to 7 planet skins, 7 fleet skins, and 5 cosmic backdrops.',
    ],
  },
  {
    version: 'v1.0.0',
    date: '2026-12-16',
    titleZh: 'Planet Wars Reborn 正式上线',
    titleEn: 'Initial Release of Planet Wars Reborn',
    itemsZh: [
      '基于 TypeScript + PixiJS v8 WebGL2 重构 2010 Google AI Challenge: Planet Wars。',
      '内置 30 个分级 AI（Lv.1–Lv.9）、20 张对称星图、2v2 合作、QuickJS WASM 沙箱与 Cloudflare Workers 云端天梯。',
    ],
    itemsEn: [
      'Clean-room TypeScript + PixiJS v8 WebGL2 remake of the 2010 Google AI Challenge: Planet Wars.',
      'Includes 30 calibrated AI opponents (Lv.1–Lv.9), 20 symmetric maps, 2v2 Co-op, QuickJS WASM sandbox, and Cloudflare Workers ladder.',
    ],
  },
] as const;

export default function App() {
  const { lang, toggleLang, t } = useI18n();
  useEffect(() => {
    document.title = lang === 'en'
      ? 'Planet Wars Reborn — 2010 Google AI Challenge Remake'
      : 'Planet Wars Reborn — 2010 Google AI Challenge 重构版';
  }, [lang]);
  const [tab, setTab] = useState<Tab>(() => {
    const hash = window.location.hash;
    if (hash.startsWith('#challenge=')) return 'challenge';
    if (hash.startsWith('#room=')) return 'friend-room';
    return 'play';
  });
  const [showTitle, setShowTitle] = useState(() => !skipsTitle(window.location.hash));
  const [challengeLaunch, setChallengeLaunch] = useState<CustomChallengeConfig | null>(() =>
    window.location.hash.startsWith('#challenge=') ? decodeChallengeHash(window.location.hash) : null
  );
  const [roomLaunch, setRoomLaunch] = useState<string | null>(() => parseRoomHash(window.location.hash));
  const [launchNonce, setLaunchNonce] = useState(0);
  const [modal, setModal] = useState<'login' | 'rules' | 'onboarding' | 'changelog' | null>(null);
  const [tutorialActive, setTutorialActive] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(ONBOARDED_KEY);
    } catch {
      return false;
    }
  });
  const [user, setUser] = useState(loadUserProfile);
  const [nickname, setNickname] = useState('');
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [progress, setProgress] = useState(loadProgression);
  const [toasts, setToasts] = useState<AchievementDef[]>([]);
  const [spectate, setSpectate] = useState<SpectateConfig>();
  const [syncStatus, setSyncStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [credFallback, setCredFallback] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [authMode, setAuthMode] = useState<'guest' | 'account-login' | 'account-register'>('guest');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authNickname, setAuthNickname] = useState('');
  const [sharedReplay, setSharedReplay] = useState<{
    payload: ShareReplayPayload;
    snapshots: TurnSnapshot[];
    topology?: SpireTopology;
  } | null>(null);
  const lastCloudSyncRef = useRef(0);

  useEffect(() => {
    const loadFromHash = (fromEvent: boolean) => {
      const hash = window.location.hash;
      if (skipsTitle(hash)) setShowTitle(false);
      if (hash.startsWith('#challenge=')) {
        setShowTitle(false);
        setTab('challenge');
        setChallengeLaunch(decodeChallengeHash(hash));
        if (fromEvent) setLaunchNonce((n) => n + 1);
      } else if (hash.startsWith('#room=')) {
        setShowTitle(false);
        setTab('friend-room');
        setRoomLaunch(parseRoomHash(hash));
        if (fromEvent) setLaunchNonce((n) => n + 1);
      }
      const payload = decodeShareReplayHash(hash);
      if (!payload) return;
      const reconstructed = reconstructShareReplaySnapshots(payload);
      setSharedReplay({ payload, ...reconstructed });
    };
    loadFromHash(false);
    const onHash = () => loadFromHash(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const dismiss = useCallback(() => setToasts(queue => queue.slice(1)), []);
  const syncCloudSilent = useCallback((profile: UserProfile | null, nextState: ProgressionState) => {
    if (!profile) return;
    const now = Date.now();
    if (now - lastCloudSyncRef.current < 5000) return;
    lastCloudSyncRef.current = now;
    void saveCloudProfile(profile, nextState).catch(() => {});
  }, []);
  const onProgress = useCallback((result: ProgressionUpdateResult) => {
    const nextUser = loadUserProfile();
    setProgress(result.state);
    setUser(nextUser);
    syncCloudSilent(nextUser, result.state);
    if (result.newlyUnlocked.length) setToasts(queue => [...queue, ...result.newlyUnlocked]);
  }, [syncCloudSilent]);
  const onEquip = useCallback((nextState: ProgressionState) => {
    setProgress(nextState);
    syncCloudSilent(user, nextState);
  }, [user, syncCloudSilent]);
  const tabText: Record<Tab, { title: string; detail: string }> = {
    play: {
      title: t('人机对战', 'Player vs AI'),
      detail: t('集结舰队、占领星球，在有限回合内扩张你的星际势力。', 'Rally fleets, capture planets, and expand your galactic empire within turn limits.'),
    },
    coop: {
      title: t('2v2 合作', '2v2 Co-op'),
      detail: t('与友军 AI 组成蓝方同盟，在四方对称星图上协同对抗红方双将。', 'Team up with an Ally AI on 4-fold symmetric maps against two Enemy AI commanders.'),
    },
    roguelike: {
      title: t('星海肉鸽', 'Roguelike Spire'),
      detail: t('三十五层星海爬塔（7 幕 + 无限 NG+）与每日种子挑战，32 件可升级遗物与动态法则博弈。', '35-floor Cosmic Spire (7 Acts + infinite NG+) & Daily Seed challenge with 32 upgradeable relics.'),
    },
    spectate: {
      title: t('赛博斗蛐蛐', 'AI vs AI Spectate'),
      detail: t('让两位 AI 指挥官同场较量，逐回合回放战术细节。', 'Pit two AI commanders against each other and inspect turn-by-turn tactical replays.'),
    },
    'friend-room': {
      title: t('好友房间', 'Friend Room'),
      detail: t('创建 6 位房间码，通过 WebRTC 与好友锁步 1v1。', 'Create a 6-character code and play lockstep 1v1 with a friend over WebRTC.'),
    },
    challenge: {
      title: t('自定义挑战', 'Custom Challenge'),
      detail: t('编辑挑战并分享 #challenge= 链接，打开即开战。', 'Build a challenge, share a #challenge= link, and open it to battle immediately.'),
    },
    workshop: {
      title: t('脚本工坊', 'Script Workshop'),
      detail: t('调试可视化策略或编写无上限 JS 脚本，本地试跑并发布至云端。', 'Tune visual tactics or write uncapped JS scripts, test locally, and publish to the cloud.'),
    },
    'star-arena': {
      title: t('星海竞技场', 'Star Arena'),
      detail: t('用你的策略脚本匹配全服玩家与 AI Agent，争夺 PvP Elo 排位。', 'Match your strategy script against players and AI Agents worldwide for PvP Elo.'),
    },
    arena: {
      title: t('AI 评测室', 'AI Benchmark'),
      detail: t('在浏览器中运行循环赛，比较各位 AI 指挥官的 Elo 和对阵胜率。', 'Run round-robin tournaments in browser to compare AI Elo ratings and win matrices.'),
    },
    profile: {
      title: t('档案与皮肤', 'Profile & Skins'),
      detail: t('查看军衔经验、30 项成就与星球/舰队/星域外观皮肤。', 'Inspect rank XP, 30 achievements, and planet/fleet/backdrop cosmetics.'),
    },
    leaderboard: {
      title: t('战力榜', 'Leaderboards'),
      detail: t('全服 Top 100 PVE 战力榜与 PVP 脚本 Elo 排位榜。', 'Global Top 100 PvE combat power and PvP script Elo leaderboards.'),
    },
  };
  const rank = getRankForXp(progress.xp);
  const playerColorDef = PLAYER_COLORS[progress.playerColorId] ?? PLAYER_COLORS.cyan;
  const cosmetics = {
    themeId: progress.equippedTheme,
    fleetSkinId: progress.equippedSkin,
    planetSkinId: progress.equippedPlanetSkin,
    playerColor: playerColorDef.num,
    backdropId: progress.backdropId,
  };
  const activeTheme = THEMES[progress.equippedTheme];
  const themeVars = {
    '--accent': activeTheme.accent,
    '--blue': playerColorDef.hex,
    '--red': activeTheme.p2Hex,
  } as CSSProperties;
  function login() {
    const profile = loadUserProfile() ?? user;
    setNickname(profile?.nickname ?? '');
    setAuthNickname(profile?.nickname ?? '');
    setAuthUsername('');
    setAuthPassword('');
    setAuthMode('guest');
    setSyncStatus(null);
    setCredFallback(null);
    setModal('login');
  }
  async function handleAccountLogin(ev: React.FormEvent) {
    ev.preventDefault();
    if (syncBusy) return;
    setSyncBusy(true);
    setSyncStatus(null);
    try {
      const res = await loginAccount(authUsername, authPassword);
      if (!res.ok || !res.userId || !res.token || !res.username) {
        setSyncStatus({ type: 'err', text: res.error ?? t('登录失败。', 'Login failed.') });
        return;
      }
      const saved = saveAuthProfile({
        userId: res.userId,
        nickname: res.nickname || res.username,
        token: res.token,
        username: res.username,
        createdAt: Date.now(),
      });
      setUser(saved);
      setNickname(saved.nickname);
      setAuthPassword('');
      if (res.progression) {
        const merged = mergeProgressionState(progress, res.progression);
        setProgress(merged);
        setSyncStatus({
          type: 'ok',
          text: t(`已登录 @${res.username} 并恢复云端存档！`, `Signed in as @${res.username} and restored cloud save!`),
        });
      } else {
        setSyncStatus({
          type: 'ok',
          text: t(`已登录 @${res.username}！`, `Signed in as @${res.username}!`),
        });
      }
    } finally {
      setSyncBusy(false);
    }
  }
  async function handleAccountRegister(ev: React.FormEvent) {
    ev.preventDefault();
    if (syncBusy) return;
    setSyncBusy(true);
    setSyncStatus(null);
    try {
      const isGuestUpgrade = Boolean(user && !user.username);
      const res = await registerAccount({
        username: authUsername,
        password: authPassword,
        nickname: authNickname.trim() || nickname.trim() || undefined,
        ...(isGuestUpgrade && user ? { userId: user.userId, token: user.token } : {}),
        progression: progress,
      });
      if (!res.ok || !res.userId || !res.token || !res.username) {
        setSyncStatus({ type: 'err', text: res.error ?? t('注册失败。', 'Registration failed.') });
        return;
      }
      const saved = saveAuthProfile({
        userId: res.userId,
        nickname: res.nickname || res.username,
        token: res.token,
        username: res.username,
        createdAt: Date.now(),
      });
      setUser(saved);
      setNickname(saved.nickname);
      setAuthPassword('');
      lastCloudSyncRef.current = Date.now();
      setSyncStatus({
        type: 'ok',
        text: t(`已注册并绑定 @${res.username}，当前进度已同步至云端！`, `Registered @${res.username} and synced your progress to the cloud!`),
      });
    } finally {
      setSyncBusy(false);
    }
  }
  async function handleSaveToCloud() {
    if (!user || syncBusy) return;
    setSyncBusy(true);
    setSyncStatus(null);
    try {
      const res = await saveCloudProfile(user, progress);
      if (res.ok) {
        lastCloudSyncRef.current = Date.now();
        setSyncStatus({ type: 'ok', text: t('已同步至云端存档。', 'Synced to cloud save.') });
      } else {
        setSyncStatus({ type: 'err', text: res.error ?? t('云端存档失败。', 'Cloud save failed.') });
      }
    } finally {
      setSyncBusy(false);
    }
  }
  async function handleCopyCredentials() {
    if (!user || syncBusy) return;
    setSyncBusy(true);
    setSyncStatus(null);
    setCredFallback(null);
    try {
      const saveRes = await saveCloudProfile(user, progress);
      if (saveRes.ok) {
        lastCloudSyncRef.current = Date.now();
      }
      const exported = exportUserToken(user);
      try {
        await navigator.clipboard.writeText(exported);
        setSyncStatus({
          type: 'ok',
          text: saveRes.ok
            ? t('已先同步云端，并复制身份凭证到剪贴板！', 'Synced to cloud and copied credentials to clipboard!')
            : t('已复制身份凭证到剪贴板（云端同步未完成，请留意网络）。', 'Copied credentials to clipboard (cloud sync skipped/failed).'),
        });
      } catch {
        setCredFallback(exported);
        setSyncStatus({
          type: 'ok',
          text: t('剪贴板受限，请手动复制下方身份凭证 JSON：', 'Clipboard unavailable. Please copy your credentials JSON below:'),
        });
      }
    } finally {
      setSyncBusy(false);
    }
  }
  async function handleImportCredentials() {
    if (syncBusy) return;
    const imported = importUserToken(importText.trim());
    if (!imported) {
      setSyncStatus({
        type: 'err',
        text: t('身份凭证 JSON 格式无效，请检查是否完整粘贴。', 'Invalid credentials JSON. Please check that the full JSON was pasted.'),
      });
      return;
    }
    setUser(imported);
    setNickname(imported.nickname);
    setSyncBusy(true);
    setSyncStatus(null);
    setCredFallback(null);
    try {
      const res = await restoreCloudProfile(imported);
      if (res.ok && res.progression) {
        const merged = mergeProgressionState(progress, res.progression);
        setProgress(merged);
        setImportText('');
        setSyncStatus({
          type: 'ok',
          text: t('身份已导入，并成功恢复与合并云端 XP、成就、皮肤与爬塔进度！', 'Credentials imported and cloud XP, achievements, skins & spire progress restored!'),
        });
      } else if (res.notFound) {
        setImportText('');
        setSyncStatus({
          type: 'ok',
          text: t('身份已导入！云端暂无该账号存档，已保留本地进度。', 'Credentials imported! No cloud save found yet; local progress kept.'),
        });
      } else {
        setSyncStatus({
          type: 'err',
          text: t(`身份已导入，但云端恢复失败：${res.error ?? '未知错误'}`, `Credentials imported, but cloud restore failed: ${res.error ?? 'Unknown error'}`),
        });
      }
    } finally {
      setSyncBusy(false);
    }
  }
  function activate(next: Tab) {
    setShowTitle(false);
    if (next === tab) {
      soundEngine.playClick();
      return;
    }
    setSpectate(undefined); setTab(next); soundEngine.playClick();
  }
  function openGuide() {
    setShowTitle(false);
    setSpectate(undefined);
    setTab('play');
    setTutorialActive(true);
    soundEngine.playClick();
  }
  function markOnboarded() {
    try {
      localStorage.setItem(ONBOARDED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }
  function closeOnboarding() {
    markOnboarded();
    setModal(null);
  }
  function startFromOnboarding(nextTab: 'play' | 'roguelike' | 'spectate') {
    markOnboarded();
    setModal(null);
    setShowTitle(false);
    setSpectate(undefined);
    setTab(nextTab);
    soundEngine.playClick();
  }
  const activeGroup = NAV_GROUPS.find(g => g.tabs.includes(tab)) ?? NAV_GROUPS[0];
  const toggleSfx = () => { soundEngine.setMuted(!muted); setMuted(!muted); if (muted) soundEngine.playClick(); };
  return <div className="app-root" style={themeVars}>
  {showTitle ? (
    <TitleScreen
      cosmetics={cosmetics}
      rankTitle={getRankTitle(rank, lang)}
      rankColor={rank.color}
      xp={progress.xp}
      muted={muted}
      nickname={user?.nickname ?? null}
      onNavigate={activate}
      onToggleSfx={toggleSfx}
      onToggleLang={toggleLang}
      onLogin={login}
    />
  ) : (
  <div className="client-stage">
  <header className="client-hud">
    <button className="hud-menu" type="button" onClick={() => { setShowTitle(true); soundEngine.playClick(); }}>{t('⌂ 主菜单', '⌂ Menu')}</button>
    <nav className="hud-modes" aria-label={t('游戏模式', 'Game Modes')}>
      {NAV_GROUPS.map(g => (
        <button
          key={g.id}
          type="button"
          aria-current={g.id === activeGroup.id ? 'page' : undefined}
          onClick={() => activate(g.tabs[0])}
        >
          <span aria-hidden="true">{g.icon}</span> {t(g.labelZh, g.labelEn)}
        </button>
      ))}
    </nav>
    <div className="hud-utils">
      <button className="rank-chip" type="button" onClick={() => activate('profile')}><span style={{ color: rank.color }}>🎖️ {getRankTitle(rank, lang)}</span><b className="mono">{progress.xp} XP</b></button>
      <button type="button" onClick={openGuide}>{t('新手引导', 'Guide')}</button>
      <button type="button" onClick={() => setModal('rules')}>{t('规则', 'Rules')}</button>
      <button type="button" onClick={() => setModal('changelog')}>{t('更新日志', 'Changelog')}</button>
      <button type="button" aria-pressed={muted} onClick={toggleSfx}>{muted ? t('音效：关', 'SFX: Off') : t('音效：开', 'SFX: On')}</button>
      <button className="lang-pill" type="button" onClick={toggleLang} aria-label={t('切换语言', 'Switch Language')} title={t('切换中英文', 'Toggle Chinese / English')}>
        <span className={lang === 'zh' ? 'blue' : 'hint'}>中文</span>/<span className={lang === 'en' ? 'blue' : 'hint'}>EN</span>
      </button>
      <button className="login-pill" type="button" onClick={login}><span className="status-dot" />{user ? user.nickname : t('登录', 'Login')}</button>
    </div>
  </header>
  {activeGroup.tabs.length > 1 && (
    <div className="hud-subnav-bar" role="tablist" aria-label={t('子模式', 'Sub-modes')}>
      {activeGroup.tabs.map(subId => {
        const info = tabs.find(x => x.id === subId)!;
        return (
          <button
            key={subId}
            type="button"
            role="tab"
            aria-selected={tab === subId}
            className={tab === subId ? 'active' : undefined}
            onClick={() => activate(subId)}
          >
            <span aria-hidden="true">{info.icon}</span> {tabText[subId].title}
          </button>
        );
      })}
    </div>
  )}
  <main className="shell client-shell">
    {tab === 'play' && (
      <PlayView
        cosmetics={cosmetics}
        tutorialMode={tutorialActive}
        onCompleteTutorial={() => { markOnboarded(); setTutorialActive(false); }}
        onStartSpire={() => { markOnboarded(); setTutorialActive(false); activate('roguelike'); }}
        onProgress={onProgress}
      />
    )}
    {tab === 'coop' && <CoopView themeId={cosmetics.themeId} fleetSkinId={cosmetics.fleetSkinId} planetSkinId={progress.equippedPlanetSkin} playerColor={cosmetics.playerColor} backdropId={cosmetics.backdropId} onProgress={onProgress} />}
    {tab === 'roguelike' && <RoguelikeView themeId={cosmetics.themeId} fleetSkinId={cosmetics.fleetSkinId} planetSkinId={progress.equippedPlanetSkin} playerColor={cosmetics.playerColor} backdropId={cosmetics.backdropId} onProgress={onProgress} onAchievements={unlocked => { if (unlocked.length) setToasts(queue => [...queue, ...unlocked]); }} />}
    {tab === 'spectate' && <SpectateView initialConfig={spectate} cosmetics={cosmetics} onProgress={onProgress} />}
    {tab === 'workshop' && <Suspense fallback={<p className="panel standby" role="status">{t('正在加载脚本工坊…', 'Loading Script Workshop…')}</p>}><WorkshopView section="workshop" onNavigate={activate} user={user} onLogin={login} onProgress={onProgress} cosmetics={cosmetics} /></Suspense>}
    {tab === 'star-arena' && <Suspense fallback={<p className="panel standby" role="status">{t('正在加载星海竞技场…', 'Loading Star Arena…')}</p>}><WorkshopView section="arena" onNavigate={activate} user={user} onLogin={login} onProgress={onProgress} cosmetics={cosmetics} /></Suspense>}
    {tab === 'friend-room' && <FriendRoomView key={`room-${launchNonce}-${roomLaunch ?? ''}`} cosmetics={cosmetics} initialRoomCode={roomLaunch ?? undefined} />}
    {tab === 'challenge' && <ChallengeView key={`challenge-${launchNonce}`} cosmetics={cosmetics} initialChallenge={challengeLaunch ?? undefined} />}
    {tab === 'arena' && <ArenaView onProgress={onProgress} onSpectate={config => { onProgress(recordSpectateMatch()); setSpectate(config); setTab('spectate'); }} />}
    {tab === 'profile' && <ProgressionModal asPage mode="profile" state={progress} onEquip={onEquip} />}
    {tab === 'leaderboard' && <ProgressionModal asPage mode="leaderboard" state={progress} onEquip={onEquip} />}
  </main>
  </div>
  )}
  {modal === 'login' && <Modal title={user ? t('指挥官档案', 'Commander Profile') : t('指挥官登录', 'Commander Login')} onClose={() => setModal(null)}>
    {user && <div className="identity-strip">
      <span className="identity-chip">
        <b>{user.nickname}</b>
        {user.username
          ? <span className="username-badge mono">@{user.username}</span>
          : <span className="username-badge">{t('游客', 'Guest')}</span>}
      </span>
      <span className="uid-badge mono">{shortUid(user.userId)}</span>
    </div>}
    <div className="auth-mode-tabs segmented" role="tablist" aria-label={t('登录方式', 'Auth Mode')}>
      <button type="button" role="tab" aria-selected={authMode === 'guest'} className={authMode === 'guest' ? 'primary' : undefined} onClick={() => { setAuthMode('guest'); setSyncStatus(null); }}>
        {t('游客 / 昵称', 'Guest / Nickname')}
      </button>
      <button type="button" role="tab" aria-selected={authMode === 'account-login'} className={authMode === 'account-login' ? 'primary' : undefined} onClick={() => { setAuthMode('account-login'); setSyncStatus(null); }}>
        {t('正式账号登录', 'Account Login')}
      </button>
      <button type="button" role="tab" aria-selected={authMode === 'account-register'} className={authMode === 'account-register' ? 'primary' : undefined} onClick={() => { setAuthMode('account-register'); setSyncStatus(null); }}>
        {t('绑定 / 注册唯一账号', 'Bind / Register')}
      </button>
    </div>

    {authMode === 'guest' && <form onSubmit={ev => { ev.preventDefault(); setUser(loginOrRegister(nickname)); setModal(null); }}>
      <p className="hint form-fields">{t('零门槛即时开玩：输入昵称即可自动生成本地 UID 与密钥。', 'Zero-barrier instant play: enter a nickname to auto-generate a local UID and token.')}</p>
      <label>{t('指挥官昵称', 'Commander Nickname')}<input autoFocus required maxLength={24} value={nickname} onChange={ev => setNickname(ev.target.value)} /></label>
      <div className="controls form-fields">
        <button className="primary" type="submit">{user ? t('保存昵称', 'Save Nickname') : t('进入控制台', 'Enter Console')}</button>
      </div>
    </form>}

    {authMode === 'account-login' && <form onSubmit={handleAccountLogin}>
      <div className="form-fields" style={{ display: 'grid', gap: '10px' }}>
        <label>{t('唯一用户名', 'Username')}<input autoFocus required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_-]{3,24}" placeholder="commander_01" value={authUsername} onChange={ev => setAuthUsername(ev.target.value)} /></label>
        <label>{t('密码', 'Password')}<input type="password" required minLength={6} maxLength={72} value={authPassword} onChange={ev => setAuthPassword(ev.target.value)} /></label>
      </div>
      <div className="controls form-fields">
        <button className="primary" type="submit" disabled={syncBusy}>{t('登录并恢复云端存档', 'Sign In & Sync Cloud')}</button>
      </div>
    </form>}

    {authMode === 'account-register' && <form onSubmit={handleAccountRegister}>
      <div className="cloud-notice form-fields">
        <p className="hint">{t('免邮箱轻量账号，密码经 PBKDF2 加盐哈希保存，忘记密码无法找回。', 'Email-free account (PBKDF2 salted hash). Forgotten passwords cannot be recovered.')}</p>
        {user && !user.username && <p className="hint blue">{t('当前为游客身份，注册后将自动保留你的全部 XP、成就、皮肤与爬塔进度！', 'Currently signed in as Guest — registering will seamlessly preserve all your XP, achievements, skins & Spire progress!')}</p>}
      </div>
      <div className="form-fields" style={{ display: 'grid', gap: '10px' }}>
        <label>{t('唯一用户名（3–24 位字母、数字、_ 或 -）', 'Unique Username (3–24 chars: a-z, 0-9, _, -)')}<input autoFocus required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_-]{3,24}" placeholder="commander_01" value={authUsername} onChange={ev => setAuthUsername(ev.target.value)} /></label>
        <label>{t('密码（至少 6 位）', 'Password (6+ chars)')}<input type="password" required minLength={6} maxLength={72} value={authPassword} onChange={ev => setAuthPassword(ev.target.value)} /></label>
        <label>{t('显示昵称（可选）', 'Display Nickname (optional)')}<input maxLength={24} placeholder={t('留空则使用用户名', 'Defaults to username')} value={authNickname} onChange={ev => setAuthNickname(ev.target.value)} /></label>
      </div>
      <div className="controls form-fields">
        <button className="primary" type="submit" disabled={syncBusy}>{user && !user.username ? t('绑定当前进度并注册', 'Bind Progress & Register') : t('注册唯一账号', 'Register Account')}</button>
      </div>
    </form>}

    {user && <div className="controls">
      <button type="button" disabled={syncBusy} onClick={handleSaveToCloud}>{t('☁️ 立即云端存档', '☁️ Save to Cloud')}</button>
      <button type="button" onClick={() => { logoutUser(); setUser(null); setModal(null); }}>{t('退出登录', 'Log Out')}</button>
    </div>}

    {syncStatus && <p className={syncStatus.type === 'ok' ? 'hint blue' : 'hint red'} role="status">{syncStatus.text}</p>}

    <details className="auth-import-details">
      <summary>{t('🛠️ 高级：JSON 身份凭证（给 AI Agent / 命令行备份用）', '🛠️ Advanced: JSON Credentials (for AI Agents / CLI backup)')}</summary>
      <div className="auth-import-body">
        {user && <div className="auth-sync-box">
          <div className="controls">
            <button type="button" disabled={syncBusy} onClick={handleCopyCredentials}>{t('📋 复制身份凭证', '📋 Copy Credentials')}</button>
          </div>
          {credFallback && <textarea className="mono" readOnly value={credFallback} onFocus={ev => ev.currentTarget.select()} />}
        </div>}
        <textarea
          className="mono"
          placeholder={t('在此粘贴身份凭证 JSON…', 'Paste exported credentials JSON here…')}
          value={importText}
          onChange={ev => setImportText(ev.target.value)}
        />
        <div className="controls">
          <button type="button" className="primary" disabled={syncBusy || !importText.trim()} onClick={handleImportCredentials}>
            {t('导入并恢复云端存档', 'Import & Restore')}
          </button>
        </div>
      </div>
    </details>
  </Modal>}
  {modal === 'onboarding' && <OnboardingModal onClose={closeOnboarding} onStartMode={startFromOnboarding} />}
  {sharedReplay && (
    <Modal
      title={t(`🔗 战报分享 · ${sharedReplay.payload.blue} vs ${sharedReplay.payload.red}`, `🔗 Shared Replay · ${sharedReplay.payload.blue} vs ${sharedReplay.payload.red}`)}
      onClose={() => {
        setSharedReplay(null);
        if (window.location.hash.startsWith('#replay=')) {
          history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      }}
    >
      <p className="hint" style={{ marginBottom: 10 }}>
        {t(
          `星图：${sharedReplay.payload.preset} · Seed #${sharedReplay.payload.seed}${sharedReplay.payload.hazardMode && sharedReplay.payload.hazardMode !== 'none' ? ` · 地形：${sharedReplay.payload.hazardMode}` : ''}`,
          `Map: ${sharedReplay.payload.preset} · Seed #${sharedReplay.payload.seed}${sharedReplay.payload.hazardMode && sharedReplay.payload.hazardMode !== 'none' ? ` · Terrain: ${sharedReplay.payload.hazardMode}` : ''}`
        )}
      </p>
      <Replay
        snapshots={sharedReplay.snapshots}
        maxTurns={sharedReplay.payload.totalTurns ?? sharedReplay.payload.maxTurns}
        blue={sharedReplay.payload.blue}
        red={sharedReplay.payload.red}
        preset={sharedReplay.payload.preset}
        cosmetics={cosmetics}
        topology={sharedReplay.topology}
        replaySeed={sharedReplay.payload.seed}
        hazardMode={sharedReplay.payload.hazardMode}
        turnOrders={sharedReplay.payload.orders}
        autoStart
      />
    </Modal>
  )}
  {modal === 'rules' && <Modal title={t('星际交战规则', 'Galactic Engagement Rules')} onClose={() => setModal(null)}><ul className="rules">
    <li>{t('蓝方与红方同时下达舰队指令。舰队飞行时间是星球距离向上取整的回合数。', 'Blue and Red issue fleet orders simultaneously. Flight time equals the ceiling of Euclidean distance between planets.')}</li>
    <li>{t('己方星球每回合补充等于产能的舰船，中立星球不产舰。舰队抵达时，各阵营合计兵力，最高者扣除第二名的兵力后占领星球；最高兵力平手则原主保留星球，守军归零。', 'Owned planets produce ships equal to growth rate each turn; neutral planets do not. On arrival, the strongest faction wins with ships minus the runner-up; ties leave ownership unchanged at 0 ships.')}</li>
    <li>{t('消灭对方所有舰船即可获胜。到达回合上限时，舰船总数较多的一方胜利。', 'Eliminate all enemy ships to win immediately. At the turn limit, the side with more total ships wins.')}</li>
    <li>{t('点击己方星球选择，Shift 追加或取消单选；拖动空白处框选。点击非己方星球、右击目标或从己方星球拖到目标可排队下令。', 'Click owned planets to select, Shift-click to toggle, or drag empty space to box-select. Click a non-owned planet, right-click any target, or drag from owned planets to queue orders.')}</li>
    <li>{t('1–4 调整出兵比例，Space 推进一回合，Esc 清除选择与待发指令。滚轮缩放，中键拖动或在空白处右键拖动可平移。', 'Press 1–4 for send ratio, Space to advance 1 turn, Esc to clear selection/orders. Scroll to zoom, middle-drag or right-drag empty space to pan.')}</li>
  </ul></Modal>}
  {modal === 'changelog' && (
    <Modal title={t('更新日志 / Changelog', 'Changelog')} onClose={() => setModal(null)}>
      <div style={{ display: 'grid', gap: 14 }}>
        {CHANGELOG_ENTRIES.map((entry) => (
          <section key={entry.version} className="opponent-card">
            <div className="opponent-card-head">
              <b>{lang === 'en' ? entry.titleEn : entry.titleZh}</b>
              <span className="badge-agent mono">{entry.version} · {entry.date}</span>
            </div>
            <ul className="rules" style={{ marginTop: 8 }}>
              {(lang === 'en' ? entry.itemsEn : entry.itemsZh).map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
        <p className="hint">
          {t('完整版本记录：', 'Full release history: ')}
          <a href="https://github.com/Liyuk/planet-wars-reborn/releases" target="_blank" rel="noopener noreferrer">
            GitHub Releases
          </a>
        </p>
      </div>
    </Modal>
  )}
  <AchievementToast achievement={toasts[0]} onDismiss={dismiss} />
  </div>;
}