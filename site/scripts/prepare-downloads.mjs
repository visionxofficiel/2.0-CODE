#!/usr/bin/env node
// Prépare site/downloads/ avant le déploiement GitHub Pages.
//
// - Récupère les archives natives et SHA256SUMS.txt depuis la release GitHub
//   (ou depuis un dossier local avec --from-dir pour les tests/validations).
// - Vérifie chaque SHA-256 avant de publier quoi que ce soit.
// - Écrit site/downloads/manifest.json (statut « available » ou « preparing »).
// - Ne publie jamais un binaire non vérifié ; sans release publiée, le site
//   reste honnête avec un manifeste « preparing » et aucun fichier.
//
// Usage :
//   node site/scripts/prepare-downloads.mjs [--tag v0.1.2] [--require-assets]
//   node site/scripts/prepare-downloads.mjs --from-dir <dossier> --out-dir <dossier>
//
// Variables : GITHUB_TOKEN (optionnel, API GitHub), GITHUB_REPOSITORY,
//             RELEASE_TAG (optionnel).
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(scriptDir, "..");
const repoDir = path.resolve(siteDir, "..");

const MAX_ARCHIVE_BYTES = 600 * 1024 * 1024;
const ARCHIVE_RE = /^2\.0-code-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-(windows|linux|darwin)-(x64|arm64)\.tar\.gz$/;
const TAG_RE = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const PLATFORM_ORDER = [
  "windows-x64",
  "windows-arm64",
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
];

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((arg) => arg.startsWith("--") && !arg.includes("=")));

