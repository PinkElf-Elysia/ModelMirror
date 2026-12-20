<!-- context7 -->
Use Context7 MCP to fetch current documentation whenever the user asks about a library, framework, SDK, API, CLI tool, or cloud service -- even well-known ones like React, Next.js, Prisma, Express, Tailwind, Django, or Spring Boot. This includes API syntax, configuration, version migration, library-specific debugging, setup instructions, and CLI tool usage. Use even when you think you know the answer -- your training data may not reflect recent changes. Prefer this over web search for library docs.

Do not use for: refactoring, writing scripts from scratch, debugging business logic, code review, or general programming concepts.

## Steps

1. Always start with `resolve-library-id` using the library name and the user's question, unless the user provides an exact library ID in `/org/project` format.
2. Pick the best match (ID format: `/org/project`) by exact name match, description relevance, code snippet count, source reputation, and benchmark score. Use version-specific IDs when the user mentions a version.
3. `query-docs` with the selected library ID and the user's full question.
4. Answer using the fetched docs.
<!-- context7 -->

--- project-doc ---

# AGENTS.md - 模镜协作与 Harness Engineering 规则

本文件是模镜仓库内 AI Agent、人类开发者和自动化任务的项目级操作说明。任何代码生成、重构、测试、提交和发布都必须优先遵守本文档。

最后更新日期：2026-11-15
维护人：模镜团队
规则复核基线：`main@d281e57d`；依据该基线的源码、测试定义、CI 与模块契约校准，不代表已重新执行全部功能验收。

## 1. 项目边界

模镜 ModelMirror 是 AI 资源浏览与协作平台，当前主要模块包括：

- 前端：React + TypeScript + Tailwind CSS + Vite。
- 后端：FastAPI + httpx + Pydantic。
- 模型调用：环境网关路径通过 `LLM_GATEWAY_URL` / `LLM_GATEWAY_KEY` 接入 OpenAI 兼容网关，未配置时按既有规则使用 OpenRouter；Managed Provider 是独立的精确绑定、资格与策略准入路径，不得用环境回退绕过受管失败关闭。
- 聊天：`/api/chat` 使用 SSE，支持文本、多模态输入和图片生成模型输出。
- 智能体：`/agents` 是智能体入口，`/agents/studio` 管理可保存、版本化发布的 Xpert，`/agents/meta-agent` 是元智能体任务工作台。
- 工作流：`/workflow` 默认使用经典自研 React Flow 画布，`/workflow-native` 是实验线。
- 协作 Runtime：AgentTask、HandoffExecutor、Conversation Goal 与 RunRegistry 提供单实例协作闭环；运行目录由后端独占，持久预算、租约与恢复仅覆盖各自已接入的执行路径，不代表多进程安全或 Goal 全局预算。
- RAG：`/rag` 是本地资料库、版本化 Knowledge Pipeline 与检索增强页面。
- Data X：`/datax` 提供文件快照、语义模型、版本化指标、受限分析查询和指标提案审批。
- Agent Table：`/data-tables` 提供本地类型化业务记录、Schema 版本和人工 CRUD；它不是 Data X 或外部 Database MCP。
- 上下文：Xpert Chat 支持会话附件、文件理解、显式记忆和待确认记忆候选。
- 运行观测：`/runtime` 聚合 MCP、Tool Registry、RunRegistry、Skill 和脱敏环境状态。
- 设置：`/settings` 提供 Provider 控制面和可选的 newAPI 外部管理链接；不得嵌入或代理 newAPI 管理界面。
- 资源页：模型、智能体、MCP/Toolset、Skill、版本化 Prompt Command、声明式 Plugin、专家团。
- 平台自编写：私有 Xpert 可创建版本化 Xpert/Skill 提案；批准只写草稿，发布与安装必须由用户另行确认。
- 评测与进化：`/agents/evaluations` 和 `/agents/evolution` 提供固定快照评测与候选优化；不能自动批准或发布。
- 帮助中心：`/help` 提供用户任务教程；正式内容源与验收规则见第 2.6 节。
- 独立能力：RPG、Matrix Oasis 与科研扩展有各自宿主、存储、授权和资格边界；必须同时读取所属目录的 `AGENTS.md` 与当前契约，不能因主站出现入口而视为默认可用。

主要入口（路由存在不等于已启用或已通过真实验收，实验入口不改变其成熟度）：

- `/models`
- `/agents`
- `/agents/meta-agent`
- `/agents/studio`
- `/agents/goals`
- `/agents/xpert/:xpertId/chat`
- `/apps/:appSlug`
- `/chat/:modelId`
- `/workflow`
- `/workflow-native`
- `/rag`
- `/datax`
- `/data-tables`
- `/mcps`
- `/skills`
- `/studio`
- `/toolsets`
- `/runtime`
- `/settings`
- `/agents/evaluations`
- `/agents/evolution`
- `/help`
- `/rpg`
- `/matrix-oasis`

## 2. Harness Engineering 原则

Harness Engineering 的意思是：先搭护栏，再做功能。任何变更都必须有明确范围、验证方式、回退路径和可观测结果。

强制原则：

1. 小步交付：一次只改一个可验证目标。
2. 先读代码：实现前必须确认真实文件、接口和数据结构。
3. 先定义验收：每个任务必须有可运行的 acceptance check。
4. 稳定路径优先：实验功能不得替换主入口，除非用户明确要求并完成验证。
5. 可回退：影响主路径的变更必须写明回退方案。
6. 不泄密：不得提交 `.env`、API Key、token、日志中的敏感信息。
7. 不破坏：不得重置、删除或回滚用户未授权的文件。

### 2.1 证据等级

仓库内的工程判断必须标注其证据等级，不得把推测写成事实：

- **已证实事实**：能指向当前仓库中的代码、配置、测试、命令输出或已批准需求。
- **合理推断**：由多个事实推导，但尚未获得产品或运行证据；必须写明推断依据。
- **建议方案**：尚未实施的设计选择，不得写成已经存在的能力。
- **待确认**：缺少负责人决定或可靠证据，必须保留给用户或产品负责人确认。

目标客户、用户故事、商业目标、SLA、组织权限和合规承诺若没有明确输入，统一标记为“待确认”，禁止 AI 自行补写。

规则中的阶段、节点数量、冻结基线与实验资格必须结合当前权威契约核对；日期较旧不等于限制失效。发现子目录规则、路线图与已合入实现冲突时，记录适用路径、阶段及证据并请求确认，不得自行选择较宽松的规则、恢复历史授权或解除安全门禁。

### 2.2 任务开工契约

开始修改前必须完成并记录：

1. 当前分支、工作树状态和未跟踪文件。
2. 与任务直接相关的入口、实现、数据结构和测试证据。
3. 本次目标、允许修改路径、禁止修改路径、公共接口变化和数据迁移影响。
4. 最小验收命令、完整回归命令和失败回退方式。
5. 风险等级及是否涉及密钥、网络、文件、子进程、持久化或公开 API。

默认单批最多修改 5 个文件。超过时必须说明为什么无法安全拆分，并保持单一可验收目标。任务卡模板见 `docs/templates/task-card.md`。

### 2.3 停止条件

出现以下任一情况时停止写入并先处理或请求确认：

- 发现用户未说明的同文件冲突，且无法在不覆盖其改动的前提下继续。
- 需求依赖未知产品规则、目标客户、权限模型、数据保留策略或外部契约。
- 必须读取、打印或提交真实密钥才能继续。
- 需要破坏性迁移、删除持久化数据、重写 Git 历史或扩大公共 API。
- 关键测试失败且失败原因不属于本次改动，无法证明继续修改是安全的。
- 实际变更范围显著超过任务卡，或回退路径不再成立。

### 2.4 受保护路径

| 路径或资源 | 保护原因 | 修改要求 |
| --- | --- | --- |
| `server/.env`、任何 token/key 文件 | 真实凭据 | 只允许本地配置，不得暂存、提交或输出原值。 |
| `server/*/storage/`、`new-api-data/`、上传与索引目录 | 用户持久化数据 | 不纳入提交；删除、迁移或清空必须获得明确授权。 |
| `client/package-lock.json`、`server/requirements.txt` | 依赖与供应链 | 只有任务确需依赖时修改，并记录许可证、版本和回退。 |
| `SECURITY.md`、`.github/workflows/` | 安全报告与自动化证据 | 必须保留私密报告入口、最小权限和真实门禁状态；不得把普通检查冒充 required gate。 |
| `docker-compose.yml`、Dockerfile、sidecar 配置 | 部署与隔离边界 | 必须运行 Compose 配置/构建与安全冒烟。 |
| `/api/chat`、classic workflow runner、Xpert/App 执行链 | 稳定主路径 | 必须有针对性测试、全链路回归和兼容说明。 |
| 已发布 Xpert/Toolset/Knowledge 版本 | 不可变线上快照 | 只创建新版本或显式回滚，不得原地修改。 |

### 2.5 依赖和验证真实性

- 优先使用现有依赖；新增依赖必须说明必要性、固定版本、许可证、镜像体积与安全影响。
- 不得通过关闭类型检查、跳过校验、删除测试或降低断言来制造“通过”。
- 验证结果只允许使用：`通过`、`失败`、`未运行`、`不适用`。
- “通过”必须附实际执行命令和可核对摘要；不得把预计结果写成已运行结果。
- 修改后必须检查 `git diff`、`git diff --check`、暂存文件清单和敏感信息扫描结果。
- 当前自动化验收以 `.github/workflows/quality.yml`、对应领域工作流和包脚本为准；覆盖前端类型/测试/构建、帮助图片、Provider 出口、跨语言依赖、后端及 Windows Host 等检查，具体命令见第 5 节。
- GitHub 分支保护、Ruleset 与 required checks 是外部状态，提交或创建 PR 时须按当前权限现场核实；无法读取时标记“待确认”，不得沿用旧文档推断。工作流存在或 PR 已合并均不等于检查通过；只有对应提交的实际 GitHub run 成功后才能表述为“CI 已通过”。
- 验收必须区分基线已有失败、本次新增失败、未运行和不适用；记录相同命令、环境及证据，不得因任务只改文档就声称业务测试通过，也不得把失败自动归因于基线。无法证明变更安全时仍按第 2.3 节停止。

### 2.6 用户帮助中心与用户体验 PR 门禁

用户帮助中心是产品的一部分，不是功能完成后的可选说明。任何改变用户可见体验、操作方式或预期结果的变更，都必须在创建 Pull Request 前同步补充或更新帮助中心，并将受影响功能、帮助内容与截图纳入同一 PR。

以下变化统一视为影响用户体验：

- 新增、删除、移动或重命名页面、路由、导航、入口、按钮、字段和操作。
- 修改默认值、交互顺序、输入输出、加载、空状态、成功、失败、禁用或恢复行为。
- 修改面向用户的文案、术语、示例、错误提示、状态含义或下一步指引。
- 修改模型、Agent、Workflow、RAG、MCP、Skill、Prompt、Coding、Runtime 或 Settings 的能力、可用性、价格、权限、文件处理、数据使用和安全边界。
- 向任何用户暴露新的 Beta、Experimental、Feature Flag 或分阶段开放能力。

正式用户内容以 `client/src/content/help-center/` 为唯一内容源，用户可见截图放在 `client/public/help-center/<baseline>/`；写作规范、路线图和预览实操证据归档到 `docs/help-center/`。开发者用 `docs/QUICK_START.md`、`docs/ONBOARDING.md` 和工程术语表继续独立维护，不得直接当作普通用户帮助。

创建 PR 前必须完成以下帮助中心验收：

