import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { connectMcpServers, exposedMcpToolName, loadMcpConfig, type McpManager } from "../packages/core/src/mcp"

const fixture = path.join(import.meta.dir, "fixtures", "mcp-stdio-server.ts")
const tempDirs: string[] = []
const managers: McpManager[] = []

afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.close().catch(() => undefined)
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "2code-mcp-"))
  tempDirs.push(directory)
  return directory
}

test("loads global and workspace MCP config with workspace override and validation errors", () => {
  const root = tempDir()
  const global = path.join(root, "global")
  const workspace = path.join(root, "workspace")
  fs.mkdirSync(global, { recursive: true })
  fs.mkdirSync(path.join(workspace, ".2code"), { recursive: true })
  fs.writeFileSync(
    path.join(global, "mcp.json"),
    JSON.stringify({
      mcpServers: {
        shared: { type: "local", command: ["bun", "global.ts"], env: { A: "1" } },
        disabled: { type: "local", command: ["bun", "x.ts"], enabled: false },
        invalidRemote: { type: "remote", url: "ftp://example.test/mcp" },
        invalidType: { type: "websocket", url: "https://example.test" },
      },
    }),
  )
  fs.writeFileSync(
    path.join(workspace, ".2code", "mcp.json"),
    JSON.stringify({
      mcp: {
        shared: { type: "local", command: ["bun", "workspace.ts"], environment: { B: "2" } },
        remote: { type: "remote", url: "https://example.test/mcp", headers: { Authorization: "Bearer test" } },
        disabled: { type: "local", command: ["bun", "y.ts"], enabled: false },
      },
    }),
  )

  const config = loadMcpConfig(workspace, global)
  expect(Object.keys(config.servers).sort()).toEqual(["remote", "shared"])
  expect(config.servers.shared).toMatchObject({ type: "local", command: ["bun", "workspace.ts"], environment: { B: "2" } })
  expect(config.servers.remote).toMatchObject({ type: "remote", url: "https://example.test/mcp" })
  expect(config.errors.length).toBeGreaterThanOrEqual(2)
  expect(config.errors.some((error) => error.includes("invalidRemote"))).toBe(true)
  expect(config.errors.some((error) => error.includes("invalidType"))).toBe(true)
})

test("reports invalid JSON without throwing", () => {
  const root = tempDir()
  fs.mkdirSync(path.join(root, ".2code"), { recursive: true })
  fs.writeFileSync(path.join(root, ".2code", "mcp.json"), "{ pas du json")
  const config = loadMcpConfig(root, path.join(root, "global"))
  expect(config.servers).toEqual({})
  expect(config.errors[0]).toContain("JSON invalide")
})

test("accepts OpenCode-style mcp.servers, disabled entries and env placeholders", () => {
  const root = tempDir()
  const workspace = path.join(root, "workspace")
  const global = path.join(root, "global")
  fs.mkdirSync(path.join(workspace, ".2code"), { recursive: true })
  process.env.MCP_CONFIG_TEST_TOKEN = "local-token"
  try {
    fs.writeFileSync(
      path.join(workspace, ".2code", "mcp.json"),
      JSON.stringify({
        mcp: {
          servers: {
            local: {
              type: "local",
              command: [process.execPath, fixture],
              cwd: ".",
              environment: { MCP_TEST_TOKEN: "{env:MCP_CONFIG_TEST_TOKEN}" },
            },
            disabled: { type: "remote", url: "https://example.test/mcp", disabled: true },
            noCredential: { type: "remote", url: "https://example.test/mcp", headers: { Authorization: "Bearer {env:MCP_MISSING_TOKEN}" } },
          },
        },
      }),
    )
    const config = loadMcpConfig(workspace, global)
    expect(Object.keys(config.servers)).toEqual(["local"])
    expect(config.servers.local).toMatchObject({
      type: "local",
      cwd: workspace,
      environment: { MCP_TEST_TOKEN: "local-token" },
    })
    expect(config.errors.some((error) => error.includes("MCP_MISSING_TOKEN"))).toBe(true)
    expect(config.errors.join(" ")).not.toContain("local-token")
  } finally {
    delete process.env.MCP_CONFIG_TEST_TOKEN
  }
})

