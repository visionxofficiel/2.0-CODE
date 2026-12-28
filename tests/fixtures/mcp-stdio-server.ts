// Petit serveur MCP stdio de test (JSON-RPC délimité par des retours à la ligne).
let buffer = ""

function send(message: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function handle(message: Record<string, unknown>) {
  const id = message.id
  const method = typeof message.method === "string" ? message.method : ""
  const params = message.params && typeof message.params === "object" ? (message.params as Record<string, unknown>) : {}
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "mock-mcp", version: "1.0.0" },
      },
    })
    return
  }
  if (method === "notifications/initialized") return
  if (method === "tools/list") {
    if (!params.cursor) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            { name: "echo", description: "Répète un texte", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
            { name: "env", description: "Vérifie l'environnement" },
            { name: "inherited-secret", description: "Vérifie l'absence de secrets hérités" },
            { name: "boom", description: "Retourne une erreur d'outil" },
            { name: "crash", description: "Tue le serveur" },
            { name: "hang", description: "Ne répond jamais" },
          ],
          nextCursor: "page-2",
        },
      })
    } else {
      send({
        jsonrpc: "2.0",
        id,
        result: { tools: [{ name: "extra", description: "Deuxième page" }] },
      })
    }
    return
  }
  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : ""
    const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {}
    if (name === "echo") {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `echo:${String(args.text ?? "")}` }] } })
    } else if (name === "env") {
      const ok = process.env.MCP_TEST_TOKEN === "secret-value-for-test"
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: ok ? "env-ok" : "env-missing" }] } })
    } else if (name === "inherited-secret") {
      const leaked = Boolean(process.env.MCP_INHERITED_SECRET)
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: leaked ? "leaked" : "not-inherited" }] } })
    } else if (name === "boom") {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "échec simulé" }], isError: true } })
    } else if (name === "crash") {
      process.exit(3)
    } else if (name === "hang") {
      // Aucune réponse volontairement.
    } else {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Outil inconnu" } })
    }
    return
  }
  if (id !== undefined) send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Méthode inconnue : ${method}` } })
}

async function main() {
  const decoder = new TextDecoder()
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true })
    let index: number
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      try {
        handle(JSON.parse(line) as Record<string, unknown>)
      } catch {
        // Ignorer les lignes invalides.
      }
    }
  }
}

void main()
