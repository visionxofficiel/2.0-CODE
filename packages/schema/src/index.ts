import { z } from "zod"

export const VERSION = "0.1.0"
export const APP_NAME = "2.0 CODE"

export const ProviderIdSchema = z.string().min(1)
export const PermissionModeSchema = z.enum(["ask", "auto", "readonly"])
export type PermissionMode = z.infer<typeof PermissionModeSchema>

export const ImageAttachmentSchema = z.object({
  name: z.string().min(1).max(255),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  data: z.string().min(1).refine((value) => /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value), "Base64 invalide"),
}).superRefine((attachment, ctx) => {
  const decoded = Buffer.from(attachment.data, "base64")
  const bytes = decoded.byteLength
  if (bytes > 8 * 1024 * 1024) ctx.addIssue({ code: "custom", message: "Image supérieure à 8 MiB" })
  const validRaster = attachment.mimeType === "image/png"
    ? decoded.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : attachment.mimeType === "image/jpeg"
      ? decoded[0] === 0xff && decoded[1] === 0xd8 && decoded[2] === 0xff
      : attachment.mimeType === "image/webp"
        ? decoded.toString("ascii", 0, 4) === "RIFF" && decoded.toString("ascii", 8, 12) === "WEBP"
        : decoded.toString("ascii", 0, 3) === "GIF" && (decoded.toString("ascii", 0, 6) === "GIF87a" || decoded.toString("ascii", 0, 6) === "GIF89a")
  if (!validRaster) ctx.addIssue({ code: "custom", message: "Signature image invalide pour le type déclaré" })
})
export type ImageAttachment = z.infer<typeof ImageAttachmentSchema>
export const ImageAttachmentsSchema = z.array(ImageAttachmentSchema).max(4).superRefine((attachments, ctx) => {
  const total = attachments.reduce((sum, item) => sum + Buffer.byteLength(item.data, "base64"), 0)
  if (total > 16 * 1024 * 1024) ctx.addIssue({ code: "custom", message: "Images supérieures à 16 MiB au total" })
})

export const PermissionReplySchema = z.enum(["once", "always", "reject"])
export type PermissionReply = z.infer<typeof PermissionReplySchema>

export const TodoSchema = z.object({
  id: z.number().int().nonnegative(),
  content: z.string(),
  status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
})
export type Todo = z.infer<typeof TodoSchema>

export const ToolCallSchema = z
  .object({
    id: z.string(),
    type: z.literal("function").default("function"),
    function: z.object({
      name: z.string(),
      arguments: z.string(),
    }),
    extra_content: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()
export type ToolCall = z.infer<typeof ToolCallSchema>

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name?: string; content: string }

export interface SessionInfo {
  id: string
  title: string
  workspace: string
  provider: string
  model: string
  permissionMode: PermissionMode
  createdAt: number
  updatedAt: number
  inputTokens: number
  outputTokens: number
  todos: Todo[]
}

export interface MessageInfo {
  id: string
  sessionId: string
  role: "user" | "assistant" | "tool"
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
  name?: string
  createdAt: number
  seq: number
}

export interface PermissionRequest {
  id: string
  sessionID: string
  tool: string
  title: string
  input: Record<string, unknown>
  message: string
}

export interface PermissionDecision {
  id: string
  sessionID: string
  tool: string
  reply: PermissionReply
  createdAt: number
}

export const CreateSessionInputSchema = z.object({
  title: z.string().optional(),
  workspace: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  permissionMode: PermissionModeSchema.optional(),
})
export type CreateSessionInput = z.infer<typeof CreateSessionInputSchema>

export const PromptInputSchema = z.object({
  prompt: z.string().min(1),
  attachments: ImageAttachmentsSchema.optional(),
})
export type PromptInput = z.infer<typeof PromptInputSchema>

export const PermissionReplyInputSchema = z.object({
  reply: PermissionReplySchema,
})
export type PermissionReplyInput = z.infer<typeof PermissionReplyInputSchema>

export const UpdateSessionInputSchema = z.object({
  title: z.string().optional(),
  permissionMode: PermissionModeSchema.optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
})
export type UpdateSessionInput = z.infer<typeof UpdateSessionInputSchema>

export interface EventMap {
  "server.connected": Record<string, never>
  "session.created": { session: SessionInfo }
  "session.updated": { session: SessionInfo }
  "session.deleted": { sessionID: string }
  "session.idle": { sessionID: string }
  "session.error": { sessionID: string; error: string }
  "session.aborted": { sessionID: string }
  "session.compacted": { sessionID: string }
  "message.user": { sessionID: string; message: MessageInfo }
  "message.started": { sessionID: string; messageID: string }
  "message.delta": { sessionID: string; messageID: string; delta: string }
  "reasoning.delta": { sessionID: string; messageID: string; delta: string }
  "message.completed": { sessionID: string; message: MessageInfo }
  "tool.started": {
    sessionID: string
    messageID: string
    toolCallID: string
    tool: string
    input: Record<string, unknown>
  }
  "tool.completed": {
    sessionID: string
    messageID: string
    toolCallID: string
    tool: string
    output: string
    isError: boolean
    title?: string
  }
  "permission.asked": { sessionID: string; request: PermissionRequest }
  "permission.replied": { sessionID: string; permissionID: string; reply: PermissionReply }
  "todo.updated": { sessionID: string; todos: Todo[] }
  "file.edited": { sessionID: string; path: string; action: "created" | "edited" }
  "undo.completed": { sessionID: string; path: string | null; action: "restored" | "removed" | "none" }
  "agent.step": { sessionID: string; step: number }
  "agent.progress": { sessionID: string; step: number; message: string }
  "agent.status": {
    sessionID: string
    role: string
    provider: string
    model: string
    status: "active" | "completed" | "failed" | "aborted"
  }
  "agent.review": {
    sessionID: string
    provider: string
    model: string
    outcome: "approved" | "revised" | "unavailable"
    issueCount: number
    message?: string
  }
}

export type BusEventType = keyof EventMap
export type BusEvent = {
  [K in BusEventType]: { type: K; properties: EventMap[K] }
}[BusEventType]

export function makeEvent<K extends BusEventType>(
  type: K,
  properties: EventMap[K],
): { type: K; properties: EventMap[K] } {
  return { type, properties }
}

export interface Usage {
  input: number
  output: number
}

export interface ProviderModel {
  id: string
  name: string
  contextWindow?: number
}

export interface ProviderDiscoveryInfo {
  source: "dynamic" | "fallback"
  message?: string
  fetchedAt?: number
  cached?: boolean
}

export interface ProviderInfo {
  id: string
  name: string
  baseURL: string
  models: ProviderModel[]
  configured: boolean
  env: string[]
  support: "implemented" | "custom" | "catalog-only"
  docs?: string
  discovery?: ProviderDiscoveryInfo
}
