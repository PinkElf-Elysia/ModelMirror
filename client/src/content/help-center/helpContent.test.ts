import { describe, expect, it } from "vitest";
import {
  agentWorkflowTutorialBaseline,
  getHelpSearchEntries,
  getHelpSearchSuggestions,
  helpCenterCloseoutBaseline,
  helpArticles,
  helpModules,
  helpSections,
  metaPlannerControlFlowBaseline,
  metaPlannerVisionBaseline,
  modelServingReviewBaseline,
  openRouterSpecializedReviewBaseline,
  emailReviewBaseline,
  providerMultimodalR8cBaseline,
  ragContentContractBaseline,
  remoteMcpReviewBaseline,
  rssReviewBaseline,
  searchHelpContent,
  skillExperienceBaseline,
  verifiedBaseline,
  workflowErrorRoutingBaseline,
} from ".";

const requiredMetadata = ["slug", "title", "summary", "category", "contentType", "audience", "estimatedMinutes", "keywords", "relatedRoutes", "verifiedCommit", "verifiedDate", "content"] as const;

describe("help center content catalog", () => {
  it("has five complete first-level sections and eight module groups", () => {
    expect(helpSections.map((section) => section.title)).toEqual(["第一次使用", "按目标找指南", "按模块浏览", "解决问题", "安全、费用与数据"]);
    expect(helpSections.every((section) => section.items.length >= 3)).toBe(true);
    expect(helpSections.find((section) => section.id === "goals")?.items.map((item) => item.id)).toEqual(["one-time", "repeat-role", "repeat-process", "review-planner-branch", "prepare-vision", "reuse-success", "connect-tool", "use-own-docs", "subscribe-feed", "subscribe-email", "propose-knowledge", "check-runtime"]);
    expect(helpModules.map((module) => module.title)).toEqual(["模型", "Agent", "MCP", "Skill", "提示词", "运维", "工作台与设置", "实验功能"]);
    expect(helpModules.find((module) => module.id === "agents")?.topics.some((topic) => topic.id === "expert-team" && topic.title === "专家团")).toBe(true);
    expect(helpModules.find((module) => module.id === "agents")?.topics.find((topic) => topic.id === "agent-studio")?.productRoute).toBe("/agents/studio");
    expect(helpModules.some((module) => module.id === "expert-team")).toBe(false);
    helpModules.forEach((module) => {
      expect(module.homeTopicIds).toHaveLength(2);
      module.homeTopicIds.forEach((id) => expect(module.topics.some((topic) => topic.id === id)).toBe(true));
    });
  });

  it("keeps the formal article slugs unique and metadata complete", () => {
    expect(helpArticles.map((article) => article.slug)).toEqual([
      "use-rpg-voice-library",
      "create-single-character-card",
      "exchange-character-charx",
      "replace-character-media",
      "view-character-media",
      "edit-character-books",
      "preview-character-book-context",
      "test-character-book-rules",
      "review-character-proposals",
      "manage-character-memory",
      "control-character-context",
      "revise-character-conversations",
      "manage-character-conversations",
      "use-character-group-chat",
      "review-vision-image-decisions",
      "review-assembly-jev",
      "prepare-scaledown-argon-speech",
      "review-wonder-decisions",
      "review-decisions-sol-batch",
      "review-elevenlabs-batch",
      "play-god-card",
      "play-jinyong-card", "play-harry-potter-card", "play-slime-card", "play-modern-life-card", "play-medieval-card", "play-ai-girls-card",
      "play-elderland-card",
      "play-rpg-cards",
      "publish-rpg-work",
      "create-rpg-cg-gallery",
      "create-rpg-variable-panel",
      "use-rpg-voice-input",
      "listen-rpg-story",
      "edit-rpg-reply",
      "manage-rpg-history",
      "branch-rpg-story",
      "choose-rpg-model",
      "use-rpg-memory-palace",
      "use-rpg-rolling-summary",
      "set-rpg-history-window",
      "start-with-a-model",
      "choose-model-agent-workflow",
      "create-repeatable-agent",
      "build-first-workflow",
      "review-meta-planner-branches",
      "prepare-vision-evaluation",
      "promote-run-to-skill",
      "submit-knowledge-proposal",
      "subscribe-rss-workflow",
      "subscribe-email-workflow",
      "handle-workflow-node-failure",
      "recover-workflow-run",
      "modules-and-terms",
      "understand-rag-content-contract",
      "recover-unavailable-feature",
      "review-provider-qualification",
      "check-managed-catalog",
      "review-remote-mcp-auth",
      "review-specialized-models",
      "check-availability-cost-data",
    ]);
    expect(new Set(helpArticles.map((article) => article.slug)).size).toBe(helpArticles.length);
    helpArticles.forEach((article) => {
      requiredMetadata.forEach((field) => expect(article[field], `${article.slug}.${field}`).toBeTruthy());
      // 所有公开文章必须绑定真实验证基线，不允许 PENDING 占位进入公开链路。
      expect(article.verifiedCommit).toMatch(/^[0-9a-f]{8}$/);
      expect(article.verifiedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(article.content).not.toMatch(/内容稍后补充|coming soon/i);
      expect(article.content, `${article.slug}: duplicate page h1`).not.toMatch(/^# /m);
    });
    expect(helpArticles.filter((article) => !["view-character-media", "replace-character-media", "exchange-character-charx", "preview-character-book-context", "test-character-book-rules", "edit-character-books", "review-character-proposals", "manage-character-memory", "control-character-context", "revise-character-conversations", "manage-character-conversations", "use-character-group-chat", "use-rpg-voice-input", "use-rpg-voice-library", "create-single-character-card", "listen-rpg-story", "play-elderland-card", "publish-rpg-work", "edit-rpg-reply", "manage-rpg-history", "create-rpg-cg-gallery", "create-rpg-variable-panel", "review-vision-image-decisions", "review-assembly-jev", "prepare-scaledown-argon-speech", "recover-workflow-run", "review-wonder-decisions", "play-god-card", "play-jinyong-card", "play-harry-potter-card", "play-slime-card", "play-modern-life-card", "play-medieval-card", "play-ai-girls-card", "review-decisions-sol-batch", "check-managed-catalog", "review-provider-qualification", "review-elevenlabs-batch", "use-rpg-memory-palace", "use-rpg-rolling-summary", "set-rpg-history-window", "choose-rpg-model", "play-rpg-cards", "branch-rpg-story", "start-with-a-model", "recover-unavailable-feature", "review-remote-mcp-auth", "review-specialized-models", "subscribe-rss-workflow", "subscribe-email-workflow", "promote-run-to-skill", "choose-model-agent-workflow", "create-repeatable-agent", "build-first-workflow", "review-meta-planner-branches", "prepare-vision-evaluation", "handle-workflow-node-failure", "modules-and-terms", "check-availability-cost-data", "understand-rag-content-contract"].includes(article.slug)).every((article) => article.verifiedCommit === verifiedBaseline.commit)).toBe(true);
    const presentation = helpArticles.find(article => article.slug === "view-character-media")!;
    expect(presentation.verifiedCommit).toBe("6a724da6");
    expect(presentation.content.match(/\/help-center\/6a724da6\/[^)]+\.png/g)).toEqual(["/help-center/6a724da6/portrait-controls.png", "/help-center/6a724da6/local-playback.png"]);
    expect(searchHelpContent("动画肖像").some(item => item.id === presentation.slug)).toBe(true);
    const media = helpArticles.find(article => article.slug === "replace-character-media")!;
    expect(media.verifiedCommit).toBe("ca0bb539");
    expect(media.content.match(/\/help-center\/ca0bb539\/[^)]+\.png/g)).toEqual([
      "/help-center/ca0bb539/media-inspect.png",
      "/help-center/ca0bb539/media-replace.png",
    ]);
    expect(searchHelpContent("替换音频").some(item => item.id === media.slug)).toBe(true);
    const charx = helpArticles.find(article => article.slug === "exchange-character-charx")!;
    expect(charx.verifiedCommit).toBe("f628bed3");
    expect(charx.content.match(/\/help-center\/f628bed3\/[^)]+\.png/g)).toEqual([
      "/help-center/f628bed3/charx-inspect.png",
      "/help-center/f628bed3/charx-version.png",
    ]);
    expect(searchHelpContent("CHARX").some(item => item.id === charx.slug)).toBe(true);
    const contextGuide = helpArticles.find(article => article.slug === "preview-character-book-context")!;
    expect(contextGuide.verifiedCommit).toBe("ff5fd9fd");
    expect(contextGuide.content.match(/!\[[^\]]+\]\(\/help-center\/ff5fd9fd\/book-[a-z-]+\.png\)/g)).toHaveLength(2);
    expect(searchHelpContent("显示转换").some(item => item.id === contextGuide.slug)).toBe(true);
    const rules = helpArticles.find(article => article.slug === "test-character-book-rules")!;
    expect(rules.verifiedCommit).toBe("3c98bf8b");
    expect(rules.content.match(/!\[[^\]]+\]\(\/help-center\/3c98bf8b\/book-rule-[a-z-]+\.png\)/g)).toHaveLength(2);
    expect(searchHelpContent("互斥组").some(item => item.id === rules.slug)).toBe(true);
    const books = helpArticles.find(article => article.slug === "edit-character-books")!;
    expect(books.verifiedCommit).toBe("899a7888");
    expect(books.content.match(/!\[[^\]]+\]\(\/help-center\/899a7888\/character-[a-z-]+\.png\)/g)).toHaveLength(3);
    expect(searchHelpContent("正则触发").some(item => item.id === books.slug)).toBe(true);
    expect(helpArticles.find(article => article.slug === "manage-character-memory")?.verifiedCommit).toBe("95ce9a83");
    expect(helpArticles.find(article => article.slug === "control-character-context")?.verifiedCommit).toBe("aebda0a1");
    expect(searchHelpContent("长对话").some(item => item.id === "control-character-context")).toBe(true);
    expect(helpArticles.find((article) => article.slug === "create-single-character-card")?.verifiedCommit).toBe("e01fbd77");
    const revisionGuide = helpArticles.find(article => article.slug === "revise-character-conversations");
    expect(revisionGuide?.verifiedCommit).toBe("f31bf50b");
    expect(revisionGuide?.content).toContain("采用这条");
    expect(searchHelpContent("续写分支").some(item => item.id === "revise-character-conversations")).toBe(true);
    const dailyGuide = helpArticles.find(article => article.slug === "manage-character-conversations");
    expect(dailyGuide?.verifiedCommit).toBe("2a7dfea1");
    expect(dailyGuide?.content.match(/^\d+\. /gm)).toHaveLength(6);
    expect(searchHelpContent("玩家档案").some(item => item.id === "manage-character-conversations")).toBe(true);
    const historyGuide = helpArticles.find((article) => article.slug === "manage-rpg-history");
    expect(historyGuide?.verifiedCommit).toBe("479cd636");
    expect(historyGuide?.content).toContain("保留版本并重新生成");
    expect(searchHelpContent("回收站").some((item) => item.id === "manage-rpg-history")).toBe(true);
    expect(helpArticles.find(article => article.slug === "edit-rpg-reply")?.verifiedCommit).toBe("d9f20fe6");
    const visionGuide = helpArticles.find((article) => article.slug === "review-vision-image-decisions");
    expect(visionGuide?.verifiedCommit).toBe("ae2493e2");
    expect(visionGuide?.content).toContain("必须提供 1–4 张参考图");
    expect(visionGuide?.content).toContain("不代表免费");
    const assemblyGuide = helpArticles.find((article) => article.slug === "review-assembly-jev");
    expect(assemblyGuide?.verifiedCommit).toBe("ec79e120");
    expect(assemblyGuide?.verifiedDate).toBe("2026-10-15");
    expect(assemblyGuide?.content).toContain("音频转文字待适配");
    expect(assemblyGuide?.content).toContain("/help-center/ec79e120/jev114-decisions.png");
    const scaleDownGuide = helpArticles.find((article) => article.slug === "prepare-scaledown-argon-speech");
    expect(scaleDownGuide?.verifiedCommit).toBe("2df7efba");
    expect(scaleDownGuide?.content).toContain("不提交模型请求");
    expect(scaleDownGuide?.content).toContain("UTF-8 字节");
    expect(helpArticles.find((article) => article.slug === "recover-workflow-run")?.verifiedCommit).toBe("ba2e5022");
    expect(searchHelpContent("继续跟踪").some((entry) => entry.id === "recover-workflow-run")).toBe(true);
    expect(helpArticles.find((article) => article.slug === "review-elevenlabs-batch")?.verifiedCommit).toBe("70a01640");
    expect(helpArticles.find((article) => article.slug === "review-decisions-sol-batch")?.verifiedCommit).toBe("e5a808a6");
    expect(helpArticles.find((article) => article.slug === "set-rpg-history-window")?.verifiedCommit).toBe("d9f20fe6");
    const rpgGuide = helpArticles.find((article) => article.slug === "play-rpg-cards");
    expect(rpgGuide?.verifiedCommit).toBe("93edc2ae");
    expect(rpgGuide?.content).toContain("/help-center/93edc2ae/rpg-hall-archive-chat.png");
    expect(rpgGuide?.content).toContain("/help-center/fc844992/rpg-hall-version-mod.png");
    expect(rpgGuide?.content).toContain("/help-center/fc844992/rpg-hall-raw-shelf.png");
    expect(rpgGuide?.content).toContain("导出完整作品包");
    expect(searchHelpContent("创作工作台").some((item) => item.id === "play-rpg-cards")).toBe(true);
    expect(searchHelpContent("CG 画廊").some((item) => item.id === "create-rpg-cg-gallery")).toBe(true);
    expect(searchHelpContent("数据骨架").some((item) => item.id === "create-rpg-variable-panel")).toBe(true);
    const modelServingArticle = helpArticles.find((article) => article.slug === "check-availability-cost-data");
    expect(modelServingArticle?.verifiedCommit).toBe(modelServingReviewBaseline.commit);
    expect(modelServingArticle?.verifiedDate).toBe(modelServingReviewBaseline.date);
    expect(modelServingArticle?.content).toContain("Contributor 的输入与输出可能用于改进 Meta 产品");
    expect(modelServingArticle?.content).toContain("Gemini 3.8 Flash");
    expect(modelServingArticle?.content).toContain("不填写或提交请求");
    const specializedArticle = helpArticles.find((article) => article.slug === "review-specialized-models");
    expect(specializedArticle?.verifiedCommit).toBe(openRouterSpecializedReviewBaseline.commit);
    expect(specializedArticle?.verifiedDate).toBe(openRouterSpecializedReviewBaseline.date);
    expect(specializedArticle?.content).toContain("MAI-Voice-2.1");
    expect(specializedArticle?.content).toContain("没有执行这种调用");
    expect(specializedArticle?.content).toContain("图片生成/编辑已确认");
    expect(specializedArticle?.content).toContain("待适配状态不代表当前状态");
    expect(specializedArticle?.content).toContain("图片批处理待适配");
    expect(specializedArticle?.content.match(/\/help-center\/93edc2ae\/[^)]+\.png/g)).toEqual([
      "/help-center/93edc2ae/nano-banana-3-workbench.png",
      "/help-center/93edc2ae/gpt-image-image-batch-status.png",
    ]);
    expect(searchHelpContent("Nano Banana 3").some((item) => item.id === specializedArticle?.slug)).toBe(true);
    const imageTutorial = helpArticles.find((article) => article.slug === "start-with-a-model");
    expect(imageTutorial?.verifiedCommit).toBe("e3ac4555");
    expect(imageTutorial?.verifiedDate).toBe("2026-10-07");
    expect(imageTutorial?.relatedRoutes).toContain("/chat/qwen%2Fqwen3.8-max-0902");
    expect(imageTutorial?.content).toContain("不要把相似名称视为同一个模型");
    expect(imageTutorial?.content).toContain("不上传资料，也不发送模型请求");
    expect(imageTutorial?.content).toContain("不要因为旁边的“图片”可选");
    expect(helpArticles.find((article) => article.slug === "choose-model-agent-workflow")?.verifiedCommit).toBe("262f7caf");
    expect(helpArticles.find((article) => article.slug === "create-repeatable-agent")?.verifiedCommit).toBe(agentWorkflowTutorialBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "create-repeatable-agent")?.verifiedDate).toBe(agentWorkflowTutorialBaseline.date);
    expect(helpArticles.find((article) => article.slug === "build-first-workflow")?.verifiedCommit).toBe(agentWorkflowTutorialBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "build-first-workflow")?.verifiedDate).toBe(agentWorkflowTutorialBaseline.date);
    expect(helpArticles.find((article) => article.slug === "review-meta-planner-branches")?.verifiedCommit).toBe(metaPlannerControlFlowBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "review-meta-planner-branches")?.verifiedDate).toBe(metaPlannerControlFlowBaseline.date);
    expect(helpArticles.find((article) => article.slug === "modules-and-terms")?.verifiedCommit).toBe("eeb5bbd2");
    expect(helpArticles.find((article) => article.slug === "recover-unavailable-feature")?.verifiedCommit).toBe(providerMultimodalR8cBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "recover-unavailable-feature")?.verifiedDate).toBe(providerMultimodalR8cBaseline.date);
    expect(helpArticles.find((article) => article.slug === "recover-unavailable-feature")?.content).toContain("只读刷新模型证据");
    expect(helpArticles.find((article) => article.slug === "understand-rag-content-contract")?.verifiedCommit).toBe(ragContentContractBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "understand-rag-content-contract")?.verifiedDate).toBe(ragContentContractBaseline.date);
    expect(helpArticles.find((article) => article.slug === "review-remote-mcp-auth")?.verifiedCommit).toBe(remoteMcpReviewBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "subscribe-rss-workflow")?.verifiedCommit).toBe(rssReviewBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "subscribe-email-workflow")?.verifiedCommit).toBe(emailReviewBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "promote-run-to-skill")?.verifiedCommit).toBe(skillExperienceBaseline.commit);
    expect(helpArticles.find((article) => article.slug === "handle-workflow-node-failure")?.verifiedCommit).toBe(workflowErrorRoutingBaseline.commit);
  });

  it("keeps planner consistency guidance separate from live and human acceptance", () => {
    const article = helpArticles.find((item) => item.slug === "review-meta-planner-branches");
    expect(article?.content).toContain("本增补的人工重放未验证");
    expect(article?.content).toContain("任务关系与 Recipe 联合 Diff");
    expect(article?.content).toContain("一次应用只增加一次 Proposal revision");
    expect(article?.content).toContain("不计入自动生成成功");
    expect(article?.content).toContain("不验证真实模型表现");
    expect(article?.verifiedCommit).toBe(metaPlannerControlFlowBaseline.commit);
  });

  it("keeps recovery guidance distinct from replay and provider qualification", () => {
    const article = helpArticles.find((item) => item.slug === "recover-workflow-run");
    expect(article?.content).toContain("90 秒等待");
    expect(article?.verifiedDate).toBe("2026-10-20");
    expect(article?.content).toContain("/help-center/ba2e5022/r8b-b3-wait-recovered.png");
    expect(article?.content).toContain("/help-center/ba2e5022/r8b-b3-wait-cancelled.png");
    expect(article?.content).not.toContain("/help-center/253ad98a/");
    expect(article?.content).not.toContain("/help-center/6ff70de6/");
    expect(article?.content).toContain("页面能打开不等于等待任务一定能自动恢复");
    expect(article?.content).toContain("不要用“重新运行”代替修复恢复服务");
    expect(article?.content).toContain("不会撤销此前已提交的业务写入");
    expect(article?.content).toContain("不代表全部模型、工具或父子流程都经过真实调用验收");
    expect(article?.content).toContain("本页没有新增批量自动恢复入口");
    expect(article?.content).toContain("批量结束后的其他节点中断，不属于该窗口的恢复保证");
    expect(article?.content).toContain("已派发但结果不确定的请求不能自动重发");
    expect(article?.content).toContain("运行编号可能变化");
    expect(article?.content).not.toMatch(/wf_[a-f0-9]{32}|wft_[a-f0-9]{32}|127\.0\.0\.1/);
    expect(searchHelpContent("恢复服务").some((entry) => entry.id === "recover-workflow-run")).toBe(true);
  });

  it("places every formal article in a first-level index", () => {
    const indexedPaths = new Set(
      helpSections.flatMap((section) => section.items.map((item) => item.to.split("#")[0])),
    );
    helpArticles.forEach((article) => {
      expect(indexedPaths, article.slug).toContain(`/help/${article.slug}`);
    });
  });

  it("keeps qualification examples on their own verified baseline and read-only path", () => {
    const article = helpArticles.find((item) => item.slug === "review-provider-qualification");
    expect(article?.verifiedCommit).toBe("114461d3");
    expect(article?.verifiedDate).toBe("2026-10-08");
    expect(article?.content).toContain("合成数据");
    expect(article?.content).toContain("不要把未知当成已过期");
    expect(article?.content).toContain("健康检查不续期");
    expect(article?.content).toContain("不点击“运行能力认证”");
    expect(article?.content).toContain("认证不自动启用路由");
    for (const state of ["unknown", "expired", "renewed"]) {
      expect(article?.content).toContain(`/help-center/114461d3/provider-qualification-${state}.png`);
    }
    const recovery = helpArticles.find((item) => item.slug === "recover-unavailable-feature");
    expect(recovery?.content).toContain("/help/review-provider-qualification");
    expect(recovery?.content).not.toContain("/help-center/114461d3/");
    expect(searchHelpContent("资格提示").some((item) => item.id === article?.slug)).toBe(true);
  });

  it("keeps managed catalog evidence separate from older qualification screenshots", () => {
    const article = helpArticles.find((item) => item.slug === "check-managed-catalog");
    expect(article?.verifiedCommit).toBe("e5a808a6");
    expect(article?.verifiedDate).toBe("2026-10-09");
    expect(article?.content).toContain("/help-center/e5a808a6/provider-catalog-admission.png");
    expect(article?.content).toContain("合成数据");
    expect(article?.content).toContain("不发送模型请求");
    expect(article?.content).toContain("另一个入口可用不能代替本入口的检查");
    expect(article?.content).toContain("contract_verified");
    expect(article?.content).not.toContain("/help-center/114461d3/");
  });

  it("separates attachment preparation from real vision acceptance", () => {
    const article = helpArticles.find((item) => item.slug === "prepare-vision-evaluation");
    expect(article?.verifiedCommit).toBe(metaPlannerVisionBaseline.commit);
    expect(article?.verifiedDate).toBe(metaPlannerVisionBaseline.date);
    expect(article?.content).toContain("真实模型生成、视觉调用和完整评测仍需单独验证");
    expect(article?.content).toContain("不会在重启后自动重发");
    expect(article?.content).toContain("手工评测集不要求生成校准");
    expect(searchHelpContent("视觉评测").some((item) => item.id === article?.slug)).toBe(true);
  });

  it("makes the manual RPG speech guide discoverable with bounded steps and current screenshots", () => {
    const article = helpArticles.find(item => item.slug === "listen-rpg-story")!;
    expect(article.verifiedCommit).toBe("ae67eb25");
    expect(searchHelpContent("沉浸语音").some(item => item.id === article.slug)).toBe(true);
    expect(article.content.match(/^\d+\. /gm)).toHaveLength(7);
    for (const heading of ["完成结果", "适用对象", "开始前", "真实范例", "操作步骤", "常见问题", "限制", "下一步"]) expect(article.content).toContain(`## ${heading}`);
    expect(article.content).toContain("不会自动重发");
    expect(article.content).toContain("可能产生费用");
    const images = [...article.content.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
    expect(images.map(image => image[2])).toEqual([
      "/help-center/ae67eb25/common-voices.png",
      "/help-center/fefc14b0/speech-generate.png",
      "/help-center/fefc14b0/speech-history.png",
      "/help-center/fefc14b0/speech-mobile.png",
    ]);
  });

  it("indexes the character proposal guide and its reviewed screenshots", () => {
    const guide = helpArticles.find((article) => article.slug === "review-character-proposals");
    expect(guide?.verifiedCommit).toBe("15ea26ca");
    expect(guide?.content).toContain("/help-center/15ea26ca/character-proposal-review.png");
    expect(guide?.content).toContain("/help-center/15ea26ca/character-partial-recovery.png");
    expect(searchHelpContent("记忆提案").some((entry) => entry.id === guide?.slug)).toBe(true);
    expect(helpSections.flatMap((section) => section.items).some((item) => item.to === "/help/review-character-proposals")).toBe(true);
  });

  it("keeps operational articles within the required structure and step count", () => {
    helpArticles.filter((article) => ["tutorial", "how-to"].includes(article.contentType)).forEach((article) => {
      ["完成结果", "适用对象", "开始前", "真实范例", "操作步骤", "常见问题", "限制", "下一步"].forEach((heading) => expect(article.content, `${article.slug}: ${heading}`).toContain(`## ${heading}`));
      const steps = article.content.match(/^\d+\. /gm) ?? [];
      expect(steps.length).toBeGreaterThanOrEqual(5);
      expect(steps.length).toBeLessThanOrEqual(8);
    });
  });

  it("keeps the RAG content-contract explanation decision-complete", () => {
    const article = helpArticles.find((item) => item.slug === "understand-rag-content-contract");
    expect(article).toBeDefined();
    [
      "开始前",
      "权限、费用与数据影响",
      "真实范例",
      "常见问题",
      "限制",
      "下一步",
    ].forEach((heading) => {
      expect(article?.content, heading).toContain(`## ${heading}`);
    });
    expect(article?.content).toContain("不构成任何真实模型质量或费用证据");
    expect(article?.content).toContain("等待流水线处理");
    expect(article?.content).toContain("## 预览一个诊断候选");
    expect(article?.content).toContain("候选就绪");
    expect(article?.content).toContain("打开流水线画布");
    expect(article?.content).toContain(`/help-center/${ragContentContractBaseline.commit}/rag-estimated-token-budget.png`);
    expect(article?.content).toContain(`/help-center/${ragContentContractBaseline.commit}/rag-diagnostic-candidate.png`);
    expect(article?.content).toContain(`/help-center/${ragContentContractBaseline.commit}/rag-parser-degraded.png`);
    expect(article?.content).toContain("rag_layout_degraded");
    expect(article?.content).toContain("scanned_pdf_requires_ocr");
    expect(article?.content).not.toContain("解析合同尚未完成");
  });

  it("finds the optional RPG branch guide and preserves permission and budget boundaries", () => {
    expect(searchHelpContent("分支存档").some((entry) => entry.id === "branch-rpg-story")).toBe(true);
    const guide = helpArticles.find((article) => article.slug === "branch-rpg-story");
    expect(guide?.relatedRoutes).toContain("/rpg/plugins");
    expect(guide?.content).toContain("安装与会话启用是两个动作");
    expect(guide?.content).toContain("不会增加额度");
    expect(guide?.content).toContain("恢复创建结果");
    const topic = helpModules.flatMap((module) => module.topics).find((item) => item.id === "rpg");
    expect(topic?.points.join(" ")).not.toContain("每卡本轮一次");
  });

  it("finds the slime opening guide from the story library", () => {
    const guide = helpArticles.find((item) => item.slug === "play-slime-card");
    expect(guide?.verifiedCommit).toBe("a6bd8538");
    expect(guide?.relatedRoutes).toContain("/rpg/slime");
    expect(searchHelpContent("史莱姆").some((item) => item.id === guide?.slug)).toBe(true);
  });

  it("finds the modern life guide from its card name", () => {
    const guide = helpArticles.find((item) => item.slug === "play-modern-life-card");
    expect(guide?.verifiedCommit).toBe("5dd2df2b");
    expect(guide?.relatedRoutes).toContain("/rpg/modern-life");
    expect(searchHelpContent("现代超真实人生").some((item) => item.id === guide?.slug)).toBe(true);
  });

  it("documents the verified Harry Potter cover and save compatibility without claiming new model calls", () => {
    const article = helpArticles.find((item) => item.slug === "play-harry-potter-card");
    expect(article?.verifiedCommit).toBe("c9db3034");
    expect(article?.content).toContain("/help-center/c9db3034/harry-potter-cover.png");
    expect(article?.content).toContain("不会增加或重置调用额度");
    expect(article?.content).toContain("没有新增真实模型调用");
    expect(article?.content).toContain("小蓝鱼旧会话保持创建时绑定的提示词");
  });

  it("uses descriptive alt text and the latest screenshot baseline", () => {
    const historicalCaptures: Record<string, string[]> = {
      "create-single-character-card": [
        "/help-center/92849f31/character-library.png",
        "/help-center/92849f31/character-editor.png",
        "/help-center/92849f31/character-preview.png"
      ],
      "use-character-group-chat": [
        "/help-center/0d0a909a/character-group-history.png",
        "/help-center/0d0a909a/character-group-round.png",
        "/help-center/92849f31/character-group-create.png",
        "/help-center/92849f31/character-group-chat.png",
        "/help-center/92849f31/character-group-mobile.png"
      ],
      "branch-rpg-story": [
        "/help-center/425ff762/plugin-upgrade-confirm.png",
        "/help-center/425ff762/plugin-upgrade-complete.png"
      ],
      "listen-rpg-story": [
        "/help-center/fefc14b0/speech-generate.png",
        "/help-center/fefc14b0/speech-history.png",
        "/help-center/fefc14b0/speech-mobile.png"
      ],
      "manage-rpg-history": [
        "/help-center/d9dd7094/failed-turn-actions.png",
        "/help-center/d9dd7094/delete-turn-confirm.png",
        "/help-center/fbe65f12/regen.png"
      ],
      "play-harry-potter-card": [
        "/help-center/a237f26f/harry-potter-card.png"
      ],
      "play-medieval-card": [
        "/help-center/0a68bfd4/medieval-century.png"
      ],
      "play-rpg-cards": [
        "/help-center/fc844992/rpg-hall-version-mod.png",
        "/help-center/fc844992/rpg-hall-raw-shelf.png",
        "/help-center/d9dd7094/rpg-library-desktop-final.png",
        "/help-center/0dfd2bd5/type-moon-opening.png",
        "/help-center/d9dd7094/rpg-library-covers-clean.png",
        "/help-center/d9dd7094/rpg-library-mobile-clean.png",
        "/help-center/8a2a4f77/american-horror-opening.png"
      ],
      "publish-rpg-work": [
        "/help-center/0cb019df/rpg-published-player.png"
      ],
      "use-rpg-voice-library": [
        "/help-center/c187d01e/voice-library.png",
        "/help-center/c187d01e/voice-create.png"
      ],
      "review-specialized-models": [
        "/help-center/0de311ec/openrouter-image-model.png",
        "/help-center/0de311ec/openrouter-specialized-models.png"
      ]
    };
    helpArticles.forEach((article) => {
      const images = [...article.content.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
      for (const image of images) expect(image[1].trim(), article.slug).not.toBe("");
      const prior = images.map(image => image[2])
        .filter(path => !path.startsWith(`/help-center/${article.verifiedCommit}/`));
      expect(prior.sort(), article.slug).toEqual([...(historicalCaptures[article.slug] ?? [])].sort());
    });
    expect(helpArticles.find((article) => article.slug === "start-with-a-model")?.content).toContain("/help-center/e3ac4555/qwen38-0902-add-image-menu.png");
    expect(helpArticles.find((article) => article.slug === "create-repeatable-agent")?.content).toContain("/help-center/b5e0e85e/agent-create-form.png");
    expect(helpArticles.find((article) => article.slug === "create-repeatable-agent")?.content).toContain("/help-center/b5e0e85e/agent-preflight-ready.png");
    expect(helpArticles.find((article) => article.slug === "build-first-workflow")?.content).toContain("/help-center/b5e0e85e/workflow-default-template.png");
    expect(helpArticles.find((article) => article.slug === "build-first-workflow")?.content).toContain("/help-center/b5e0e85e/workflow-draft-saved.png");
    expect(helpArticles.find((article) => article.slug === "recover-unavailable-feature")?.content).toContain("/help-center/ae284fbb/provider-audio-certification-evidence.png");
  });

  it("searches formal articles, indexes, modules, and second-level topics", () => {
    expect(searchHelpContent("Qwen3.8 Max").some((entry) => entry.id === "start-with-a-model")).toBe(true);
    expect(searchHelpContent("配置").some((entry) => entry.id === "troubleshooting")).toBe(true);
    expect(searchHelpContent("RAG").some((entry) => entry.id === "workspace/rag")).toBe(true);
    const ragTopic = helpModules.find((module) => module.id === "workspace")?.topics.find((topic) => topic.id === "rag");
    expect(ragTopic?.verifiedCommit).toBe(ragContentContractBaseline.commit);
    expect(ragTopic?.verifiedDate).toBe(ragContentContractBaseline.date);
    expect(ragTopic?.points).toContain("第一次进入时，先选择“新建知识库”并填写名称");
    expect(ragTopic?.points).toContain("文档上传只保存来源；还需保存流水线草稿并显式执行候选，当前新候选仅供诊断，不能用于活动回答");
    expect(ragTopic?.points.join(" ")).not.toMatch(/Formal|Gold|anchor|回执|阈值/);
    expect(ragTopic?.points).toContain("新建草稿默认使用模型无关的估算 Token 预算，标题加入索引和上下文后也计入预算");
    expect(ragTopic?.points).toContain("可按页面能力构建 vector、fulltext 或 hybrid 诊断候选；解析合同完成前不能首次激活或晋级");
    expect(ragTopic?.points).toContain("旧字符或不完整内容合同保持历史只读；只有曾激活版本可回滚，不能首次激活或晋级");
    expect(searchHelpContent("Science").some((entry) => entry.id === "experimental/science")).toBe(true);
    expect(searchHelpContent("专家团").some((entry) => entry.id === "agents/expert-team")).toBe(true);
    expect(searchHelpContent("运行记录").some((entry) => entry.id === "runtime/run-records")).toBe(true);
    expect(searchHelpContent("Review Factory").some((entry) => entry.id === "review-remote-mcp-auth")).toBe(true);
    expect(searchHelpContent("RSS").some((entry) => entry.id === "subscribe-rss-workflow")).toBe(true);
    expect(searchHelpContent("IMAP").some((entry) => entry.id === "subscribe-email-workflow")).toBe(true);
    expect(searchHelpContent("已处理失败").some((entry) => entry.id === "handle-workflow-node-failure")).toBe(true);
    expect(searchHelpContent("发布预检").some((entry) => entry.id === "create-repeatable-agent")).toBe(true);
    expect(searchHelpContent("保存草稿").some((entry) => entry.id === "build-first-workflow")).toBe(true);
    expect(searchHelpContent("路径评测")[0]?.id).toBe("review-meta-planner-branches");
    expect(searchHelpContent("只读刷新模型证据").some((entry) => entry.id === "recover-unavailable-feature")).toBe(true);
    expect(searchHelpContent("受限重试").some((entry) => entry.id === "handle-workflow-node-failure")).toBe(true);
    expect(searchHelpContent("等待重试").some((entry) => entry.id === "handle-workflow-node-failure")).toBe(true);
    expect(searchHelpContent("估算 Token").some((entry) => entry.id === "understand-rag-content-contract")).toBe(true);
    const ids = getHelpSearchEntries().map((entry) => `${entry.kind}:${entry.id}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("recalls content via Chinese synonyms and full-text body", () => {
    // 近义词：日常说法 → 帮助术语
    expect(searchHelpContent("看图").some((entry) => entry.id === "start-with-a-model")).toBe(true);
    expect(searchHelpContent("多步").some((entry) => entry.id === "workspace/workflow")).toBe(true);
    expect(searchHelpContent("收费").some((entry) => entry.id === "check-availability-cost-data")).toBe(true);
    const everydayCostHits = searchHelpContent("花钱");
    expect(everydayCostHits[0]?.id).toBe("check-availability-cost-data");
    expect(everydayCostHits.some((entry) => entry.id === "review-wonder-decisions")).toBe(true);
    expect(everydayCostHits.some((entry) => entry.id === "prepare-scaledown-argon-speech")).toBe(true);
    expect(everydayCostHits.some((entry) => entry.id === "review-assembly-jev")).toBe(true);
    expect(everydayCostHits.length).toBeLessThanOrEqual(11);
    expect(searchHelpContent("运维").some((entry) => entry.id === "runtime")).toBe(true);
    // 全文检索：只出现在正文、不在标题/摘要/关键词的词
    const bodyOnly = searchHelpContent("类型化转换节点").some((entry) => entry.id === "submit-knowledge-proposal");
    expect(bodyOnly).toBe(true);
    // 反向近义词：帮助术语 → 查询
    expect(searchHelpContent("Agent").some((entry) => entry.id === "agents/agent-studio")).toBe(true);
  });

  it("keeps task-oriented search queries precise", () => {
    const cases = [
      { query: "发布前检查", expected: "create-repeatable-agent", forbidden: ["build-first-workflow"] },
      { query: "上传文件会不会外发", expected: "check-availability-cost-data", forbidden: ["models/image-generation"] },
      { query: "工作流保存后怎么运行", expected: "build-first-workflow", forbidden: ["create-repeatable-agent"] },
      { query: "看图片", expected: "start-with-a-model", forbidden: ["models/image-generation"] },
      { query: "生成图片", expected: "models/image-generation", forbidden: ["start-with-a-model"] },
      { query: "外部工具怎么连接", expected: "mcps/connected-registry", forbidden: ["mcps/toolsets"] },
      { query: "工具集在哪里", expected: "mcps/toolsets", forbidden: ["mcps/tool-shelf"] },
      { query: "模型服务连接在哪里", expected: "workspace/settings", forbidden: ["troubleshooting"] },
      { query: "Agent 草稿怎么保存", expected: "create-repeatable-agent", forbidden: ["build-first-workflow"] },
      { query: "工作流节点失败怎么办", expected: "handle-workflow-node-failure", forbidden: ["start-with-a-model"] },
      { query: "功能不可用", expected: "recover-unavailable-feature", forbidden: ["troubleshooting"] },
    ];

    cases.forEach(({ expected, forbidden, query }) => {
      const hits = searchHelpContent(query);
      expect(hits[0]?.id, query).toBe(expected);
      forbidden.forEach((id) => expect(hits.slice(0, 3).map((entry) => entry.id), `${query}: ${id}`).not.toContain(id));
    });
  });

  it("keeps the two closeout tutorials free of unexplained implementation terms", () => {
    const agent = helpArticles.find((article) => article.slug === "create-repeatable-agent")!;
    const workflow = helpArticles.find((article) => article.slug === "build-first-workflow")!;

    expect(agent.content).not.toContain("revision");
    expect(workflow.content).toContain("任务输入框（页面标为 `user_input`）");
    expect(workflow.content).toContain("表示草稿已经保存");
  });

  it("keeps ordinary-user safety and recovery copy free of operator internals", () => {
    const safety = helpArticles.find((article) => article.slug === "check-availability-cost-data")!;
    const recovery = helpArticles.find((article) => article.slug === "recover-unavailable-feature")!;
    expect(`${safety.content}\n${recovery.content}`).not.toMatch(/mmbatch_|local_non_model_fallback|R8[A-F]|Promotion Gate|Formal|Gold|幂等键/);
  });

  it("ranks title and article hits above module and body-only hits", () => {
    // 精确的模型名应优先召回对应教程
    const titleHit = searchHelpContent("Qwen3.8 Max")[0];
    expect(titleHit?.kind).toBe("article");
    expect(titleHit?.id).toBe("start-with-a-model");
    // "Agent" 命中多类内容；任务指南在前，具体主题也应排在模块总页之前
    const agentHits = searchHelpContent("Agent");
    expect(agentHits[0]?.kind).toBe("article");
    expect(agentHits[0]?.id).toBe("choose-model-agent-workflow");
    const studioIdx = agentHits.findIndex((entry) => entry.kind === "topic" && entry.id === "agents/agent-studio");
    const moduleIdx = agentHits.findIndex((e) => e.kind === "module" && e.id === "agents");
    expect(studioIdx).toBeGreaterThan(0);
    expect(moduleIdx).toBeGreaterThan(studioIdx);
    expect(searchHelpContent("智能路由")[0]?.id).toBe("models/smart-router");
  });

  it("suggests alternative task words when nothing matches", () => {
    const suggestions = getHelpSearchSuggestions("不存在的词");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.some((word) => word === "图片" || word === "费用")).toBe(true);
    const synonymSuggestions = getHelpSearchSuggestions("完全无关的看图");
    expect(synonymSuggestions.some((word) => word === "图片" || word === "图片识别")).toBe(true);
  });
});


it("makes the RPG voice input guide searchable with verified offline boundaries", () => {
 const article=helpArticles.find(item=>item.slug==='use-rpg-voice-input')!;
 expect(article.verifiedCommit).toBe('a6563a9b');
 expect(searchHelpContent('语音输入').some(item=>item.id===article.slug)).toBe(true);
 expect(article.content.match(/^\d+\. /gm)).toHaveLength(6);
 for(const text of ['不会自动重发','可能产生费用','尚未验证','60 秒','草稿','额度'])expect(article.content).toContain(text);
 const images=[...article.content.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];expect(images).toHaveLength(3);
 for(const image of images){expect(image[1].trim()).not.toBe('');expect(image[2]).toMatch(/^\/help-center\/a6563a9b\/stt-[a-z]+\.png$/);}
});

it("registers the isolated character group tutorial with exact versions, draft limits and neutral screenshots", () => {
  const guide = helpArticles.find(article => article.slug === "use-character-group-chat")!;
  expect(guide.verifiedCommit).toBe("e01fbd77");
  expect(guide.verifiedDate).toBe("2026-11-26");
  expect(guide.content.match(/^\d+\. /gm)).toHaveLength(7);
  for (const text of ["用此版本创建群聊", "不会增加", "结果未知", "当前浏览器标签页", "不调用真实模型", "旧群聊", "真实手机"]) expect(guide.content).toContain(text);
  const images = [...guide.content.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
  expect(images.map(image => image[2]).sort()).toEqual([
    "/help-center/0d0a909a/character-group-history.png",
    "/help-center/0d0a909a/character-group-round.png",
    "/help-center/92849f31/character-group-chat.png",
    "/help-center/92849f31/character-group-create.png",
    "/help-center/92849f31/character-group-mobile.png",
    "/help-center/e01fbd77/round-quote.png",
  ]);
  for (const text of ["预览本轮", "停止后续发言", "写旁白", "回看轮次"]) expect(guide.content).toContain(text);
  expect(searchHelpContent("旁白").some(item => item.id === guide.slug)).toBe(true);
  expect(searchHelpContent("角色群聊").some(item => item.id === guide.slug)).toBe(true);
  const single = helpArticles.find(article => article.slug === "create-single-character-card")!;
  expect(single.content).toContain("创建版本");
  expect(single.content).toContain("未保存");
  expect(single.nextSlug).toBe(guide.slug);
  for (const name of ["library-organize", "template-branch"]) expect(single.content).toContain(`/help-center/e01fbd77/${name}.png`);
  expect(searchHelpContent("分支换版").some(item => item.id === single.slug)).toBe(true);
  expect(searchHelpContent("整轮费用").some(item => item.id === guide.slug)).toBe(true);
  for (const article of [single, guide]) {
    for (const heading of ["完成结果", "适用对象", "开始前", "真实范例", "操作步骤", "常见问题", "限制", "下一步"]) expect(article.content).toContain(`## ${heading}`);
    expect(article.content.match(/^\d+\. /gm)).toHaveLength(7);
  }

});
