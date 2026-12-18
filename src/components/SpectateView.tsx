import { useState, type ChangeEvent } from 'react';
import {
  DEFAULT_MAX_TURNS,
  computeStats,
  createBotView,
  createInitialState,
  createSnapshot,
  stepTurn,
  type MatchResult,
} from '../core/engine';
import { recordSpectateMatch, type ProgressionUpdateResult } from '../core/progression';
import {
  createCompactReplay,
  deleteLocalReplay,
  estimateReplayBytes,
  exportReplayJson,
  importReplayJson,
  loadLocalReplays,
  reconstructReplaySnapshots,
  saveLocalReplay,
  type CompactReplay,
} from '../core/replay';
import type { Order, TurnSnapshot } from '../core/types';
import { ALL_BOTS, getBotById, makeMap, type Preset, type SpectateConfig } from './gameSetup';
import { BotSelect, MapFields } from './Controls';
import { Modal } from './Modal';
import { Replay, type Cosmetics } from './Replay';

interface SpectateMatch {
  blue: string;
  red: string;
  preset: Preset;
  result: MatchResult;
  replay: CompactReplay;
}

const defaults: SpectateConfig = {
  blueId: ALL_BOTS[0].info.id,
  redId: (ALL_BOTS[1] ?? ALL_BOTS[0]).info.id,
  preset: 'random',
  seed: 2010,
};

const toTuples = (list: readonly Order[]): [number, number, number][] =>
  list
    .map((o) => [o.sourceId, o.destinationId, Math.floor(o.ships)] as [number, number, number])
    .filter(([src, dst, ships]) => src !== dst && Number.isFinite(ships) && ships > 0);

function run(config: SpectateConfig): SpectateMatch {
  const blue = getBotById(config.blueId);
  const red = getBotById(config.redId);
  let state = createInitialState(makeMap(config.preset, config.seed), DEFAULT_MAX_TURNS);
  const history: TurnSnapshot[] = [createSnapshot(state)];
  const orders: CompactReplay['orders'] = [];

  while (state.winner === null) {
    const p1Orders = blue.decideOrders(createBotView(state, 1));
    const p2Orders = red.decideOrders(createBotView(state, 2));
    const p1Tuples = toTuples(p1Orders);
    const p2Tuples = toTuples(p2Orders);
    if (p1Tuples.length || p2Tuples.length) {
      orders.push({ t: state.turn, p1: p1Tuples, p2: p2Tuples });
    }
    state = stepTurn(state, p1Orders, p2Orders);
    history.push(createSnapshot(state));
  }

  const finalStats = computeStats(state.planets, state.fleets);
  const winner = state.winner ?? 'draw';
  const result: MatchResult = {
    winner,
    turns: state.turn,
    history,
    finalStats,
  };
  const replay = createCompactReplay({
    preset: config.preset,
    seed: config.seed,
    maxTurns: state.maxTurns,
    p1Name: blue.info.name,
    p2Name: red.info.name,
    winner,
    totalTurns: state.turn,
    orders,
  });

  return { blue: blue.info.name, red: red.info.name, preset: config.preset, result, replay };
}

function replayToMatch(replay: CompactReplay): SpectateMatch {
  const history = reconstructReplaySnapshots(replay);
  const last = history[history.length - 1];
  return {
    blue: replay.p1Name,
    red: replay.p2Name,
    preset: replay.preset,
    result: {
      winner: replay.winner,
      turns: replay.totalTurns,
      history,
      finalStats: last.stats,
    },
    replay,
  };
}

