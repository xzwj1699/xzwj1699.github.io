/* Bilingual Interactive 50-Repo Explorer, Agent Leaderboard, Lightbox & Share */
(function () {
  const DATA_URL = "report_data.json";

  const DOMAIN_LABELS_ZH = {
    "AI Agents & Coding": "AI Agent & 编程",
    "AI/ML Infra": "AI / ML 基础设施",
    "Web & Full-Stack": "Web & 全栈",
    "DevTools & Runtimes": "开发工具 & 运行时",
    "Systems, Cloud & DB": "系统 / 云 / 数据库",
  };

  let state = {
    data: null,
    mode: "3m",
    domain: "ALL",
    query: "",
    sortKey: "ai_pct",
    sortDir: "desc",
  };

  function getLang() {
    return window.SiteI18n ? window.SiteI18n.getLang() : "zh";
  }

  function fmtNum(n) {
    return (n ?? 0).toLocaleString("en-US");
  }

  function showToast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  function renderAgentTable() {
    const tbody = document.getElementById("agent-lb-body");
    if (!tbody || !state.data) return;
    const isEn = getLang() === "en";

    tbody.innerHTML = state.data.agents_3m
      .map((a, idx) => {
        const isGen = a.category === "general_ai";
        const catBadge = isGen
          ? `<span class="cat-badge gen">${isEn ? "General AI" : "通用 AI"}</span>`
          : `<span class="cat-badge cust">${isEn ? "1st-Party" : "项目自研"}</span>`;
        const r1 = a.rank1_count > 0
          ? `<span class="rank-badge rank-1">★ ${a.rank1_count} ${isEn ? (a.rank1_count === 1 ? "repo" : "repos") : "项目"}</span>`
          : `<span class="muted">—</span>`;
        return `
          <tr>
            <td class="mono"><strong>#${idx + 1}</strong></td>
            <td><strong>${a.agent}</strong></td>
            <td>${catBadge}</td>
            <td class="mono"><strong>${fmtNum(a.commits_3m)}</strong></td>
            <td class="mono">${a.share_of_ai_3m_pct.toFixed(1)}%</td>
            <td class="mono">${a.repos_count} / 50</td>
            <td>${r1}</td>
            <td class="mono">${a.top3_count}</td>
            <td class="mono">${a.top10_count}</td>
          </tr>
        `;
      })
      .join("");
  }

  function getFilteredRepos() {
    if (!state.data) return [];
    const q = state.query.trim().toLowerCase();
    const list = state.data.repos.filter((r) => {
      if (state.domain === "RANK1" && r.best_ai_rank !== 1) return false;
      if (state.domain !== "ALL" && state.domain !== "RANK1" && r.domain !== state.domain) return false;
      if (q) {
        const hay = `${r.repo} ${r.domain} ${r.best_ai_login} ${r.best_ai_agent} ${r.top_agent_200}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = state.sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      let va, vb;
      if (state.sortKey === "ai_pct") {
        va = state.mode === "3m" ? a.ai_3m_pct : a.ai_200_pct;
        vb = state.mode === "3m" ? b.ai_3m_pct : b.ai_200_pct;
      } else if (state.sortKey === "stars") {
        va = a.stars;
        vb = b.stars;
      } else if (state.sortKey === "commits_3m") {
        va = a.commits_3m;
        vb = b.commits_3m;
      } else if (state.sortKey === "best_ai_rank") {
        va = a.best_ai_rank ?? 9999;
        vb = b.best_ai_rank ?? 9999;
      }
      if (va === vb) return b.stars - a.stars;
      return (va - vb) * dir;
    });
    return list;
  }

  function renderRepoTable() {
    const tbody = document.getElementById("repo-table-body");
    const countEl = document.getElementById("result-count");
    const colHeadAi = document.getElementById("th-ai-pct");
    const colHeadLead = document.getElementById("th-lead-agent");
    const colHeadHuman = document.getElementById("th-human-or-span");
    if (!tbody || !state.data) return;

    const isEn = getLang() === "en";

    if (state.mode === "3m") {
      colHeadAi.textContent = isEn ? "3-Month AI Share" : "近 3 个月 AI 占比";
      colHeadLead.textContent = isEn ? "Top-Ranked AI (3m)" : "近 3 个月最高排名 AI";
      colHeadHuman.textContent = isEn ? "Top-Ranked Human (3m)" : "近 3 个月最高排名人类";
    } else {
      colHeadAi.textContent = isEn ? "Latest-200 AI Share" : "近 200 Commit AI 占比";
      colHeadLead.textContent = isEn ? "Dominant Agent (200c)" : "近 200 Commit 主导 Agent";
      colHeadHuman.textContent = isEn ? "Date Span (200c)" : "200 条提交覆盖日期";
    }

    document.querySelectorAll("th.sortable").forEach((th) => {
      th.classList.remove("sorted-asc", "sorted-desc");
      if (th.dataset.sort === state.sortKey) {
        th.classList.add(state.sortDir === "asc" ? "sorted-asc" : "sorted-desc");
      }
    });

    const rows = getFilteredRepos();
    countEl.textContent = isEn
      ? `Showing ${rows.length} / ${state.data.repos.length} repos`
      : `显示 ${rows.length} / ${state.data.repos.length} 个项目`;

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;color:#64748b;">${
        isEn ? "No matching repositories. Try clearing the filter or search query." : "未找到匹配的开源项目，请尝试清空搜索词或切换筛选条件。"
      }</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((r, i) => {
        const aiPct = state.mode === "3m" ? r.ai_3m_pct : r.ai_200_pct;
        const genPct = state.mode === "3m" ? r.gen_3m_pct : r.gen_200_pct;
        const custPct = state.mode === "3m" ? r.cust_3m_pct : Math.max(0, r.ai_200_pct - r.gen_200_pct);
        const botPct = state.mode === "3m" ? r.bot_3m_pct : r.bot_200_pct;

        let leadHtml = `<span class="muted">—</span>`;
        if (state.mode === "3m") {
          if (r.best_ai_rank) {
            const cls = r.best_ai_rank === 1 ? "rank-1" : r.best_ai_rank <= 3 ? "rank-top3" : "rank-other";
            const star = r.best_ai_rank === 1 ? "★ " : "";
            leadHtml = `<span class="rank-badge ${cls}">${star}#${r.best_ai_rank} ${r.best_ai_login}</span> <span class="mono muted">(${fmtNum(r.best_ai_c13w)})</span>`;
          }
        } else if (r.top_agent_200 && r.top_agent_200 !== "None") {
          const shortName = r.top_agent_200.replace(" (Anthropic)", "").replace(" (Cognition)", "");
          leadHtml = `<strong>${shortName}</strong> <span class="mono muted">(${r.top_agent_200_pct.toFixed(1)}%)</span>`;
        }

        let rightColHtml = `<span class="muted">—</span>`;
        if (state.mode === "3m") {
          if (r.top_human_login) {
            rightColHtml = `<span class="mono">#${r.top_human_rank} ${r.top_human_login} (${fmtNum(r.top_human_c13w)})</span>`;
          }
        } else {
          rightColHtml = `<span class="mono muted" style="white-space:nowrap;">${r.date_span_200}</span>`;
        }

        const ghUrl = `https://github.com/${r.repo}/graphs/contributors`;
        const domLbl = isEn ? r.domain : (DOMAIN_LABELS_ZH[r.domain] || r.domain);
        const tip = isEn
          ? `General AI ${genPct.toFixed(1)}% | 1st-Party AI ${custPct.toFixed(1)}% | Trad Bot ${botPct.toFixed(1)}%`
          : `通用AI ${genPct.toFixed(1)}% | 自研AI ${custPct.toFixed(1)}% | 传统Bot ${botPct.toFixed(1)}%`;

        return `
          <tr>
            <td class="mono muted">${i + 1}</td>
            <td>
              <div class="repo-cell">
                <a class="repo-link" href="${ghUrl}" target="_blank" rel="noopener noreferrer" title="${isEn ? "Verify live on GitHub Contributors" : "在 GitHub 打开实时 Contributors 页面核验"}">${r.repo} ↗</a>
                <div><span class="domain-tag">${domLbl}</span></div>
              </div>
            </td>
            <td class="mono">${fmtNum(r.stars)}</td>
            <td class="mono">${fmtNum(r.commits_3m)}</td>
            <td>
              <div class="mini-bar-wrap">
                <div class="mini-bar-label">
                  <span>${aiPct.toFixed(1)}%</span>
                  <span class="muted" style="font-weight:500;">Bot ${botPct.toFixed(1)}%</span>
                </div>
                <div class="mini-bar-track" title="${tip}">
                  <div class="mini-bar-gen" style="width:${Math.min(100, genPct)}%"></div>
                  <div class="mini-bar-cust" style="width:${Math.min(100 - genPct, custPct)}%"></div>
                  <div class="mini-bar-bot" style="width:${Math.min(100 - aiPct, botPct)}%"></div>
                </div>
              </div>
            </td>
            <td>${leadHtml}</td>
            <td>${rightColHtml}</td>
          </tr>
        `;
      })
      .join("");
  }

  function setupInteractions() {
    document.getElementById("repo-search")?.addEventListener("input", (e) => {
      state.query = e.target.value;
      renderRepoTable();
    });

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = btn.dataset.mode;
        state.sortKey = "ai_pct";
        state.sortDir = "desc";
        renderRepoTable();
      });
    });

    document.querySelectorAll(".filter-pills .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll(".filter-pills .pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.domain = pill.dataset.domain;
        renderRepoTable();
      });
    });

    document.querySelectorAll("th.sortable").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "best_ai_rank" ? "asc" : "desc";
        }
        renderRepoTable();
      });
    });

    document.getElementById("share-btn")?.addEventListener("click", async () => {
      const urlObj = new URL(window.location.href);
      urlObj.hash = "";
      urlObj.searchParams.set("lang", getLang());
      const shareUrl = urlObj.toString();
      const isEn = getLang() === "en";
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast((isEn ? "Copied share link: " : "已复制分享链接：") + shareUrl);
      } catch {
        showToast(isEn ? "Copy the URL from your address bar to share." : "请直接复制浏览器地址栏链接分享");
      }
    });

    // Lightbox
    const lightbox = document.getElementById("lightbox");
    const lbImg = document.getElementById("lightbox-img");
    const lbCap = document.getElementById("lightbox-caption");
    const lbClose = document.getElementById("lightbox-close");

    function closeLightbox() {
      lightbox.classList.remove("open");
      document.body.style.overflow = "";
    }

    document.querySelectorAll(".figure-img-wrap").forEach((wrap) => {
      wrap.addEventListener("click", () => {
        const img = wrap.querySelector("img");
        const cap = wrap.closest(".figure-card")?.querySelector(".figure-caption")?.textContent || img.alt;
        lbImg.src = img.src;
        lbImg.alt = img.alt;
        lbCap.textContent = cap.trim();
        lightbox.classList.add("open");
        document.body.style.overflow = "hidden";
      });
    });

    lbClose?.addEventListener("click", closeLightbox);
    lightbox?.addEventListener("click", (e) => {
      if (e.target === lightbox) closeLightbox();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && lightbox.classList.contains("open")) closeLightbox();
    });

    // Re-render dynamic tables on language change
    window.addEventListener("site:langchange", () => {
      renderAgentTable();
      renderRepoTable();
    });

    // Active nav highlight
    const navLinks = Array.from(document.querySelectorAll(".nav-links a[href^='#']"));
    const sections = navLinks.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
    if ("IntersectionObserver" in window && sections.length) {
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((en) => {
            if (en.isIntersecting) {
              navLinks.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#" + en.target.id));
            }
          });
        },
        { rootMargin: "-25% 0px -65% 0px" }
      );
      sections.forEach((s) => obs.observe(s));
    }
  }

  async function init() {
    setupInteractions();
    try {
      const res = await fetch(DATA_URL);
      if (!res.ok) throw new Error("Failed to load report_data.json");
      state.data = await res.json();
      renderAgentTable();
      renderRepoTable();
    } catch (err) {
      console.error(err);
      const tbody = document.getElementById("repo-table-body");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:24px;color:#dc2626;">Failed to load report_data.json.</td></tr>`;
      }
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
