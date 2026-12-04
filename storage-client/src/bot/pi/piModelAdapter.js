import { AuthStorage, ModelRegistry } from "@mariozechner/pi-coding-agent";
import {
  getDefaultMultimodalModelName,
  getDefaultTextModelName,
  getProviderConnectionConfig
} from "../tools/llmClient.js";

const DEFAULT_CONTEXT_WINDOW = 128000;
const DEFAULT_MAX_TOKENS = 4096;

/**
 * Default OpenAI-compatible flags tested against local relay and third-party gateways.
 */
export function buildOpenAiCompatFlags(provider = "") {
  return {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: false,
    supportsUsageInStreaming: true,
    maxTokensField: "max_tokens",
    ...(provider === "xunfei" ? { supportsStrictMode: false } : {})
  };
}

/**
 * Resolves the active model and creates an isolated AuthStorage + ModelRegistry for a Pi session.
 */
export function resolvePiModelConfig({
  modelOverride = "",
  defaultTextModel = "",
  defaultMultimodalModel = "",
  visionRequest = false
} = {}) {
  const mode = visionRequest ? "multimodal" : "text";
  const candidateRef = String(
    modelOverride
      || (visionRequest
        ? (defaultMultimodalModel || getDefaultMultimodalModelName() || defaultTextModel || getDefaultTextModelName())
        : (defaultTextModel || getDefaultTextModelName()))
      || ""
  ).trim();

  if (!candidateRef) {
    throw new Error(
      visionRequest
        ? "COPILOT_MULTIMODAL_MODEL, COPILOT_MODEL, XUNFEI_MULTIMODAL_MODEL, XFYUN_MULTIMODAL_MODEL, XUNFEI_MODEL, XFYUN_MODEL, ARK_MULTIMODAL_MODEL, ARK_MODEL, ARK_ENDPOINT_ID, or OPENAI_MULTIMODAL_MODEL is required for multimodal AI bot"
        : "COPILOT_MODEL, XUNFEI_MODEL, XFYUN_MODEL, ARK_MODEL, ARK_ENDPOINT_ID, or OPENAI_MODEL is required for text AI bot"
    );
  }

  const connection = getProviderConnectionConfig(candidateRef, mode);
  if (!connection.modelId) {
    throw new Error("未解析出有效的 AI modelId，请先通过 @ai /models 检查模型配置");
  }

  const contextWindow = Number(connection.contextLimit) > 0 ? Number(connection.contextLimit) : DEFAULT_CONTEXT_WINDOW;
  const maxTokens = Math.min(8192, Math.max(DEFAULT_MAX_TOKENS, Math.floor(contextWindow / 8)));
  const authStorage = AuthStorage.inMemory();
  authStorage.setRuntimeApiKey(connection.provider, connection.apiKey);

  const modelRegistry = ModelRegistry.inMemory(authStorage);
  modelRegistry.registerProvider(connection.provider, {
    baseUrl: connection.baseUrl,
    apiKey: "RUNTIME_API_KEY",
    api: "openai-completions",
    ...(connection.extraHeaders ? { headers: connection.extraHeaders } : {}),
    models: [
      {
        id: connection.modelId,
        name: connection.modelId,
        api: "openai-completions",
        reasoning: false,
        input: ["text", "image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow,
        maxTokens,
        compat: buildOpenAiCompatFlags(connection.provider)
      }
    ]
  });

  const model = modelRegistry.find(connection.provider, connection.modelId);
  if (!model) {
    throw new Error(`无法在 Pi ModelRegistry 中注册模型: ${connection.modelRef}`);
  }

  return {
    model,
    authStorage,
    modelRegistry,
    provider: connection.provider,
    modelId: connection.modelId,
    modelRef: connection.modelRef,
    contextLimit: connection.contextLimit ?? contextWindow
  };
}
