import { ALL_BOTS } from '../src/core/bots';
import { simulateMatch } from '../src/core/engine';
import { getMapByPreset } from '../src/core/mapGenerator';
import type { MapPresetId } from '../src/core/types';

interface ArenaMapConfig {
  preset: MapPresetId;
  seed: number;
}

const ARENA_MAPS: ArenaMapConfig[] = [
  { preset: 'random', seed: 2010 },
  { preset: 'spiral-galaxy', seed: 4242 },
  { preset: 'nebula-ring', seed: 7777 },
  { preset: 'twin-archipelago', seed: 9001 },
];

const INITIAL_ELO = 1200;
const K_FACTOR = 24;

function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

function runArena(): void {
  const bots = ALL_BOTS;
  const n = bots.length;

  const elo = new Map<string, number>();
  const wins = new Map<string, number>();
  const draws = new Map<string, number>();
  const losses = new Map<string, number>();
  const totalTurns = new Map<string, number>();
  const gamesPlayed = new Map<string, number>();

  // Head-to-head: h2h[i][j] = { w, d, l } from bot i's perspective against bot j
  const h2h: Array<Array<{ w: number; d: number; l: number }>> = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => ({ w: 0, d: 0, l: 0 }))
  );

  for (const bot of bots) {
    elo.set(bot.info.id, INITIAL_ELO);
    wins.set(bot.info.id, 0);
    draws.set(bot.info.id, 0);
    losses.set(bot.info.id, 0);
    totalTurns.set(bot.info.id, 0);
    gamesPlayed.set(bot.info.id, 0);
  }

  const prebuiltMaps = ARENA_MAPS.map((m) => ({
    ...m,
    planets: getMapByPreset(m.preset, m.seed),
  }));

  const startMs = Date.now();
  let totalMatches = 0;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const botA = bots[i];
      const botB = bots[j];

      for (const map of prebuiltMaps) {
        // 2 games per map: swap P1 / P2 sides => 8 games per pair
        const pairings: Array<[typeof botA, typeof botB, boolean]> = [
          [botA, botB, false],
          [botB, botA, true],
        ];

        for (const [p1, p2, swapped] of pairings) {
          const result = simulateMatch(map.planets, p1, p2, {
            maxTurns: 200,
            recordHistory: false,
          });
          totalMatches += 1;

          let scoreA = 0.5;
          if (result.winner === 1) {
            scoreA = swapped ? 0 : 1;
          } else if (result.winner === 2) {
            scoreA = swapped ? 1 : 0;
          }
          const scoreB = 1 - scoreA;

          const idA = botA.info.id;
          const idB = botB.info.id;

          if (scoreA === 1) {
            wins.set(idA, (wins.get(idA) ?? 0) + 1);
            losses.set(idB, (losses.get(idB) ?? 0) + 1);
            h2h[i][j].w += 1;
            h2h[j][i].l += 1;
          } else if (scoreA === 0) {
            losses.set(idA, (losses.get(idA) ?? 0) + 1);
            wins.set(idB, (wins.get(idB) ?? 0) + 1);
            h2h[i][j].l += 1;
            h2h[j][i].w += 1;
          } else {
            draws.set(idA, (draws.get(idA) ?? 0) + 1);
            draws.set(idB, (draws.get(idB) ?? 0) + 1);
            h2h[i][j].d += 1;
            h2h[j][i].d += 1;
          }

          gamesPlayed.set(idA, (gamesPlayed.get(idA) ?? 0) + 1);
          gamesPlayed.set(idB, (gamesPlayed.get(idB) ?? 0) + 1);
          totalTurns.set(idA, (totalTurns.get(idA) ?? 0) + result.turns);
          totalTurns.set(idB, (totalTurns.get(idB) ?? 0) + result.turns);

          const rA = elo.get(idA) ?? INITIAL_ELO;
          const rB = elo.get(idB) ?? INITIAL_ELO;
          const eA = expectedScore(rA, rB);
          const eB = 1 - eA;
          elo.set(idA, rA + K_FACTOR * (scoreA - eA));
          elo.set(idB, rB + K_FACTOR * (scoreB - eB));
        }
      }
    }
  }

  const elapsedMs = Date.now() - startMs;

  console.log('\n========================================================================');
  console.log('  PLANET WARS REBORN — 6-TIER AI ARENA BENCHMARK');
  console.log(`  Maps: ${ARENA_MAPS.map((m) => `${m.preset}#${m.seed}`).join(', ')}`);
  console.log(`  Matches: ${totalMatches} (${ARENA_MAPS.length * 2} games/pair, sides swapped) in ${elapsedMs}ms`);
  console.log('========================================================================\n');

  const leaderboard = [...bots].sort(
    (a, b) => (elo.get(b.info.id) ?? INITIAL_ELO) - (elo.get(a.info.id) ?? INITIAL_ELO)
  );

  console.log(
    'Rank  Bot                          Elo     W    D    L    Win%    AvgTurns'
  );
  console.log(
    '----  ---------------------------  ------  ---  ---  ---  ------  --------'
  );

  leaderboard.forEach((bot, idx) => {
    const id = bot.info.id;
    const w = wins.get(id) ?? 0;
    const d = draws.get(id) ?? 0;
    const l = losses.get(id) ?? 0;
    const g = gamesPlayed.get(id) ?? 1;
    const winPct = (((w + d * 0.5) / g) * 100).toFixed(1);
    const avgT = ((totalTurns.get(id) ?? 0) / g).toFixed(1);
    const rating = Math.round(elo.get(id) ?? INITIAL_ELO);

    console.log(
      `${String(idx + 1).padEnd(4)}  ${bot.info.id.padEnd(11)} (Lv.${bot.info.level})`.padEnd(35) +
        `${String(rating).padStart(6)}  ` +
        `${String(w).padStart(3)}  ${String(d).padStart(3)}  ${String(l).padStart(3)}  ` +
        `${(winPct + '%').padStart(6)}  ${avgT.padStart(8)}`
    );
  });

  console.log('\nHead-to-Head Win Rate Matrix (Row vs Col):');
  const colHeader = '            ' + bots.map((b) => b.info.id.slice(0, 8).padStart(9)).join('');
  console.log(colHeader);
  for (let i = 0; i < n; i++) {
    let row = bots[i].info.id.slice(0, 10).padEnd(12);
    for (let j = 0; j < n; j++) {
      if (i === j) {
        row += '        -';
      } else {
        const cell = h2h[i][j];
        const total = cell.w + cell.d + cell.l;
        const pct = total > 0 ? (((cell.w + cell.d * 0.5) / total) * 100).toFixed(0) : '0';
        row += `${pct}%`.padStart(9);
      }
    }
    console.log(row);
  }
  console.log('');
}

runArena();
