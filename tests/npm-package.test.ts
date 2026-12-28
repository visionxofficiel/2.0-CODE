import { expect, test } from "bun:test"
import { expectedChecksum, installedBinaryName, releaseAssetName, releasePlatform } from "../npm/2.0-code/lib.mjs"

test("maps supported OS/architectures to release artifact names", () => {
  expect(releasePlatform("win32", "x64")).toBe("windows-x64")
  expect(releasePlatform("darwin", "arm64")).toBe("darwin-arm64")
  expect(releaseAssetName("0.1.0", "linux", "x64")).toBe("2.0-code-v0.1.0-linux-x64.tar.gz")
  expect(installedBinaryName("win32")).toBe("2.0-code.exe")
  expect(installedBinaryName("linux")).toBe("2.0-code")
})

test("rejects unsupported platforms, architectures and invalid versions", () => {
  expect(() => releasePlatform("aix", "x64")).toThrow(/plateforme/i)
  expect(() => releasePlatform("linux", "ia32")).toThrow(/architecture/i)
  expect(() => releaseAssetName("latest", "linux", "x64")).toThrow(/version/i)
})

test("selects the exact SHA-256 entry and refuses a missing one", () => {
  const digest = "a".repeat(64)
  expect(expectedChecksum(`${digest} *2.0-code-v0.1.0-linux-x64.tar.gz\n`, "2.0-code-v0.1.0-linux-x64.tar.gz")).toBe(digest)
  expect(() => expectedChecksum(`${digest} other.tar.gz`, "expected.tar.gz")).toThrow(/absent/i)
})