function readOption(name) {
  const withEquals = argv.find((arg) => arg.startsWith(`${name}=`));
  if (withEquals) return withEquals.slice(name.length + 1);
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Option ${name} : valeur manquante.`);
  return value;
}

const requireAssets = flags.has("--require-assets");
const outDir = path.resolve(siteDir, readOption("--out-dir") ?? "downloads");
const fromDirOption = readOption("--from-dir");
const fromDir = fromDirOption ? path.resolve(fromDirOption) : null;
const requestedTag = (readOption("--tag") ?? process.env.RELEASE_TAG ?? "").trim();
const repo = (readOption("--repo") ?? process.env.GITHUB_REPOSITORY ?? "visionxofficiel/2.0-CODE").trim();
const token = (process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? "").trim();
const rootPackage = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"));
const fallbackVersion = typeof rootPackage.version === "string" ? rootPackage.version : "0.0.0";

const manifestPath = path.join(outDir, "manifest.json");
const checksumsPath = path.join(outDir, "SHA256SUMS.txt");

function log(message) {
  console.log(`[downloads] ${message}`);
}

function parseArchiveName(name) {
  const match = ARCHIVE_RE.exec(name);
  if (!match) return null;
  return {
    version: match[1],
    os: match[2],
    arch: match[3],
    platform: `${match[2]}-${match[3]}`,
  };
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
      size += chunk.length;
    });
    stream.on("error", reject);
    stream.on("end", () => resolve({ sha256: hash.digest("hex"), size }));
  });
}

function parseChecksums(text) {
  const entries = new Map();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) throw new Error(`Ligne SHA256SUMS.txt invalide : ${line.slice(0, 80)}`);
    const name = path.basename(match[2].trim());
    const digest = match[1].toLowerCase();
    if (entries.has(name) && entries.get(name) !== digest) {
      throw new Error(`Empreintes contradictoires dans SHA256SUMS.txt pour ${name}.`);
    }
    entries.set(name, digest);
  }
  return entries;
}

function normalizeChecksums(files) {
  return files
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map((file) => `${file.sha256}  ${file.name}`)
    .join("\n") + "\n";
}

async function writeFileAtomic(filePath, content) {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempPath, content, "utf8");
  await fsp.rename(tempPath, filePath);
}

async function cleanupManagedFiles(keepNames = new Set()) {
  let entries;
  try {
    entries = await fsp.readdir(outDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const managed = entry.name === "SHA256SUMS.txt" || ARCHIVE_RE.test(entry.name);
    if (managed && !keepNames.has(entry.name)) {
      await fsp.rm(path.join(outDir, entry.name), { force: true });
    }
  }
}

async function cleanupPartials() {
  let entries;
  try {
    entries = await fsp.readdir(outDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.startsWith(".") && entry.name.endsWith(".partial")) {
      await fsp.rm(path.join(outDir, entry.name), { force: true });
    }
  }
}

function baseManifest({ status, version, tag, reason, releasePublishedAt = null, files = [] }) {
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  const manifest = {
    schemaVersion: 1,
    status,
    product: "2.0-CODE",
    version,
    tag,
    generatedAt: new Date().toISOString(),
    releasePublishedAt,
    checksums: status === "available" ? "downloads/SHA256SUMS.txt" : null,
    totalSize,
    files,
  };
  if (reason) manifest.reason = reason;
  return manifest;
}

async function publishPreparing({ version, tag, reason, releasePublishedAt = null }) {
  await fsp.mkdir(outDir, { recursive: true });
  await cleanupPartials();
  await cleanupManagedFiles(new Set());
  const manifest = baseManifest({ status: "preparing", version, tag, reason, releasePublishedAt });
  await writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`release en préparation (${reason}) — aucun binaire exposé, version source ${version}.`);
  return manifest;
}

function buildFileEntry(name, sha256, size) {
  const info = parseArchiveName(name);
  if (!info) throw new Error(`Nom d’archive invalide : ${name}`);
  return {
    name,
    platform: info.platform,
    os: info.os,
    arch: info.arch,
    format: "tar.gz",
    size,
    sha256,
    url: `downloads/${name}`,
  };
}

function sortFiles(files) {
  return files.slice().sort((a, b) => {
    const left = PLATFORM_ORDER.indexOf(a.platform);
    const right = PLATFORM_ORDER.indexOf(b.platform);
    if (left !== right) return (left === -1 ? 999 : left) - (right === -1 ? 999 : right);
    return a.name.localeCompare(b.name, "en");
  });
}

async function publishAvailable({ version, tag, files, releasePublishedAt = null }) {
  const sorted = sortFiles(files);
  for (const file of sorted) {
    const info = parseArchiveName(file.name);
    if (!info || info.version !== version) {
      throw new Error(`L’archive ${file.name} ne correspond pas à la version ${version}.`);
    }
  }
  await fsp.mkdir(outDir, { recursive: true });
  const keep = new Set(sorted.map((file) => file.name));
  keep.add("SHA256SUMS.txt");
  await cleanupManagedFiles(keep);
  await writeFileAtomic(checksumsPath, normalizeChecksums(sorted));
  const manifest = baseManifest({
    status: "available",
    version,
    tag,
    releasePublishedAt,
    files: sorted,
  });
  await writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const total = sorted.reduce((sum, file) => sum + file.size, 0);
  log(`release ${tag} publiée sur le site : ${sorted.length} archive(s), ${(total / 1024 / 1024).toFixed(1)} Mio vérifiés.`);
  return manifest;
}

async function prepareFromDirectory(sourceDir, { tag }) {
  let names;
  try {
    names = await fsp.readdir(sourceDir);
  } catch (error) {
    throw new Error(`Dossier source illisible (${sourceDir}) : ${error.message}`);
  }
  const archiveNames = names.filter((name) => ARCHIVE_RE.test(name)).sort();
  if (archiveNames.length === 0) {
    if (requireAssets) throw new Error(`Aucune archive native valide dans ${sourceDir}.`);
    return publishPreparing({
      version: fallbackVersion,
      tag: tag || `v${fallbackVersion}`,
      reason: "no-local-assets",
    });
  }

  const versions = new Set(archiveNames.map((name) => parseArchiveName(name).version));
  if (versions.size !== 1) throw new Error("Les archives fournies mélangent plusieurs versions.");
  const version = [...versions][0];
  const releaseTag = `v${version}`;
  if (tag && tag !== releaseTag) {
    throw new Error(`Le tag demandé (${tag}) ne correspond pas aux archives (${releaseTag}).`);
  }

  const sourceChecksumsPath = path.join(sourceDir, "SHA256SUMS.txt");
  if (!fs.existsSync(sourceChecksumsPath)) {
    throw new Error(`SHA256SUMS.txt est requis dans ${sourceDir} pour vérifier les archives.`);
  }
  const expected = parseChecksums(await fsp.readFile(sourceChecksumsPath, "utf8"));

  const verified = [];
  for (const name of archiveNames) {
    const expectedSha = expected.get(name);
    if (!expectedSha) throw new Error(`Empreinte SHA-256 absente de SHA256SUMS.txt pour ${name}.`);
    const sourcePath = path.join(sourceDir, name);
    const info = await sha256File(sourcePath);
    if (info.size <= 0) throw new Error(`Archive vide : ${name}.`);
    if (info.size > MAX_ARCHIVE_BYTES) throw new Error(`Archive trop volumineuse : ${name}.`);
    if (info.sha256 !== expectedSha) {
      throw new Error(`Checksum SHA-256 invalide pour ${name} ; publication refusée.`);
    }
    verified.push({ ...buildFileEntry(name, info.sha256, info.size), sourcePath });
  }

  await fsp.mkdir(outDir, { recursive: true });
  await cleanupPartials();
  const keep = new Set(verified.map((file) => file.name));
  keep.add("SHA256SUMS.txt");
  await cleanupManagedFiles(keep);
  for (const file of verified) {
    const destination = path.join(outDir, file.name);
    const tempPath = path.join(outDir, `.${file.name}.partial`);
    await fsp.copyFile(file.sourcePath, tempPath);
    await fsp.rename(tempPath, destination);
  }
  return publishAvailable({
    version,
    tag: releaseTag,
    files: verified.map(({ sourcePath: _sourcePath, ...file }) => file),
  });
}

function githubHeaders(accept) {
  const headers = {
    Accept: accept,
    "User-Agent": "2.0-code-site-publisher",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchRelease() {
  const base = `https://api.github.com/repos/${repo}/releases`;
  const url = requestedTag
    ? `${base}/tags/${encodeURIComponent(requestedTag)}`
    : `${base}/latest`;
  let response;
  try {
    response = await fetch(url, {
      headers: githubHeaders("application/vnd.github+json"),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new Error(`API GitHub injoignable (${url}) : ${error.message}`);
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new Error(`API GitHub ${response.status} pour ${url}${detail ? ` : ${detail}` : ""}`);
  }
  return response.json();
}

async function fetchText(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: githubHeaders("application/octet-stream"),
      redirect: "follow",
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    throw new Error(`Téléchargement de SHA256SUMS.txt impossible : ${error.message}`);
  }
  if (!response.ok) throw new Error(`Téléchargement de SHA256SUMS.txt refusé (HTTP ${response.status}).`);
  const text = await response.text();
  if (text.length > 1024 * 1024) throw new Error("SHA256SUMS.txt dépasse la taille maximale autorisée.");
  return text;
}

async function downloadFile(url, destination) {
  if (!/^https:\/\//.test(url)) throw new Error(`URL d’asset non sécurisée : ${url}`);
  const headers = { "User-Agent": "2.0-code-site-publisher", Accept: "application/octet-stream" };
  if (token && /^https:\/\/(?:api\.)?github\.com\//.test(url)) {
    headers.Authorization = `Bearer ${token}`;
  }
  let response;
  try {
    response = await fetch(url, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(300_000),
    });
  } catch (error) {
    throw new Error(`Téléchargement impossible (${url}) : ${error.message}`);
  }
  if (!response.ok || !response.body) {
    throw new Error(`Téléchargement refusé (HTTP ${response.status}) : ${url}`);
  }
  const hash = crypto.createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_ARCHIVE_BYTES) {
        callback(new Error("Archive supérieure à la taille maximale autorisée (600 Mio)."));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body),
    meter,
    fs.createWriteStream(destination, { mode: 0o600 }),
  );
  if (size === 0) throw new Error(`Archive vide reçue depuis ${url}.`);
  return { sha256: hash.digest("hex"), size };
}

