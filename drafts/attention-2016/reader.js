(function () {
  "use strict";

  const DATA = window.BOOK_DATA;
  if (!DATA || !Array.isArray(DATA.chapters)) return;

  const THEMES = ["paper", "sepia", "dark"];
  const THEME_LABELS = { paper: "纸", sepia: "暖", dark: "夜" };
  const STORAGE_KEY = "attn2016_reader_v1";

  const state = loadState();
  let currentChapter = null;

  const el = {
    html: document.documentElement,
    progressBar: document.getElementById("progressBar"),
    topbarLabel: document.getElementById("topbarLabel"),
    tocToggle: document.getElementById("tocToggle"),
    tocClose: document.getElementById("tocClose"),
    homeBtn: document.getElementById("homeBtn"),
    fontDec: document.getElementById("fontDec"),
    fontInc: document.getElementById("fontInc"),
    fontFamilyBtn: document.getElementById("fontFamilyBtn"),
    themeBtn: document.getElementById("themeBtn"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    tocDrawer: document.getElementById("tocDrawer"),
    drawerList: document.getElementById("drawerList"),
    coverView: document.getElementById("coverView"),
    bookTitle: document.getElementById("bookTitle"),
    bookMeta: document.getElementById("bookMeta"),
    startBtn: document.getElementById("startBtn"),
    resumeBtn: document.getElementById("resumeBtn"),
    tocGrid: document.getElementById("tocGrid"),
    readerView: document.getElementById("readerView"),
    chapterVol: document.getElementById("chapterVol"),
    chapterHeading: document.getElementById("chapterHeading"),
    chapterInfo: document.getElementById("chapterInfo"),
    chapterBody: document.getElementById("chapterBody"),
    prevBtn: document.getElementById("prevBtn"),
    nextBtn: document.getElementById("nextBtn"),
    footerTocBtn: document.getElementById("footerTocBtn"),
  };

  function loadState() {
    const defaults = { theme: "paper", font: "serif", size: 18, lastChapter: null, scrollByChapter: {} };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || typeof saved !== "object") return defaults;
      return {
        theme: THEMES.includes(saved.theme) ? saved.theme : "paper",
        font: saved.font === "sans" ? "sans" : "serif",
        size: typeof saved.size === "number" ? Math.min(26, Math.max(14, saved.size)) : 18,
        lastChapter: Number.isInteger(saved.lastChapter) ? saved.lastChapter : null,
        scrollByChapter: saved.scrollByChapter && typeof saved.scrollByChapter === "object" ? saved.scrollByChapter : {},
      };
    } catch (_) {
      return defaults;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function applyPrefs() {
    el.html.setAttribute("data-theme", state.theme);
    el.html.setAttribute("data-font", state.font);
    el.html.style.setProperty("--reader-size", state.size + "px");
    el.themeBtn.textContent = THEME_LABELS[state.theme];
    el.fontFamilyBtn.textContent = state.font === "serif" ? "宋" : "黑";
  }

  function escapeHtml(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInline(raw) {
    let s = escapeHtml(raw);
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const id = codes.length;
      codes.push("<code>" + code + "</code>");
      return "\u0000C" + id + "\u0000";
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/\u0000C(\d+)\u0000/g, (_, id) => codes[Number(id)]);
    return s;
  }

  function renderBody(text) {
    const blocks = text.split(/\n{2,}/);
    const out = [];
    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      if (/^-{3,}$/.test(trimmed)) {
        out.push('<hr class="scene-break">');
        continue;
      }
      const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (/^（(?:第[一二三四五]卷\s*完|全文完)）$/.test(line)) {
          out.push('<p class="is-colophon">' + renderInline(line) + "</p>");
        } else if (/^\*[^*]+\*$/.test(line) && line.length < 48) {
          out.push('<p class="is-flush">' + renderInline(line) + "</p>");
        } else {
          out.push("<p>" + renderInline(line) + "</p>");
        }
      }
    }
    return out.join("\n");
  }

  function getVolume(volId) {
    return DATA.meta.volumes.find((v) => v.id === volId);
  }

  function buildToc() {
    el.bookTitle.textContent = DATA.meta.title;
    const wan = (DATA.meta.totalChars / 10000).toFixed(1);
    el.bookMeta.textContent = `五卷 · 共 ${DATA.meta.totalChapters} 回 · 约 ${wan} 万字`;

    el.tocGrid.innerHTML = "";
    el.drawerList.innerHTML = "";

    for (const v of DATA.meta.volumes) {
      const chs = DATA.chapters.filter((c) => c.vol === v.id);

      const sec = document.createElement("section");
      sec.className = "vol-block";
      sec.innerHTML = `
        <div class="vol-head">
          <h2>${escapeHtml(v.name)} · ${escapeHtml(v.title)}</h2>
          <span class="vol-span">${escapeHtml(v.span)}</span>
        </div>
        <div class="toc-cards"></div>
      `;
      const grid = sec.querySelector(".toc-cards");

      const dVol = document.createElement("div");
      dVol.className = "drawer-vol";
      dVol.textContent = `${v.name} · ${v.title}`;
      el.drawerList.appendChild(dVol);

      for (const ch of chs) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "toc-item";
        card.dataset.ch = String(ch.n);
        card.innerHTML = `<span class="toc-item-label">${escapeHtml(ch.label)}</span><span class="toc-item-title">${escapeHtml(ch.title)}</span>`;
        card.addEventListener("click", () => goToChapter(ch.n));
        grid.appendChild(card);

        const item = document.createElement("button");
        item.type = "button";
        item.className = "drawer-item";
        item.dataset.ch = String(ch.n);
        item.textContent = `${ch.label} ${ch.title}`;
        item.addEventListener("click", () => {
          closeDrawer();
          goToChapter(ch.n);
        });
        el.drawerList.appendChild(item);
      }
      el.tocGrid.appendChild(sec);
    }
  }

  function updateResumeButton() {
    const ch = state.lastChapter && DATA.chapters.find((c) => c.n === state.lastChapter);
    if (ch) {
      el.resumeBtn.hidden = false;
      el.resumeBtn.textContent = `继续阅读 · ${ch.label}`;
      el.resumeBtn.onclick = () => goToChapter(ch.n, true);
    } else {
      el.resumeBtn.hidden = true;
    }
  }

  function highlightActive(chNum) {
    document.querySelectorAll(".toc-item, .drawer-item").forEach((node) => {
      node.classList.toggle("is-active", Number(node.dataset.ch) === chNum);
    });
  }

  function showCover(pushHash) {
    currentChapter = null;
    el.coverView.hidden = false;
    el.readerView.hidden = true;
    el.topbarLabel.textContent = "六十回总目";
    document.title = DATA.meta.title;
    el.progressBar.style.width = "0";
    highlightActive(state.lastChapter || -1);
    updateResumeButton();
    if (pushHash !== false && location.hash) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    window.scrollTo(0, 0);
  }

  function goToChapter(num, restoreScroll) {
    const ch = DATA.chapters.find((c) => c.n === num);
    if (!ch) return showCover(true);

    currentChapter = ch.n;
    state.lastChapter = ch.n;
    saveState();

    const vol = getVolume(ch.vol);
    el.coverView.hidden = true;
    el.readerView.hidden = false;
    el.topbarLabel.textContent = `${ch.label} · ${ch.title}`;
    document.title = `${ch.label} ${ch.title} - ${DATA.meta.title}`;

    el.chapterVol.textContent = vol ? `${vol.name} · ${vol.title}` : "";
    el.chapterHeading.textContent = `${ch.label} ${ch.title}`;
    el.chapterInfo.textContent = `约 ${ch.chars.toLocaleString()} 字`;
    el.chapterBody.innerHTML = renderBody(ch.body);

    el.prevBtn.disabled = ch.n <= 1;
    el.nextBtn.disabled = ch.n >= DATA.meta.totalChapters;
    el.prevBtn.onclick = ch.n > 1 ? () => goToChapter(ch.n - 1, false) : null;
    el.nextBtn.onclick = ch.n < DATA.meta.totalChapters ? () => goToChapter(ch.n + 1, false) : null;

    highlightActive(ch.n);
    const targetHash = `#ch-${String(ch.n).padStart(2, "0")}`;
    if (location.hash !== targetHash) {
      history.pushState(null, "", targetHash);
    }

    requestAnimationFrame(() => {
      if (restoreScroll) {
        const ratio = state.scrollByChapter[ch.n] || 0;
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo(0, Math.round(maxScroll * ratio));
      } else {
        window.scrollTo(0, 0);
      }
      updateProgress();
    });
  }

  function openDrawer() {
    el.tocDrawer.hidden = false;
    el.drawerBackdrop.hidden = false;
    const active = el.drawerList.querySelector(".drawer-item.is-active");
    if (active) active.scrollIntoView({ block: "center" });
  }

  function closeDrawer() {
    el.tocDrawer.hidden = true;
    el.drawerBackdrop.hidden = true;
  }

  let scrollTimer = null;
  function updateProgress() {
    if (!currentChapter) {
      el.progressBar.style.width = "0";
      return;
    }
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    el.progressBar.style.width = (ratio * 100).toFixed(2) + "%";
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (currentChapter) {
        state.scrollByChapter[currentChapter] = Number(ratio.toFixed(4));
        saveState();
      }
    }, 180);
  }

  function parseHash() {
    const m = /^#ch-(\d{1,2})$/.exec(location.hash);
    if (m) return Number(m[1]);
    return null;
  }

  function routeFromHash() {
    const num = parseHash();
    if (num && num >= 1 && num <= DATA.meta.totalChapters) {
      goToChapter(num, true);
    } else {
      showCover(false);
    }
  }

  el.tocToggle.addEventListener("click", openDrawer);
  el.footerTocBtn.addEventListener("click", openDrawer);
  el.tocClose.addEventListener("click", closeDrawer);
  el.drawerBackdrop.addEventListener("click", closeDrawer);
  el.homeBtn.addEventListener("click", () => showCover(true));
  el.startBtn.addEventListener("click", () => goToChapter(1, false));

  el.fontDec.addEventListener("click", () => {
    state.size = Math.max(14, state.size - 1);
    applyPrefs();
    saveState();
  });
  el.fontInc.addEventListener("click", () => {
    state.size = Math.min(26, state.size + 1);
    applyPrefs();
    saveState();
  });
  el.fontFamilyBtn.addEventListener("click", () => {
    state.font = state.font === "serif" ? "sans" : "serif";
    applyPrefs();
    saveState();
  });
  el.themeBtn.addEventListener("click", () => {
    const idx = THEMES.indexOf(state.theme);
    state.theme = THEMES[(idx + 1) % THEMES.length];
    applyPrefs();
    saveState();
  });

  window.addEventListener("scroll", updateProgress, { passive: true });
  window.addEventListener("hashchange", routeFromHash);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDrawer();
      return;
    }
    if (!currentChapter || !el.tocDrawer.hidden) return;
    if (e.key === "ArrowLeft" && currentChapter > 1) {
      goToChapter(currentChapter - 1, false);
    } else if (e.key === "ArrowRight" && currentChapter < DATA.meta.totalChapters) {
      goToChapter(currentChapter + 1, false);
    }
  });

  applyPrefs();
  buildToc();
  routeFromHash();
})();
