# Changelog

All notable changes to **Planet Wars Reborn** are documented in this file.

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
