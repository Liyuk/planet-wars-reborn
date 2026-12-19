import { useEffect, useState } from 'react';
import { loadUserProfile } from '../core/auth';
import { ACHIEVEMENTS, equipFleetSkin, equipPlanetSkin, equipTheme, FLEET_SKINS, getRankForXp, getRankTitle, PLANET_SKINS, PLAYER_COLORS, RANKS, setPlayerColor, setSpaceBackdrop, SPACE_BACKDROPS, THEMES, type AchievementCategory, type FleetSkinId, type PlanetSkinId, type ProgressionState } from '../core/progression';
import { MAX_SPIRE_STAGE } from '../core/roguelike';
import { useI18n } from '../utils/i18n';
import { fetchLeaderboard, fetchScripts, fetchSpireLeaderboard, isWorkerConfigured, submitSpireScore, type LeaderboardEntry, type SpireLeaderboardEntry, type UploadedScript } from '../utils/workerApi';
import { ALL_BOTS } from './gameSetup';
import { loadHall, type HallEntry } from './PlayView';
import { Modal } from './Modal';

type LeaderboardEntryWithMeta = LeaderboardEntry & { userId?: string; isBot?: boolean; isAgent?: boolean };
type ScriptWithMeta = UploadedScript & { isBot?: boolean; isAgent?: boolean; agentModel?: string };
const shortUid = (userId: string) => `#${userId.replace(/^usr_/, '').slice(0, 6)}`;

const SKIN_POLYGONS: Record<FleetSkinId, string> = {
  chevron: '12,0 -9,7 -5,0 -9,-7',
  lance: '17,0 -8,4 -4,0 -8,-4',
  starwing: '13,0 0,4 -5,9 -9,3 -6,0 -9,-3 -5,-9 0,-4',
  crescent: '12,0 3,8 -9,10 -12,8 -2,3 -5,0 -2,-3 -12,-8 -9,-10 3,-8',
  valkyrie: '12,0 4,2 9,8 3,9 -8,5 -10,1 -10,-1 -8,-5 3,-9 9,-8 4,-2',
  trident: '16,0 5,2 10,6 3,8 -9,8 -11,4 -8,1 -8,-1 -11,-4 -9,-8 3,-8 10,-6 5,-2',
  phoenix: '13,0 4,3 -2,10 -8,9 -4,5 -10,4 -6,1 -12,0 -6,-1 -10,-4 -4,-5 -8,-9 -2,-10 4,-3',
};

const hexColor = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function FleetFormationPreview({ skinId, color }: { skinId: FleetSkinId; color: string }) {
  const poly = SKIN_POLYGONS[skinId];
  return (
    <svg className="skin-preview" viewBox="-42 -22 84 44" aria-hidden="true">
      <g transform="translate(14, 0) scale(1.05)">
        <polygon points={poly} fill={color} />
      </g>
      <g transform="translate(-14, -10) scale(0.75)" opacity="0.85">
        <polygon points={poly} fill={color} />
      </g>
      <g transform="translate(-14, 10) scale(0.75)" opacity="0.85">
        <polygon points={poly} fill={color} />
      </g>
    </svg>
  );
}

