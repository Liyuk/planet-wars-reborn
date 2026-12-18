# Planet Wars Reborn

> **2010 Google AI Challenge (University of Waterloo) — Planet Wars 现代纯前端重构版**
>
> 零后端即可部署到 **GitHub Pages**（并可选接入 **Cloudflare Workers + KV** 免费额度），集成 **PixiJS v8 WebGL 特效引擎**、**Web Audio 合成音效**、**星海肉鸽爬塔 & 每日挑战**、**赛博斗蛐蛐**、**脚本工坊（含 QuickJS / 沙箱防注入）** 与 **稀疏确定性录像回放**。

---

## 核心玩法与特色 / Features

1. **人机对战 (Player vs AI)**
   - **9 大 AI 梯度**：6 级经典策略梯度（`Random` → `Overlord`）+ 3 个大模型独立设计的高阶 Boss AI（`GPT-6.2 Sol 恒星`、`Hydrogen-4 光矛`、`Nova-X 渊星`）。
   - **PixiJS v8 WebGL2 战术画布**：固定 500 粒子对象池（零 GC 分配）渲染星球占领冲击波、舰队交战爆炸与引擎尾迹，支持滚轮缩放、右键拖拽平移、镜头震动与 Web Audio 程序化合成音效。
   - **双节奏操控**：支持点选 / `Shift` 多选 / 框选星球、25% / 50% / 75% / 100% 出兵比例（快捷键 `1`–`4`），以及「经典回合制 (`Space`)」与「半实时自动步进 (`0.8 / 1.2 / 2.0` tps)」切换。
2. **⚔️ 星海肉鸽爬塔 & 每日挑战 (Roguelike Spire & Daily Seed)**
   - **6 关爬塔**：从 Lv.1 一路挑战至 Lv.7 守关大 Boss，每胜一关可从 4 大流派 8 种遗物中 **三选一**（极速跃迁、爆兵运营、铁桶防反、奇袭狙击）。
   - **指挥官主动技能 (`Q` / `W` / `E`)**：消耗产能攒能量释放「曲速突进」「EMP 脉冲冻结」「全星总动员」，专门用于反制高难 AI 的精准卡点！
   - **特殊星球奇观**：跃迁门（半程飞行）、要塞星（×1.35 防御）、不稳定超新星（+8/回合高产，25 回合倒计时爆发清场）。
   - **每日挑战**：基于当日日期固定生成 Seed + 每日随机词条（如双超新星、极速宇宙、产兵×1.5）。
3. **赛博斗蛐蛐 (AI vs AI 观战) & 稀疏确定性录像系统**
   - 任意挑选两个 AI 在 5 种对称程序化星系（经典对称、双旋臂星系、星云环带、双星群岛、黑洞奇点）与 4 张经典地图中实时开战。
   - 支持 `0.5x ~ 8x` 倍速、进度条拖拽、实时兵力/产能曲线图。
   - **紧凑录像格式 (`src/core/replay.ts`)**：只记录 `{ t, p1, p2 }` 稀疏指令元组，利用确定性引擎毫秒级重构全过程，**单局仅约 1.5–5 KB**，支持本地保存（最多 30 局）、`.json` 导出/导入回放。
4. **脚本工坊 & 异步玩家对战 (Workshop & Async PvP)**
   - **三种创作方式**：① 预设流派滑块（零 `eval`）、② 🎲 随机 Roll 策略、③ 自定义 JS 规则（内置防注入静态校验 + QuickJS / 沙箱隔离执行）。
   - **UID 去重登录与异步对战**：`localStorage` 保存随机 `uid` 与令牌；允许昵称重名，若发生 `uid` 碰撞自动累加 `_2` / `_3` 后缀。可随机 Roll 池中玩家脚本进行观战或亲手挑战并结算 Elo。
5. **成就、段位与外观奖励**
   - 6 级指挥官段位、12 项成就、4 套主题配色（深空/霓虹/耀金/翡翠星云）与 3 款舰队皮肤（V 型/长矛/星翼）。

---

## 9-AI 天梯基准测试 / Arena Benchmark

运行 `npm run arena`（4 张对称星系 × 交换先后手，共 288 局，耗时 ~1.24 秒）：

| 排名 | AI | 等级 | Elo | 战绩 (W-D-L) | 胜率 |
| :---: | :--- | :---: | :---: | :---: | :---: |
| 1 | `sol-champion` (GPT-6.2 Sol 恒星) | Lv.7 | **1454** | 56-0-8 | **87.5%** |
| 2 | `overlord` | Lv.6 | **1342** | 42-0-22 | 65.6% |
| 3 | `hydrogen-champion` (Hydrogen-4 光矛) | Lv.7 | **1324** | 45-0-19 | 70.3% |
| 4 | `strategist` | Lv.5 | **1316** | 40-0-24 | 62.5% |
| 5 | `grok-champion` (Nova-X 渊星) | Lv.7 | **1311** | 43-0-21 | 67.2% |
| 6 | `tactician` | Lv.4 | **1260** | 38-0-26 | 59.4% |
| 7 | `prospector` | Lv.3 | **982** | 11-0-53 | 17.2% |
| 8 | `rage` | Lv.2 | **955** | 13-0-51 | 20.3% |
| 9 | `random` | Lv.1 | **856** | 0-0-64 | 0.0% |

---

## 本地开发与部署 / Development & Deployment

```bash
npm install      # 安装依赖
npm run dev      # 启动本地开发服务器
npm test         # 运行全部 39 项 Vitest 单元测试
npm run arena    # 在终端运行 9-AI 循环赛跑分
npm run build    # 构建纯静态产物（输出到 dist/）
```

### 部署到 GitHub Pages
仓库已内置 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) 且 `vite.config.ts` 已配置 `base: './'`：
推送到 GitHub `main` 分支并在仓库 **Settings → Pages → Source** 选择 **GitHub Actions** 即可自动发布。

### 可选：部署 Cloudflare Worker（跨端脚本池 / 榜单 / 录像）
不部署后端时所有功能均可 100% 在浏览器 `localStorage` 本地运行；若想开启全服脚本池与排行榜，见 [`worker/README.md`](./worker/README.md)（Cloudflare Workers 免费版每天 100,000 次请求足够个人/小社群使用）。

---

## 致敬与协议 / Credits & License

- 游戏规则与经典对称地图生成算法致敬 **2010 Google AI Challenge: Planet Wars**（University of Waterloo）。
- 本重构项目代码采用 [MIT License](./LICENSE) 开源。