function downloadJson(replay: CompactReplay) {
  const blob = new Blob([exportReplayJson(replay)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pw-replay-${replay.preset}-${replay.seed}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SpectateView({
  initialConfig,
  cosmetics,
  onProgress,
}: {
  initialConfig?: SpectateConfig;
  cosmetics: Cosmetics;
  onProgress: (r: ProgressionUpdateResult) => void;
}) {
  const [config, setConfig] = useState(initialConfig ?? defaults);
  const [match, setMatch] = useState<SpectateMatch | null>(() => (initialConfig ? run(initialConfig) : null));
  const [session, setSession] = useState(0);
  const [savedMsg, setSavedMsg] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [replays, setReplays] = useState<CompactReplay[]>(loadLocalReplays);
  const [pasteJson, setPasteJson] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  function simulate(settings: SpectateConfig) {
    setMatch(run(settings));
    setSession((n) => n + 1);
    setSavedMsg(false);
    onProgress(recordSpectateMatch());
  }

  function handleSaveCurrent() {
    if (!match) return;
    const next = saveLocalReplay(match.replay);
    setReplays(next);
    setSavedMsg(true);
  }

  function handleLoadReplay(replay: CompactReplay) {
    setMatch(replayToMatch(replay));
    setSession((n) => n + 1);
    setSavedMsg(false);
    setLibraryOpen(false);
  }

  function handleDeleteReplay(id: string) {
    setReplays(deleteLocalReplay(id));
  }

  function tryImport(raw: string) {
    const parsed = importReplayJson(raw);
    if (!parsed) {
      setImportError('无效的录像 JSON 格式或超出 512 KB 限制。');
      return;
    }
    setImportError(null);
    setPasteJson('');
    handleLoadReplay(parsed);
  }

  function handleFileImport(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        tryImport(reader.result);
      }
    };
    reader.readAsText(file);
    ev.target.value = '';
  }

  const replayKb = match ? (estimateReplayBytes(match.replay) / 1024).toFixed(1) : '0.0';

  return (
    <>
      <section className="panel setup controls">
        <BotSelect label="蓝方指挥官" value={config.blueId} onChange={(blueId) => setConfig((c) => ({ ...c, blueId }))} />
        <BotSelect label="红方指挥官" value={config.redId} onChange={(redId) => setConfig((c) => ({ ...c, redId }))} />
        <MapFields
          preset={config.preset}
          seed={config.seed}
          setPreset={(preset) => setConfig((c) => ({ ...c, preset }))}
          setSeed={(seed) => setConfig((c) => ({ ...c, seed }))}
          onRandom={(seed) => simulate({ ...config, seed, preset: 'random' })}
        />
        <button className="primary" onClick={() => simulate(config)}>
          模拟并生成回放
        </button>
        {match && (
          <>
            <button onClick={handleSaveCurrent}>
              {savedMsg ? '✓ 已保存录像' : `💾 保存录像 (${replayKb} KB)`}
            </button>
            <button onClick={() => downloadJson(match.replay)}>📤 导出 .json</button>
          </>
        )}
        <button
          onClick={() => {
            setReplays(loadLocalReplays());
            setImportError(null);
            setLibraryOpen(true);
          }}
        >
          📼 录像库 / 导入 ({replays.length})
        </button>
      </section>

      {match ? (
        <Replay
          key={session}
          match={match.result}
          blue={match.blue}
          red={match.red}
          preset={match.preset}
          cosmetics={cosmetics}
        />
      ) : (
        <section className="panel standby">
          <p className="eyebrow">SIMULATOR STANDBY</p>
          <h2>赛博斗蛐蛐</h2>
          <p>选择两位 AI 指挥官，预演整场对局后逐回合查看，或从录像库加载历史录像。</p>
        </section>
      )}

      {libraryOpen && (
        <Modal title="录像库 / 导入" onClose={() => setLibraryOpen(false)}>
          <div className="replay-library">
            <p className="eyebrow">SAVED REPLAYS ({replays.length})</p>
            {replays.length === 0 ? (
              <p className="hint">暂无本地保存的录像。对局后点击“保存录像”即可在此回看。</p>
            ) : (
              <div className="replay-list">
                {replays.map((r) => {
                  const kb = (estimateReplayBytes(r) / 1024).toFixed(1);
                  const winLabel = r.winner === 1 ? `${r.p1Name} 胜` : r.winner === 2 ? `${r.p2Name} 胜` : '平局';
                  return (
                    <div key={r.id} className="replay-item">
                      <div>
                        <strong>
                          <span className="blue">{r.p1Name}</span> vs <span className="red">{r.p2Name}</span>
                        </strong>
                        <p className="mono hint">
                          {r.totalTurns} 回合 · {winLabel} · {kb} KB · #{r.seed}
                        </p>
                      </div>
                      <div className="controls">
                        <button className="primary" onClick={() => handleLoadReplay(r)}>
                          载入回放
                        </button>
                        <button onClick={() => downloadJson(r)}>导出</button>
                        <button onClick={() => handleDeleteReplay(r.id)}>删除</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <hr className="replay-divider" />
            <p className="eyebrow">IMPORT .JSON</p>
            <label>
              选择 .json 录像文件
              <input type="file" accept=".json,application/json" onChange={handleFileImport} />
            </label>
            <label>
              或粘贴录像 JSON
              <textarea
                rows={4}
                placeholder='{"id":"rep_...","version":1,...}'
                value={pasteJson}
                onChange={(e) => setPasteJson(e.target.value)}
              />
            </label>
            {importError && <p className="red">{importError}</p>}
            <div className="controls">
              <button className="primary" disabled={!pasteJson.trim()} onClick={() => tryImport(pasteJson)}>
                导入并播放
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
