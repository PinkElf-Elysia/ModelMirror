# OpenRouter 12 月 10 日更新：帮助中心验收

- 日期：2026-12-10（America/Phoenix）。基线：`origin/main@93edc2aec1183c3d9cb7f7720183095b534a4ceb` 加本轮改动。
- 环境：独立工作树的本地 Vite 预览，API 只指向本机离线夹具。夹具以公开图片目录构造 Nano Banana 3、Recraft V2 和 FLUX 3.1 Image 的图片参数，其余请求返回 503；无凭据、共享数据或供应商请求。
- 文章：`/help/review-specialized-models` 的“12 月 10 日：核对图片、语音与批处理入口”。既有章节仍按原基线解释。

## 可见操作与文档后重放

先走模型市场、图片工作台和状态卡片，再写帮助。随后从帮助页的“模型市场”链接进入空搜索，按六步重放：

1. Nano Banana 3：进入专用工作台，选中 2K；参考图上限 14；空白表单的生成按钮禁用。
2. Recraft V2、FLUX 3.1 Image：两张卡片均显示“生成图片”。
3. GPT Image 2.6 Flare：“图片批处理待适配”徽标可见；实时入口的灰色状态来自本次离线连接环境，与 Batch 状态无关。
4. Cohere Transcribe 2 Nano、AssemblyAI TTS 1.1：卡片分别标明“语音转写”“语音合成”。
5. Perplexity Decider Flash Latest 免费别名：“创建决策”打开结构化决策工作台；类型化问题可见，空状态不可提交。从“返回模型市场”返回。
6. HappyWan Prime：视频生成待适配，交互按钮禁用。旧 Flint 免费模型标为“可能不可用”，检查后清空搜索。

## 截图

- `client/public/help-center/93edc2ae/nano-banana-3-workbench.png`：871 × 870，2K 和参考图上限。
- `client/public/help-center/93edc2ae/gpt-image-image-batch-status.png`：780 × 450，保留原始像素的模型卡片局部，无页脚。
- 实际浏览器截图转为 PNG，两图均在正式帮助中加载；未展示凭据、私人内容或上传文件。

未填写待发送内容，未选文件，未提交图片、决策、语音或批处理任务。真实供应商可用性、输出、延迟和结算均未验收。
