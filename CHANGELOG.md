# Changelog

All notable changes to **Planet Wars Reborn** are documented in this file.

## [v2.1.2] - 2026-12-19

### Changed & Fixed
- **1-to-1 2D↔3D Skin Fidelity (`SpaceCanvas3D.tsx`)**:
  - **7 Fleet Skins**: Converted the exact 2D `bakeShip()` polygon silhouettes into cached bevelled `THREE.ExtrudeGeometry` hulls with bright dorsal cockpits and signature details (`valkyrie` twin rear engine pods, `trident` 3 dorsal spears, `crescent` plasma diamond core, `phoenix` golden tail plume, `starwing` X-wing foils, `lance`, `chevron`). Changing `fleetSkinId` swaps in-flight meshes cleanly without leaking shared resources.
  - **8 Planet Skins**: Aligned every 3D planet skin with its 2D twin — `terrestrial` (continent/ocean bumpMap + rotating cloud layer), `cyber-grid` (faction wireframe cage), `crystal-core` (translucent faceted outer shell + glowing inner crystal), `dyson-ring` (dual intersecting golden megastructure rings with energy nodes), `volcanic-forge` (charred basalt + lava `emissiveMap`), `saturn-halo` (dual translucent rings), `quantum-orb` (3 orthogonal orbiting rings with electron beads), and `citadel-hex` (hex-armored dodecahedron + bastion ring with 6 turret lugs).
- **Floating Callout Overlap Fix (`index.css`)**: Moved `.canvas-callout` from `top: 46px; z-index: 4` to `top: 96px; z-index: 12` so in-battle callouts sit cleanly below the top battle metrics bar.
- **3D Asteroid Belt, 3D Fog of War & Center-Planet Offset (`roguelike.ts`, `SpaceCanvas3D.tsx`)**: Fixed `createTopologyForMode` collapsing asteroid belts to `radius = 0` on maps with a central planet (searches 8 open-space offsets, min radius `2.0`); upgraded 3D asteroid belt with an amber hazard disc and 24 tumbling/orbiting `DodecahedronGeometry` rocks; added real 3D A+B Fog of War (`320×320` RTS dark shroud with radial cutouts + violet `ShapeGeometry` jamming nebula polygons).
- **Quick Play Supernova & Instant Terrain Apply (`PlayView.tsx`)**: Added a `💥 超新星爆发 (T25)` checkbox toggle with eruption VFX/audio/callout; terrain & rule selectors now apply immediately on change.
- **2v2 Terrain/3D Rules & PvP Random Terrain (`CoopView.tsx`, `coop.ts`, `WorkshopView.tsx`)**: Added terrain & True 3D (XYZ) selectors to 2v2 Co-op (with full `topology` support in `createCoopBotView` / `stepCoopTurn`), and added/defaulted `🎲 随机地形` (`'random'`) in PvP Star Arena.

## [v2.1.1] - 2026-12-19

### Added
- **3D Combat Audio, Spark Explosions & Camera Shake (`SpaceCanvas3D.tsx`)**: Connected `soundEngine.playLaunch()`, `playImpact()`, and `playCapture()` to 3D turn transitions; added a 96-mesh pooled 3D spark burst system, expanded `shockwavePool` to 48 rings, and decaying camera shake on impacts, captures, and mid-air interceptions.
- **Commander Skill Instant Tooltips & 2D/3D Skill VFX (`RoguelikeView.tsx`, `SpaceCanvas.tsx`, `SpaceCanvas3D.tsx`, `index.css`)**: Added instant hover/focus `.skill-tooltip` cards visible even when buttons are disabled; added themed shockwave rings, sparks, and radial `.skill-flash` screen pulses for `warp-surge` (cyan), `emp-freeze` (violet + shake), and `mobilize` (emerald).

## [v2.1.0] - 2026-12-19

