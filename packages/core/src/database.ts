import fs from "node:fs"
import path from "node:path"
import { Database as SqliteDatabase } from "bun:sqlite"
import { and, asc, desc, eq, max } from "drizzle-orm"
import { drizzle } from "drizzle-orm/bun-sqlite"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { Context, Effect, Layer } from "effect"
import type {
  MessageInfo,
  PermissionMode,
  SessionInfo,
  Todo,
  ToolCall,
  Usage,
  ImageAttachment,
} from "@twocode/schema"
import { TodoSchema } from "@twocode/schema"
import { globalDir } from "./config"

export const sessionsTable = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  workspace: text("workspace").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  permissionMode: text("permission_mode").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  todos: text("todos").notNull().default("[]"),
})

export const messagesTable = sqliteTable("messages", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull().default(""),
  toolCalls: text("tool_calls"),
  toolCallId: text("tool_call_id"),
  name: text("name"),
  createdAt: integer("created_at").notNull(),
  seq: integer("seq").notNull(),
})

export const messageAttachmentsTable = sqliteTable("message_attachments", {
  messageId: text("message_id").notNull(),
  ordinal: integer("ordinal").notNull(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  data: text("data").notNull(),
})

export const checkpointsTable = sqliteTable("checkpoints", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  id: text("id").notNull(),
  sessionId: text("session_id").notNull(),
  path: text("path").notNull(),
  existed: integer("existed", { mode: "boolean" }).notNull(),
  backupPath: text("backup_path"),
  createdAt: integer("created_at").notNull(),
})

export const permissionRulesTable = sqliteTable("permission_rules", {
  rule: text("rule").primaryKey(),
  createdAt: integer("created_at").notNull(),
})

export interface CheckpointRecord {
  id: string
  sessionId: string
  path: string
  existed: boolean
  backupPath: string | null
  createdAt: number
}

export interface CreateSessionRecord {
  title: string
  workspace: string
  provider: string
  model: string
  permissionMode: PermissionMode
}

export interface AppendMessageRecord {
  sessionId: string
  role: "user" | "assistant" | "tool"
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
  name?: string
  id?: string
}

