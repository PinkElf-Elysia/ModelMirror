import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import AgentsPage from "./pages/AgentsPage";
import ChatPage from "./pages/ChatPage";
import ExpertTeamPage from "./pages/ExpertTeamPage";
import McpBrowserPage from "./pages/McpBrowserPage";
import MetaAgentPage from "./pages/MetaAgentPage";
import MatrixOasisPage from "./pages/MatrixOasisPage";
import ModelListPage from "./pages/ModelListPage";
import RuntimeOpsPage from "./pages/RuntimeOpsPage";
import CultivationChat, { SummaryV2Chat } from './pages/CultivationChat';
import HallChatPage from './pages/HallChatPage';
import RpgPage from "./pages/RpgPage";
import RpgPluginsPage from "./pages/RpgPluginsPage";
import StudioHomePage from "./pages/StudioHomePage";
import RagPage from "./pages/RagPage";
import SkillBrowserPage from "./pages/SkillBrowserPage";
import SystemSettingsPage from "./pages/SystemSettingsPage";
import WorkflowClassicPage from "./pages/WorkflowClassicPage";
import WorkflowNativePage from "./pages/WorkflowNativePage";
import XpertChatPage from "./pages/XpertChatPage";
import XpertCreatePage from "./pages/XpertCreatePage";
import XpertStudioIndexPage from "./pages/XpertStudioIndexPage";
import XpertStudioPage from "./pages/XpertStudioPage";
import XpertAppPage from "./pages/XpertAppPage";
import ConversationGoalsPage from "./pages/ConversationGoalsPage";
import KnowledgePipelineCanvasPage from "./pages/KnowledgePipelineCanvasPage";
import KnowledgeEvaluationPage from "./pages/KnowledgeEvaluationPage";
import KnowledgeInboxPage from "./pages/KnowledgeInboxPage";
import AutomationsPage from "./pages/AutomationsPage";
import DataXHomePage from "./pages/DataXHomePage";
import DataXProjectPage from "./pages/DataXProjectPage";
import DataXInboxPage from "./pages/DataXInboxPage";
import DataTablesPage from "./pages/DataTablesPage";
import DataTableDetailPage from "./pages/DataTableDetailPage";
import ToolsetsPage from "./pages/ToolsetsPage";
import PromptProfilesPage from "./pages/PromptProfilesPage";
import PluginsPage from "./pages/PluginsPage";
import XpertEvaluationsPage from "./pages/XpertEvaluationsPage";
import XpertEvolutionPage from "./pages/XpertEvolutionPage";
import AgentWorkbenchPage from "./pages/AgentWorkbenchPage";
import AgentConfigPage from "./pages/AgentConfigPage";
import HelpArticlePage from "./pages/HelpArticlePage";
import HelpCenterPage from "./pages/HelpCenterPage";
import DecisionPage from "./pages/DecisionPage";
import ScaleDownPage from "./pages/ScaleDownPage";

function ContractChatPage() {
  const { modelId = "" } = useParams();
  if (modelId === "scaledown/summarize" || modelId === "scaledown/extract") {
    return <Navigate replace to={`/scaledown/${encodeURIComponent(modelId)}`} />;
  }
  return <ChatPage />;
}

const CodingPage = lazy(() => import("./pages/CodingPage"));
const SkillCreatorIndexPage = lazy(() => import("./pages/SkillCreatorIndexPage"));
const SkillCreatorStudioPage = lazy(() => import("./pages/SkillCreatorStudioPage"));
const SkillLocalImportIndexPage = lazy(
  () => import("./pages/SkillLocalImportIndexPage"),
);
const SkillLocalImportDetailPage = lazy(
  () => import("./pages/SkillLocalImportDetailPage"),
);
const SkillRerankGovernancePage = lazy(
  () => import("./pages/SkillRerankGovernancePage"),
);