### Added
- **True 3D `(x, y, z)` Space Coordinates (`types.ts`, `engine.ts`, `mapGenerator.ts`, `roguelike.ts`)**: Added optional `z?: number` to `Planet`, upgraded `planetDistance(a, b)` to 3D Euclidean distance when `z` is present (100% backward compatible with 2D), exported symmetric `assign3DElevation(planets, seed, maxZ = 4.5)`, enabled `space3d: true` on Spire F24/F28/F34/F35, and added toggles in Quick Play (`⚙️ 自定义战局`) and Custom Challenge (`#challenge=`).
- **Head-on Lane Fleet Interception (`fleetIntercept`)**: Exported `resolveHeadOnInterceptions` so opposing fleets on the exact same reverse lane collide mid-flight and cancel `min(ships1, ships2)` with `InterceptEvent` shockwave VFX; enabled on Spire F22/F27/F32/F35, added standalone toggles in Quick Play & Challenge Editor, exposed via `view.rules`, and upgraded `solChampion` / `deepseekBlitz` to counter-intercept threatening incoming fleets.
- **3D Visual & Control Overhaul (`SpaceCanvas3D.tsx`, `MapToolbar.tsx`, `SpaceCanvas.tsx`)**: Added Fresnel atmosphere rim `ShaderMaterial`, `512×256` periodic value-noise procedural planet textures with bump maps and rotating `terrestrial` clouds, additive ion thruster trails on all 7 3D spacecraft skins, pooled mid-air interception shockwave rings/sparks in both 3D and 2D, right-click drag orbit on empty space, and an explicit `🔄 旋转 / 🔄 Orbit` toolbar toggle.

### Fixed
- **120Hz 3D Fleet Stutter (`SpaceCanvas3D.tsx`)**: Replaced hardcoded `elapsed += 16` with real `performance.now()` delta time (`dt` clamped to `[0, 50]` ms) and added smooth final-hop landing interpolation so fleets glide into target planets before despawning.
- **Star Arena Duplicate Map (`WorkshopView.tsx`)**: Removed the duplicate `{live && <PlayView ... />}` render block so Star Arena displays a single live star map while preserving `blueLabel` and `onFinish` reporting.
- **2v2 Co-op Fullscreen Layout (`CoopView.tsx`)**: Migrated `2v2 合作` to the fullscreen floating-HUD layout with a collapsible `📋 2v2 战况` drawer, eliminating the old 2-column cramped layout and right-edge scoreboard text clipping.

## [v2.0.1] - 2026-12-19

### Changed & Fixed
- **Three.js 3D Star Map Rewrite & 60 FPS Optimization (`SpaceCanvas3D.tsx`, `index.css`)**:
  - **Zero-stutter scene sync**: Eliminated unconditional `dirtyRef` rebuilds on hover/zoom/pan/orbit; reused one offscreen `<canvas>` & `CanvasTexture` per planet label; precomputed fog emitters once per sync (`O(N)`); cached shared geometries, procedural skin textures, and lightweight `MeshLambertMaterial`/`MeshPhongMaterial` instances; capped DPR at `1.5`; throttled hover raycasts to `32ms`; removed heavy `backdrop-filter: blur(...)` over the WebGL canvas on floating HUD overlays.
  - **Real 3D `(x, y, z)` coordinates & orbital camera**: Deterministic planet elevations (`[-1.8, +1.8]`) with Homeworld-style vertical tether stems, base rings, subtle `y = 0` tactical grid, smooth `Alt+drag` / `Shift+right-drag` orbital camera (`yaw`/`pitch` clamped `18°–78°`), and tangent-oriented 3D parabolic fleet arcs.
  - **All 8 Planet Skins & 7 Fleet Skins in 3D**: Distinct procedural 3D models & cached textures for `terrestrial`, `cyber-grid`, `crystal-core`, `dyson-ring`, `volcanic-forge`, `saturn-halo`, `quantum-orb`, `citadel-hex`, and directional 3D spacecraft meshes for `chevron`, `lance`, `starwing`, `crescent`, `valkyrie`, `trident`, `phoenix`.

## [v2.0.0] - 2026-12-19