export interface DatabaseService {
  readonly path: string
  createSession(input: CreateSessionRecord): SessionInfo
  getSession(id: string): SessionInfo | undefined
  listSessions(): SessionInfo[]
  updateSession(
    id: string,
    patch: Partial<Pick<SessionInfo, "title" | "permissionMode" | "provider" | "model" | "todos">>,
  ): SessionInfo | undefined
  deleteSession(id: string): void
  appendMessage(input: AppendMessageRecord): MessageInfo
  addMessageAttachments(messageId: string, attachments: ImageAttachment[]): void
  getMessageAttachments(messageId: string): ImageAttachment[]
  getMessages(sessionId: string): MessageInfo[]
  getRecentPrompts(limit?: number, workspace?: string): Array<{ content: string; createdAt: number; sessionId: string }>
  deleteMessages(sessionId: string): void
  addUsage(sessionId: string, usage: Usage): void
  addCheckpoint(input: Omit<CheckpointRecord, "createdAt" | "id">): CheckpointRecord
  popCheckpoint(sessionId: string): CheckpointRecord | undefined
  clearCheckpoints(sessionId: string): void
  listPermissionRules(): string[]
  addPermissionRule(rule: string): void
  close(): void
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`
}

export function newMessageID(): string {
  return newId("msg")
}

function parseTodos(raw: string | null | undefined): Todo[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: Todo[] = []
    for (const item of parsed) {
      const result = TodoSchema.safeParse(item)
      if (result.success) out.push(result.data)
    }
    return out
  } catch {
    return []
  }
}

type SessionRow = typeof sessionsTable.$inferSelect

function mapSession(row: SessionRow): SessionInfo {
  return {
    id: row.id,
    title: row.title,
    workspace: row.workspace,
    provider: row.provider,
    model: row.model,
    permissionMode: row.permissionMode as PermissionMode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    todos: parseTodos(row.todos),
  }
}

export function openDatabase(dbPath = path.join(globalDir(), "2code.db")): {
  service: DatabaseService
  close: () => void
} {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const sqlite = new SqliteDatabase(dbPath, { create: true })
  sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;")
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      permission_mode TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      todos TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      tool_calls TEXT,
      tool_call_id TEXT,
      name TEXT,
      created_at INTEGER NOT NULL,
      seq INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_session_seq ON messages(session_id, seq);
    CREATE TABLE IF NOT EXISTS message_attachments (
      message_id TEXT NOT NULL, ordinal INTEGER NOT NULL, name TEXT NOT NULL,
      mime_type TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(message_id, ordinal)
    );
    CREATE TABLE IF NOT EXISTS checkpoints (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      path TEXT NOT NULL,
      existed INTEGER NOT NULL,
      backup_path TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS checkpoints_session ON checkpoints(session_id, seq);
    CREATE TABLE IF NOT EXISTS permission_rules (
      rule TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
  `)
  const db = drizzle({ client: sqlite })

  const service: DatabaseService = {
    path: dbPath,

    createSession(input) {
      const now = Date.now()
      const session: SessionInfo = {
        id: newId("ses"),
        title: input.title.trim() || "Nouvelle session",
        workspace: input.workspace,
        provider: input.provider,
        model: input.model,
        permissionMode: input.permissionMode,
        createdAt: now,
        updatedAt: now,
        inputTokens: 0,
        outputTokens: 0,
        todos: [],
      }
      db.insert(sessionsTable)
        .values({
          id: session.id,
          title: session.title,
          workspace: session.workspace,
          provider: session.provider,
          model: session.model,
          permissionMode: session.permissionMode,
          createdAt: now,
          updatedAt: now,
          inputTokens: 0,
          outputTokens: 0,
          todos: "[]",
        })
        .run()
      return session
    },

    getSession(id) {
      const row = db.select().from(sessionsTable).where(eq(sessionsTable.id, id)).get()
      return row ? mapSession(row) : undefined
    },

    listSessions() {
      return db.select().from(sessionsTable).orderBy(desc(sessionsTable.updatedAt)).all().map(mapSession)
    },

    updateSession(id, patch) {
      const values: Partial<typeof sessionsTable.$inferInsert> = { updatedAt: Date.now() }
      if (patch.title !== undefined) values.title = patch.title
      if (patch.permissionMode !== undefined) values.permissionMode = patch.permissionMode
      if (patch.provider !== undefined) values.provider = patch.provider
      if (patch.model !== undefined) values.model = patch.model
      if (patch.todos !== undefined) values.todos = JSON.stringify(patch.todos)
      const result = db.update(sessionsTable).set(values).where(eq(sessionsTable.id, id)).run()
      if (result.changes === 0) return undefined
      return service.getSession(id)
    },

    deleteSession(id) {
      const messageIDs = db.select({ id: messagesTable.id }).from(messagesTable).where(eq(messagesTable.sessionId, id)).all()
      for (const message of messageIDs) db.delete(messageAttachmentsTable).where(eq(messageAttachmentsTable.messageId, message.id)).run()
      db.delete(messagesTable).where(eq(messagesTable.sessionId, id)).run()
      db.delete(checkpointsTable).where(eq(checkpointsTable.sessionId, id)).run()
      db.delete(sessionsTable).where(eq(sessionsTable.id, id)).run()
    },

    appendMessage(input) {
      const now = Date.now()
      const row = db
        .select({ value: max(messagesTable.seq) })
        .from(messagesTable)
        .where(eq(messagesTable.sessionId, input.sessionId))
        .get()
      const seq = (row?.value ?? 0) + 1
      const message: MessageInfo = {
        id: input.id ?? newId("msg"),
        sessionId: input.sessionId,
        role: input.role,
        content: input.content,
        createdAt: now,
        seq,
      }
      if (input.toolCalls && input.toolCalls.length > 0) message.toolCalls = input.toolCalls
      if (input.toolCallId) message.toolCallId = input.toolCallId
      if (input.name) message.name = input.name
      db.insert(messagesTable)
        .values({
          id: message.id,
          sessionId: message.sessionId,
          role: message.role,
          content: message.content,
          toolCalls: message.toolCalls ? JSON.stringify(message.toolCalls) : null,
          toolCallId: message.toolCallId ?? null,
          name: message.name ?? null,
          createdAt: message.createdAt,
          seq: message.seq,
        })
        .run()
      db.update(sessionsTable).set({ updatedAt: now }).where(eq(sessionsTable.id, input.sessionId)).run()
      return message
    },

    addMessageAttachments(messageId, attachments) {
      for (let ordinal = 0; ordinal < attachments.length; ordinal++) {
        const item = attachments[ordinal]!
        db.insert(messageAttachmentsTable).values({ messageId, ordinal, name: item.name, mimeType: item.mimeType, data: item.data }).run()
      }
    },

    getMessageAttachments(messageId) {
      return db.select().from(messageAttachmentsTable).where(eq(messageAttachmentsTable.messageId, messageId)).orderBy(asc(messageAttachmentsTable.ordinal)).all().map((row) => ({
        name: row.name,
        mimeType: row.mimeType as ImageAttachment["mimeType"],
        data: row.data,
      }))
    },

    getMessages(sessionId) {
      const rows = db
        .select()
        .from(messagesTable)
        .where(eq(messagesTable.sessionId, sessionId))
        .orderBy(asc(messagesTable.seq))
        .all()
      return rows.map((row) => {
        const message: MessageInfo = {
          id: row.id,
          sessionId: row.sessionId,
          role: row.role as MessageInfo["role"],
          content: row.content,
          createdAt: row.createdAt,
          seq: row.seq,
        }
        if (row.toolCalls) {
          try {
            const parsed = JSON.parse(row.toolCalls)
            if (Array.isArray(parsed)) message.toolCalls = parsed as ToolCall[]
          } catch {
            // Ignore malformed legacy tool calls.
          }
        }
        if (row.toolCallId) message.toolCallId = row.toolCallId
        if (row.name) message.name = row.name
        return message
      })
    },

    getRecentPrompts(limit = 100, workspace) {
      const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(500, limit)) : 100
      const filters = [eq(messagesTable.role, "user")]
      if (workspace) filters.push(eq(sessionsTable.workspace, path.resolve(workspace)))
      return db
        .select({ content: messagesTable.content, createdAt: messagesTable.createdAt, sessionId: messagesTable.sessionId })
        .from(messagesTable)
        .innerJoin(sessionsTable, eq(messagesTable.sessionId, sessionsTable.id))
        .where(and(...filters))
        .orderBy(desc(messagesTable.createdAt), desc(messagesTable.seq))
        .limit(safeLimit)
        .all()
        .filter((message) => message.content.trim().length > 0)
    },

    deleteMessages(sessionId) {
      const messageIDs = db.select({ id: messagesTable.id }).from(messagesTable).where(eq(messagesTable.sessionId, sessionId)).all()
      for (const message of messageIDs) db.delete(messageAttachmentsTable).where(eq(messageAttachmentsTable.messageId, message.id)).run()
      db.delete(messagesTable).where(eq(messagesTable.sessionId, sessionId)).run()
    },

    addUsage(sessionId, usage) {
      sqlite
        .query(
          "UPDATE sessions SET input_tokens = input_tokens + ?1, output_tokens = output_tokens + ?2, updated_at = ?3 WHERE id = ?4",
        )
        .run(Math.max(0, usage.input | 0), Math.max(0, usage.output | 0), Date.now(), sessionId)
    },

    addCheckpoint(input) {
      const checkpoint: CheckpointRecord = {
        ...input,
        id: newId("chk"),
        createdAt: Date.now(),
      }
      db.insert(checkpointsTable)
        .values({
          id: checkpoint.id,
          sessionId: checkpoint.sessionId,
          path: checkpoint.path,
          existed: checkpoint.existed,
          backupPath: checkpoint.backupPath,
          createdAt: checkpoint.createdAt,
        })
        .run()
      return checkpoint
    },

    popCheckpoint(sessionId) {
      const row = db
        .select()
        .from(checkpointsTable)
        .where(eq(checkpointsTable.sessionId, sessionId))
        .orderBy(desc(checkpointsTable.seq))
        .limit(1)
        .get()
      if (!row) return undefined
      db.delete(checkpointsTable).where(eq(checkpointsTable.seq, row.seq)).run()
      return {
        id: row.id,
        sessionId: row.sessionId,
        path: row.path,
        existed: row.existed,
        backupPath: row.backupPath,
        createdAt: row.createdAt,
      }
    },

    clearCheckpoints(sessionId) {
      db.delete(checkpointsTable).where(eq(checkpointsTable.sessionId, sessionId)).run()
    },

    listPermissionRules() {
      return db
        .select({ rule: permissionRulesTable.rule })
        .from(permissionRulesTable)
        .all()
        .map((row) => row.rule)
    },

    addPermissionRule(rule) {
      db.insert(permissionRulesTable)
        .values({ rule, createdAt: Date.now() })
        .onConflictDoNothing()
        .run()
    },

    close() {
      sqlite.close()
    },
  }

  return { service, close: () => sqlite.close() }
}

export class Database extends Context.Service<Database, DatabaseService>()("@twocode/Database") {}

export const layer = (dbPath?: string): Layer.Layer<Database> =>
  Layer.effect(
    Database,
    Effect.gen(function* () {
      const opened = openDatabase(dbPath)
      yield* Effect.addFinalizer(() => Effect.sync(() => opened.close()))
      return opened.service
    }),
  )
