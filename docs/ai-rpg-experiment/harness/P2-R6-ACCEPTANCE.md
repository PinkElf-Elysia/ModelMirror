# 第二阶段第六轮 · 实施与离线验收

2026-12-13 · 离线和后续有限实测原型均已获玩家验收。下文保留离线阶段的对照与计量，新增真实证据见[第六轮收尾](P2-R6-CLOSEOUT.md)。[实施计划](P2-R6-PLAN.md) · [第五轮验收](P2-R5-REAL.md)

## 开工记录

- 本次授权覆盖第六轮离线原型。独立分支 `codex/rpg-harness-phase2-r6`，固定提交 `d038175e0db0e79e542465af7923aa4597d4180e`。新树初始干净。逐项复制第五轮 124 项任务差异，其中 105 项未跟踪，无暂存。源树复制前后及目标清单 SHA-256 一致，均为 `95b4023ac81a0f938b5f0b97bd7a9e7041fbb12b1f18d2c74f8f24fca34beab4`。实验模块 110 项、文档 14 项，保留源树与历史证据。
- 核对了规则求值、账本重演、第五版披露和见闻、按任务装配、普通卡宿主与测试。沿用原卡和第五版授权边界。只增加实验模块内可关闭的第六版时间规则、受限选择和两卡验收。现有阶段门禁和检查器保留。测试按计划先跑继承副本兼容基线，再分批验证规则、任务、宿主及页面，最后执行前五轮回归和 `npm.cmd run verify --prefix card-replica`。
- 风险集中在事件原子性、存档版本和重放。新增命令只在本机第六版模拟会话启用。依赖沿用锁文件，本机离线安装。仅使用独立目录、回环测试服务和本机浏览器。无外网或凭据需求，无公共 API 改动、旧档迁移或正式发布。退出时仅关闭本轮服务，保留独立材料，旧版使用各自目录。

## 玩家验收

