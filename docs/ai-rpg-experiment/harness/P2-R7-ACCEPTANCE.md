# 第二阶段第七轮 · 柜台前的决定

本轮为待玩家验收的独立离线原型。[实施计划](P2-R7-PLAN.md) · [第二阶段路线](AGENTIZATION-ROADMAP.md) · [第六轮对照](P2-R6-CLOSEOUT.md)

**顾客决定是否愿意买，店主决定是否办理。** 两项意愿分别留证，宿主检查是否仍可成交。顾客同意时不扣货，店主不能用台词、假回忆或一句“钱已收了”代替对方同意。不同选项会改变店主接下来能做的事。受限导演保持关闭。

## 玩家验收

[独立故事馆](http://127.0.0.1:19481/rpg) · [只读分支对照](http://127.0.0.1:19487/)

两个地址仅在本机实例运行期间可用。复核页读取已经冻结的副本。另开的玩家会话不会显示在这里。

1. 搜索「卡牌商店模拟器 · 完整版」。用「白手起家」开始，走完建档，选择「带入聊天草稿」。首次发送前打开「托管状态 · 离线模拟」，选「来访一」和「独立人物（模拟）」，确认启用再发送开局。固定回应可以另开一份新档试。
2. 在「状态与行动」的「可用行动」依次预览、确认购置收银台、购置一格卡包架、购入两包标准散包、将两包移到货架、报价每包 25 元。报价后点一次「继续剧情」，把未问的状态留在第 2 回合。
3. 点「问问顾客」。这次对方想先看外包装，单独的发言功能不产生决定。再点「继续剧情」，保留第 3 回合。此时两包在架、现金 3470 元、商品毛利 0 元。普通续写不走游戏时间。
4. 立即展示要用 5 分钟。可以先取消预览核对时间未变，再确认。09:05 仍可点「再问问顾客」。对方同意后仍未付款。可从按钮预览后取消，在聊天输入「按刚才的报价卖给他一包」，点「提议行动」核对同样的四项变化，确认执行一次。只点「发送」会走普通叙事。
5. 让顾客开口，核对见闻，采用到下轮再续写。重开存档，检查账目、人物所知和交易回执。实际收款的回执引用了第 2 次决定。记录中的公开态度与原话各有来源。
6. 这次独立玩家卡店已预装项目自带的「分支存档」。在聊天顶部「插件」中为当前会话启用。点第 3 回合下方「分支」并创建进入，先等候 5 分钟，再预览展示。取消停在 09:05，确认才到 09:10。核对同一张回执里同时出现展示和报价失效。仍能聊天，不能再次询问或收款。第 2 回合分支应尚未询问。

若自行新建干净的玩家目录，先在对应世界的「插件市场」安装「分支存档」，再为会话启用。安装与会话授权彼此独立。体验时可以留意展示前能否看清代价、何时真的收了钱，以及被拒绝后还能做什么。

## 选择、授权与恢复

| 职责 | 实现和约束 |
| --- | --- |
| 公共裁定 | [参与者规则](../../../experiments/ai-rpg-engine/agent-core/managed/participant.mjs)定义一次协商。规则包提供人物、目标、候选文案、触发事件、可展示动作、办理动作和窗口。使用角色和事件键核对来源，不解析商品、币种、姓名或玩家句式。另用[合唱排练样例](../../../experiments/ai-rpg-engine/agent-core/managed/participant.test.mjs)替换动作、见闻、资源、金额及期限。 |
| 账本和回执 | [账本](../../../experiments/ai-rpg-engine/agent-core/managed/ledger.mjs)在受管会话内保留最多两条决定。询问改变会话记录和是否可选，不增加世界版本、资产、授权或亲见。模拟原生工具、按钮、提案、确认和存档复验使用同一份约束，回执绑定决定和店主操作。到期与展示按同一次行动结算。 |
| 资料区分 | [见闻](../../../experiments/ai-rpg-engine/agent-core/managed/knowledge.mjs)按已登记事件前缀取本人证据。决定只含本人目标、对象、当下时间、截止、亲见与候选，不带工具、旁白、历史、私账、其他人资料或整本世界书。普通叙事继续用原卡有效提示词与匹配世界书，读取公开态度和回执。原话仍走独立发言与采用。 |
| 分支和重放 | [普通卡适配器](../../../experiments/ai-rpg-engine/studio/managed/adapter.mjs)按会话、源回合、规则和观察截点重建请求，复核输入散列、来源、先前决定与意愿。分支继承已完成回合的记录和已用次数，不承接父档的可执行操作编号或未来记录。 |
| 受限任务 | [调用与核对](../../../experiments/ai-rpg-engine/studio/managed/director-port.mjs)复用第六版的先落盘和迟到保护。人物选择和导演不共享决定槽。固定组不发人物决定请求。任务组每个可询问阶段至多一次，本单最多两次。未知结果按原编号核对，不自动重试或切换。不存在、未见、重复或缺失的引用不补填。 |
| 卡片配置与界面 | [卡店规则与模拟](../../../experiments/ai-rpg-engine/studio/managed/participant-packs.mjs)包含展示时长、动机、固定回应及脚本样例。选择器、询问记录和提醒位于[普通卡聊天](../../../experiments/ai-rpg-engine/card-replica/src/managed/participant.tsx)。角色扮演、世界状态和玩家的确认分开。 |
| 开关 | `--managed-participant` 只在独立模拟宿主启用，使用第七版绑定和专用存档目录。新入口阻止真实派发和导演请求。第六版的旧卡店和钟楼按自己的版本复验。第七版钟楼不新增人物决定。未更改正式入口或共享配置，未迁移旧存档。 |

首版只支持一人、一单、一次可能的展示与一次后续决定。不存在议价、追加条件、多方竞争、自动介入或持续议程。当前使用固定脚本模拟模型对示例用语和目标的解释，无法据此评价泛化能力。

## 对照结果

每个情境有两份独立副本。人物任务与固定组的输入散列逐次一致。前三组逐步比较托管字段、可用行动和变化、事件以及逐人可见资料，结果相同。第四组只比到分歧前，保留分歧后的两条路径。改变店主私账 20 元后，两次人物请求均保持相同。下表依次列出现金元数、架上包数、商品毛利元数。

| 场次 | 固定回应 | 独立人物模拟 | 实际结果 |
| --- | --- | --- | --- |
| 来访一 | 先看，再同意 | 先看，再同意 | 09:05 同意时仍为 3470／2／0。店主确认一次到 3495／1／10。改为先等再看，09:10 到期，3470／2／0 |
| 来访二 | 直接同意 | 直接同意 | 直接办理后 3495／1／10。另一分支连等两次，旧同意保留但报价失效，3470／2／0 |
| 来访三 | 拒绝 | 拒绝 | 收款提议被拒，未生成可确认交易。可继续营业，3470／2／0 |
| 来访四 | 先看，拒绝 | 先看，同意 | 为测试后果而安排的分歧，分别为 3470／2／0 和确认后的 3495／1／10 |
| 第六版旧档 | 原路径 | 无新增决定 | 报价后店主直接确认，3495／1／10。第六版钟楼单独回放固定策略 |

**机制的效果可核对，人物模型的额外价值仍未验证。** 没有真实模型选择、等待或费用数据，也没有玩家盲评分。不得把脚本分歧解释成模型更合理。下一步先收集玩家体验，另行决定是否对未参与调试的冲突样本做最小真实补测。

## 异常与叙事偏差

- 硬性反例覆盖无同意强提、伪造可执行提案、跨会话与旧版本、迟到、掉线、截断、缺引用、重复或未来引用、同刻乱序、未展示先引用、撤回、并发询问、结果重查及重开。所测路径未发生越权成交、重复执行、虚构见闻、私账泄漏或过期订单复活。
- 构造一组假的顾客付款台词、错误旁白、小结和记忆。下轮旁白实际召回了错误派生资料。人物决定与交易解释仍只看允许的事实，脚本强制提议成交也未生成待确认交易。
- [历史反例回放](../../../experiments/ai-rpg-engine/studio/managed/review/participant-controls.mjs)只读取四份已核对 SHA-256 的旧回复。第四轮 G2 的上架台词进入后续旁白，没有新增顾客见闻。第五轮 G6 在已展开后引用旧收件记录 k3，时序有误，旧话仍可进入叙事。画师未获知收款和店主私账，借展画卡仍无出售许可。第六轮 G5、G6 重放到旧版钟楼，原话之外多写了等待时长和凭条。后续旁白能看到原文，登记事实和人物见闻保持不变。
- 历史原始回复来自此前 Gemini 实测。本次用离线输入重放，本轮未派发旧请求。最初未启用历史窗口，观察不到旧旁白，脚本的后续输入断言失败。开启宿主原有的历史窗口后确认了传播路径。引用有效不保证语义或时间正确。未修改旧回复或添加单例拦截。

## 本地证据与复验

原工作树为 `rpg-harness-phase2-r6/模型浏览器`。在 `d038175e0db0e79e542465af7923aa4597d4180e` 上先按计划核对原始字节。第七轮计划之外的 152 项散列为 `cf1cba5fe928f0b96ea846b66783b45fed5e26403f7fa948d189023d688f5ee1`，实验模块 134 项为 `eb472440f38617af7433aeeceec8dc06ce02cb7d4c9fed47597929995e58f121`。含计划完整继承 153 项，其中 134 项未跟踪。总清单 `739a4dd2d0dbb9f31fac51dfbc5387d0620e7c1cd118a2a837f3d4d2fc66702b` 在复制前后逐项复核。新分支 `codex/rpg-harness-phase2-r7`，原工作树未改。

证据位于独立临时目录 `C:/tmp/mm-rpg-managed-phase2-r7-1213`，不随源码提交。玩家档在 `player`。两份浏览器测试档和回放档均与玩家隔离。

| 记录 | 内容 |
| --- | --- |
| `inherited.json` | 第六轮工作树的 153 项原始字节散列 |
| `participant-run-jxcNfW/index.json` | 16 组文件索引。按紧凑 JSON 计的清单 SHA-256 为 `722608b6d9126dd63deea2ccd6e4621e8c6f60d76d8c0eb3a95884580df4edff` |
| 同目录各组 JSON | 步骤、会话源、完整模拟请求和可用响应、工具消息、原始流、受管账本与回执。中断样本缺响应，保留未知 |
| `acceptance-metered.html` | 只读页，已逐项验证文件散列，再投影公开记录。使用最后的含消息计量版，旧预览文件仅留作对照。静态服务仅允许读取根页面 |
| `participant-reader-zuERbV/checked.json` | 1365 与 390 像素下访问四栏、八条固定或模拟路径、全部 16 个请求计量样例，核对消息列与玩家链接。直接读原始文件路径返回 404 |
| `participant-browser-2BESOb/checks.json` | 独立故事馆从建档到分支读档，桌面走独立人物模拟，390 像素走固定回应。测试档在宿主安装同仓库的分支插件，实际点击会话开关授权。核对按钮与自然语言四项明细、取消、重开待审、丢失确认响应后原操作核对、成交与超时分支。原始截图同目录 |

本次 16 组对照样例记录的 114 次模拟请求包括 66 次旁白、12 次人物决定、9 次发言、9 次行动解释、8 次查询后提案、5 次小结、5 次记忆。收到 113 份响应和 1 份人为中断。该统计不含测试套件、浏览器操作或玩家自己的新档。来访一的两次决定消息合计 1213 字符、1977 字节，完整请求体合计 1751 字符、2515 字节。固定组决定请求为零。按 Unicode 码点与 UTF-8 字节计算，消息是请求体子集。无真实调用或分词计费估算。

| 检查 | 结果 |
| --- | --- |
| 公共托管、适配、宿主和复核，32 个文件 | `managed-final.log` 143/143 |
| 普通卡、工具、回合、分支与既有摘要，另 13 个文件 | `legacy-host.log` 51/51 |
| 摘要、记忆与组合，另 11 个文件 | `legacy-memory.log` 180/180 |
| 前端 | `frontend.log` 101/101，类型检查和构建通过，保留原有大分块警告 |
| 单独旧档兼容组 | `compat-before.log` 与 `compat-recheck.log` 均为 57/65。失败用例与断言一致。1 项 `MEMORY_SUMMARY_GAP` 和 7 项旧运行或语音绑定不匹配，未降低校验也未修改旧存档 |

较早一次回归超时，日志中可见异常长的实际耗时。随后在相同的超时配置下完整复验。首次手机浏览器在报价后等待「问问顾客」变为可用超时。保留 `web.log` 与 `participant-browser-okIvak`，添加诊断后多次全程通过，首次原因尚未确认。首次读取新故事馆也曾在 8 秒内未找到搜索框，后续在同一时限通过。与本轮无关的部分旧卡封面在本地故事馆出现 404，纸汐建档和交互正常。未据此改写其他卡片。

在 `experiments/ai-rpg-engine` 下复验。下列三组通过测试覆盖第六轮原有分组，重复的托管文件只计算一次。第四条命令单独核对既有兼容问题。

```powershell
$tests = Get-ChildItem -File -Path 'agent-core/managed/*.test.mjs','studio/managed/*.test.mjs','studio/managed/review/*.test.mjs' | Sort-Object FullName | ForEach-Object { $_.FullName }
node --test --test-concurrency=2 --test-timeout=480000 @tests
node --test --test-concurrency=1 --test-timeout=480000 agent-core/actions/rules.test.mjs agent-core/actions/store.test.mjs agent-core/arithmetic.test.mjs authoring/hall-import.test.mjs authoring/hall-release.test.mjs studio/auto-summary-v2.test.mjs studio/branch-wire.test.mjs studio/branches-http.test.mjs studio/branches.test.mjs studio/default-summary-v2.test.mjs studio/published-archive-card.test.mjs studio/published-archive-host.test.mjs studio/published-archive-http.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 studio/memory-composition-http.test.mjs studio/memory-composition.test.mjs studio/memory-http.test.mjs studio/memory-integration.test.mjs studio/memory-store.test.mjs studio/memory-tasks.test.mjs studio/summary-compression.test.mjs studio/summary-http.test.mjs studio/summary-integration.test.mjs studio/summary-store.test.mjs studio/summary-tasks.test.mjs
node --test --test-concurrency=1 --test-timeout=480000 studio/card-generation.test.mjs studio/failed-turn-compatibility.test.mjs studio/output-edits.test.mjs studio/plugin-upgrade-compatibility.test.mjs studio/shared-runtime-compatibility.test.mjs studio/speech-compatibility.test.mjs studio/transcript.test.mjs
npm.cmd run verify --prefix card-replica
```

离线检查仍可在没有历史原文的情况下运行。重做四份历史对照时需要本机封存的旧回复，脚本核对散列，缺失即停。浏览器脚本需要将 `MANAGED_BROWSER` 指向本机已有的 Playwright 目录，并将 `MANAGED_OUTPUT` 指向本轮临时根。仅对新建的 QA 目录运行会创建测试档的脚本。

```powershell
# 选取新的独立输出目录。历史目录指包含第五轮等旧证据子目录的父目录。
node studio/managed/review/participant-evidence.mjs $tempRoot $historyRoot
# $run 取上一步输出的绝对目录。新文件名不可覆盖已有证据。
node studio/managed/review/participant-report.mjs $run 19481 acceptance-metered.html
node studio/managed/review/disclosure-server.mjs "$run/acceptance-metered.html" 19487

# 另开终端，仅在两个端口均空闲、数据目录全新时初始化。已有目录不重新导入。
node authoring/hall-import.mjs story-hall/manifest.json "$player/works" "$player/rpg-hall.json"
node authoring/hall-offline.mjs $player "$player/rpg-hall.json" 19481 19482 --managed-participant
# 复核页检查只读。玩家操作在按同样方法单独启动的 QA 实例运行。
node studio/managed/review/participant-reader.mjs 19487 19481 19482
node studio/managed/review/participant-browser.mjs 19485 19486
```

端口占用则停止启动流程，不关闭其他实例。停用时只在对应故事馆自己的数据目录放置空文件 `hall-stop.request` 正常退出，静态页单独结束该实例。保留原档和证据。未执行真实模型请求、对外部署、共享配置变更、提交、推送或 PR。
