import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ManagedRuntime } from "effect"
import { Agent, Bus, Database, makeAppLayer } from "../packages/core/src/index.ts"
import { loadFileConfig } from "../packages/core/src/config.ts"
import { classifyTask, routeTask } from "../packages/core/src/orchestrator.ts"

test("classifie des tâches et sélectionne une route spécialisée configurée", () => {
  expect(classifyTask("Auditer les permissions et vulnérabilités OWASP")).toBe("security")
  expect(classifyTask("Prouver ce théorème de probabilités")).toBe("math")
  expect(classifyTask("Refactorer cette API TypeScript et ajouter des tests")).toBe("development")
  expect(classifyTask("Préparer un rapport de recherche avec des sources")).toBe("research")
  expect(classifyTask("Rédiger un résumé pour l'équipe")).toBe("writing")

  const disabled = routeTask("Refactorer cette API", {
    enabled: false,
    domains: { development: { provider: "openai", model: "gpt-test" } },
  })
  expect(disabled.route).toBeUndefined()

  const selected = routeTask("Refactorer cette API", {
    enabled: true,
    default: { provider: "gemini", model: "general-test" },
    domains: { development: { provider: "openai", model: "gpt-test" } },
  })
  expect(selected.domain).toBe("development")
  expect(selected.route).toEqual({ provider: "openai", model: "gpt-test" })
  expect(selected.specialist.label).toBe("Développeur")
})

test("charge et valide structurellement les règles de routage JSON", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "2code-routing-"))
  try {
    fs.writeFileSync(
      path.join(workspace, ".2code.json"),
      JSON.stringify({
        routing: {
          enabled: true,
          review: { provider: "openai", model: "review-test" },
          default: { provider: "gemini", model: "general-test" },
          domains: {
            security: { provider: "openai", model: "security-test" },
            invalid: { provider: "ignored", model: "ignored" },
          },
        },
      }),
    )
    const config = loadFileConfig(workspace)
    expect(config.routing).toEqual({
      enabled: true,
      review: { provider: "openai", model: "review-test" },
      default: { provider: "gemini", model: "general-test" },
      domains: { security: { provider: "openai", model: "security-test" } },
    })
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test("Agent applique le routage de tâche, persiste le modèle choisi et publie le spécialiste", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "2code-agent-route-"))
  const workspace = path.join(home, "workspace")
  fs.mkdirSync(workspace)
  fs.writeFileSync(path.join(home, ".env"), "GEMINI_API_KEY=test-gemini\nOPENAI_API_KEY=test-openai\n")
  fs.writeFileSync(
    path.join(home, "config.json"),
    JSON.stringify({
      provider: "gemini",
      model: "gemini-test",
      routing: {
        enabled: true,
        review: { provider: "openai", model: "gpt-review-test" },
        domains: { development: { provider: "openai", model: "gpt-route-test" } },
      },
    }),
  )

  const oldHome = process.env.TWOCODE_HOME
  const oldFetch = globalThis.fetch
  process.env.TWOCODE_HOME = home
  const capturedModels: string[] = []
  const reviews: string[] = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model?: string; messages?: Array<{ content?: string }> }
    const model = body.model ?? ""
    capturedModels.push(model)
    const responseText = model === "gpt-review-test"
      ? JSON.stringify({ decision: "revise", issues: ["Préciser que le test est simulé."] })
      : body.messages?.at(-1)?.content?.includes("Remarques concrètes")
        ? "Réponse corrigée, test identifié comme simulé."
        : "Réponse routée."
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: responseText }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      { headers: { "Content-Type": "text/event-stream" } },
    )
  }) as typeof fetch

  const runtime = ManagedRuntime.make(makeAppLayer(path.join(home, "agent.db")))
  try {
    const agent = await runtime.runPromise(Agent)
    const db = await runtime.runPromise(Database)
    const bus = await runtime.runPromise(Bus)
    const statuses: string[] = []
    const unlisten = bus.listen((event) => {
      if (event.type === "agent.status") statuses.push(`${event.properties.role}:${event.properties.status}`)
      if (event.type === "agent.review") reviews.push(event.properties.outcome)
    })
    const session = await runtime.runPromise(
      agent.createSession({ workspace, provider: "gemini", model: "gemini-test" }),
    )
    const result = await runtime.runPromise(agent.prompt(session.id, "Refactorer cette API TypeScript"))
    unlisten()

    expect(result.completed).toBe(true)
    expect(capturedModels).toEqual(["gpt-route-test", "gpt-review-test", "gpt-route-test"])
    expect(db.getSession(session.id)?.provider).toBe("openai")
    expect(db.getSession(session.id)?.model).toBe("gpt-route-test")
    expect(statuses).toEqual([
      "Développeur:active",
      "Contrôle qualité:active",
      "Développeur · correction:active",
      "Développeur · correction:completed",
    ])
    expect(reviews).toEqual(["revised"])
    expect(db.getMessages(session.id).at(-1)?.content).toBe("Réponse corrigée, test identifié comme simulé.")
  } finally {
    await runtime.dispose()
    globalThis.fetch = oldFetch
    if (oldHome === undefined) delete process.env.TWOCODE_HOME
    else process.env.TWOCODE_HOME = oldHome
    fs.rmSync(home, { recursive: true, force: true })
  }
})
