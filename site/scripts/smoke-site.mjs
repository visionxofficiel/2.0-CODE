#!/usr/bin/env node
// Contrôles statiques du site public 2.0-CODE.
// Usage : node site/scripts/smoke-site.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(site, "..");
const read = (file) => fs.readFileSync(path.join(site, file), "utf8");
const readRepo = (file) => fs.readFileSync(path.join(repo, file), "utf8");
const exists = (file) => fs.existsSync(path.join(site, file));
const htmlFiles = ["index.html", "downloads.html", "docs.html", "404.html"];
const requiredFiles = [
  "index.html", "downloads.html", "docs.html", "404.html", ".nojekyll", "robots.txt", "sitemap.xml",
  "assets/app.js", "assets/style.css", "assets/favicon.svg", "assets/og.png", "data/providers.json",
  "downloads/manifest.json", "downloads/.gitignore",
  "scripts/prepare-downloads.mjs", "scripts/test-prepare-downloads.mjs",
];
const ARCHIVE_RE = /^2\.0-code-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-(windows|linux|darwin)-(x64|arm64)\.tar\.gz$/;
const errors = [];
const fail = (message) => errors.push(message);

for (const file of requiredFiles) {
  assert.ok(exists(file), `Fichier requis absent : ${file}`);
}
for (const file of ["npm/2.0-code/install.mjs", "npm/2.0-code/lib.mjs", "npm/2.0-code/README.md", ".github/workflows/pages.yml", ".github/workflows/release.yml", ".github/workflows/ci.yml"]) {
  assert.ok(fs.existsSync(path.join(repo, file)), `Fichier requis absent : ${file}`);
}

/* ------------------------------------------------------------------ */
/* 1. Analyse HTML : attributs, IDs, liens locaux, ancres              */
/* ------------------------------------------------------------------ */
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;

function parseAttrs(source) {
  const attrs = new Map();
  for (const match of source.matchAll(ATTR_RE)) {
    attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? "");
  }
  return attrs;
}

const pageIds = new Map();
for (const file of htmlFiles) {
  const html = read(file);
  const ids = new Set();
  for (const match of html.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const id = match[1] ?? match[2] ?? "";
    if (!id) continue;
    if (ids.has(id)) fail(`${file}: identifiant HTML dupliqué « ${id} »`);
    ids.add(id);
  }
  pageIds.set(file, ids);
}

const localTargetsCache = new Map();
function checkLocalTarget(file, rawTarget, kind) {
  const target = rawTarget.trim();
  if (!target) return;
  if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(target)) return;
  const is404 = file === "404.html";
  const [beforeHash, hash = ""] = target.split("#");
  const pathPart = beforeHash.split("?")[0];
  let page = file;
  let fsPath;
  if (is404) {
    if (!pathPart) {
      page = "404.html";
      fsPath = path.join(site, "404.html");
    } else {
      if (!pathPart.startsWith("/2.0-CODE/")) {
        fail(`${file}: chemin local non préfixé par /2.0-CODE/ (${kind}="${target}")`);
        return;
      }
      const relative = decodeURIComponent(pathPart.slice("/2.0-CODE/".length));
      if (!relative || relative.includes("..")) {
        fail(`${file}: chemin local invalide (${kind}="${target}")`);
        return;
      }
      fsPath = path.join(site, relative);
      if (!fsPath.startsWith(`${site}${path.sep}`)) {
        fail(`${file}: chemin hors du site (${kind}="${target}")`);
        return;
      }
      page = relative.endsWith("/") ? `${relative}index.html` : relative;
      if (fsPath.endsWith(path.sep) || fs.existsSync(fsPath) && fs.statSync(fsPath).isDirectory()) fsPath = path.join(fsPath, "index.html");
    }
  } else {
    if (pathPart.startsWith("/")) {
      fail(`${file}: chemin absolu interdit hors 404 (${kind}="${target}")`);
      return;
    }
    if (!pathPart) {
      page = file;
      fsPath = path.join(site, file);
    } else {
      const relative = decodeURIComponent(pathPart);
      if (relative.includes("..")) {
        fail(`${file}: chemin parent interdit (${kind}="${target}")`);
        return;
      }
      fsPath = path.join(site, relative);
      if (!fsPath.startsWith(`${site}${path.sep}`)) {
        fail(`${file}: chemin hors du site (${kind}="${target}")`);
        return;
      }
      page = relative;
    }
  }
  if (!fs.existsSync(fsPath)) {
    fail(`${file}: cible locale manquante (${kind}="${target}")`);
    return;
  }
  if (hash && htmlFiles.includes(page)) {
    if (!pageIds.get(page).has(decodeURIComponent(hash))) {
      fail(`${file}: ancre introuvable (${kind}="${target}")`);
    }
  }
}

