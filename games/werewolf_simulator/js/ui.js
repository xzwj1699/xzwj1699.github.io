// ============================================================================
// ui.js — Circular Tabletop Renderer, Play Mode, Watch Playback & Batch Lab
// ============================================================================

import {
  Role,
  Faction,
  Phase,
  ActionType,
  ROLE_META,
  BOARD_PRESETS,
} from "./models.js";
import {
  createGameState,
  filterEventForView,
  visibleRolesForView,
  getPlayer,
} from "./engine.js";
import {
  GameRunner,
  runBatchSimulation,
  formatGameLog,
} from "./runner.js";
import { estimateVillageWinRate } from "./ai.js";

const NIGHT_PHASES = new Set([Phase.NIGHT_GUARD, Phase.NIGHT_WOLF, Phase.NIGHT_SEER, Phase.NIGHT_WITCH]);

const DEATH_LABELS = {
  WOLF: { zh: "刀杀", en: "Killed", tip: "death_wolf" },
  WITCH: { zh: "毒杀", en: "Poisoned", tip: "death_witch" },
  VOTE: { zh: "放逐", en: "Exiled", tip: "death_vote" },
  HUNTER: { zh: "枪杀", en: "Shot", tip: "death_hunter" },
  GUARD_SAVE_CONFLICT: { zh: "奶穿", en: "Conflict", tip: "milk_conflict" },
};

const GLOSSARY = {
  board_roles: {
    titleZh: "板子角色说明（预女猎守）",
    bodyZh: "🔮 预言家：每晚查验 1 人好坏；🧪 女巫：1 瓶解药 + 1 瓶毒药（同晚不能双用）；🔫 猎人：出局可开枪带走 1 人（吃毒不能开枪）；🛡️ 守卫：每晚守护 1 人防狼刀，不可连续两晚守同一人。",
    titleEn: "Board Roles",
    bodyEn: "🔮 Seer: inspects 1 player/night; 🧪 Witch: 1 antidote + 1 poison (max 1/night); 🔫 Hunter: shoots 1 player on death (blocked if poisoned); 🛡️ Guard: protects 1 player/night (cannot repeat target).",
  },
  win_rule: {
    titleZh: "屠边 vs. 屠城",
    bodyZh: "【屠边】狼人只需杀光全部神职（预/女/猎/守）或全部村民即立刻获胜；【屠城】狼人必须杀光所有好人（或存活狼人数 ≥ 好人数控场）才获胜。",
    titleEn: "Side Slaughter vs. City Slaughter",
    bodyEn: "Side Slaughter: Wolves win immediately once either all Gods OR all Villagers are eliminated. City Slaughter: Wolves must eliminate all Good players (or reach voting parity).",
  },
  sheriff: {
    titleZh: "警长竞选（警上发言 · 退水 · 1.5 票 & 归票）",
    bodyZh: "第 1 天白天先由上警玩家发言（真假预言家报验人、非预言家好人自动退水），再由警下玩家投票选出警长。警长拥有 1.5 票和白天归票号召力，好人也会在真假预言家明朗后回溯「警下票型」抓冲票狼；警长出局时可移交或撕毁警徽。",
    titleEn: "Sheriff Election (Speeches, Dropouts, 1.5× Vote & Call-Out)",
    bodyEn: "On Day 1, candidates speak on stage (Seers share checks while non-Seer villagers step down) before off-stage players vote. The Sheriff gets 1.5× vote weight and rallies trusted allies' votes, while Village later audits Sheriff vote records to spot wolf blocs.",
  },
  self_save: {
    titleZh: "女巫首夜允许自救",
    bodyZh: "开启后，如果女巫在第 1 晚自己中了狼刀，可以用解药救活自己；第 2 晚起按标准规则女巫一律不可自救。",
    titleEn: "Night 1 Witch Self-Save",
    bodyEn: "When enabled, the Witch may use the antidote on herself if attacked on Night 1. From Night 2 onward, self-saving is disallowed.",
  },
  milk_conflict: {
    titleZh: "同守同救（奶穿）",
    bodyZh: "狼人杀标准规则：同一晚守卫守护了某玩家，且女巫恰好也对该玩家使用解药，两股保护效果发生冲突互相抵消，该玩家依然死亡（俗称“奶穿”）。关闭此选项则目标存活。",
    titleEn: "Guard + Antidote Conflict",
    bodyEn: "Classic rule: if both the Guard protects and the Witch saves the same wolf target on the same night, the protections cancel out and the target still dies. Disable to let them survive.",
  },
  trust_matrix: {
    titleZh: "动态信赖度矩阵（行 → 列）",
    bodyZh: "第 i 行第 j 列的数值代表「i 号玩家内心对 j 号是好人的信任度」：0% = 认定是狼（红），50% = 中立未知（白），100% = 认定是好人（绿）。会随着发言、验人、银水与投票实时演化。",
    titleEn: "Dynamic Trust Matrix (Row → Col)",
    bodyEn: "Cell (i, j) shows how much Player i believes Player j is Good: 0% = confirmed wolf (red), 50% = neutral, 100% = confirmed good (green). Updates live after speeches, claims, and votes.",
  },
  day1_acc: {
    titleZh: "首日放逐命中狼人率",
    bodyZh: "在所有第 1 天产生放逐结果的对局中，白天投票成功把狼人放逐出局的比例，直观反映好人阵营在首日信息有限时的推理准度。",
    titleEn: "Day 1 Wolf Exile Accuracy",
    bodyEn: "Share of Day 1 exiles that successfully eliminated a Werewolf—a direct measure of Village's early deduction accuracy.",
  },
  tag_gold: {
    titleZh: "金水（验出好人）",
    bodyZh: "括号内号码的玩家起跳预言家，并宣称昨晚查验该玩家为「好人」。若该预言家为真，则此人必为好人。",
    titleEn: "Gold Water (Checked Good)",
    bodyEn: "A Seer claimant reported inspecting this player as Good. Reliable if that Seer is genuine.",
  },
  tag_silver: {
    titleZh: "银水（女巫解药救起）",
    bodyZh: "女巫公开宣称昨晚使用解药救活了该玩家。由于狼人一般优先刀好人，银水通常被视为高可信好人（少数情况下也可能是狼人自刀骗药）。",
    titleEn: "Silver Water (Saved by Witch)",
    bodyEn: "The Witch revealed saving this player with the antidote—usually a strong indicator of a Good player.",
  },
  tag_kill: {
    titleZh: "查杀（验出狼人）",
    bodyZh: "括号内号码的预言家宣称昨晚查验该玩家为「狼人」。若双方对立，说明二人中至少有一人是狼。",
    titleEn: "Checked Wolf (Accusation)",
    bodyEn: "A Seer claimant accused this player of being a Werewolf based on a night inspection.",
  },
  wolf_jump: {
    titleZh: "悍跳预言家",
    bodyZh: "狼人主动假冒预言家起跳并编造假查验信息，与真预言家对立，以此混淆好人视线、争夺警徽与投票主导权。",
    titleEn: "Fake-Seer Gambit (Counter-Claim)",
    bodyEn: "A Werewolf impersonates the Seer with fabricated check results to split Village votes and contest leadership.",
  },
  death_wolf: {
    titleZh: "刀杀",
    bodyZh: "夜晚被狼人阵营击杀出局。",
    titleEn: "Wolf Kill",
    bodyEn: "Eliminated by Werewolves during the night.",
  },
  death_witch: {
    titleZh: "毒杀（猎人吃毒不能开枪）",
    bodyZh: "夜晚被女巫使用毒药毒杀出局；若猎人被毒杀，则无法发动开枪技能。",
    titleEn: "Witch Poison",
    bodyEn: "Eliminated by the Witch's poison. A poisoned Hunter cannot shoot.",
  },
  death_vote: {
    titleZh: "白天放逐",
    bodyZh: "白天公投得票最高被放逐出局。",
    titleEn: "Day Exile",
    bodyEn: "Voted out by the majority during Day Vote.",
  },
  death_hunter: {
    titleZh: "猎人枪杀",
    bodyZh: "猎人出局时发动技能开枪带走的目标。",
    titleEn: "Hunter Shot",
    bodyEn: "Eliminated by the Hunter's dying shot.",
  },
};

