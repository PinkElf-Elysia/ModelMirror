# 金庸大世界复刻

来源为用户已打开的原站卡片：
https://afengy.cash/zh/explore/installed/529c4fe0-dec0-4cbf-948d-5ed9341afd80

原请求中的链接与已打开卡片不一致；以页面标题和实际打开的金庸卡为准。

## 资源与入口

- `resources/system.txt`：从用户提供的《金庸提示词.docx》机械提取，1041 段、20552 个 Unicode 字符，保留空段落和原文，不作语义修改。
- `resources/original.html`：原卡 iframe 内容，按 LF 保存。
- `resources/MANIFEST.json`：文档、提示词、原 HTML、本地资源的 SHA-256 与提取方式。
- `public/index.html`：保留七步建档、15 部作品、五大融合区域、武学和命数逻辑。仅本地化背景、移除浏览器忽略的字体导入、增加明确的进入聊天按钮。
- `/rpg/jinyong`：故事馆内入口；`/rpg/jinyong/chat/:sessionId`：独立聊天。
- `/rpg-app/jinyong/`：原卡建档页；`/rpg-app/jinyong/chat/`：独立宿主。

「复制人物帖」仍只复制文本。「以此人物帖进入聊天」新建空会话并把人物帖放入可编辑草稿；点击发送才生成回复。打开或刷新页面不自动调用模型。

## 运行边界

`host.mjs` 使用独立 `jinyong` 身份、存档目录、预算和回执。新增卡片所需的传输快照见 `transport/README.md`；旧 Earth/God 及既有档案宿主的指纹文件保持不变。新卡宿主同时绑定自己的适配器和传输文件哈希。

默认离线。真实调用需显式设置 `RPG_JINYONG_CHAT_ENABLED=true`、正数 `RPG_JINYONG_CHAT_CALL_LIMIT` 以及既有受控服务地址/令牌；凭据不进入浏览器。已在独立金庸容器完成用户授权的真实调用和连续性复测，结果与限制见验收记录；未更新共享栈。

沿用档案卡插件：模型选择、分支、历史窗口、自动总结、记忆宫殿，以及配置启用的消息工具、聊天记录和场景插画。公用 Mod 按已有 Mod 面板装配；古代专用 Mod 不向本卡开放。自定义配置仍遵循既有档案卡兼容范围。

## 验证

在 `experiments/ai-rpg-engine` 目录运行 `node --test jinyong-card/card.test.mjs studio/card-entry.test.mjs plugins/mod-panel/mod-panel.test.mjs`。

验收记录与本地预览说明见仓库根 `docs/ai-rpg-experiment/JINYONG_CARD.md`。

## 十五书人物世界书

`resources/character-cards.json` 收录 812 份签收稿，其中 806 份人物或群像卡按作品和阶段装入。程青霜（《神雕侠侣》）、蓝衫客（《笑傲江湖》）和《连城诀》的根宝、根宝妻、夏三刀、百岁老人共 6 份留作辨名记录。提交前逐份核对了 812 个 Word 原件及装配正文的 SHA-256。

单书开局沿用作者的三阶段。分类触发库列当前阶段可见的中文规范名，同名标作品。别名用于匹配；人物依各自开放时点给出公开摘录或全文。《天龙八部》人物接原稿第 783 行，其余单书接第 845 行。融合宇宙中显式点书查人时，第 1041 行后可插入该人物的开局公开摘录。旧档按建档版本继续装配。

正文阶段隔离覆盖旁白、对白和写进正文的人物内心。内部核对可以参考后续事件，状态栏、时间线、回顾与行动选项单列观察。