1. 从最新 `origin/main` 建立独立工作树，重建使用独立端口、容器、卷和测试数据的最新基线预览；禁止复用可能过期的预览或影响共享栈。
2. 以非技术背景用户身份在预览器中通过可见界面完成受影响任务。不得只根据源码、接口、设计稿或已有文档推断操作步骤。
3. 记录入口、前置条件、逐步操作、预期结果、实际结果、失败或限制；入口隐蔽、选项易混淆或状态难以解释时必须提供同一基线生成的清晰截图。
4. 完成帮助内容后清空相关页面、筛选、搜索和本地状态，只查看已写教程再次重放；按钮名称、顺序或可见结果不能复现时，帮助内容与功能均不得通过验收。
5. 未获得单独授权时，不得为了文档验收执行付费调用、生产写入、安装、发布、删除、发送敏感数据或其他高风险操作；未覆盖的边界必须明确标记为“未验证”。

每篇帮助内容至少包含：

- 以用户任务表述的标题、完成结果、适用对象和开始前条件。
- 费用、权限、文件和数据影响，以及真实范例、常见问题、已知限制和下一步。
- 对专业术语的首次白话解释，以及所验证的基线 commit 和日期。
- 涉及操作时，使用一步一个主要动作的编号步骤，并说明关键步骤应看到的结果；概念说明和速查参考不得为了形式伪造步骤。
- 截图的有效替代文本；截图不得包含真实用户数据、凭据、Token、内部地址或无关界面。

PR 描述必须填写 `Help Center Impact` 小节，列出：是否影响用户体验、受影响任务和入口、更新的文章与截图、基线 commit 和日期、预览实操路径与结果，以及未验证边界。只允许在能够具体证明变更不改变任何用户可见合同、帮助步骤、截图、术语或预期结果时声明 `None`。存在用户体验影响但缺少同一 PR 内的帮助更新或真实预览证据时，不得创建 PR；Reviewer 也不得批准或以事后补文档替代本门禁。

## 3. 红线

严禁：

- 将真实 `OPENROUTER_API_KEY`、`LLM_GATEWAY_KEY`、`DIFY_API_KEY`、GitHub token 写入仓库。
- 在前端代码中硬编码后端密钥。
- 通过公开 Issue、Pull Request、Discussion、提交信息或 CI 日志报告漏洞、粘贴 secret；安全问题必须按 `SECURITY.md` 私密报告。
- 未测试通过就修改 `/api/chat`、`/workflow`、`/rag` 等主路径。
- 使用不安全批量替换处理中文源码。
- 提交 `node_modules/`、`client/dist/`、日志、临时目录、RAG 存储数据和 Docker 持久化数据。
- 为了“快速修复”禁用类型检查、安全检查或输入校验。

## 4. 推荐工作流

每次任务按以下顺序推进：

1. Inspect：读取相关文件、路由、接口和测试。
2. Plan：列出变更范围和验收命令。
3. Implement：小步修改，避免无关重构。
4. Verify：运行最小必要检查。
5. Document：更新 README、模块文档、术语表或 harness。
6. Commit：经用户明确授权后，使用清晰提交信息；推送、创建/合并 PR、部署与发布仍需各自授权。

## 5. 验证命令

复核基线的 Quality CI 使用 Node.js `24.18.0`、Python `3.12`；RPG 模块声明 Node `>=24.18.0 <25`、npm `>=11.16.0 <12`。实际要求以 `.github/workflows/quality.yml`、对应模块的包配置和锁文件为准，不把前端、服务镜像与独立 Worker 的版本混为一谈。

本节每个代码块均从仓库根目录开始；`npm.cmd` 是 Windows 写法，POSIX 环境使用 `npm`。按影响范围选择针对性检查、完整回归及真实验收，领域章节要求的回归不能被语法检查替代。安装仅限任务所需的既有锁定依赖，不构成升级依赖、访问真实 Provider 或部署共享服务的授权。

后端测试前（包括单个用例），须在启动测试进程及导入 `server.main` 前，将 `AGENT_TASK_STORAGE_DIR`、`CODING_PROJECT_UPLOAD_ROOT` 分别设置为本任务独立临时目录，并核对相关用例的其他存储覆盖；不得指向共享服务或真实运行数据。`server.main` 在导入时领取 Runtime 目录锁，后续 Store 构造可能恢复写盘，仅隔离上传目录不能保护 Runtime 数据。

前端依赖准备（全新工作树需同时安装主前端与 RPG 共享组件依赖）：

```bash
npm.cmd ci --prefix client
npm.cmd ci --prefix experiments/ai-rpg-engine/card-replica
```

前端：

```bash
npm.cmd run typecheck --prefix client
npm.cmd run test:run --prefix client
npm.cmd run build --prefix client
npm.cmd run verify:help-images --prefix client
```

后端与跨语言依赖准备（全量后端测试不能只安装 Python 依赖）：

```bash
python -m pip install -r server/requirements.txt
npm.cmd ci --prefix experiments/ai-rpg-engine
npm.cmd ci --prefix server/orchestration_worker
npm.cmd run build --prefix server/orchestration_worker
```

跨语言、目录更新与 Provider 出口检查：

```bash
npm.cmd run test:all --prefix server/orchestration_worker
node --test scripts/update-openrouter-models.test.mjs scripts/openrouter-pricing-contracts.test.mjs .agents/skills/openrouter-update/scripts/inspect-json.test.mjs .agents/skills/openrouter-update/scripts/stable-signature.test.mjs
python -B -m unittest discover -s server/tests -p test_provider_coverage.py -v
python -B scripts/check_provider_coverage.py
```

后端语法（按改动追加明确的 `.py` 文件路径，不依赖各 shell 对通配符的不同处理）：

```bash
python -m py_compile server/main.py
```

重点测试：

```bash
python -m pytest server/tests/test_meta_agent.py -q
python -m pytest server/tests/test_xpert_runtime_foundation.py -q
python -m pytest server/tests/test_xpert_runtime_chat.py -q
python -m pytest server/tests/test_xpert_runtime_toolset.py -q
python -m pytest server/tests/test_xpert_publish.py -q
python -m pytest server/tests/test_xpert_handoff_executor.py -q
python -m pytest server/tests/test_xpert_conversation_goals.py -q
python -m pytest server/tests/test_xpert_context.py -q
python -m pytest server/tests/test_xpert_file_memory.py -q
python -m pytest server/tests/test_rag_pipeline.py -q
python -m pytest server/tests/test_rag_pipeline_execute.py -q
python -m pytest server/tests/test_rag_retrieval_v2.py -q
python -m pytest server/tests/test_xpert_app_api.py -q
python -m pytest server/tests/test_xpert_runtime_authoring.py -q
python -m pytest server/tests/test_workspace_skill_drafts.py -q
```

全量后端测试（按 Quality CI 拆分用例集，先独立运行工作流合同，再运行其余测试；数据隔离须先满足本节测试前置要求）：

```bash
python -m pytest server/tests/test_workflow_run_contract.py -q
python -m pytest server/tests/ -q --ignore=server/tests/test_workflow_run_contract.py
```

Windows Host、原生提交/撤销及 Applier 临时文件路径的改动还须执行 Quality CI 的 `coding-project-host-windows` 检查；其他系统的通过结果不能替代 Windows 验收。

Docker Compose 配置检查（不构建、不启动服务）：

```bash
docker compose -p modelmirror config --quiet
python -B scripts/check_shared_client_port.py config
python -B -m unittest scripts.test_shared_client_port
```

以下是共享栈重建命令，**仅在明确获得该栈重建授权、确认空闲并核对持久化挂载后执行**；常规任务应使用独立预览的端口、容器、卷与数据目录。固定 `-p modelmirror` 会指向同一项目，单改项目名也不能消除固定容器名、端口或 bind mount 冲突；隔离预览须同时核对配置覆盖，不能照抄为默认验收步骤。