### Added
- **Phase A — Fullscreen Client-Grade Game Shell (`TitleScreen.tsx`, `App.tsx`, `PlayView.tsx`, `RoguelikeView.tsx`)**:
  - Locked `100vw × 100vh` client game viewport with webpage `<header>` / `.page-heading` / `<footer>` chrome removed from active play and title screen.
  - **Live Animated Title Screen**: Full-viewport live AI vs AI background battle (`sol-champion` vs `deepseek-blitz`), centered sci-fi title with 3 primary CTAs (`Cosmic Spire · 35F`, `Quick Play · 1v1 / 2v2`, `Arena & Friends`), corner Rank/XP chip, and compact utility shortcuts.
  - **Floating Battle HUD**: Ultra-slim ~44px top HUD bar (`⌂ Menu`, compact mode pills, utility actions), floating top-center battle metrics/turn strip, bottom-center send/skill dock, and collapsible Tactical Feed drawer (`📋 战况 / Feed`, default collapsed) so 85–90% of the viewport is star map.
- **Phase B — Three.js 3D Galactic Star Map & `3D / 2D` Toggle (`SpaceCanvas3D.tsx`, `SpaceCanvas.tsx`, `MapToolbar.tsx`)**:
  - Code-split lazy-loaded Three.js WebGL renderer (`pw_render_mode_v1`, default `3d` with automatic fallback to `2d` on WebGL failure).
  - Tactical ~32° tilted `PerspectiveCamera` with dynamic map-bounds auto-fit (supporting 36–52 planet Mega-Galaxy maps), rotating lit 3D planet spheres, orbital growth/selection/wonder rings, parabolic-arc fleets, black-hole accretion disk, hyperspace beams, asteroid belt torus, fog-of-war shroud & jamming clouds, planet heatmap rings, crisp screen-projected HTML ship labels, raycast click/drag-to-send preview arcs, and 3D-to-screen box selection.
- **Phase C — Custom Challenge Editor (`#challenge=`) & WebRTC P2P 1v1 Friend Room (`challenge.ts`, `ChallengeView.tsx`, `p2pRoom.ts`, `FriendRoomView.tsx`, `worker/src/index.ts`)**:
  - Visual builder for shareable `#challenge=` challenges (Map Preset, Seed, Terrain, 30 Opponent Bots, Enemy Starting Ships, Extra Colonies, Max Turns, optional Act VII laws, Title & Note) that auto-launch into a live battle when opened.
  - Lightweight WebRTC P2P 1v1 Friend Room using Cloudflare Worker KV signaling (`POST /api/room`, `GET /api/room/:code`, `POST /api/room/:code/answer`, 600s TTL), native `RTCPeerConnection` + `RTCDataChannel` lockstep turn sync, `#room=<CODE>` auto-join links, disconnect/error handling, rematch, and clean Leave Room teardown.

### Fixed (Gemini Hydrogen Medium Review)
- `SpaceCanvas3D.tsx`: Immediate scene sync on non-snapshot prop changes (`selected`, `orders`, `guideArrow`, `planetHeatmap`, `wonders`, cosmetics), fixed inverted/unclamped 3D panning, added pointercancel safety, ground-plane drag preview arcs, fog-of-war tooltip masking, and dynamic map-bounds camera distance.
- `FriendRoomView.tsx`: Proper polling interval & `RTCPeerConnection`/`RTCDataChannel` cleanup on unmount/retry/leave, `onconnectionstatechange`/`onerror` handling, runtime tuple validation in `fromTuples()`, and post-match Leave Room button.
- `src/index.css`: Repositioned `.client-battle .camera-reset` and `.canvas-tag` so controls are never obscured by `.battle-float-dock` or `.setup-overlay`.
- `TitleScreen.tsx` & `ChallengeView.tsx`: Direct `2D / 3D` toggle on the Title Screen; `NaN` guards on numeric inputs, black-hole route blocking in `send()`, and global `keydown` guards against open dialogs.

## [v1.6.0] - 2026-12-19

### Added
- **3-Step Interactive Live Tutorial (`PlayView` + `SpaceCanvas`)**: First-time visitors jump straight into a playable star map with no text-wall modal. A pulsing animated guide arrow (`guideArrow`) on the canvas directs players through **1. Drag to Launch → 2. Capture & Grow → 3. Crush Enemy**, with a skip button and replayable via the header `新手引导 / Guide` button.
- **Floating In-Battle Callouts & Ceremonial Mission Report**: Added animated pop-in callouts on the canvas (`canvas-callout`) for enemy planet captures, high-growth core captures, first tutorial capture, and fleet-power overtakes; upgraded the end-of-match overlay with a 3-card `.report-stats-grid` (`Turns`, `Captures`, `Ships Sent`) and a primary `Enter 35F Cosmic Spire` CTA on victory.

