import { getBotById } from '../src/core/bots';
import { createBotView } from '../src/core/engine';
import {
  applyCommanderSkill,
  initStageBattle,
  MAX_SPIRE_STAGE,
  rollRelicDraft,
  SPIRE_STAGES,
  stepRoguelikeTurn,
  type RoguelikeBattleState,
} from '../src/core/roguelike';

const TEST_BOT_IDS = ['tactician', 'strategist', 'sol-champion'] as const;
const BASE_SEED = 202505;

function maybeUseCommanderSkill(battle: RoguelikeBattleState): RoguelikeBattleState {
  if (battle.game.winner !== null) return battle;

  // Prefer Mobilize when available
  if (battle.energy >= 70 && battle.skillCooldowns.mobilize === 0) {
    return applyCommanderSkill(battle, 'mobilize');
  }

  // Use EMP Freeze if enemy has multiple in-flight fleets
  const enemyFleets = battle.game.fleets.filter((f) => f.owner === 2);
  if (enemyFleets.length >= 2 && battle.energy >= 60 && battle.skillCooldowns['emp-freeze'] === 0) {
    return applyCommanderSkill(battle, 'emp-freeze');
  }

  // Use Warp Surge if we have multiple in-flight fleets
  const myFleets = battle.game.fleets.filter((f) => f.owner === 1);
  if (myFleets.length >= 2 && battle.energy >= 50 && battle.skillCooldowns['warp-surge'] === 0) {
    return applyCommanderSkill(battle, 'warp-surge');
  }

  return battle;
}

function runSpireForBot(playerBotId: string, baseSeed: number): void {
  const playerBot = getBotById(playerBotId);
  const ownedRelics: string[] = [];
  let wins = 0;

  console.log(`\n========================================================================`);
  console.log(`  SPIRE CHECK: ${playerBot.info.id} (Lv.${playerBot.info.level}) — ${playerBot.info.name}`);
  console.log(`========================================================================`);
  console.log('Floor  EnemyBot              P2Ships  Result  Turns  RelicDrafted');
  console.log('-----  --------------------  -------  ------  -----  -------------------');

  for (let stage = 1; stage <= MAX_SPIRE_STAGE; stage++) {
    const stageDef = SPIRE_STAGES[stage - 1];
    let battle = initStageBattle(stage, ownedRelics, baseSeed + stage * 101);
    const enemyBot = getBotById(battle.botId);

    while (battle.game.winner === null) {
      battle = maybeUseCommanderSkill(battle);
      const p1View = createBotView(battle.game, 1);
      const p2View = createBotView(battle.game, 2);
      const p1Orders = playerBot.decideOrders(p1View);
      const p2Orders = enemyBot.decideOrders(p2View);
      battle = stepRoguelikeTurn(battle, p1Orders, p2Orders);
    }

    const won = battle.game.winner === 1;
    if (won) wins += 1;

    let drafted = '-';
    if (won && stage < MAX_SPIRE_STAGE) {
      const choices = rollRelicDraft(ownedRelics, baseSeed + stage * 313);
      if (choices.length > 0) {
        // Pick first available relic from draft
        ownedRelics.push(choices[0].id);
        drafted = choices[0].id;
      }
    }

    const resultLabel = won ? 'WIN' : battle.game.winner === 'draw' ? 'DRAW' : 'LOSS';
    console.log(
      `${String(stage).padStart(2)}/20  ` +
        `${battle.botId.padEnd(20)}  ` +
        `${String(stageDef.enemyStartingShips).padStart(7)}  ` +
        `${resultLabel.padEnd(6)}  ` +
        `${String(battle.game.turn).padStart(5)}  ` +
        `${drafted}`
    );
  }

  console.log(
    `\nSummary for ${playerBot.info.id}: ${wins}/${MAX_SPIRE_STAGE} floors cleared | Relics (${ownedRelics.length}): ${ownedRelics.join(', ')}\n`
  );
}

function main(): void {
  const start = Date.now();
  for (const botId of TEST_BOT_IDS) {
    runSpireForBot(botId, BASE_SEED);
  }
  console.log(`Spire check completed in ${Date.now() - start}ms.`);
}

main();
