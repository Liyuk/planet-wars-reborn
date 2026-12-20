import { useEffect, useRef, useState } from 'react';
import { loadUserProfile } from '../core/auth';
import { createInitialState, createSnapshot } from '../core/engine';
import {
  isRoomSignalingConfigured,
  loadSignalingRoom,
  publishRoomAnswer,
  publishRoomOffer,
  ROOM_ICE_SERVERS,
  roomHash,
  waitForIceGathering,
  type RoomMapConfig,
} from '../core/p2pRoom';
import {
  createTopologyForMode,
  stepTurnWithTopology,
  type HazardMode,
  type SpireTopology,
} from '../core/roguelike';
import type { GameState, Order, Owner, TurnSnapshot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import { MapFields } from './Controls';
import type { Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';
import { makeMap, presets, type Preset } from './gameSetup';

type Role = 'host' | 'guest';
type Phase = 'lobby' | 'waiting' | 'battle';

interface LockstepMessage {
  kind: 'orders';
  turn: number;
  orders: Array<[number, number, number]>;
}

const ratios = [0.25, 0.5, 0.75, 1];
const HAZARDS: HazardMode[] = ['none', 'asteroid', 'blackhole', 'fog'];

function asPreset(value: string): Preset | null {
  return presets.some((preset) => preset.id === value) ? (value as Preset) : null;
}

function asHazard(value: string): HazardMode {
  return HAZARDS.includes(value as HazardMode) ? (value as HazardMode) : 'none';
}

function swapOwner(owner: Owner): Owner {
  if (owner === 1) return 2;
  if (owner === 2) return 1;
  return 0;
}

function mirrorSnapshot(snapshot: TurnSnapshot): TurnSnapshot {
  return {
    ...snapshot,
    winner: snapshot.winner === 1 ? 2 : snapshot.winner === 2 ? 1 : snapshot.winner,
    planets: snapshot.planets.map((planet) => ({ ...planet, owner: swapOwner(planet.owner) })),
    fleets: snapshot.fleets.map((fleet) => ({ ...fleet, owner: fleet.owner === 1 ? 2 : 1 })),
    stats: {
      p1Ships: snapshot.stats.p2Ships,
      p2Ships: snapshot.stats.p1Ships,
      p1Growth: snapshot.stats.p2Growth,
      p2Growth: snapshot.stats.p1Growth,
      p1Planets: snapshot.stats.p2Planets,
      p2Planets: snapshot.stats.p1Planets,
      neutralPlanets: snapshot.stats.neutralPlanets,
    },
  };
}

function toTuples(orders: readonly Order[]): Array<[number, number, number]> {
  return orders
    .map((order) => [order.sourceId, order.destinationId, Math.floor(order.ships)] as [number, number, number])
    .filter(([src, dst, ships]) => src !== dst && ships > 0);
}

function fromTuples(tuples: unknown): Order[] | null {
  if (!Array.isArray(tuples)) return null;
  const out: Order[] = [];
  for (const item of tuples) {
    if (!Array.isArray(item) || item.length !== 3) continue;
    const [sourceId, destinationId, ships] = item;
    if (
      typeof sourceId === 'number' &&
      Number.isInteger(sourceId) &&
      typeof destinationId === 'number' &&
      Number.isInteger(destinationId) &&
      sourceId !== destinationId &&
      typeof ships === 'number' &&
      Number.isFinite(ships) &&
      ships > 0
    ) {
      out.push({ sourceId, destinationId, ships: Math.floor(ships) });
    }
  }
  return out;
}

export function FriendRoomView({
  cosmetics,
  initialRoomCode,
}: {
  cosmetics: Cosmetics;
  initialRoomCode?: string;
}) {
  const { t } = useI18n();
  const profileName = loadUserProfile()?.nickname || t('指挥官', 'Commander');
  const [name, setName] = useState(profileName);
  const [preset, setPreset] = useState<Preset>('random');
  const [seed, setSeed] = useState(2010);
  const [hazardMode, setHazardMode] = useState<HazardMode>('none');
  const [joinCode, setJoinCode] = useState(initialRoomCode ?? '');
  const [phase, setPhase] = useState<Phase>('lobby');
  const [role, setRole] = useState<Role>('host');
  const [code, setCode] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [peerName, setPeerName] = useState('');
  const [mapConfig, setMapConfig] = useState<RoomMapConfig | null>(null);
  const [topology, setTopology] = useState<SpireTopology>();
  const [game, setGame] = useState<GameState | null>(null);
  const [snapshot, setSnapshot] = useState<TurnSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [waitingPeer, setWaitingPeer] = useState(false);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const gameRef = useRef<GameState | null>(null);
  const topologyRef = useRef<SpireTopology | undefined>(undefined);
  const roleRef = useRef<Role>('host');
  const queuedRef = useRef<Order[]>([]);
  const committedRef = useRef(false);
  const remoteRef = useRef<Order[] | null>(null);
  const autoRef = useRef(false);
  const [auto, setAuto] = useState(false);

  const closeConnection = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    channelRef.current?.close();
    channelRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
  };

  useEffect(() => {
    gameRef.current = game;
    topologyRef.current = topology;
    roleRef.current = role;
    autoRef.current = auto;
  }, [auto, game, role, topology]);

  useEffect(() => () => closeConnection(), []);

  const applyResolved = (next: GameState) => {
    committedRef.current = false;
    remoteRef.current = null;
    queuedRef.current = [];
    setOrders([]);
    setWaitingPeer(false);
    setGame(next);
    setSnapshot(createSnapshot(next));
    setSelected(new Set());
    if (next.winner === 1 && roleRef.current === 'host') soundEngine.playVictory();
    else if (next.winner === 2 && roleRef.current === 'guest') soundEngine.playVictory();
    else if (next.winner === 1 || next.winner === 2) soundEngine.playDefeat();
  };

  const tryResolve = () => {
    const current = gameRef.current;
    if (!current || current.winner !== null || !committedRef.current || !remoteRef.current) return;
    const local = queuedRef.current;
    const remote = remoteRef.current;
    const p1 = roleRef.current === 'host' ? local : remote;
    const p2 = roleRef.current === 'host' ? remote : local;
    applyResolved(stepTurnWithTopology(current, p1, p2, topologyRef.current));
  };

  const bindChannel = (channel: RTCDataChannel) => {
    channelRef.current = channel;
    channel.onopen = () => {
      setConnected(true);
      setPhase('battle');
      setStatus(t('数据通道已建立，锁步对战开始。', 'DataChannel open. Lockstep battle started.'));
    };
    channel.onclose = () => {
      setConnected(false);
      setAuto(false);
      setStatus(t('连接已断开。', 'Connection closed.'));
    };
    channel.onerror = () => {
      setConnected(false);
      setAuto(false);
      setError(t('WebRTC 数据通道发生错误。', 'WebRTC DataChannel error.'));
    };
    channel.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as LockstepMessage;
        const current = gameRef.current;
        if (msg.kind !== 'orders' || !current || msg.turn !== current.turn) return;
        const parsed = fromTuples(msg.orders);
        if (!parsed) return;
        remoteRef.current = parsed;
        setWaitingPeer(committedRef.current);
        tryResolve();
      } catch {
        setError(t('收到无法解析的锁步消息。', 'Received an unreadable lockstep message.'));
      }
    };
  };

  const bindPeerLifecycle = (pc: RTCPeerConnection) => {
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        setConnected(false);
        setAuto(false);
        setError(t('P2P 连接失败或已关闭。', 'P2P connection failed or closed.'));
      } else if (state === 'disconnected') {
        setConnected(false);
        setStatus(t('对手连接中断，等待恢复…', 'Peer disconnected…'));
      }
    };
  };

  const beginMatch = (nextRole: Role, config: RoomMapConfig, opponent: string) => {
    const nextPreset = asPreset(config.preset);
    if (!nextPreset || !Number.isFinite(config.seed)) {
      setError(t('房间星图无效。', 'Room map is invalid.'));
      return;
    }
    const hazard = asHazard(config.hazardMode);
    const planets = makeMap(nextPreset, config.seed);
    const nextTopology = createTopologyForMode(planets, hazard, config.seed);
    const state = createInitialState(planets);
    roleRef.current = nextRole;
    setRole(nextRole);
    setPeerName(opponent);
    setMapConfig({ preset: nextPreset, seed: config.seed, hazardMode: hazard });
    setTopology(nextTopology);
    setGame(state);
    setSnapshot(createSnapshot(state));
    setPhase('battle');
  };

  const createRoom = async () => {
    if (!isRoomSignalingConfigured()) {
      setError(t('未配置 VITE_WORKER_API_URL，无法创建云端房间。', 'VITE_WORKER_API_URL is not configured.'));
      return;
    }
    closeConnection();
    setError('');
    setStatus(t('正在创建房间并收集 ICE…', 'Creating room and gathering ICE…'));
    const pc = new RTCPeerConnection({ iceServers: ROOM_ICE_SERVERS });
    pcRef.current = pc;
    bindPeerLifecycle(pc);
    const channel = pc.createDataChannel('pw-lockstep');
    bindChannel(channel);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    const local = pc.localDescription;
    if (!local?.sdp) throw new Error('Missing local offer.');
    const config: RoomMapConfig = { preset, seed, hazardMode };
    const roomCode = await publishRoomOffer({ offer: local, mapConfig: config, hostName: name || 'Host' });
    setCode(roomCode);
    setPhase('waiting');
    setRole('host');
    setStatus(t('等待好友提交 Answer…', 'Waiting for your friend to answer…'));
    const started = Date.now();
    const timer = window.setInterval(() => {
      void loadSignalingRoom(roomCode)
        .then(async (room) => {
          if (!room.answer?.sdp || pc.remoteDescription) return;
          window.clearInterval(timer);
          if (pollTimerRef.current === timer) pollTimerRef.current = null;
          await pc.setRemoteDescription(room.answer);
          beginMatch('host', room.mapConfig, room.guestName || t('访客', 'Guest'));
        })
        .catch((err: unknown) => {
          if (Date.now() - started > 8 * 60 * 1000) {
            window.clearInterval(timer);
            if (pollTimerRef.current === timer) pollTimerRef.current = null;
            setError(err instanceof Error ? err.message : t('房间已过期。', 'Room expired.'));
          }
        });
    }, 1000);
    pollTimerRef.current = timer;
    return timer;
  };

  const joinRoom = async (rawCode?: string) => {
    const nextCode = (rawCode ?? joinCode).trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(nextCode)) {
      setError(t('房间码必须是 6 位字母或数字。', 'Room code must be 6 letters or digits.'));
      return;
    }
    if (!isRoomSignalingConfigured()) {
      setError(t('未配置 VITE_WORKER_API_URL，无法加入云端房间。', 'VITE_WORKER_API_URL is not configured.'));
      return;
    }
    closeConnection();
    setError('');
    setStatus(t('正在读取房间 Offer…', 'Loading room offer…'));
    const room = await loadSignalingRoom(nextCode);
    if (room.answer) {
      setError(t('房间已被其他访客占用。', 'Room already has an answer.'));
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: ROOM_ICE_SERVERS });
    pcRef.current = pc;
    bindPeerLifecycle(pc);
    pc.ondatachannel = (ev) => bindChannel(ev.channel);
    await pc.setRemoteDescription(room.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc);
    const local = pc.localDescription;
    if (!local?.sdp) throw new Error('Missing local answer.');
    await publishRoomAnswer(nextCode, local, name || 'Guest');
    setCode(nextCode);
    beginMatch('guest', room.mapConfig, room.hostName || t('房主', 'Host'));
    setStatus(t('Answer 已提交，等待数据通道…', 'Answer posted. Waiting for the DataChannel…'));
  };

  useEffect(() => {
    if (!initialRoomCode) return;
    void joinRoom(initialRoomCode).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : t('加入房间失败。', 'Failed to join room.'));
    });
    // Join once from the launch hash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoomCode]);

  const commit = () => {
    const current = gameRef.current;
    const channel = channelRef.current;
    if (!current || current.winner !== null || committedRef.current) return;
    if (!channel || channel.readyState !== 'open') {
      setError(t('数据通道尚未打开。', 'DataChannel is not open yet.'));
      return;
    }
    const payload: LockstepMessage = {
      kind: 'orders',
      turn: current.turn,
      orders: toTuples(queuedRef.current),
    };
    channel.send(JSON.stringify(payload));
    committedRef.current = true;
    setWaitingPeer(!remoteRef.current);
    tryResolve();
  };

  useEffect(() => {
    if (!auto || !connected) return;
    const timer = window.setInterval(() => {
      if (!committedRef.current && gameRef.current?.winner === null) commit();
    }, 900);
    return () => window.clearInterval(timer);
  }, [auto, connected]);

  const send = (sources: readonly number[], destinationId: number, sendRatio: number) => {
    const current = gameRef.current;
    if (!current || current.winner !== null || committedRef.current) return;
    const owner = roleRef.current === 'host' ? 1 : 2;
    const next = [...queuedRef.current];
    for (const sourceId of new Set(sources)) {
      const planet = current.planets[sourceId];
      if (!planet || planet.owner !== owner || sourceId === destinationId) continue;
      const reserved = next.reduce((sum, order) => sum + (order.sourceId === sourceId ? order.ships : 0), 0);
      const ships = Math.floor((planet.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queuedRef.current = next;
    setOrders(next);
  };

  const copyLink = async () => {
    if (!code) return;
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${roomHash(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const leaveRoom = () => {
    closeConnection();
    setPhase('lobby');
    setCode(null);
    setConnected(false);
    setAuto(false);
    setGame(null);
    setSnapshot(null);
    setOrders([]);
    setSelected(new Set());
    queuedRef.current = [];
    committedRef.current = false;
    remoteRef.current = null;
    setWaitingPeer(false);
    setStatus('');
    setError('');
    if (window.location.hash.startsWith('#room=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const display = snapshot ? (role === 'guest' ? mirrorSnapshot(snapshot) : snapshot) : null;
  const localWinner: GameState['winner'] = !game || game.winner === null || game.winner === 'draw'
    ? (game?.winner ?? null)
    : ((role === 'host' ? game.winner === 1 : game.winner === 2) ? 1 : 2);

  return (
    <div className="play-root">
      <section className="panel" style={{ display: 'grid', gap: 10 }}>
        <div>
          <p className="eyebrow">FRIEND ROOM</p>
          <h2>{t('好友房间', 'Friend Room')}</h2>
          <p className="hint">{t('房主创建 6 位房间码，访客通过 #room= 链接加入，WebRTC DataChannel 锁步结算回合。', 'The host creates a 6-character code. Guests join via #room=. Turns resolve lockstep over a WebRTC DataChannel.')}</p>
        </div>
        {error && <p className="hint" role="alert">{error}</p>}
        {status && <p className="hint" role="status">{status}</p>}
        {phase === 'lobby' && (
          <div className="friend-room-grid">
            <form className="panel" onSubmit={(ev) => { ev.preventDefault(); void createRoom().catch((err: unknown) => setError(err instanceof Error ? err.message : t('创建失败。', 'Create failed.'))); }}>
              <h3>{t('创建房间', 'Create Room')}</h3>
              <div className="controls" style={{ flexWrap: 'wrap' }}>
                <label>{t('昵称', 'Name')}<input maxLength={24} value={name} onChange={(ev) => setName(ev.target.value)} /></label>
                <MapFields preset={preset} seed={seed} setPreset={setPreset} setSeed={setSeed} />
                <label>{t('地形', 'Terrain')}
                  <select value={hazardMode} onChange={(ev) => setHazardMode(ev.target.value as HazardMode)}>
                    <option value="none">{t('经典', 'Classic')}</option>
                    <option value="asteroid">{t('陨石带', 'Asteroid')}</option>
                    <option value="blackhole">{t('黑洞', 'Black Hole')}</option>
                    <option value="fog">{t('战争迷雾', 'Fog')}</option>
                  </select>
                </label>
              </div>
              <button className="primary" type="submit">{t('创建并等待好友', 'Create & Wait')}</button>
            </form>
            <form className="panel" onSubmit={(ev) => { ev.preventDefault(); void joinRoom().catch((err: unknown) => setError(err instanceof Error ? err.message : t('加入失败。', 'Join failed.'))); }}>
              <h3>{t('加入房间', 'Join Room')}</h3>
              <label>{t('6 位房间码', '6-character code')}
                <input className="mono" maxLength={6} value={joinCode} onChange={(ev) => setJoinCode(ev.target.value.toUpperCase())} placeholder="ABC123" />
              </label>
              <button className="primary" type="submit">{t('加入', 'Join')}</button>
            </form>
          </div>
        )}
        {code && (
          <div>
            <p className="room-code">{code}</p>
            <div className="controls">
              <button type="button" onClick={() => void copyLink()}>{copied ? t('已复制 #room= 链接', 'Copied #room= link') : t('复制 #room= 链接', 'Copy #room= Link')}</button>
              <span className="hint">{connected ? t('已连接', 'Connected') : t('信令中', 'Signaling')}</span>
            </div>
          </div>
        )}
      </section>
      {phase === 'battle' && display && game && mapConfig && (
        <div className="game-layout client-battle">
          <section className="panel battle-panel">
            <div className="battle-stage">
              <SpaceCanvas
                {...cosmetics}
                snapshot={display}
                preset={asPreset(mapConfig.preset) ?? 'random'}
                seed={mapConfig.seed}
                topology={topology}
                selected={selected}
                orders={orders}
                sendRatio={ratio}
                onSelect={game.winner === null ? (ids, additive) => setSelected((current) => {
                  const next = new Set(additive ? current : []);
                  for (const id of ids) {
                    if (additive && ids.length === 1 && next.has(id)) next.delete(id);
                    else next.add(id);
                  }
                  return next;
                }) : undefined}
                onSend={game.winner === null ? send : undefined}
              />
              <div className="battle-float-top">
                <div className="battle-title">
                  <span className="blue">{t('你', 'You')}</span>
                  <b className="mono">T{game.turn}{waitingPeer ? t(' · 等待对手', ' · waiting') : ''}</b>
                  <span className="red">{peerName || t('对手', 'Opponent')}</span>
                </div>
              </div>
              {game.winner !== null && (
                <div className="result-overlay">
                  <div className="panel">
                    <p className="eyebrow">LOCKSTEP</p>
                    <h2>{localWinner === 1 ? t('你赢了', 'You win') : localWinner === 2 ? t('你输了', 'You lose') : t('平局', 'Draw')}</h2>
                    <div className="controls">
                      <button className="primary" type="button" onClick={leaveRoom}>{t('返回大厅', 'Leave Room')}</button>
                    </div>
                  </div>
                </div>
              )}
              <div className="battle-float-dock">
                <div className="transport controls battle-controls">
                  <div className="segmented">
                    {ratios.map((value) => (
                      <button key={value} type="button" aria-pressed={ratio === value} onClick={() => setRatio(value)}>{value * 100}%</button>
                    ))}
                  </div>
                  <button className="primary" type="button" disabled={!connected || game.winner !== null || waitingPeer} onClick={commit}>
                    {t('提交本回合', 'Commit Turn')}
                  </button>
                  <button type="button" aria-pressed={auto} onClick={() => setAuto((value) => !value)}>{auto ? t('暂停', 'Pause') : t('自动提交', 'Auto Commit')}</button>
                </div>
              </div>
            </div>
            <WinRateBar
              p1Label={t('你', 'You')}
              p2Label={peerName || t('对手', 'Opponent')}
              p1Ships={display.stats.p1Ships}
              p2Ships={display.stats.p2Ships}
              p1Growth={display.stats.p1Growth}
              p2Growth={display.stats.p2Growth}
              turn={display.turn}
              maxTurns={game.maxTurns}
              winner={localWinner}
            />
          </section>
        </div>
      )}
    </div>
  );
}