### Changed
- **Slim 5-Entry Navigation + Sub-Mode Strip (`App.tsx`)**: Consolidated the 9 top-level tabs into 5 game-first entries (`🚀 Quick Play | ⚔️ Cosmic Spire | 🏟️ Arena | 🏆 Ranks & Profile | 🧪 Geek Lab`) with a compact `.sub-nav-strip` underneath when switching sub-modes, tucking `Script Workshop` and `AI Benchmark` into `Geek Lab` without removing any feature.
- **Streamlined Quick-Play Bar & Auto-Start (`PlayView.tsx`)**: Replaced the dense default toolbar with 4 one-click difficulty pills (`🟢 Rookie / 🔵 Standard / 🟣 Master / 🔴 Grandmaster`), a `🎲 New Map` button, and a collapsible `⚙️ Custom Match` drawer; first manual fleet launch on turn 0 now automatically starts real-time playback.
- **Updated Guide Copy**: Fixed stale `200 turns` copy in `OnboardingModal.tsx` to `500 turns`.

## [v1.5.1] - 2026-12-19

### Added
- **NG+ Heirloom Relic Inheritance & Auto-Default to Next Cycle**: Clearing Floor 35 now persists and carries over your top 2 highest-level core relics (preserving Lv.1–3) into the next cycle, defaults the cycle selector & victory CTA directly to `NG+1` / `NG+(N+1)`, and previews inherited heirlooms on the clear screen.
- **Stage-Progressive NG+ & Uncapped Boss Escalation**: Calibrated transparent NG+ scaling (`stageScale` from `0.35×` on F1 to `1.0×` on F35) so early floors stay clearable while late-act Bosses scale quadratically in ships, gain up to `+14` growth and up to **10 starting colonies** (breaking the previous 3-colony cap), thicken neutral garrisons, and promote AI tiers up to `T9` (calibrated for an ~NG+8–10 wall for top bots).
- **NG+ Scaling Documentation & Tooltips**: Added hover tooltips on the Spire cycle selector and `🔥 NG+N` badge, plus a dedicated NG+ heirloom & transparent escalation card in the `📖 玩法与 API 百科` modal.

### Fixed
- **Mega-Galaxy Auto-Fit Camera & Zoom Controls (`SpaceCanvas.tsx`)**: Replaced hardcoded `(15, 15)` / `33` camera framing with dynamic planet bounding-box calculation (`updateMapBounds`) so 36–52 planet Mega-Galaxy maps fit completely inside the viewport at default `100%` zoom, centered decorative rings, scaled pan limits proportionally, and aligned `−`/`+` buttons to `65%–250%`.
- **Rules & API Guide Modal Overflow (`RoguelikeView.tsx`)**: Constrained the modal grid track to `minmax(0, 1fr)`, applied `minWidth: 0; maxWidth: 100%; overflowWrap: anywhere` across all cards, and wrapped the long `orders.push(...)` snippet line so content no longer clips past the right modal edge.
- **Invalid F23/F24 Bot IDs**: Replaced invalid `hydrogen-lance` / `deepseek-bocchi` references on F23/F24 with `hydrogen-minimax` / `deepseek-bocsimacko`.

## [v1.5.0] - 2026-12-19

### Added
- **35-Floor Cosmic Spire (Acts VI & VII) & Infinite NG+**:
  - **Act VI · Mega-Galaxy (F26–F30)**: Expanding starfield maps from **36 → 52 planets** (`generateMegaGalaxyMap`), explicit high-growth central cores (`growthRate = 8–10`), visible enemy twin/triple homeworlds, and a 120-turn blitz limit on F29.
  - **Act VII · Lawbreaker Protocol (F31–F35)**: Dynamic laws — Golden Bounty Planets, EM Silence (per-turn order cap), Population Overload (planet ship cap), Solar Flares, and Neutral Awakening — all transparently exposed via `view.rules` (`BotGameRules`), keeping all 30 built-in bots & existing uploaded scripts 100% compatible.
  - **Infinite NG+ Cycle**: Clearing F35 unlocks `NG+1`, `NG+2`, ... with transparent enemy escalation (extra colonies, higher starting ships & growth rates) and `NG+N · F35` ranking on the Spire Ladder.
  - **Rules & API Guide Modal**: Added `📖 玩法与 API 百科` in Roguelike Spire (with a copyable `view.rules` starter snippet) and updated Workshop API documentation.