async function prepareFromRelease() {
  const release = await fetchRelease();
  if (!release) {
    if (requireAssets) {
      throw new Error(
        requestedTag
          ? `Release ${requestedTag} introuvable dans ${repo} ; impossible de publier les téléchargements.`
          : `Aucune release publiée dans ${repo} ; impossible de publier les téléchargements.`,
      );
    }
    const tagVersion = requestedTag.match(TAG_RE)?.[1];
    return publishPreparing({
      version: tagVersion ?? fallbackVersion,
      tag: requestedTag || `v${fallbackVersion}`,
      reason: requestedTag ? "release-not-found" : "no-published-release",
    });
  }

  const releaseTag = typeof release.tag_name === "string" ? release.tag_name : requestedTag;
  if (!releaseTag) throw new Error("La release GitHub ne contient pas de tag exploitable.");
  if (requestedTag && releaseTag !== requestedTag) {
    throw new Error(`La release retournée (${releaseTag}) ne correspond pas au tag demandé (${requestedTag}).`);
  }
  const version = releaseTag.match(TAG_RE)?.[1] ?? releaseTag.replace(/^v/, "");
  const releasePublishedAt = typeof release.published_at === "string" ? release.published_at : null;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const archives = assets.filter((asset) => typeof asset?.name === "string" && ARCHIVE_RE.test(asset.name));

  if (archives.length === 0) {
    if (requireAssets) throw new Error(`La release ${releaseTag} ne contient aucune archive native valide.`);
    return publishPreparing({
      version,
      tag: releaseTag,
      reason: "release-without-assets",
      releasePublishedAt,
    });
  }

  for (const asset of archives) {
    const info = parseArchiveName(asset.name);
    if (info.version !== version) {
      throw new Error(`L’archive ${asset.name} ne correspond pas à la release ${releaseTag}.`);
    }
  }

  const checksumsAsset = assets.find((asset) => asset?.name === "SHA256SUMS.txt");
  if (!checksumsAsset) {
    throw new Error(`La release ${releaseTag} ne contient pas SHA256SUMS.txt ; publication des téléchargements refusée.`);
  }
  const checksumsUrl = checksumsAsset.browser_download_url || checksumsAsset.url;
  if (!checksumsUrl) throw new Error("URL de SHA256SUMS.txt introuvable dans la release.");
  const expected = parseChecksums(await fetchText(checksumsUrl));

  await fsp.mkdir(outDir, { recursive: true });
  await cleanupPartials();

  const sortedAssets = archives.slice().sort((a, b) => {
    const left = PLATFORM_ORDER.indexOf(parseArchiveName(a.name).platform);
    const right = PLATFORM_ORDER.indexOf(parseArchiveName(b.name).platform);
    return (left === -1 ? 999 : left) - (right === -1 ? 999 : right) || a.name.localeCompare(b.name, "en");
  });

  const staged = [];
  try {
    for (const asset of sortedAssets) {
      const expectedSha = expected.get(asset.name);
      if (!expectedSha) {
        throw new Error(`Empreinte SHA-256 absente de SHA256SUMS.txt pour ${asset.name}.`);
      }
      const url = asset.browser_download_url;
      if (typeof url !== "string" || !url) throw new Error(`URL de téléchargement absente pour ${asset.name}.`);
      const tempPath = path.join(outDir, `.${asset.name}.partial`);
      const info = await downloadFile(url, tempPath);
      if (info.sha256 !== expectedSha) {
        throw new Error(`Checksum SHA-256 invalide pour ${asset.name} ; publication refusée.`);
      }
      if (typeof asset.size === "number" && asset.size > 0 && asset.size !== info.size) {
        throw new Error(`Taille téléchargée inattendue pour ${asset.name} (${info.size} au lieu de ${asset.size}).`);
      }
      staged.push({
        name: asset.name,
        tempPath,
        ...buildFileEntry(asset.name, info.sha256, info.size),
      });
    }

    const keep = new Set(staged.map((file) => file.name));
    keep.add("SHA256SUMS.txt");
    await cleanupManagedFiles(keep);
    for (const file of staged) {
      await fsp.rename(file.tempPath, path.join(outDir, file.name));
    }
    return await publishAvailable({
      version,
      tag: releaseTag,
      releasePublishedAt,
      files: staged.map(({ tempPath: _tempPath, ...file }) => file),
    });
  } catch (error) {
    await cleanupPartials();
    throw error;
  }
}

async function main() {
  if (fromDir) {
    // --from-dir simule le dossier release-assets du workflow, sans réseau.
    const manifest = await prepareFromDirectory(fromDir, { tag: requestedTag });
    if (manifest.status === "available") {
      log("mode local : manifeste et archives prêts dans " + path.relative(siteDir, outDir));
    }
    return;
  }
  await prepareFromRelease();
}

main().catch((error) => {
  console.error(`[downloads] Échec : ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
