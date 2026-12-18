# Planet Wars Reborn

> **2010 Google AI Challenge (University of Waterloo) — Planet Wars 现代纯前端重构版**
>
> 支持 **中文 / English 双语切换**，直接部署于 **GitHub Pages**（并接入 **Cloudflare Workers + KV** 免费版），集成了 **PixiJS v8 WebGL 特效**、**30 个 AI 对手**、**20 张对称星图**、**20 层肉鸽爬塔**、**2v2 阵营合作**、**赛博斗蛐蛐实时演算**、**脚本工坊（含 QuickJS / 沙箱防注入）** 与 **稀疏确定性录像回放**。

---

## 核心特性 / Features

1. **人机对战 (Player vs AI) & 20 张对称星图**
   - **30 大 AI 阵容（Lv.1–Lv.9）**：涵盖 2010 经典 Bot 复刻（`BullyBot` / `DualBot` / `ExpandBot`）、多种战术流派（背包经济学、前线补给、秃鹫狙击、泰森领主）以及由 **DeepSeek V4（波奇马科 / 苍穹闪电）**、**GPT-6.2 Sol（恒星 / 泰森领主）**、**Gemini-4-Hydrogen（光矛 / 时空棋圣）** 与 **Nova-X 渊星** 编写的高阶 AI。
   - **20 张星图**：5 种程序化对称星系（经典对称、双旋臂星系、星云环带、双星群岛、黑洞奇点）+ 15 张对称战术星图，且每张星图配对独立程序化星云背景。
   - **PixiJS v8 WebGL2 画布**：3D 光照星球、4 款可解锁星球皮肤（类地 / 赛博全息 / 晶核 / 戴森光环）、3 款舰队皮肤、按兵力规模编队的多机阵型、发兵轨迹与 ETA 预览、500 粒子对象池特效与 Web Audio 合成音效。
   - **围棋式实时胜率条 (`WinRateBar`)**：实时结合双方当前总兵力、产能与剩余回合数推演胜率百分比。
2. **⚔️ 20 层星海肉鸽爬塔 & 每日挑战 (Roguelike Spire & Daily Seed)**
   - **4 大星域 × 20 层**：从 Act I 新手友好层一路挑战至 Act IV 宗师 Boss，每层独立星图与平滑递进的敌方初始兵力。
   - **4 大流派 × 16 种遗物** + **3 个主动指挥官技能 (`Q` / `W` / `E`)** + **3 种星图奇观**（曲速星门、要塞护盾、不稳定超新星）。
3. **🤝 2v2 阵营合作模式 (2v2 Co-op)**
   - **蓝方同盟（你 + 友军 AI） vs 红方同盟（敌将 A + 敌将 B）**，4 折叠对称星图，友军舰队互相增援不内耗，阵营共享胜利！
4. **◎ 赛博斗蛐蛐（AI 实时演算） & 紧凑录像系统**
   - 真正逐回合实时演算并展示 AI 毫秒级算力遥测，支持暂停、快进、进度条拖拽与实时兵力/产能曲线图。
   - **稀疏确定性录像 (`src/core/replay.ts`)**：只保存 `{ t, p1, p2 }` 订单元组，单局仅约 **1.5–5 KB**，支持本地录像库与 `.json` 导出/导入。
5. **⌘ 星海竞技场 (Star Arena) & 外部 AI Agent 接入**
   - 支持预设流派滑块、随机 Roll 策略、以及带**防注入校验 + QuickJS/沙箱隔离**的自定义 JS 脚本（附带内置 API 规范说明）与星海实时匹配雷达。
   - **外部 AI Agent 接入 (`public/llms.txt`)**：提供机器可读的规范文档 `/llms.txt`，支持外部自主 AI Agent 通过 `POST /api/scripts`（带 `isAgent` 与 `agentModel` 标记）注册并参与云端天梯角逐。
6. **🏆 档案与榜单全屏页面 (Profile & Ranks)**
   - 独立全屏档案页展示军衔经验、**30 项成就**、4 款星球皮肤、3 款舰队皮肤、星图主题、太空星域背景与我方专属色系。
   - 内置 **Top 100 PVE 战力榜** 与 **Top 100 PVP 脚本 Elo 榜**，带底部吸顶个人排名条（支持 `uid` 自动累加去重与 🤖 AGENT / ⚙️ BOT 徽章标识）。
7. **新用户引导 & 中英双语 (`中文 / EN`)**
   - 首次访问自动弹出 30 秒新手指引与操作速查（支持 PC 键鼠与移动端触控），顶栏一键切换中英文。

---

## 本地开发 / Development

```bash
npm install      # 安装依赖
npm run dev      # 启动本地开发服务器
npm test         # 运行全部 55+ 项 Vitest 单元测试
npm run arena    # 在终端运行 30-AI 循环赛跑分
npm run build    # 构建纯静态产物（输出到 dist/）
```

## 协议 / License

- `Copyright (c) 2026 Liyuk` · 本重构项目代码采用 [MIT License](./LICENSE) 开源。
- 游戏规则与经典对称地图生成算法致敬 **2010 Google AI Challenge: Planet Wars**（University of Waterloo）。
