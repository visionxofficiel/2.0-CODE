import type { ChatMessage, ToolCall, Usage } from "@twocode/schema"
import type { ResolvedConfig } from "./config"
import { chatGPTAccessToken } from "./chatgpt"

export interface ProviderToolDef {
  type: "function"
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ProviderRequest {
  config: ResolvedConfig
  messages: ChatMessage[]
  tools: ProviderToolDef[]
  signal?: AbortSignal
}

export interface ProviderResult {
  content: string
  reasoning: string
  toolCalls: ToolCall[]
  usage: Usage
  finishReason: string
}

export type ProviderDelta =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "done"; result: ProviderResult }

export class ProviderError extends Error {
  readonly status?: number
  readonly provider: string
  readonly retryable: boolean

  constructor(message: string, options: { status?: number; provider: string; retryable?: boolean; cause?: unknown }) {
    super(message)
    this.name = "ProviderError"
    this.status = options.status
    this.provider = options.provider
    this.retryable = options.retryable ?? false
    this.cause = options.cause
  }
}

interface AccumulatedToolCall {
  id: string
  name: string
  arguments: string
  extraContent?: Record<string, unknown>
}

type UserContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }

function messageContent(message: ChatMessage): unknown {
  return (message as ChatMessage & { content: string | UserContentPart[] | null }).content
}

function responsesContent(content: unknown): unknown {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return content
  return content.map((part) => {
    if (!part || typeof part !== "object") return part
    const item = part as Record<string, unknown>
    if (item.type === "text" && typeof item.text === "string") return { type: "input_text", text: item.text }
    if (item.type === "image_url") {
      const image = item.image_url as { url?: unknown } | undefined
      if (typeof image?.url === "string") return { type: "input_image", image_url: image.url }
    }
    return part
  })
}

function mergeExtra(
  current: Record<string, unknown> | undefined,
  incoming: unknown,
): Record<string, unknown> | undefined {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return current
  return { ...(current ?? {}), ...(incoming as Record<string, unknown>) }
}

function errorMessageFromBody(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    if (typeof parsed.error === "string") return parsed.error
    if (parsed.error && typeof parsed.error.message === "string") return parsed.error.message
    if (typeof parsed.message === "string") return parsed.message
  } catch {
    // Keep raw body below.
  }
  return text.slice(0, 500)
}

function errorCodeFromBody(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const error = parsed.error
    if (error && typeof error === "object" && !Array.isArray(error)) {
      const inner = error as Record<string, unknown>
      const code = typeof inner.type === "string" ? inner.type : typeof inner.code === "string" ? inner.code : undefined
      return code?.trim() || undefined
    }
    const code = typeof parsed.type === "string" ? parsed.type : typeof parsed.code === "string" ? parsed.code : undefined
    return code?.trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * Indices lisibles ajoutés au message d'erreur HTTP du fournisseur.
 * Les types d'erreur OpenRoute (`insufficient_credit`, `free_tier_limit_exceeded`,
 * `rate_limit`, `auth`) sont documentés sur https://openroute.cyberneurova.com/docs#errors.
 */