for (const file of htmlFiles) {
  const html = read(file);
  assert.match(html, /^<!doctype html>/i, `${file}: doctype manquant`);
  assert.match(html, /<html lang="(?:fr|en)"/, `${file}: langue de document absente`);
  assert.match(html, /<meta name="viewport"/, `${file}: viewport absent`);
  assert.match(html, /<main\b[^>]*\bid="main"/, `${file}: zone main#main absente`);
  assert.match(html, /class="skip-link"/, `${file}: lien d’évitement absent`);
  assert.match(html, /<title[^>]*data-en="[^"]+"/, `${file}: titre traduisible absent`);
  assert.match(html, /data-en="[^"]+"/, `${file}: aucune traduction anglaise data-en`);
  if (file === "404.html") {
    assert.match(html, /href="\/2\.0-CODE\/assets\/style\.css"/, `${file}: feuille CSS absolue /2.0-CODE/ absente`);
    assert.match(html, /src="\/2\.0-CODE\/assets\/app\.js"/, `${file}: JavaScript absolu /2.0-CODE/ absent`);
    assert.match(html, /<meta name="robots" content="noindex">/, `${file}: noindex absent`);
  } else {
    assert.match(html, /href="assets\/style\.css"/, `${file}: feuille CSS relative absente`);
    assert.match(html, /src="assets\/app\.js"/, `${file}: JavaScript relatif absent`);
    assert.match(html, /<link rel="canonical" href="https:\/\/visionxofficiel\.github\.io\/2\.0-CODE\//, `${file}: canonical absent`);
  }
  assert.match(html, /data-set-lang="fr"/, `${file}: sélecteur de langue FR absent`);
  assert.match(html, /data-set-lang="en"/, `${file}: sélecteur de langue EN absent`);
  assert.match(html, /data-theme-toggle/, `${file}: contrôle de thème absent`);
  assert.match(html, /localStorage\.getItem\("code20-theme"\)/, `${file}: script inline de thème initial absent`);
  assert.match(html, /data-en-aria-label="Main navigation"/, `${file}: navigation traduisible absente`);
  assert.doesNotMatch(html, /http-equiv\s*=\s*["']?refresh/i, `${file}: meta refresh interdit`);
  assert.doesNotMatch(html, /\b(?:window\.)?location\.(?:href\s*=|assign\(|replace\()/i, `${file}: redirection JavaScript interdite`);
  if (/<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i.test(html)) fail(`${file}: script externe interdit`);
  if (/<link\b(?=[^>]*\brel\s*=\s*["']?(?:stylesheet|preload|modulepreload|preconnect|dns-prefetch)\b)[^>]*\bhref\s*=\s*["']https?:\/\//i.test(html)) {
    fail(`${file}: feuille de style ou préchargement externe interdit`);
  }
  assert.doesNotMatch(html, /(?:googletagmanager|google-analytics|plausible\.io|umami|cdn\.jsdelivr|unpkg\.com|cdnjs\.)/i, `${file}: analytics ou CDN externe détecté`);

  const duplicateAnchors = new Set();
  for (const match of html.matchAll(TAG_RE)) {
    const tagName = match[1].toLowerCase();
    const attrs = parseAttrs(match[2]);
    for (const [name, value] of attrs) {
      if (name === "href" || name === "src") {
        if (value.startsWith("#")) {
          if (value.length > 1 && !duplicateAnchors.has(value)) {
            duplicateAnchors.add(value);
            if (!pageIds.get(file).has(decodeURIComponent(value.slice(1)))) {
              fail(`${file}: ancre interne introuvable (${value})`);
            }
          }
        } else {
          checkLocalTarget(file, value, name);
        }
      }
      if (/github\.com\/[^"'\s]*\/releases/i.test(value)) {
        fail(`${file}: lien GitHub Releases interdit (${name}="${value}")`);
      }
      if (tagName === "a" && name === "download" && /^https?:/i.test(attrs.get("href") || "")) {
        fail(`${file}: téléchargement externe interdit (${attrs.get("href")})`);
      }
    }
  }
}

// Liens locaux de type téléchargement dans les pages : uniquement des fichiers locaux sous downloads/.
for (const file of htmlFiles) {
  const html = read(file);
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = parseAttrs(match[1]);
    if (!attrs.has("download")) continue;
    const href = attrs.get("href") || "";
    if (!/^(?:downloads\/|\/2\.0-CODE\/downloads\/)/.test(href)) {
      fail(`${file}: attribut download vers une cible non locale (${href || "sans href"})`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 2. JavaScript client : pas de redirection de téléchargement         */
/* ------------------------------------------------------------------ */
const appJs = read("assets/app.js");
assert.match(appJs, /initDownloads\(\)/, "app.js : initDownloads absent");
assert.match(appJs, /downloads\/manifest\.json/, "app.js : manifeste par défaut absent");
assert.ok(appJs.includes("/^downloads\\/[A-Za-z0-9][A-Za-z0-9._-]*$/"), "app.js : validation d’URL locale absente");
assert.match(appJs, /SHA256SUMS\.txt/, "app.js : lien SHA256SUMS.txt absent");
assert.ok(!/github\.com\/[^"'\s]*\/releases/i.test(appJs), "app.js : référence GitHub Releases interdite");
assert.ok(!/\blocation\.(?:href\s*=|assign\(|replace\()/i.test(appJs), "app.js : redirection de navigation interdite");
assert.ok(!/window\.open\s*\(/i.test(appJs), "app.js : ouverture de fenêtre externe inattendue");
const css = read("assets/style.css");
assert.ok(!/@import\b/i.test(css), "style.css : @import externe interdit");
assert.ok(!/url\(\s*["']?https?:\/\//i.test(css), "style.css : ressource externe interdite");
assert.match(css, /\[data-theme="light"\]/, "style.css : thème clair absent");

/* ------------------------------------------------------------------ */
/* 3. Contenu clé des pages                                            */
/* ------------------------------------------------------------------ */
const home = read("index.html");
for (const text of ["332", "BYOK", "OpenRoute", "1,5×", "télémétrie", "models.dev", "Lecture seule"]) {
  assert.ok(home.toLowerCase().includes(text.toLowerCase()), `Contenu essentiel absent de l’accueil : ${text}`);
}
for (const selector of ["data-tabs", "data-terminal", "data-explorer", 'data-downloads="compact"', "data-release-badge", 'data-manifest="downloads/manifest.json"', "data-theme-toggle"]) {
  assert.ok(home.includes(selector), `Contrôle ou section absent de l’accueil : ${selector}`);
}
assert.ok(home.includes('href="downloads.html"'), "Accueil : CTA Télécharger vers downloads.html absent");
assert.ok(home.includes('id="telechargements"'), "Accueil : section téléchargements absente");

const downloads = read("downloads.html");
for (const selector of ['data-downloads="full"', 'data-manifest="downloads/manifest.json"', "data-release-badge", "download-flow-card", "No automatic hand-off to GitHub", 'href="#archives"', "<noscript", 'id="archives"', 'id="verifier"', 'id="sources"', 'id="provenance"', 'id="faq"', "SHA256SUMS.txt", "sha256sum -c SHA256SUMS.txt", "Get-FileHash"]) {
  assert.ok(downloads.includes(selector), `Page téléchargements : élément requis absent (${selector})`);
}
assert.ok(downloads.includes("Release en préparation"), "Page téléchargements : état « Release en préparation » absent du contenu statique");
assert.ok(!/<a\b[^>]*\bhref="downloads\/[^"]*\.tar\.gz"/i.test(downloads), "Page téléchargements : archive codée en dur dans le HTML (doit venir du manifeste)");

const docs = read("docs.html");
for (const id of ["demarrage", "installation", "configuration", "cli", "tui", "permissions", "personnalisation", "depannage"]) {
  assert.ok(docs.includes(`id="${id}"`), `Documentation : section #${id} absente`);
  assert.ok(docs.includes(`href="#${id}"`), `Documentation : lien de sommaire vers #${id} absent`);
}
for (const text of ["332", "16", "SHA256SUMS.txt", "mcpServers", "1,5×", "2code auth login", "2code doctor", "2code run", "TWOCODE_COMPUTER_USE=1"]) {
  assert.ok(docs.toLowerCase().includes(text.toLowerCase()), `Documentation : contenu attendu absent (${text})`);
}
assert.ok(read("../docs/CUSTOMIZATION.md").includes("mcpServers"), "Guide MCP absent de la documentation source");
assert.match(docs, /href="downloads\.html"/, "Documentation : lien vers downloads.html absent");

/* ------------------------------------------------------------------ */
/* 4. SEO, robots, sitemap                                             */
/* ------------------------------------------------------------------ */
const sitemap = read("sitemap.xml");
for (const loc of ["https://visionxofficiel.github.io/2.0-CODE/", "https://visionxofficiel.github.io/2.0-CODE/downloads.html", "https://visionxofficiel.github.io/2.0-CODE/docs.html"]) {
  assert.ok(sitemap.includes(`<loc>${loc}</loc>`), `Sitemap : URL absente (${loc})`);
}
assert.ok(sitemap.includes("<lastmod>2026-12-30</lastmod>"), "Sitemap : lastmod attendu absent");
const robots = read("robots.txt");
assert.match(robots, /^User-agent: \*/m, "robots.txt : User-agent absent");
assert.match(robots, /^Allow: \//m, "robots.txt : Allow absent");
assert.ok(robots.includes("Sitemap: https://visionxofficiel.github.io/2.0-CODE/sitemap.xml"), "robots.txt : sitemap absent");

/* ------------------------------------------------------------------ */
/* 5. Catalogue fournisseurs                                           */
/* ------------------------------------------------------------------ */
const providers = JSON.parse(read("data/providers.json"));
assert.equal(providers.meta.catalogCount, 332, "Le snapshot catalogue doit compter 332 fournisseurs");
assert.ok(providers.meta.wiredCount > 0, "Aucun preset câblé déclaré");
assert.equal(providers.providers.length, providers.meta.totalCount);
assert.ok(providers.providers.some((provider) => provider.id === "cyberneurova"));
assert.ok(providers.providers.some((provider) => provider.support === "catalog"));
assert.ok(providers.providers.every((provider) => provider.support === "wired" || provider.support === "catalog"));

/* ------------------------------------------------------------------ */
/* 6. Manifeste des téléchargements et fichiers locaux                 */
/* ------------------------------------------------------------------ */
const downloadsDir = path.join(site, "downloads");
const manifest = JSON.parse(read("downloads/manifest.json"));
assert.equal(manifest.schemaVersion, 1, "Manifeste : schemaVersion doit valoir 1");
assert.equal(manifest.product, "2.0-CODE", "Manifeste : produit inattendu");
assert.ok(["preparing", "available"].includes(manifest.status), "Manifeste : statut invalide");
assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "Manifeste : version invalide");
assert.equal(manifest.tag, `v${manifest.version}`, "Manifeste : tag incohérent avec la version");
assert.ok(Array.isArray(manifest.files), "Manifeste : files doit être un tableau");
assert.equal(typeof manifest.totalSize, "number", "Manifeste : totalSize doit être un nombre");

const downloadEntries = fs.readdirSync(downloadsDir).sort();
const archiveEntries = downloadEntries.filter((name) => ARCHIVE_RE.test(name));
const allowedMeta = new Set([".gitignore", "manifest.json"]);

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => { hash.update(chunk); size += chunk.length; });
    stream.on("error", reject);
    stream.on("end", () => resolve({ sha256: hash.digest("hex"), size }));
  });
}

if (manifest.status === "preparing") {
  assert.equal(manifest.files.length, 0, "Manifeste preparing : files doit être vide");
  assert.equal(manifest.checksums, null, "Manifeste preparing : checksums doit être null");
  assert.equal(manifest.totalSize, 0, "Manifeste preparing : totalSize doit valoir 0");
  assert.equal(archiveEntries.length, 0, "Manifeste preparing : aucune archive ne doit être présente dans downloads/");
  assert.ok(!downloadEntries.includes("SHA256SUMS.txt"), "Manifeste preparing : SHA256SUMS.txt ne doit pas être présent");
  for (const entry of downloadEntries) {
    if (!allowedMeta.has(entry)) fail(`downloads/: fichier non géré en état preparing (${entry})`);
  }
} else {
  assert.ok(manifest.files.length > 0, "Manifeste available : files ne peut pas être vide");
  assert.equal(manifest.checksums, "downloads/SHA256SUMS.txt", "Manifeste available : checksums doit pointer vers downloads/SHA256SUMS.txt");
  const checksumsPath = path.join(downloadsDir, "SHA256SUMS.txt");
  assert.ok(fs.existsSync(checksumsPath), "Manifeste available : downloads/SHA256SUMS.txt absent");
  const expected = new Map();
  for (const rawLine of fs.readFileSync(checksumsPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/);
    assert.ok(match, `SHA256SUMS.txt : ligne non normalisée (${line.slice(0, 80)})`);
    assert.ok(!expected.has(match[2]), `SHA256SUMS.txt : entrée dupliquée (${match[2]})`);
    expected.set(match[2], match[1]);
  }
  const seenNames = new Set();
  let total = 0;
  for (const item of manifest.files) {
    const name = item?.name;
    assert.ok(typeof name === "string" && ARCHIVE_RE.test(name), `Manifeste : nom d’archive invalide (${name})`);
    assert.ok(!seenNames.has(name), `Manifeste : archive listée deux fois (${name})`);
    seenNames.add(name);
    const nameMatch = ARCHIVE_RE.exec(name);
    assert.equal(nameMatch[1], manifest.version, `Manifeste : version d’archive incohérente (${name})`);
    assert.equal(item.platform, `${nameMatch[2]}-${nameMatch[3]}`, `Manifeste : platform incohérente (${name})`);
    assert.equal(item.os, nameMatch[2], `Manifeste : os incohérent (${name})`);
    assert.equal(item.arch, nameMatch[3], `Manifeste : arch incohérente (${name})`);
    assert.equal(item.format, "tar.gz", `Manifeste : format inattendu (${name})`);
    assert.equal(item.url, `downloads/${name}`, `Manifeste : url doit être locale et relative (${name})`);
    assert.match(item.sha256, /^[a-f0-9]{64}$/, `Manifeste : sha256 invalide (${name})`);
    assert.ok(Number.isSafeInteger(item.size) && item.size > 0, `Manifeste : taille invalide (${name})`);
    assert.equal(expected.get(name), item.sha256, `SHA256SUMS.txt : empreinte différente du manifeste (${name})`);
    const archivePath = path.join(downloadsDir, name);
    assert.ok(fs.existsSync(archivePath), `downloads/: archive listée absente (${name})`);
    const actual = await sha256File(archivePath);
    assert.equal(actual.size, item.size, `downloads/: taille réelle inattendue (${name})`);
    assert.equal(actual.sha256, item.sha256, `downloads/: SHA-256 réel inattendu (${name})`);
    total += item.size;
  }
  assert.equal(manifest.totalSize, total, "Manifeste : totalSize incohérent");
  assert.deepEqual([...expected.keys()].sort(), [...seenNames].sort(), "SHA256SUMS.txt : liste de fichiers différente du manifeste");
  for (const entry of downloadEntries) {
    if (allowedMeta.has(entry) || entry === "SHA256SUMS.txt") continue;
    if (!seenNames.has(entry)) fail(`downloads/: fichier non référencé par le manifeste (${entry})`);
  }
}

/* ------------------------------------------------------------------ */
/* 7. Installeur npm : téléchargement depuis le site, sans GitHub      */
/* ------------------------------------------------------------------ */
const npmInstall = readRepo("npm/2.0-code/install.mjs");
const npmLib = readRepo("npm/2.0-code/lib.mjs");
const npmReadme = readRepo("npm/2.0-code/README.md");
const npmAll = `${npmInstall}\n${npmLib}\n${npmReadme}`;
assert.doesNotMatch(npmAll, /github\.com\/[^"'\s)]*\/releases/i, "npm/2.0-code : lien GitHub Releases interdit");
assert.doesNotMatch(npmAll, /releases\/(?:download|latest)/i, "npm/2.0-code : chemin releases/download ou latest interdit");
assert.doesNotMatch(npmInstall, /github\.com/i, "npm/2.0-code/install.mjs : URL GitHub inattendue");
assert.ok(npmLib.includes("https://visionxofficiel.github.io/2.0-CODE/downloads"), "npm/2.0-code/lib.mjs : URL du site officiel absente");
assert.ok(npmLib.includes("TWOCODE_DOWNLOAD_BASE_URL"), "npm/2.0-code/lib.mjs : override TWOCODE_DOWNLOAD_BASE_URL absent");
assert.ok(npmInstall.includes("downloadBaseURL("), "npm/2.0-code/install.mjs : downloadBaseURL non utilisé");
assert.ok(npmInstall.includes("SHA256SUMS.txt"), "npm/2.0-code/install.mjs : SHA256SUMS.txt non vérifié");
assert.ok(npmInstall.includes('createHash("sha256")'), "npm/2.0-code/install.mjs : vérification SHA-256 absente");
assert.ok(npmInstall.includes("expectedChecksum("), "npm/2.0-code/install.mjs : expectedChecksum non utilisé");
assert.match(npmLib, /export function downloadBaseURL/, "npm/2.0-code/lib.mjs : downloadBaseURL absent");
assert.ok(!/releases\.html|\/releases\b/i.test(npmReadme), "npm/2.0-code/README.md : mention de releases à remplacer ?");

/* ------------------------------------------------------------------ */
/* 8. Workflows : pipeline de publication des téléchargements          */
/* ------------------------------------------------------------------ */
const pagesYml = readRepo(".github/workflows/pages.yml");
const releaseYml = readRepo(".github/workflows/release.yml");
for (const snippet of ["release:", "workflow_dispatch:", "test-prepare-downloads.mjs", "build-providers.mjs", "prepare-downloads.mjs", "prepare-downloads.mjs --require-assets", "smoke-site.mjs", "GITHUB_TOKEN", "RELEASE_TAG", "upload-pages-artifact", "deploy-pages", "_site", "cp -a site/. _site/"]) {
  assert.ok(pagesYml.includes(snippet), `pages.yml : élément attendu absent (${snippet})`);
}
assert.ok(pagesYml.includes("rm -rf _site/scripts _site/README.md"), "pages.yml : scripts/README non exclus du staging");
assert.ok(pagesYml.includes("test ! -e _site/scripts") && pagesYml.includes("test ! -e _site/README.md"), "pages.yml : vérification d’exclusion du staging absente");
assert.match(releaseYml, /actions: write/, "release.yml : permission actions: write absente pour déclencher Pages");
assert.match(releaseYml, /gh workflow run pages\.yml/, "release.yml : déclenchement de pages.yml absent");
assert.match(releaseYml, /-f "tag=\$RELEASE_TAG"/, "release.yml : tag non transmis à pages.yml");
assert.ok(readRepo(".github/workflows/ci.yml").includes("test-prepare-downloads.mjs"), "ci.yml : test du pipeline de téléchargement absent");

if (errors.length) {
  throw new Error(`Smoke site en échec (${errors.length}) :\n- ${errors.join("\n- ")}`);
}

const downloadSummary = manifest.status === "available"
  ? `${manifest.files.length} archive(s) vérifiée(s)`
  : "release en préparation, aucune archive publiée";
console.log(`Site smoke OK : ${htmlFiles.length} pages, ${requiredFiles.length} fichiers requis, ${providers.providers.length} fournisseurs (${providers.meta.wiredCount} câblés, ${providers.meta.catalogOnlyCount} catalogue seul), téléchargements : ${downloadSummary}.`);
