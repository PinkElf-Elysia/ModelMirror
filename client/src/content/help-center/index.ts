import viewCharacterMedia from "./articles/view-character-media.md?raw";
import replaceCharacterMedia from "./articles/replace-character-media.md?raw";
import exchangeCharacterCharx from "./articles/exchange-character-charx.md?raw";
import previewCharacterBookContext from "./articles/preview-character-book-context.md?raw";
import testCharacterBookRules from "./articles/test-character-book-rules.md?raw";
import editCharacterBooks from "./articles/edit-character-books.md?raw";
import reviewCharacterProposals from "./articles/review-character-proposals.md?raw";
import manageCharacterMemory from "./articles/manage-character-memory.md?raw";
import controlCharacterContext from "./articles/control-character-context.md?raw";
import reviseCharacterConversations from "./articles/revise-character-conversations.md?raw";
import manageCharacterConversations from "./articles/manage-character-conversations.md?raw";
import useCharacterGroupChat from "./articles/use-character-group-chat.md?raw";
import useRpgVoiceInput from "./articles/use-rpg-voice-input.md?raw";
import useRpgVoiceLibrary from "./articles/use-rpg-voice-library.md?raw";
import createSingleCharacterCard from "./articles/create-single-character-card.md?raw";
import listenRpgStory from "./articles/listen-rpg-story.md?raw";
import playElderlandCard from "./articles/play-elderland-card.md?raw";
import publishRpgWork from "./articles/publish-rpg-work.md?raw";
import manageRpgHistory from "./articles/manage-rpg-history.md?raw";
import createRpgCgGallery from "./articles/create-rpg-cg-gallery.md?raw";
import createRpgVariablePanel from "./articles/create-rpg-variable-panel.md?raw";
import useRpgMemoryPalace from "./articles/use-rpg-memory-palace.md?raw";
import useRpgRollingSummary from "./articles/use-rpg-rolling-summary.md?raw";
import setRpgHistoryWindow from "./articles/set-rpg-history-window.md?raw";
import chooseRpgModel from "./articles/choose-rpg-model.md?raw";
import editRpgReply from "./articles/edit-rpg-reply.md?raw";
import branchRpgStory from "./articles/branch-rpg-story.md?raw";
import playGodCard from "./articles/play-god-card.md?raw";
import playSlimeCard from "./articles/play-slime-card.md?raw";
import playModernLifeCard from "./articles/play-modern-life-card.md?raw";
import playMedievalCard from "./articles/play-medieval-card.md?raw";
import playAiGirlsCard from "./articles/play-ai-girls-card.md?raw";
import playHarryPotterCard from "./articles/play-harry-potter-card.md?raw";
import playRpgCards from "./articles/play-rpg-cards.md?raw";
import playJinyongCard from "./articles/play-jinyong-card.md?raw";
import buildFirstWorkflow from "./articles/build-first-workflow.md?raw";
import checkAvailabilityCostData from "./articles/check-availability-cost-data.md?raw";
import reviewAssemblyJev from "./articles/review-assembly-jev.md?raw";
import reviewVisionImageDecisions from "./articles/review-vision-image-decisions.md?raw";
import chooseModelAgentWorkflow from "./articles/choose-model-agent-workflow.md?raw";
import createRepeatableAgent from "./articles/create-repeatable-agent.md?raw";
import handleWorkflowNodeFailure from "./articles/handle-workflow-node-failure.md?raw";
import recoverWorkflowRun from "./articles/recover-workflow-run.md?raw";
import modulesAndTerms from "./articles/modules-and-terms.md?raw";
import prepareVisionEvaluation from "./articles/prepare-vision-evaluation.md?raw";
import promoteRunToSkill from "./articles/promote-run-to-skill.md?raw";
import recoverUnavailableFeature from "./articles/recover-unavailable-feature.md?raw";
import reviewProviderQualification from "./articles/review-provider-qualification.md?raw";
import checkManagedCatalog from "./articles/check-managed-catalog.md?raw";
import reviewSpecializedModels from "./articles/review-specialized-models.md?raw";
import reviewElevenlabsBatch from "./articles/review-elevenlabs-batch.md?raw";
import reviewDecisionsSolBatch from "./articles/review-decisions-sol-batch.md?raw";
import reviewWonderDecisions from "./articles/review-wonder-decisions.md?raw";
import prepareScaleDownArgonSpeech from "./articles/prepare-scaledown-argon-speech.md?raw";
import reviewMetaPlannerBranches from "./articles/review-meta-planner-branches.md?raw";
import reviewRemoteMcpAuth from "./articles/review-remote-mcp-auth.md?raw";
import subscribeEmailWorkflow from "./articles/subscribe-email-workflow.md?raw";
import subscribeRssWorkflow from "./articles/subscribe-rss-workflow.md?raw";
import startWithAModel from "./articles/start-with-a-model.md?raw";
import submitKnowledgeProposal from "./articles/submit-knowledge-proposal.md?raw";
import understandRagContentContract from "./articles/understand-rag-content-contract.md?raw";

export type HelpCategory = "第一次使用" | "按目标找指南" | "按模块浏览" | "解决问题" | "安全、费用与数据";
export type HelpContentType = "tutorial" | "how-to" | "explanation" | "reference";
export type HelpSectionId = "getting-started" | "goals" | "modules" | "troubleshooting" | "safety";

export interface HelpArticle {
  slug: string;
  title: string;
  summary: string;
  category: HelpCategory;
  contentType: HelpContentType;
  audience: string;
  estimatedMinutes: number;
  keywords: string[];
  relatedRoutes: string[];
  verifiedCommit: string;
  verifiedDate: string;
  content: string;
  nextSlug?: string;
}

export interface HelpIndexItem {
  id: string;
  title: string;
  summary: string;
  to: string;
  keywords: string[];
  badge?: string;
}

export interface HelpSection {
  id: HelpSectionId;
  title: HelpCategory;
  summary: string;
  path: string;
  items: HelpIndexItem[];
}

export interface HelpModuleTopic {
  id: string;
  title: string;
  summary: string;
  outcome: string;
  points: string[];
  productRoute?: string;
  badge?: string;
  keywords: string[];
  verifiedCommit?: string;
  verifiedDate?: string;
}

export interface HelpModule {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  productRoute?: string;
  topics: HelpModuleTopic[];
  homeTopicIds: string[];
}

export type HelpSearchEntry = {
  id: string;
  kind: "article" | "section" | "module" | "topic";
  title: string;
  summary: string;
  keywords: string[];
  to: string;
  category: HelpCategory;
  /** 仅用于全文检索的正文索引，不参与展示。 */
  body?: string;
};

export const verifiedBaseline = { commit: "cc49136c", date: "2026-08-26" };
export const helpCenterCloseoutBaseline = { commit: "b5e0e85e", date: "2026-08-29" };
export const agentWorkflowTutorialBaseline = { commit: "b5e0e85e", date: "2026-08-30" };
export const remoteMcpReviewBaseline = { commit: "821067a7", date: "2026-08-27" };
export const ragDiversityBaseline = { commit: "f0150fb5", date: "2026-08-27" };
export const rssReviewBaseline = { commit: "821067a7", date: "2026-08-27" };
export const ragFormalIntegrityBaseline = { commit: "be056e99", date: "2026-08-28" };
// 验证的是该实现基线与随本 PR 审查的增量，不声称它包含未来的文档提交。
export const ragContentContractBaseline = { commit: "f67f4013", date: "2026-09-08" };
export const skillExperienceBaseline = { commit: "bf486f25", date: "2026-08-27" };
export const emailReviewBaseline = { commit: "afda87ff", date: "2026-08-28" };
export const workflowErrorRoutingBaseline = { commit: "48254740", date: "2026-09-01" };
export const providerMultimodalR8cBaseline = { commit: "ae284fbb", date: "2026-08-31" };
export const modelServingReviewBaseline = { commit: "07cbd6d1", date: "2026-09-03" };
export const openRouterSpecializedReviewBaseline = { commit: "93edc2ae", date: "2026-12-10" };
export const metaPlannerControlFlowBaseline = { commit: "89b72c67", date: "2026-10-06" };
export const metaPlannerVisionBaseline = { commit: "64880801", date: "2026-09-06" };

export const helpContentTypeLabels: Record<HelpContentType, string> = {
  tutorial: "入门教程",
  "how-to": "操作指南",
  explanation: "概念说明",
  reference: "速查参考",
};