export function providerErrorHint(
  config: Pick<ResolvedConfig, "provider" | "apiKeySource" | "model" | "baseURL">,
  status: number,
  code?: string,
): string {
  const cyber = config.provider === "cyberneurova" || config.provider === "cyberneurova-plan"
  if (cyber && (status === 402 || code === "insufficient_credit")) {
    return " Crédit OpenRoute insuffisant : rechargez votre crédit sur https://openroute.cyberneurova.com/account/billing ou réduisez max_tokens."
  }
  if (cyber && status === 429 && code === "free_tier_limit_exceeded") {
    return " Limite du modèle gratuit atteinte : réessayez plus tard ou choisissez un modèle payant."
  }
  if (status === 401 || status === 403) {
    if (cyber && config.provider === "cyberneurova-plan") {
      return " Vérifiez la clé harness CyberNeurova (plan Pro/Pro Max) : variable CYBERNEUROVA_HARNESS_KEY ou `2code auth login cyberneurova-plan`."
    }
    if (cyber) {
      return " Vérifiez la clé API OpenRoute (sk-cnor-…) : variable OPENROUTE_API_KEY ou `2code auth login cyberneurova`."
    }
    return ` Vérifiez la clé API (${config.apiKeySource}) pour ${config.provider}.`
  }
  if (status === 404) {
    return ` Vérifiez le modèle "${config.model}" et la baseURL ${config.baseURL}.`
  }
  if (status === 429) {
    return " Quota ou limite de débit atteint, réessayez plus tard."
  }
  return ""
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException("Aborted", "AbortError"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

async function requestCompletion(
  request: ProviderRequest,
  attempt: number,
): Promise<Response> {
  const { config, messages, tools, signal } = request
  const url = `${config.baseURL.replace(/\/+$/, "")}/chat/completions`
  const providerMessages = messages.map((message) =>
    message.role === "user" ? { ...message, content: messageContent(message) } : message,
  )
  const body: Record<string, unknown> = {
    model: config.model,
    messages: providerMessages,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (tools.length > 0) {
    body.tools = tools
    body.tool_choice = "auto"
  }
  if (typeof config.temperature === "number") body.temperature = config.temperature
  if (typeof config.maxTokens === "number") body.max_tokens = config.maxTokens

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    ...config.headers,
  }
  if (config.apiKey && config.apiKey !== "keyless") headers.Authorization = `Bearer ${config.apiKey}`

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeoutMs)
  const onUserAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener("abort", onUserAbort, { once: true })
  }

  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onUserAbort)
    const aborted = signal?.aborted === true
    if (!aborted && attempt < 2 && timedOut) {
      await sleep(600 * (attempt + 1), signal)
      return requestCompletion(request, attempt + 1)
    }
    if (aborted) throw new DOMException("Aborted", "AbortError")
    if (timedOut) {
      throw new ProviderError(
        `Délai dépassé (${config.timeoutMs} ms) en contactant ${url}.`,
        { provider: config.provider, retryable: true, cause: error },
      )
    }
    throw new ProviderError(
      `Impossible de joindre ${url} : ${error instanceof Error ? error.message : String(error)}`,
      { provider: config.provider, retryable: true, cause: error },
    )
  }
  // Only the connection/headers phase is subject to timeoutMs; streaming may continue longer.
  clearTimeout(timer)

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    const detail = errorMessageFromBody(text) || response.statusText
    const code = errorCodeFromBody(text)
    const hint = providerErrorHint(config, response.status, code)
    // Une limite de modèle gratuit (`free_tier_limit_exceeded`) ne se résout pas en réessayant immédiatement.
    const retryable = isRetryableStatus(response.status) && code !== "free_tier_limit_exceeded"
    if (attempt < 2 && retryable) {
      await sleep(800 * (attempt + 1), signal)
      return requestCompletion(request, attempt + 1)
    }
    throw new ProviderError(`HTTP ${response.status} (${config.provider}): ${detail}${hint}`, {
      status: response.status,
      provider: config.provider,
      retryable,
    })
  }
  return response
}

