/* ==========================================================================
   2.0 CODE — site public : interactions natives, sans dépendance.
   - langue FR/EN (blocs [data-lang] + textes [data-en] + attributs data-en-*)
   - thème clair/sombre mémorisé
   - onglets d'installation accessibles
   - boutons « copier »
   - démonstration terminal animée (respecte prefers-reduced-motion)
   - explorateur du catalogue fournisseurs (fetch relatif data/providers.json)
   ========================================================================== */
(() => {
  "use strict";

  const doc = document.documentElement;
  const STORAGE_LANG = "code20-lang";
  const STORAGE_THEME = "code20-theme";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const reducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false, addEventListener: null };

  const storage = {
    get(key) {
      try { return window.localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, value); } catch { /* stockage indisponible : préférence non persistée */ }
    },
  };

  const UI = {
    fr: {
      copy: "Copier",
      copied: "Copié !",
      copyFailed: "Copie impossible",
      copiedStatus: "Commande copiée dans le presse-papiers.",
      copyFailedStatus: "Copie impossible : sélectionnez le texte manuellement.",
      themeToLight: "Activer le thème clair",
      themeToDark: "Activer le thème sombre",
      menuOpen: "Ouvrir le menu de navigation",
      menuClose: "Fermer le menu de navigation",
      searchPlaceholder: "Rechercher un fournisseur (nom ou identifiant)…",
      loading: "Chargement du catalogue…",
      results: (shown, total) => `${shown} fournisseur${shown > 1 ? "s" : ""} affiché${shown > 1 ? "s" : ""} sur ${total}`,
      wired: "Câblé",
      catalogBadge: "Catalogue seul",
      docs: "Documentation",
      docsAria: (name) => `Documentation de ${name} (nouvel onglet)`,
      loadMore: (count) => `Afficher ${count} fournisseur${count > 1 ? "s" : ""} de plus`,
      error: "Impossible de charger le catalogue (data/providers.json). Ouvrez le site via un serveur HTTP local ou consultez la liste complète dans le dépôt.",
      empty: "Aucun fournisseur ne correspond à cette recherche.",
    },
    en: {
      copy: "Copy",
      copied: "Copied!",
      copyFailed: "Copy failed",
      copiedStatus: "Command copied to clipboard.",
      copyFailedStatus: "Copy failed: select the text manually.",
      themeToLight: "Switch to light theme",
      themeToDark: "Switch to dark theme",
      menuOpen: "Open navigation menu",
      menuClose: "Close navigation menu",
      searchPlaceholder: "Search providers (name or ID)…",
      loading: "Loading catalog…",
      results: (shown, total) => `${shown} provider${shown > 1 ? "s" : ""} shown of ${total}`,
      wired: "Wired",
      catalogBadge: "Catalog only",
      docs: "Documentation",
      docsAria: (name) => `${name} documentation (new tab)`,
      loadMore: (count) => `Show ${count} more provider${count > 1 ? "s" : ""}`,
      error: "Could not load the catalog (data/providers.json). Serve the site over a local HTTP server or browse the full list in the repository.",
      empty: "No provider matches this search.",
    },
  };

  const getLang = () => (doc.lang === "en" ? "en" : "fr");
  const t = () => UI[getLang()];
  const currentTheme = () => (doc.getAttribute("data-theme") === "light" ? "light" : "dark");

  /* ------------------------------------------------------------------ */
  /* Région d'annonces pour lecteurs d'écran                             */
  /* ------------------------------------------------------------------ */
  let liveRegion = null;
  const announce = (message) => {
    if (!liveRegion) {
      liveRegion = $("#site-live");
      if (!liveRegion) {
        liveRegion = document.createElement("div");
        liveRegion.id = "site-live";
        liveRegion.className = "sr-only";
        liveRegion.setAttribute("aria-live", "polite");
        liveRegion.setAttribute("aria-atomic", "true");
        document.body.appendChild(liveRegion);
      }
    }
    liveRegion.textContent = "";
    window.setTimeout(() => { liveRegion.textContent = message; }, 30);
  };

  /* ------------------------------------------------------------------ */
  /* Langue : blocs [data-lang] (CSS) + textes [data-en] + attributs     */
  /* ------------------------------------------------------------------ */
  const ATTR_MAP = [
    ["data-en-aria-label", "aria-label"],
    ["data-en-title", "title"],
    ["data-en-placeholder", "placeholder"],
    ["data-en-content", "content"],
    ["data-en-alt", "alt"],
  ];

  const textNodes = [];
  const attrNodes = [];

  function collectTranslations() {
    for (const el of $$("[data-en]")) {
      if (textNodes.some((entry) => entry.el === el)) continue;
      const isTitle = el.tagName === "TITLE";
      textNodes.push({ el, isTitle, fr: isTitle ? el.textContent : el.innerHTML });
    }
    for (const [dataAttr, attr] of ATTR_MAP) {
      for (const el of $$(`[${dataAttr}]`)) {
        if (attrNodes.some((entry) => entry.el === el && entry.attr === attr)) continue;
        attrNodes.push({ el, dataAttr, attr, fr: el.getAttribute(attr) || "" });
      }
    }
  }

  function applyTranslations() {
    const lang = getLang();
    for (const entry of textNodes) {
      const en = entry.el.getAttribute("data-en") || "";
      if (entry.isTitle) entry.el.textContent = lang === "en" ? en : entry.fr;
      else entry.el.innerHTML = lang === "en" ? en : entry.fr;
    }
    for (const entry of attrNodes) {
      const en = entry.el.getAttribute(entry.dataAttr) || "";
      entry.el.setAttribute(entry.attr, lang === "en" ? en : entry.fr);
    }
  }

  function syncStaticControls() {
    for (const btn of $$("[data-set-lang]")) {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-set-lang") === getLang()));
    }
    syncThemeLabels();
    syncMenuLabel();
  }

  let languageListeners = [];
  function applyLang(lang, { persist = true } = {}) {
    const next = lang === "en" ? "en" : "fr";
    doc.lang = next;
    applyTranslations();
    syncStaticControls();
    if (persist) storage.set(STORAGE_LANG, next);
    for (const listener of languageListeners) {
      try { listener(next); } catch (error) { console.error(error); }
    }
  }

  function initLanguage() {
    collectTranslations();
    const buttons = $$("[data-set-lang]");
    for (const button of buttons) {
      button.addEventListener("click", () => applyLang(button.getAttribute("data-set-lang")));
    }
    // Si le script inline du <head> n'a pas pu s'exécuter, on applique la préférence ici.
    const saved = storage.get(STORAGE_LANG);
    const initial = saved === "en" ? "en" : (doc.lang === "en" ? "en" : "fr");
    applyLang(initial, { persist: false });
  }

  /* ------------------------------------------------------------------ */
  /* Thème                                                               */
  /* ------------------------------------------------------------------ */
  function syncThemeLabels() {
    const dark = currentTheme() === "dark";
    const label = dark ? t().themeToLight : t().themeToDark;
    for (const button of $$(".theme-toggle")) {
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    }
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#060a0f" : "#f4f7fa");
  }

  function applyTheme(theme, { persist = true } = {}) {
    const next = theme === "light" ? "light" : "dark";
    doc.setAttribute("data-theme", next);
    syncThemeLabels();
    if (persist) storage.set(STORAGE_THEME, next);
  }

  function initTheme() {
    for (const button of $$(".theme-toggle")) {
      button.addEventListener("click", () => {
        applyTheme(currentTheme() === "dark" ? "light" : "dark");
      });
    }
    applyTheme(currentTheme(), { persist: false });
  }

  /* ------------------------------------------------------------------ */
  /* Navigation mobile                                                   */
  /* ------------------------------------------------------------------ */
  const header = $(".site-header");
  const navToggle = $(".nav-toggle");

  function syncMenuLabel() {
    if (!navToggle || !header) return;
    const open = header.classList.contains("nav-open");
    navToggle.setAttribute("aria-expanded", String(open));
    navToggle.setAttribute("aria-label", open ? t().menuClose : t().menuOpen);
  }

  function closeMenu() {
    if (!header || !header.classList.contains("nav-open")) return;
    header.classList.remove("nav-open");
    syncMenuLabel();
  }

  function initMenu() {
    if (!header || !navToggle) return;
    navToggle.addEventListener("click", () => {
      header.classList.toggle("nav-open");
      syncMenuLabel();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && header.classList.contains("nav-open")) {
        closeMenu();
        navToggle.focus();
      }
    });
    document.addEventListener("click", (event) => {
      if (!header.classList.contains("nav-open")) return;
      if (header.contains(event.target)) {
        if (event.target.closest && event.target.closest("a")) closeMenu();
      } else {
        closeMenu();
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Copie dans le presse-papiers                                        */
  /* ------------------------------------------------------------------ */
  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch { /* nouvelle tentative via l'ancienne API */ }
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.left = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    let ok = false;
    try {
      area.focus();
      area.select();
      area.setSelectionRange(0, text.length);
      ok = document.execCommand("copy");
    } catch { ok = false; }
    area.remove();
    return ok;
  }

  const copyStates = new Map();

  function copyLabelOf(button) {
    return $(".copy-label", button);
  }

  function resetCopyButton(button) {
    const state = copyStates.get(button);
    if (state && state.timer) window.clearTimeout(state.timer);
    copyStates.delete(button);
    button.classList.remove("is-copied", "is-failed");
    const label = copyLabelOf(button);
    if (label) {
      const en = label.getAttribute("data-en") || "";
      label.textContent = getLang() === "en" ? en : (label.dataset.frText || label.textContent);
    }
  }

  function feedbackCopy(button, ok) {
    const previous = copyStates.get(button);
    if (previous && previous.timer) window.clearTimeout(previous.timer);
    const label = copyLabelOf(button);
    if (label) {
      if (!label.dataset.frText) label.dataset.frText = label.textContent;
      label.textContent = ok ? t().copied : t().copyFailed;
    }
    button.classList.toggle("is-copied", ok);
    button.classList.toggle("is-failed", !ok);
    const timer = window.setTimeout(() => resetCopyButton(button), 2000);
    copyStates.set(button, { timer });
    announce(ok ? t().copiedStatus : t().copyFailedStatus);
  }

  function initCopy() {
    // Mémorise le libellé FR initial (pour les retours « Copié ! »).
    for (const label of $$(".copy-label")) {
      if (!label.dataset.frText) label.dataset.frText = label.textContent;
    }
    document.addEventListener("click", async (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target ? target.closest("[data-copy-target], [data-copy]") : null;
      if (!button) return;
      let text = button.getAttribute("data-copy");
      if (!text) {
        const selector = button.getAttribute("data-copy-target");
        let source = null;
        try { source = selector ? document.querySelector(selector) : null; } catch { source = null; }
        if (!source) return;
        text = source.textContent || "";
      }
      text = text.trim();
      if (!text) return;
      const ok = await copyToClipboard(text);
      feedbackCopy(button, ok);
    });
  }

  function resetAllCopyFeedback() {
    for (const button of Array.from(copyStates.keys())) resetCopyButton(button);
  }

  /* ------------------------------------------------------------------ */
  /* Onglets d'installation                                              */
  /* ------------------------------------------------------------------ */
  function initTabs() {
    for (const root of $$("[data-tabs]")) {
      const tabs = $$('[role="tab"]', root);
      if (!tabs.length) continue;

      const panelFor = (tab) => {
        const id = tab.getAttribute("aria-controls");
        return id ? document.getElementById(id) : null;
      };

      const activate = (tab, { focus = false } = {}) => {
        for (const item of tabs) {
          const selected = item === tab;
          item.setAttribute("aria-selected", String(selected));
          item.tabIndex = selected ? 0 : -1;
          const panel = panelFor(item);
          if (panel) panel.hidden = !selected;
        }
        if (focus) tab.focus();
      };

      tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => activate(tab));
        tab.addEventListener("keydown", (event) => {
          let nextIndex = null;
          if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
          else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
          else if (event.key === "Home") nextIndex = 0;
          else if (event.key === "End") nextIndex = tabs.length - 1;
          if (nextIndex === null) return;
          event.preventDefault();
          activate(tabs[nextIndex], { focus: true });
        });
      });

      // Lien profond éventuel : #panel-windows, #panel-linux…
      let initial = tabs.find((tab) => tab.getAttribute("aria-selected") === "true") || tabs[0];
      const hash = decodeURIComponent(window.location.hash.slice(1));
      if (hash) {
        const fromHash = tabs.find((tab) => tab.getAttribute("aria-controls") === hash);
        if (fromHash) initial = fromHash;
      }
      activate(initial);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Démonstration terminal animée                                       */
  /* ------------------------------------------------------------------ */
  function initTerminal() {
    const terminal = $("[data-terminal]");
    if (!terminal) return;

    const replayButton = $("[data-term-replay]", terminal);
    const steps = $$(".term-dialog [data-step]", terminal);
    const typedEls = $$(".term-dialog [data-typed]", terminal);
    const typedFull = typedEls.map((el) => el.textContent || "");
    const timers = [];
    let runToken = 0;
    let hasAutoPlayed = false;

    const clearTimers = () => {
      while (timers.length) window.clearTimeout(timers.pop());
    };
    const delay = (ms) => new Promise((resolve) => {
      const id = window.setTimeout(resolve, ms);
      timers.push(id);
    });
    const showStep = (step) => {
      for (const el of steps) {
        if (el.getAttribute("data-step") === String(step)) el.classList.add("is-visible");
      }
    };
    const showFinal = () => {
      clearTimers();
      runToken += 1;
      terminal.classList.remove("is-animating");
      for (const el of steps) el.classList.remove("is-visible");
      typedEls.forEach((el, index) => { el.textContent = typedFull[index] || ""; });
      if (replayButton) replayButton.disabled = false;
    };

    const play = async () => {
      clearTimers();
      runToken += 1;
      const token = runToken;
      if (reducedMotion.matches) { showFinal(); return; }

      terminal.classList.add("is-animating");
      for (const el of steps) el.classList.remove("is-visible");
      typedEls.forEach((el) => { el.textContent = ""; });
      if (replayButton) replayButton.disabled = true;
      const alive = () => token === runToken;

      showStep(1);
      await delay(420);
      if (!alive()) return;
      const full = typedFull[0] || "";
      for (let i = 1; i <= full.length; i += 1) {
        typedEls.forEach((el) => { el.textContent = full.slice(0, i); });
        if (i % 2 === 0 || i === full.length) {
          await delay(24);
          if (!alive()) return;
        }
      }
      await delay(420);
      if (!alive()) return;
      for (const step of [2, 3, 4, 5, 6]) {
        showStep(step);
        await delay(step === 6 ? 480 : 360);
        if (!alive()) return;
      }
      showStep(7);
      await delay(700);
      if (!alive()) return;
      showStep(8);
      if (replayButton) replayButton.disabled = false;
    };

    if (replayButton) replayButton.addEventListener("click", () => { if (!reducedMotion.matches) void play(); });

    const syncReducedMotion = () => {
      if (replayButton) replayButton.hidden = Boolean(reducedMotion.matches);
      if (reducedMotion.matches) showFinal();
    };
    if (reducedMotion.addEventListener) reducedMotion.addEventListener("change", syncReducedMotion);
    syncReducedMotion();
    if (reducedMotion.matches) return;

    const startOnce = () => {
      if (hasAutoPlayed) return;
      hasAutoPlayed = true;
      void play();
    };

    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.disconnect();
            startOnce();
            break;
          }
        }
      }, { threshold: 0.2 });
      observer.observe(terminal);
    } else {
      window.setTimeout(startOnce, 250);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Explorateur du catalogue fournisseurs                               */
  /* ------------------------------------------------------------------ */
  function initExplorer() {
    const root = $("[data-explorer]");
    if (!root) return;

    const input = $("#provider-search", root);
    const resultsEl = $("#provider-results", root);
    const statusEl = $("#provider-status", root);
    const emptyEl = $("#provider-empty", root);
    const moreButton = $("#provider-more", root);
    const chips = $$(".filter-chip", root);
    const PAGE_SIZE = 60;

    const state = {
      all: [],
      filter: "all",
      query: "",
      shown: 0,
      loaded: false,
      failed: false,
    };

    const normalize = (value) => String(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const safeDocsUrl = (value) => {
      if (typeof value !== "string") return null;
      try {
        const url = new URL(value, window.location.href);
        return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
      } catch { return null; }
    };
    const make = (tag, className, text) => {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = text;
      return el;
    };

    function currentFilter() {
      const q = normalize(state.query.trim());
      return state.all.filter((provider) => {
        if (state.filter === "wired" && provider.support !== "wired") return false;
        if (state.filter === "catalog" && provider.support === "wired") return false;
        if (!q) return true;
        return normalize(provider.name).includes(q) || normalize(provider.id).includes(q);
      });
    }

    function updateChips() {
      for (const chip of chips) {
        chip.setAttribute("aria-pressed", String(chip.getAttribute("data-filter") === state.filter));
      }
    }

    function updateUrl() {
      try {
        const url = new URL(window.location.href);
        if (state.query.trim()) url.searchParams.set("q", state.query.trim()); else url.searchParams.delete("q");
        if (state.filter !== "all") url.searchParams.set("support", state.filter); else url.searchParams.delete("support");
        window.history.replaceState(null, "", url.toString());
      } catch { /* historique indisponible */ }
    }

    function updateStaticTexts() {
      if (input) input.placeholder = t().searchPlaceholder;
      if (emptyEl) emptyEl.textContent = t().empty;
    }

    function render({ reset = true, syncUrl = true } = {}) {
      if (!state.loaded) return;
      updateStaticTexts();
      if (reset) state.shown = 0;
      const list = currentFilter();
      const visible = Math.min(Math.max(state.shown, reset ? PAGE_SIZE : state.shown), list.length);
      state.shown = visible;
      const fragment = document.createDocumentFragment();

      for (const provider of list.slice(0, visible)) {
        const wired = provider.support === "wired";
        const item = make("li", `provider-item${wired ? " is-wired" : ""}`);
        const top = make("div", "provider-item-top");
        top.appendChild(make("span", "provider-name", provider.name));
        top.appendChild(make("span", `badge ${wired ? "badge-wired" : "badge-catalog"}`, wired ? t().wired : t().catalogBadge));
        item.appendChild(top);
        item.appendChild(make("span", "provider-id", provider.id));

        const docs = safeDocsUrl(provider.docs);
        if (docs) {
          const foot = make("div", "provider-foot");
          const link = make("a", "provider-docs", t().docs);
          link.href = docs;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.setAttribute("aria-label", t().docsAria(provider.name));
          const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          icon.setAttribute("class", "icon");
          icon.setAttribute("aria-hidden", "true");
          const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
          use.setAttribute("href", "#i-external");
          icon.appendChild(use);
          link.appendChild(icon);
          foot.appendChild(link);
          item.appendChild(foot);
        }
        fragment.appendChild(item);
      }

      if (resultsEl) {
        resultsEl.replaceChildren(fragment);
        resultsEl.hidden = list.length === 0;
      }
      if (emptyEl) emptyEl.hidden = list.length !== 0;
      if (statusEl) {
        statusEl.classList.remove("explorer-error");
        statusEl.textContent = list.length === 0 ? "" : t().results(visible, list.length);
      }
      if (moreButton) {
        const remaining = list.length - visible;
        moreButton.hidden = remaining <= 0;
        moreButton.textContent = remaining > 0 ? t().loadMore(Math.min(PAGE_SIZE, remaining)) : "";
      }
      updateChips();
      if (syncUrl) updateUrl();
    }

    function updateCounts(meta) {
      if (!meta) return;
      for (const el of $$("[data-provider-count]")) {
        const key = el.getAttribute("data-provider-count");
        if (key && meta[key] !== undefined && meta[key] !== null) el.textContent = String(meta[key]);
      }
      for (const el of $$("[data-count]", root)) {
        const key = el.getAttribute("data-count");
        if (key === "all") el.textContent = String(meta.totalCount ?? state.all.length);
        else if (key === "wired") el.textContent = String(meta.wiredCount ?? "");
        else if (key === "catalog") el.textContent = String(meta.catalogOnlyCount ?? "");
      }
    }

    async function load() {
      updateStaticTexts();
      if (statusEl) {
        statusEl.classList.remove("explorer-error");
        statusEl.textContent = t().loading;
      }
      try {
        const source = root.getAttribute("data-src") || "data/providers.json";
        const response = await fetch(source, { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!data || !Array.isArray(data.providers)) throw new Error("Format inattendu");
        state.all = data.providers.filter((provider) => provider && typeof provider.id === "string" && typeof provider.name === "string");
        state.loaded = true;
        state.failed = false;
        updateCounts(data.meta);
        if (input) { input.disabled = false; input.value = state.query; }
        render({ reset: true, syncUrl: false });
      } catch (error) {
        console.warn("2.0 CODE — catalogue fournisseurs indisponible :", error);
        state.failed = true;
        if (statusEl) {
          statusEl.classList.add("explorer-error");
          statusEl.textContent = t().error;
        }
        if (resultsEl) resultsEl.hidden = true;
        if (emptyEl) emptyEl.hidden = true;
        if (moreButton) moreButton.hidden = true;
      }
    }

    // Paramètres d'URL : ?q=…&support=wired|catalog
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("q");
      const support = params.get("support");
      if (q) state.query = q;
      if (support === "wired" || support === "catalog" || support === "all") state.filter = support;
      if (input) input.value = state.query;
    } catch { /* paramètres illisibles */ }

    for (const chip of chips) {
      chip.addEventListener("click", () => {
        state.filter = chip.getAttribute("data-filter") || "all";
        render({ reset: true });
      });
    }
    if (input) {
      input.addEventListener("input", () => {
        state.query = input.value;
        render({ reset: true });
      });
    }
    if (moreButton) {
      moreButton.addEventListener("click", () => {
        state.shown += PAGE_SIZE;
        render({ reset: false, syncUrl: false });
        // Garde le focus clavier utilisable si le bouton disparaît.
        if (moreButton.hidden && input) input.focus({ preventScroll: true });
      });
    }

    languageListeners.push(() => {
      if (!state.loaded) {
        if (state.failed && statusEl) { statusEl.textContent = t().error; }
        updateStaticTexts();
        return;
      }
      render({ reset: false, syncUrl: false });
    });

    updateChips();
    void load();
  }

  /* ------------------------------------------------------------------ */
  /* Initialisation                                                      */
  /* ------------------------------------------------------------------ */
  function init() {
    doc.classList.add("js");
    initLanguage();
    initTheme();
    initMenu();
    initCopy();
    initTabs();
    initTerminal();
    initExplorer();

    languageListeners.push(() => {
      resetAllCopyFeedback();
      syncThemeLabels();
      syncMenuLabel();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