- **32 Upgradeable Relics across 8 Archetypes**: Expanded from 16 to 32 relics with new **Swarm (`swarm`)** and **Singularity (`singularity`)** archetypes, Lv.1 → Lv.2 → Lv.3 upgrades directly inside the 3-choice draft, 2pt/4pt archetype build synergies, and 1 free reroll per draft.
- **A+B Hybrid Fog of War**: Replaced hard blue radar circles with a classic RTS soft-edged dark shroud carved out by friendly planets & in-flight fleets, layered with random irregular jamming nebula polygons (`FOG_JAMMING_CLOSE_RANGE = 2.6`).

### Changed & Removed
- **All-Live Interactive Modes**: Unified PvE, 2v2, Spire, Star Arena (1-click auto-start on match found), Spectate (live override by default), and Workshop local test onto real-time `<PlayView>` with instant human intervention; kept a dedicated `Instant Sim + Heatmap` button in Workshop.
- **500-Turn Default Cap**: Raised `DEFAULT_MAX_TURNS` from `200` to `500` (local Arena round-robin benchmarks stay at `250`).
- **340-Point Workshop Tactical Budget**: Enforced `STRATEGY_BUDGET = 3.4` across the 5 core tactical sliders in both UI and `normalizeStrategyConfig`.
- **Lobby Tab Reorganization**: Grouped the 9 top navigation tabs into 3 visual zones with subtle dividers (`Play | Scripts & Arena | Leaderboards & Profile`).
- **Removed** overlapping Starlight Talent Tree and King of the Hill (`koth`) mode.

## [v1.4.0] - 2026-12-18

### Added
- **Starlight Talent Tree & Mercy Rule**: Added a 3-branch × 9-node Starlight Talent Tree (`econ-*`, `tac-*`, `nav-*`) with 100% refund reset, 0-talent Pure Mode toggle, relic rerolls & 4-choice draft, plus a 5-turn Mercy Rule (`>= 5x` ships & `>= 80%` planets) to end crushing Spire wins early.
- **King of the Hill (`koth`) Mode**: Added a central 0-growth beacon planet mode where holding the beacon awards +1 capture point per turn (first to 60 points wins, or highest score at turn limit).
- **Spire Ladder Leaderboard**: Added `GET/POST /api/spire-leaderboard` on the Cloudflare Worker and a dedicated 3-tab leaderboard switcher (`PVE`, `Spire Ladder`, `PVP`), with auto-submission on Spire clear and legacy `highestSpireFloor` backfill.
- **2v2 Blue Pilot & Co-Pilot Override**: Added a Blue Pilot script selector in 2v2 Co-op and player-priority order merging (`manualOrders` take precedence while AI skips `manualSources`) across Play, Roguelike Spire, and 2v2.

### Changed & Fixed
- **Commander Skill Rebalance**: Tuned starting energy (`25`), per-turn energy (`8`), `stellar-bank` (`+4`), `warp-surge` (`65`, cd `8`), `emp-freeze` (`75`, cd `10`, top 3 largest enemy fleets), and `mobilize` (`85`, cd `12`, 3 lowest-ship planets).
- **Own-Script-Only & Deduplication**: Restricted script selectors to the player's own scripts (`user.userId`) and deduplicated identical Workshop drafts vs. cloud scripts.
- **Relic Tooltips & Act IV → Act V Progression**: Added instant hover `.relic-tooltip` cards, a `Continue to Floor X` button when draft choices are empty, and migration for legacy F20 completed saves.
- **`T1–T9` Elo Recalibration & `growth-1.5` Stall Fix**: Recalibrated bot Elo ratings (`656`–`1764`), exposed effective `growth-1.5`/fortress growth in `createSpireBotView`, and added a `crushingAdvantage` finisher in `strategist.ts` to resolve late-game stalls.

## [v1.3.0] - 2026-12-18