export async function* streamChat(request: ProviderRequest): AsyncGenerator<ProviderDelta, void, void> {
  if (request.config.provider === "chatgpt") {
    yield* streamChatGPT(request)
    return
  }
  const { config, signal } = request
  const response = await requestCompletion(request, 0)
  const contentType = response.headers.get("content-type") ?? ""

  const toolState = new Map<number, AccumulatedToolCall>()
  const toolKeyByID = new Map<string, number>()
  const lastToolKeyByIndex = new Map<number, number>()
  let nextToolKey = 0
  const orderedToolKeys: number[] = []
  let content = ""
  let reasoning = ""
  let finishReason = ""
  const usage: Usage = { input: 0, output: 0 }
  let sawToolCall = false

  const updateUsage = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return
    const u = raw as Record<string, unknown>
    if (typeof u.prompt_tokens === "number") usage.input = u.prompt_tokens
    if (typeof u.completion_tokens === "number") usage.output = u.completion_tokens
  }

  const applyToolDelta = (rawCalls: unknown) => {
    if (!Array.isArray(rawCalls)) return
    for (let i = 0; i < rawCalls.length; i++) {
      const raw = rawCalls[i] as Record<string, unknown>
      if (!raw || typeof raw !== "object") continue
      const rawIndex = typeof raw.index === "number" ? raw.index : i
      const rawId = typeof raw.id === "string" && raw.id ? raw.id : ""

      let key: number
      if (rawId && toolKeyByID.has(rawId)) {
        key = toolKeyByID.get(rawId)!
      } else if (rawId) {
        // A new explicit tool call id always starts a new call, even if the provider
        // reuses the same streaming index (Gemini does this when emitting parallel calls).
        key = nextToolKey++
        toolKeyByID.set(rawId, key)
        lastToolKeyByIndex.set(rawIndex, key)
        toolState.set(key, { id: rawId, name: "", arguments: "" })
        orderedToolKeys.push(key)
      } else if (lastToolKeyByIndex.has(rawIndex)) {
        key = lastToolKeyByIndex.get(rawIndex)!
      } else {
        key = nextToolKey++
        lastToolKeyByIndex.set(rawIndex, key)
        toolState.set(key, { id: "", name: "", arguments: "" })
        orderedToolKeys.push(key)
      }

      const state = toolState.get(key)!
      const fn = raw.function as Record<string, unknown> | undefined
      if (rawId && !state.id) state.id = rawId
      if (fn) {
        if (typeof fn.name === "string" && fn.name) {
          if (!state.name) state.name = fn.name
          else if (fn.name === state.name) {
            // Some providers repeat the full name on subsequent argument chunks.
          } else if (fn.name.startsWith(state.name)) {
            state.name = fn.name
          } else if (!state.name.endsWith(fn.name)) {
            state.name += fn.name
          }
        }
        if (typeof fn.arguments === "string" && fn.arguments) {
          if (!state.arguments) state.arguments = fn.arguments
          else if (fn.arguments !== state.arguments) state.arguments += fn.arguments
        }
      }
      const extra = mergeExtra(state.extraContent, raw.extra_content)
      if (extra) state.extraContent = extra
      sawToolCall = true
    }
  }

  const consumeJsonResponse = async function* (): AsyncGenerator<ProviderDelta, void, void> {
    const data = (await response.json()) as Record<string, unknown>
    updateUsage(data.usage)
    const choices = Array.isArray(data.choices) ? data.choices : []
    const first = (choices[0] ?? {}) as Record<string, unknown>
    const message = (first.message ?? {}) as Record<string, unknown>
    if (typeof message.content === "string" && message.content) {
      content += message.content
      yield { type: "text", delta: message.content }
    }
    if (typeof message.reasoning_content === "string" && message.reasoning_content) {
      reasoning += message.reasoning_content
      yield { type: "reasoning", delta: message.reasoning_content }
    }
    applyToolDelta(message.tool_calls)
    if (typeof first.finish_reason === "string") finishReason = first.finish_reason
  }

  if (!contentType.includes("text/event-stream") || !response.body) {
    try {
      yield* consumeJsonResponse()
    } catch (error) {
      throw new ProviderError(
        `Réponse invalide de ${config.provider}: ${error instanceof Error ? error.message : String(error)}`,
        { provider: config.provider, cause: error },
      )
    }
  } else {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let streamDone = false

    const onAbort = () => {
      void reader.cancel().catch(() => undefined)
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    try {
      while (!streamDone) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newlineIndex = buffer.indexOf("\n")
        while (newlineIndex !== -1) {
          const rawLine = buffer.slice(0, newlineIndex).replace(/\r$/, "")
          buffer = buffer.slice(newlineIndex + 1)
          newlineIndex = buffer.indexOf("\n")
          if (!rawLine || rawLine.startsWith(":")) continue
          if (!rawLine.startsWith("data:")) continue
          const payload = rawLine.slice(5).trim()
          if (!payload) continue
          if (payload === "[DONE]") {
            streamDone = true
            buffer = ""
            break
          }
          let parsed: Record<string, unknown>
          try {
            parsed = JSON.parse(payload) as Record<string, unknown>
          } catch {
            continue
          }
          updateUsage(parsed.usage)
          const choices = Array.isArray(parsed.choices) ? parsed.choices : []
          const choice = (choices[0] ?? {}) as Record<string, unknown>
          const delta = (choice.delta ?? choice.message ?? {}) as Record<string, unknown>
          if (typeof delta.content === "string" && delta.content) {
            content += delta.content
            yield { type: "text", delta: delta.content }
          }
          const reasoningDelta =
            typeof delta.reasoning_content === "string"
              ? delta.reasoning_content
              : typeof delta.reasoning === "string"
                ? delta.reasoning
                : ""
          if (reasoningDelta) {
            reasoning += reasoningDelta
            yield { type: "reasoning", delta: reasoningDelta }
          }
          if (delta.tool_calls) applyToolDelta(delta.tool_calls)
          if (typeof choice.finish_reason === "string" && choice.finish_reason) {
            finishReason = choice.finish_reason
          }
        }
      }
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new DOMException("Aborted", "AbortError")
      }
      throw new ProviderError(
        `Flux interrompu (${config.provider}): ${error instanceof Error ? error.message : String(error)}`,
        { provider: config.provider, cause: error, retryable: true },
      )
    } finally {
      signal?.removeEventListener("abort", onAbort)
      try {
        reader.releaseLock()
      } catch {
        // Reader already released.
      }
    }
  }

  const toolCalls: ToolCall[] = orderedToolKeys
    .map((key, position) => ({ key, position, state: toolState.get(key)! }))
    .map(({ position, state }) => {
      const call: ToolCall = {
        id: state.id || `call_${position}_${Math.random().toString(36).slice(2, 10)}`,
        type: "function",
        function: {
          name: state.name,
          arguments: state.arguments || "{}",
        },
      }
      if (state.extraContent) call.extra_content = state.extraContent
      return call
    })
    .filter((call) => call.function.name.length > 0)

  if (finishReason === "length") {
    // Truncated answer; still return what we got, agent can decide to continue later.
  }

  yield {
    type: "done",
    result: {
      content,
      reasoning,
      toolCalls: sawToolCall ? toolCalls : [],
      usage,
      finishReason: finishReason || (toolCalls.length > 0 ? "tool_calls" : "stop"),
    },
  }
}

