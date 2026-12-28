import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { listProviders } from "../packages/core/src/config"

const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "2code-catalog-test-"))

describe("catalogue fournisseurs versionné", () => {
  test("répertorie les fournisseurs du snapshot sans les marquer utilisables", () => {
    const providers = listProviders(workspace)
    expect(providers.length).toBeGreaterThanOrEqual(300)

    for (const id of ["wallaby", "wally", "watsonx", "xiaomi", "zhipuai", "zro"]) {
      const provider = providers.find((item) => item.id === id)
      expect(provider).toBeDefined()
      expect(provider?.support).toBe("catalog-only")
      expect(provider?.configured).toBe(false)
      expect(provider?.models.length).toBeGreaterThan(0)
    }
    for (const id of ["watt", "xai", "zai", "zai-coding-plan"]) {
      expect(providers.find((item) => item.id === id)?.support).toBe("implemented")
    }
    for (const [id, model] of [["mistral", "mistral-small-latest"], ["xai", "grok-4.5"], ["watt", "GLM-5.2"], ["zai", "glm-5.3"]]) {
      expect(providers.find((item) => item.id === id)?.models.some((entry) => entry.id === model)).toBe(true)
    }
  })

  test("conserve la connexion réelle des presets distincte du catalogue", () => {
    const providers = listProviders(workspace)
    expect(providers.find((item) => item.id === "openai")?.support).toBe("implemented")
    expect(providers.find((item) => item.id === "chatgpt")?.support).toBe("implemented")
  })
})
