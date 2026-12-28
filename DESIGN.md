---
version: 2026-12
name: "Nexus Multilingual"
description: "A focused localization operations desk for translating, reviewing, and publishing software terminology."
colors:
  background: "#ffffff"
  foreground: "#242439"
  primary: "#5963ce"
  muted: "#f3f5fc"
  border: "#e2e6f1"
  danger: "#c43d58"
typography:
  interface:
    fontFamily: "Segoe UI, PingFang SC, Microsoft YaHei, system-ui, sans-serif"
  data:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
rounded:
  DEFAULT: "0.375rem"
  sm: "0.25rem"
  md: "0.375rem"
  lg: "0.375rem"
  xl: "0.5rem"
spacing:
  control: "0.75rem"
  panel: "1rem"
  page: "1.5rem"
components:
  workbench-header:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "{spacing.panel}"
  filter-panel:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "{spacing.control}"
  data-table:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "{spacing.control}"
  table-divider:
    backgroundColor: "{colors.border}"
    height: "1px"
  button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.background}"
    rounded: "{rounded.DEFAULT}"
    padding: "{spacing.control}"
  danger-action:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.background}"
    rounded: "{rounded.DEFAULT}"
  muted-surface:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
---

# Nexus Multilingual 设计系统

## Overview（概述与品牌识别）

### 视觉北极星

Nexus 多语言工作台当前采用 **Indigo 靛蓝紫轻量工作台** 体系：以冷调浅冰蓝工作区（`#f5f7fd`）为底，承托纯白卡片面板（`#ffffff`）与浅冰蓝白渐变侧边栏（`linear-gradient(165deg, #f4f6ff, #ffffff 64%, #f4f6ff)`），辅以靛蓝主操作（`#5963ce`）和克制的语义强调色。顶部的“源语言 → 目标语种”语轨与双视图词条工作台共同构成产品的核心识别特征。

### 品牌标志（Brand Identity）