function PlanetSkinPreview({ skinId, color }: { skinId: PlanetSkinId; color: string }) {
  const gradId = `planet-grad-${skinId}`;
  return (
    <svg className="skin-preview" viewBox="-32 -24 64 48" aria-hidden="true">
      {skinId === 'terrestrial' && (
        <>
          <defs>
            <radialGradient id={gradId} cx="35%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="45%" stopColor={color} stopOpacity="0.9" />
              <stop offset="100%" stopColor="#081020" stopOpacity="0.95" />
            </radialGradient>
          </defs>
          <circle cx="0" cy="0" r="17" fill={`url(#${gradId})`} />
          <path d="M -14 -5 Q 0 -1 14 -5" fill="none" stroke="#ffffff" strokeOpacity="0.24" strokeWidth="1.8" />
          <path d="M -15 4 Q 0 8 15 4" fill="none" stroke="#081020" strokeOpacity="0.32" strokeWidth="2.1" />
          <circle cx="0" cy="0" r="17" fill="none" stroke={color} strokeOpacity="0.45" strokeWidth="1" />
        </>
      )}
      {skinId === 'cyber-grid' && (
        <>
          <circle cx="0" cy="0" r="16.5" fill="#071022" stroke={color} strokeWidth="1.6" />
          <ellipse cx="0" cy="0" rx="16.5" ry="6" fill="none" stroke={color} strokeOpacity="0.65" strokeWidth="1" />
          <ellipse cx="0" cy="0" rx="7" ry="16.5" fill="none" stroke={color} strokeOpacity="0.65" strokeWidth="1" />
          <line x1="-16.5" y1="0" x2="16.5" y2="0" stroke={color} strokeOpacity="0.5" strokeWidth="0.9" />
          <line x1="0" y1="-16.5" x2="0" y2="16.5" stroke={color} strokeOpacity="0.5" strokeWidth="0.9" />
          <circle cx="0" cy="0" r="19" fill="none" stroke={color} strokeOpacity="0.25" strokeWidth="1.2" strokeDasharray="4 3" />
        </>
      )}
      {skinId === 'crystal-core' && (
        <>
          <polygon points="0,-19 14,-10 17,6 6,18 -10,17 -18,3 -12,-13" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="1.3" />
          <polygon points="0,-19 14,-10 0,-1 -12,-13" fill="#ffffff" fillOpacity="0.24" />
          <polygon points="14,-10 17,6 6,18 0,-1" fill={color} fillOpacity="0.45" />
          <polygon points="0,-1 6,18 -10,17 -18,3" fill="#091326" fillOpacity="0.45" />
          <polygon points="0,-8 6,-1 3,7 -5,6 -7,-2" fill="#ffffff" fillOpacity="0.82" stroke={color} strokeWidth="0.9" />
          <line x1="-12" y1="-13" x2="6" y2="18" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.8" />
          <line x1="14" y1="-10" x2="-18" y2="3" stroke="#ffffff" strokeOpacity="0.3" strokeWidth="0.8" />
        </>
      )}
      {skinId === 'dyson-ring' && (
        <>
          <defs>
            <radialGradient id={gradId} cx="35%" cy="32%" r="65%">
              <stop offset="0%" stopColor="#e2e8f0" />
              <stop offset="55%" stopColor={color} stopOpacity="0.85" />
              <stop offset="100%" stopColor="#0f172a" />
            </radialGradient>
          </defs>
          <g transform="rotate(-22)">
            <path d="M -25 0 A 25 7.5 0 0 1 25 0" fill="none" stroke="#d97706" strokeWidth="2.4" strokeDasharray="8 3" strokeOpacity="0.75" />
          </g>
          <circle cx="0" cy="0" r="14" fill={`url(#${gradId})`} stroke="#94a3b8" strokeOpacity="0.4" strokeWidth="0.8" />
          <g transform="rotate(-22)">
            <path d="M -25 0 A 25 7.5 0 0 0 25 0" fill="none" stroke="#fbbf24" strokeWidth="2.8" strokeDasharray="9 3" />
            <path d="M -21 0 A 21 5.5 0 0 0 21 0" fill="none" stroke="#fef3c7" strokeWidth="1.2" strokeDasharray="5 4" />
          </g>
        </>
      )}
      {skinId === 'volcanic-forge' && (
        <>
          <circle cx="0" cy="0" r="16.5" fill="#181216" stroke={color} strokeWidth="1.8" />
          <path d="M -12 -6 L -3 -2 L 4 -12 M -14 5 L -4 3 L 2 14 M 4 0 L 14 -3 M -3 -2 L 4 0 L 10 10" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="0" cy="0" r="16.5" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.8" />
        </>
      )}
      {skinId === 'saturn-halo' && (
        <>
          <defs>
            <radialGradient id={gradId} cx="35%" cy="32%" r="65%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
              <stop offset="55%" stopColor={color} stopOpacity="0.88" />
              <stop offset="100%" stopColor="#0f172a" stopOpacity="0.95" />
            </radialGradient>
          </defs>
          <g transform="rotate(-24)">
            <path d="M -25 0 A 25 7.5 0 0 1 25 0" fill="none" stroke={color} strokeOpacity="0.45" strokeWidth="2.2" />
            <path d="M -20.5 0 A 20.5 5.6 0 0 1 20.5 0" fill="none" stroke="#ffffff" strokeOpacity="0.3" strokeWidth="1.3" />
          </g>
          <circle cx="0" cy="0" r="13.5" fill={`url(#${gradId})`} />
          <g transform="rotate(-24)">
            <path d="M -12 -4 L 12 -4" stroke="#081020" strokeOpacity="0.28" strokeWidth="2" />
            <path d="M -13 3 L 13 3" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.6" />
            <path d="M -25 0 A 25 7.5 0 0 0 25 0" fill="none" stroke={color} strokeOpacity="0.85" strokeWidth="2.4" />
            <path d="M -20.5 0 A 20.5 5.6 0 0 0 20.5 0" fill="none" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1.4" />
          </g>
        </>
      )}
      {skinId === 'quantum-orb' && (
        <>
          <circle cx="0" cy="0" r="13" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="1.2" />
          <g transform="rotate(34)">
            <ellipse cx="0" cy="0" rx="23" ry="7.5" fill="none" stroke={color} strokeOpacity="0.8" strokeWidth="1.3" />
            <circle cx="23" cy="0" r="1.8" fill="#ffffff" />
          </g>
          <g transform="rotate(-34)">
            <ellipse cx="0" cy="0" rx="23" ry="7.5" fill="none" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="1.2" />
            <circle cx="-23" cy="0" r="1.8" fill={color} />
          </g>
          <circle cx="0" cy="0" r="4.2" fill="#ffffff" />
        </>
      )}
      {skinId === 'citadel-hex' && (
        <>
          <polygon points="0,-17 14.7,-8.5 14.7,8.5 0,17 -14.7,8.5 -14.7,-8.5" fill={color} fillOpacity="0.32" stroke={color} strokeWidth="1.6" />
          <polygon points="0,-8.5 7.4,-4.2 7.4,4.2 0,8.5 -7.4,4.2 -7.4,-4.2" fill="#0f172a" stroke="#ffffff" strokeOpacity="0.75" strokeWidth="1.1" />
          {[0, 60, 120, 180, 240, 300].map(deg => (
            <rect key={deg} x="-2" y="-19.5" width="4" height="4" fill="#ffffff" stroke={color} strokeWidth="0.8" transform={`rotate(${deg})`} />
          ))}
        </>
      )}
    </svg>
  );
}