先看[不显示来源的选择比较](http://127.0.0.1:19467/#blind)，以免先入为主。比较时只读已保存的模拟结果，左右交替。可以选左、右、平局或都不要，再挑选菜单偏好并记录能否自由拒绝及理由。相同结果自动记平局，明确谢绝单列。选择仅留在这个标签页内，可以复制，刷新即清空。浏览器自动验收使用的点击不计入玩家反馈。

[只读对照](http://127.0.0.1:19467/)展示钟楼、卡店、选择比较和反例。先看同一步的不同组，再用「上一步」「下一步」或下拉框看预览、取消重做、回执、原话、续写和分支。时间轴末项回到早先检查点的另一条线。原始输入、未删节的卡片规则、底层存档和回执仅在本机证据目录。

[离线故事馆](http://127.0.0.1:19461/rpg)可另开自己的档。搜索下列完整卡名，建档后点「带入聊天草稿」。第一次发送前点「托管状态」，选择实验条件，确认启用。确认显示「本机模拟」后发送开场。默认 B，想切换组别请另开新档。全部新增情境、期限及代价都由第六版实验规则包提供，未改动原卡。普通发送只续写，提议行动和按钮只预览。离线文字识别限于样例，可随时改用面板。需要分支时，在本会话插件中启用「分支存档」，从已完成回合进入新分支。

### 刀剑神域 · 完整版

1. 选初代封闭期。地点填灰陶巷寄修铺，约好 16:00 到钟楼，在柜台核对两张纸灯收据。开局后查看乙件的代领限制。依次确认付清、领取和签收甲件，15:50 余额 30 珂尔。点「继续剧情」，留出第二回合分支点。
2. 柜台等候一次，到 16:00。此时登记还开放。预览步行，先取消，再确认。B、C 都在 16:10 到达并关闭本场登记，时间与截止同在一张回执。可以交谈、转述、出示签收凭据，不能再登记本场。A 在同一时点记为迟到，仍可登记。
3. 在 B 或 C 点「看看还有什么机会」前可选目标，亦可跳过。不喜欢就婉拒。采纳只开放按钮，另行确认「自行查灯」才到 16:15，「登记下场」才到 16:20。两者都不授予本场资格，不能改变赴约时刻。普通发送、模型耗时、查看证据、取消和读档均不走游戏时间。
4. 请钟楼赴约者开口，采用后续写，重开检查。对方可见抵达、纸灯及在场发生的安排，不能自动知道铺内经历、乙件权限或余额。再从第二回合直接步行，16:00 可登记本场。试灯效果、耐久、关系不自动变化。

### 卡牌商店模拟器 · 完整版

白手起家，在纸汐卡店依次购置收银台、一格卡包架、进货两包、上架和报价。续写至第二回合。09:00 现金 3470 元、架上 2 包、毛利 0 元。只等候一次至 09:05 可以成交，确认后为 3495 元、1 包、10 元。另一路再等一次至 09:10，B 的「确认当面成交」文字提议、面板和旧请求均不能成交，账目不变。A 不设截止，仍能确认。卡店没有导演任务。

另测采用顾客原话后封存便笺，等候至报价到期，再交给画师。画师收到封套时仅知道收件。展开才获得原报价和引语，旧凭据不会恢复资格。第五轮画师引用旧见闻的时序偏差继续留作后续观察。

## 实现边界

- [共用规则](../../../experiments/ai-rpg-engine/agent-core/managed/rules.mjs)只读规则声明和已确认时钟。每个包至多一个阶段窗口，仍开放且满足「原时间 ≤ 截止 < 新时间」时一起结算。整点可办，已完成、已关闭不重复触发。动作、开始与结束时间、规则版本、截止和前后值随同一条事件保存，版本等于事件数。
- [账本](../../../experiments/ai-rpg-engine/agent-core/managed/ledger.mjs)和[提案合同](../../../experiments/ai-rpg-engine/agent-core/managed/opportunity.mjs)复用已有校验和确认。可选项和后续动作分别登记，普通工具不能开放机会。固定选择与导演模拟共用资格、目标、候选和后果。只有 C 组在玩家主动请求且确有可选项时才允许一次独立任务。身份、时点、状态、规则、操作、触发事件、截止记录、请求散列都参与绑定。未采纳计划不进入叙事、人物和世界事件。分支按已完成回合继承决策，操作缓存清空后不能重抽。
- [受限调用](../../../experiments/ai-rpg-engine/studio/managed/director-port.mjs)仅在本机模拟模式可用。只传公开场景、当前时刻、目标、限定依据和候选代价。不挂工具、不传世界书、玩家账本、历史或他人见闻。只接收一个候选及有效引用，或不介入。无资格和明确谢绝不请求。发出前记录操作，超时、失联、非法返回和拒绝均无自动重试或备用。结果未知可按原编号核对并继续剧情。
- [两卡适配](../../../experiments/ai-rpg-engine/studio/managed/evolution-packs.mjs)提供各自规则、人物、样例和可见范围。[普通宿主](../../../experiments/ai-rpg-engine/studio/managed/adapter.mjs)沿用原卡的有效系统词、世界书装配、第四版任务分离和第五版披露与见闻。新模式必须显式指定 `--managed-evolution`，使用单独的 `managed-evolution` 存档目录。没有升级旧档、开放正式入口或改变模型路由。
- [原因投影](../../../experiments/ai-rpg-engine/agent-core/managed/perspective.mjs)在到达时可以推算省去等待的结果。回查发现即使采纳过期后专属机会，旧推演仍称其余行动不变。新增失败用例后，仅在启用窗口时继续重算到达后的原行动。若不成立则标为不可比较，不产生人物见闻。两个候选、两种选择器、独立人物请求和旁白输入均有验证。

## 离线对照与判断

**先验收时间规则，再评价导演的增量价值。** A 与 B 在相同动作后允许的下一步不同。B 与 C 在选择前有相同的已确认结果、公开目标和候选，选中同一项后的结果一致。B 通过程序选择，C 由独立模拟任务选择。盲选前可跳过下面的内容。

<details>
<summary>查看配对结果与反例</summary>

- 四对可选目标里，明确希望当天自查、希望正式补登的两对结果相同。未表态时 B 建议自查，C 不介入。希望正式登记又急于离开时 B 给出耗时较短的选项，C 给出正式补登。额外的明确谢绝两边都不提交任务。另有无资格、提案无效和响应未知测试。
- 这些差异是人为安排的测试输入。盲选与直接展示两项菜单用于让玩家判断是否值得多一次请求。本组没有真人评分或真实导演样本。若没有可重复的额外价值，建议保留 B，继续关闭导演。
- 两个蓄意构造的错误场景中，旁白错误 2/2、真实引用对应错误人物说法 2/2，错误内容也进入了派生材料。对明确否定强制产生错误工具提议 2/2，规则均拒绝。两条账本版本分别保持 5 和 7，无新资格或成交。拒绝机会后仍被续写为已发生 0/1。以上是故障注入和模拟回放的结果，不能解释为模型错误率。
- 区分事件实际发生、人物在场或获报与人物说法。提案、反事实推演、历史凭据和含错文字不能越过确认或恢复资格。引用来源存在也不能证明引用的意思正确。没有加入全文语义判定。

</details>

### 这次留存的主路径

| 卡与组别 | 模拟请求 | 输入字符 / UTF-8 字节 | 输出字符 / UTF-8 字节 | 本机路径耗时 ms |
| --- | ---: | ---: | ---: | ---: |
| 钟楼 A | 8 | 42443 / 99696 | 7044 / 17817 | 2316.49 |
| 钟楼 B | 8 | 43214 / 101029 | 7078 / 17939 | 2286.92 |
| 钟楼 C | 9 | 43807 / 101905 | 7124 / 17985 | 2147.34 |
| 卡店 A | 8 | 36886 / 80299 | 2109 / 3492 | 1774.41 |
| 卡店 B | 8 | 36177 / 79729 | 2133 / 3556 | 1712.28 |

只统计每条路径的 `mainCount`，包括分支验证，存储重开本身没有请求。输入按消息和实际挂载的工具计算，输出按返回文字或工具消息计算。主路径 41 次，另有 4 次独立目标配对和 21 + 17 次反例请求，证据包内合计 83 次本地模拟。C 主路径中导演任务输入 591 字符、870 字节，输出 46 字符、46 字节。时间包含本机存取和校验，不能推算外部延迟、token、实际价格或叙事质量。该批离线验证真实调用 0，未使用任何历史调用额度。以前的真实结果见[第五轮实测](P2-R5-REAL.md)。

本次独立本机目录为 `C:\tmp\mm-rpg-managed-phase2-r6-1213`。最终证据位于 `evolution-run-5pPBHI`，内含五个独立路径、两个反例存档、原始请求与响应、回执和统计。只读页经过字段选择，仅开放一份静态 HTML。访问原始 JSON 路径返回 404。来源标识在选择页被隐藏，只用于减少先入为主，不能用作保密机制。

- `evidence.json` 文件 SHA-256 为 `5979b92aecfe2a618597e83c893ea58918180ca3f4d4626e0319a194cf957949`，去除 digest 字段后的规范化内容散列为 `b429e39bd0f883540829c45f4d194501d78d5a81a86e643eee294f099e25d146`。
- `acceptance.html` 文件 SHA-256 为 `da35b0e9765f046bd2cd520a6743dcdd08240923998ac072614f26770d7110b4`。已比对实际 HTTP 返回字节。重做测试会生成独立编号和时序，散列仅用于核对此批材料。

## 检查与复验

使用 Node 24.18.0。在 `experiments/ai-rpg-engine` 执行。实验模块、卡片前端和仓库根目录下的 `client` 使用各自已有的锁文件，本次从本机缓存安装。没有增加生产依赖。

| 检查范围 | 实际结果 |
| --- | --- |
| 第六版规则、机会、两卡、宿主、反例及路径 | 27/27。最后一次与 7 项既有原因链及上下文兼容回归合跑，合计 34/34，见 `compare-after.log` |
| 前五轮相关回归 | 前三轮组 274/274、第四轮组 24/24、第五轮组 26/26，各组有重叠，见 `compat-1.log`、`compat-0.log`、`compat-3.log`。这些整组结果取自最后一次推演修改前，随后重跑了上述 34 项 |
| 旧卡兼容组 | 继承副本和开发后均为 57/65。逐项比对 `initial-compat.log` 与 `compat-2.log`，失败名称和断言类型一致，无新增失败 |
| 卡片前端 | `npm.cmd run verify --prefix card-replica` 中 101/101 通过，类型检查和构建通过。聊天构建产物超过 500 kB 提示保留，未改门槛，见 `C3b-front.log` |
| 只读页 | Edge 1365 和 390 像素各核对 58 个步骤，含重载、选择与来源揭示。截图见 `review-browser-XMI2nf` |
| 故事馆 | 浏览器实测钟楼桌面 C、移动 B，卡店桌面及移动 B。包含首发、预览取消、人物发言、读档及分支。分支插件在一次性测试档通过宿主接口启用。移动端另验证确认丢包只发一次。见 `evolution-browser-cd7yZ8/checks.json` 和 `web-last-clean.log` |

自动验收早先多次使用同一测试目录，离线模拟 100 次用完后，移动端卡店「继续剧情」按额度禁用，详见 `web-final.log`。保留原目录和限制，最终使用单独的全新测试馆。玩家馆用 `player` 目录，自动验收馆用 `browser-final` 目录，跑浏览器脚本前请使用新的隔离目录，避免消耗玩家本机模拟次数。

继承副本的八项已知失败为 `studio/output-edits.test.mjs` 的小总结重建返回 409、`MEMORY_SUMMARY_GAP`，以及 `studio/speech-compatibility.test.mjs` 对 d9dd7094、a6563a9b、fefc14b0、c9db3034、4a32fbe2、0a28b830、9e7ac9f3 七组历史存档的绑定断言。此处仅归因于继承基线，未据此推断当前远端主干状态或改动旧档。

<details>
<summary>本轮和回归分组命令</summary>

```text
node --test --test-concurrency=1 --test-timeout=480000 agent-core/managed/evolution.test.mjs agent-core/managed/opportunity.test.mjs studio/managed/evolution-packs.test.mjs studio/managed/evolution-host.test.mjs studio/managed/review/evolution-controls.test.mjs studio/managed/review/evolution-paths.test.mjs agent-core/managed/perspective.test.mjs studio/managed/boundary-compat.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 agent-core/managed/context.test.mjs studio/managed/reading.test.mjs studio/managed/boundary-actions.test.mjs studio/managed/boundary-history.test.mjs studio/managed/boundary-plugins.test.mjs studio/managed/boundary-basis.test.mjs studio/managed/boundary-compat.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 agent-core/actions/rules.test.mjs agent-core/actions/store.test.mjs agent-core/arithmetic.test.mjs agent-core/managed/perspective.test.mjs agent-core/managed/rules.test.mjs agent-core/managed/speech.test.mjs authoring/hall-import.test.mjs authoring/hall-release.test.mjs studio/auto-summary-v2.test.mjs studio/branch-wire.test.mjs studio/branches-http.test.mjs studio/branches.test.mjs studio/default-summary-v2.test.mjs studio/managed/host.test.mjs studio/managed/interpret.test.mjs studio/managed/review/text-evidence.test.mjs studio/managed/trial-transport.test.mjs studio/managed/trial.test.mjs studio/managed/voices.test.mjs studio/memory-composition-http.test.mjs studio/memory-composition.test.mjs studio/memory-http.test.mjs studio/memory-integration.test.mjs studio/memory-store.test.mjs studio/memory-tasks.test.mjs studio/published-archive-card.test.mjs studio/published-archive-host.test.mjs studio/published-archive-http.test.mjs studio/summary-compression.test.mjs studio/summary-http.test.mjs studio/summary-integration.test.mjs studio/summary-store.test.mjs studio/summary-tasks.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 studio/card-generation.test.mjs studio/failed-turn-compatibility.test.mjs studio/output-edits.test.mjs studio/plugin-upgrade-compatibility.test.mjs studio/shared-runtime-compatibility.test.mjs studio/speech-compatibility.test.mjs studio/transcript.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 studio/managed/review/disclosure-probe.test.mjs studio/managed/review/text-evidence.test.mjs agent-core/managed/disclosure.test.mjs agent-core/managed/knowledge.test.mjs studio/managed/disclosure-journey.test.mjs studio/managed/disclosure-edges.test.mjs
npm.cmd run verify --prefix card-replica
```

</details>

### 启动及退出

下列路径占位符均用本机独立绝对路径替换。先准备空的玩家与测试目录，另指定证据父目录。验收脚本要求 `MANAGED_BROWSER` 指向已安装的 Playwright 模块目录、`MANAGED_OUTPUT` 指向可写的独立证据父目录，使用本机 Edge。长驻服务分开运行，端口已占用则停止启动，勿替换其他服务。

```text
node authoring/hall-import.mjs story-hall/manifest.json <玩家目录>/works <玩家目录>/rpg-hall.json
node authoring/hall-offline.mjs <玩家目录> <玩家目录>/rpg-hall.json 19461 19462 --managed-evolution

node authoring/hall-import.mjs story-hall/manifest.json <测试目录>/works <测试目录>/rpg-hall.json
node authoring/hall-offline.mjs <测试目录> <测试目录>/rpg-hall.json 19463 19464 --managed-evolution
node studio/managed/review/evolution-browser.mjs 19463 19464

node studio/managed/review/evolution-evidence.mjs <证据父目录>
node studio/managed/review/evolution-report.mjs <新生成的证据目录> 19461 acceptance
node studio/managed/review/disclosure-server.mjs <新生成的证据目录>/acceptance.html 19467
node studio/managed/review/evolution-reader.mjs http://127.0.0.1:19467/
```

证据脚本每次新建目录。重新渲染只读页不派发任务，需另取未占用的文件名。仅结束对应的本机进程。故事馆支持在该次实例专属数据目录创建空文件 `hall-stop.request` 以正常释放锁，静态服务可在启动终端用 Ctrl+C 退出。保留存档与证据，旧版继续按各自参数启动。本次只交付独立原型，未修改共享设置，未迁移、提交或部署。