function CodingPageFallback() {
  return (
    <main className="museum-grid flex min-h-screen items-center justify-center px-4 text-slate-100">
      <div className="w-full max-w-xl rounded-lg bg-ink-950/72 p-6">
        <div className="h-4 w-40 animate-pulse rounded bg-white/10" />
        <div className="mt-4 h-8 w-64 max-w-full animate-pulse rounded bg-white/10" />
        <div className="mt-5 h-24 animate-pulse rounded bg-white/[0.065]" />
      </div>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Navigate replace to="/models" />} path="/" />
      <Route element={<ModelListPage />} path="/models" />
      <Route element={<StudioHomePage />} path="/studio" />
      <Route element={<RpgPage />} path="/rpg" />
      <Route element={<RpgPluginsPage />} path="/rpg/plugins" />
      <Route element={<SummaryV2Chat />} path="/rpg/:cardId/chat/summary/:id" />
      <Route element={<CultivationChat />} path="/rpg/cultivation/chat/:mode/:id" />
      <Route element={<HallChatPage />} path="/rpg/hall/:workId/:versionId/chat/:sessionId?" />
      <Route element={<RpgPage />} path="/rpg/:cardId/chat/:sessionId" />
      <Route element={<RpgPage />} path="/rpg/:cardId/editor" />
      <Route element={<RpgPage />} path="/rpg/:cardId" />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <CodingPage />
          </Suspense>
        }
        path="/coding"
      />
      <Route element={<AgentsPage />} path="/agents" />
      <Route element={<AgentWorkbenchPage />} path="/agents/workbench" />
      <Route
        element={<AgentConfigPage />}
        path="/agents/workbench/agents/:agentId"
      />
      <Route element={<MetaAgentPage />} path="/agents/meta-agent" />
      <Route element={<XpertStudioIndexPage />} path="/agents/studio" />
      <Route element={<XpertCreatePage />} path="/agents/studio/new" />
      <Route element={<XpertStudioPage />} path="/agents/studio/:xpertId" />
      <Route element={<XpertChatPage />} path="/agents/xpert/:xpertId/chat" />
      <Route element={<XpertAppPage />} path="/apps/:appSlug" />
      <Route element={<ConversationGoalsPage />} path="/agents/goals" />
      <Route element={<ConversationGoalsPage />} path="/agents/goals/:goalId" />
      <Route element={<XpertEvaluationsPage />} path="/agents/evaluations" />
      <Route element={<XpertEvaluationsPage />} path="/agents/evaluations/:runId" />
      <Route element={<XpertEvolutionPage />} path="/agents/evolution" />
      <Route element={<XpertEvolutionPage />} path="/agents/evolution/:runId" />
      <Route element={<AutomationsPage />} path="/agents/automations" />
      <Route element={<DataXHomePage />} path="/datax" />
      <Route element={<DataXInboxPage />} path="/datax/:projectId/inbox" />
      <Route element={<DataXProjectPage />} path="/datax/:projectId" />
      <Route element={<DataTablesPage />} path="/data-tables" />
      <Route element={<DataTableDetailPage />} path="/data-tables/:tableId" />
      <Route element={<MatrixOasisPage />} path="/matrix-oasis" />
      <Route element={<ExpertTeamPage />} path="/expert-team" />
      <Route element={<McpBrowserPage />} path="/mcps" />
      <Route element={<ToolsetsPage />} path="/toolsets" />
      <Route element={<SkillBrowserPage />} path="/skills" />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <SkillCreatorIndexPage />
          </Suspense>
        }
        path="/skills/create"
      />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <SkillCreatorStudioPage />
          </Suspense>
        }
        path="/skills/create/:sessionId"
      />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <SkillLocalImportIndexPage />
          </Suspense>
        }
        path="/skills/import"
      />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <SkillLocalImportDetailPage />
          </Suspense>
        }
        path="/skills/import/:importId"
      />
      <Route
        element={
          <Suspense fallback={<CodingPageFallback />}>
            <SkillRerankGovernancePage />
          </Suspense>
        }
        path="/skills/rerank"
      />
      <Route element={<RuntimeOpsPage />} path="/runtime" />
      <Route element={<PromptProfilesPage />} path="/prompts" />
      <Route element={<PluginsPage />} path="/plugins" />
      <Route element={<RagPage />} path="/rag" />
      <Route element={<KnowledgePipelineCanvasPage />} path="/rag/:kbId/pipeline" />
      <Route element={<KnowledgeEvaluationPage />} path="/rag/:kbId/evaluation" />
      <Route element={<KnowledgeInboxPage />} path="/rag/:kbId/inbox" />
      <Route element={<ContractChatPage />} path="/chat/:modelId" />
      <Route element={<DecisionPage />} path="/decisions/:modelId" />
      <Route element={<ScaleDownPage />} path="/scaledown/:modelId" />
      <Route element={<WorkflowClassicPage />} path="/workflow" />
      <Route element={<WorkflowClassicPage />} path="/workflow/:id" />
      <Route element={<WorkflowClassicPage />} path="/workflow/classic" />
      <Route element={<WorkflowClassicPage />} path="/workflow/classic/:id" />
      <Route element={<WorkflowNativePage />} path="/workflow-native" />
      <Route element={<WorkflowNativePage />} path="/workflow-native/:id" />
      <Route element={<SystemSettingsPage />} path="/settings" />
      <Route element={<HelpCenterPage />} path="/help" />
      <Route element={<HelpArticlePage />} path="/help/sections/:sectionId" />
      <Route element={<Navigate replace to="/help/modules/agents/expert-team" />} path="/help/modules/expert-team" />
      <Route element={<HelpArticlePage />} path="/help/modules/:moduleId" />
      <Route element={<HelpArticlePage />} path="/help/modules/:moduleId/:topicId" />
      <Route element={<HelpArticlePage />} path="/help/:slug" />
      <Route element={<Navigate replace to="/models" />} path="*" />
    </Routes>
  );
}