async function* streamChatGPT(request: ProviderRequest): AsyncGenerator<ProviderDelta, void, void> {
  const { config, messages, tools, signal } = request
  const accessToken = await chatGPTAccessToken()
  const instructions = messages.filter(message => message.role === "system").map(message => message.content).join("\n")
  const input: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === "system") continue
    if (message.role === "user") input.push({ role: "user", content: responsesContent(messageContent(message)) })
    else if (message.role === "assistant") {
      if (message.content) input.push({ role: "assistant", content: message.content })
      for (const toolCall of message.tool_calls ?? []) input.push({ type: "function_call", call_id: toolCall.id, name: toolCall.function.name, arguments: toolCall.function.arguments })
    } else input.push({ type: "function_call_output", call_id: message.tool_call_id, output: message.content })
  }
  const body: Record<string, unknown> = { model: config.model, input, store: false, stream: true }
  if (instructions) body.instructions = instructions
  if (tools.length) input.push({
    type: "additional_tools",
    role: "developer",
    tools: tools.map(t => ({
      type: "function",
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    })),
  })
  const response = await fetch(`${config.baseURL.replace(/\/+$/, "")}/responses`, {
    method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body), signal,
  })
  if (!response.ok) throw new ProviderError(`HTTP ${response.status} (chatgpt): ${errorMessageFromBody(await response.text())}`, { status: response.status, provider: "chatgpt", retryable: isRetryableStatus(response.status) })
  if (!response.body) throw new ProviderError("Flux Responses vide", { provider: "chatgpt" })
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = "", content = "", reasoning = "", completed = false
  const calls = new Map<string, { id: string; name: string; args: string }>()
  const callByItem = new Map<string, { id: string; name: string; args: string }>()
  const usage: Usage = { input: 0, output: 0 }
  const onAbort = () => void reader.cancel().catch(() => undefined)
  signal?.addEventListener("abort", onAbort, { once: true })
  const processLine = (rawLine: string): ProviderDelta | undefined => {
    const line = rawLine.replace(/\r$/, "").trim()
    if (!line.startsWith("data:")) return
    let event: Record<string, unknown>
    try { event = JSON.parse(line.slice(5).trim()) as Record<string, unknown> } catch { return }
    const type = String(event.type ?? ""), delta = typeof event.delta === "string" ? event.delta : ""
    if (type === "response.output_text.delta" && delta) { content += delta; return { type: "text", delta } }
    if ((type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") && delta) { reasoning += delta; return { type: "reasoning", delta } }
    if (type === "response.output_item.added" || type === "response.function_call_arguments.delta" || type === "response.function_call_arguments.done") {
      const item = (event.item ?? {}) as Record<string, unknown>
      const itemID = typeof item.id === "string" ? item.id : typeof event.item_id === "string" ? event.item_id : ""
      const callID = typeof item.call_id === "string" ? item.call_id : typeof event.call_id === "string" ? event.call_id : ""
      let call = (itemID && callByItem.get(itemID)) || (callID && calls.get(callID))
      if (!call && (itemID || callID)) call = { id: callID || itemID, name: "", args: "" }
      if (call) {
        if (callID) call.id = callID
        if (typeof item.name === "string") call.name = item.name
        if (type === "response.output_item.added" && typeof item.arguments === "string") call.args = item.arguments
        if (type === "response.function_call_arguments.delta") call.args += delta
        if (type === "response.function_call_arguments.done" && typeof event.arguments === "string") call.args = event.arguments
        if (itemID) callByItem.set(itemID, call)
        if (callID) calls.set(callID, call)
      }
    } else if (type === "response.completed") {
      completed = true
      const r = (event.response ?? {}) as Record<string, unknown>, u = (r.usage ?? {}) as Record<string, unknown>
      usage.input = typeof u.input_tokens === "number" ? u.input_tokens : 0
      usage.output = typeof u.output_tokens === "number" ? u.output_tokens : 0
    } else if (type === "response.failed" || type === "response.incomplete" || type === "error") {
      const r = (event.response ?? event) as Record<string, unknown>, e = (r.error ?? {}) as Record<string, unknown>
      const detail = String(e.message ?? e.code ?? (type === "response.incomplete" ? "réponse incomplète" : "échec"))
      throw new ProviderError(`Responses ${type}: ${detail}`, { provider: "chatgpt", retryable: type === "response.incomplete" })
    }
  }
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
      const { done, value } = await reader.read()
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let n: number
      while ((n = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, n); buffer = buffer.slice(n + 1)
        const output = processLine(line)
        if (output) yield output
      }
    }
    if (buffer.trim()) {
      const output = processLine(buffer)
      if (output) yield output
    }
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw new DOMException("Aborted", "AbortError")
    if (error instanceof ProviderError) throw error
    throw new ProviderError(`Flux Responses interrompu: ${error instanceof Error ? error.message : String(error)}`, { provider: "chatgpt", retryable: true, cause: error })
  } finally {
    signal?.removeEventListener("abort", onAbort)
    try { reader.releaseLock() } catch { /* Reader already released. */ }
  }
  if (!completed) throw new ProviderError("Flux Responses terminé sans response.completed", { provider: "chatgpt", retryable: true })
  const toolCalls: ToolCall[] = [...new Set(calls.values())].filter(call => call.name).map(call => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.args || "{}" } }))
  yield { type: "done", result: { content, reasoning, toolCalls, usage, finishReason: toolCalls.length ? "tool_calls" : "stop" } }
}