涉及共享父前端时，先按 [部署指南](docs/DEPLOYMENT.md#共享前端端口检查) 核对实际合并配置，包括原有覆盖文件和 profile。只允许 `127.0.0.1:5173:80/tcp`。手工候选使用预检返回的发布值，切换前按完整 ID 验证 `candidate`。Windows 共享栈切换前检查 `live`，就绪后运行 `live --soak`；端口归属不明或检查失败即停。下例仅适用于默认配置。

```bash
python -B scripts/check_shared_client_port.py config && docker compose -p modelmirror up -d --build --force-recreate
docker compose -p modelmirror ps
```

健康检查（地址仅适用于对应本地栈，独立预览使用自己的端口）：

```bash
curl http://localhost:8000/api/health
curl http://localhost:5173/models
curl http://localhost:5173/studio
```

容器内 MCP 安装运行时检查：

```bash
docker compose -p modelmirror exec server node --version
docker compose -p modelmirror exec server npm --version
docker compose -p modelmirror exec server npx --version
```

## 6. `/api/chat` 与图片输出规则

聊天链路是高风险主路径。修改以下文件时必须同步验证：

- `server/main.py`
- `client/src/utils/fetchChatStream.ts`
- `client/src/pages/ChatPage.tsx`
- `client/src/utils/extractImages.ts`

规则：

- 不新增不必要的 SSE 事件类型；优先兼容 OpenAI SSE 的 `choices[0].delta` / `choices[0].message`。
- 纯文本模型的流式追加行为不得改变。
- 图片生成模型可能返回 `content` 字符串、多模态 parts、`delta.images`、`message.images`、`image_url.url` 或 `data:image/...`。
- 接收到图片 URL 时统一转换为 `![图片](URL)` 或等价图片卡片，让 `ChatPage` 走已有 Lightbox。
- 用户上传图片的发送逻辑和 `message.images` 展示逻辑不得被破坏。

### 6.1 Provider 准入与公共上下文护栏

以下是修改 `server/model_router/`、`server/context_engine/` 及其已接入的 Chat、Workflow、Xpert、RAG、多模态和 Worker 调用出口时的验收要求，不仅限于普通聊天，也不是全入口已经达标的声明。

公共上下文引擎的报告与调用方实际采用情况必须分别核验；`server/xpert_runtime/core_middlewares.py` 保留的兼容压缩路径尚未完整落实下述预算与保真检查。修改相关调用时须逐入口核验失败、超限与降级分支，明确记录未覆盖项，不得以文档校准或单元测试代替调用链修复与验收。

- 环境网关与 Managed Provider 分别遵循自身策略。目录在列、连接在线、认证成功和当前可调用是不同状态；受管准入必须核对精确入口、形态、模型、连接、Adapter、有效资格及当前策略，不能把 Readiness 展示当作调用授权。
- `ProviderCallContext` 必须由服务端可信执行身份构造，并与服务端拥有的 actor、purpose、entry、父运行、逻辑调用、attempt 和 policy revision 比较；不能从同一份客户端/模型 payload 同时构造来源与核验值，也不能从任意字典或 metadata 补造可信来源。
- 已要求调用来源的入口在来源缺失、身份或策略漂移时失败关闭，不得降级到 legacy 绕过；受管请求派发后不得换连接、模型、Adapter 或网关重试未知结果。恢复必须沿用并核验原执行身份，不能改逻辑调用 ID 伪装成新请求。
- 上下文优化必须保留 system、最新用户输入及受保护的结构/引用标记；确定性压缩不得改写非文本 parts。保真失败应按既有合同回退原文并重新核对预算，不能继续使用失真结果。
- 压缩或摘要完成不等于满足上下文上限；准入须同时计入输入估算、输出预算和安全余量，并检查 `fits_context`。估算 Token 不等于供应商实际 tokenizer 或账单，不得通过破坏保真约束或静默替换模型来绕过预算拒绝。
- 日志、审计、安全回执和 checkpoint 只能保存允许的脱敏身份、计数和错误摘要，不得写入凭据、完整上下文、派生摘要或隐藏推理正文。
- 修改上述边界至少运行 `server/tests/test_provider_call_context.py`、`server/tests/test_provider_readiness_admission.py`、`server/tests/test_context_engine.py`，并补充受影响入口的 `test_provider_context_*` / `test_provider_call_context_*` 用例及第 5 节 Provider 出口检查；不能以一个入口通过代表所有入口通过。

事实入口：[Provider 控制面](docs/MODEL_PROVIDER_CONTROL_PLANE.md)、[可信调用来源](server/model_router/call_context.py)、[上下文实现](server/context_engine/core.py)。

## 7. workflow-native 与经典工作流规则

workflow-native 是实验线。经典工作流是 `/workflow` 默认入口。任何新增节点、运行器分支或校验规则必须遵守：

- 前端节点类型、后端 `NativeNodeKind`、validate 规则、测试用例和文档必须同步更新。
- `/api/workflow-native/validate` 只做静态校验，不调用模型、RAG、MCP 或外部 HTTP。
- 涉及外部请求、文件读取、模型调用的节点必须有默认关闭或安全降级路径。
- 每新增一类节点至少补一条合法样例和一条非法样例测试。
- 工作流执行面板应按节点聚合 `node_delta`，不得把同一节点的流式片段无限堆成大量独立卡片。
- React Flow Controls 在深色画布上必须保持图标可见；修改 `client/src/index.css` 后需在 `/workflow` 手动检查。

### 7.1 Typed workflow value contract

- Classic workflow inputs and runtime variables are JSON-safe values: `null`,
  string, finite number, boolean, object, or array.
- Text-only consumers must use the shared stable conversion: strings stay
  unchanged and all other values become compact JSON. Do not add node-local
  `str(...)` coercion for workflow values.
- Continuations and durable execution snapshots must preserve value types across
  pause, resume, and process restart.
- `json_serialize` outputs JSON text; `json_deserialize` outputs a typed value and
  must emit an error for invalid JSON instead of returning the source text.
- `annotation` is snapshot-only metadata. It cannot connect to control edges and
  must never enter topology, execution, RunRegistry, or SSE node events.
- The SSE event vocabulary and string `final_output` contract remain stable;
  only values inside the existing `variables` object may now be typed JSON.
- Changes to this boundary must run
  `server/tests/test_workflow_typed_values.py` and
  `server/tests/test_workflow_run_contract.py` in addition to affected workflow
  and Xpert regressions.

## 8. 元智能体规则

元智能体用于把自然语言目标拆解为可编辑的经典工作流草稿。

- 前端入口：`/agents/meta-agent`。
- 后端接口：`POST /api/meta-agent/generate-workflow`。
- 后端实现放在 `server/meta_agent/`，不得把 planner 逻辑继续堆进 `server/main.py`。
- 元智能体生成的 workflow 必须经过 `workflow_native.validate_workflow_graph` 校验后再返回。
- Docker 镜像必须复制 `server/meta_agent/`，否则容器会因 `ModuleNotFoundError: meta_agent` 无法启动。
- 变更元智能体时必须运行：

```bash
python -m pytest server/tests/test_meta_agent.py -q
```

### 8.1 EvoAgentX Meta Planner Graph IR V3 护栏

Meta Planner V2 只生成候选 Xpert，并使用 Authoring Proposal 作为唯一持久化来源：

- Capability Snapshot 必须实时来自 Workflow Node Registry、Middleware Registry
  和当前资源 Store；禁止在 Planner 内维护第二份可生成节点或资源 ID 清单。
- Snapshot 只能暴露 `server/meta_agent/node_adapters.py` 中存在版本化编译适配器的
  节点；Registry 的展示开关不等于 Planner 可编译能力。
- Planner 新生成结果必须单写 Graph IR V3，显式声明 typed ports、变量来源、控制边、
  绑定目标和唯一最终输出。Typed IR V2 只允许无损双读；来源歧义必须 fail-closed。
- 模型只可输出 Graph Intent；资源版本、Handle、执行效果、安全属性和 compiler
  checksum 必须由服务端依据 NodeContract、Capability Snapshot 和资源 Store解析。
- Graph IR data 边不得写入 Native Workflow 拓扑或改变 classic runner 调度。
- Snapshot 只包含安全元数据和规范化 hash，不得包含凭据、完整 Tool Schema、知识正文、
  Plugin/Skill 文件、工具输出或本地物理路径。
- Sandbox、Browser、Client Tools、Automation、Authoring 等高风险能力默认不授权；
  只有用户在当前请求中显式选择后才能进入模型可见 scope。
- 单次候选生成最多三次模型调用：任务规划、能力编译、一次定向修复。禁止无界修复循环。
- 不保存模型隐藏推理；只保存计划摘要、公开假设、选择理由、验证报告和安全统计。
- 生成结果必须依次通过 Pydantic、Registry、workflow validate、特殊绑定边、资源版本、
  冲突/循环和无副作用发布预检。
- Create/Update 候选均写入 `AuthoringProposalStore`；更新必须固定 `base_revision`。
- Update 目标包含当前无适配器节点时，必须在任何模型调用前 fail-closed；禁止以完整
  替代候选静默删除 JSON、Agent Table、Knowledge、Vision 或其他未知节点。
- Planner、人工候选编辑和批准均不得创建发布版本或启动运行。批准只写 Xpert 草稿，
  最终发布必须在 Studio 中显式完成。
- 变更 Meta Planner V2 时至少运行：

```bash
python -m pytest server/tests/test_meta_planner_v2.py server/tests/test_meta_agent.py -q
cd client
npm.cmd run build
```

### 8.1.1 NodeContract V3 护栏

- 所有 `NativeNodeKind` 必须在 `NodeContractRegistry` 中唯一登记；未知或缺失契约必须 fail-closed。
- `contract_status=complete` 不等于 Planner、Evaluator、Evolution 或 App 可用。入口许可必须由契约显式声明。
- Capability Snapshot 只允许完整契约、真实 Adapter、Adapter 版本和 compiler checksum 一致的节点；当前范围严格为 22 类，不得借由画布节点存在性继续扩张。
- NodeContract 版本与 Planner IR 版本独立。Capability Snapshot V10 声明
  `ir_version=3`、`supported_ir_versions=[2,3]` 与 `control_flow_contract_version=2`。
- `checksum` 覆盖完整契约，`compiler_checksum` 仅覆盖编译关键事实；标题、图标和分类不得使 Adapter 失效。
- 前端 fallback 只能保存展示信息，不得伪造 Planner 状态、端口、安全策略或 checksum。
- 发布、Evaluator、App 和 Evolution 的静态节点策略必须查询 `NodePolicyService`；资源、Toolset、循环和中间件领域检查不得被删除。
- 修改节点契约至少运行 `test_workflow_node_contracts.py`、Workflow Registry/Validator、Meta Planner、Xpert Publish、Evaluator、App、Evolution 和前端构建。

### 8.1.2 Meta Planner V3/V4 路线护栏

- Meta Planner 的唯一目标路线是 `docs/META_PLANNER_V3_V4_ROADMAP.md`：V3 固定十轮依赖方向，V4 轮次必须在 V3 收口审计后确定。
- 单轮执行计划可以依据代码和测试证据调整内部批次、文件组织和小范围边界，但不得未经审计改变 Graph IR/Headless Authoring 前置关系、读写顺序、安全门禁或 V3/V4 分界。
- V3 Round 1–2 完成前不得开放新 Planner 节点；纯节点和控制流未稳定前不得开放动态资源；只读资源未稳定前不得开放写节点；效果、幂等和评测未稳定前不得开放等待、循环、Handoff 或 Automation。
- ModelMirror 的 NodeContract、classic runner、Authoring Proposal、资源 Store 和发布审批边界保持权威；不得以引入 EvoAgentX 或其他 Workflow Runtime 绕过现有契约。
- 鼓励复用、适配或重写宽松许可证开源实现，但必须逐文件锁定官方 commit、相对路径、许可证、第三方依赖、SHA-256、`reuse/adapt/rewrite/reject`、NOTICE 和测试映射。
- AGPL、source-available、混合许可证或来源不明实现默认仅作行为参考并独立重写；任何例外必须先完成新的许可证与架构审计。
- Planner、Optimizer 和 Migration 能力始终只能生成候选、差异和报告，不得自动批准、静默覆盖人工草稿或发布线上版本。

### 8.1.3 Meta Planner Headless Authoring 护栏

- V3 候选和可无损恢复的 V2 候选必须使用 `GraphPatchEnvelopeV1`；不得把前端或模型输出的完整 Native Workflow 直接持久化。
- Patch 只能引用 Planner ref、命名端口和 Adapter config。资源版本、Handle、Schema、执行策略和 checksum 必须由服务端推导。
- Preview 必须无副作用；Apply 必须重新读取 Proposal、目标 Xpert 和 Capability Snapshot，并同时绑定 revision、Graph checksum、candidate checksum 与 Preview checksum。
- `input/output` 为 compiler-managed。无法表达的画布修改、资源漂移、类型或基数错误必须显式 fail-closed，不得静默忽略。
- Headless Apply 只更新 pending Proposal 一次；不得创建 Xpert 草稿、版本或运行。安全 receipt 不得保存 Prompt 正文、资源内容、工具输出或凭据。
- Meta Planner Proposal 创建时的授权范围不得被后续整包 PATCH 扩大；Headless 请求必须遵守正文大小和 JSON 深度上限，持久化失败不得在内存中留下已递增 revision。
- 有损 V2 转换继续走兼容读取、校验和审批路径，禁止 Headless Apply。旧整包 Proposal PATCH 必须将 Graph IR 标记为 stale。
- 当前节点范围严格为 22 类：原七类、五种纯节点、四种受限控制流、两种只读资源、显式附件视觉 V2 和三种受控 Agent Table 写入 V2；写权限默认关闭，循环、等待或交互节点继续禁用。

### 8.1.4 Meta Planner 控制流护栏

- 模型只能引用 Planner ref 与语义 outcome；Native handle、route ID、变量、join 和终点变量必须由 Adapter/编译器推导。
- Condition 只允许 `matched/unmatched`，Multi Route 只允许 `case_1...case_8/default`，普通节点只允许 `success`。
- 候选必须通过有界静态场景分析；循环、死路、影子规则、不可证明默认路径、不可达节点和路径上不保证存在的数据必须 fail-closed。
- Output V2 只允许 1-8 个受信任来源并执行 `exactly_one_arrived`；零个或多个来源不得降级选择。
- Evaluator 路径证据只读取内部 Planner checkpoint；不得用物理节点 ID、SSE 推断或 UI 状态替代。
- 循环、等待、HITL、Handoff、Trigger、`question_classifier` 和表达式引擎不因本轮控制流开放而获得 Planner 权限。

### 8.2 EvoAgentX Evaluator 护栏

- Vision V2 只能消费编译器管理的单附件输入，单独固定用户授权的视觉模型及有效 Managed Binding；不得回退、自动替换模型或从文本/Agent 构造资产 ID。
- 附件评测复用 FileAsset，DatasetVersion 保留版本绑定，Run 固定原件 hash 并在执行前复核。草稿解除引用不得删除已发布版本使用的原件。
- 视觉评测必须保留 `xpert_evaluation` 身份；旧视觉、嵌套附件传播和公共 App 继续拒绝。文本 override 不修改视觉模型。
- 每页视觉调用进入统一预算与并发控制；回执缺失 token 时标记不可验证，不得按文本长度估算图片费用。
- 已派发视觉请求的结果不确定时禁止恢复自动重发，保留安全回执与费用不确定性。最终答案正确但没有真实视觉证据不能通过 `workflow_vision_match`。

- Dataset 草稿必须使用 revision，Evaluation Run 只能引用不可变 DatasetVersion。
- 基线和候选必须在创建 run 时固定 XpertVersion 或 Authoring Proposal revision、
  workflow checksum、资源版本、模型策略、seed 和预算。
- 评测复用 classic runner 的内部 capture；普通目标继续只读，V2 Agent Table 写入只允许服务端固定的私有隔离 Backend，不得通过 HTTP 回环、活表回退或复制第二套 Workflow Runtime。
- 安全预检必须 fail-closed 拒绝等待、Handoff、Automation、HITL、Memory/Todo/
  Knowledge/Data X/Authoring 写入、Browser、Client Tools、Sandbox 写入和不安全 Plugin。
- Toolset 仅允许固定版本中 `read_only=true` 且 `sensitive=false` 的工具。External
  Xpert 必须固定版本并递归通过同一预检。
- Knowledge 查询必须固定 run 创建时的活动索引版本，不能在运行中漂移到新索引。
- 预算必须覆盖 repetitions、并发、单用例超时、模型调用、工具调用、token 和输出长度。
  usage 缺失时允许保守估算，但报告必须明确标记。
- 重启恢复只能重跑未完成 work item；已完成项、终态工具和报告不得重复生成。
- Evaluator 只能生成报告；不得批准 Proposal、写 Xpert 草稿、发布版本或改变线上资源。
- `server/Dockerfile` 必须复制 `evaluations/`；新增后端包不能只依赖宿主机挂载或 pytest
  的仓库根路径，必须通过重建镜像验证真实 import。
- 修改 Evaluator 时至少运行：

```bash
python -m pytest server/tests/test_xpert_evaluations.py -q
python -m pytest server/tests/test_meta_agent.py server/tests/test_xpert_publish.py -q
cd client
npm.cmd run build
```

### 8.3 EvoAgentX Prompt Evolution 护栏

- Evolution 只能修改固定 revision 下选定的 `workflow_agent.rolePrompt`、
  `promptSuffix` 或单个 Prompt Profile `template`，不得修改图结构、模型、资源或中间件。
- DatasetVersion 必须按固定 seed 拆分优化集和验证集；验证集正文不得进入候选生成上下文。
- optimizer 每代最多一次生成和一次 JSON 修复；候选必须保留模板变量、通过敏感信息与长样例复制检查。
- 候选执行必须调用 Evaluator 的内部固定快照入口，继续使用只读 fail-closed 预检和相同预算。
- 最终 Proposal 只能由独立验证集的非退化门禁创建。目标 revision 漂移时必须标记 stale，禁止写回。
- `prompt_profile_update` 批准后只更新 Profile 草稿；Xpert/Profile 均禁止自动发布。
- RunRegistry checkpoint 不得保存完整 Prompt、用例正文、模型输出全文、隐藏推理、工具结果或密钥。
- `server/Dockerfile` 必须复制 `evolutions/`；修改 Evolution 时至少运行：

```bash
python -m pytest server/tests/test_xpert_evolutions.py server/tests/test_xpert_evaluations.py -q
python -m pytest server/tests/test_xpert_runtime_authoring.py server/tests/test_meta_agent.py -q
cd client
npm.cmd run build
```

### 8.4 EvoAgentX Structure Evolution 护栏

- Structure Evolution 只能接受 `server/evolutions/models.py` 定义的类型化 mutation；
  不得执行模型生成的代码、任意 JSON Patch、任意节点 ID 或任意 binding handle。
- Capability Snapshot、Xpert draft revision、DatasetVersion、资源版本、模型策略和预算必须在
  run 创建时固定。未授权、消失或 Schema 漂移的资源必须在评测前阻断。
- 输入和最终输出节点不可删除或替换；现有 Agent 的 Prompt、模型和输出契约不可由结构
  mutation 修改。新增 Agent 只能使用用户固定的默认模型和编译器生成的安全初始配置。
- 只允许 Evaluator-safe 控制节点、只读资源和安全中间件。Handoff、HITL、Human
  Intervention、HTTP、直接 MCP、Code、Sandbox、Browser、Client Tools、Automation
  与写入能力不得进入候选。
- 特殊绑定边必须由编译器生成固定 `expert / knowledge / toolset / plugin / middleware`
  handle，且不得进入控制流拓扑、变量可达性或普通节点调度。
- 每个候选必须依次通过 mutation schema、授权、Registry、workflow validate、资源循环与
  冲突、无副作用发布预检和 Evaluator 只读预检。静态失败候选可保留安全 issues，但不得
  创建 Evaluation Run 或消耗评测预算。
- Holdout 不得进入 optimizer 上下文。最终晋级除质量和指标门禁外，还必须满足模型调用、
  estimated token、P95 延迟和图复杂度门禁。
- 通过门禁后只能创建 pending `xpert_update` Proposal。目标 revision 漂移时必须标记
  stale，禁止覆盖草稿或自动发布。
- 候选图 API 不得返回 Prompt、middleware config、凭据、工具输出、数据集正文或隐藏推理。
- 修改 Structure Evolution 时至少运行：

```bash
python -m pytest server/tests/test_xpert_structure_evolutions.py server/tests/test_xpert_evolutions.py -q
python -m pytest server/tests/test_xpert_evaluations.py server/tests/test_meta_agent.py -q
cd client
npm.cmd run build
```

### 8.5 Benchmark Catalog 与生成护栏

- Benchmark 产品层只能统一 Manifest、目录和任务来源；不得复制
  `XpertEvaluationStore`、`KnowledgeEvaluationStore` 或 Agent Workspace/Penguin Runtime。
- 内置 Pack 必须是仓库可证明来源的自有合成数据，固定 source、license、版本和规范化
  SHA-256；不得在运行时联网下载或静默更新。
- Agent 标准 Pack 的核心门禁只允许 `exact_match`、`contains` 和 `json_schema`。
  LLM Judge 只能作为附加维度，不能决定标准回归是否通过。
- Catalog Pack 不可编辑。实例化必须在一个 Store 原子写入中创建草稿和完全一致的不可变
  v1；后续草稿修改不得改写 v1，并应把 calibration 标记为 stale。
- 旧 Dataset 缺少元数据时必须按 `origin=manual` 兼容读取，不得要求破坏性离线迁移。
- 标准 RAG Pack 必须使用仓库自有、锁定、带 checksum 的合成语料。实例化只有在双索引、
  Gold 唯一解析、不可变评测版本和活动指针全部成功后才能对用户可见；失败和取消必须清理
  半成品知识库。
- 托管 Benchmark KB 必须拒绝上传、文档删除和 Knowledge Inbox 写入，但允许流水线候选、
  固定版本评测、激活、回滚和删除整个 KB。内部 provisioner 的绕过能力不得暴露给普通 API。
- RAG Gold Pack 只能保存稳定逻辑 anchor；实例化时必须唯一解析真实 document/chunk/source
  block。跨分块比较优先使用 `match_mode=source_block`，不得用当前 Top-K 结果重写 Gold。
- 知识库定向生成必须固定 `kb_id + pipeline_version_id`、文档 hash 和处理/分块/检索 Profile。
  只允许向生成模型发送分层抽样的受限证据；Job 不得持久化正文或完整生成 Prompt。
- 知识 Gold Blueprint 必须由服务端固定 evidence、source block、query marker 和题型。模型
  返回的 anchor quote 必须能在固定 evidence 中验证，问题必须包含每个 Gold block 的目标
  marker；未知、跨库、跨版本引用和无针对性的通用问题必须 fail-closed。
- 知识校准只能读取固定索引并报告 Gold rank、无答案误召回和错误，不得根据 Top-K 改写
  Gold。warning 必须显式确认；生成的无答案题必须逐题确认；任何编辑都必须使校准 stale。
- 无答案样例必须显式 `expected_no_result=true` 且引用为空；Recall/MRR/nDCG/Citation 仅聚合
  正样例，No-result Accuracy 与 False-positive Rate 单独报告。
- Published EvaluationSetVersion 不可变，草稿编辑不得使固定版本报告 stale；未固定版本的
  旧 revision Run 继续执行原 stale 门禁。
- 后续定向生成必须固定目标 revision/version、能力摘要、模型、资源版本和 Dataset revision；
  生成结果只能进入待审核草稿，不得批准 Proposal、修改线上 Xpert 或自动发布。
- 定向生成只允许一次生成和一次 JSON 修复。生成任务必须保存安全 Job 状态；重启后应
  复用相同 generation job 已落盘的数据集，不能重复创建草稿。
- 固定目标必须编译为安全 `target_anchors` 和有限专业 `focus_terms`。每条模型生成用例必须
  引用真实锚点、声明 1–3 项能力矩阵，并由服务端证明输入包含精确专业词或至少两个锚点专业
  标记，同时说明针对性理由、压力点
  与通用底模区分证据，并标记 `basic / edge / adversarial`。不得接受无法关联目标 Prompt、
  契约或资源的通用常识题，也不得允许模型发明锚点外专业词。
- Benchmark 解析器只能确定性规范化 targeting 派生元数据，并必须写入可见的
  `normalization_notes`；严禁在规范化中改写题目、历史、Gold、JSON Schema、工具期望或难度。
  找不到真实 anchor、合法能力或足够题面专业证据时必须 fail-closed。工具名、知识文档名和
  Prompt Command 别名必须保持精确匹配，不能被语义近似放宽。
- 定向生成必须先由服务端生成逐题 Blueprint，固定能力矩阵、难度、真实资源锚点和压力类型；
  模型不得决定或扩大授权范围。结构输出、多轮、工具、知识引用和 Prompt Command 必须分别
  具有可机器验证的 Schema、历史、固定工具名、固定文档名和 `/alias` 证据。
- Blueprint 固定的 locale、coverage、target refs、工具必选/禁用集合、知识文档和 JSON Schema
  必须由服务端注入；不要要求模型重复回传这些字段。模型输出只承担题面、历史、解释字段及
  不依赖固定资源的文本 Gold。
- Toolset、Knowledge 和 Prompt Command 能力只有在固定版本可解析出安全工具名、文档名或命令
  别名时才可进入生成覆盖；缺少可验证 Gold 来源时不得让模型猜测 ID 或名称。
- 用例数不少于 6 时，edge 与 adversarial 各不得少于 25%，basic 不得超过 30%，且每个
  用户选择的覆盖项至少出现一次。选择两个以上能力时，至少 60% 用例必须组合多个能力，
  每项能力须出现在组合题中，并在可行时形成至少三种组合。针对性证据和固定基线逐例分数
  必须在管理 UI 可检查。
- 会话样例只能由用户显式选择；传给生成器的能力快照不得包含附件正文、长期记忆、
  私有工具输出、凭据或物理路径。`tool_call_match` 只能保存工具名和稳定顺序，禁止保存
  参数或结果。
- 校准只能验证评分契约、重复、泄漏、难度和基线表现，不得使用当前回答或 Top-K 结果
  改写预先固定的 Gold。针对性校准必须同时执行同模型通用对照：保留工作流骨架与输出契约，
  移除领域 Prompt、命令和资源绑定；默认专业目标至少领先 `0.10`，否则产生 warning。
- JSON 生成器兼容推理模型时，只能从 provider-specific reasoning 字段提取一个可解析 JSON
  对象，不得返回、持久化或记录外围推理文本；普通聊天不得启用该兼容路径。
- 生成失败必须先依据安全诊断区分空响应、契约缺失和截断：仅允许持久化 `finish_reason`、
  content/reasoning 字符数、契约存在性、候选顶层键名和标准 token usage。不得保存 reasoning
  正文，也不得以增加重试次数或无依据提高 token 上限代替根因修复；可恢复错误只消费既有的
  一次 JSON 修复机会。
- Benchmark 生成与修复调用使用低 reasoning effort，为结构化正文保留 completion 预算；
  不得把该设置扩散到普通聊天、Evaluator 或其他模型调用路径。
- 生成 Dataset 仅在同 revision 校准为 `calibrated` 后可发布；`warning` 必须由用户显式
  确认，`pending / failed / stale` 必须阻断。编辑用例或目标 checksum 漂移后必须重新校准。
- Benchmark API、报告和 checkpoint 不得保存完整 Prompt、知识正文、工具参数/结果、隐藏
  推理、路径、凭据或未选择的会话内容。
- `server/Dockerfile` 必须复制 `benchmarks/`。每轮在完成非 Docker 验证后停止，等待用户
  确认共享栈空闲，再执行 `--build --force-recreate` 和人工验收。
- 修改 Benchmark Catalog 或 Dataset 元数据时至少运行：

```bash
python -m pytest server/tests/test_benchmark_catalog.py server/tests/test_benchmark_generator.py server/tests/test_xpert_evaluations.py -q
python -m pytest server/tests/test_rag_benchmark_generator.py server/tests/test_rag_benchmark_standard.py server/tests/test_rag_evaluation.py server/tests/test_rag_retrieval_v2.py -q
cd client
npm.cmd run build
```

## 9. MCP 开发规则

MCP 原生集成属于后端进程管理和工具执行能力，开发时必须：

- 后端代码放在 `server/mcp/` 包内。
- 使用官方 `mcp` Python SDK 的 `ClientSession` 抽象。
- MCP Server 工作目录限制在 `server/mcp/sandboxes/`。
- 校验 `server_command`，禁止 shell 拼接和特殊字符注入。
- 连接必须有超时、断开、重试和清理逻辑。
- 前端从 `client/src/data/mcpProjects.ts` 读取命令，不硬编码命令。
- MCP 一键安装依赖容器内 `npm` / `npx`。服务端 Dockerfile 通过 Node runtime stage 提供这些命令，不应使用 Debian `apt install npm` 的长依赖链。

## 10. Xpert 发布、Goal 与 Handoff 规则

可发布 Xpert 是当前智能体主路径。修改 `server/xperts/`、Xpert Studio、HandoffExecutor 或 GoalCoordinator 时必须遵守：

- 草稿修改不得改变已发布版本；发布版本是不可变 workflow 快照。
- Xpert Chat 和自动 Handoff 必须复用 classic workflow runner，不通过服务自身 HTTP 回环调用。
- 自动 Handoff 只领取显式 `xpert:<slug-or-id>` 目标；普通 Agent 名称继续由人工 Inbox 处理。
- Planner 与目标 Xpert 在 Goal/Handoff 启动时固定发布版本，重试不得静默切换版本。
- 暂停只阻止新任务派发；取消不承诺强杀正在运行的模型请求，迟到结果只能进入审计。
- 文件型 Store 必须使用进程内锁和原子临时文件替换；测试默认使用临时目录。
- 修改该链路至少运行 Xpert Store、HandoffExecutor、Goal、RunRegistry 与对应前端构建测试。

## 11. 文件、记忆与 Knowledge Pipeline 规则

- 会话附件只能在用户显式选择时注入 Xpert、共享给 Goal 或提升到知识流水线。
- 跨 Xpert 的 conversation memory 不得隐式共享；模型提出的长期记忆必须先生成候选并由用户批准。
- API、SSE、checkpoint 和日志不得暴露本地绝对路径、附件全文、完整 prompt、embedding、vector namespace 或密钥。
- Knowledge Pipeline Job 必须固定 draft version 和源快照，按 `load/vision/process/chunk/embed/store` 顺序更新持久化 stage 状态；视觉未启用时 `vision` 必须安全跳过。
- Knowledge Pipeline Graph 只允许编译为现有 Draft，不得直接写向量/FTS5 索引或创建第二套 executor。Job 必须同时固定 `graph_revision` 与 `draft_version`。
- Graph 保存使用乐观 revision；非法 DAG、错误端口、缺失阶段、双分块器、孤立启用节点或过期 revision 不得修改 Draft。旧 Draft 表单更新图配置时必须保留节点坐标。
- Graph 节点预览不得写 Draft、Job、索引或版本，最多返回 20 条截断摘要。Embedding、双索引和检索预览只能返回安全能力/profile；图像预览不得返回原图、Base64 或完整 OCR 正文。
- 图片与扫描 PDF 必须标记为 `pipeline_required`，不得进入 legacy 即时索引。上传必须校验扩展名、声明 MIME、真实格式、10MB 文件限制、损坏文件和 40MP 解压像素上限。
- `image_understanding` 只能作为 `data_source -> image_understanding -> structured_processor` 的可选阶段；启用时必须显式固定视觉模型，并通过 PDFium/Pillow 与网关能力预检。
- 视觉模型输出必须使用严格 JSON 契约并转换为统一 DocumentBlock。逐页缓存必须绑定 source hash、视觉模型和配置 hash；重试只复用成功页，失败页必须重跑。
- 视觉 `strict` 策略任一选中页失败都阻止候选 ready；`continue_on_error` 仅在仍有可索引内容时允许带 warning 继续。checkpoint 只记录来源 ID、页码、状态、耗时和安全错误摘要。
- Processor 必须先产出稳定 `ProcessedDocument / DocumentBlock`。标题、段落、列表、表格、代码块和 PDF 页码不得在分块前退化为无结构字符串；表格和代码块清洗不得破坏内容。
- `general / qa / summary` 模式、模型 ID、生成上限、清洗选项和失败策略必须固定进候选版本 `processor_profile`。QA 索引问题并返回答案与来源，Summary 索引摘要并返回对应原文。
- 逐文档处理状态与产物必须持久化。重试只重跑 source hash 和 processor profile 未命中的失败文档，但 vector/FTS5 索引必须始终从完整成功产物重新原子构建。
- `continue_on_error` 仅在至少一个文档成功时允许生成带 warning 的候选；`strict` 任一文档失败都必须阻断 ready；所有文档失败不得产生版本。
- Processor preview 不得写草稿、Job 或索引，只能返回最多 20 个截断结构块/生成项。生成请求、preview、Job API 和 checkpoint 不得暴露正文全集、问答全文、prompt、路径或密钥。
- 候选索引不得自动上线。必须支持隔离预览、人工激活和历史版本回滚。
- 诊断候选、可首次激活版本和 Formal/promotion 证据必须区分。解析降级、缺页、截断、缺失回执或文档失败不能因为 `continue_on_error` 保留了其他结果，就取得首次激活或晋级资格。
- 内容合同须核对 parser、chunker、lexical 组件的实际回执与源文件/处理产物，不信任单独保存的 `current` 标签。旧 Formal 记录可读，但缺失当前内容证据不能授权新晋级；旧已激活版本的读取与回滚按既有合同保留，不静默迁移。
- 新估算 Token 分块合同的 `estimated_tokens` 是可重放、与模型无关的预算单位，不是供应商 tokenizer。标题前缀后的 `index_text` / `context_text` 仍须受预算约束；生成 QA/摘要也必须通过相同分块、来源绑定和去重，不能直接绕过分块器入索引。
- 完整内容合同只是资格前提，不能替代固定 Gold、独立 calibration、真实 Provider 身份与评测门禁；内容哈希是完整性绑定，不是匿名化或认证签名。当前合同与历史阶段的适用边界见 [RAG 集成指南](docs/RAG_INTEGRATION.md)。
- 修改内容合同须补充 `test_rag_parser_contract.py`、`test_rag_parser_pipeline_contract.py`、`test_rag_chunking_contract.py`、`test_rag_generated_chunking_contract.py`、`test_rag_lexical_contract.py`、`test_rag_lexical_pipeline_contract.py` 与 `test_rag_evaluation_integrity.py`；这些用例均在 `server/tests/`，不替代本节既有流水线回归。
- Advanced RAG V2 的向量与 FTS5 索引必须同生共灭；任一索引构建或计数校验失败，必须清理两个候选 namespace，且不得生成 ready 版本。
- 分块、Embedding、检索模式、权重、Top-K、阈值和 Rerank 必须固定在候选版本 profile；预览覆盖不得静默修改版本配置。
- 父子分段只索引子段，返回父段上下文时必须保留命中子段、字符偏移和 CitationAnchor，避免引用漂移。
- Rerank 外部调用必须有超时、严格响应校验和 fail-open；降级只返回 warning，不得记录完整问题、文档正文、工具输出或密钥。
- 离线评估用例必须使用稳定 `source_document_id`、chunk/source block/page 等安全引用，不得依赖候选版本内部 namespace 或版本前缀文档 ID。
- Evaluation Set 修改必须使用 revision 乐观并发；Evaluation Run 必须固定评估集快照、目标版本和检索配置，运行中的编辑不得改变既有结果。
- 评估 checkpoint、RunRegistry metadata 和安全排名只记录 ID、rank、分数、耗时、数量与错误摘要，不得保存完整问题、文档正文、Citation snippet、prompt、工具输出或密钥。
- `required` Promotion Gate 必须校验评估运行成功、知识库与候选版本匹配、评估集 revision 仍为当前版本且门禁通过；`advisory` 模式保留人工激活兼容路径。
- Knowledge Runtime Toolset 只能访问 `workflow_agent.knowledgeBaseIds` 显式声明的 1 至 5 个知识库。模型不得通过工具参数扩展作用域；`toolNames` 仍只过滤 MCP 工具。
- `knowledge_search/get/cite/propose_write` 必须继续经过 Runtime middleware、tool policy、audit 和 checkpoint。工具输出与审计不得保存完整知识正文或写入提议正文。
- Classic workflow 的知识分类只承载消费能力；数据源、Processor、分块、Embedding、索引、策略、评测和版本管理由 `/rag` 独占，不得以占位 stage 重新进入工作流节点库。
- 新建 `knowledge_retrieval` 必须使用 `contractVersion=2` 并显式配置 `knowledgeBaseId`。节点只调用 `RagService.search_knowledge`，不得额外生成 RAG 回答；`result` 模式保留 typed object，`context` 模式返回纯文本。
- `knowledge_citation` 仅用于旧图加载和执行兼容，不得重新进入节点库或 Planner。旧节点缺失知识库 ID 时，只能在恰有一个可用知识库时兼容；零个或多个必须 fail-closed。
- `vision_understanding` 只执行一次性图片或扫描 PDF 理解，不得创建 RAG Job、Chunk、索引或知识版本。私有 Workflow 只能读取 `workflow:<workflow_id>` 作用域，Xpert/Goal/Handoff 只能读取运行元数据中显式共享的附件。
- 视觉节点必须显式选择支持图片输入的模型，并遵守图片像素、PDF 页数、输出正文与失败策略上限。公开 App 因不提供附件上传而必须在部署预检中拒绝该节点。
- 通用视觉底层位于 `server/multimodal/`；RAG 视觉处理器只能作为 DocumentBlock 适配层复用它，不得重新分叉 VLM 请求、图片校验或 PDF 渲染实现。
- 修改工作流知识消费至少运行 `test_workflow_knowledge_retrieval_v2.py`、`test_workflow_knowledge_citation_node.py`、`test_workflow_native_validate.py`、节点 registry 测试和前端构建。
- 修改工作流视觉理解至少运行 `test_workflow_vision_understanding.py`、`test_rag_vision.py`、`test_file_asset_api.py`、`test_xpert_app_api.py`、节点 registry/validate 测试和前端构建。
- 模型写入只能生成 `KnowledgeWriteProposal`，不得直接修改知识库。`/rag/:kbId/inbox` 是唯一正式审批入口；pending 编辑必须使用 revision 乐观并发。
- 批准提议只能创建受管文档和候选 Pipeline Job，不得自动激活。提议候选必须标记 `promotion_required=true`，通过 Evaluation Gate 后才能由 `/promote` 切换活动版本。
- 批准创建 Job 失败必须回滚受管文档并保持提议 pending；拒绝不得创建文档、Job 或候选版本。
- 旧索引不得静默迁移。没有 V2 active version 时继续使用 vector-only legacy 路径，并在能力/诊断信息中明确降级状态。
- 失败、取消或重启恢复不得改变 active version；失败/取消必须清理未完成 candidate namespace。
- 普通 RAG、Chat RAG、`knowledge_retrieval` 与 `knowledge_citation` 统一读取 active version；未激活版本的旧知识库保持 legacy index 兼容。
- Xpert 与本地 Dify 只用于核对领域维度和异常行为；不得复制 AGPL 或许可证不明实现。GraphRAG 在检索评估与 Knowledge Agent 读写审批闭环稳定前保持暂缓。
- 修改知识流水线必须运行 `test_rag_pipeline_graph.py`、`test_rag_processor.py`、`test_rag_pipeline.py`、`test_rag_pipeline_execute.py`、`test_rag_retrieval_v2.py`、`test_rag_vision.py`、`test_rag_evaluation.py`、`test_xpert_runtime_knowledge_toolset.py`、RAG integration 和 workflow citation 回归，并重建 Docker 做 Graph revision、视觉节点预览、逐页恢复、Processor、双索引、混合检索、Rerank、评估门禁、知识审批与版本切换验收。

## 12. 持久化与工作区隔离

- `server/xperts/storage/`、`server/xpert_runtime/storage/`、`server/rag/storage/`、`pipeline_processed/` 与上传目录是运行数据，不得提交。
- 影响文件型 Store 时必须覆盖进程重载、原子写入、损坏/缺失数据降级和并发更新边界。
- 后端必须在构造 Runtime Store 前取得 `AGENT_TASK_STORAGE_DIR` 的 OS 独占锁，并持有至进程退出；不能等到 startup 才领取。不支持同目录多 worker、预加载后 fork 或跨主机共享，进程内锁与原子写入不能代替目录所有权。
- `.runtime-owner.lock` 文件存在不等于当前被占用；不得删除、替换锁文件抢占，或在原进程存活时替换运行目录。离线恢复须先停止原后端、独占目录并保存证据，不能把备份恢复当作重发未知外部请求的许可。
- 已接入持久根预算的执行必须使用服务端登记的父子关联；不得用用户输入、`runtime_metadata` 或旧 ContextVar 猜测父身份。准入应原子检查并扣减子执行与全部祖先，恢复沿用持久计数，取消、失效 lease 或不确定持久化结果阻断后续派发。
- 已完成的子项只复用原结果；已派发但结果未知的请求不得自动重发，也不得删除关联或更换调用位置作为新根执行。已发生副作用与已准入计数不因取消自动回滚或退款；恢复和只读状态查询不能创建第二次执行。
- 恢复承诺限于已支持的持久等待与顺序批量窗口，并须核验原执行身份、快照和回执；不能推导为任意节点恢复、多实例高可用、Goal 全局预算、外部“恰好一次”或自动补偿。详细边界以 [Runtime 契约](docs/XPERT_RUNTIME.md) 与[恢复教程](client/src/content/help-center/articles/recover-workflow-run.md)为准。
- 修改目录所有权、预算或恢复至少运行 `server/tests/test_workflow_r8a_directory_owner.py`、`server/tests/test_xpert_execution_budget.py`、`server/tests/test_workflow_r8a_execution_fencing.py` 及受影响的 `test_workflow_r8a_*` / `test_workflow_r8b_*` 用例；涉及持久化还需独立目录的重启恢复验收，不能复用共享数据。
- 当前主工作区有无关脏改动时，优先创建独立 `codex/` worktree/branch；不得把 APK、根级临时 package 文件、`.env` 或其他轮次改动混入提交。
- Docker 重建前先确认 compose 挂载覆盖 Xpert、Runtime 与 RAG 持久化目录；重启后执行恢复验收。

## 13. Xpert App/API 高风险规则

- App 必须固定不可变 `XpertVersion`；客户端不得指定模型、替换 workflow 或绕过部署版本。
- 分享 token 和 API key 只允许显示一次，服务端只能保存哈希、前缀、状态和脱敏用量。
- URL 分享凭据必须放在 fragment，前端读取后立即从地址栏移除；日志、checkpoint 和错误响应不得记录原始凭据。
- App 工具与 Handoff 默认关闭。工具开启时必须存在并先执行 `tool_policy`；策略未加载时默认拒绝。
- App 动态知识读取默认关闭，只能通过 `allow_knowledge_read` 显式启用；公开 App 永远不能部署启用了 `knowledgeWriteEnabled` 的 Xpert，也不能调用 `knowledge_propose_write`。
- 公开 SSE 只输出最终回答，不转发节点变量、工具结果、内部 trace 或完整 checkpoint。
- App 不开放附件上传，不生成记忆候选；管理 API 外网部署时必须由反向代理保护。
- 修改 App/API 必须运行 `test_xpert_app_api.py`、Xpert publish、Toolset、Memory、Goal、Handoff、RunRegistry 回归和前端构建。
- Docker 验收至少覆盖 JSON/SSE、token 轮换、key 撤销、配额、版本切换、回滚和重启持久化。

## 14. Agent 级中间件规则

- `sourceHandle="middleware-binding" -> targetHandle="middleware"` 是非控制绑定边，禁止计入拓扑、变量可达性和节点调度。
- 一个 `runtime_middleware` 只能绑定一个 `workflow_agent`，禁止同时使用绑定边和普通控制边。
- 模型中间件必须覆盖直答和 ReAct 决策调用；工具仍必须经过 Runtime Toolset、tool policy、audit 和 checkpoint。
- 结构化输出只校验最终答案；修复失败必须回到节点既有 retry、fallback 与 `exceptionHandling`，不得静默绕过。
- 工具选择器只能缩小 policy 过滤后的集合，绝不能恢复 denied 工具。
- Todo 必须按 conversation、goal/step、handoff、workflow task/node 隔离；公共 App 只允许 run 内临时 Todo。
- checkpoint 和日志不得记录上下文正文、派生摘要正文、Todo 正文、schema 修复输入、工具输出或密钥。
- 修改该路径至少运行 `test_xpert_runtime_core_middlewares.py`、`test_xpert_runtime_todos.py`、`test_workflow_native_validate.py`、`test_xpert_context.py` 和前端生产构建。
- HITL 工具顺序必须固定为 allowlist/policy、审批、audit started、Provider、audit finished/failed；`RuntimeInterrupt` 和审批存储错误禁止 fail-open。
- 审批恢复必须使用 revision 与 execution lease；已执行节点不得重跑，同一批准工具最多调用一次，超时不得自动批准。
- 审批 API、safe event、RunRegistry 和 checkpoint 只能保存脱敏参数与摘要；私有 continuation 不得通过公共序列化接口暴露。
- Goal/AgentTask/Handoff 等待审批使用 `waiting_approval`，过期进入 `needs_attention`；公开 App/API 部署必须拒绝 `human_in_the_loop` 和 `human_intervention`。
- 修改 HITL 路径必须额外运行 `test_xpert_runtime_approvals.py`、workflow Agent 恢复用例、Xpert publish、Goal、Handoff、App 与 RunRegistry 回归，并执行容器重启恢复验收。

## 15. Sandbox 与 Skill Runtime 规则

- Sandbox 必须运行在独立 `network_mode: none` sidecar，不得挂载仓库、`.env`、Docker Socket、主服务 Runtime Store 或任何密钥目录。
- 主服务只能通过 Unix Domain Socket 调用 sidecar；不得新增宿主机 TCP 端口或通过服务自身 HTTP 回环执行命令。
- 所有文件路径必须限制在当前 workspace，拒绝绝对路径、`..`、symlink 逃逸、超限文件和跨作用域访问。
- `sandbox_shell` 只接受 argv 数组；禁止 shell 字符串、管道、重定向、命令替换和任意可执行文件。超时必须终止整个进程组，输出必须截断。
- Sandbox 副作用操作必须使用稳定 operation ID。HITL 恢复、页面刷新或容器重启不得重复执行已完成命令或文件写入。
- 执行顺序必须为 allowlist/policy、HITL、audit started、sidecar、audit finished/failed。`require_approval=true` 时静态校验和运行时均须确认 HITL 覆盖 `sandbox_shell` 或 `*`。
- Skill 必须来自用户显式安装的本地包；staging 必须排除 `.git`、symlink、路径逃逸和超限文件。Skill 不得自动执行脚本。
- 产物 API 只能返回逻辑元数据和受控下载，不得暴露物理路径、文件正文全集、命令完整输出、附件内容、prompt 或密钥。
- 公开 Xpert App/API 必须拒绝 `sandbox_files`、`sandbox_shell` 和 `skills_runtime`；普通 Workflow、私有 Xpert Chat、Goal 和 Handoff 才能使用。
- 修改 Sandbox 路径必须运行 `test_xpert_runtime_sandbox.py`、middleware registry、workflow validate、Xpert publish/App、HITL、Goal、Handoff 回归，并执行断网、重启恢复和产物下载 Docker 验收。

## 16. Browser Runtime 规则

- Browser 自动化必须运行在独立 Playwright sidecar，只通过 Unix Domain Socket 接收主服务请求；不得加入应用默认网络、暴露宿主机端口或挂载仓库、`.env`、Runtime Store、Docker Socket和密钥目录。
- egress guard 与 Playwright route 必须同时拒绝 loopback、private、link-local、reserved、multicast、云元数据、Docker service、`.local`、危险协议和混合公网/私网 DNS。任一策略组件异常必须 fail-closed。
- 首次顶层域名访问必须使用 `browser_domain` 持久审批，授权只对当前 session 生效并可撤销；页面跨域链接不得隐式扩大授权范围。
- Snapshot 只能暴露受限 ARIA/role/name 与短期 opaque ref。禁止任意 JavaScript、DevTools、未受控 CSS/XPath、密码、支付卡和验证码自动填写。
- Browser mutating 工具必须使用稳定 operation ID，并由同一 Agent 的 HITL 覆盖。审批恢复、请求重放或容器重启不得重复点击、填写、提交、上传、下载或关闭页面。
- 上传只允许同作用域 Sandbox `inputs/`、已发布 artifact 或同作用域 Browser artifact；下载必须校验大小、文件名、MIME/signature 并登记 Runtime artifact。API 不得暴露物理路径。
- Browser 事件、audit 和 checkpoint 只保存域名、操作、状态、耗时、标题和字节数，不得保存正文、表单值、Cookie、storage state、截图、下载正文、prompt 或密钥。
- 公开 Xpert App/API 必须拒绝 `browser_automation`；普通 Workflow、私有 Xpert Chat、Goal 和 Handoff 才允许使用。
- 修改 Browser 路径必须运行 `test_xpert_runtime_browser.py`、middleware registry、workflow validate、Xpert App、HITL、Sandbox、Goal/Handoff 回归，并执行 sidecar 网络阻断、重启恢复、操作幂等和 artifact 下载 Docker smoke。

## 17. Client Tool 与 Chrome 宿主规则

- Client Tools 只允许私有 Workflow、Xpert Chat、Goal 和 Handoff；公开 Xpert App/API 必须在部署预检和运行时双重拒绝 `client_tools`。
- 配对码必须短期、单次使用；host token 只展示一次，服务端只保存哈希和前缀。token、配对数据、截图和请求 Store 不得提交。
- Chrome 扩展只申请 `activeTab`、`scripting`、`storage`、`alarms` 与精确本地后端 host permission，不得申请 `<all_urls>`。
- 用户必须主动绑定当前标签页；导航到新 origin、关闭标签页或解绑后授权必须失效。
- 页面修改工具必须按 `Tool Policy -> HITL -> client dispatch -> audit` 执行。审批、Store 或 schema 校验失败不得 fail-open 派发。
- 请求结果必须匹配 request、operation、tool-call 和 host 标识；读取可重放，执行中的修改动作断线后必须进入 `uncertain`，不得自动重放。
- Snapshot/ref 不得支持任意 JavaScript、DevTools、CSS/XPath 或跨 origin 复用；敏感表单字段不得读取或自动填写。
- 修改 Client Tools 至少运行 `test_xpert_runtime_client_tools.py`、workflow validate、Goal/Handoff/App 回归、扩展 manifest/schema 检查和前端生产构建。

## 18. Automation Runtime 规则

- Automation 只能固定存在且已发布的 XpertVersion；后续草稿或新发布版本不得静默改变既有调度。
- once、interval 和五字段 Cron 必须统一通过 `AutomationStore` 计算；Cron 必须校验 IANA 时区。不得在前端自行计算下一次运行。
- occurrence ID、execution lease、重叠/误触发策略、预算、重试和死信必须保持幂等；容器重启不得重复派发已完成 occurrence。
- HITL/Client Tool 等待必须继续同一个 AutomationExecution；恢复不得重复调用已完成的有副作用工具。
- `scheduler` Runtime 工具只能管理当前私有已发布 Xpert 的自动化，且必须经过 tool policy、middleware 和 audit。
- Ralph Loop 必须有迭代和输出预算、无进展检测及严格验证；失败必须进入节点既有 retry/fallback/exception handling，不能伪造成功。
- Knowledge Writer 只能创建 pending proposal，禁止绕过 Knowledge Inbox、Pipeline、Evaluation Gate 或 Promotion；Plugin Hook 只能执行已安装 Skill 的显式 manifest，并限制在无网 Sandbox argv。
- 公开 Xpert App/API 必须拒绝 `scheduler`、`ralph_loop`、`knowledge_writer` 和 `plugin_hooks`。
- 修改 Automation 路径至少运行 `test_xpert_runtime_automations.py`、`test_xpert_runtime_ralph_loop.py`、`test_xpert_runtime_plugin_hooks.py`、workflow Agent/validate、App、HITL/Client continuation、RunRegistry 回归和前端生产构建。
- Docker 验收必须覆盖固定版本、Cron 时区、暂停恢复、预算、重试/死信、等待续跑、知识提议、离线 Hook 和容器重启持久化。

## 19. 类型化文件记忆规则

- Xpert 级长期记忆必须通过 `XpertFileMemoryStore` 写入类型化 Markdown；会话级 Memory 继续留在 `XpertContextStore`，不得混迁移。
- `MEMORY.md` 是派生摘要索引，不是正文真源。正式正文只允许 `user / feedback / project / reference` 四类，文件名必须使用稳定 ID，不得使用用户标题或暴露真实路径。
- 旧 Xpert Memory 采用幂等懒迁移并保留 `memory_id`；无法分类时使用 `project + legacy-import`。迁移不得触碰会话级记忆。
- 记忆编辑、归档、候选修改和审批必须校验 revision。`update` 候选还必须校验 `target_memory_id + base_revision`，冲突不得 fail-open。
- 模型自动写回只能创建候选，不能直接修改正式记忆。公开 App 即使允许 Xpert Memory，也只能读取，禁止候选生成和写回。
- Goal/Handoff 只能读取目标 Xpert 自身长期记忆，不得隐式共享来源 Xpert 的会话记忆。
- recall/audit/checkpoint 只记录 ID、类型、数量、长度、策略、耗时和错误摘要，不得记录正文、prompt、物理路径或密钥。
- 修改该链路至少运行 `test_xpert_file_memory.py`、`test_xpert_context.py`、workflow validate、App policy、前端生产构建和敏感信息扫描。

## 20. Office 实时自动化规则

Office 自动化是高风险客户端副作用路径。修改 `server/xpert_runtime/office_toolset.py`、Client Tool Store/API、`server/office_addin/` 或 `server/office_host/` 时必须同步验证 Client Tool、HITL 与 App 预检。

强制规则：

- Office Host 必须由用户主动绑定当前文档，Host 类型和 schema hash 不匹配时 fail-closed。
- 所有文档修改工具必须经过同一 Agent 的 HITL；删除还要求配置许可和 `confirm=true`。
- 修改操作执行中断线必须进入 `uncertain`，不得自动重放；稳定 operation receipt 用于避免恢复后重复修改。
- Task Pane 不得读取或持有模型密钥、Runtime Store、本地路径或其他文档内容。
- 证书、私钥、Host token、Office 文档和操作结果数据不得提交。
- 公开 Xpert App/API 必须拒绝 `office_automation`。
- 至少运行 Office、Client Tool、workflow validate、App preflight 重点测试、前端构建和带 `office` profile 的 Docker smoke。

详细契约见 `docs/XPERT_OFFICE_AUTOMATION.md`。

## 21. Data X 高风险路径

- CSV、XLSX、Parquet 必须先固定为不可变 SHA-256 快照，再导入项目隔离的 DuckDB；导入失败不得切换 ready 状态。
- Data X API 和 Runtime Toolset 禁止接受任意 SQL。查询必须从已验证的指标、字段、过滤和排序 DSL 编译，并使用参数绑定处理值。
- 语义模型最多包含 5 个实体，只允许显式 `inner` / `left` 等值连接；字段必须属于已声明实体和来源快照。
- 指标草稿不得改变线上语义。只有显式发布产生的不可变 `IndicatorVersion` 可供 Agent、Goal、Handoff、Automation 和 App 查询。
- 派生指标表达式只允许已发布指标 code、数字、括号和 `+ - * /`；必须拒绝函数、属性访问、循环依赖和除零。
- `datax_indicators` 必须绑定 `workflow_agent`、启用 Runtime 工具模式，并显式限制项目和模型范围。模型不能通过参数扩大 scope。
- Agent 只能创建指标提案；批准只生成草稿，仍需人工预览和显式发布。
- 公共 App 的 Data X 默认关闭。启用 `allow_datax_read` 后仍只允许固定 scope 内的已发布指标；提案、原始明细和文件导出永远禁止。
- API、audit 和 checkpoint 不得保存上传数据、完整查询结果、DuckDB 路径、展开 SQL、密钥或未脱敏工具输出。
- 修改 Data X 必须运行 `server/tests/test_datax.py`、workflow validate、Xpert App preflight、前端生产构建和容器重启持久化验收。

### 21.1 Native Agent Table 高风险路径

- `AgentTableStore` 必须保持 Backend-neutral；SQLite Backend 使用事务、WAL、外键和 revision，后续 Backend 不得改变 API 语义。
- Agent Table 禁止接受任意 SQL。Schema 和记录值必须经过字段白名单、JSON-safe 类型和 256 KiB 正文上限校验。
- 已发布 SchemaVersion 不可变。已有字段不得删除、改名、改类型或改变约束；新增必填字段必须带默认值。
- 记录写入必须支持稳定 `operation_id`。相同请求重放返回原结果，不同请求复用同一 ID 必须冲突，防止恢复后重复写入。
- API、审计和前端不得返回 SQLite 物理路径；SQLite、WAL、Runtime Store 和记录数据不得提交。
- `/data-tables` 是本地业务记录入口；`/datax` 仍是分析入口，外部数据库仍走受控 MCP，三者不得合并 Store 或伪装语义。
- `data_table_query/insert/update/delete` 只能通过固定字段、条件和排序 DSL 执行，禁止自定义 SQL。查询上限 200；更新和删除必须有非空条件且最多影响 100 行。
- Classic Workflow 可在运行时解析 `latest`，Xpert 发布必须固定具体 SchemaVersion。字段或类型漂移必须 fail-closed，禁止回退到其他版本。
- 工作流写节点使用由 `task_id + node_id` 派生的稳定 operation ID；HITL、断点恢复或请求重放不得重复写入。
- 经典画布配置侧栏必须能选择已发布数据表和 SchemaVersion，并配置字段、条件树、排序、返回模式及类型化 literal/variable 绑定；不得退化为只有名称/说明或要求人工编辑 Workflow JSON。画布顶栏和节点侧栏均应保留 `/data-tables` 管理入口。
- 公共 App 继续禁用全部 Agent Table 节点。Planner 查询与 V2 写入必须分别获得授权；写授权固定表、操作、可写字段及最大影响行数，默认关闭，更新/删除默认 1 行、显式授权最多 100 行。
- V2 更新/删除只能消费同一运行中同表 Query/Insert 的直接可信记录收据与 revision；Agent 文本不能构造身份。首次写入必须匹配活动 Schema，已提交操作恢复先核对固定请求和账本，不自动重试或跨节点补偿。
- 只读 Evaluator 固定查询夹具；V2 写入 Evaluator 仅允许手工/合成初始化、逐项目私有 Backend 和效果断言，写后查询必须读取隔离真实状态。旧写节点、嵌套写入、Agent 依赖查询及 Optimizer 写入继续拒绝。
- 取消后阻止后续派发，已提交节点保留安全收据；私有初始化、记录和账本正文不得进入普通报告、checkpoint 或审计。授权与隔离环境不得由客户端声明绕过。
- 修改 Agent Table 或工作流数据库节点必须运行 `server/tests/test_agent_tables.py`、`server/tests/test_workflow_data_table_nodes.py`、后端语法、前端生产构建和重启恢复验收。

## 22. Workflow 资源绑定与 EvoAgentX 复用规则

- `external_xpert`、`knowledge_base` 与 `toolset_resource` 必须通过专用 binding handle 连接 `workflow_agent`；资源边不得进入控制流拓扑、变量传播或节点调度。
- 同一资源节点只能绑定一个 Agent，且不得混用控制流边。新增资源类型必须同步更新 schema、validate、topological order、runner、registry、前端 handle 和专门测试。
- 外部 Xpert 草稿可跟随当前发布版，但 Xpert 发布时必须解析为具体不可变版本；运行时禁止自身调用、协作循环和超过 4 层嵌套。
- 外部 Xpert 必须复用 classic runner，不得通过本服务 HTTP 回环；调用继续经过 Tool Policy、HITL、Audit、middleware 和 RunRegistry 父子链。
- 知识资源只能访问显式绑定的知识库和活动索引；无活动版本时安全返回空结果，不得回退到其他知识库。审批写入仍走 Knowledge Inbox。
- 公开 Xpert App 必须拒绝 `external_xpert`；知识资源继续受 `allow_knowledge_read` 与 Tool Policy 双门禁。
- 修改资源节点至少运行 `test_workflow_resource_nodes.py`、workflow validate、Xpert publish、Knowledge Toolset、App preflight 和前端生产构建。
- MCP Toolset 草稿与发布版本必须分离。Xpert 发布时 `latest` 必须解析为具体 Toolset 版本；新发现工具、草稿别名和 Schema 变化不得静默扩展已发布 Xpert。
- Stdio Toolset 只接受 argv，工作目录必须位于 MCP sandbox；远程 Toolset 默认阻断私网、回环、元数据和 URL credentials，旧 SSE 仅作兼容。
- Toolset Header、环境变量和 Provider key 只能引用加密 Credential ID。普通 API、版本 JSON、日志、audit 和 checkpoint 不得返回明文；主密钥错误时必须 fail-closed。
- 管理侧工具测试也必须经过参数 Schema、Tool Policy 和 Audit。固定版本遇到工具消失或必填参数不兼容漂移时必须拒绝调用。
- OpenAPI/OData Toolset 只能从固定 base URL 与编译后的 operation 执行。禁止任意 URL、任意 HTTP 模板、远程 `$ref`、跨域凭据重定向和未经校验的 OData `$filter`。
- API Toolset 默认阻断回环、私网、link-local、reserved、云元数据和 URL credentials；`trusted_private` 只允许可信管理面显式选择，不能由模型参数开启。
- API Key、Bearer、Basic 与 OAuth2 client credentials 均只能引用 Credential ID。OAuth token endpoint 必须经过同一网络策略，不得把 token 或认证 header 写入响应摘要。
- OpenAPI/OData 写操作默认 `requires_approval=true`。管理测试需显式确认；已发布 Xpert 必须由同一 Agent 的 HITL 覆盖，运行时再次检查，任何异常不得 fail-open。
- Toolset 工具语义必须固定在不可变版本中。`sensitive` 必须 HITL；`terminal` 成功后直接结束 Agent；conversation Tool Memory 只允许私有 Xpert 会话并保存受限脱敏摘要。
- 并行工具批次只允许 `read_only + parallel_safe + !sensitive + !terminal`，并逐调用经过 policy、audit 和 checkpoint。必须同时限制并发数、总调用数、决策轮次和 External Xpert 嵌套深度。
- 内置 Provider 必须复用现有 Store 与执行器。Todo 不得创建第二套 Todo Store；Knowledge、Memory 和 Data X 不得复制已有 Provider 逻辑。
- 公共 App Toolset 必须固定已发布版本，要求 `allow_tools`、Tool Policy，以及全部工具显式 `public_app_allowed`、只读、非敏感、非 conversation memory。凭据只在服务端解析。
- 修改 Toolset Runtime 至少运行 `test_toolset_semantics.py`、`test_toolset_store.py`、`test_toolset_service.py`、`test_toolset_api.py`、`test_toolset_api_compiler.py`、`test_toolset_api_runtime.py`、`test_workflow_toolset_resource.py`、MCP/Toolset/Workflow/Xpert/App 回归和前端生产构建。

### Xpert 版本化会话功能

- 开场白、问题建议、会话标题/摘要、记忆回复、文件策略和 TTS/STT 必须固定进不可变 `XpertVersion.features`。草稿更新不得改变已发布版本的聊天行为。
- 会话摘要必须复用 `context_compression`，保留原消息，并只持久化派生摘要、revision 和覆盖边界；不得把完整消息正文写入 checkpoint。
- 文件能力关闭时，历史附件仍可查看，但不得注入 Xpert、Goal 或知识候选。扩展名和每轮文件数必须在前后端双重校验。
- TTS/STT 只能使用模型注册表中显式选择的 speech/transcription 模型和既有 LLM Gateway/OpenRouter 兼容配置；不得在前端或源码硬编码供应商密钥。
- 记忆直答必须满足明确的高置信阈值和作用域检查；不确定时继续走原模型执行，不得静默返回模糊记忆。
- `XpertAgentConfig.max_concurrency` 与 `recursion_limit` 约束整个 Xpert 执行树。节点级 `maxToolConcurrency`、`maxToolCalls`、`maxToolDepth` 和 `maxIterations` 只能收紧局部工具循环。
- 修改这些能力至少运行 `test_xpert_agent_features.py`、`test_xpert_publish.py`、`test_xpert_context.py`、`test_xpert_file_memory.py`、workflow agent、Toolset/App 回归和前端生产构建。

### Xpert 冻结与 EvoAgentX 来源护栏

- Xpert 功能面已在 `main@93e5cc38becc7fe4f89efa113310698e6eda1971` 冻结。当前状态以 `docs/XPERT_FREEZE.md` 为准；截图差异、目录补齐和像素对齐不得单独启动功能轮次。
- 冻结后只接受安全修复、致命缺陷、数据兼容和已实现闭环回归。延期能力必须先修改冻结文档并获得明确任务授权。
- EvoAgentX 的唯一复用基线是官方 `v0.1.4@aad19b912f640161ea07e8904d9237cd34fde5f1`。本地无 Git 副本只能用于差异验证，不得作为提交来源。
- EvoAgentX 只能逐文件选择性移植。每个文件必须在 `docs/EVOAGENTX_AUDIT_V014.md` 或后续台账中记录官方相对路径、commit、SHA-256、许可证、第三方依赖、`reuse/adapt/rewrite/reject` 判定和本地测试映射。
- 不得把整个 EvoAgentX 包、Provider、RAG、Storage、HITL、Memory 或 Tool Runtime 作为运行依赖引入。复用代码必须保留原版权、MIT License 和 NOTICE。
- Planner 只能生成带 revision 的候选 Xpert 草稿，并依次通过 workflow validate、资源存在性、循环检测和发布预检；不得运行、发布或覆盖人工草稿。
- Evaluator 的候选与基线必须固定同一数据集 revision、XpertVersion、模型、资源版本、输入、随机参数和调用/token/工具/并发/超时预算。
- Optimizer 只能产生候选草稿、变更说明与评估报告。任何 Prompt 或结构进化都必须人工批准后才能写入草稿，发布仍是独立显式操作。
- 审计和评测不得读取或记录 `.env`、API key、Runtime Store 物理路径、完整工具结果、公开 App token 或不必要的完整用户内容。

## 23. Prompt Command 与声明式 Plugin 规则

- Prompt Profile 草稿与不可变版本必须分离。Xpert 发布时必须把 `latest` 解析为具体 Profile 版本；后续草稿修改不得改变已发布 Xpert。
- 第一版模板只允许 `{{args}}`。斜杠命令必须在模型调用前解析；未知命令不得调用模型，`//text` 必须按普通 `/text` 消息处理。
- 会话可以保存用户输入的原始命令，但模型只能接收渲染后的当前任务。checkpoint、audit 和 App manifest 不得暴露模板正文。
- `plugin_resource` 必须通过 `plugin-binding -> plugin` 绑定单个 `workflow_agent`；该边不得进入拓扑排序、变量传播、可达性检查或节点调度，也不得与控制流边混用。
- Plugin ZIP 只能承载声明式 Prompt、Skill 文件、固定 Toolset 引用和已注册中间件预设。禁止动态 Python/Node 模块、初始化脚本、绝对路径、`..`、symlink、`.git` 和可疑隐藏路径。
- Plugin Toolset 引用必须固定 `toolset_id + version + schema_hash`，且不得包含 Credential。schema 漂移、工具名、Prompt 别名或中间件冲突必须 fail-closed。
- Plugin Skill 必须命名空间化并继续通过 `skills_runtime` 和无网 Sandbox 显式执行；导入或发布 Plugin 不得自动执行 Skill 脚本。
- 公共 Xpert App/API 必须拒绝 `plugin_resource`。仅直接绑定、固定版本且 `public_app_allowed=true` 的 Prompt Profile 可作为 App 命令，manifest 只返回安全命令元数据。
- `server/Dockerfile` 必须复制 `prompts/` 与 `plugins/`；新增后端包时必须用重建后的镜像验证真实 import，不能只依赖宿主机测试。
- 修改该路径至少运行 `test_xpert_plugin_prompt.py`、`test_workflow_native_validate.py`、`test_workflow_resource_nodes.py`、`test_workflow_toolset_resource.py`、Xpert publish/App 回归和前端生产构建。
- Plugin 上传包、Prompt/Plugin Store、生成 Skill、`.env`、API key、构建产物和 APK 不得提交。

详细契约见 `docs/XPERT_PLUGIN_PROMPT.md`。

## 24. Git 规范

### RAG Strategy Router 护栏

- Router V1 只能读取聚合语料画像并修改 Pipeline Draft 的 Chunker 与 Retrieval Profile；不得创建 Job/Version、切换活动索引或修改 Processor、视觉及 Embedding 模型。
- 所有推荐必须记录 `rules_version`、语料 hash、活动版本、Draft version、证据分类、反例边界和配置 diff。规则变化必须先更新 `docs/RAG_STRATEGY_RESEARCH.md`。
- Hash Embedding 不得作为语义或跨语言质量证据。Rerank Provider 未就绪时不得推荐启用；`score_threshold` 在 Auto Tuner 前固定为 `0`。
- `insufficient_data` 禁止应用；低置信推荐必须显式确认；语料、活动版本或 Draft 漂移必须返回冲突并重新分析。
- Router API、metadata、日志和前端不得返回完整文档、物理路径、embedding、Prompt、模型隐藏推理或密钥。
- 修改该路径至少运行 `test_rag_strategy_router.py`、RAG Pipeline/Graph/Integration 回归、前端生产构建和敏感信息扫描。

### RAG Strategy Auto Tuner 护栏

- 调优必须固定 V2 知识版本、来源快照和已发布 Evaluation Set Version；不得跟随活动指针或可编辑评测草稿漂移。
- 标准 Catalog Pack 必须标记为 `regression_guard`，只能用于引擎回归，禁止作为正式调优胜者和候选版本物化的唯一证据。
- 正式检索调优至少需要 30 条正样例；threshold 调优至少需要 12 条已审核、语料近邻的困难负例。证据不足必须禁用对应维度，不得用小样本比例伪装成稳定门禁。
- Threshold 选择必须同时报告 Recall、nDCG 和困难负例误召回；不得恢复“Recall 绝对优先”或仅凭全局 score 分位数选择阈值。质量回退与误召回改善边界必须固定、可测试。
- 检索候选必须按生效字段生成语义 checksum。模式无关权重、关闭状态下的 Rerank 字段及相同实际排序不得重复占用 trial、finalist 或胜者名额。
- 生成调优证据时，数量门槛不替代人工审核；生成的无答案题必须逐题批准并重新校准后，才能计入困难负例资格。
- 跨分块调优必须使用稳定 `source_block` Gold。只有 chunk Gold 时只能比较检索参数，不得伪装成跨分块证据。
- 分块候选必须记录不含正文的真实索引指纹和固定探针排序指纹；名义配置不同但真实结果一致时，非基线分块候选不得自动胜出。
- 优化集用于 threshold 和候选选择，Holdout 只用于 finalist 门禁。不得读取 Holdout 后修改 Gold、候选或阈值。
- Holdout finalist 必须使用固定验证计划：每题重复查询后先按 case 取中位延迟，再聚合 P95；配对 bootstrap 和分层重采样只能使用固定 Holdout，不得混入优化集。统计摘要必须持久化且不得包含 query 或正文。
- Promotion Gate 与有效改善只是必要条件；配对质量区间未证明非退化时不得物化候选。宽置信区间必须按证据不足展示，不得通过放宽文案伪装为成功。
- Hash Embedding 下 Vector/Hybrid 不得自动胜出。Rerank 必须由用户明确授权并固定 Provider、模型和调用预算。
- trial namespace 不得出现在普通版本列表、不得激活，终态必须清理。物化胜者必须重新构建为普通 `promotion_required` 版本并完成全量评测。
- Tuner 不得修改 Pipeline Draft、Processor、Vision、Embedding Profile 或活动索引；无有效改善必须返回 `no_improvement`。
- 普通 Evaluation 保持原最大 K 语义；Tuner 搜索与最终复跑必须显式遵守候选 Retrieval Profile 的 Top-K。
- 调整检索评分、阈值、候选去重、排名、门禁或物化逻辑时，必须运行 03D known-winner 与 already-optimal control；禁止修改夹具 Gold 以迎合当前实现。
- 与基线完全相同的 Chunker + Retrieval Profile 必须标记为 `baseline_equivalent`，不得因延迟噪声或缓存顺序成为自动胜者。
- RunRegistry、API、metadata 和日志只记录版本、配置、指标、耗时与安全错误摘要，不得包含问题全集、正文、路径、embedding、Rerank 原始输出或密钥。
- 修改该路径至少运行 `test_rag_strategy_tuner.py`、Router、Evaluation、Pipeline 回归、全量后端测试和前端生产构建。

### 自编写高风险路径

- `xpert_authoring` 与 `skill_creator` 只能创建提案，不得加入发布、安装、删除或直接覆盖工具。
- Xpert 更新必须固定 `base_revision`；冲突时保留人工草稿并将提案标记为 `conflict`。
- Skill 提案批准后只能进入 Workspace Skill 草稿；显式安装前不得出现在已安装 Skill Runtime。
- Skill 文件只能位于 `scripts/`、`references/`、`assets/` 或 `agents/openai.yaml`，必须拒绝绝对路径、`..`、隐藏路径、`.git` 与 symlink。
- 公开 Xpert App/API 必须依据 middleware registry 的 `app_policy=forbidden` 阻断自编写能力。
- 变更相关实现必须运行 authoring、Skill draft、workflow validate 和 App preflight 测试。

提交前必须确认：

```bash
git status --short
git diff --cached --name-only
```

提交信息：

```text
type: 简短中文说明
```

示例：

```text
fix: 修复图片生成模型输出显示
docs: 更新聊天图片输出 harness
feature: 添加 MCP stdio 客户端管理器
```

## 25. 交付格式

最终回复应包含：

- 改动摘要
- 文件列表
- 验证命令与结果
- 未完成项或阻塞
- 风险和回退建议
