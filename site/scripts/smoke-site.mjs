#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(site, file), "utf8");
const htmlFiles = ["index.html", "docs.html", "404.html"];
const requiredFiles = [
  "index.html", "docs.html", "404.html", ".nojekyll", "robots.txt", "sitemap.xml",
  "assets/app.js", "assets/style.css", "assets/favicon.svg", "assets/og.png", "data/providers.json",
];

for (const file of requiredFiles) {
  assert.ok(fs.statSync(path.join(site, file)).isFile(), `Fichier requis absent : ${file}`);
}

const errors = [];
for (const file of htmlFiles) {
  const html = read(file);
  assert.match(html, /<html lang="(?:fr|en)"/, `${file}: langue de document absente`);
  assert.match(html, /<main\b/, `${file}: zone main absente`);
  assert.match(html, /assets\/style\.css/, `${file}: feuille CSS relative absente`);
  assert.match(html, /assets\/app\.js/, `${file}: JavaScript relatif absent`);
  for (const match of html.matchAll(/\b(?:href|src)="([^"#][^"]*)"/g)) {
    const target = match[1];
    if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(target)) continue;
    const localPath = decodeURIComponent(target.split(/[?#]/, 1)[0]);
    const resolved = path.resolve(path.dirname(path.join(site, file)), localPath);
    if (!resolved.startsWith(`${site}${path.sep}`) && resolved !== site) {
      errors.push(`${file}: chemin non relatif / hors racine ${target}`);
    } else if (!fs.existsSync(resolved)) {
      errors.push(`${file}: cible locale manquante ${target}`);
    }
  }
}

const home = read("index.html");
for (const text of ["332", "BYOK", "OpenRoute", "1,5×", "télémétrie", "models.dev", "Lecture seule"]) {
  assert.ok(home.toLowerCase().includes(text.toLowerCase()), `Contenu essentiel absent : ${text}`);
}
assert.ok(read("../docs/CUSTOMIZATION.md").includes("mcpServers"), "Guide MCP absent de la documentation")
for (const selector of ["data-tabs", "data-terminal", "data-explorer", "theme-toggle"]) {
  assert.ok(home.includes(selector), `Contrôle JavaScript absent du HTML : ${selector}`);
}

const providers = JSON.parse(read("data/providers.json"));
assert.equal(providers.meta.catalogCount, 332, "Le snapshot catalogue doit compter 332 fournisseurs");
assert.ok(providers.meta.wiredCount > 0, "Aucun preset câblé déclaré");
assert.equal(providers.providers.length, providers.meta.totalCount);
assert.ok(providers.providers.some((provider) => provider.id === "cyberneurova"));
assert.ok(providers.providers.some((provider) => provider.support === "catalog"));
assert.ok(providers.providers.every((provider) => provider.support === "wired" || provider.support === "catalog"));

if (errors.length) throw new Error(errors.join("\n"));
console.log(`Site smoke OK : ${htmlFiles.length} pages, ${requiredFiles.length} assets, ${providers.providers.length} fournisseurs (${providers.meta.wiredCount} câblés, ${providers.meta.catalogOnlyCount} catalogue seul).`);
