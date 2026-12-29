import type { SessionInfo } from "@twocode/schema"
import type { DatabaseService } from "./database"

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ToolError"
  }
}

export interface ToolContext {
  session: SessionInfo
  messageID: string
  signal?: AbortSignal
}

export interface ToolRawResult {
  title: string
  output: string
  isError?: boolean
  action?: "created" | "edited"
}

export interface ToolExecutionResult extends ToolRawResult {
  isError: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  mutating: boolean
  parameters: Record<string, unknown>
  schema: import("zod").ZodTypeAny
  run: (args: any, ctx: ToolContext, db: DatabaseService) => Promise<ToolRawResult> | ToolRawResult
}