function setupTooltips() {
  const tipEl = document.getElementById("gloss-tooltip");
  if (!tipEl) return;
  let activeEl = null;

  function show(target) {
    const key = target.dataset.tip;
    const item = GLOSSARY[key];
    if (!item) return;
    activeEl = target;
    tipEl.innerHTML = `<div class="gloss-tooltip-title">${isEn() ? item.titleEn : item.titleZh}</div><div>${isEn() ? item.bodyEn : item.bodyZh}</div>`;
    tipEl.classList.add("visible");
    position(target);
  }

  function position(target) {
    const r = target.getBoundingClientRect();
    const tw = tipEl.offsetWidth || 280;
    const th = tipEl.offsetHeight || 80;
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(10, Math.min(window.innerWidth - tw - 10, left));
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 10) {
      top = Math.max(10, r.top - th - 8);
    }
    tipEl.style.left = `${left}px`;
    tipEl.style.top = `${top}px`;
  }

  function hide() {
    activeEl = null;
    tipEl.classList.remove("visible");
  }

  document.addEventListener("pointerover", (e) => {
    const el = e.target.closest("[data-tip]");
    if (el) show(el);
  });
  document.addEventListener("pointerout", (e) => {
    if (!activeEl) return;
    const related = e.relatedTarget?.closest?.("[data-tip]");
    if (related !== activeEl) hide();
  });
  document.addEventListener("focusin", (e) => {
    const el = e.target.closest?.("[data-tip]");
    if (el) show(el);
  });
  document.addEventListener("focusout", hide);
  window.addEventListener("scroll", hide, { passive: true });
}

const WIN_REASON_LABELS = {
  ALL_WOLVES_DEAD: { zh: "全狼出局（好人胜）", en: "All Wolves Eliminated (Village)" },
  ALL_GODS_DEAD: { zh: "屠神成功（狼人胜）", en: "All Gods Dead (Wolves)" },
  ALL_VILLAGERS_DEAD: { zh: "屠民成功（狼人胜）", en: "All Villagers Dead (Wolves)" },
  WOLVES_MAJORITY: { zh: "狼人控场（狼人胜）", en: "Wolf Parity (Wolves)" },
  ALL_GOOD_DEAD: { zh: "屠城成功（狼人胜）", en: "All Good Dead (Wolves)" },
};

const app = {
  mode: "watch", // "play" | "watch" | "lab"
  state: null,
  runner: null,
  currentStep: 0,
  viewPlayerId: -1,
  playTimer: null,
  playSpeed: 1000,
  advisorOn: true,
  lastBatchResult: null,
  prevBatchResult: null,
  prevBatchConfigSummary: null,
};

function isEn() {
  return window.SiteI18n && window.SiteI18n.getLang() === "en";
}

function pName(id) {
  return isEn() ? `P${id + 1}` : `${id + 1}号`;
}

function roleLabel(role) {
  const m = ROLE_META[role];
  if (!m) return isEn() ? "Unknown" : "未知";
  return `${m.icon} ${isEn() ? m.en : m.zh}`;
}

function readConfig() {
  const playerCount = Number(document.getElementById("cfg-players").value) || 9;
  const victoryCondition = document.getElementById("cfg-victory").value;
  const enableSheriff = document.getElementById("cfg-sheriff").checked;
  const witchSelfSaveNight1 = document.getElementById("cfg-selfsave").checked;
  const guardSaveConflictDies = document.getElementById("cfg-conflict").checked;
  return {
    playerCount,
    overrides: {
      victoryCondition,
      enableSheriff,
      witchSelfSaveNight1,
      guardSaveConflictDies,
    },
  };
}

function syncDefaultsForPlayerCount(pc) {
  const preset = BOARD_PRESETS[pc] || BOARD_PRESETS[9];
  document.getElementById("cfg-victory").value = preset.defaultVictory;
  document.getElementById("cfg-sheriff").checked = preset.defaultSheriff;
  // Refresh desired-role options in Play Mode
  const roleSel = document.getElementById("cfg-human-role");
  const uniqueRoles = [...new Set(preset.roles)];
  const prev = roleSel.value;
  roleSel.innerHTML = `<option value="RANDOM">${isEn() ? "Random Role" : "随机身份"}</option>` +
    uniqueRoles.map((r) => `<option value="${r}">${roleLabel(r)}</option>`).join("");
  if ([...roleSel.options].some((o) => o.value === prev)) roleSel.value = prev;
}