export const helpArticles: HelpArticle[] = [
  { slug: "use-rpg-voice-library", title: "创建并使用角色音色", summary: "注册云端固定音色、绑定角色，复用沉浸语音朗读。", category: "按目标找指南", contentType: "how-to", audience: "RPG 玩家与管理员", estimatedMinutes: 5, keywords: ["音色库", "声音克隆", "Qwen", "CosyVoice", "TTS"], relatedRoutes: ["/rpg/plugins", "/settings"], verifiedCommit: "ae67eb25", verifiedDate: "2026-11-14", content: useRpgVoiceLibrary, nextSlug: "listen-rpg-story" },
  { slug: "create-single-character-card", title: "创建单角色卡并开始独立对话", summary: "创建和整理角色，比较封存版本，选择历史位置派生换版分支。", category: "按目标找指南", contentType: "how-to", audience: "单角色卡作者与玩家", estimatedMinutes: 6, keywords: ["RPG", "单角色卡", "角色书", "导入", "开场白", "独立会话", "个人标签", "封存版本", "分支换版"], relatedRoutes: ["/rpg"], verifiedCommit: "e01fbd77", verifiedDate: "2026-11-26", content: createSingleCharacterCard, nextSlug: "use-character-group-chat" },
  { slug: "exchange-character-charx", title: "导入图片角色包并按版本导出", summary: "检查包内图片，选择封存版本，下载角色包或保留导入原件。", category: "按目标找指南", contentType: "how-to", audience: "角色卡作者", estimatedMinutes: 5, keywords: ["CHARX", "图片角色包", "角色肖像", "版本导出"], relatedRoutes: ["/rpg"], verifiedCommit: "f628bed3", verifiedDate: "2026-11-26", content: exchangeCharacterCharx, nextSlug: "replace-character-media" },
  { slug: "replace-character-media", title: "替换角色包中的音视频", summary: "只替换选中的媒体引用，再从两个版本分别导出，核对改动。", category: "按目标找指南", contentType: "how-to", audience: "角色卡作者", estimatedMinutes: 4, keywords: ["CHARX", "替换音频", "替换视频", "媒体引用"], relatedRoutes: ["/rpg"], verifiedCommit: "ca0bb539", verifiedDate: "2026-11-26", content: replaceCharacterMedia, nextSlug: "view-character-media" },
  { slug: "view-character-media", title: "切换角色画面与播放包内媒体", summary: "选择表情和背景，手动播放动画肖像、声音和视频。", category: "按目标找指南", contentType: "how-to", audience: "角色卡作者与玩家", estimatedMinutes: 4, keywords: ["角色表情", "场景背景", "动画肖像", "APNG", "媒体播放"], relatedRoutes: ["/rpg"], verifiedCommit: "6a724da6", verifiedDate: "2026-11-26", content: viewCharacterMedia, nextSlug: "use-character-group-chat" },
  { slug: "edit-character-books", title: "编辑角色书并核对读者", summary: "试跑知识条目，为角色绑定固定书版，整理对话示例并导出 V3 PNG。", category: "按目标找指南", contentType: "how-to", audience: "角色卡与角色书作者", estimatedMinutes: 6, keywords: ["角色书", "读者", "知识条目", "V3 PNG", "正则触发", "对话示例"], relatedRoutes: ["/rpg"], verifiedCommit: "899a7888", verifiedDate: "2026-11-21", content: editCharacterBooks, nextSlug: "create-single-character-card" },
  { slug: "preview-character-book-context", title: "核对角色书展开与回复原文", summary: "在会话分支预览宏与插入位置，对照阅读效果、原始回复和精确重生成。", category: "按目标找指南", contentType: "how-to", audience: "角色卡与角色书作者", estimatedMinutes: 6, keywords: ["日期与选择宏", "会话变量", "条件宏", "插入位置", "显示转换", "精确重生成"], relatedRoutes: ["/rpg"], verifiedCommit: "ff5fd9fd", verifiedDate: "2026-11-22", content: previewCharacterBookContext, nextSlug: "test-character-book-rules" },
  { slug: "test-character-book-rules", title: "试算角色书触发规则", summary: "用蓝灯和白旗试算条目选择，再核对角色回复前后的冷却状态。", category: "按目标找指南", contentType: "how-to", audience: "角色卡与角色书作者", estimatedMinutes: 5, keywords: ["角色书", "一次性", "扫描深度", "周期", "回退链", "持续触发", "冷却", "概率", "互斥组"], relatedRoutes: ["/rpg"], verifiedCommit: "3c98bf8b", verifiedDate: "2026-11-22", content: testCharacterBookRules, nextSlug: "edit-character-books" },
  { slug: "review-character-proposals", title: "审阅角色记忆提案与中止回复", summary: "核对提案来源，采纳私有记忆，找回中止的回复片段。", category: "按目标找指南", contentType: "how-to", audience: "角色卡创作者与玩家", estimatedMinutes: 4, keywords: ["记忆提案", "中止回复", "部分结果", "流式"], relatedRoutes: ["/rpg"], verifiedCommit: "15ea26ca", verifiedDate: "2026-11-21", content: reviewCharacterProposals, nextSlug: "manage-character-memory" },
  { slug: "manage-character-memory", title: "整理角色总结与记忆", summary: "核对消息来源、采纳资料，向归队成员告知剧情。", category: "按目标找指南", contentType: "how-to", audience: "角色卡创作者与玩家", estimatedMinutes: 5, keywords: ["人工记忆", "总结", "消息依据", "群聊"], relatedRoutes: ["/rpg"], verifiedCommit: "95ce9a83", verifiedDate: "2026-11-21", content: manageCharacterMemory, nextSlug: "control-character-context" },
  { slug: "control-character-context", title: "调整角色上下文与本次参数", summary: "查看模型可见内容、裁剪原因、输出预留与分支默认值。", category: "按目标找指南", contentType: "how-to", audience: "角色卡创作者与玩家", estimatedMinutes: 5, keywords: ["上下文", "历史窗口", "本次参数", "长对话", "预算"], relatedRoutes: ["/rpg"], verifiedCommit: "aebda0a1", verifiedDate: "2026-11-14", content: controlCharacterContext, nextSlug: "revise-character-conversations" },
  { slug: "revise-character-conversations", title: "修改角色对话并选择续写分支", summary: "保留原回复，编辑消息、比较候选并从选定位置继续。", category: "按目标找指南", contentType: "how-to", audience: "角色卡创作者与玩家", estimatedMinutes: 5, keywords: ["续写分支", "候选回复", "消息编辑", "重新生成", "原始回复"], relatedRoutes: ["/rpg"], verifiedCommit: "f31bf50b", verifiedDate: "2026-11-14", content: reviseCharacterConversations, nextSlug: "manage-character-conversations" },
  { slug: "manage-character-conversations", title: "管理玩家档案与角色会话", summary: "固定玩家身份，检索、命名和归档单角色或群聊，独立导出文字记录。", category: "按目标找指南", contentType: "how-to", audience: "角色卡创作者与玩家", estimatedMinutes: 5, keywords: ["玩家档案", "角色会话", "归档", "正文检索", "会话导出"], relatedRoutes: ["/rpg"], verifiedCommit: "2a7dfea1", verifiedDate: "2026-11-14", content: manageCharacterConversations, nextSlug: "use-character-group-chat" },
  { slug: "use-character-group-chat", title: "创建角色群聊、安排发言与回看轮次", summary: "安排群聊发言顺序，核对成员报价，启动、停止和回看轮次。", category: "按目标找指南", contentType: "how-to", audience: "本地角色卡创作者与玩家", estimatedMinutes: 6, keywords: ["角色群聊", "单角色卡", "回应者", "群场景", "固定版本", "预算", "恢复", "发言顺序", "旁白", "回看轮次", "整轮报价", "共享预算"], relatedRoutes: ["/rpg"], verifiedCommit: "e01fbd77", verifiedDate: "2026-11-26", content: useCharacterGroupChat, nextSlug: "create-single-character-card" },
  { slug: "review-vision-image-decisions", title: "区分看图、图片编辑与文字决策", summary: "核对新视觉模型、参考图要求和文字决策入口，不提交请求。", category: "按目标找指南", contentType: "how-to", audience: "需要视觉理解、图片编辑或文字决策的用户", estimatedMinutes: 5, keywords: ["Klein", "Krea", "Span", "Moondream", "Nemotron", "决策"], relatedRoutes: ["/models", "/decisions/:modelId", "/chat/:modelId"], verifiedCommit: "ae2493e2", verifiedDate: "2026-10-16", content: reviewVisionImageDecisions, nextSlug: "check-availability-cost-data" },
  { slug: "review-assembly-jev", title: "核对转写与 Jev 决策入口", summary: "检查 Universal-3.6 的格式限制与 Jev 1.14 的文字决策费用，不提交请求。", category: "按目标找指南", contentType: "how-to", audience: "需要转写或结构化决策的用户", estimatedMinutes: 4, keywords: ["AssemblyAI", "Universal", "Jev", "转写", "决策"], relatedRoutes: ["/models", "/decisions/:modelId"], verifiedCommit: "ec79e120", verifiedDate: "2026-10-15", content: reviewAssemblyJev, nextSlug: "check-availability-cost-data" },
  { slug: "prepare-scaledown-argon-speech", title: "准备摘要、字段提取与新语音任务", summary: "准备 ScaleDown 文字输入，核对 Argon 批处理和语音费用边界，不发送请求。", category: "按模块浏览", contentType: "how-to", audience: "需要整理文字或核对新模型入口的用户", estimatedMinutes: 6, keywords: ["ScaleDown", "摘要", "提取", "Argon", "HeyGen", "Drama"], relatedRoutes: ["/models", "/scaledown/:modelId", "/decisions/:modelId", "/chat/:modelId"], verifiedCommit: "2df7efba", verifiedDate: "2026-10-14", content: prepareScaleDownArgonSpeech, nextSlug: "check-availability-cost-data" },
  { slug: "review-wonder-decisions", title: "核对 Wonder 与文字决策入口", summary: "区分多模态对话和专用决策，查看附件门禁与费用。", category: "按目标找指南", contentType: "how-to", audience: "需要问答或任务分类的用户", estimatedMinutes: 5, keywords: ["Wonder", "Drex", "Perplexity", "Latest", "决策"], relatedRoutes: ["/models", "/chat/:modelId", "/decisions/:modelId"], verifiedCommit: "262f7caf", verifiedDate: "2026-10-13", content: reviewWonderDecisions, nextSlug: "check-availability-cost-data" },
  { slug: "review-decisions-sol-batch", title: "核对文字决策与 Sol 批处理", summary: "区分专用决策和异步批处理，核对费用与数据边界。", category: "按目标找指南", contentType: "how-to", audience: "需要决策或离线文本处理的用户", estimatedMinutes: 5, keywords: ["Clef", "Microsoft", "Drex", "Mercury", "Sol", "Batch", "决策"], relatedRoutes: ["/models", "/chat/:modelId", "/decisions/:modelId"], verifiedCommit: "e5a808a6", verifiedDate: "2026-10-11", content: reviewDecisionsSolBatch, nextSlug: "check-availability-cost-data" },
  { slug: "review-elevenlabs-batch", title: "核对语音与批处理入口", summary: "查看 ElevenLabs、决策与 Haiku Batch 的费用、入口和安全边界。", category: "按目标找指南", contentType: "how-to", audience: "需要语音、转写或离线批处理的用户", estimatedMinutes: 5, keywords: ["ElevenLabs", "Scribe", "Haiku", "Batch", "决策", "费用"], relatedRoutes: ["/models", "/chat/:modelId", "/decisions/:modelId"], verifiedCommit: "70a01640", verifiedDate: "2026-10-08", content: reviewElevenlabsBatch, nextSlug: "check-availability-cost-data" },
  { slug: "play-god-card", title: "游玩神临凡尘与使用插件", summary: "自由写下开场，也可以制作天书档案，接着已有故事继续。", category: "按目标找指南", contentType: "how-to", audience: "神临凡尘玩家", estimatedMinutes: 5, keywords: ["RPG", "神临凡尘", "上帝", "天书", "离线", "插件"], relatedRoutes: ["/rpg", "/rpg/god", "/rpg/plugins"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: playGodCard, nextSlug: "play-rpg-cards" },
  { slug: "play-jinyong-card", title: "制作金庸人物帖并开始聊天", summary: "选择江湖、制作人物帖，核对草稿并恢复故事。", category: "按目标找指南", contentType: "how-to", audience: "金庸卡玩家", estimatedMinutes: 5, keywords: ["金庸", "人物帖", "江湖", "命数", "草稿", "状态", "倒计时"], relatedRoutes: ["/rpg", "/rpg/jinyong"], verifiedCommit: "3789ca73", verifiedDate: "2026-11-06", content: playJinyongCard, nextSlug: "use-rpg-rolling-summary" },
  { slug: "play-harry-potter-card", title: "制作霍格沃茨角色并开始聊天", summary: "选择作品、角色与天赋，核对完整档案并保留聊天草稿。", category: "按目标找指南", contentType: "how-to", audience: "哈利波特卡玩家", estimatedMinutes: 5, keywords: ["哈利波特", "霍格沃茨", "霍格沃兹", "魔杖", "天赋", "草稿"], relatedRoutes: ["/rpg", "/rpg/harry-potter"], verifiedCommit: "c9db3034", verifiedDate: "2026-11-13", content: playHarryPotterCard, nextSlug: "play-rpg-cards" },
  { slug: "play-slime-card", title: "史莱姆：选篇章并带入角色档案", summary: "选择开国祭篇，核对原创角色的开局草稿。", category: "按目标找指南", contentType: "how-to", audience: "转生史莱姆 RPG 玩家", estimatedMinutes: 3, keywords: ["史莱姆", "开国祭篇", "原创角色", "此生", "带入聊天"], relatedRoutes: ["/rpg", "/rpg/slime"], verifiedCommit: "a6bd8538", verifiedDate: "2026-11-21", content: playSlimeCard, nextSlug: "play-rpg-cards" },
  { slug: "play-modern-life-card", title: "现代超真实人生：用自建主角和 NPC 开局", summary: "从选择世界、核对两人关系到恢复故事馆存档。", category: "按目标找指南", contentType: "how-to", audience: "现代生活 RPG 玩家", estimatedMinutes: 5, keywords: ["现代超真实人生", "自建 NPC", "现代现实", "开局", "存档"], relatedRoutes: ["/rpg", "/rpg/modern-life"], verifiedCommit: "5dd2df2b", verifiedDate: "2026-11-21", content: playModernLifeCard, nextSlug: "play-rpg-cards" },
  { slug: "play-medieval-card", title: "中世纪：创建角色并接着故事继续", summary: "选择时代、职业和技艺，核对角色草稿并恢复存档。", category: "按目标找指南", contentType: "how-to", audience: "中世纪卡片玩家", estimatedMinutes: 6, keywords: ["中世纪", "铁匠", "时代", "技艺", "命运", "此生", "存档"], relatedRoutes: ["/rpg", "/rpg/medieval"], verifiedCommit: "4627d73d", verifiedDate: "2026-11-13", content: playMedievalCard, nextSlug: "play-rpg-cards" },
  { slug: "play-ai-girls-card", title: "AI 娘：创建主角与开始故事", summary: "浏览八位角色，创建开局档案，控制音乐并带入独立聊天。", category: "按目标找指南", contentType: "how-to", audience: "AI 娘卡片玩家", estimatedMinutes: 4, keywords: ["RPG", "AI 娘", "主角创建", "背景音乐", "档案", "开局"], relatedRoutes: ["/rpg", "/rpg/ai-girls"], verifiedCommit: "f000baf8", verifiedDate: "2026-11-13", content: playAiGirlsCard, nextSlug: "play-rpg-cards" },
  { slug: "play-elderland-card", title: "在艾尔德兰制作角色并开始故事", summary: "浏览西幻地图、预览角色卡，将档案带入聊天并保留存档。", category: "按目标找指南", contentType: "tutorial", audience: "西幻大世界玩家", estimatedMinutes: 5, keywords: ["RPG", "西幻", "艾尔德兰", "地图", "角色", "存档"], relatedRoutes: ["/rpg", "/rpg/elderland"], verifiedCommit: "4627d73d", verifiedDate: "2026-11-13", content: playElderlandCard, nextSlug: "choose-rpg-model" },
  { slug: "play-rpg-cards", title: "从故事馆开始游玩与创作", summary: "自由开局、恢复存档，或在创作工作台写自己的故事。", category: "按目标找指南", contentType: "how-to", audience: "本地卡片创作者和玩家", estimatedMinutes: 6, keywords: ["RPG", "创作工作台", "空白作品", "本地发布", "补遗作品", "无前端卡", "游玩模组", "带入聊天草稿", "旧版会话", "搜索作品", "地球 OL", "行间", "角色", "历史", "Gemini", "斗罗大陆", "魂师觉醒台", "龙族", "卡塞尔", "金庸", "人物帖", "AI 娘", "背景音乐", "主角创建"], relatedRoutes: ["/studio", "/rpg", "/rpg/earth", "/rpg/rpg05", "/rpg/authoring", "/rpg/douluo", "/rpg/dragon-raja", "/rpg/jinyong", "/rpg/blue-fish", "/rpg/ai-girls", "/rpg/harry-potter"], verifiedCommit: "93edc2ae", verifiedDate: "2026-12-03", content: playRpgCards, nextSlug: "branch-rpg-story" },
  { slug: "publish-rpg-work", title: "发布作品到本机故事馆", summary: "保存并发布固定版本，让作品自动显示在故事馆首页。", category: "按目标找指南", contentType: "how-to", audience: "本地 RPG 创作者", estimatedMinutes: 5, keywords: ["RPG", "发布", "故事馆", "作品版本", "封面", "本地作品"], relatedRoutes: ["/rpg", "/rpg/authoring"], verifiedCommit: "45ee30b5", verifiedDate: "2026-11-13", content: publishRpgWork, nextSlug: "play-rpg-cards" },
  { slug: "create-rpg-cg-gallery", title: "为作品添加可解锁插图", summary: "设置特殊 CG、解锁提示与画廊，回顾第一次触发时的剧情。", category: "按目标找指南", contentType: "tutorial", audience: "本地卡片创作者", estimatedMinutes: 8, keywords: ["RPG", "创作", "CG", "特殊CG", "画廊", "解锁", "剧情回顾"], relatedRoutes: ["/rpg", "/rpg-app/authoring"], verifiedCommit: "2d2b59ca", verifiedDate: "2026-11-05", content: createRpgCgGallery, nextSlug: "create-rpg-variable-panel" },
  { slug: "create-rpg-variable-panel", title: "为作品添加变量面板", summary: "编辑初始状态和面板皮肤，让地点、体力与背包随剧情更新。", category: "按目标找指南", contentType: "tutorial", audience: "本地卡片创作者", estimatedMinutes: 10, keywords: ["RPG", "创作", "变量面板", "数据骨架", "状态", "Handlebars", "模板"], relatedRoutes: ["/rpg", "/rpg-app/authoring"], verifiedCommit: "2d2b59ca", verifiedDate: "2026-11-05", content: createRpgVariablePanel, nextSlug: "create-rpg-cg-gallery" },
  { slug: "use-rpg-voice-input", title: "用麦克风填写故事草稿", summary: "设置转写模型和语言，点击麦克风录音，把识别文字追加到草稿。", category: "按目标找指南", contentType: "how-to", audience: "使用共用 RPG 聊天的玩家", estimatedMinutes: 3, keywords: ["RPG", "STT", "语音输入", "转写", "麦克风", "录音"], relatedRoutes: ["/rpg", "/rpg/earth"], verifiedCommit: "a6563a9b", verifiedDate: "2026-11-13", content: useRpgVoiceInput, nextSlug: "listen-rpg-story" },
  { slug: "listen-rpg-story", title: "手动朗读 RPG 回复", summary: "选择音色、编辑正文，生成并保存一段故事语音。", category: "按目标找指南", contentType: "how-to", audience: "使用共用 RPG 聊天的玩家", estimatedMinutes: 4, keywords: ["RPG", "TTS", "朗读", "沉浸语音", "音色", "下载音频"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "ae67eb25", verifiedDate: "2026-11-14", content: listenRpgStory, nextSlug: "play-rpg-cards" },
  { slug: "edit-rpg-reply", title: "修改已保存的 RPG 回复", summary: "编辑正文而不重新生成，并核对历史、总结和记忆的影响。", category: "按目标找指南", contentType: "how-to", audience: "地球 OL、神临凡尘玩家", estimatedMinutes: 4, keywords: ["RPG", "消息工具", "编辑回复", "输出", "导出", "总结"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth", "/rpg/god"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: editRpgReply, nextSlug: "use-rpg-rolling-summary" },
  { slug: "manage-rpg-history", title: "管理 RPG 回复与历史版本", summary: "流式阅读、同会话重写、恢复历史和回收站，以及本地配图。", category: "按目标找指南", contentType: "how-to", audience: "已有 RPG 会话的玩家", estimatedMinutes: 5, keywords: ["RPG", "流式", "重新生成", "历史版本", "回收站", "删除", "配图"], relatedRoutes: ["/rpg", "/rpg/god", "/rpg/douluo"], verifiedCommit: "479cd636", verifiedDate: "2026-11-07", content: manageRpgHistory, nextSlug: "branch-rpg-story" },
  { slug: "branch-rpg-story", title: "从故事中创建另一条路线", summary: "安装分支存档，从正文创建新对话并保留原路线。", category: "按目标找指南", contentType: "how-to", audience: "已完成一轮 RPG 对话的玩家", estimatedMinutes: 5, keywords: ["RPG", "分支", "存档", "插件市场", "安装", "授权", "卸载", "草稿"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: branchRpgStory, nextSlug: "check-availability-cost-data" },
  { slug: "choose-rpg-model", title: "调整 RPG 参数并比较生成结果", summary: "独立设置剧情、摘要与记忆参数，为同一输入生成候选并采用一份。", category: "按目标找指南", contentType: "how-to", audience: "RPG 玩家", estimatedMinutes: 7, keywords: ["RPG", "模型选择", "切换", "插件", "参数", "预设", "对比", "候选", "采用", "恢复"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "7b1f840c", verifiedDate: "2026-11-08", content: chooseRpgModel, nextSlug: "branch-rpg-story" },
  { slug: "use-rpg-memory-palace", title: "为 RPG 建立记忆宫殿", summary: "整理人物和经历，按关键词召回并保留人工修订。", category: "按目标找指南", contentType: "how-to", audience: "希望整理长篇故事的 RPG 玩家", estimatedMinutes: 5, keywords: ["RPG", "记忆宫殿", "世界书", "关键词", "保护", "恢复"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: useRpgMemoryPalace, nextSlug: "use-rpg-rolling-summary" },
  { slug: "use-rpg-rolling-summary", title: "为 RPG 启用自动总结 2.0", summary: "用每轮小结和定期大总结整理剧情，保留原文与人工修订。", category: "按目标找指南", contentType: "how-to", audience: "希望回顾剧情的 RPG 玩家", estimatedMinutes: 5, keywords: ["RPG", "自动总结", "大小总结", "摘要", "记忆", "修订", "后台"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: useRpgRollingSummary, nextSlug: "set-rpg-history-window" },
  { slug: "set-rpg-history-window", title: "设置 RPG 每次携带的历史回合", summary: "按完整回合选择近期历史，保留原文并可随时停用。", category: "按目标找指南", contentType: "how-to", audience: "RPG 玩家", estimatedMinutes: 4, keywords: ["RPG", "历史窗口", "记忆", "回合", "开局资料", "设置恢复"], relatedRoutes: ["/rpg", "/rpg/plugins", "/rpg/earth"], verifiedCommit: "d9f20fe6", verifiedDate: "2026-11-05", content: setRpgHistoryWindow, nextSlug: "choose-rpg-model" },
  {
    slug: "start-with-a-model",
    title: "第一次使用：找到能看图片的模型",
    summary: "筛选支持图片输入和图片识别的模型，并找到聊天页中的图片选择入口。",
    category: "第一次使用",
    contentType: "tutorial",
    audience: "第一次使用模镜、希望让 AI 理解图片的用户",
    estimatedMinutes: 4,
    keywords: ["第一次使用", "图片", "图片识别", "模型", "聊天", "立即面试", "Qwen", "Qwen3.8 Max"],
    relatedRoutes: ["/models", "/chat/qwen%2Fqwen3.8-max-0902"],
    verifiedCommit: "e3ac4555",
    verifiedDate: "2026-10-07",
    content: startWithAModel,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "choose-model-agent-workflow",
    title: "该用模型、Agent，还是 Workflow？",
    summary: "判断是直接使用模型、保存为 Agent，还是用 Workflow 固定多个步骤。",
    category: "按目标找指南",
    contentType: "explanation",
    audience: "知道要完成什么，但不确定该进入哪个模块的用户",
    estimatedMinutes: 3,
    keywords: ["模型", "Agent", "智能体", "Workflow", "工作流", "选择"],
    relatedRoutes: ["/models", "/agents", "/workflow"],
    verifiedCommit: "262f7caf",
    verifiedDate: "2026-10-13",
    content: chooseModelAgentWorkflow,
    nextSlug: "create-repeatable-agent",
  },
  {
    slug: "create-repeatable-agent",
    title: "创建一个可重复使用的 Agent 草稿",
    summary: "创建 Agent，设置模型和角色提示词，保存草稿并完成发布预检。",
    category: "按目标找指南",
    contentType: "tutorial",
    audience: "需要反复使用同一角色、回答要求或工具组合的用户",
    estimatedMinutes: 6,
    keywords: ["Agent", "智能体", "Agent Studio", "重复角色", "角色提示词", "草稿", "发布预检"],
    relatedRoutes: ["/agents/studio", "/agents/studio/:xpertId"],
    verifiedCommit: agentWorkflowTutorialBaseline.commit,
    verifiedDate: agentWorkflowTutorialBaseline.date,
    content: createRepeatableAgent,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "build-first-workflow",
    title: "搭建并保存第一个固定步骤工作流",
    summary: "使用经典工作流的三节点模板，配置中间步骤并保存草稿。",
    category: "按目标找指南",
    contentType: "tutorial",
    audience: "需要按固定顺序重复处理输入并交付结果的用户",
    estimatedMinutes: 6,
    keywords: ["Workflow", "工作流", "经典工作流", "固定步骤", "草稿", "角色提示词", "保存草稿"],
    relatedRoutes: ["/workflow", "/workflow/:workflowId"],
    verifiedCommit: agentWorkflowTutorialBaseline.commit,
    verifiedDate: agentWorkflowTutorialBaseline.date,
    content: buildFirstWorkflow,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "review-meta-planner-branches",
    title: "检查 Meta Planner 分支候选并准备路径评测",
    summary: "核对语义分支和终点，预览并应用受控修改，再为候选准备路径评测用例。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "需要审核 Meta Planner 分支候选并准备路径回归评测的用户",
    estimatedMinutes: 6,
    keywords: ["Meta Planner", "分支", "控制流", "路径评测", "workflow_path_match", "Proposal", "候选"],
    relatedRoutes: ["/agents/meta-agent", "/agents/evaluations"],
    verifiedCommit: metaPlannerControlFlowBaseline.commit,
    verifiedDate: metaPlannerControlFlowBaseline.date,
    content: reviewMetaPlannerBranches,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "prepare-vision-evaluation",
    title: "为图片或扫描 PDF 准备视觉评测",
    summary: "关联逐例附件，检查视觉节点、页数与内容锚点，并发布固定评测集版本。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "需要验证 Agent 是否真正读取图片或扫描文档的用户",
    estimatedMinutes: 8,
    keywords: ["视觉评测", "附件", "扫描 PDF", "图片", "Managed Binding", "workflow_vision_match"],
    relatedRoutes: ["/agents/evaluations", "/agents/meta-agent"],
    verifiedCommit: metaPlannerVisionBaseline.commit,
    verifiedDate: metaPlannerVisionBaseline.date,
    content: prepareVisionEvaluation,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "promote-run-to-skill",
    title: "把成功运行沉淀为 Skill",
    summary: "确认脱敏素材、分析可复用经验，并打开已预填的 Skill Creator。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "刚完成 Workflow 或私有 Xpert Chat，希望复用成功做法的用户",
    estimatedMinutes: 6,
    keywords: ["Skill", "Creator", "运行经验", "Workflow", "Xpert Chat", "沉淀"],
    relatedRoutes: ["/workflow", "/agents/xpert/:xpertId/chat", "/skills/create"],
    verifiedCommit: skillExperienceBaseline.commit,
    verifiedDate: skillExperienceBaseline.date,
    content: promoteRunToSkill,
  },
  {
    slug: "submit-knowledge-proposal",
    title: "从工作流提交待审知识",
    summary: "把确定性文本送入 Knowledge Inbox，并保持人工审批与活动版本隔离。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "需要让公告、规范或整理结果进入知识审核流程的工作流用户",
    estimatedMinutes: 5,
    keywords: ["工作流", "知识写入提议", "Knowledge Inbox", "知识库", "审批", "去重"],
    relatedRoutes: ["/workflow/classic", "/rag"],
    verifiedCommit: verifiedBaseline.commit,
    verifiedDate: verifiedBaseline.date,
    content: submitKnowledgeProposal,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "subscribe-rss-workflow",
    title: "用 RSS 或 Atom 自动启动工作流",
    summary: "检查公网订阅源，理解首次无回放基线，再发布只处理后续新条目的工作流。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "需要持续处理公告、博客或状态更新的工作流用户",
    estimatedMinutes: 5,
    keywords: ["工作流", "RSS", "Atom", "订阅", "Feed", "无回放", "定时检查"],
    relatedRoutes: ["/workflow/classic"],
    verifiedCommit: rssReviewBaseline.commit,
    verifiedDate: rssReviewBaseline.date,
    content: subscribeRssWorkflow,
    nextSlug: "submit-knowledge-proposal",
  },
  {
    slug: "subscribe-email-workflow",
    title: "用只读邮件入口自动启动工作流",
    summary: "配置加密邮箱凭据，理解首次无回放基线，并只处理 INBOX 后续新邮件。",
    category: "按目标找指南",
    contentType: "how-to",
    audience: "需要持续处理公告、通知或需求来信的工作流用户",
    estimatedMinutes: 6,
    keywords: ["工作流", "邮件", "IMAP", "IMAPS", "INBOX", "应用密码", "无回放"],
    relatedRoutes: ["/workflow"],
    verifiedCommit: emailReviewBaseline.commit,
    verifiedDate: emailReviewBaseline.date,
    content: subscribeEmailWorkflow,
    nextSlug: "subscribe-rss-workflow",
  },
  {
    slug: "handle-workflow-node-failure",
    title: "用受限重试与错误分支处理只读节点失败",
    summary: "只对合格的临时只读故障进行有界重试，耗尽后再安全终止或进入错误分支。",
    category: "解决问题",
    contentType: "how-to",
    audience: "需要为只读 HTTP、数据表查询或本地知识检索配置临时故障恢复与降级路径的工作流用户",
    estimatedMinutes: 8,
    keywords: ["工作流", "受限重试", "自动重试", "等待重试", "错误分支", "已处理失败", "HTTP", "503", "429", "数据表查询", "知识检索", "安全回执"],
    relatedRoutes: ["/workflow", "/runtime"],
    verifiedCommit: workflowErrorRoutingBaseline.commit,
    verifiedDate: workflowErrorRoutingBaseline.date,
    content: handleWorkflowNodeFailure,
    nextSlug: "recover-unavailable-feature",
  },
  {
    slug: "recover-workflow-run",
    title: "跟踪或取消原工作流运行",
    summary: "分清等待、恢复与重跑，在断线或重启后核对原任务，不重复派发。",
    category: "解决问题",
    contentType: "how-to",
    audience: "遇到工作流等待、断线或服务重启的用户",
    estimatedMinutes: 5,
    keywords: ["工作流", "继续跟踪", "取消原运行", "等待恢复", "重启", "重复执行", "最近运行"],
    relatedRoutes: ["/workflow", "/runtime"],
    verifiedCommit: "ba2e5022",
    verifiedDate: "2026-10-20",
    content: recoverWorkflowRun,
    nextSlug: "handle-workflow-node-failure",
  },
  {
    slug: "modules-and-terms",
    title: "先认识模镜：各入口怎样配合",
    summary: "分清直接完成任务、保存角色、固定流程、连接资料和排查问题分别从哪里开始。",
    category: "按模块浏览",
    contentType: "reference",
    audience: "第一次浏览模镜，或不确定各入口如何配合的用户",
    estimatedMinutes: 5,
    keywords: ["模镜", "整体结构", "模块", "术语", "入口", "状态", "资源", "工作台", "运维"],
    relatedRoutes: ["/models", "/agents", "/workflow", "/rag", "/mcps", "/skills", "/runtime", "/settings"],
    verifiedCommit: "eeb5bbd2",
    verifiedDate: "2026-09-17",
    content: modulesAndTerms,
    nextSlug: "understand-rag-content-contract",
  },
  {
    slug: "understand-rag-content-contract",
    title: "理解 RAG 内容合同与估算 Token",
    summary: "区分已有索引查询与新候选构建，并理解历史只读版本的回滚边界。",
    category: "按模块浏览",
    contentType: "explanation",
    audience: "创建或审核 RAG 流水线与候选版本的用户",
    estimatedMinutes: 4,
    keywords: ["RAG", "内容合同", "估算 Token", "分块", "解析", "PDF", "OCR", "XLSX", "降级", "vector", "全文", "历史只读", "回滚", "激活", "晋级"],
    relatedRoutes: ["/rag", "/rag/:kbId/pipeline"],
    verifiedCommit: ragContentContractBaseline.commit,
    verifiedDate: ragContentContractBaseline.date,
    content: understandRagContentContract,
    nextSlug: "recover-unavailable-feature",
  },
  {
    slug: "recover-unavailable-feature",
    title: "功能暂不可用时怎么办",
    summary: "看懂“交互待适配”“开关未开启”等状态，并找到安全可用的替代入口。",
    category: "解决问题",
    contentType: "how-to",
    audience: "遇到按钮不可用、能力未开放或需要配置提示的用户",
    estimatedMinutes: 4,
    keywords: ["不可用", "未开放", "需要配置", "待适配", "开关未开启", "恢复", "可信来源", "provider_call_context_origin_missing", "替代入口", "语音转写", "语音合成", "实际模型证据", "只读刷新模型证据"],
    relatedRoutes: ["/models", "/settings", "/chat/:modelId?operation=transcribe", "/chat/:modelId?operation=synthesize_speech"],
    verifiedCommit: providerMultimodalR8cBaseline.commit,
    verifiedDate: providerMultimodalR8cBaseline.date,
    content: recoverUnavailableFeature,
    nextSlug: "review-provider-qualification",
  },
  {
    slug: "review-provider-qualification",
    title: "核对 Provider 认证资格与到期状态",
    summary: "找到资格提示，分辨历史期限未知、已过期和按时续期后的有效资格。",
    category: "解决问题",
    contentType: "how-to",
    audience: "已获得本地 Provider 管理权限的管理员",
    estimatedMinutes: 4,
    keywords: ["Provider", "资格提示", "认证", "到期", "续期", "历史期限未知", "失败关闭"],
    relatedRoutes: ["/settings?section=providers", "/settings?section=routing"],
    verifiedCommit: "114461d3",
    verifiedDate: "2026-10-08",
    content: reviewProviderQualification,
    nextSlug: "check-managed-catalog",
  },
  {
    slug: "check-managed-catalog",
    title: "分清模型目录在线与实际可调用",
    summary: "区分目录在线、认证证据与入口准入，不用真实请求试探配置。",
    category: "解决问题",
    contentType: "how-to",
    audience: "已获得本地 Provider 管理权限的管理员",
    estimatedMinutes: 4,
    keywords: ["Provider", "Catalog", "目录在线", "可调用", "入口绑定", "contract_verified", "manual_required"],
    relatedRoutes: ["/settings?section=providers", "/settings?section=routing"],
    verifiedCommit: "e5a808a6",
    verifiedDate: "2026-10-09",
    content: checkManagedCatalog,
    nextSlug: "review-remote-mcp-auth",
  },
  {
    slug: "review-remote-mcp-auth",
    title: "连接、复核并安全使用认证型远程 MCP",
    summary: "核对固定 Origin，完成受控认证与复核，显式激活后逐次审批调用，并在凭据变化或撤销时确认立即断开。",
    category: "安全、费用与数据",
    contentType: "how-to",
    audience: "在本地单主体部署中配置和审核远程 MCP 的运维者",
    estimatedMinutes: 10,
    keywords: ["MCP", "远程 MCP", "Token", "OAuth", "Review Factory", "契约", "Runtime", "逐次审批", "撤销", "Origin", "Scope"],
    relatedRoutes: ["/mcps", "/mcps?view=hub"],
    verifiedCommit: remoteMcpReviewBaseline.commit,
    verifiedDate: remoteMcpReviewBaseline.date,
    content: reviewRemoteMcpAuth,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "review-specialized-models",
    title: "核对新增对话、路由与专用模型",
    summary: "在发送前核对新对话、图片、语音与决策模型的入口，以及图片批处理和计费提示。",
    category: "安全、费用与数据",
    contentType: "how-to",
    audience: "准备试用本轮新增模型的用户",
    estimatedMinutes: 6,
    keywords: ["Ling 3.1", "Switchyard", "Flux TTS", "Seedream", "FLUX.3", "D1", "MAI Voice", "Nano Banana 3", "Recraft V2", "图片批处理", "图片生成", "语音合成", "费用", "待适配"],
    relatedRoutes: ["/models", "/chat/bytedance-seed%2Fseedream-5-0-flash", "/chat/liquid%2Fd1"],
    verifiedCommit: openRouterSpecializedReviewBaseline.commit,
    verifiedDate: openRouterSpecializedReviewBaseline.date,
    content: reviewSpecializedModels,
    nextSlug: "check-availability-cost-data",
  },
  {
    slug: "check-availability-cost-data",
    title: "操作前检查可用性、费用与数据影响",
    summary: "发送、上传或启用工具前，检查是否可用、哪里可能收费，以及资料能否发送。",
    category: "安全、费用与数据",
    contentType: "explanation",
    audience: "希望避免误操作、意外费用或不必要数据发送的用户",
    estimatedMinutes: 4,
    keywords: ["费用", "价格", "数据", "文件", "上传", "发送", "安全", "权限", "外发", "批处理", "Gemini", "Muse", "Contributor"],
    relatedRoutes: ["/models", "/settings"],
    verifiedCommit: modelServingReviewBaseline.commit,
    verifiedDate: modelServingReviewBaseline.date,
    content: checkAvailabilityCostData,
    nextSlug: "start-with-a-model",
  },
];

export const helpModules: HelpModule[] = [
  {
    id: "models",
    title: "模型",
    summary: "查找适合当前任务的模型，确认输入、状态和价格后进入对应工作区。",
    keywords: ["模型", "模型市场", "筛选", "比较", "聊天", "图片", "视频", "语音"],
    productRoute: "/models",
    homeTopicIds: ["filter-and-compare", "image-understanding"],
    topics: [
      { id: "filter-and-compare", title: "查找、筛选与比较", summary: "按输入形式和任务能力缩小范围，再比较状态与价格。", outcome: "从模型市场找出当前任务真正可用的候选模型。", points: ["输入形式和任务能力是两组不同条件", "模型卡片会显示可完成任务、可接收输入和价格", "比较结果仍需结合状态与本次任务判断"], productRoute: "/models", keywords: ["搜索", "筛选", "比较", "状态", "价格"] },
      { id: "smart-router", title: "智能路由", summary: "让系统按任务、预算和已验证能力选择模型。", outcome: "在不固定供应商时使用 ModelMirror Router 进入任务。", points: ["路由会参考本轮任务、预算和已验证能力", "路由结果不代表所有候选都已配置", "进入工作区后仍需在发送前检查费用和数据"], productRoute: "/models", keywords: ["智能路由", "Router", "预算", "自动选择"] },
      { id: "text-and-files", title: "文本与文件", summary: "查找支持文字提问或文件输入的模型。", outcome: "为普通问答、长文档阅读或文件分析找到合适入口。", points: ["模型市场可按“文本”或“文件”输入筛选", "文件可见不等于所有格式都支持", "添加文件前先确认资料是否允许发送"], productRoute: "/models", keywords: ["文本", "文件", "文档", "输入"] },
      { id: "image-understanding", title: "图片理解", summary: "同时确认“图片”输入和“图片识别”任务。", outcome: "找到能接收图片并分析内容的模型。", points: ["“图片”表示输入形式", "“图片识别”表示模型要完成的任务", "进入聊天后从加号菜单确认图片入口"], productRoute: "/models", keywords: ["图片", "图片识别", "看图", "视觉"] },
      { id: "image-generation", title: "图片生成与编辑", summary: "查找能够生成新图或编辑图片的模型。", outcome: "进入与图片生成任务匹配的工作区。", points: ["图片理解和图片生成是两类任务", "编辑图片时还要确认是否支持图片输入", "生成前检查计费和输出使用限制"], productRoute: "/models", keywords: ["图片生成", "图片编辑", "生成图片"] },
      { id: "video", title: "视频分析与生成", summary: "按视频输入或视频生成任务选择模型。", outcome: "区分分析已有视频和生成新视频两种入口。", points: ["视频输入用于分析已有内容", "视频生成使用独立任务能力", "时长、格式和费用以当前工作区提示为准"], productRoute: "/models", keywords: ["视频", "视频分析", "视频生成"] },
      { id: "realtime-voice", title: "实时语音", summary: "查找支持实时语音交互的模型。", outcome: "判断当前模型和环境是否具备实时语音入口。", points: ["模型市场提供“实时语音”任务筛选", "浏览器权限和服务连接会影响可用性", "开始前确认麦克风与费用提示"], productRoute: "/models", keywords: ["实时语音", "语音对话", "麦克风"] },
      { id: "transcription", title: "语音转写", summary: "把音频内容转换为文字。", outcome: "找到支持语音转写的模型和输入方式。", points: ["按“语音转写”任务筛选", "再确认模型是否接收音频输入", "上传音频前确认内容授权"], productRoute: "/models", keywords: ["语音转写", "音频转文字", "STT"] },
      { id: "speech-synthesis", title: "语音合成", summary: "把文字内容转换为语音。", outcome: "找到支持语音合成的模型和输出工作区。", points: ["语音合成与语音转写方向相反", "按“语音合成”任务筛选", "生成前检查声音、格式和费用提示"], productRoute: "/models", keywords: ["语音合成", "文字转语音", "TTS"] },
      { id: "music-generation", title: "音乐生成", summary: "查找能够生成音乐内容的模型。", outcome: "进入音乐生成任务对应的工作区。", points: ["按“音乐生成”任务筛选", "模型可用状态和交互适配需要分别确认", "生成前检查费用与输出使用限制"], productRoute: "/models", keywords: ["音乐生成", "音乐", "音频生成"] },
      { id: "start-chatting", title: "进入聊天与添加内容", summary: "核对模型名称，并从加号菜单查看可以添加的内容。", outcome: "进入正确模型的工作区，并在发送前找到图片或文件入口。", points: ["页面标题应显示所选模型", "加号菜单只显示当前工作区支持的内容类型", "选择文件不等于已经发送请求"], productRoute: "/models", keywords: ["聊天", "加号", "图片", "文件", "发送前"] },
    ],
  },
  {
    id: "agents",
    title: "Agent",
    summary: "寻找现成专家，或创建、评测和运行可重复使用的智能体。",
    keywords: ["Agent", "智能体", "角色", "工作流生成器", "自动化", "长期任务", "评测", "专家团", "Data X"],
    productRoute: "/agents",
    homeTopicIds: ["agent-studio", "workflow-generator"],
    topics: [
      { id: "agent-market", title: "寻找现成 Agent", summary: "按部门、专长和任务场景查找可用专家。", outcome: "从 Agent 人才市场找到适合当前任务的角色。", points: ["可按部门和关键词缩小范围", "先查看角色说明和能力标签", "进入对话前仍要选择并确认模型"], productRoute: "/agents", keywords: ["人才市场", "专家", "部门", "搜索"] },
      { id: "agent-studio", title: "Agent Studio", summary: "创建和管理自己的 Agent。", outcome: "进入正确的 Agent 管理入口。", points: ["在“我的智能体”中查看草稿、已发布和已归档项目", "创建时可配置模型、Toolset、知识和 Handoff", "发布前检查工具、知识和权限"], productRoute: "/agents/studio", keywords: ["Agent Studio", "我的智能体", "创建", "管理"] },
      { id: "workflow-generator", title: "AI 工作流生成器", summary: "用自然语言目标生成可检查的 Agent 或工作流草稿。", outcome: "把目标转换成可继续检查和编辑的候选草稿。", points: ["先说明目标、输入和期望结果", "分支候选会显示语义路径和终点证据", "生成结果是提案，不会自动发布", "批准后仍要在对应工作台继续检查"], productRoute: "/agents/meta-agent", badge: "Beta", keywords: ["AI工作流生成器", "元智能体", "草稿", "分支", "路径评测"] },
      { id: "automations", title: "自动化任务", summary: "按单次、间隔或 Cron 运行已发布 Agent。", outcome: "为固定版本 Agent 安排可追踪的定时任务。", points: ["先准备已发布的 Agent 版本", "可设置预算、重试和死信处理", "自动运行可能产生模型或工具费用"], productRoute: "/agents/automations", badge: "Beta", keywords: ["自动化", "定时", "Cron", "重试"] },
      { id: "goals", title: "长期 Goal", summary: "审核可暂停、可恢复的长期任务计划。", outcome: "查看依赖计划，并在失败时恢复或改派步骤。", points: ["计划需要用户审核后再执行", "可查看依赖、执行结果和恢复操作", "长期任务可能调用多个 Agent 和工具"], productRoute: "/agents/goals", badge: "Beta", keywords: ["长期任务", "Goal", "计划", "恢复"] },
      { id: "evaluations", title: "Agent 评测", summary: "用固定数据集比较候选、草稿或已发布版本。", outcome: "查看质量、成本和错误报告，而不改变当前 Agent。", points: ["评测使用固定目标和执行快照", "运行报告不会自动修改草稿或发布状态", "真实模型评测可能产生费用"], productRoute: "/agents/evaluations", keywords: ["评测", "基准", "数据集", "运行报告"] },
      { id: "evolution", title: "Agent 受控优化", summary: "在固定边界内优化 Prompt 或工作流结构。", outcome: "生成待审批的优化提案，而不是直接改动 Agent。", points: ["先固定草稿、能力快照和数据集", "质量、成本和安全门禁通过后只生成 Proposal", "采用前仍需人工审批"], productRoute: "/agents/evolution", keywords: ["受控优化", "进化", "Prompt", "工作流结构", "Proposal"] },
      { id: "datax", title: "Data X 数据分析", summary: "导入数据快照，建立语义模型和版本化指标。", outcome: "在本地项目中完成受限分析，并把已审核指标提供给 Agent。", points: ["支持 CSV、XLSX 和 Parquet", "项目之间的数据和语义模型相互隔离", "指标提案需要审核后发布"], productRoute: "/datax", keywords: ["Data X", "数据分析", "指标", "CSV", "Excel"] },
      { id: "expert-team", title: "专家团", summary: "使用模型融合、自动路由或 AI Team 处理多角色任务。", outcome: "根据任务选择合适的多角色协作方式。", points: ["Fusion 可并行调用 2–5 个模型并综合结果", "自动路由根据任务选择合适专家", "AI Team 支持接力或辩论，关键结果仍需人工确认"], productRoute: "/expert-team", keywords: ["专家团", "Fusion", "自动路由", "AI Team", "多角色"] },
    ],
  },
  {
    id: "mcps",
    title: "MCP",
    summary: "发现并连接外部工具，查看已注册能力，或发布供 Agent 使用的 Toolset。",
    keywords: ["MCP", "工具", "连接", "服务", "Hub", "Toolset"],
    productRoute: "/mcps",
    homeTopicIds: ["tool-shelf", "connected-registry"],
    topics: [
      { id: "tool-shelf", title: "工具货架", summary: "按用途、分类和适配状态查找目录中的 MCP 工具。", outcome: "找到与任务有关的工具，并看懂它当前是否已适配。", points: ["工具货架是目录，不代表工具已经连接", "先按任务筛选，再查看适配状态", "需要凭据的工具由有权限的人配置"], productRoute: "/mcps", keywords: ["工具货架", "浏览", "目录", "筛选"] },
      { id: "connected-registry", title: "已连接注册表", summary: "查看当前连接后已经注册的工具。", outcome: "确认 MCP 服务是否已经向平台提供可见工具。", points: ["这里显示连接后注册的工具，不是完整目录", "没有记录时先回到工具货架连接服务", "运行状态也可在 Runtime 中查看"], productRoute: "/mcps?view=registry", keywords: ["已连接注册表", "已注册工具", "连接"] },
      { id: "mcp-hub", title: "MCP Hub", summary: "从官方 Registry 受控发现远程 MCP 服务。", outcome: "了解远程候选、复核和连接边界。", points: ["Registry 收录不等于安全认证", "功能默认关闭时，同步和远程试连不可用", "OAuth 工具只有在契约、当前 Token 版本和 Schema 匹配时才能进入 Runtime，且每次调用都要审批"], productRoute: "/mcps?view=hub", badge: "受限", keywords: ["MCP Hub", "Registry", "远程", "OAuth"] },
      { id: "toolsets", title: "Toolset Runtime", summary: "连接 MCP，或导入 OpenAPI、OData 并发布固定版本。", outcome: "把经过配置和测试的工具集发布给 Agent 绑定。", points: ["Toolset 与 MCP 目录承担不同职责", "凭据只通过加密引用保存", "测试和发布前要检查工具权限与审批要求"], productRoute: "/toolsets", badge: "管理", keywords: ["Toolset", "OpenAPI", "OData", "发布", "凭据"] },
    ],
  },
  {
    id: "skills",
    title: "Skill",
    summary: "查找、安装、创建和管理可重复使用的 Skill 与 SkillSet。",
    keywords: ["Skill", "技能", "SkillSet", "Creator", "导入", "草稿", "提案", "重排"],
    productRoute: "/skills",
    homeTopicIds: ["creator", "local-import"],
    topics: [
      { id: "market", title: "Skill 市场", summary: "按分类、安装状态和资源类型查找 Skill。", outcome: "找到可复用的做法，并先查看来源与信任状态。", points: ["Skill 保存可重复使用的做法和约束", "SkillSet 是一组相关 Skill", "信任策略阻断时不要绕过安装"], productRoute: "/skills", keywords: ["市场", "浏览", "SkillSet", "信任策略"] },
      { id: "installed", title: "已安装 Skill", summary: "查看当前版本、历史版本和恢复点。", outcome: "确认哪些 Skill 已安装，并管理之后运行使用的版本。", points: ["替换会保留不可变版本", "卸载会保留恢复点", "切换版本只影响之后启动的运行"], productRoute: "/skills?tab=installed", keywords: ["已安装", "版本", "恢复", "卸载"] },
      { id: "creator", title: "Skill Creator", summary: "用一句需求开始，或从成功运行继续制作 Skill。", outcome: "进入创建入口，并知道分析、生成与安装是三个独立决定。", points: ["成功运行可先确认脱敏素材，再打开已预填 Creator", "没有配置模型时仍可补全手工提纲", "进入 Creator 后仍要完成触发验证、评测和独立安装确认"], productRoute: "/skills/create", keywords: ["Creator", "创建", "运行经验", "沉淀", "安装"] },
      { id: "local-import", title: "本地导入", summary: "选择 ZIP 或文件夹，在安装前完成本地扫描。", outcome: "先检查来源、脚本和敏感信息，再决定是否安装。", points: ["导入过程不会执行脚本", "页面会检查路径、密钥和脚本风险", "只导入你有权使用并信任的内容"], productRoute: "/skills/import", keywords: ["本地", "导入", "ZIP", "文件夹", "扫描"] },
      { id: "drafts", title: "工作区草稿", summary: "查看已批准但尚未安装的 Skill 草稿。", outcome: "把提案批准和实际安装作为两个独立决定处理。", points: ["批准提案只生成草稿", "草稿可以继续检查", "安装始终需要显式操作"], productRoute: "/skills?tab=drafts", keywords: ["工作区草稿", "草稿", "安装"] },
      { id: "proposals", title: "待审提案", summary: "审核 Agent 提交的版本化 Skill 提案。", outcome: "决定是否把提案转为草稿，而不自动安装。", points: ["提案需要人工审核", "批准后不会自动安装 Skill", "同时不会自动发布 Agent 或 Prompt"], productRoute: "/skills?tab=proposals", keywords: ["待审提案", "自编写提案", "审核"] },
      { id: "rerank", title: "语义重排治理", summary: "检查固定金标、显式反馈和 Router 影子统计。", outcome: "在管理端评测或回退语义排序，不改变 Skill 权限。", points: ["治理 Store 不可用时相关操作会停止", "晋级不会授予安装或运行权限", "评测、晋级和回退都需要单独确认"], productRoute: "/skills/rerank", badge: "管理", keywords: ["语义重排", "重排治理", "Router", "反馈", "评测"] },
    ],
  },
  {
    id: "prompts",
    title: "提示词",
    summary: "使用现成模板，管理可发布命令，或组合声明式 Plugin 资源包。",
    keywords: ["提示词", "Prompt", "模板", "命令", "Plugin"],
    productRoute: "/prompts",
    homeTopicIds: ["templates", "prompt-command"],
    topics: [
      { id: "templates", title: "模板库", summary: "按分类找到接近当前任务的提示词模板。", outcome: "把模板填入对话草稿，再按当前任务修改。", points: ["模板只填入对话草稿，不会自动发送", "先确认模板需要哪些输入", "使用前选择目标模型"], productRoute: "/prompts", keywords: ["模板库", "分类", "对话草稿"] },
      { id: "prompt-command", title: "Prompt Command", summary: "管理需要版本、校验、发布和评测的提示词命令。", outcome: "区分一次使用的模板和需要长期维护的命令。", points: ["需要长期维护时再使用 Prompt Command", "发布前完成校验和评测", "不要写入未获授权的敏感资料"], productRoute: "/prompts?view=commands", keywords: ["Prompt Command", "版本", "发布", "评测"] },
      { id: "plugins", title: "Plugin 资源包", summary: "把 Prompt、Skill、固定 Toolset 和中间件预设组合在一起。", outcome: "导入和管理不加载服务端动态代码的声明式资源包。", points: ["Plugin 是本地声明式资源包", "导入后先作为草稿检查", "资源绑定和发布仍受各自权限与版本规则约束"], productRoute: "/plugins", badge: "管理", keywords: ["Plugin", "资源包", "Prompt", "Skill", "Toolset"] },
    ],
  },
  {
    id: "runtime",
    title: "运维",
    summary: "集中查看运行记录、客户端宿主和运行资源；管理操作回到对应模块完成。",
    keywords: ["运维", "Runtime", "运行记录", "客户端宿主", "运行资源", "诊断"],
    productRoute: "/runtime",
    homeTopicIds: ["run-records", "runtime-resources"],
    topics: [
      { id: "run-records", title: "运行记录", summary: "按类型和状态查找运行中或失败的任务。", outcome: "找到需要进一步检查的工作流、聊天或 Agent 运行。", points: ["可按工作流、Agent、聊天和长期目标筛选", "可按等待中、运行中、已完成、失败和已取消筛选", "Runtime 只做诊断，管理操作回到对应模块完成"], productRoute: "/runtime", keywords: ["运行记录", "失败", "筛选", "工作流", "聊天", "Agent"] },
      { id: "client-hosts", title: "客户端宿主", summary: "查看 Chrome 或 Office 是否已配对。", outcome: "在需要客户端工具前确认宿主连接状态。", points: ["配对码是一次性的", "Token 只保存在客户端", "宿主未配对时先在 Runtime 发起配对"], productRoute: "/runtime", keywords: ["客户端宿主", "Chrome", "Office", "配对"] },
      { id: "runtime-resources", title: "运行资源", summary: "切换查看 MCP 连接、工具、Skill 和环境依赖。", outcome: "在一个面板中找到未连接、异常或未就绪的资源。", points: ["MCP 连接可按活跃、异常、已关闭和未知筛选", "工具和 Skill 显示当前运行侧可见状态", "环境依赖只显示是否就绪，不展示密钥"], productRoute: "/runtime", keywords: ["运行资源", "MCP", "工具", "Skill", "环境依赖"] },
    ],
  },
  {
    id: "workspace",
    title: "工作台与设置",
    summary: "编排流程、管理资料和本地数据，处理代码任务或系统连接。",
    keywords: ["工作台", "工作流", "RAG", "数据表", "Coding", "设置"],
    homeTopicIds: ["rag", "coding"],
    topics: [
      { id: "workflow", title: "经典工作流", summary: "在稳定画布中编排并试运行多步骤任务。", outcome: "把固定顺序、条件分支和资源调用组织成可重复流程。", points: ["经典画布是当前稳定工作流入口", "草稿可本地保存并通过后端试运行", "需要把确定性文本交给知识管理员时，可使用“知识写入提议”进入 Knowledge Inbox"], productRoute: "/workflow", keywords: ["工作流", "经典画布", "流程", "分支", "知识写入提议", "Knowledge Inbox"] },
      { id: "rag", title: "RAG 知识库", summary: "创建资料库、上传文档，并查看已有资料的检索与引用。", outcome: "区分上传资料、构建诊断候选和使用已有索引。", points: ["RAG 可以理解为先从指定资料中查找内容，再让模型回答", "第一次进入时，先选择“新建知识库”并填写名称", "上传前确认资料允许使用，且不包含密钥或未获授权的隐私信息", "文档上传只保存来源；还需保存流水线草稿并显式执行候选，当前新候选仅供诊断，不能用于活动回答", "新建草稿默认使用模型无关的估算 Token 预算，标题加入索引和上下文后也计入预算", "可按页面能力构建 vector、fulltext 或 hybrid 诊断候选；解析合同完成前不能首次激活或晋级", "旧字符或不完整内容合同保持历史只读；只有曾激活版本可回滚，不能首次激活或晋级", "需要核对答案时，查看页面是否给出引用；没有引用时不要猜测答案来自哪份资料"], productRoute: "/rag", keywords: ["RAG", "知识库", "资料", "文档", "引用", "上传", "估算 Token", "内容合同", "历史只读", "回滚"], verifiedCommit: ragContentContractBaseline.commit, verifiedDate: ragContentContractBaseline.date },
      { id: "data-tables", title: "本地数据表", summary: "为私有工作流维护有固定字段的业务记录。", outcome: "创建数据表、发布 Schema，并管理本地记录。", points: ["数据表用于类型化业务记录", "Schema 以不可变版本发布", "字段和记录操作属于数据表内部条目，本轮不展开"], productRoute: "/data-tables", keywords: ["数据表", "Schema", "业务记录", "数据库"] },
      { id: "coding", title: "Coding", summary: "在只读实验工作台中查看项目并询问代码问题。", outcome: "理解当前入口的只读边界和启用状态。", points: ["当前页面说明只能读取项目并回答问题", "不能修改文件或运行命令", "页面显示“代码助手暂时不可用”时，应等待管理员启用"], productRoute: "/coding", keywords: ["Coding", "代码", "只读实验", "暂时不可用"] },
      { id: "settings", title: "系统设置", summary: "由授权人员管理 Provider、路由实验和其他服务连接。", outcome: "知道哪些设置需要交给有配置权限的人处理。", points: ["未配置时页面会明确提示", "Provider 管理和其他集成分区显示", "设置变更可能影响其他用户或产生外部费用"], productRoute: "/settings", badge: "管理员", keywords: ["设置", "Provider", "连接", "权限", "路由实验"] },
    ],
  },
  {
    id: "experimental",
    title: "实验功能",
    summary: "单独查看仍在试验阶段、入口或行为可能变化的工作台。",
    keywords: ["实验", "Workflow Native", "Science", "矩阵绿洲", "Beta"],
    homeTopicIds: ["science", "matrix-oasis"],
    topics: [
      { id: "rpg", verifiedCommit: "bac37a6e", verifiedDate: "2026-09-19", title: "RPG 角色与世界", summary: "从 Studio 的 RPG 入口选择地球 OL 或行间卡片。", outcome: "创建角色、发起正式模型调用，并恢复已保存的原文。", points: ["进入 Studio → RPG，再选择卡片；地球 OL 已获卡片验收，行间仍是半成品", "填写角色并创建会话，首次点击发送才会调用服务端配置的 Gemini 3.8 Flash", "地球 OL 可在剩余额度内主动连续发送；失败、取消和未知结果保留派发记录，不会自动重试", "刷新或进入历史只读取记录，不会重放请求；可查看保存原文，外部图片不会自动加载", "可选安装分支存档，逐会话授权后从正文创建分支；重装不恢复授权，所有路线共用原额度", "模型配置和提示词已随服务封装，密钥只在服务端；地球 OL 的世界书候选仍默认关闭"], productRoute: "/rpg", badge: "实验", keywords: ["RPG", "地球 OL", "行间", "角色", "Gemini", "原文", "历史"] },
      { id: "workflow-native", title: "Workflow Native", summary: "在隔离校验台检查工作流图结构。", outcome: "试验 Native 静态校验，而不影响经典工作流主入口。", points: ["页面只验证图结构", "不会执行模型、Tool 或 RAG", "稳定工作流继续使用经典画布"], productRoute: "/workflow-native", badge: "实验", keywords: ["Workflow Native", "工作流", "静态校验", "实验"] },
      { id: "science", verifiedCommit: "eeb5bbd2", verifiedDate: "2026-09-17", title: "Science", summary: "从 Studio 的 Beta 入口打开独立 Research Console。", outcome: "进入文献研究控制面板并了解运行前置条件。", points: ["打开 Studio，找到与 RPG 并排的 Science · Beta，点击“打开控制面板”，在新标签页管理研究项目", "需先运行 AI Research Console；本地默认连接现有 A7 面板，无法连接时请管理员核对服务与 SCIENCE_CONSOLE_URL", "报告、来源与研究结论需人工复核；Beta 入口不代表科学结论已获验证"], productRoute: "/studio", badge: "Beta", keywords: ["Science", "科学", "Research Console", "Beta"] },
      { id: "matrix-oasis", verifiedCommit: "eeb5bbd2", verifiedDate: "2026-09-17", title: "矩阵绿洲", summary: "保留原入场界面，经“进入矩阵绿洲”打开 Creator。", outcome: "从原有入口进入真实创作控制台。", points: ["在 Studio 点击原矩阵绿洲面板，打开原入场界面", "点击“进入矩阵绿洲”，入场动画结束后进入 Creator；“跳过”直接进入同一面板", "独立 Creator Host 须先启动；模型、环境与资产状态以 Creator 实际展示为准，Beta 不代表完整 V2 世界体验开放"], productRoute: "/matrix-oasis", badge: "Beta", keywords: ["矩阵绿洲", "Creator", "进入矩阵绿洲", "Beta"] },
    ],
  },
];

export const helpSections: HelpSection[] = [
  {
    id: "getting-started",
    title: "第一次使用",
    summary: "先认识入口，再完成一次不发送、不上传的安全练习。",
    path: "/help/sections/getting-started",
    items: [
      { id: "find-image-model", title: "找到能看图片的模型", summary: "筛选模型，并找到聊天页中的图片选择入口。", to: "/help/start-with-a-model", keywords: ["图片", "模型", "第一次", "加号"] },
      { id: "choose-entry", title: "选对模型、Agent 或 Workflow", summary: "按任务是否重复和是否多步骤选择入口。", to: "/help/choose-model-agent-workflow", keywords: ["选择", "Agent", "Workflow"] },
      { id: "check-before-send", title: "发送前检查费用与数据", summary: "先确认可用性、费用提示和数据边界。", to: "/help/check-availability-cost-data", keywords: ["费用", "数据", "发送前"] },
    ],
  },
  {
    id: "goals",
    title: "按目标找指南",
    summary: "按要完成的事选择入口，不必先理解所有模块。",
    path: "/help/sections/goals",
    items: [
      { id: "one-time", title: "只完成眼前这一次", summary: "问答、写作、看图或临时分析，先直接用模型。", to: "/help/modules/models", keywords: ["一次", "问答", "写作", "看图"] },
      { id: "repeat-role", title: "以后反复使用同一角色", summary: "创建 Agent 草稿，保存模型和角色要求，并完成发布预检。", to: "/help/create-repeatable-agent", keywords: ["重复", "角色", "Agent", "Agent Studio"] },
      { id: "repeat-process", title: "按固定顺序完成多步任务", summary: "使用默认三节点模板，配置处理步骤并保存经典工作流草稿。", to: "/help/build-first-workflow", keywords: ["多步", "固定顺序", "Workflow", "经典工作流"] },
      { id: "review-planner-branch", title: "检查 AI 生成的分支流程", summary: "核对语义路径与终点，预览修改，并准备路径评测。", to: "/help/review-meta-planner-branches", keywords: ["Meta Planner", "分支", "路径评测", "候选"] },
      { id: "prepare-vision", title: "验证 AI 是否真正读取图片", summary: "为用例关联图片或扫描 PDF，并设置视觉证据断言。", to: "/help/prepare-vision-evaluation", keywords: ["视觉评测", "附件", "扫描 PDF", "图片"] },
      { id: "reuse-success", title: "把成功做法保存为 Skill", summary: "从已完成的运行中整理可复用经验，并交给 Skill Creator 继续检查。", to: "/help/promote-run-to-skill", keywords: ["成功运行", "复用", "Skill", "Creator"] },
      { id: "connect-tool", title: "让 AI 使用外部工具", summary: "需要访问外部服务时，先查看 MCP 目录与连接状态。", to: "/help/modules/mcps", keywords: ["外部工具", "MCP", "连接"] },
      { id: "use-own-docs", title: "根据自己的资料回答", summary: "需要从指定文档查找内容时，查看 RAG 知识库。", to: "/help/modules/workspace/rag", keywords: ["自己的资料", "文档", "RAG", "知识库"] },
      { id: "subscribe-feed", title: "订阅公告或博客更新", summary: "用 RSS 或 Atom 在新条目出现时启动工作流。", to: "/help/subscribe-rss-workflow", keywords: ["RSS", "Atom", "订阅", "公告", "博客"] },
      { id: "subscribe-email", title: "收到新邮件时启动工作流", summary: "用只读 IMAPS 入口处理 INBOX 后续新邮件。", to: "/help/subscribe-email-workflow", keywords: ["邮件", "IMAP", "INBOX", "应用密码"] },
      { id: "propose-knowledge", title: "把工作流结果提交给知识管理员", summary: "将确定性文本送入 Knowledge Inbox，审批后再决定是否激活。", to: "/help/submit-knowledge-proposal", keywords: ["工作流", "知识", "Inbox", "审批", "提议"] },
      { id: "check-runtime", title: "查找运行或连接问题", summary: "任务失败或工具未连接时，到 Runtime 运维查看状态。", to: "/help/modules/runtime", keywords: ["运行失败", "连接", "Runtime", "运维"] },
    ],
  },
  {
    id: "modules",
    title: "按模块浏览",
    summary: "先看模块负责什么，再进入具体功能。",
    path: "/help/sections/modules",
    items: [
      { id: "overview", title: "整体结构与常用词", summary: "先看各入口怎样配合，再选择具体模块。", to: "/help/modules-and-terms", keywords: ["整体结构", "模块", "术语", "入口"] },
      { id: "rag-content-contract", title: "看懂 RAG 分块与历史只读限制", summary: "区分估算 Token、诊断候选与已激活版本回滚。", to: "/help/understand-rag-content-contract", keywords: ["RAG", "估算 Token", "内容合同", "历史只读", "回滚"] },
      { id: "god-guide", title: "游玩神临凡尘与使用插件", summary: "填写天书并核对共享插件流程。", to: "/help/play-god-card", keywords: ["RPG", "神临凡尘", "天书", "离线"] },
      { id: "elderland-guide", title: "在艾尔德兰制作角色并开始故事", summary: "查看地图、预览角色并带入聊天草稿。", to: "/help/play-elderland-card", keywords: ["西幻", "艾尔德兰", "角色", "存档"] },
      { id: "slime-guide", title: "史莱姆：选篇章并带入角色档案", summary: "在此生页核对篇章与姓名，再打开聊天草稿。", to: "/help/play-slime-card", keywords: ["史莱姆", "开国祭篇", "角色档案"] },
      { id: "modern-life-guide", title: "现代超真实人生：自建人物并继续故事", summary: "核对世界、人物关系和开局草稿，恢复已保存的回合。", to: "/help/play-modern-life-card", keywords: ["现代超真实人生", "自建 NPC", "草稿", "存档"] },
      { id: "medieval-guide", title: "中世纪：创建角色并恢复故事", summary: "核对时代、职业、天赋与聊天草稿。", to: "/help/play-medieval-card", keywords: ["中世纪", "此生", "铁匠", "存档"] },
      { id: "ai-girls-guide", title: "AI 娘：创建主角与开始故事", summary: "浏览角色、控制音乐，并把主角档案带入聊天。", to: "/help/play-ai-girls-card", keywords: ["AI 娘", "音乐", "主角创建"] },
      { id: "harry-potter-guide", title: "制作霍格沃茨角色并开始聊天", summary: "核对角色、魔杖、天赋与聊天草稿。", to: "/help/play-harry-potter-card", keywords: ["哈利波特", "霍格沃茨", "魔杖"] },
      { id: "jinyong-guide", title: "制作金庸人物帖并开始聊天", summary: "核对人物帖、聊天草稿与状态连续性。", to: "/help/play-jinyong-card", keywords: ["金庸", "人物帖", "草稿"] },
      { id: "single-character-guide", title: "创建单角色卡并开始独立对话", summary: "导入或创建角色，封存版本后进入独立会话。", to: "/help/create-single-character-card", keywords: ["RPG", "单角色卡", "角色书", "开场白"] },
      { id: "character-presentation-guide", title: "切换角色画面与播放包内媒体", summary: "在预览或聊天中切换表情、背景和动画。", to: "/help/view-character-media", keywords: ["动画肖像", "媒体播放", "角色表情"] },
      { id: "character-media-guide", title: "替换角色包中的音视频", summary: "选择要改的引用，核对新版和原件。", to: "/help/replace-character-media", keywords: ["替换音频", "替换视频", "CHARX"] },
      { id: "character-charx-guide", title: "导入图片角色包并按版本导出", summary: "检查角色包并下载选定版本。", to: "/help/exchange-character-charx", keywords: ["CHARX", "角色包", "肖像"] },
      { id: "character-books-guide", title: "编辑角色书并核对读者", summary: "试跑条目、确认可读版本、整理并导出角色卡。", to: "/help/edit-character-books", keywords: ["角色书", "正则触发", "V3 PNG", "对话示例"] },
      { id: "character-book-context-guide", title: "核对角色书展开与回复原文", summary: "查看变量值和插入位置，核对转换前的回复。", to: "/help/preview-character-book-context", keywords: ["条件宏", "角色书", "显示转换"] },
      { id: "character-book-rules-guide", title: "试算角色书触发规则", summary: "查看条目为何让位、何时解除冷却。", to: "/help/test-character-book-rules", keywords: ["角色书", "概率", "互斥组", "冷却"] },
      { id: "character-proposals-guide", title: "审阅角色记忆提案与中止回复", summary: "采纳角色记忆，查看流式回复与中止后的原请求。", to: "/help/review-character-proposals", keywords: ["提案", "中止", "部分结果"] },
      { id: "character-memory-guide", title: "整理角色总结与记忆", summary: "核对来源、采纳资料，告知归队同伴。", to: "/help/manage-character-memory", keywords: ["总结", "人工记忆", "来源"] },
      { id: "character-context-guide", title: "调整角色上下文与本次参数", summary: "先预览可见内容，再安排本次生成。", to: "/help/control-character-context", keywords: ["上下文", "参数", "历史窗口"] },
      { id: "character-revision-guide", title: "修改角色对话并选择续写分支", summary: "保留原回复、比较候选并续写不同走向。", to: "/help/revise-character-conversations", keywords: ["续写分支", "候选回复", "消息编辑"] },
      { id: "character-daily-guide", title: "管理玩家档案与角色会话", summary: "保存身份、查找对话并归档或导出记录。", to: "/help/manage-character-conversations", keywords: ["玩家档案", "会话", "归档", "导出"] },
      { id: "character-group-guide", title: "创建角色群聊并手动选择回应者", summary: "选择版本与群场景，查看共享预算并恢复原请求。", to: "/help/use-character-group-chat", keywords: ["角色群聊", "回应者", "群场景", "预算"] },
      { id: "publish-rpg-guide", title: "发布作品到本机故事馆", summary: "把保存的草稿发布为固定版本，自动显示首页入口。", to: "/help/publish-rpg-work", keywords: ["RPG", "发布", "作品版本"] },
      { id: "rpg-guide", title: "从 Studio 进入 RPG 并恢复故事", summary: "从空白作品开始创作，或选择角色卡恢复故事。", to: "/help/play-rpg-cards", keywords: ["RPG", "创作工作台", "角色卡", "历史"] },
      { id: "rpg-cg-creator-guide", title: "为作品添加可解锁插图", summary: "配置特殊 CG，并在画廊中查看解锁提示与剧情回顾。", to: "/help/create-rpg-cg-gallery", keywords: ["RPG", "创作", "CG", "画廊", "剧情回顾"] },
      { id: "rpg-variable-creator-guide", title: "为作品添加变量面板", summary: "编辑初始数据和面板模板，核对剧情中的状态变化。", to: "/help/create-rpg-variable-panel", keywords: ["RPG", "创作", "变量", "状态", "面板"] },
      { id: "rpg-session-guide", title: "管理 RPG 回复与历史版本", summary: "流式阅读、同会话重写、回收站恢复与本地配图。", to: "/help/manage-rpg-history", keywords: ["RPG", "流式", "重新生成", "回收站", "历史版本", "配图"] },
      { id: "rpg-edit-reply-guide", title: "修改已保存的 RPG 回复", summary: "编辑正文，并核对历史窗口、导出和总结的同步规则。", to: "/help/edit-rpg-reply", keywords: ["RPG", "消息工具", "编辑回复", "输出", "自动总结"] },
      { id: "rpg-branch-guide", title: "从故事中创建另一条路线", summary: "安装、授权分支存档并切换保留的对话。", to: "/help/branch-rpg-story", keywords: ["RPG", "分支", "插件市场", "存档"] },
      { id: "rpg-model-guide", title: "调整 RPG 参数并比较生成结果", summary: "设置三用途参数，比较候选并只采用一份正式回复。", to: "/help/choose-rpg-model", keywords: ["RPG", "模型选择", "参数", "对比", "候选", "插件"] },
      { id: "rpg-memory-guide", title: "为 RPG 建立记忆宫殿", summary: "整理经历、编辑条目并按关键词召回。", to: "/help/use-rpg-memory-palace", keywords: ["RPG", "记忆宫殿", "世界书", "关键词"] },
      { id: "rpg-summary-guide", title: "为 RPG 启用自动总结", summary: "选择摘要模型、修订历史并恢复未确认操作。", to: "/help/use-rpg-rolling-summary", keywords: ["RPG", "自动总结", "记忆", "修订"] },
      { id: "rpg-history-guide", title: "设置 RPG 每次携带的历史回合", summary: "安装历史窗口，选择近期完整回合并保留全部原文。", to: "/help/set-rpg-history-window", keywords: ["RPG", "历史窗口", "记忆", "开局资料"] },
      ...helpModules.map((module) => ({ id: module.id, title: module.title, summary: module.summary, to: `/help/modules/${module.id}`, keywords: module.keywords })),
    ],
  },
  {
    id: "troubleshooting",
    title: "解决问题",
    summary: "根据页面提示判断问题，并找到可继续的入口。",
    path: "/help/sections/troubleshooting",
    items: [
      { id: "unavailable", title: "功能不可用或尚未开放", summary: "看懂待适配、开关未开启、需要配置和当前入口未开放。", to: "/help/recover-unavailable-feature", keywords: ["不可用", "未开放", "待适配", "开关"] },
      { id: "provider-qualification", title: "核对 Provider 认证资格与到期状态", summary: "区分历史期限未知、已过期和按时续期，不把连接在线当成可调用。", to: "/help/review-provider-qualification", keywords: ["资格提示", "认证", "到期", "续期"] },
      { id: "managed-catalog", title: "分清模型目录在线与实际可调用", summary: "查看模型状态，再核对实际入口的资格和绑定。", to: "/help/check-managed-catalog", keywords: ["目录在线", "可调用", "Provider", "Catalog"] },
      { id: "workflow-error-output", title: "让只读节点受限重试或走安全分支", summary: "为合格的 HTTP、数据表查询或知识检索配置固定退避、尝试次数和错误出口。", to: "/help/handle-workflow-node-failure", keywords: ["工作流", "受限重试", "等待重试", "错误分支", "HTTP", "503", "429", "数据表", "知识检索"] },
      { id: "workflow-recovery", title: "跟踪或取消原工作流运行", summary: "区分等待、恢复与重跑，避免因断线重复派发。", to: "/help/recover-workflow-run", keywords: ["工作流", "继续跟踪", "取消原运行", "等待恢复", "重启"] },
      { id: "no-response", title: "页面、按钮或运行没有反应", summary: "先检查加载、按钮状态和可见错误，再决定是否重试。", to: "/help/sections/troubleshooting#no-response", keywords: ["没反应", "按钮", "加载"] },
      { id: "configuration", title: "配置、权限与连接问题", summary: "判断是否需要有管理权限的人处理。", to: "/help/sections/troubleshooting#configuration", keywords: ["配置", "权限", "连接"] },
    ],
  },
  {
    id: "safety",
    title: "安全、费用与数据",
    summary: "发送、上传或配置前，确认权限、费用和资料范围。",
    path: "/help/sections/safety",
    items: [
      { id: "before-send", title: "发送前做一次完整检查", summary: "依次确认可用性、费用授权和资料是否允许发送。", to: "/help/check-availability-cost-data", keywords: ["发送前", "可用", "费用", "数据"] },
      { id: "vision-image-decisions", title: "区分看图、图片编辑与文字决策", summary: "核对参考图、费用未知和文字输入边界。", to: "/help/review-vision-image-decisions", keywords: ["Klein", "Krea", "Span", "决策"] },
      { id: "assembly-jev", title: "核对转写与 Jev 决策入口", summary: "核对转写限制和文字决策输入，不提交请求。", to: "/help/review-assembly-jev", keywords: ["AssemblyAI", "Jev", "转写", "决策"] },
      { id: "specialized-models", title: "核对新增对话、路由与专用模型", summary: "查看本轮模型的入口、可用状态与计费单位。", to: "/help/review-specialized-models", keywords: ["Ling 3.1", "Switchyard", "Flux TTS", "Seedream", "MAI Voice", "Nano Banana 3", "图片批处理", "语音", "费用"] },
      { id: "elevenlabs-batch", title: "核对语音与批处理入口", summary: "查看 ElevenLabs、决策与 Haiku Batch 的费用和未配置边界。", to: "/help/review-elevenlabs-batch", keywords: ["ElevenLabs", "Scribe", "Haiku", "Batch", "决策"] },
      { id: "decisions-sol-batch", title: "核对文字决策与 Sol 批处理", summary: "查看文字状态、决策费用和批处理数据边界。", to: "/help/review-decisions-sol-batch", keywords: ["Clef", "Microsoft", "Drex", "Sol", "Batch", "决策"] },
      { id: "wonder-decisions", title: "核对 Wonder 与文字决策入口", summary: "查看附件门禁、专用决策和费用边界。", to: "/help/review-wonder-decisions", keywords: ["Wonder", "Drex", "Perplexity", "决策"] },
      { id: "use-rpg-voice-input", title: "用麦克风填写故事草稿", summary: "设置模型与语言，把说话追加到草稿。", to: "/help/use-rpg-voice-input", keywords: ["RPG", "STT", "语音输入", "麦克风", "转写"] },
      { id: "use-rpg-voice-library", title: "创建并使用角色音色", summary: "保存声音样本对应的云端音色并绑定角色。", to: "/help/use-rpg-voice-library", keywords: ["音色库", "声音克隆", "Qwen", "CosyVoice"] },
      { id: "listen-rpg-story", title: "手动朗读 RPG 回复", summary: "选择音色并保存故事语音。", to: "/help/listen-rpg-story", keywords: ["RPG", "TTS", "朗读", "沉浸语音"] },
      { id: "scaledown-argon-speech", title: "准备摘要、字段提取与新语音任务", summary: "区分文字工作台、批处理和语音的输入及费用。", to: "/help/prepare-scaledown-argon-speech", keywords: ["ScaleDown", "摘要", "提取", "Argon", "HeyGen", "Drama"] },
      { id: "cost", title: "查看价格与收费环节", summary: "看懂输入、输出、动态和按媒体计费。", to: "/help/check-availability-cost-data#费用怎么看", keywords: ["价格", "收费", "费用"] },
      { id: "data", title: "了解文件与数据处理", summary: "只发送完成任务所需、并且允许外发的内容。", to: "/help/check-availability-cost-data#文件与数据怎么看", keywords: ["文件", "数据", "上传", "隐私"] },
      { id: "remote-mcp", title: "安全连接需要认证的远程 MCP", summary: "供有权限的运维者核对来源、权限范围、激活和撤销。", to: "/help/review-remote-mcp-auth", keywords: ["MCP", "远程", "认证", "权限", "撤销"] },
    ],
  },
];

export const helpCategories = helpSections.map((section) => section.title);

export function findHelpArticle(slug: string | undefined) { return helpArticles.find((article) => article.slug === slug); }
export function findHelpSection(id: string | undefined) { return helpSections.find((section) => section.id === id); }
export function findHelpModule(id: string | undefined) { return helpModules.find((module) => module.id === id); }
export function findHelpModuleTopic(moduleId: string | undefined, topicId: string | undefined) { return findHelpModule(moduleId)?.topics.find((topic) => topic.id === topicId); }

/**
 * 受控任务词表：只扩展用户意图明确、不会改变任务类型的说法。
 * 不使用“工具”“发布”“配置”等宽泛词，避免把不同模块和生命周期混为一谈。
 */
const HELP_SYNONYMS: Record<string, string[]> = {
  看图: ["图片识别", "图片理解", "视觉"],
  看图片: ["图片识别", "图片理解", "视觉"],
  生成图片: ["图片生成", "文生图"],
  问答: ["聊天", "对话", "提问"],
  聊天: ["对话", "问答", "提问"],
  收费: ["费用", "价格", "计费"],
  花钱: ["费用", "价格", "收费", "计费"],
  多少钱: ["费用", "价格", "收费", "计费"],
  多步: ["工作流", "流程", "流水线"],
  流程: ["工作流", "流水线"],
  智能体: ["agent"],
  资料: ["RAG", "知识库", "文档"],
  知识库: ["RAG", "资料", "文档"],
  运维: ["Runtime", "运行", "诊断"],
  运行记录: ["Runtime", "运维"],
  技能: ["Skill"],
  订阅: ["RSS", "Atom", "订阅源"],
  定时任务: ["自动化", "Cron"],
  打不开: ["不可用", "未开放", "连接"],
  不能用: ["不可用", "未开放", "待适配"],
  没反应: ["不可用", "加载", "按钮"],
  审批: ["Inbox", "知识", "提案"],
  发布预检: ["发布前检查", "发布前核对"],
  上传文件会不会外发: ["文件", "上传", "数据影响", "外发"],
  工作流保存后怎么运行: ["经典工作流", "保存草稿", "运行工作流"],
  外部工具怎么连接: ["MCP", "已连接注册表", "连接状态"],
  工具集在哪里: ["Toolset", "工具集"],
  模型服务连接在哪里: ["系统设置", "Provider", "模型服务连接"],
  "agent 草稿": ["保存智能体草稿", "发布预检", "角色提示词"],
  工作流节点失败: ["错误分支", "已处理失败", "运行记录"],
  试用: ["立即面试", "聊天", "开始对话"],
};

/** 已验证的自然语言任务直接指向唯一首选结果，避免宽泛词把目录页排在操作指南之前。 */
const HELP_TASK_TARGETS: Record<string, string> = {
  发布前检查: "create-repeatable-agent",
  上传文件会不会外发: "check-availability-cost-data",
  工作流保存后怎么运行: "build-first-workflow",
  看图片: "start-with-a-model",
  生成图片: "models/image-generation",
  外部工具怎么连接: "mcps/connected-registry",
  工具集在哪里: "mcps/toolsets",
  模型服务连接在哪里: "workspace/settings",
  "agent 草稿": "create-repeatable-agent",
  工作流节点失败: "handle-workflow-node-failure",
  功能不可用: "recover-unavailable-feature",
};

/** 把查询词展开成"原文 + 近义词"，用于提升召回。 */
function expandQuery(normalized: string): string[] {
  const terms = new Set<string>([normalized]);
  for (const [key, aliases] of Object.entries(HELP_SYNONYMS)) {
    const normalizedKey = key.toLocaleLowerCase();
    const normalizedAliases = aliases.map((alias) => alias.toLocaleLowerCase());
    if (normalized.includes(normalizedKey)) {
      normalizedAliases.forEach((alias) => terms.add(alias));
    }
    if (normalizedAliases.some((alias) => normalized.includes(alias))) {
      terms.add(normalizedKey);
    }
  }
  return [...terms];
}

/** 加权匹配：title > keywords > summary > body。分数来自实际命中，未命中为 0。 */
function scoreEntry(entry: HelpSearchEntry, normalized: string, expanded: string[]): number {
  const titleLower = entry.title.toLocaleLowerCase();
  const summaryLower = entry.summary.toLocaleLowerCase();
  const keywordsLower = entry.keywords.join(" ").toLocaleLowerCase();
  const bodyLower = (entry.body ?? "").toLocaleLowerCase();
  let score = 0;
  // 每个字段只计一次，避免同组近义词重复加分压过更直接的任务指南。
  if (expanded.some((term) => titleLower.includes(term))) score += 4;
  if (expanded.some((term) => keywordsLower.includes(term))) score += 3;
  if (expanded.some((term) => summaryLower.includes(term))) score += 2;
  // 正文只匹配用户实际输入；近义词只扩展标题、摘要和关键词，避免结果被泛化词铺满。
  if (bodyLower.includes(normalized)) score += 1;
  return score;
}

/** 内容类型优先权重：文章 > 模块主题 > 一级索引 > 模块。仅用于同分排序，不参与命中判定。 */
const KIND_ORDER: Record<HelpSearchEntry["kind"], number> = { article: 4, topic: 3, section: 2, module: 1 };

export function getHelpSearchEntries(): HelpSearchEntry[] {
  const articleEntries: HelpSearchEntry[] = helpArticles.map((article) => ({
    id: article.slug,
    kind: "article",
    title: article.title,
    summary: article.summary,
    keywords: article.keywords,
    to: `/help/${article.slug}`,
    category: article.category,
    body: article.content,
  }));
  const sectionEntries: HelpSearchEntry[] = helpSections.map((section) => ({
    id: section.id,
    kind: "section",
    title: section.title,
    summary: section.summary,
    keywords: section.items.flatMap((item) => item.keywords),
    to: section.path,
    category: section.title,
  }));
  const moduleEntries: HelpSearchEntry[] = helpModules.flatMap((module) => [
    { id: module.id, kind: "module" as const, title: module.title, summary: module.summary, keywords: module.keywords, to: `/help/modules/${module.id}`, category: "按模块浏览" as const },
    ...module.topics.map((topic) => ({
      id: `${module.id}/${topic.id}`,
      kind: "topic" as const,
      title: `${module.title}：${topic.title}`,
      summary: topic.summary,
      keywords: topic.keywords,
      to: `/help/modules/${module.id}/${topic.id}`,
      category: "按模块浏览" as const,
      body: topic.points?.join(" "),
    })),
  ]);
  return [...articleEntries, ...sectionEntries, ...moduleEntries];
}

/** 空态时的推荐词：基于近义词映射给出可尝试的搜索词。 */
export function getHelpSearchSuggestions(query: string): string[] {
  const expanded = expandQuery(query.trim().toLocaleLowerCase());
  const candidates = new Set<string>();
  for (const term of expanded) {
    if (term === query.trim().toLocaleLowerCase()) continue;
    // 优先给短、便于继续搜索的候选
    if (term.length <= 6) candidates.add(term);
  }
  // 兜底：返回固定示例任务词
  const fallback = ["图片", "费用", "不可用", "Agent", "工作流"];
  fallback.forEach((word) => candidates.add(word));
  return [...candidates].slice(0, 5);
}

export function searchHelpContent(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  const entries = getHelpSearchEntries();
  if (!normalized) return entries;
  const expanded = expandQuery(normalized);
  const preferredTarget = Object.entries(HELP_TASK_TARGETS).find(([task]) => normalized.includes(task))?.[1];
  return entries
    .map((entry) => ({
      entry,
      score: scoreEntry(entry, normalized, expanded)
        + (entry.id === preferredTarget ? 100 : 0)
        - (preferredTarget && entry.kind === "section" ? 50 : 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || KIND_ORDER[b.entry.kind] - KIND_ORDER[a.entry.kind])
    .map(({ entry }) => entry);
}
