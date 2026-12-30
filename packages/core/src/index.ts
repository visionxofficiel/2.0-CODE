import { Layer } from "effect"
import { Agent } from "./agent"
import { layer as agentLayer } from "./agent"
import { Bus } from "./bus"
import { layer as busLayer } from "./bus"
import { Database } from "./database"
import { layer as databaseLayer } from "./database"
import { Permission } from "./permission"
import { layer as permissionLayer } from "./permission"
import { Toolbox } from "./tools"
import { layer as toolboxLayer } from "./tools"

export { Agent, AgentError } from "./agent"
export type { AgentService, PromptResult, UndoResult } from "./agent"
export { Bus } from "./bus"
export type { BusService } from "./bus"
export { Database, newMessageID, openDatabase } from "./database"
export type { DatabaseService, CheckpointRecord } from "./database"
export { Permission } from "./permission"
export type { PermissionService } from "./permission"
export { Toolbox, ToolError } from "./tools"
export type { ToolboxService, ToolContext, ToolExecutionResult, ToolRawResult } from "./tools"
export { computerUseEnabled, getModernToolStatus } from "./modern-tools"
export type { ModernToolStatus } from "./modern-tools"
export {
  clearProviderModelsCache,
  discoverProviderModels,
  getCachedProviderModels,
  parseProviderModelsPayload,
  providerModelsCacheKey,
} from "./model-discovery"
export type { DiscoverProviderModelsOptions, ProviderModelsDiscoveryResult } from "./model-discovery"
export { ProviderError, providerErrorHint, streamChat } from "./provider"
export {
  activeChatGPTAccountId,
  chatGPTAccessToken,
  chatGPTStatus,
  listChatGPTAccounts,
  listChatGPTModels,
  loginChatGPT,
  logoutChatGPT,
  readChatGPTSession,
  setActiveChatGPTAccount,
} from "./chatgpt"
export type { ChatGPTAccountInfo, ChatGPTLoginOptions, ChatGPTSession } from "./chatgpt"
export type { ProviderDelta, ProviderRequest, ProviderResult, ProviderToolDef } from "./provider"
export {
  CYBERNEUROVA_ACCOUNT_NOTE,
  CYBERNEUROVA_ACCOUNT_PROVIDER,
  CYBERNEUROVA_CLIENT_ID_HELP,
  CYBERNEUROVA_DEFAULT_MODEL,
  CYBERNEUROVA_FALLBACK_MODELS,
  CYBERNEUROVA_HARNESS_BASE_URL,
  CYBERNEUROVA_OAUTH_ENDPOINTS,
  CYBERNEUROVA_OPENROUTE_BASE_URL,
  CYBERNEUROVA_PROVIDER_API,
  CYBERNEUROVA_PROVIDER_PLAN,
  CyberNeurovaAuthError,
  buildCyberNeurovaAuthorizeUrl,
  clearCyberNeurovaModelsCache,
  createCyberNeurovaPkce,
  createCyberNeurovaState,
  cyberNeurovaAccountPath,
  cyberNeurovaAccountStatus,
  cyberNeurovaChallenge,
  cyberNeurovaModelsCacheKey,
  discoverCyberNeurovaModels,
  loginCyberNeurovaAccount,
  logoutCyberNeurovaAccount,
  mergeCyberNeurovaModels,
  parseCyberNeurovaModelsPayload,
  readCyberNeurovaOAuthConfig,
  refreshCyberNeurovaAccount,
  withCyberNeurovaDefaultModel,
} from "./cyberneurova"
export type {
  BuildCyberNeurovaAuthorizeUrlInput,
  CyberNeurovaAccountSession,
  CyberNeurovaAccountStatus,
  CyberNeurovaBrowserOpener,
  CyberNeurovaDiscoveryOptions,
  CyberNeurovaEndpoints,
  CyberNeurovaIdentity,
  CyberNeurovaLoginOptions,
  CyberNeurovaLogoutOptions,
  CyberNeurovaLogoutResult,
  CyberNeurovaLoopbackFactory,
  CyberNeurovaLoopbackServer,
  CyberNeurovaMode,
  CyberNeurovaModelsResult,
  CyberNeurovaOAuthClientConfig,
  CyberNeurovaPkce,
  CyberNeurovaRefreshOptions,
} from "./cyberneurova"
export { classifyTask, routeTask, TASK_SPECIALISTS } from "./orchestrator"
export type { ModelRoute, RoutingConfig, TaskDomain } from "./config"
export { findWorkspaceAgentsFile, loadProjectInstructions } from "./project-rules"
export type { ProjectInstructions } from "./project-rules"
export { expandCustomCommand, loadCustomCommands, parseCustomCommandFile } from "./custom-commands"
export type { CustomCommand } from "./custom-commands"
export { buildSkillsPrompt, loadSkills } from "./skills"
export type { SkillInfo } from "./skills"
export {
  connectMcpServers,
  exposedMcpToolName,
  loadMcpConfig,
} from "./mcp"
export type {
  McpClient,
  McpConfigResult,
  McpManager,
  McpRemoteServerConfig,
  McpServerConfig,
  McpTool,
  McpToolDefinition,
  McpToolInfo,
} from "./mcp"
export {
  deleteSavedCredential,
  getSavedCredential,
  getSavedCredentialInfo,
  listSavedCredentials,
  setActiveSavedCredential,
  setSavedCredential,
} from "./credentials"
export type {
  SaveCredentialOptions,
  SavedCredentialEntry,
  SavedCredentialInfo,
  SavedCredentialProvider,
} from "./credentials"
export {
  APP_ROOT,
  ConfigError,
  PROVIDERS,
  globalDir,
  listProviders,
  loadFileConfig,
  maskSecret,
  resolveConfig,
} from "./config"
export type { FileConfig, ProviderOverride, ProviderPreset, ResolveConfigOptions, ResolvedConfig } from "./config"

export function makeAppLayer(dbPath?: string) {
  const base = Layer.mergeAll(databaseLayer(dbPath), busLayer)
  const withPermission = permissionLayer.pipe(Layer.provideMerge(base))
  const withToolbox = toolboxLayer.pipe(Layer.provideMerge(withPermission))
  return agentLayer.pipe(Layer.provideMerge(withToolbox))
}

export type AppServices = Agent | Toolbox | Permission | Database | Bus