// ============================================================================
// Mode Switching
// ============================================================================
function setMode(mode) {
  stopAutoplay();
  app.mode = mode;

  document.querySelectorAll(".mode-tabs button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });

  document.getElementById("ctrl-watch").style.display = mode === "watch" ? "flex" : "none";
  document.getElementById("ctrl-play").style.display = mode === "play" ? "flex" : "none";
  document.getElementById("ctrl-lab").style.display = mode === "lab" ? "flex" : "none";

  document.getElementById("arena-view").classList.toggle("hidden", mode === "lab");
  document.getElementById("lab-view").classList.toggle("active", mode === "lab");
  document.getElementById("playback-card").style.display = mode === "watch" ? "block" : "none";

  if (mode === "watch") {
    startWatchGame();
  } else if (mode === "play") {
    startPlayGame();
  } else if (mode === "lab") {
    if (!app.lastBatchResult) runLab();
    else renderLabResults();
  }
}

// ============================================================================
// Watch & Replay Mode
// ============================================================================
function startWatchGame(randomizeSeed = false) {
  stopAutoplay();
  const seedInput = document.getElementById("cfg-seed");
  if (randomizeSeed) {
    seedInput.value = Math.floor(Math.random() * 9999) + 1;
  }
  const seed = Number(seedInput.value) || 1;
  const { playerCount, overrides } = readConfig();

  const state = createGameState(seed, playerCount, overrides, null);
  const runner = new GameRunner(state, { fastMode: false, winRateSims: 32 });
  runner.runToEnd();

  app.state = state;
  app.runner = runner;
  app.viewPlayerId = -1;
  app.currentStep = 0;

  populateViewSelector();
  renderTimeline();
  goToStep(0);
}

function populateViewSelector() {
  const sel = document.getElementById("cfg-view");
  if (!app.state) return;
  sel.innerHTML = `<option value="-1">${isEn() ? "God View (All Info)" : "上帝视角（全知）"}</option>` +
    app.state.players.map((p) => `<option value="${p.id}">${pName(p.id)} (${roleLabel(p.role)})</option>`).join("");
  sel.value = String(app.viewPlayerId);
}

function goToStep(idx) {
  if (!app.state || app.state.events.length === 0) return;
  const maxIdx = app.state.events.length - 1;
  app.currentStep = Math.max(0, Math.min(maxIdx, idx));

  const slider = document.getElementById("step-slider");
  if (slider) {
    slider.max = maxIdx;
    slider.value = app.currentStep;
  }
  document.getElementById("step-counter").textContent = `${app.currentStep + 1} / ${maxIdx + 1}`;

  document.querySelectorAll(".tl-item").forEach((el, i) => {
    el.classList.toggle("active", i === app.currentStep);
    if (i === app.currentStep) {
      el.scrollIntoView({ block: "nearest" });
    }
  });

  renderCurrentFrame();
}

function toggleAutoplay() {
  if (app.playTimer) {
    stopAutoplay();
    return;
  }
  if (!app.state) return;
  if (app.currentStep >= app.state.events.length - 1) {
    goToStep(0);
  }
  document.getElementById("btn-play-pause").textContent = isEn() ? "⏸ Pause" : "⏸ 暂停";
  app.playTimer = setInterval(() => {
    if (app.currentStep >= app.state.events.length - 1) {
      stopAutoplay();
      return;
    }
    goToStep(app.currentStep + 1);
  }, app.playSpeed);
}

function stopAutoplay() {
  if (app.playTimer) {
    clearInterval(app.playTimer);
    app.playTimer = null;
  }
  const btn = document.getElementById("btn-play-pause");
  if (btn) btn.textContent = isEn() ? "▶ Play" : "▶ 播放";
}

// ============================================================================
// Interactive Play Mode (Human Plays Live!)
// ============================================================================
function startPlayGame() {
  stopAutoplay();
  const seed = Math.floor(Math.random() * 99999) + 1;
  const { playerCount, overrides } = readConfig();
  const desiredRole = document.getElementById("cfg-human-role").value || "RANDOM";

  const state = createGameState(seed, playerCount, overrides, {
    enabled: true,
    seat: 0,
    desiredRole,
  });
  const runner = new GameRunner(state, { fastMode: false, winRateSims: 32 });
  runner.advance(null);

  app.state = state;
  app.runner = runner;
  app.viewPlayerId = 0; // Human always sees from seat 0 until Game Over!
  app.currentStep = Math.max(0, state.events.length - 1);

  renderTimeline();
  renderCurrentFrame();
}

function submitHumanDecision(decision) {
  if (!app.runner || app.mode !== "play") return;
  app.runner.advance(decision);
  if (app.state.phase === Phase.GAME_OVER) {
    app.viewPlayerId = -1; // Reveal all roles at end of game!
  }
  app.currentStep = Math.max(0, app.state.events.length - 1);
  renderTimeline();
  renderCurrentFrame();
}

// ============================================================================
// Rendering: Round Table + SVG Arrows + Event Feed + Action Deck + Charts
// ============================================================================
function renderCurrentFrame() {
  if (!app.state || app.state.events.length === 0) return;

  const rawEvt = app.state.events[app.currentStep];
  const viewId = app.mode === "play"
    ? (app.state.phase === Phase.GAME_OVER ? -1 : 0)
    : app.viewPlayerId;

  const evt = filterEventForView(app.state, rawEvt, viewId);
  const visRoles = visibleRolesForView(app.state, viewId);
  const isNight = NIGHT_PHASES.has(evt.phase);

  // Header & ambient stage
  const stage = document.getElementById("table-stage");
  stage.classList.toggle("is-night", isNight);

  const pill = document.getElementById("phase-pill");
  pill.className = "phase-pill" + (evt.phase === Phase.GAME_OVER ? " gameover" : isNight ? " night" : "");
  pill.textContent = `Day ${evt.day} · ${evt.phase}`;

  document.getElementById("felt-day").textContent = isEn()
    ? (isNight ? `🌙 Night ${evt.day}` : `☀️ Day ${evt.day}`)
    : (isNight ? `🌙 第 ${evt.day} 夜` : `☀️ 第 ${evt.day} 天`);
  document.getElementById("felt-sub").textContent = isEn() ? evt.descEn : evt.descZh;

  // Render seats around ellipse
  const prompt = app.mode === "play" ? app.runner?.pendingHumanPrompt : null;
  const selectableSet = new Set(
    prompt && (prompt.options || prompt.poisonOptions)
      ? (prompt.kind === "WITCH_ACTION" ? (prompt.canPoison ? prompt.poisonOptions : []) : prompt.options)
      : []
  );

  const seatsContainer = document.getElementById("seats-layer");
  seatsContainer.innerHTML = "";

  const n = app.state.players.length;
  const seatCoords = {};

  for (let i = 0; i < n; i++) {
    const snap = evt.playerSnapshot[i];
    const angle = (-Math.PI / 2) + (2 * Math.PI * i) / n;
    const rx = 40.5; // %
    const ry = 38.5; // %
    const xPct = 50 + rx * Math.cos(angle);
    const yPct = 50 + ry * Math.sin(angle);
    seatCoords[i] = { x: xPct, y: yPct };

    const div = document.createElement("div");
    div.className = "seat";
    if (!snap.alive) div.classList.add("dead");
    if (!evt.isHidden && evt.actorId === i) div.classList.add("is-actor");
    if (!evt.isHidden && (evt.targetId === i || (evt.targets && evt.targets.includes(i)))) div.classList.add("is-target");

    const canClickSeat = prompt && ["GUARD", "WOLF_KILL", "SEER_CHECK", "SHERIFF_VOTE", "DAY_VOTE", "HUNTER_SHOT", "BADGE_PASS"].includes(prompt.kind) && selectableSet.has(i);
    if (canClickSeat) {
      div.classList.add("selectable");
      div.addEventListener("click", () => submitHumanDecision({ targetId: i }));
    }

    div.style.left = `${xPct}%`;
    div.style.top = `${yPct}%`;

    const roleKey = visRoles[i];
    const rMeta = roleKey ? ROLE_META[roleKey] : null;
    const roleBg = rMeta ? rMeta.color : "#64748b";
    const roleTxt = rMeta ? `${rMeta.icon} ${isEn() ? rMeta.en : rMeta.zh}` : (isEn() ? "? Unknown" : "? 未知");

    const sheriffHtml = snap.isSheriff ? `<span title="Sheriff">🏅</span>` : "";
    const youHtml = app.state.players[i].isHuman ? `<span class="seat-you">${isEn() ? "YOU" : "你"}</span>` : "";

    let tagsHtml = "";
    if (!snap.alive && snap.deathReason) {
      const dl = DEATH_LABELS[snap.deathReason] || { zh: "出局", en: "Dead" };
      const tipAttr = dl.tip ? ` data-tip="${dl.tip}"` : "";
      tagsHtml += `<span class="mini-tag death"${tipAttr}>${isEn() ? dl.en : dl.zh}</span>`;
    }
    for (const t of (snap.tags || []).slice(0, 2)) {
      const cls = t.includes("金水") ? "gold" : t.includes("银水") ? "silver" : "kill";
      const tKey = cls === "gold" ? "tag_gold" : cls === "silver" ? "tag_silver" : "tag_kill";
      tagsHtml += `<span class="mini-tag ${cls}" data-tip="${tKey}">${t}</span>`;
    }

    div.innerHTML = `
      <div class="seat-top">
        <span class="seat-num">${pName(i)} ${sheriffHtml}</span>
        ${youHtml}
      </div>
      <div class="seat-role" style="background:${roleBg};">${roleTxt}</div>
      <div class="seat-tags">${tagsHtml}</div>
    `;
    seatsContainer.appendChild(div);
  }

  // Draw SVG Action Arrow (Actor -> Target)
  const svg = document.getElementById("action-svg");
  let arrowHtml = "";
  if (!evt.isHidden && evt.actorId != null && evt.targetId != null && evt.actorId !== evt.targetId) {
    const p1 = seatCoords[evt.actorId];
    const p2 = seatCoords[evt.targetId];
    if (p1 && p2) {
      let col = "#2563eb";
      if (evt.type === "WOLF_KILL" || evt.type === "WITCH_POISON") col = "#ef4444";
      else if (evt.type === "GUARD" || evt.type === "WITCH_SAVE") col = "#10b981";
      else if (evt.type === "HUNTER_SHOT") col = "#f97316";
      else if (evt.type === "SHERIFF_BADGE") col = "#eab308";

      arrowHtml = `
        <defs>
          <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
            <polygon points="0 0, 8 3, 0 6" fill="${col}" />
          </marker>
        </defs>
        <line x1="${p1.x}%" y1="${p1.y}%" x2="${p2.x}%" y2="${p2.y}%"
              stroke="${col}" stroke-width="2.6" stroke-dasharray="6,4"
              marker-end="url(#arrowhead)" opacity="0.88" />
      `;
    }
  }
  svg.innerHTML = arrowHtml;

  // Render Event Banner (Description + Speech + Votes)
  renderEventBanner(evt);

  // Render Human Action Deck (Play Mode only)
  renderActionDeck(prompt);

  // Render Right Sidebar Analysis (Recommendation + Win-Rate Chart + Trust Matrix)
  renderSideAnalysis(evt, viewId);
}

function renderEventBanner(evt) {
  const box = document.getElementById("event-banner");
  let html = `<p class="event-title">${isEn() ? evt.descEn : evt.descZh}</p>`;

  if (evt.statement && !evt.isHidden) {
    html += `<div class="speech-bubble"><strong>${pName(evt.statement.actorId)}:</strong> “${isEn() ? evt.statement.contentEn : evt.statement.contentZh}”</div>`;
  }

  if (evt.votes && Object.keys(evt.votes).length > 0 && !evt.isHidden) {
    const grouped = {};
    for (const [voterStr, tgt] of Object.entries(evt.votes)) {
      if (!grouped[tgt]) grouped[tgt] = [];
      grouped[tgt].push(Number(voterStr));
    }
    const tally = evt.voteTally || {};
    html += `<div class="vote-grid">`;
    for (const [tgtStr, voters] of Object.entries(grouped)) {
      const tid = Number(tgtStr);
      const weightTot = tally[tid] != null ? tally[tid] : voters.length;
      html += `<div class="vote-card"><strong>→ ${pName(tid)} (${weightTot} ${isEn() ? "votes" : "票"})</strong><ul>`;
      for (const vid of voters) {
        const sh = evt.sheriffId === vid ? " 🏅(1.5)" : "";
        const rObj = evt.voteReasons && evt.voteReasons[vid];
        const rTxt = rObj ? ` — <span class="muted">${isEn() ? rObj.en : rObj.zh}</span>` : "";
        html += `<li>${pName(vid)}${sh}${rTxt}</li>`;
      }
      html += `</ul></div>`;
    }
    html += `</div>`;
  }

  box.innerHTML = html;
}

function renderActionDeck(prompt) {
  const deck = document.getElementById("action-deck");
  if (!prompt || app.mode !== "play") {
    if (app.mode === "play" && app.state && app.state.phase === Phase.GAME_OVER) {
      deck.style.display = "block";
      const won = (app.state.winner === Faction.WOLF) === (app.state.players[0].role === Role.WOLF);
      deck.innerHTML = `
        <h3>${won ? (isEn() ? "🏆 Victory! Your faction won!" : "🏆 恭喜！你所属的阵营获胜了！") : (isEn() ? "💀 Defeat — Better luck next game!" : "💀 惜败 — 再来一局！")}</h3>
        <div class="target-btns">
          <button class="btn btn-accent" id="btn-play-again">${isEn() ? "Play Again" : "再来一局"}</button>
          <button class="btn" id="btn-review-game">${isEn() ? "Inspect Full Replay" : "切到复盘查看全貌"}</button>
        </div>
      `;
      document.getElementById("btn-play-again").onclick = () => startPlayGame();
      document.getElementById("btn-review-game").onclick = () => {
        app.mode = "watch";
        app.viewPlayerId = -1;
        document.querySelectorAll(".mode-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.mode === "watch"));
        document.getElementById("ctrl-watch").style.display = "flex";
        document.getElementById("ctrl-play").style.display = "none";
        document.getElementById("playback-card").style.display = "block";
        populateViewSelector();
        goToStep(app.state.events.length - 1);
      };
      return;
    }
    deck.style.display = "none";
    return;
  }

  deck.style.display = "block";
  const me = getPlayer(app.state, 0);
  const priv = app.state.privateInfo[0];
  let html = `<h3>${isEn() ? prompt.titleEn : prompt.titleZh}</h3>`;

  if (["GUARD", "WOLF_KILL", "SEER_CHECK", "SHERIFF_VOTE", "DAY_VOTE", "HUNTER_SHOT", "BADGE_PASS"].includes(prompt.kind)) {
    html += `<div class="target-btns">`;
    for (const tid of prompt.options) {
      html += `<button class="btn" data-pick="${tid}">${pName(tid)}</button>`;
    }
    if (prompt.allowPass) {
      const passLbl = prompt.kind === "BADGE_PASS"
        ? (isEn() ? "Tear Badge" : "撕毁警徽")
        : (isEn() ? "Skip / Abstain" : "跳过 / 弃票");
      html += `<button class="btn" data-pick="PASS">${passLbl}</button>`;
    }
    html += `</div>`;
  } else if (prompt.kind === "WITCH_ACTION") {
    html += `<div class="target-btns">`;
    if (prompt.canSave && prompt.victimId != null) {
      html += `<button class="btn btn-accent" data-witch="SAVE">${isEn() ? `Save ${pName(prompt.victimId)} (Antidote)` : `救起 ${pName(prompt.victimId)}（解药）`}</button>`;
    }
    if (prompt.canPoison) {
      for (const tid of prompt.poisonOptions) {
        html += `<button class="btn" data-witch-poison="${tid}">${isEn() ? `Poison ${pName(tid)}` : `毒杀 ${pName(tid)}`}</button>`;
      }
    }
    html += `<button class="btn" data-witch="PASS">${isEn() ? "Do Nothing" : "不用药"}</button></div>`;
  } else if (prompt.kind === "SHERIFF_RUN") {
    html += `<div class="target-btns">
      <button class="btn btn-accent" data-run="true">${isEn() ? "✋ Run for Sheriff" : "✋ 上警竞选"}</button>
      <button class="btn" data-run="false">${isEn() ? "Stay Off-Stage" : "不上警（警下投票）"}</button>
    </div>`;
  } else if (prompt.kind === "SPEAK") {
    html += `<div class="speech-builder"><div class="speech-presets">`;
    if (me.role === Role.SEER) {
      html += `<button class="btn btn-accent" data-speak="SEER_HONEST">${isEn() ? "🔮 Claim Seer & Report Checks" : "🔮 起跳预言家报验人"}</button>`;
    }
    if (me.role === Role.WITCH && priv.witchSavedId != null) {
      html += `<button class="btn btn-accent" data-speak="WITCH_SILVER">${isEn() ? `🧪 Claim Witch (Saved ${pName(priv.witchSavedId)})` : `🧪 跳女巫报银水（${pName(priv.witchSavedId)}）`}</button>`;
    }
    if (me.role === Role.GUARD) {
      html += `<button class="btn" data-speak="GUARD_CLAIM">${isEn() ? "🛡️ Claim Guard" : "🛡️ 跳守卫排坑"}</button>`;
    }
    if (me.role === Role.WOLF) {
      html += `<button class="btn btn-accent" data-speak="WOLF_JUMP" data-tip="wolf_jump">${isEn() ? "🐺 Fake-Claim Seer (Gambit)" : "🐺 悍跳预言家"}</button>`;
    }
    html += `<button class="btn" data-speak="ACCUSE_AI">${isEn() ? "👆 Suspect Lowest-Trust Player" : "👆 表水并点出最可疑目标"}</button>`;
    html += `<button class="btn" data-speak="PASS">${isEn() ? "🌾 Play Low-Key & Pass" : "🌾 表明好人划水过麦"}</button>`;
    html += `</div></div>`;
  }

  // Optional AI Advisor box
  if (app.advisorOn && prompt.recommendation) {
    const rec = prompt.recommendation;
    const wrV = estimateVillageWinRate(app.state, 0, 28);
    const myWr = me.role === Role.WOLF ? (1 - wrV) : wrV;
    html += `<div class="advisor-box">
      <strong>🧠 ${isEn() ? "AI Advisor" : "AI 军师建议"}</strong> ·
      ${isEn() ? "Est. Win Rate:" : "当前视角预估胜率："} <strong>${(myWr * 100).toFixed(1)}%</strong><br/>
      ${isEn() ? rec.reasonEn : rec.reasonZh}
    </div>`;
  }

  deck.innerHTML = html;

  // Bind deck buttons
  deck.querySelectorAll("[data-pick]").forEach((btn) => {
    btn.onclick = () => {
      const val = btn.dataset.pick === "PASS" ? null : Number(btn.dataset.pick);
      submitHumanDecision({ targetId: val });
    };
  });
  deck.querySelectorAll("[data-witch]").forEach((btn) => {
    btn.onclick = () => {
      const act = btn.dataset.witch === "SAVE" ? ActionType.SAVE : ActionType.PASS;
      submitHumanDecision({ actionType: act, targetId: act === ActionType.SAVE ? prompt.victimId : null });
    };
  });
  deck.querySelectorAll("[data-witch-poison]").forEach((btn) => {
    btn.onclick = () => submitHumanDecision({ actionType: ActionType.POISON, targetId: Number(btn.dataset.witchPoison) });
  });
  deck.querySelectorAll("[data-run]").forEach((btn) => {
    btn.onclick = () => submitHumanDecision({ run: btn.dataset.run === "true" });
  });
  deck.querySelectorAll("[data-speak]").forEach((btn) => {
    btn.onclick = () => {
      const kind = btn.dataset.speak;
      if (kind === "SEER_HONEST" || kind === "WITCH_SILVER" || kind === "WOLF_JUMP") {
        submitHumanDecision({ statement: prompt.recommendation.statement });
      } else if (kind === "GUARD_CLAIM") {
        submitHumanDecision({
          statement: {
            actorId: 0, claimedRole: Role.GUARD,
            contentZh: "我是守卫，跳出来排坑带队！",
            contentEn: "I am the Guard—revealing to narrow the wolf pool!",
          },
        });
      } else if (kind === "ACCUSE_AI") {
        const aliveO = prompt.aliveOthers || [];
        aliveO.sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
        const sus = aliveO[0] ?? null;
        submitHumanDecision({
          statement: {
            actorId: 0, claimedRole: null, suspectId: sus,
            contentZh: sus != null ? `我是好人，目前最怀疑 ${pName(sus)}，建议重点关注。` : "我是好人，过。",
            contentEn: sus != null ? `Village here — ${pName(sus)} looks most suspicious to me.` : "Village here, pass.",
          },
        });
      } else {
        submitHumanDecision({
          statement: {
            actorId: 0, claimedRole: null,
            contentZh: "我是好人，先听大家发言，过。",
            contentEn: "Village here, listening to the room. Pass.",
          },
        });
      }
    };
  });
}

function renderSideAnalysis(evt, viewId) {
  // 1. Recommendation card
  const recBox = document.getElementById("rec-box");
  if (evt.recommendation && !evt.isHidden) {
    const r = evt.recommendation;
    const wrStr = evt.winRateVillage != null
      ? ` · ${isEn() ? "Village Win Est:" : "好人预估胜率："} <strong>${(evt.winRateVillage * 100).toFixed(1)}%</strong>`
      : "";
    recBox.innerHTML = `<div class="rec-card">
      <strong>${isEn() ? "Strategy Rationale" : "策略引擎决策理由"}</strong>${wrStr}<br/>
      ${isEn() ? r.reasonEn : r.reasonZh}
    </div>`;
  } else {
    recBox.innerHTML = "";
  }

  // 2. Win-Rate Trajectory SVG Chart
  renderWinRateChart();

  // 3. Trust Matrix Heatmap
  renderTrustMatrix(evt, viewId);
}

function renderWinRateChart() {
  const box = document.getElementById("wr-chart-box");
  if (!app.state) return;

  const pts = [];
  for (const e of app.state.events) {
    if (e.winRateVillage != null) {
      pts.push({ step: e.step, wr: e.winRateVillage });
    }
  }
  if (pts.length < 2) {
    box.innerHTML = `<div class="muted" style="font-size:12.4px;">${isEn() ? "Win-rate curve appears as the game progresses..." : "对局推进后自动绘制胜率曲线..."}</div>`;
    return;
  }

  const W = 350, H = 128, padL = 30, padR = 10, padT = 10, padB = 20;
  const maxStep = Math.max(app.state.events.length - 1, 1);
  const sx = (s) => padL + ((W - padL - padR) * s) / maxStep;
  const sy = (v) => padT + (H - padT - padB) * (1 - v);

  const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.step).toFixed(1)},${sy(p.wr).toFixed(1)}`).join(" ");
  const areaD = `${pathD} L${sx(pts[pts.length - 1].step).toFixed(1)},${sy(0).toFixed(1)} L${sx(pts[0].step).toFixed(1)},${sy(0).toFixed(1)} Z`;

  // Current step marker (nearest point <= currentStep)
  let curPt = pts[0];
  for (const p of pts) {
    if (p.step <= app.currentStep) curPt = p;
  }

  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      <line x1="${padL}" y1="${sy(0.5)}" x2="${W - padR}" y2="${sy(0.5)}" stroke="#cbd5e1" stroke-dasharray="3,3" stroke-width="1"/>
      <text x="2" y="${sy(1) + 4}" font-size="9" fill="#64748b">100%</text>
      <text x="6" y="${sy(0.5) + 3}" font-size="9" fill="#64748b">50%</text>
      <text x="11" y="${sy(0) + 3}" font-size="9" fill="#64748b">0%</text>
      <path d="${areaD}" fill="#2563eb" opacity="0.10"/>
      <path d="${pathD}" fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="${sx(curPt.step)}" cy="${sy(curPt.wr)}" r="4.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/>
      <text x="${W - padR}" y="${H - 4}" text-anchor="end" font-size="9.5" fill="#334155" font-weight="bold">
        ${isEn() ? "Village" : "好人胜率"}: ${(curPt.wr * 100).toFixed(0)}%
      </text>
    </svg>
  `;
}