export function ProgressionModal({
  state,
  onEquip,
  onClose,
  asPage = false,
  mode = 'all',
}: {
  state: ProgressionState;
  onEquip: (state: ProgressionState) => void;
  onClose?: () => void;
  asPage?: boolean;
  mode?: 'all' | 'profile' | 'leaderboard';
}) {
  const { lang, t } = useI18n();
  const [tab, setTab] = useState<'progress' | 'pve' | 'spire' | 'pvp'>(mode === 'leaderboard' ? 'pve' : 'progress');
  const [achCategory, setAchCategory] = useState<'all' | AchievementCategory>('all');
  const [pveList, setPveList] = useState<LeaderboardEntryWithMeta[] | null>(null);
  const [pveError, setPveError] = useState(false);
  const [spireList, setSpireList] = useState<SpireLeaderboardEntry[] | null>(null);
  const [spireError, setSpireError] = useState(false);
  const [pvpList, setPvpList] = useState<ScriptWithMeta[] | null>(null);
  const [pvpError, setPvpError] = useState(false);
  const [localHall] = useState(loadHall);
  const user = loadUserProfile();

  const workerReady = isWorkerConfigured();
  const rank = getRankForXp(state.xp);
  const next = RANKS.find(r => r.level === rank.level + 1);
  const achDone = state.unlockedAchievements.length;
  const achTotal = ACHIEVEMENTS.length;
  const achPct = achTotal > 0 ? Math.round((achDone / achTotal) * 100) : 0;
  const activeColorId = state.playerColorId ?? 'cyan';
  const activePlayerColor = PLAYER_COLORS[activeColorId] ?? PLAYER_COLORS.cyan;
  const activeBackdropId = state.backdropId ?? 'auto';

  const extState = state as ProgressionState & { pvePower?: number; pvpPower?: number };
  const pvePower = extState.pvePower ?? 0;
  const pvpPower = extState.pvpPower ?? 0;

  const activeTab: 'progress' | 'pve' | 'spire' | 'pvp' =
    mode === 'profile' ? 'progress' : mode === 'leaderboard' && tab === 'progress' ? 'pve' : tab;

  useEffect(() => {
    if (activeTab !== 'pve') return;
    let ignore = false;
    setPveError(false);
    void fetchLeaderboard()
      .then(entries => {
        if (!ignore) setPveList((entries as LeaderboardEntryWithMeta[]).slice(0, 100));
      })
      .catch(() => {
        if (!ignore) {
          setPveError(true);
          setPveList([]);
        }
      });
    return () => { ignore = true; };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'spire') return;
    let ignore = false;
    setSpireError(false);
    void fetchSpireLeaderboard()
      .then(async entries => {
        if (ignore) return;
        const sliced = entries.slice(0, 100);
        setSpireList(sliced);
        if (user && state.highestSpireFloor > 0) {
          const existing = entries.find(e => e.userId === user.userId);
          if (!existing || existing.floor < state.highestSpireFloor) {
            const updated = await submitSpireScore({
              userId: user.userId,
              token: user.token,
              nickname: user.nickname,
              floor: state.highestSpireFloor,
              turns: 100,
              relicCount: Math.min(96, Math.max(0, state.highestSpireFloor - 1)),
              pilotName: t('历史记录同步', 'Synced Record'),
            });
            if (!ignore) setSpireList(updated.slice(0, 100));
          }
        }
      })
      .catch(() => {
        if (!ignore) {
          setSpireError(true);
          setSpireList([]);
        }
      });
    return () => { ignore = true; };
  }, [activeTab, state.highestSpireFloor, t, user]);

  useEffect(() => {
    if (activeTab !== 'pvp') return;
    let ignore = false;
    setPvpError(false);
    void fetchScripts()
      .then(entries => {
        if (!ignore) setPvpList([...(entries as ScriptWithMeta[])].sort((a, b) => b.elo - a.elo).slice(0, 100));
      })
      .catch(() => {
        if (!ignore) {
          setPvpError(true);
          setPvpList([]);
        }
      });
    return () => { ignore = true; };
  }, [activeTab]);

  function renderPvERows(entries: readonly (HallEntry | LeaderboardEntryWithMeta)[]) {
    if (!entries.length) {
      return <p className="hint">{t('暂无胜场记录。完成一场人机胜利即可登榜。', 'No victories yet. Win a PvE match to claim a spot!')}</p>;
    }
    return (
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t('指挥官', 'Commander')}</th>
              <th>{t('对手', 'Opponent')}</th>
              <th>{t('回合', 'Turns')}</th>
              <th>{t('战力值', 'Power')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => {
              const uid = 'userId' in e ? e.userId : undefined;
              const isAgent = 'isAgent' in e && e.isAgent;
              const isBot = 'isBot' in e && e.isBot;
              return (
                <tr key={'id' in e ? e.id : i}>
                  <td className="mono hint">{i + 1}</td>
                  <td>
                    <span>{e.nickname}</span>{' '}
                    {uid && <span className="uid-badge mono">{shortUid(uid)}</span>}{' '}
                    {isAgent && <span className="badge-agent">🤖 AGENT</span>}
                    {!isAgent && isBot && <span className="badge-bot">⚙️ BOT</span>}
                  </td>
                  <td>{ALL_BOTS.find(b => b.info.id === e.botId)?.info.name ?? e.botId}</td>
                  <td className="mono">T{e.turns}</td>
                  <td className="mono blue">{e.score}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  function renderCloudStatus(hasError: boolean) {
    if (hasError) {
      return <p className="hint red">{t('⚠️ 云端连接失败，当前显示本地缓存数据。', '⚠️ Cloud fetch failed; showing cached/local data.')}</p>;
    }
    if (workerReady) {
      return <p className="hint">{t('🟢 Cloudflare 云端已连接', '🟢 Cloudflare Cloud Connected')}</p>;
    }
    return <p className="hint">{t('本地存储模式（未配置云端 API）', 'Local mode (Cloud Worker URL not configured)')}</p>;
  }

  const pveDisplayEntries = (pveList && pveList.length > 0 ? pveList : localHall).slice(0, 100) as (HallEntry | LeaderboardEntryWithMeta)[];
  const spireDisplayEntries = (spireList ?? []).slice(0, 100);
  const pvpDisplayEntries = (pvpList ?? [])
    .filter(s => (s.wins + s.losses + s.draws) >= 1)
    .slice(0, 100);
  const myPveIdx = user ? pveDisplayEntries.findIndex(e => ('userId' in e && e.userId === user.userId) || (!('userId' in e && e.userId) && e.nickname === user.nickname)) : -1;
  const mySpireIdx = user ? spireDisplayEntries.findIndex(e => e.userId === user.userId || (!e.userId && e.nickname === user.nickname)) : -1;
  const myPvpIdx = user ? pvpDisplayEntries.findIndex(s => s.userId === user.userId) : -1;
  const pvpBadgeValue = myPvpIdx < 0 && (pvpPower <= 0 || pvpPower === 1200) ? t('未定级', 'Unranked') : pvpPower;

  const content = (
    <>
      <div className="rank-line">
        <b style={{ color: rank.color }}>🎖️ {getRankTitle(rank, lang)}</b>
        <div className="power-badges">
          <span className="power-badge mono" title={t('PVE 累计/最高战力值', 'PvE Combat Power')}>
            {t('PVE 战力值', 'PvE Power')} <b className="blue">{pvePower}</b>
          </span>
          <span className="power-badge mono" title={t('PVP 战力值', 'PvP Combat Power')}>
            {t('PVP 战力值', 'PvP Power')} <b className="red">{pvpBadgeValue}</b>
          </span>
          <span className="power-pill mono">{t('⚔️ 爬塔最高', '⚔️ Spire Best')} F{state.highestSpireFloor}/{MAX_SPIRE_STAGE}</span>
          <span className="mono">{state.xp} {next ? `/ ${next.minXp}` : ''} XP</span>
        </div>
      </div>
      <progress aria-label={t('军衔经验进度', 'Rank XP Progress')} value={next ? state.xp - rank.minXp : 1} max={next ? next.minXp - rank.minXp : 1} />
      <p className="hint">
        {t(
          `人机战绩：${state.wins} 胜 / ${state.losses} 负 / ${state.draws} 平`,
          `PvE Record: ${state.wins}W / ${state.losses}L / ${state.draws}D`
        )}
      </p>

      {mode !== 'profile' && (
        <div className="segmented controls">
          {mode === 'all' && (
            <button aria-pressed={activeTab === 'progress'} onClick={() => setTab('progress')}>
              {t('成就与外观', 'Achievements & Skins')}
            </button>
          )}
          <button aria-pressed={activeTab === 'pve'} onClick={() => setTab('pve')}>
            {t('🏆 PVE 速通榜', '🏆 PvE Speedrun')}
          </button>
          <button aria-pressed={activeTab === 'spire'} onClick={() => setTab('spire')}>
            {t('🏔️ 爬塔天梯榜', '🏔️ Spire Ladder')}
          </button>
          <button aria-pressed={activeTab === 'pvp'} onClick={() => setTab('pvp')}>
            {t('⚔️ PVP 脚本榜', '⚔️ PvP Scripts Elo')}
          </button>
        </div>
      )}

      {activeTab === 'progress' && <>
        <div className="rank-line">
          <h3>{t('成就', 'Achievements')} · {achDone} / {achTotal}</h3>
          <span className="mono blue">{achPct}%</span>
        </div>
        <progress aria-label={t('成就完成进度', 'Achievement Progress')} value={achDone} max={achTotal} />
        <div className="segmented controls" role="group" aria-label={t('成就分类筛选', 'Achievement Category Filter')} style={{ flexWrap: 'wrap' }}>
          {(
            [
              ['all', t('全部', 'All')],
              ['battle', t('经典对战', 'Battle')],
              ['mastery', t('宗师试炼', 'Mastery')],
              ['roguelike', t('星海肉鸽', 'Roguelike')],
              ['coop', t('2v2合作', '2v2 Co-op')],
              ['community', t('探索社区', 'Community')],
            ] as const
          ).map(([catId, label]) => (
            <button key={catId} aria-pressed={achCategory === catId} onClick={() => setAchCategory(catId)}>
              {label}
            </button>
          ))}
        </div>
        <div className="achievement-grid">{ACHIEVEMENTS.filter(a => achCategory === 'all' || a.category === achCategory).map(a => {
          const earned = state.unlockedAchievements.includes(a.id);
          return (
            <article className={earned ? 'earned' : ''} key={a.id}>
              <b>{a.icon} {t(a.name, a.nameEn)}</b>
              <p>{t(a.description, a.descriptionEn)}</p>
              <small>{earned ? t('已达成', 'Unlocked') : t('未解锁', 'Locked')} · +{a.xpReward} XP</small>
            </article>
          );
        })}</div>
        <h3>{t('我方专属色系', 'My Faction Color')}</h3>
        <p className="hint">
          {t(
            '我方阵营色系在所有星图主题与星球皮肤下保持固定，确保战场上随时一眼认出己方星球。',
            'Your faction color stays fixed across all themes and planet skins so you never lose track of your planets.'
          )}
        </p>
        <div className="controls player-colors-grid" role="group" aria-label={t('我方专属色系', 'My Faction Color')} style={{ flexWrap: 'wrap', marginBottom: '1rem' }}>
          {Object.values(PLAYER_COLORS).map(c => {
            const active = activeColorId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() => onEquip(setPlayerColor(c.id))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  borderColor: active ? c.hex : undefined,
                  boxShadow: active ? `0 0 0 1px ${c.hex}` : undefined,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '0.9rem',
                    height: '0.9rem',
                    borderRadius: '999px',
                    background: c.hex,
                    boxShadow: `0 0 8px ${c.hex}`,
                    display: 'inline-block',
                  }}
                />
                <span>{t(c.name, c.nameEn)}</span>
              </button>
            );
          })}
        </div>

        <h3>{t('太空星域背景', 'Space Sector Backdrop')}</h3>
        <p className="hint">{t('画布底层星云壁纸（纯视觉背景，不改变阵营颜色）', 'Canvas nebula wallpaper only (does not change faction colors).')}</p>
        <div className="cosmetics-grid">{Object.values(SPACE_BACKDROPS).map(b => {
          const equipped = activeBackdropId === b.id;
          return (
            <article className={equipped ? 'equipped-card' : ''} key={b.id}>
              <b>{t(b.name, b.nameEn)}</b>
              <div className="galaxy-preview" style={{ background: b.gradient }} />
              <button disabled={equipped} onClick={() => onEquip(setSpaceBackdrop(b.id))}>
                {equipped ? t('使用中', 'Equipped') : t('切换背景', 'Select')}
              </button>
            </article>
          );
        })}</div>

        <h3>{t('战场配色方案', 'Battle Color Theme')}</h3>
        <p className="hint">{t('控制敌方阵营颜色与界面按钮高亮色（不影响你的固定我方色）', 'Controls enemy faction color and UI accents (keeps your fixed player color).')}</p>
        <div className="cosmetics-grid">{Object.values(THEMES).map(theme => {
          const unlocked = state.unlockedThemes.includes(theme.id);
          const equipped = state.equippedTheme === theme.id;
          return (
            <article className={equipped ? 'equipped-card' : ''} key={theme.id}>
              <div className="cosmetic-head">
                <b style={{ color: theme.accent }}>{theme.name}</b>
                <div className="theme-swatches" aria-label={theme.name}>
                  <span className="swatch" style={{ background: hexColor(theme.bg) }} />
                  <span className="swatch" style={{ background: theme.p1Hex }} />
                  <span className="swatch" style={{ background: theme.p2Hex }} />
                  <span className="swatch" style={{ background: hexColor(theme.neutral) }} />
                </div>
              </div>
              <div className="galaxy-preview" style={{ background: `radial-gradient(circle at 25% 50%, ${theme.p1Hex}44, transparent 55%), radial-gradient(circle at 80% 50%, ${theme.p2Hex}44, transparent 55%), ${hexColor(theme.bg)}` }} />
              <p>{theme.unlockHint}</p>
              <button disabled={!unlocked || equipped} onClick={() => onEquip(equipTheme(theme.id))}>
                {equipped ? t('使用中', 'Equipped') : unlocked ? t('装备主题', 'Equip') : t('未解锁', 'Locked')}
              </button>
            </article>
          );
        })}</div>
        <h3>{t('舰队皮肤', 'Fleet Skins')}</h3>
        <div className="cosmetics-grid">{Object.values(FLEET_SKINS).map(s => {
          const unlocked = state.unlockedSkins.includes(s.id);
          const equipped = state.equippedSkin === s.id;
          return (
            <article className={equipped ? 'equipped-card' : ''} key={s.id}>
              <b>{t(s.name, s.nameEn ?? s.name)}</b>
              <div className="skin-preview-box">
                <FleetFormationPreview skinId={s.id} color={activePlayerColor.hex} />
              </div>
              <p>{t(s.unlockHint, s.unlockHintEn ?? s.unlockHint)}</p>
              <button disabled={!unlocked || equipped} onClick={() => onEquip(equipFleetSkin(s.id))}>
                {equipped ? t('使用中', 'Equipped') : unlocked ? t('装备皮肤', 'Equip') : t('未解锁', 'Locked')}
              </button>
            </article>
          );
        })}</div>
        <h3>{t('星球皮肤', 'Planet Skins')}</h3>
        <div className="cosmetics-grid">{Object.values(PLANET_SKINS).map(s => {
          const unlocked = (state.unlockedPlanetSkins ?? ['terrestrial']).includes(s.id);
          const equipped = (state.equippedPlanetSkin ?? 'terrestrial') === s.id;
          return (
            <article className={equipped ? 'equipped-card' : ''} key={s.id}>
              <b>{t(s.name, s.nameEn)}</b>
              <div className="skin-preview-box">
                <PlanetSkinPreview skinId={s.id} color={activePlayerColor.hex} />
              </div>
              <p>{t(s.unlockHint, s.unlockHintEn)}</p>
              <button disabled={!unlocked || equipped} onClick={() => onEquip(equipPlanetSkin(s.id))}>
                {equipped ? t('使用中', 'Equipped') : unlocked ? t('装备皮肤', 'Equip') : t('未解锁', 'Locked')}
              </button>
            </article>
          );
        })}</div>
      </>}

      {activeTab === 'pve' && <>
        <div className="rank-line">
          <h3>{t('🏆 PVE 速通战力榜 (Top 100)', '🏆 PvE Speedrun Power (Top 100)')}</h3>
          {renderCloudStatus(pveError)}
        </div>
        <p className="hint" style={{ marginBottom: 10 }}>
          {t(
            '度量公式：对手档位 T × 220 + max(0, 200 − 回合数) × 4 + 终局占星比 × 120（仅统计 1v1 人机单局最高胜场）。',
            'Formula: Bot Tier × 220 + max(0, 200 − Turns) × 4 + Planet Share × 120 (best 1v1 PvE win).'
          )}
        </p>
        {pveList === null ? <p className="hint">{t('正在加载排行榜…', 'Loading leaderboard…')}</p> : renderPvERows(pveDisplayEntries)}
        <div className="rank-sticky-bar">
          <div className="rank-sticky-left">
            <span className="eyebrow">{t('我的当前排名', 'My Current Rank')}</span>
            <b>{user ? <>{user.nickname} <span className="uid-badge mono">{shortUid(user.userId)}</span></> : t('未登录指挥官', 'Guest Commander')}</b>
          </div>
          <div className="rank-sticky-right mono">
            <span className="rank-sticky-pos">{myPveIdx >= 0 ? `#${myPveIdx + 1}` : t('未上榜', 'Unranked')}</span>
            <span className="blue">{t('战力', 'Power')} {myPveIdx >= 0 ? pveDisplayEntries[myPveIdx].score : pvePower}</span>
          </div>
        </div>
      </>}

      {activeTab === 'spire' && <>
        <div className="rank-line">
          <h3>{t(`🏔️ 星海爬塔天梯榜 (Top 100 · F1–F${MAX_SPIRE_STAGE})`, `🏔️ Cosmic Spire Ladder (Top 100 · F1–F${MAX_SPIRE_STAGE})`)}</h3>
          {renderCloudStatus(spireError)}
        </div>
        <p className="hint" style={{ marginBottom: 10 }}>
          {t(
            `排名规则：按最高周目（NG+）降序 → 最高通关层数（F1–F${MAX_SPIRE_STAGE}）降序 → 通关回合数升序。`,
            `Ranked by NG+ cycle desc → best floor (F1–F${MAX_SPIRE_STAGE}) desc → fewer turns.`
          )}
        </p>
        {spireList === null ? (
          <p className="hint">{t('正在加载爬塔天梯…', 'Loading Spire ladder…')}</p>
        ) : spireDisplayEntries.length === 0 ? (
          <p className="hint">{t('暂无爬塔记录，前往「星海肉鸽」通关任意层即可上榜！', 'No Spire records yet. Clear any floor in Roguelike Spire to rank!')}</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('指挥官', 'Commander')}</th>
                  <th>{t('最高层数', 'Best Floor')}</th>
                  <th>{t('通关回合', 'Turns')}</th>
                  <th>{t('遗物', 'Relics')}</th>
                  <th>{t('操盘方式', 'Pilot')}</th>
                </tr>
              </thead>
              <tbody>
                {spireDisplayEntries.map((e, i) => (
                  <tr key={e.id}>
                    <td className="mono hint">{i + 1}</td>
                    <td>
                      <span>{e.nickname}</span>{' '}
                      {e.userId && <span className="uid-badge mono">{shortUid(e.userId)}</span>}{' '}
                      {e.isAgent && <span className="badge-agent">🤖 AGENT</span>}
                      {!e.isAgent && e.isBot && <span className="badge-bot">⚙️ BOT</span>}
                    </td>
                    <td className="mono blue">
                      {(e.ngPlus ?? 0) > 0 && <span className="uid-badge" style={{ marginRight: 4 }}>NG+{e.ngPlus}</span>}
                      F{e.floor}/{MAX_SPIRE_STAGE}
                    </td>
                    <td className="mono">T{e.turns}</td>
                    <td className="mono">{e.relicCount}</td>
                    <td>{e.pilotName ?? t('手动指挥', 'Manual')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="rank-sticky-bar">
          <div className="rank-sticky-left">
            <span className="eyebrow">{t('我的当前排名', 'My Current Rank')}</span>
            <b>{user ? <>{user.nickname} <span className="uid-badge mono">{shortUid(user.userId)}</span></> : t('未登录指挥官', 'Guest Commander')}</b>
          </div>
          <div className="rank-sticky-right mono">
            <span className="rank-sticky-pos">{mySpireIdx >= 0 ? `#${mySpireIdx + 1}` : t('未上榜', 'Unranked')}</span>
            <span className="blue">F{mySpireIdx >= 0 ? spireDisplayEntries[mySpireIdx].floor : state.highestSpireFloor}/{MAX_SPIRE_STAGE}</span>
          </div>
        </div>
      </>}

      {activeTab === 'pvp' && <>
        <div className="rank-line">
          <h3>{t('⚔️ PVP 战力榜 (Top 100 · 脚本 Elo)', '⚔️ PvP Scripts Elo (Top 100)')}</h3>
          {renderCloudStatus(pvpError)}
        </div>
        {pvpList === null ? (
          <p className="hint">{t('正在加载脚本天梯…', 'Loading PvP scripts…')}</p>
        ) : pvpDisplayEntries.length === 0 ? (
          <p className="hint">{t('暂无已定级脚本，前往「星海竞技场」完成首局对战即可上榜！', 'No ranked scripts yet. Play your first Star Arena match to get ranked!')}</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('策略名称', 'Script')}</th>
                  <th>{t('作者', 'Author')}</th>
                  <th>{t('胜 / 负 / 平', 'W / L / D')}</th>
                  <th>Elo</th>
                </tr>
              </thead>
              <tbody>
                {pvpDisplayEntries.map((s, i) => (
                  <tr key={s.id}>
                    <td className="mono hint">{i + 1}</td>
                    <td>
                      <span>{s.name}</span>{' '}
                      {s.isAgent && <span className="badge-agent">🤖 AGENT{s.agentModel ? ` · ${s.agentModel}` : ''}</span>}
                      {!s.isAgent && s.isBot && <span className="badge-bot">⚙️ BOT</span>}
                    </td>
                    <td>
                      <span>{s.authorName}</span>{' '}
                      {s.userId && <span className="uid-badge mono">{shortUid(s.userId)}</span>}
                    </td>
                    <td className="mono">{s.wins} / {s.losses} / {s.draws}</td>
                    <td className="mono blue">{s.elo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="rank-sticky-bar">
          <div className="rank-sticky-left">
            <span className="eyebrow">{t('我的当前排名', 'My Current Rank')}</span>
            <b>{user ? <>{user.nickname} <span className="uid-badge mono">{shortUid(user.userId)}</span></> : t('未登录指挥官', 'Guest Commander')}</b>
          </div>
          <div className="rank-sticky-right mono">
            {myPvpIdx >= 0 ? (
              <>
                <span className="rank-sticky-pos">#{myPvpIdx + 1}</span>
                <span className="red">{pvpDisplayEntries[myPvpIdx].elo} Elo</span>
              </>
            ) : (
              <span className="rank-sticky-pos">{t('未定级 · 完成 1 局竞技场对战后上榜', 'Unranked · Play 1 Star Arena match to rank')}</span>
            )}
          </div>
        </div>
      </>}
    </>
  );

  if (asPage) {
    return <section className="profile-page panel">{content}</section>;
  }

  return (
    <Modal title={t('成就、外观与战力榜', 'Achievements, Skins & Leaderboards')} onClose={onClose ?? (() => {})}>
      {content}
    </Modal>
  );
}