### Added
- **Star Arena Seasonal Terrain Rotation**: Weekly rotating terrain (`Classic` / `Asteroid Belt` / `Black Hole` / `Fog of War`) via `getArenaSeasonInfo()`, with manual terrain override in Star Arena, PvE, and Spectate modes.
- **Visual Decision Heatmap**: `SpaceCanvas` and `Replay` now render toggleable per-turn target-allocation heatmaps (`🔥 思考热力图`) for Script Workshop and Star Arena simulations.
- **Shareable Replay Links & JSON Export**: One-click `#replay=<base64url>` link copying (`encodeShareReplayHash` / `decodeShareReplayHash`) and `.json` replay export from any `Replay` toolbar, plus automatic `#replay=` modal playback in `App.tsx`.
- **Fog of War Tactical Intel Strip**: Live radar coverage count, visible enemy fleet count, total enemy production (`+X/T`), and suspected hidden-launch alerts (`computeFogIntel`) in Fog of War battles.

## [v1.2.0] - 2026-12-18

### Added
- **Cosmic Spire Act V — Horizon Fog (Floors 21–25)**:
  - **Fog of War** (`sensorRadius: 9`): Enemy fleets outside friendly planet/fleet radar radius are hidden from both the canvas and `createTopologyBotView`, enabling scouting and production-based inference.
  - **Bounded Fuel Range**: Direct single-hop launches beyond the stage's fuel range are blocked (`outOfRange: true`, `view.distance(a, b) === Infinity`), while hyperspace lanes bypass the cap for multi-hop relay logistics.
  - **Dynamic Graph Hazards**: Orbiting asteroid storm rotates clockwise every 10 turns (`advanceTopologyForTurn`), and wormhole hyperspace lanes re-pair every 20 turns with tactical event banners.
- **Per-Floor Algorithmic Exam Tags**: All 25 Spire floors now display `algoTag` / `algoTagEn` explaining the exact graph or game-theory concept tested (e.g. Voronoi partitioning, 0-1 knapsack, Floyd-Warshall relays, articulation points, imperfect-information inference).
- **Split Profile & Leaderboards + Sci-Fi Game HUD**:
  - Separated **Profile & Skins** (`🎖️ 档案与皮肤`) and **Leaderboards** (`🏆 战力榜`) into dedicated top-level navigation tabs, removing the redundant header shortcut.
  - Upgraded global HUD styling with a subtle tactical coordinate grid, metallic command header, glowing mode dock, and monospace exam badges.

### Fixed
- **Infinity Horizon Loop / OOM (`src/core/future.ts`)**: Clamped `horizon` in `simulatePlanetFuture` and guarded `Infinity`/`NaN` in `shipsNeededToCapture` so black-hole or out-of-range `Infinity` distances never hang or exhaust V8 memory.
- **QuickJS Sandbox `view.distance` (`src/components/isolatedBot.ts`)**: Precomputed and serialized the host's `n × n` `distMatrix` into the QuickJS sandbox so user JS scripts see accurate `Infinity` blocked routes and halved hyperspace travel times.

## [v1.1.0] - 2026-12-17

### Added
- **Sector Terrain Modes**: Added selectable terrain hazards (`Classic`, `Asteroid Belt`, `Black Hole`) in PvE and AI Spectate modes.
- **Act III–IV Graph Topology**: Added asteroid belts (+2T delay / 10% attrition), hyperspace lanes (half flight time), and black-hole no-fly zones (`distance = Infinity`) to Spire Floors 11–20.
- **Separate Script Workshop & Star Arena**: Split visual/JS script authoring into its own tab alongside the cloud Elo arena.
- **7 Planet Skins & 7 Fleet Skins + 5 Space Backdrops**: Expanded cosmetics and fixed player-faction color tinting.

## [v1.0.0] - 2026-12-16

### Added
- Clean-room TypeScript + PixiJS v8 WebGL2 remake of the **2010 Google AI Challenge: Planet Wars**.
- 30 calibrated AI opponents (`Lv.1–Lv.9`), 20 symmetric maps, 2v2 Co-op, AI Benchmark, QuickJS WASM sandbox, and Cloudflare Workers + KV backend with optional PBKDF2-SHA256 account auth.
