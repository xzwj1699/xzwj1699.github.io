/* Shared Bilingual Switcher (ZH / EN) with ?lang= URL param & localStorage */
(function () {
  const STORAGE_KEY = "xzwj1699_site_lang";

  function detectInitialLang() {
    const params = new URLSearchParams(window.location.search);
    const q = (params.get("lang") || "").toLowerCase();
    if (q === "en" || q === "zh") return q;
    const saved = (localStorage.getItem(STORAGE_KEY) || "").toLowerCase();
    if (saved === "en" || saved === "zh") return saved;
    return "zh";
  }

  function applyLang(lang, updateUrl) {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.documentElement.dataset.lang = lang;
    localStorage.setItem(STORAGE_KEY, lang);

    // Document title
    const titleEl = document.querySelector("title[data-zh][data-en]");
    if (titleEl) {
      document.title = lang === "en" ? titleEl.dataset.en : titleEl.dataset.zh;
    }

    // Plain text nodes
    document.querySelectorAll("[data-zh][data-en]").forEach((el) => {
      if (el.tagName === "TITLE") return;
      el.textContent = lang === "en" ? el.dataset.en : el.dataset.zh;
    });

    // Rich HTML nodes
    document.querySelectorAll("[data-html-zh][data-html-en]").forEach((el) => {
      el.innerHTML = lang === "en" ? el.dataset.htmlEn : el.dataset.htmlZh;
    });

    // Input placeholders
    document.querySelectorAll("[data-placeholder-zh][data-placeholder-en]").forEach((el) => {
      el.placeholder = lang === "en" ? el.dataset.placeholderEn : el.dataset.placeholderZh;
    });

    // Bilingual images (e.g. ZH vs EN 300-DPI figures)
    document.querySelectorAll("img[data-src-zh][data-src-en]").forEach((img) => {
      const target = lang === "en" ? img.dataset.srcEn : img.dataset.srcZh;
      if (img.getAttribute("src") !== target) {
        img.setAttribute("src", target);
      }
      if (img.dataset.altZh && img.dataset.altEn) {
        img.alt = lang === "en" ? img.dataset.altEn : img.dataset.altZh;
      }
    });

    // Toggle active buttons
    document.querySelectorAll(".lang-toggle button[data-set-lang]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setLang === lang);
    });

    if (updateUrl && window.history && window.history.replaceState) {
      const url = new URL(window.location.href);
      url.searchParams.set("lang", lang);
      window.history.replaceState({}, "", url.toString());
    }

    window.dispatchEvent(new CustomEvent("site:langchange", { detail: { lang } }));
  }

  window.SiteI18n = {
    getLang: () => document.documentElement.dataset.lang || detectInitialLang(),
    setLang: (lang) => applyLang(lang, true),
  };

  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".lang-toggle button[data-set-lang]").forEach((btn) => {
      btn.addEventListener("click", () => applyLang(btn.dataset.setLang, true));
    });
    applyLang(detectInitialLang(), false);
  });
})();