test("connects to a stdio MCP server, lists paginated tools and calls them", async () => {
  const manager = await connectMcpServers({
    mock: {
      type: "local",
      command: [process.execPath, fixture],
      environment: { MCP_TEST_TOKEN: "secret-value-for-test" },
      timeoutMs: 10_000,
    },
  })
  managers.push(manager)
  expect(manager.errors).toEqual([])
  expect(manager.tools.map((tool) => tool.name)).toEqual(["echo", "env", "inherited-secret", "boom", "crash", "hang", "extra"])
  const definitions = manager.definitions()
  expect(definitions).toHaveLength(7)
  expect(definitions[0]?.function.name).toBe("mcp_mock_echo")
  expect(definitions[0]?.function.parameters).toMatchObject({ type: "object", properties: { text: { type: "string" } } })

  await expect(manager.call("mcp_mock_echo", { text: "bonjour" })).resolves.toEqual({
    title: "mock/echo",
    output: "echo:bonjour",
    isError: false,
  })
  await expect(manager.call("mcp_mock_env", {})).resolves.toMatchObject({ output: "env-ok", isError: false })
  await expect(manager.call("mcp_mock_inherited-secret", {})).resolves.toMatchObject({ output: "not-inherited", isError: false })
  await expect(manager.call("mcp_mock_boom", {})).resolves.toMatchObject({ output: "échec simulé", isError: true })
  await expect(manager.call("mcp_mock_inconnu", {})).rejects.toThrow("Outil MCP inconnu")
})

test("does not pass unrelated process secrets to local MCP child processes", async () => {
  const previous = process.env.MCP_INHERITED_SECRET
  process.env.MCP_INHERITED_SECRET = "must-not-leak"
  try {
    const manager = await connectMcpServers({
      mock: { type: "local", command: [process.execPath, fixture], timeoutMs: 10_000 },
    })
    managers.push(manager)
    await expect(manager.call("mcp_mock_inherited-secret", {})).resolves.toMatchObject({
      output: "not-inherited",
      isError: false,
    })
  } finally {
    if (previous === undefined) delete process.env.MCP_INHERITED_SECRET
    else process.env.MCP_INHERITED_SECRET = previous
  }
})

test("isolates a crashing MCP server and reports a clear failure", async () => {
  const manager = await connectMcpServers({
    mock: { type: "local", command: [process.execPath, fixture], timeoutMs: 10_000 },
  })
  managers.push(manager)
  await expect(manager.call("mcp_mock_crash", {})).rejects.toThrow(/arrêté|fermé|terminé|dépassé/i)
})

test("times out an unanswered MCP request", async () => {
  const manager = await connectMcpServers({
    mock: { type: "local", command: [process.execPath, fixture], timeoutMs: 700 },
  })
  managers.push(manager)
  await expect(manager.call("mcp_mock_hang", {})).rejects.toThrow(/Délai MCP dépassé/)
})

test("isolates a server that cannot start while keeping others", async () => {
  const manager = await connectMcpServers({
    broken: { type: "local", command: ["__commande_introuvable_2code__"], timeoutMs: 2_000 },
  })
  managers.push(manager)
  expect(manager.tools).toEqual([])
  expect(manager.errors).toHaveLength(1)
  expect(manager.errors[0]?.server).toBe("broken")
})

test("supports remote MCP servers with JSON and SSE responses", async () => {
  const requests: Array<{ method: string; session: string | null }> = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname !== "/mcp") return new Response("not found", { status: 404 })
      if (request.method === "DELETE") return new Response(null, { status: 200 })
      const body = (await request.json()) as Record<string, unknown>
      const method = typeof body.method === "string" ? body.method : ""
      requests.push({ method, session: request.headers.get("mcp-session-id") })
      if (body.id === undefined) return new Response(null, { status: 202 })
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (method === "initialize") {
        headers["Mcp-Session-Id"] = "session-test"
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "remote-mock", version: "1.0" } },
          }),
          { headers },
        )
      }
      if (method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: [{ name: "ping", description: "Ping distant", inputSchema: { type: "object", properties: {} } }] },
          }),
          { headers },
        )
      }
      if (method === "tools/call") {
        const payload = JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: "remote-ok" }] },
        })
        return new Response(`event: message\ndata: ${payload}\n\n`, {
          headers: { ...headers, "Content-Type": "text/event-stream" },
        })
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "inconnu" } }), {
        status: 200,
        headers,
      })
    },
  })

  try {
    const manager = await connectMcpServers({
      remote: { type: "remote", url: `http://127.0.0.1:${server.port}/mcp`, timeoutMs: 5_000 },
    })
    managers.push(manager)
    expect(manager.errors).toEqual([])
    expect(manager.tools.map((tool) => tool.exposedName)).toEqual(["mcp_remote_ping"])
    await expect(manager.call("mcp_remote_ping", {})).resolves.toEqual({
      title: "remote/ping",
      output: "remote-ok",
      isError: false,
    })
    expect(requests.find((entry) => entry.method === "tools/list")?.session).toBe("session-test")
    await manager.close()
    expect(requests.some((entry) => entry.method === "initialize")).toBe(true)
  } finally {
    server.stop(true)
  }
})

test("builds unique sanitized MCP tool names", () => {
  const used = new Set<string>()
  expect(exposedMcpToolName("mon serveur!", "lire.fichier")).toBe("mcp_mon_serveur_lire_fichier")
  const first = exposedMcpToolName("a", "b", used)
  const second = exposedMcpToolName("a", "b", used)
  expect(first).toBe("mcp_a_b")
  expect(second).toBe("mcp_a_b_2")
  expect(first.length).toBeLessThanOrEqual(64)
})
