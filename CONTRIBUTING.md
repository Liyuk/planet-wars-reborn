# Contributing to Planet Wars Reborn

Thank you for your interest in contributing to **Planet Wars Reborn**! Whether you want to design a new AI bot, craft a symmetric tactical map, refine the PixiJS renderer, or fix a bug, your help is welcome.

---

## Areas for Contribution

- **AI Bots (`src/core/bots/`)**: Add new calibrated bots (`Lv.1–Lv.9`) or improve tactical heuristics. Bots must be pure, deterministic functions of `BotGameView` without external I/O.
- **Symmetric Maps (`src/core/mapGenerator.ts`)**: Create new symmetric map layouts or procedural topologies. Ensure fair starting positions, balanced growth rates, and valid planet spacing.
- **Roguelike & Co-op (`src/core/roguelike.ts`, `src/core/coop.ts`)**: Propose balance tuning, new relics, or QoL improvements.
- **UI, Accessibility & Localization (`src/components/`, `src/utils/i18n.tsx`)**: Improve responsiveness, keyboard/touch controls, or English / Simplified Chinese translations.
- **Bug Fixes & Security**: Report or patch edge cases in the turn engine, QuickJS WASM sandbox, replay system, or Cloudflare Worker API.

---

## Development Setup

```bash
git clone https://github.com/liyuk/planet-wars-reborn.git
cd planet-wars-reborn
npm install
npm run dev
```

---

## Verification Checklist

Before submitting a pull request, please verify that all checks pass locally:

1. **Unit Tests**:
   ```bash
   npm test
   ```
   Ensure all Vitest unit tests (engine, roguelike, co-op, QuickJS isolation, worker integration) pass.

2. **AI Benchmark Sanity Check** *(especially when adding or tuning bots)*:
   ```bash
   npm run arena
   ```
   Verify your bot runs cleanly without throwing errors or exceeding turn budgets.

3. **Type-Check & Production Build**:
   ```bash
   npm run build
   ```
   Ensure `tsc -b` and `vite build` complete with zero errors.

---

## Pull Request Guidelines

- Keep PRs focused on a single feature or fix.
- Follow existing TypeScript types and code style.
- Update relevant tests when modifying core engine or sandbox behavior.
- If your change affects external AI agents, update `public/llms.txt` accordingly.

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
