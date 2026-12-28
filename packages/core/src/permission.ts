import { Context, Deferred, Effect, Layer } from "effect"
import type { PermissionReply, PermissionRequest } from "@twocode/schema"
import { Bus } from "./bus"
import { Database } from "./database"

export interface PermissionService {
  readonly ask: (request: Omit<PermissionRequest, "id">) => Effect.Effect<PermissionReply>
  readonly reply: (permissionID: string, reply: PermissionReply) => Effect.Effect<boolean>
  readonly cancelSession: (sessionID: string) => Effect.Effect<void>
  readonly hasPending: (sessionID: string) => boolean
}

export class Permission extends Context.Service<Permission, PermissionService>()("@twocode/Permission") {}

interface PendingEntry {
  request: PermissionRequest
  deferred: Deferred.Deferred<PermissionReply>
}

function newPermissionID(): string {
  return `per_${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`
}

function ruleKey(sessionID: string, tool: string): string {
  return `${sessionID}:${tool}`
}

export const layer: Layer.Layer<Permission, never, Bus | Database> = Layer.effect(
  Permission,
  Effect.gen(function* () {
    const bus = yield* Bus
    const db = yield* Database
    const pending = new Map<string, PendingEntry>()
    const rules = new Set<string>(db.listPermissionRules())

    const service: PermissionService = {
      ask: (input) =>
        Effect.gen(function* () {
          if (rules.has(ruleKey(input.sessionID, input.tool))) {
            return "once" as const
          }
          const request: PermissionRequest = { ...input, id: newPermissionID() }
          const deferred = yield* Deferred.make<PermissionReply>()
          pending.set(request.id, { request, deferred })
          yield* bus.publish({
            type: "permission.asked",
            properties: { sessionID: request.sessionID, request },
          })
          return yield* Deferred.await(deferred).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                pending.delete(request.id)
              }),
            ),
          )
        }),

      reply: (permissionID, reply) =>
        Effect.gen(function* () {
          const entry = pending.get(permissionID)
          if (!entry) return false
          pending.delete(permissionID)
          if (reply === "always") {
            const key = ruleKey(entry.request.sessionID, entry.request.tool)
            rules.add(key)
            db.addPermissionRule(key)
          }
          yield* Effect.asVoid(Deferred.succeed(entry.deferred, reply))
          yield* bus.publish({
            type: "permission.replied",
            properties: {
              sessionID: entry.request.sessionID,
              permissionID,
              reply,
            },
          })
          return true
        }),

      cancelSession: (sessionID) =>
        Effect.gen(function* () {
          for (const [id, entry] of pending) {
            if (entry.request.sessionID !== sessionID) continue
            pending.delete(id)
            yield* Effect.asVoid(Deferred.succeed(entry.deferred, "reject" as const))
          }
        }),

      hasPending: (sessionID) => {
        for (const entry of pending.values()) {
          if (entry.request.sessionID === sessionID) return true
        }
        return false
      },
    }

    return service
  }),
)
