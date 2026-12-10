# 故事馆作品

八个题材组分十七批完成 262 个有前端的精修版本。另列《庆余年》小说分卷版、《尸潮余生》分卷版和《地球Online》完整版 3 张独立前端样卡。[逐批作品索引](refined-index.md)可直接定位每张卡的建档前端、固定主持词和世界书。普通卡从建档页进入聊天。另有 265 个无前端版本，入口直接打开聊天，包含既有 229 版和补充 36 版。[补充原文覆盖范围](raw-coverage.md)

《七环夜歌·地狱双幕》分卷版和《全民神祇》完整版在原签收版本上更新了开场固定主持词。[查看两张卡的开场抽测记录](live-sample.md)

公开版原文卡中，`raw-c106`、`raw-c107` 和 `raw-c184` 共五处作者电脑上的参考文本或索引地址保留文件名，省略个人目录。清单 SHA-256 对应实际分发的作品包。

《斗罗大陆II绝世唐门 · 最终重制版 v1.3 · 完整版》可在卡面选择“小霍娘来啦 · 本地移植”。模组默认关闭，只挂到 `normal-c100`。原 DLC 要求 v3.6 以上，此处沿用已核对的人物关系移植文本，保留精修版的学院选择、研修起点和档案交接。开局设定作用于霍雨浩，其他玩家角色沿用自己的档案。

## 从仓库根目录导入

准备 Node.js 24.18 和 npm。先安装 `experiments/ai-rpg-engine` 的锁定依赖。独立试玩还需要 `client` 的锁定依赖。

```powershell
npm.cmd ci --prefix experiments/ai-rpg-engine
npm.cmd ci --prefix client
npm.cmd ci --prefix experiments/ai-rpg-engine/card-replica
npm.cmd run build --prefix experiments/ai-rpg-engine/card-replica
$storeRoot = Join-Path ([IO.Path]::GetTempPath()) 'modelmirror-story-hall-release-01'
New-Item -ItemType Directory -Force -Path $storeRoot | Out-Null
$catalog = Join-Path $storeRoot 'rpg-hall.json'
node experiments/ai-rpg-engine/authoring/hall-import.mjs experiments/ai-rpg-engine/story-hall/manifest.json (Join-Path $storeRoot 'works') $catalog
```

导入器逐包核对 SHA-256、原生发布检查和 DLC 基包绑定。完成后输出 530 个书架条目，对应 531 个可运行版本。对同一作品库重复执行相同命令会复用已发布版本。新建另一套作品库时需使用该次导入生成的目录，版本 ID 包含当地发布记录。导入时由该进程独占作品库，运行中的共享库应先在副本上演练。

## 离线试玩

```powershell
node experiments/ai-rpg-engine/authoring/hall-offline.mjs $storeRoot $catalog 19253 19254
```

打开 [独立故事馆](http://127.0.0.1:19253/rpg)。普通卡可带入建档草稿或自由进入原有聊天页；无前端卡直接进入相同的聊天页。此模式使用固定剧情回复，供检查分栏、手机布局、档案交接和版本选择。按 Ctrl+C 结束试玩。两处端口可一起换成空闲的本机端口。

## 共享故事馆

由客户端提供本次目标作品库生成的 `/rpg-hall.json`。构建时启用 `VITE_RPG_HALL_ENABLED=1` 并指定当前本机创作工作台的 `VITE_RPG_AUTHORING_PORT`。本机玩家从 `/rpg` 进入卡片，播放器按目录中固定的作品 ID 和版本 ID 打开。使用真实连接发送剧情前，要在播放器中选择并确认该会话的模型配置。

共享部署需要把同一份导入目录交给三个入口。

- 客户端从 `/rpg-hall.json` 读取当前环境的作品与版本。原文卡直接打开 `/rpg/hall/<work>/<version>/chat`。
- 创作工作台使用 `RPG_HALL_CHAT_ORIGIN` 指定故事馆来源，`RPG_HALL_CATALOG` 指向本次导入生成的目录。精修卡可自由进入聊天，也可将档案交给聊天输入框。旧播放器存档由“旧版会话”进入。
- RPG 聊天服务的 `RPG_HALL_DIRECTORY` 应含 `manifest.json`、清单引用的所有卡包，以及本环境导入产生、命名为 `published.json` 的目录。使用受控连接时设置 `RPG_HALL_CHAT_ENABLED=true` 和本组的 `RPG_HALL_CHAT_CALL_LIMIT`，沿用共享服务令牌、连接额度和插件配置。每份存档固定作品及版本。模型上下文不足时保留草稿并提示玩家选择合适的模型。

## 检查导入和模组绑定

```powershell
node --test experiments/ai-rpg-engine/authoring/hall-import.test.mjs experiments/ai-rpg-engine/authoring/published-player.test.mjs experiments/ai-rpg-engine/authoring/published-chat.test.mjs experiments/ai-rpg-engine/authoring/library.test.mjs
```

`manifest.json` 列出本次全部精确版本和 SHA-256。卡包正文与嵌入素材随仓库保存，导入过程无需连接原作者的下载目录。
