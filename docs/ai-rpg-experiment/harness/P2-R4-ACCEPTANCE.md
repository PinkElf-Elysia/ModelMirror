# 第二阶段第四轮 · 叙事事实边界与跨轮上下文装配

2026-12-13，本机离线验证。待玩家独立验收。第四轮新增真实请求 0 次。未变更正式入口、共享配置或旧档格式，未迁移、部署或发布。第三轮的真实样本仅在本机读取。本轮证据不能推断 Gemini 面对新装配时的生成质量。

## 从玩家视角核对

在独立故事馆进入「刀剑神域」或「卡牌商店模拟器」，使用[寄修铺和纸汐店建档示例](P2-R2-ACCEPTANCE.md#玩家可以查证什么)。发送开局前点击「托管状态 · 离线模拟」确认启用托管。要复验同窗效果，请在当前存档启用历史窗口，选择两轮。普通发送和「提议行动」分开。文字提议离线仅模拟样例表达，也能用按钮选择。任何提案都要玩家确认。

- 在「状态与行动 → 本轮依据」核对最后一次完成的旁白。当时的登记、回执、历史轮次、原话、摘要和召回记忆来自那次请求对应的快照。新发生的行动在下方另列，下一次写正文时才进入旁白。人物一栏展示已采用发言对应的本人见闻。尚未采用的候选留在发言核对区。
- **寄修铺**。试着凭代付订钱领取乙件。因没有委托而被拒。付清、领取并签收甲件，再等候一次，去钟楼。让在场者先开口，采用原话，带原话续写。再连续续写两轮。在第 4 轮完成后先刷新并打开「本轮依据」，核对原文范围为第 2、3 轮。再续写到第 5 轮，核对原文范围已移至第 3、4 轮。第 2 轮的台词随旁白一起退出。可从开局另建分支，省去等候，对比到达时间。
- **纸汐卡店**。置办收银台和一格卡包架，进货、上架、报价，让顾客先开口。采用并继续交谈。确认当面收款交货一次，再次听顾客发言。读档后从首次报价的剧情回合建立分支，核对回到报价时的现金、货架、毛利和人物见闻。分支的插件权限需单独启用。
- **只读对照页**。钟楼页默认选第 4 轮，可切换第 3、5 轮，展开两版离线装配的消息。纸汐页对比错误正文仍在窗口及只剩小结时的行动输入。统计页给出逐次请求的字符、字节和组成。故意错误的模拟提案、假账本和错误记忆只用于反例测试，正常离线故事馆不主动制造这些错误。

## 版本与职责

基线为 `d038175e0db0e79e542465af7923aa4597d4180e`，完整继承第三轮 57 项未提交工作。相对路径按序排列，清单每行是小写 SHA-256、两个空格、路径和 LF。实施前及收口时重新计算均为 `2331bb369a4a6918d24a92b69a8f24bc9a9a482924e4044f44141049a663b6ec`。原工作树未改动。以下路径相对于 `experiments/ai-rpg-engine`。

| 任务 | 实现和输入 | 限制 |
|---|---|---|
| 版本与读取 | `agent-core/managed/context.mjs` 定义 `managed-context/1`。适配器 4 把合同、旁白和行动规则及声明的账本标题纳入有效上下文指纹。旧版保留原绑定 | 只在离线模拟、人物模式和组合装配下使用。旧版本不注入新版来源。普通卡仍由发布库按原稿和作品版本装载 |
| 旁白 | `studio/managed/adapter.mjs` 使用原卡有效系统词、当前输入命中的世界书、登记值、回执和场景见闻。当轮采用的原话经 `openingSpeech` 单列 | 旧版 `lastSpeech` 在第四版停用。台词只能证明发言。未采用草稿、其他人的私有风格和未来事件不作为事实输入 |
| 行动 | `studio/managed/host.mjs` 直接请求行动装配，原卡编译器只用当前输入。带登记值、未读回执、按 `reasons.via` 编号回查的去重事件和可用行动 | 不经过历史、摘要、记忆或人物装配。剔除 `comparison` 和人物观察。首次可直接提议、澄清或只读查询一次。续答复用冻结前缀、原生调用、签名及匹配 ID 的结果。宿主校验资格，确认后唯一结算 |
| 独立人物 | 复用 `agent-core/managed/speech.mjs`、观察投影和 `studio/managed/voices.mjs`。只接收身份、说话风格和本人见闻 | 不读取私人账目、全书、旁白、其他人物记忆。引用在同一人、同一轮的范围核对，不能证明语义真实 |
| 历史与派生 | `studio/managed/reading.mjs`、`studio/memory-composition.mjs`、`studio/default-summary-v2.mjs`、`studio/memory-*.mjs` 复用宿主选窗、输出编辑和原任务。历史发言带回合、说话人、原话和引用。小结和记忆整理共用该回合的读取副本 | 保留原始历史、正文、原始流。只从读取副本删除完整且标题匹配的账本折叠块，其他面板保留。未闭合标签没有可靠结束位置，读取时不猜测截断点。小结绑定来源及装配散列，大总结按连续轮次覆盖。手改和自动来源分开，召回引用冻结记忆版本。以上资料都无结算权 |
| 回放与展示 | `studio/managed/basis.mjs` 取当轮登记、上下文策略、摘要、记忆快照和已采用发言。`card-replica/src/managed/` 中按能力显示阅读视图 | 不触发第二次世界书匹配、模型调用或写操作。只在模拟且模型标识、选项版本和参数匹配时从已绑定的模拟目录取容量，实模未知容量检查不变 |

公共投影不判断角色、物品、金额或游戏中的语句。卡片适配与模拟回复、断言和验收页中的具体名称仅用于对应业务或样例。宿主继续在同一个存档中原子记录操作结果、状态和回执。没有额外的世界数据库。

## 证据与反例

1. [第三轮原型](P2-R3-ACCEPTANCE.md)完成离线记录之后，迟到场景取得了历史 Gemini L1 人物和 L2 旁白两次回复。L2 写出耐久满格、持续信任受损两项无凭据后果，实测在该处停止。未把纸汐顾客对话计入实测。现有 `studio/managed/review/boundary-archive.mjs` 核对固定请求、原始回复、流、回执、原卡来源、存档、采用结果和读档记录。回放前后再次核对来源。
2. 离线重建第三版人物、旁白及下轮预览，第四版用相同两份已保存回复作为模拟输入。第 3 轮都能看到第 2 轮原话，第 4 轮旧版只剩旁白，第四版仍保留说话人和原话。第 5 轮两者都不在原文窗口。错误描述在玩家正文仍然可见，未改变账本、授权、关系或任何人物见闻。迟到线 16:10，准时线 16:00，均余 30 珂尔，甲件签收，乙件留柜。赴约者只见抵达时间和纸灯。
3. 纸汐完全使用模拟资料。故意写入虚假成交的正文、小结、记忆和伪账本。行动与工具续答都不含这些材料。对否定输入强制模拟 1 次误提案，取消后零回执、零新增见闻。报价时现金 3470、货架 2 包、毛利 0。另行明确确认一次后为 3495、1 包、10。重送确认返回原结果。顾客只知道报价、付款和拿到一包，报价分支没有成交见闻。
4. 另外注入虚假领件权限、错误记忆和 4 条人物引用反例。不存在的引用被拒绝。有效编号配错误内容、引用错位、真实但越权各 1 条通过结构检查，均记为人工可辨的语义反例，未采用。这些构造样例只用于展示边界。语义判断、文笔和长期认知隔离未获自动验证。
5. 组合验证覆盖历史、自动摘要和记忆独立开关的 8 种配置、摘要尾窗 0、全文、连续 20 轮合并、手改来源、分支和服务重开。只读工具续答丢失时保留未知状态，按原编号核对，不重发。世界书测试把同一触发词分别放在历史旁白、已采用发言和本轮输入中，对照原卡原文已有次数，只有本轮命中新增一次。

在这些固定样例中，未确认写账、错误授权、跨分支未来事件、人物请求接收私有账目及重复结算均为 0。普通旁白可使用玩家自己的已登记信息。人物请求不收到这些信息，不代表模型绝不会猜中。


## 相同任务的输入测量

寄修铺启用两轮历史，卡店启用历史窗口、自动摘要和记忆。分支操作使用原分支插件。每条路径的第三版和第四版使用相同任务、玩家输入、规则、插件及模拟结果。下表为各阶段累计的 Unicode 字符数 / UTF-8 字节数。按 `messages` 内容、序列化工具调用和工具声明（含选择策略）各算一次。封装后的请求消息数组及工具 JSON 大小另存，未相加。离线未测 token、费用、实际供应商时延或文笔改善。

| 路径 | 任务 | 每版次数 | 第三版 | 第四版 |
|---|---|---:|---:|---:|
| 寄修铺 | 旁白 | 5 | 32479 / 83884 | 33274 / 85807 |
| 寄修铺 | 行动解释 | 2 | 15310 / 37276 | 10419 / 24734 |
| 寄修铺 | 工具续答 | 2 | 17153 / 39403 | 12262 / 26861 |
| 寄修铺 | 独立人物 | 1 | 402 / 830 | 402 / 830 |
| 纸汐 | 旁白 | 6 | 30564 / 73078 | 31562 / 75340 |
| 纸汐 | 小结 | 6 | 4346 / 8590 | 4571 / 8963 |
| 纸汐 | 记忆 | 6 | 9338 / 19462 | 9739 / 20011 |
| 纸汐 | 独立人物 | 2 | 682 / 1460 | 682 / 1460 |
| 纸汐 | 行动解释 | 3 | 19152 / 42050 | 15348 / 34345 |
| 纸汐 | 工具续答 | 2 | 14672 / 30185 | 12220 / 25204 |
| **合计** | **同序列配对** | **35** | **144098 / 336218** | **130479 / 303555** |

新装配减少行动输入，人物输入不变，旁白与派生任务因增加来源信息而变长。`studio/managed/review/boundary-metrics.mjs` 检查阶段一一对应、分项无遗漏。独立重建两次对照资料，组装的消息、展示正文、世界回执与计量相同。新建记忆的内部 ID 各自独立。

## 离线检查与兼容边界

- 第四轮投影、行动、同窗、派生资料、界面读数和版本隔离共 24 项通过。用同一个临时根目录开第三版、开第四版再重开第三版，旧存档内容散列不变。第四版拒绝受控实测通道。
- 前三轮托管行动、人物、消息、摘要、记忆、分支、普通卡和导入等 33 个测试文件共 274 项通过。卡片前端类型检查、100 项测试及打包通过，构建提示聊天产物在 gzip 前为 528.42 kB 超过 500 kB 建议值。
- 同一批扩展兼容测试在第三轮原树和第四轮各运行 65 项。两边均通过 57 项，失败的 8 项逐条同名、错误一致。`studio/speech-compatibility.test.mjs` 的 7 组地球与上帝旧存档绑定不匹配，涉及 `d9dd7094`、`a6563a9b`、`fefc14b0`、`c9db3034`、`4a32fbe2`、`0a28b830` 和 `9e7ac9f3`。`studio/output-edits.test.mjs` 第 183 行在两轮编辑后仅重建第 2 轮小结，因第 1 轮仍有缺口收到 HTTP 409 `MEMORY_SUMMARY_GAP`。这 8 项保留为独立遗留问题，未修改测试条件。
- 共享文件进入旧宿主指纹后曾额外触发不兼容。本轮在 `studio/managed/prior-context.mjs` 固定这次变更前后的 6 个文件散列及摘要、记忆基线，接入 `studio/generation-deadline-compat.mjs` 和 `studio/output-edit-compatibility.mjs` 的旧版本验证。按原有输出编辑基线核对，保留完整内容、设置及宿主校验。在副本上验证旧档，拒绝混合版本、未知文件和篡改，未改写原档。上述额外失败已经消除。再次修改这些共享文件需要重核绑定。
- 桌面 Edge 在 1365 和 1180 像素宽度运行普通聊天，覆盖 390 像素宽度、刷新、分支及服务重开后的读档。另以 1365 和 390 像素检查对照页、切换回合、展开已装配消息、查看回执及 35 条计量明细。页面仅使用本机资源。窄屏检查使用浏览器视口，尚未实机验证。

## 复验和退出

以下命令在 `experiments/ai-rpg-engine` 执行，使用工作树中已安装的锁定依赖，包括根项目的 `client`。各组分开运行，最后一组预期有上面的 8 项既有失败。

```powershell
node --test --test-concurrency=1 --test-timeout=480000 `
  agent-core/managed/context.test.mjs studio/managed/reading.test.mjs `
  studio/managed/boundary-actions.test.mjs studio/managed/boundary-history.test.mjs `
  studio/managed/boundary-plugins.test.mjs studio/managed/boundary-basis.test.mjs `
  studio/managed/boundary-compat.test.mjs

node --test --test-concurrency=1 --test-timeout=480000 `
  agent-core/actions/rules.test.mjs agent-core/actions/store.test.mjs agent-core/arithmetic.test.mjs `
  agent-core/managed/perspective.test.mjs agent-core/managed/rules.test.mjs `
  agent-core/managed/speech.test.mjs authoring/hall-import.test.mjs authoring/hall-release.test.mjs `
  studio/auto-summary-v2.test.mjs studio/branch-wire.test.mjs studio/branches-http.test.mjs `
  studio/branches.test.mjs studio/default-summary-v2.test.mjs studio/managed/host.test.mjs `
  studio/managed/interpret.test.mjs studio/managed/review/text-evidence.test.mjs `
  studio/managed/trial-transport.test.mjs studio/managed/trial.test.mjs studio/managed/voices.test.mjs `
  studio/memory-composition-http.test.mjs studio/memory-composition.test.mjs studio/memory-http.test.mjs `
  studio/memory-integration.test.mjs studio/memory-store.test.mjs studio/memory-tasks.test.mjs `
  studio/published-archive-card.test.mjs studio/published-archive-host.test.mjs `
  studio/published-archive-http.test.mjs studio/summary-compression.test.mjs studio/summary-http.test.mjs `
  studio/summary-integration.test.mjs studio/summary-store.test.mjs studio/summary-tasks.test.mjs

npm.cmd run verify --prefix card-replica

node --test --test-concurrency=1 --test-timeout=480000 `
  studio/card-generation.test.mjs studio/failed-turn-compatibility.test.mjs studio/output-edits.test.mjs `
  studio/plugin-upgrade-compatibility.test.mjs studio/shared-runtime-compatibility.test.mjs `
  studio/speech-compatibility.test.mjs studio/transcript.test.mjs
```

用未被占用的本机端口和新的专用目录启动。以下命令仅用于新建验收环境，已有验收目录可直接用原目录与目录内的清单重开最后一条命令。

```powershell
$root = Join-Path $env:TEMP ("rpg-boundary-" + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $root
node authoring/hall-import.mjs story-hall/manifest.json "$root/works" "$root/rpg-hall.json"
node authoring/hall-offline.mjs "$root" "$root/rpg-hall.json" 19441 19442 --managed-boundary
```

故事馆在 `http://127.0.0.1:19441/rpg`，内嵌聊天使用 19442。浏览器测试仅指向独立的模拟故事馆，会创建本地存档。另开终端，设置 `MANAGED_BROWSER` 为已安装的 Playwright 包绝对目录，`MANAGED_OUTPUT` 为已存在的独立本机证据目录。需要本机 Edge。

```powershell
node studio/managed/browser-check.mjs 19441 19442 --managed-boundary
```

独立对照需要第三轮原始样本。将 `$source` 指向已保存的 `real-live-01` 绝对目录。输出目录须在样本目录之外。`$pair` 是第一条命令打印的全新 `paired-xxxxxx` 绝对路径。未持有原样本时只能运行前述合成测试，不能声称完成真实回复回放。

```powershell
node studio/managed/review/boundary-evidence.mjs "$source" "$env:MANAGED_OUTPUT"
node studio/managed/review/boundary-server.mjs "$pair" 19447
```

在另一个终端用相同的浏览器环境运行 `node studio/managed/review/boundary-browser.mjs 19447`。在 `http://127.0.0.1:19447/` 查阅钟楼对照、`/#shop` 和 `/#counts`。服务只在回环地址开放清单中的静态资源和本次对照数据。对照数据含卡片有效提示词和原话，原始存档、模型输入输出、运行日志和截图均留在私有本机目录，不随仓库分发。

验收完毕后用 Ctrl+C 结束各自进程。也可以在本次故事馆数据根创建空文件 `hall-stop.request`，由该实例自行释放锁。默认入口不加载第四版，按原参数重开 `--managed-dialogue` 可继续第三版。第四版存档保留在 `managed-boundary` 独立目录。两个版本都不需要迁移。