- **标志资产**：[public/icon.svg](file:///d:/project/nexus-multilingual/public/icon.svg)（静态引用统一携带 `?v=swap` 缓存参数）。
- **设计语义**：采用 **互译双箭 N** 构型——靛蓝圆角渐变底板（`#6470DF` → `#454DB8`）内嵌白色微妙描边，由纯白译出折箭与冰蓝紫回译折箭（`#C2E7FF` → `#C7C2FF`）相互咬合构成品牌首字母 `N`，在 16px Favicon 到 48px 登录页尺寸下均保持清晰辨识度。
- **使用位置**：
  - 浏览器标签页 Favicon（[index.html](file:///d:/project/nexus-multilingual/index.html)）
  - 侧边栏品牌头 `.nexus-brand`（`38×38px`，搭配 `Nexus` / `多语言工作台`；[app-sidebar/index.vue](file:///d:/project/nexus-multilingual/src/components/app-sidebar/index.vue)）
  - 登录页品牌展示（`40×40px` / `48×48px`；[SignIn.vue](file:///d:/project/nexus-multilingual/src/views/Auth/SignIn.vue)、[AuthTitle.vue](file:///d:/project/nexus-multilingual/src/views/Auth/components/AuthTitle.vue)）

### 产品语境与边界

- **目标角色与核心任务**：产品、开发、翻译与校对角色协同管理软件词条，覆盖从草稿录入、AI 辅助翻译、校对审核到版本发布的完整生命周期。
- **界面语言**： owned UI 统一采用简洁简体中文；词条内容支持各项目配置的多语言列表。
- **使用场景**：桌面端优先、高频操作型后台，支持宽表对比、卡片对照阅读、筛选统计与跨页批量处理。
- **反模式**：避免营销式大字 KPI、无休止装饰动画、未区分空集与无结果的占位提示，以及用纯英文或单一颜色替代状态说明。
- **运行时单一真相源**：以运行时样式与状态文件为准——[src/style.css](file:///d:/project/nexus-multilingual/src/style.css) 定义结构配方与内容语义色，[src/assets/themes.css](file:///d:/project/nexus-multilingual/src/assets/themes.css) 定义多主题覆盖映射，[src/store/theme.ts](file:///d:/project/nexus-multilingual/src/store/theme.ts) 与 `useSystemTheme` 管理默认主题、圆角与暗色同步。`design-spec.md` 仅作为 2026-10 早期青绿参考图历史归档保留。

---

## Colors（色彩系统）

优先使用语义化 CSS 变量，而非在组件中硬编码功能色值。

### 默认 Indigo 主题（`.theme-indigo` / `.theme-indigo.dark`）

`src/store/theme.ts` 默认使用 `indigo`（若检测到旧版未手动选择的 `teal` 持久化值会自动迁移为 `indigo`），主色映射定义在 [src/assets/themes.css](file:///d:/project/nexus-multilingual/src/assets/themes.css)：

| 语义角色                           | 浅色模式（`.theme-indigo`） | 暗色模式（`.theme-indigo.dark`） | 用途说明                       |
| ---------------------------------- | --------------------------- | -------------------------------- | ------------------------------ |
| `--workspace-surface`              | `#f5f7fd`                   | `#141421`                        | 页面内容区底色                 |
| `--background` / `--card`          | `#ffffff`                   | `#1e1f30`                        | 主面板、卡片、弹层基础表面     |
| `--popover`                        | `#ffffff`                   | `#26273e`                        | 悬浮菜单、工具箱、批量操作气泡 |
| `--foreground`                     | `#242439`                   | `#f0f0fb`                        | 主标题、正文、核心数值         |
| `--muted`                          | `#f3f5fc`                   | `#2a2b40`                        | 柔和筛选底、表格行床参考色     |
| `--muted-foreground`               | `#68697b`                   | `#b3b4ca`                        | 辅助说明、表头、次要标签       |
| `--secondary`                      | `#efeff6`                   | `#32334a`                        | 次级填充按钮、中性底块         |
| `--primary`                        | `#5963ce`（白字 `#fff`）    | `#b4b1ff`（深字 `#201f43`）      | 主操作按钮、当前状态强调       |
| `--ring`                           | `#6c69d8`                   | `#55d5ca`（基线）                | 键盘焦点环                     |
| `--accent` / `--accent-foreground` | `#e9ecfc` / `#404cab`       | `#373661` / `#d6d4ff`            | 胶囊徽章、激活态弱底           |
| `--border` / `--input`             | `#e2e6f1` / `#bdbdcb`       | `#36384f` / `#60627e`            | 卡片边界、分隔线、输入框描边   |
| `--destructive`                    | `#c43d58`                   | `#ff8da3`                        | 删除等危险操作                 |
| `--detail-success`                 | `#7771d9`                   | `#b4afff`                        | Indigo 主题下的完成/发布强调色 |

### 品牌侧边栏专属色板（`[data-sidebar='sidebar']:has(.nexus-brand)`）

侧边栏在 [src/style.css](file:///d:/project/nexus-multilingual/src/style.css) 中独立覆盖品牌色板，保证浅色模式下呈现轻盈冷白渐变、暗色模式下与深靛工作区形成明确分层：

- **浅色侧边栏**：背景 `linear-gradient(165deg, var(--sidebar), var(--card) 64%, var(--sidebar))`（`--sidebar: #f4f6ff`），`--sidebar-primary: #5963ce`、`--sidebar-accent: #e9ecfc` / `#404cab`、`--foreground: #2b3452`、`--sidebar-foreground: #444d68`、`--muted-foreground: #626e8b`、`--sidebar-border: #dfe4f4`。
- **暗色侧边栏**：背景 `#22263b`、`--sidebar-primary: #afb9ff`、`--sidebar-accent: #373e60` / `#e0e5ff`、`--foreground: #f5f6ff`、`--sidebar-foreground: #e2e6fc`、`--muted-foreground: #b4bfdc`、`--sidebar-border: #404763`。
- **激活菜单项**：使用 `color-mix(in srgb, var(--sidebar-primary) 14%, var(--sidebar))` 柔光底配 `--sidebar-accent-foreground` 文字，无左侧硬色条。

### 内容语义强调色与意图操作

- **基础强调色（`src/style.css`）**：`--detail-info`（`#3b82f6` / 暗 `#8cbaff`）、`--detail-success`（基线 `#13b8ad` / `#6ed3ad`，Indigo 覆盖为 `#7771d9` / `#b4afff`）、`--detail-warning`（`#f59e0b` / 暗 `#e9bd72`）、`--detail-violet`（`#8b5cf6` / 暗 `#c1a8f2`）。
- **混合规则**：`.detail-icon` 采用 `16%` 语义色混入 `--card`；`.detail-badge` 采用 `12%` 语义色底 + `22%` 边框混色；文字本身保持高对比 `--foreground` 语义色，不直接使用高饱和图表色。
- **操作意图按钮**：`.action-tone-success`（如「采纳 AI 建议」「批量发布」）与 `.action-tone-danger`（如「舍弃 AI 建议」）分别采用 `8%–10%` 语义色淡底与 `40%–45%` 语义边框。
- **多主题扩展**：[src/constants/themes.ts](file:///d:/project/nexus-multilingual/src/constants/themes.ts) 注册了 `indigo`（默认）、`teal`、`zinc`、`red`、`rose`、`orange`、`green`、`blue`、`yellow`、`violet` 共 10 套主题，`src/style.css` 的 `:root / .dark` 保留 Teal 基线作为底层回退。

---

## Typography（字体与排版）

- **界面字体栈**：`'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif`，保障中英文混排清晰一致。
- **数据字体栈**：`ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`，用于词条 Key、语言代码、计数及版本/时间数据；数字统一启用 `tabular-nums`。
- **层级字号**：
  - 工作台主标题（`h1`）：`24px`（`text-2xl font-semibold tracking-tight`）
  - 常规页面标题（`.page-heading h1`）：`20px`（`1.25rem` / `font-weight: 600`）
  - 概览大指标（`.metric-value`）：`28px`（`1.75rem`，移动端 `1.5rem`）
  - 工作台统计卡数字（`.term-stats`）：`23px`（`font-weight: 600`，窄容器 `18px`）
  - 辅助标题（`.section-kicker`）、表头（`[data-slot='table-head']`）与标签：`12px`（`0.75rem`）
- 禁止用斜体表示缺失译文或关键状态。

---

## Layout（布局与页面架构）

### 全局导航壳层（Sidebar Shell）

- 左侧导航支持展开与图标收起模式，桌面端支持拖拽调节宽度（`220px–360px`，默认 `264px`）与本地持久化；无全局顶部通栏。
- 窄屏（`< md`）通过左上角固定 `SidebarTrigger` 按钮呼出抽屉导航，内容区顶部留出 `pt-12` 避让空间。
- 品牌区 `.nexus-brand` 展示 Logo 与 `Nexus` / `多语言工作台`；导航项高度 `44px`、圆角 `9px`，图标尺寸 `18px`（`stroke-width: 1.7`）；图标收起态居中显示 `40×40px` 按钮。
- 底部 `.sidebar-account` 精简为单个账号菜单卡（高度 `56px`、圆角 `10px`、`--sidebar-accent` 底色，下拉展示角色与 Helios 所属部门）与展开/收起触发按钮；不再常驻单独的流程提示卡或主题工具条。
- `#app` 容器拥有页面纵向滚动与稳定滚动条占位，弹层通过 `AppUiProvider` 挂载至 `body`。

### 词条工作台（`.term-workspace`）

1. **通栏项目条（`.project-bar`）**：负边距贴合工作区顶部，纯白底加底边框，左侧展示项目切换器与 `源语言 → N 个目标语种` 语轨，右侧聚合「项目提示词」、Excel 导入导出及两栏分组工具箱 `.term-toolbox`（每组宽 `16rem`，窄屏 `< 800px` 自动转为纵向分组）。
2. **标题与视图切换行**：左侧放置「词条工作台」标题与分段式视图切换器 `.view-switch`（**对照** / **表格**），右侧放置「表格编辑」（或「放弃 / 保存全部」）与主操作「新建词条」。
3. **四格状态统计筛选卡（`.term-stats`）**：
   - 桌面端 4 列（`@min-[46rem]:grid-cols-4`，窄屏 2 列），分别对应 **词条总量**、**待补译**（警告色图标）、**可校对**（信息色图标）、**已发布**（完成色图标 + 进度条）。
   - 每格配备 `40×40px`、`12px` 圆角、`11%` 混色底图标；激活筛选时呈现 `6%` 主色淡底与右上角 `6px` 主色圆点。
4. **筛选面板（`[aria-label='筛选词条']`）**：纯白底，未聚焦的输入框与下拉选择使用 `--muted` 无边框软底，聚焦时显示标准焦点环。
   - 默认搜索 Key、模块与译文，可按项目语言缩小范围。高级筛选支持中文、英文、模块、状态组合，条件可逐项清除。
5. **表格批量操作栏（`.selection-anchor` / `.selection-bubble`）**：
   - 勾选后在列表上方占位并吸顶。常用操作直接展示，复制与删除放入更多菜单，支持收起和跨页全选。
   - 编辑时锁定选择范围，仅显示本页改动数量、放弃与保存。已发布词条从详情修改，线上语言文件单独发布。

### 双视图与卡片化行床表格

- **表格视图（默认表格与可选语言库 `.language-panel`）**：
  - 使用浅灰紫行床 `--table-bed`（`color-mix(in srgb, var(--muted) 78%, var(--card))`）承托彼此分离的独立白行卡（`border-collapse: separate; border-spacing: 0 7px`，紧凑态 `3px`，行圆角 `10px`）。
  - 表格容器设 `margin-inline: 9px` 与同色左右槽阴影，确保横向滚动时列内容干净裁切而不露出白底。
  - 交互态：悬停/聚焦行亮起主色细边（`38%` `--primary`）与 `3%` 淡底；选中行呈 `8%` 主色底 + 左侧 `3px` 主色指示条；AI 暂存行（`data-staged='true'`）呈现琥珀色提示边框与 `7%` 淡底；原文列（`data-source='true'`）以 `5%` 主色淡底标明源语参照；模块标签使用 `--accent` 胶囊。
  - 列宽基线：选择列 `40px`、操作列 `96px`、标识列 `180px`、译文列 `260px`（最多 4 行预览，空译文槽 `.empty-translation-cell` 呈柔和警告虚线框）。
- **对照视图（`.compare-view`）**：
  - 解除表格固定行高，将每条词条重组为上下结构的双语阅读卡（内边距 `14px 18px`）：顶部横向展示 Key、模块标签、状态徽章与操作，下方优先呈现主色淡底「原文」块，其余语言译文按 `flex: 1 1 225px` 网格并排对比，上方附 `语言名称 / 语言代码` 标识。

### 总览与其他页面

- **项目总览**：保持 6 张独立紧凑指标卡（`.dashboard-metrics`：桌面 6 列、`<1280px` 3 列、`<640px` 2 列）与真实 API 统计图表；面板内部摘要使用分隔线形态 `.metric-strip--inline`。

---

## Elevation, Shapes & Components（阴影、圆角与组件）

### 圆角阶梯

| 级别                      | 数值   | 适用组件                                                    |
| ------------------------- | ------ | ----------------------------------------------------------- |
| 小圆角（`--radius-sm`）   | `4px`  | 迷你标签、复制 Key 按钮（`5px`）                            |
| 基础控件（`--radius`）    | `6px`  | 按钮、输入框、下拉框、对照视图原文块                        |
| 通用面板（`--radius-xl`） | `8px`  | `.workspace-panel`、`.metric-strip`、弹层对话框             |
| 导航与切换器              | `9px`  | 侧边栏导航项、`.view-switch`                                |
| 账号与表格行              | `10px` | 侧边栏账号卡、表格独立行卡                                  |
| 工作台容器                | `12px` | `.term-stats`、`.translation-table`、统计图标底、工具箱弹窗 |
| 表格批量操作栏            | `0`    | `.selection-bubble`                                         |

### 阴影层级

- **面板微阴影**：`--panel-shadow: 0 2px 4px #22203505, 0 8px 28px #22203505`（Indigo 主题），基线回退为 `0 1px 3px color-mix(in srgb, var(--foreground) 3%, transparent)`。
- **卡片行悬停**：`0 1px 2px #1529580a, 0 3px 7px #15295805`（常态）→ `0 3px 9px #26397612`（悬停）。
- **真浮层**：`.selection-bubble` 与下拉菜单使用冷调深靛投影（`0 10px 32px #18235020, 0 2px 6px #18235010`）。

### 控件、图标与动效

- **图标规范**：统一使用 `lucide-vue-next` 线性图标，常规控件 `14–18px`，无文字图标按钮必须提供简体中文 `aria-label` 与 Tooltip。
- **状态文案**：严格沿用生命周期词汇：`草稿`、`待翻译`、`待校对`、`待发布`、`已发布`；工作台统计维度对应 `词条总量`、`待翻译`、`待校对`、`已发布`。
- **动效规范**：状态过渡控制在 `120–200ms`（如表格行切换 `140–150ms`、`copy-term-key` `120ms`）；支持 `prefers-reduced-motion: reduce` 全局降级。
- **特定业务组件**：`TermEditorSheet`、`TermExportDialog`（预览选定语种片段并展示空译文跳过提示）及 `TranslationPromptEditor` 复用项目内 `shadcn-vue`（Reka UI）原语。

---

## Do's and Don'ts（设计与实现准则）

- **Do:** 在工作台扫描路径中始终保持「源语言 → 目标语种」语轨、Key/模块标识、工作流状态与校验提示清晰可见。
- **Do:** 所有新增控件通过 `shadcn-vue` 官方组件与语义 token 构建，并在 Indigo 浅色与暗色模式下同步验证对比度。
- **Do:** 批量操作栏在筛选区下方占位，窄屏允许换行和收起，避免遮挡视图切换与项目操作。
- **Don't:** 在卡片或行床外再套多层高对比框线；卡片行之间依赖 `--table-bed` 与 `7px` 行距自然分隔。
- **Don't:** 使用未定义在主题 token 中的原始艳色替代文本或语义状态徽章。

---

## Runtime Mapping（运行时映射表）

| 角色                 | 规范文件                                                          | 作用说明                                                                                                          |
| -------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 默认主题与暗色适配   | `src/assets/themes.css`（`.theme-indigo` / `.theme-indigo.dark`） | 主色、表面色、边框、暗色深靛适配                                                                                  |
| 默认主题初始值与迁移 | `src/store/theme.ts`                                              | 默认 `theme = 'indigo'`，旧默认 `teal` 自动迁移                                                                   |
| 品牌标志             | `public/icon.svg`（`?v=swap`）                                    | 互译双箭 N 矢量图标，用于 Favicon、侧边栏、登录页                                                                 |
| 侧边栏与工作台配方   | `src/style.css`                                                   | `.nexus-brand`、`.project-bar`、`.view-switch`、`.term-stats`、`.selection-bubble`、卡片行床表格、`.compare-view` |
| 备用主题清单         | `src/constants/themes.ts`                                         | 10 套主题枚举与选择器色标，`useSystemTheme` 负责 DOM 同步                                                         |
| 滚动与全局容器       | `src/assets/scrollbar.css` & `AppUiProvider`                      | `#app` 独占页面滚动及 Reka 弹层锁                                                                                 |

---

## 演进记录

| 阶段                                | 核心特征                                                                                                                                                                 | 决策说明                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 早期 Helios 方向                    | 黑白灰中性主色、紧凑内联条、10px/14px 圆角                                                                                                                               | 初始基线方案                           |
| 2026-10 参考图重构                  | Teal 青绿主色、纯白侧边栏、6px/8px 轻量几何                                                                                                                              | 见历史归档 `design-spec.md`            |
| **2026-12 Indigo 视觉升级（当前）** | **Indigo 靛蓝紫默认主题、浅冰蓝渐变侧边栏、通栏 `.project-bar`、对照/表格双视图、卡片行床表格、表格批量操作栏 `.selection-bubble`、精简账号底栏及「互译双箭 N」新 Logo** | **与当前生产代码及工作台体验全面对齐** |
