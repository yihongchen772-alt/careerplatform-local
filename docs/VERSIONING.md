# 求职罗盘（JobCompass）版本号规范

本项目遵循 **语义化版本（Semantic Versioning `MAJOR.MINOR.PATCH`）**，明确区分**大迭代、中迭代、小迭代**（当前处于 `v4.x` 系列，例如 `v4.10.1`）：

| 版本段 | 定位 | 触发标准 | 示例 |
| --- | --- | --- | --- |
| **`MAJOR.0.0`（大版本 / 里程碑）** | 架构级跃迁或全新代际体验 | 多模块联动的核心形态升级、全新 AI Agent 范式、跨代 UI 设计语言体系重构，或数据结构重大演进 | `v4.0.0`：柔光玻璃界面演进 + 网申智能填表与清单工作流升级 |
| **`4.MINOR.0`（中迭代 / 功能版本）** | 新增用户可感知的完整能力 | 新专家模式、新招聘平台/国企大类适配、新数据分析看板、新自动化工作流等（向后兼容） | `v4.10.0`、`v4.11.0` |
| **`4.MINOR.PATCH`（小迭代 / 修复与打磨）** | 稳定性、性能与体验微调 | Bug 修复、单个网站选择器修复、提示词微调、CSS/主题细节打磨、依赖安全更新 | `v4.10.1`、`v4.10.2` |

## 发布与自动更新约定
- **Git Tag**：统一为 `vMAJOR.MINOR.PATCH`（如 `v4.10.1`），与 `package.json` 和 `extension/manifest.json` 的 `version` 字段保持严格一致。
- **兼容性**：桌面端更新器按三段纯数字 SemVer 比较版本（Windows NSIS 支持应用内一键检查并自动升级；macOS ad-hoc 签名 DMG 提示并打开新版下载，拖入「应用程序」覆盖即可），本地 SQLite 数据库、附件与密钥均在用户数据目录中无损保留。
- **发布门槛**：每次正式发布前必须通过全量 `npm run lint`、`npx tsc --noEmit`、`npm run test:agent`、`npm run test:desktop`、`tests/productivity.test.cjs`、`tests/packaging.test.cjs` 及双端（macOS arm64 + Windows x64）GitHub Actions 打包烟雾测试。
