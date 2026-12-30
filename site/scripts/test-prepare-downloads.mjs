#!/usr/bin/env node
// Tests hors réseau de site/scripts/prepare-downloads.mjs.
// Usage : node site/scripts/test-prepare-downloads.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const prepareScript = path.join(scriptDir, "prepare-downloads.mjs");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "2code-downloads-test-"));

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const writeArchive = (dir, name, bytes) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return { name, bytes, sha: sha256(bytes) };
};
const runPrepare = (...args) => spawnSync(process.execPath, [prepareScript, ...args], {
  encoding: "utf8",
  env: { ...process.env, GITHUB_TOKEN: "", GH_TOKEN: "", RELEASE_TAG: "" },
});

try {
  // 1. Dossier vide => manifeste « preparing » honnête, aucun fichier.
  {
    const src = path.join(tempRoot, "empty-src");
    const out = path.join(tempRoot, "empty-out");
    fs.mkdirSync(src, { recursive: true });
    const result = runPrepare("--from-dir", src, "--out-dir", out);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
    assert.equal(manifest.status, "preparing");
    assert.equal(manifest.files.length, 0);
    assert.equal(manifest.checksums, null);
    assert.equal(manifest.totalSize, 0);
    assert.ok(!fs.existsSync(path.join(out, "SHA256SUMS.txt")));
    assert.equal(fs.readdirSync(out).filter((name) => name.endsWith(".tar.gz")).length, 0);

    const strict = runPrepare("--from-dir", src, "--out-dir", out, "--require-assets");
    assert.notEqual(strict.status, 0, "--require-assets doit échouer sans archive");
  }

  // 2. Archives valides + SHA256SUMS => manifeste available et fichiers copiés.
  const validSrc = path.join(tempRoot, "valid-src");
  fs.mkdirSync(validSrc, { recursive: true });
  const winName = "2.0-code-v9.9.9-windows-x64.tar.gz";
  const linuxName = "2.0-code-v9.9.9-linux-arm64.tar.gz";
  const windows = writeArchive(validSrc, winName, Buffer.alloc(4096, 0x41));
  const linux = writeArchive(validSrc, linuxName, Buffer.alloc(2048, 0x42));
  fs.writeFileSync(
    path.join(validSrc, "SHA256SUMS.txt"),
    `${linux.sha} *${linuxName}\n${windows.sha}  ${winName}\n`,
    "utf8",
  );

  const validOut = path.join(tempRoot, "valid-out");
  fs.mkdirSync(validOut, { recursive: true });
  // Fichier obsolète d'une release précédente : il doit être supprimé.
  const stale = "2.0-code-v0.0.1-windows-x64.tar.gz";
  fs.writeFileSync(path.join(validOut, stale), Buffer.from("stale"));

  {
    const result = runPrepare("--from-dir", validSrc, "--out-dir", validOut, "--tag", "v9.9.9");
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(fs.readFileSync(path.join(validOut, "manifest.json"), "utf8"));
    assert.equal(manifest.status, "available");
    assert.equal(manifest.version, "9.9.9");
    assert.equal(manifest.tag, "v9.9.9");
    assert.equal(manifest.checksums, "downloads/SHA256SUMS.txt");
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.files.length, 2);
    assert.equal(manifest.totalSize, 6144);
    assert.ok(!Number.isNaN(Date.parse(manifest.generatedAt)));
    assert.deepEqual(manifest.files.map((file) => file.platform), ["windows-x64", "linux-arm64"]);

    const winEntry = manifest.files[0];
    assert.equal(winEntry.name, winName);
    assert.equal(winEntry.os, "windows");
    assert.equal(winEntry.arch, "x64");
    assert.equal(winEntry.format, "tar.gz");
    assert.equal(winEntry.size, windows.bytes.length);
    assert.equal(winEntry.sha256, windows.sha);
    assert.equal(winEntry.url, `downloads/${winName}`);
    assert.doesNotMatch(winEntry.url, /^https?:|\.\.|\/\//);

    for (const file of manifest.files) {
      const copied = fs.readFileSync(path.join(validOut, file.name));
      assert.equal(sha256(copied), file.sha256);
      assert.equal(copied.length, file.size);
    }
    assert.ok(!fs.existsSync(path.join(validOut, stale)), "archive obsolète non nettoyée");
    const checksums = fs.readFileSync(path.join(validOut, "SHA256SUMS.txt"), "utf8");
    assert.equal(checksums, `${linux.sha}  ${linuxName}\n${windows.sha}  ${winName}\n`);
    assert.equal(fs.readdirSync(validOut).filter((name) => name.endsWith(".partial")).length, 0);
  }

  // 3. Archive altérée => refus, aucun manifeste available ni archive publiée.
  {
    const tamperedSrc = path.join(tempRoot, "tampered-src");
    const tamperedOut = path.join(tempRoot, "tampered-out");
    fs.mkdirSync(tamperedSrc, { recursive: true });
    fs.writeFileSync(path.join(tamperedSrc, winName), Buffer.from("altéré"));
    fs.writeFileSync(path.join(tamperedSrc, "SHA256SUMS.txt"), `${windows.sha}  ${winName}\n`);
    const result = runPrepare("--from-dir", tamperedSrc, "--out-dir", tamperedOut);
    assert.notEqual(result.status, 0, "un checksum invalide doit faire échouer la publication");
    assert.ok(!fs.existsSync(path.join(tamperedOut, "manifest.json")));
    assert.ok(!fs.existsSync(path.join(tamperedOut, winName)));
  }

  // 4. SHA256SUMS.txt manquant => refus.
  {
    const missingSrc = path.join(tempRoot, "missing-src");
    const missingOut = path.join(tempRoot, "missing-out");
    fs.mkdirSync(missingSrc, { recursive: true });
    fs.writeFileSync(path.join(missingSrc, winName), windows.bytes);
    const result = runPrepare("--from-dir", missingSrc, "--out-dir", missingOut);
    assert.notEqual(result.status, 0, "SHA256SUMS.txt manquant doit faire échouer la publication");
    assert.ok(!fs.existsSync(path.join(missingOut, winName)));
  }

  // 5. Tag demandé incohérent => refus.
  {
    const result = runPrepare("--from-dir", validSrc, "--out-dir", path.join(tempRoot, "tag-out"), "--tag", "v1.0.0");
    assert.notEqual(result.status, 0);
  }

  console.log("Pipeline téléchargements OK : preparing, available, checksum invalide, checksum manquant, tag incohérent.");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