| 签收范围 | 结果 |
| --- | --- |
| 初版全量离线装配 | 812 稿 × 3 阶段、97 项别名和 812 项跨书反例。十五书各走两轮，30 份实际离线请求的系统消息与装配结果相符。 |
| 真实复测 | 四部作品、四档、五案。听香水榭问姜师叔、郭芙被问及郭襄、白马碑前辨父子、初访周威信，四案正文通过。《白马啸西风》开局老通事提前讲出鞠智盛出降和迷宫藏宝，按已接受偏差结案。碑前一案另记石碑位置及碑文引语偏差。 |
| 最终候选版 | 五案重新从本地发送入口离线回放；相同输入和历史下，与真实复测版相比仅系统消息首条阶段说明变化。最终措辞的证据限于离线装配。 |
| 旧档兼容 | 两个实测版本的 10 份历史请求均能重建原系统消息。8 份真实存档副本重开后逐回合一致，另 1 份离线旧档按原版续玩成功。 |

真实复测版世界书指纹为 `8ad23bb6393d3dda8cbc14fe5db17cdba244706363136c7ea9439abf108c6f64`，最终签收版为 `fb0f2969badeaf7a5899b16bf664003037ddde41273b084ce0944e4de8dcca08`。

在 `experiments/ai-rpg-engine` 安装锁定依赖后，可以重放逐卡、逐阶段及五案发送检查。五案使用离线宿主和临时存档，逐案比对完整消息指纹，《白马啸西风》的两次发送复用同一存档。

~~~sh
node --test jinyong-card/character-worldbook.test.mjs jinyong-card/worldbook.test.mjs jinyong-card/character-worldbook-replay.test.mjs
~~~

卡片和连续性回归另有两项在基线 `879a3382` 同样失败。传输快照与共享实现有差异；同时启用滚动总结和记忆时，旧档续玩额外携带一组历史消息。可运行 `node --test jinyong-card/card.test.mjs jinyong-card/continuity.test.mjs` 核对。

## 初次拆分的世界书与验收快照

本节记录增加十五书人物卡以前的装配。复核下述固定字数与请求指纹时，请从历史提交 `879a3382` 运行本节命令。

十五部作品沿用作者建档页的 45 个阶段，融合模式按区域检索。固定提示词为 14,659 字，本次《射雕英雄传》开局的分类中文触发库为 286 字。人物、门派、地点、武学与剧情条目保留原文坐标，同名标作品。目录位于原稿第 773 行之前，原系统词条目在原位装入；建档表单的单作品资料补在第 845 行之后，融合资料补在第 1041 行之后。

| 离线场景 | 实际请求核对 |
| --- | --- |
| 《射雕英雄传》前期，大漠集市开局 | 命中作品、阶段「大漠少年初入江湖」和「骑射本领」。系统词 15,008 字。 |
| 重启后向丐帮弟子打听郭靖和打狗棒法 | 只新增《射雕》的郭靖、丐帮和打狗棒法资料。系统词 15,041 字。 |
| 相同查阅语句，分别选择《射雕》前期、《神雕》前期、《神雕》后期 | 前两组均未装入原稿第 847 行的断臂后剧情，第三组命中该段。 |
| 旧宿主建档并完成首轮，由新宿主打开同一存档续玩 | 首轮历史逐项一致；两轮完整消息与已审核旧档证据的散列一致，两轮系统词均与冻结原稿一致。 |

两轮输入、命中条目、三组对照和旧档散列见[离线验收证据](./worldbook-acceptance.json)。以下命令在 `experiments/ai-rpg-engine` 中运行；第二条命令的参数指向已安装项目依赖的拆分前基线模块目录。回放仅使用临时存档和本地离线宿主。

~~~sh
node --test jinyong-card/worldbook.test.mjs jinyong-card/continuity.test.mjs studio/speech-compatibility.test.mjs jinyong-card/card.test.mjs
node jinyong-card/worldbook-acceptance.mjs "<基线工作树>/experiments/ai-rpg-engine"
~~~

上述测试合计 24 项通过，1 项既有失败。测试 `new-card transport retains the reviewed budget and receipt logic` 对比金庸卡的历史传输快照与共享实现，在 `controlled-provider.mjs` 断言失败。已在 `main@429db774` 复现，六份被比较的传输文件与基线逐字节一致。跨版本回放另行通过，真实模型调用为零。