function trustColor(v) {
  if (v == null) return "#f1f5f9";
  if (v >= 0.78) return "#bbf7d0";
  if (v >= 0.6) return "#dcfce7";
  if (v <= 0.22) return "#fecaca";
  if (v <= 0.4) return "#fee2e2";
  return "#f8fafc";
}

function renderTrustMatrix(evt, viewId) {
  const wrap = document.getElementById("trust-matrix-wrap");
  if (!evt.trustSnapshot) {
    wrap.innerHTML = `<div class="muted" style="font-size:12.4px;">—</div>`;
    return;
  }

  const players = app.state.players;
  // In Player View, ONLY show that player's trust vector (no leaking other players' private minds!)
  if (viewId >= 0) {
    const scores = evt.trustSnapshot[viewId] || {};
    let html = `<div style="display:flex;flex-direction:column;gap:6px;">`;
    for (const p of players) {
      if (p.id === viewId) continue;
      const sc = scores[p.id] ?? 0.5;
      const pct = Math.round(sc * 100);
      const col = sc >= 0.65 ? "#16a34a" : sc <= 0.35 ? "#dc2626" : "#64748b";
      html += `
        <div class="lab-bar-row" style="margin:0;">
          <div class="lab-bar-head" style="font-size:12px;">
            <span>${pName(p.id)}</span>
            <span style="color:${col};">${pct}%</span>
          </div>
          <div class="lab-bar-track" style="height:6px;">
            <div class="lab-bar-fill" style="width:${pct}%;background:${col};"></div>
          </div>
        </div>`;
    }
    html += `</div>`;
    wrap.innerHTML = html;
    return;
  }

  // God View: Full N×N Trust Matrix Heatmap!
  let html = `<table class="trust-matrix"><thead><tr><th></th>`;
  for (const p of players) html += `<th>${p.id + 1}</th>`;
  html += `</tr></thead><tbody>`;
  for (const obs of players) {
    const row = evt.trustSnapshot[obs.id] || {};
    html += `<tr><th>${obs.id + 1}</th>`;
    for (const tgt of players) {
      if (obs.id === tgt.id) {
        html += `<td style="background:#e2e8f0;color:#94a3b8;">·</td>`;
      } else {
        const sc = row[tgt.id] ?? 0.5;
        html += `<td style="background:${trustColor(sc)};color:#0f172a;" title="${pName(obs.id)}→${pName(tgt.id)}: ${Math.round(sc*100)}%">${Math.round(sc * 100)}</td>`;
      }
    }
    html += `</tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
}

function renderTimeline() {
  const list = document.getElementById("timeline-list");
  if (!app.state) return;
  const viewId = app.mode === "play" ? (app.state.phase === Phase.GAME_OVER ? -1 : 0) : app.viewPlayerId;

  list.innerHTML = app.state.events
    .map((raw, i) => {
      const e = filterEventForView(app.state, raw, viewId);
      return `<div class="tl-item ${i === app.currentStep ? "active" : ""}" data-step="${i}">
        <div class="tl-meta"><span>#${i + 1} · Day ${e.day}</span><span>${e.phase}</span></div>
        <div>${isEn() ? e.descEn : e.descZh}</div>
      </div>`;
    })
    .join("");

  list.querySelectorAll(".tl-item").forEach((el) => {
    el.onclick = () => {
      stopAutoplay();
      goToStep(Number(el.dataset.step));
    };
  });
}

// ============================================================================
// Batch Monte Carlo Lab Mode
// ============================================================================
function formatBatchCfg(cfg) {
  if (!cfg) return "";
  const { playerCount, overrides } = cfg;
  return `${playerCount}P · ${overrides.victoryCondition === "side_slaughter" ? (isEn() ? "Side-Slaughter" : "屠边") : (isEn() ? "City-Slaughter" : "屠城")} · ${overrides.enableSheriff ? (isEn() ? "Sheriff ON" : "有警长") : (isEn() ? "Sheriff OFF" : "无警长")} · ${overrides.witchSelfSaveNight1 ? (isEn() ? "N1 Self-Save" : "首夜自救") : (isEn() ? "No Self-Save" : "禁自救")}`;
}

function runLab() {
  const numGames = Number(document.getElementById("cfg-batch-n").value) || 300;
  const cfgObj = readConfig();

  if (app.lastBatchResult) {
    app.prevBatchResult = app.lastBatchResult;
    app.prevBatchConfigSummary = app.lastBatchConfigSummary;
  }
  app.lastBatchResult = runBatchSimulation(numGames, cfgObj.playerCount, cfgObj.overrides, Math.floor(Math.random() * 50000) + 1);
  app.lastBatchConfigSummary = cfgObj;
  renderLabResults();
}

function renderLabResults() {
  const res = app.lastBatchResult;
  if (!res) return;

  document.getElementById("lab-v-pct").textContent = `${res.villageWinPct}%`;
  document.getElementById("lab-v-ci").textContent = `± ${res.ci95Pct}% (95% CI · ${res.villageWins}/${res.numGames})`;
  document.getElementById("lab-w-pct").textContent = `${res.wolfWinPct}%`;
  document.getElementById("lab-w-ci").textContent = `${res.wolfWins} / ${res.numGames} ${isEn() ? "wins" : "胜"}`;
  document.getElementById("lab-days").textContent = `${res.avgDays} ${isEn() ? "days" : "天"}`;
  document.getElementById("lab-d1-acc").textContent = `${res.day1AccuracyPct}%`;
  document.getElementById("lab-d1-sub").textContent = isEn()
    ? `${res.day1WolfExiles} / ${res.day1Exiles} Day-1 exiles hit a Wolf`
    : `首日有放逐的 ${res.day1Exiles} 局中命中 ${res.day1WolfExiles} 次`;

  // Comparison banner if a previous run exists
  const cmp = document.getElementById("compare-banner");
  if (app.prevBatchResult) {
    const delta = (res.villageWinPct - app.prevBatchResult.villageWinPct).toFixed(1);
    const sign = Number(delta) >= 0 ? "+" : "";
    const curLabel = formatBatchCfg(app.lastBatchConfigSummary);
    const prevLabel = formatBatchCfg(app.prevBatchConfigSummary);
    cmp.style.display = "block";
    cmp.innerHTML = isEn()
      ? `<strong>Rule Comparison vs. Previous Run:</strong> Village win rate shifted <strong>${sign}${delta}%</strong> (Current: ${res.villageWinPct}% [${curLabel}] vs. Prev: ${app.prevBatchResult.villageWinPct}% [${prevLabel}])`
      : `<strong>规则对比（相对上一组实验）：</strong>好人胜率变化 <strong>${sign}${delta}%</strong>（当前 ${res.villageWinPct}% [${curLabel}] vs 上次 ${app.prevBatchResult.villageWinPct}% [${prevLabel}]）`;
  } else {
    cmp.style.display = "none";
  }

  // 1. Win Reason Breakdown
  const reasonBox = document.getElementById("lab-reasons-box");
  const reasonsSorted = Object.entries(res.winReasons).sort((a, b) => b[1] - a[1]);
  reasonBox.innerHTML = reasonsSorted
    .map(([k, cnt]) => {
      const pct = ((100 * cnt) / res.numGames).toFixed(1);
      const lbl = WIN_REASON_LABELS[k] ? (isEn() ? WIN_REASON_LABELS[k].en : WIN_REASON_LABELS[k].zh) : k;
      const col = k === "ALL_WOLVES_DEAD" ? "#2563eb" : "#dc2626";
      return `<div class="lab-bar-row">
        <div class="lab-bar-head"><span>${lbl}</span><span>${cnt} (${pct}%)</span></div>
        <div class="lab-bar-track"><div class="lab-bar-fill" style="width:${pct}%;background:${col};"></div></div>
      </div>`;
    })
    .join("");

  // 2. Role Survival Stats
  const roleBox = document.getElementById("lab-roles-box");
  roleBox.innerHTML = Object.entries(res.roleStats)
    .sort((a, b) => b[1].endSurvivalPct - a[1].endSurvivalPct)
    .map(([role, st]) => {
      const col = ROLE_META[role]?.color || "#64748b";
      return `<div class="lab-bar-row">
        <div class="lab-bar-head">
          <span>${roleLabel(role)}</span>
          <span>${isEn() ? "End Alive" : "终局存活"} ${st.endSurvivalPct}% · ${isEn() ? "Avg" : "均活"} ${st.avgSurvivalDays}${isEn() ? "d" : "天"}</span>
        </div>
        <div class="lab-bar-track"><div class="lab-bar-fill" style="width:${st.endSurvivalPct}%;background:${col};"></div></div>
      </div>`;
    })
    .join("");
}

function downloadLogFile() {
  if (!app.state) return;
  const content = formatGameLog(app.state, isEn() ? "en" : "zh");
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `werewolf_${app.state.config.playerCount}p_seed${app.state.seed}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================================
// Initialization & Event Wiring
// ============================================================================
function init() {
  setupTooltips();
  syncDefaultsForPlayerCount(9);

  document.querySelectorAll(".mode-tabs button").forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  document.getElementById("cfg-players").addEventListener("change", (e) => {
    syncDefaultsForPlayerCount(Number(e.target.value));
    if (app.mode === "watch") startWatchGame(false);
    else if (app.mode === "play") startPlayGame();
    else runLab();
  });

  document.getElementById("btn-watch-new").onclick = () => startWatchGame(false);
  document.getElementById("btn-watch-rand").onclick = () => startWatchGame(true);
  document.getElementById("btn-download-log").onclick = downloadLogFile;
  document.getElementById("cfg-view").onchange = (e) => {
    app.viewPlayerId = Number(e.target.value);
    renderTimeline();
    renderCurrentFrame();
  };

  document.getElementById("btn-play-start").onclick = () => startPlayGame();
  document.getElementById("cfg-advisor").onchange = (e) => {
    app.advisorOn = e.target.checked;
    renderCurrentFrame();
  };

  document.getElementById("btn-lab-run").onclick = () => runLab();

  // Playback buttons & keyboard shortcuts
  document.getElementById("btn-first").onclick = () => { stopAutoplay(); goToStep(0); };
  document.getElementById("btn-prev").onclick = () => { stopAutoplay(); goToStep(app.currentStep - 1); };
  document.getElementById("btn-play-pause").onclick = toggleAutoplay;
  document.getElementById("btn-next").onclick = () => { stopAutoplay(); goToStep(app.currentStep + 1); };
  document.getElementById("btn-last").onclick = () => { stopAutoplay(); goToStep(app.state.events.length - 1); };
  document.getElementById("step-slider").oninput = (e) => { stopAutoplay(); goToStep(Number(e.target.value)); };
  document.getElementById("cfg-speed").onchange = (e) => {
    app.playSpeed = Number(e.target.value);
    if (app.playTimer) { stopAutoplay(); toggleAutoplay(); }
  };

  document.addEventListener("keydown", (e) => {
    if (app.mode !== "watch" || ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); stopAutoplay(); goToStep(app.currentStep - 1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); stopAutoplay(); goToStep(app.currentStep + 1); }
    else if (e.key === " ") { e.preventDefault(); toggleAutoplay(); }
  });

  // Bilingual live re-render
  window.addEventListener("site:langchange", () => {
    syncDefaultsForPlayerCount(Number(document.getElementById("cfg-players").value));
    if (app.state) {
      populateViewSelector();
      renderTimeline();
      renderCurrentFrame();
    }
    if (app.lastBatchResult) renderLabResults();
  });

  // Start in Watch mode with an exciting 9-player default game!
  setMode("watch");
}

document.addEventListener("DOMContentLoaded", init);
