// ============================================================================
// engine.js — Authentic Werewolf Rules Engine
// Fixes all v1 rule bugs:
//   - Dead Witch can NO LONGER act
//   - Poisoned Hunter CANNOT shoot
//   - True Side-Slaughter (屠边: all Gods dead OR all Villagers dead) vs City-Slaughter (屠城)
//   - Guard protection (no consecutive same target + milk-guard conflict rule)
//   - Sheriff election (1.5 vote weight + badge transfer / tear on death)
// ============================================================================

import {
  Role,
  Faction,
  Phase,
  SeededRNG,
  defaultConfig,
  isGod,
} from "./models.js";
import {
  initPrivateInfo,
  snapshotTrustScores,
  updateBeliefsOnNightDeaths,
} from "./beliefs.js";

export function createGameState(seed = 1, playerCount = 9, configOverrides = {}, humanConfig = null) {
  const rng = new SeededRNG(seed);
  const config = defaultConfig(playerCount, configOverrides);

  let rolesList = rng.shuffle(config.rolesList);

  // If human wants a specific role, swap it cleanly into seat 0 (or chosen seat)
  let humanSeat = null;
  if (humanConfig && humanConfig.enabled) {
    humanSeat = humanConfig.seat != null ? humanConfig.seat : 0;
    if (humanConfig.desiredRole && humanConfig.desiredRole !== "RANDOM") {
      const idx = rolesList.indexOf(humanConfig.desiredRole);
      if (idx !== -1 && idx !== humanSeat) {
        [rolesList[humanSeat], rolesList[idx]] = [rolesList[idx], rolesList[humanSeat]];
      }
    }
  }

  const players = rolesList.map((role, idx) => ({
    id: idx,
    role,
    alive: true,
    deathReason: null, // "WOLF" | "WITCH" | "VOTE" | "HUNTER" | "GUARD_SAVE_CONFLICT"
    deathDay: null,
    isHuman: humanSeat === idx,
  }));

  const privateInfo = initPrivateInfo(players);

  const state = {
    seed,
    config,
    rng,
    players,
    privateInfo,
    day: 1,
    phase: hasRole(players, Role.GUARD) ? Phase.NIGHT_GUARD : Phase.NIGHT_WOLF,
    // Night temporary state
    nightGuardTarget: null,
    nightWolfTarget: null,
    nightWitchSaved: false,
    nightWitchPoisonTarget: null,
    // Sheriff state
    sheriffId: null,
    sheriffDone: !config.enableSheriff,
    sheriffCandidates: [],
    sheriffInitialCandidates: [],
    sheriffSpeechesDone: false,
    sheriffSpokeIds: [],
    sheriffVotes: {},
    dailySheriffCall: null,
    // Pending post-death actions
    pendingHunterId: null,
    pendingBadgeHolderId: null,
    pendingReturnPhase: null, // Phase to resume after hunter/badge resolution
    // Public tags for UI (Gold Water / Silver Water / Checked Wolf / Guard / Sheriff)
    publicTags: Object.fromEntries(players.map((p) => [p.id, []])),
    publicSeerClaimers: [],
    publicWitchClaimers: [],
    publicGuardClaimers: [],
    // Full timeline events
    events: [],
    // Outcome
    winner: null,
    winReason: null, // "ALL_WOLVES_DEAD" | "ALL_GODS_DEAD" | "ALL_VILLAGERS_DEAD" | "WOLVES_MAJORITY" | "ALL_GOOD_DEAD"
  };

  return state;
}

export function hasRole(players, role) {
  return players.some((p) => p.role === role);
}

export function alivePlayers(state) {
  return state.players.filter((p) => p.alive);
}

export function getPlayer(state, id) {
  return state.players[id];
}

export function aliveByRole(state, role) {
  return state.players.filter((p) => p.alive && p.role === role);
}

/**
 * True Werewolf win condition check:
 *   - All wolves dead -> VILLAGE wins ("ALL_WOLVES_DEAD")
 *   - side_slaughter (屠边):
 *       - All Gods dead (when Gods exist) -> WOLF wins ("ALL_GODS_DEAD")
 *       - All Villagers dead (when Villagers exist) -> WOLF wins ("ALL_VILLAGERS_DEAD")
 *       - Or wolves >= good (wolf majority) -> WOLF wins ("WOLVES_MAJORITY")
 *   - city_slaughter (屠城):
 *       - All good dead OR wolves >= good -> WOLF wins ("ALL_GOOD_DEAD" / "WOLVES_MAJORITY")
 */
export function checkWinner(state) {
  const alive = alivePlayers(state);
  const wolves = alive.filter((p) => p.role === Role.WOLF);
  const good = alive.filter((p) => p.role !== Role.WOLF);

  if (wolves.length === 0) {
    return { winner: Faction.VILLAGE, reason: "ALL_WOLVES_DEAD" };
  }

  if (good.length === 0) {
    return { winner: Faction.WOLF, reason: "ALL_GOOD_DEAD" };
  }

  if (state.config.victoryCondition === "side_slaughter") {
    const initialGods = state.players.some((p) => isGod(p.role));
    const initialVills = state.players.some((p) => p.role === Role.VILLAGER);
    const aliveGods = good.filter((p) => isGod(p.role));
    const aliveVills = good.filter((p) => p.role === Role.VILLAGER);

    if (initialGods && aliveGods.length === 0) {
      return { winner: Faction.WOLF, reason: "ALL_GODS_DEAD" };
    }
    if (initialVills && aliveVills.length === 0) {
      return { winner: Faction.WOLF, reason: "ALL_VILLAGERS_DEAD" };
    }
  }

  if (wolves.length >= good.length) {
    return { winner: Faction.WOLF, reason: "WOLVES_MAJORITY" };
  }

  return null;
}

export function killPlayer(state, targetId, reason) {
  if (targetId == null) return false;
  const p = getPlayer(state, targetId);
  if (!p || !p.alive) return false;
  p.alive = false;
  p.deathReason = reason;
  p.deathDay = state.day;
  return true;
}

export function addPublicTag(state, targetId, tag) {
  if (targetId == null || !state.publicTags[targetId]) return;
  if (!state.publicTags[targetId].includes(tag)) {
    state.publicTags[targetId].push(tag);
  }
}

export function recordEvent(state, payload) {
  const evt = {
    step: state.events.length,
    day: state.day,
    phase: payload.phase || state.phase,
    type: payload.type || "INFO",
    descZh: payload.descZh || "",
    descEn: payload.descEn || payload.descZh || "",
    actorId: payload.actorId ?? null,
    targetId: payload.targetId ?? null,
    targets: payload.targets || null, // optional list for multi-death night
    visibility: payload.visibility || "PUBLIC", // "PUBLIC" | "WOLF" | "ACTOR" | "GOD"
    statement: payload.statement || null,
    votes: payload.votes || null,
    voteReasons: payload.voteReasons || null,
    voteTally: payload.voteTally || null,
    recommendation: payload.recommendation || null,
    winRateVillage: payload.winRateVillage ?? null,
    trustSnapshot: payload.captureTrust === false ? null : snapshotTrustScores(state),
    playerSnapshot: state.players.map((p) => ({
      id: p.id,
      alive: p.alive,
      deathReason: p.deathReason,
      isSheriff: state.sheriffId === p.id,
      tags: (state.publicTags[p.id] || []).slice(),
    })),
    sheriffId: state.sheriffId,
  };
  state.events.push(evt);
  return evt;
}

/**
 * Resolve all night actions (Guard + Wolf + Witch) simultaneously according to authentic rules:
 *   - If Guard protects Wolf's target AND Witch does NOT save -> Target survives!
 *   - If Guard protects Wolf's target AND Witch ALSO saves ->
 *       - If guardSaveConflictDies (奶穿) is ON -> Target DIES ("GUARD_SAVE_CONFLICT")!
 *       - Else -> Target survives.
 *   - If Witch saves Wolf's target (and not guarded) -> Target survives!
 *   - If Witch poisons a target -> Poisoned target ALWAYS dies ("WITCH") (Guard cannot block poison; poisoned Hunter CANNOT shoot!).
 */
export function resolveNightDeaths(state, captureTrust = true) {
  const deadIds = [];
  const wolfTgt = state.nightWolfTarget;
  const guardTgt = state.nightGuardTarget;
  const witchSaved = state.nightWitchSaved;
  const poisonTgt = state.nightWitchPoisonTarget;

  if (wolfTgt != null) {
    const guarded = guardTgt === wolfTgt;
    if (guarded && witchSaved) {
      if (state.config.guardSaveConflictDies) {
        if (killPlayer(state, wolfTgt, "GUARD_SAVE_CONFLICT")) {
          deadIds.push({ id: wolfTgt, reason: "GUARD_SAVE_CONFLICT" });
        }
      }
    } else if (!guarded && !witchSaved) {
      if (killPlayer(state, wolfTgt, "WOLF")) {
        deadIds.push({ id: wolfTgt, reason: "WOLF" });
      }
    }
  }

  if (poisonTgt != null) {
    const alreadyDead = deadIds.some((d) => d.id === poisonTgt);
    if (!alreadyDead && killPlayer(state, poisonTgt, "WITCH")) {
      deadIds.push({ id: poisonTgt, reason: "WITCH" });
    }
  }

  // Clear night scratchpad
  state.nightGuardTarget = null;
  state.nightWolfTarget = null;
  state.nightWitchSaved = false;
  state.nightWitchPoisonTarget = null;

  const idList = deadIds.map((d) => d.id);
  updateBeliefsOnNightDeaths(state, idList);

  if (idList.length === 0) {
    recordEvent(state, {
      type: "NIGHT_RESULT",
      phase: Phase.DAY_DISCUSS,
      descZh: `第 ${state.day} 天天亮：昨晚是平安夜，无人倒牌`,
      descEn: `Day ${state.day} Dawn: Peaceful night — nobody died`,
      targets: [],
      visibility: "PUBLIC",
      captureTrust,
    });
  } else {
    const zhNames = idList.map((id) => `${id + 1}号`).join("、");
    const enNames = idList.map((id) => `P${id + 1}`).join(", ");
    recordEvent(state, {
      type: "NIGHT_RESULT",
      phase: Phase.DAY_DISCUSS,
      descZh: `第 ${state.day} 天天亮：昨晚倒牌的是 ${zhNames}`,
      descEn: `Day ${state.day} Dawn: ${enNames} died during the night`,
      targetId: idList[0],
      targets: idList,
      visibility: "PUBLIC",
      captureTrust,
    });
  }

  return deadIds;
}

/**
 * Determine whether a dead player triggers Hunter shot (strictly blocked if poisoned by Witch!).
 */
export function canHunterShoot(state, playerId) {
  const p = getPlayer(state, playerId);
  if (!p || p.alive || p.role !== Role.HUNTER) return false;
  if (p.deathReason === "WITCH") return false; // 吃毒不能开枪！
  return !state.events.some((e) => e.type === "HUNTER_SHOT" && e.actorId === playerId);
}

/**
 * Filter a recorded event cleanly for a given viewer perspective (-1 = God view).
 */
export function filterEventForView(state, evt, viewPlayerId) {
  if (viewPlayerId == null || viewPlayerId === -1) {
    return { ...evt, isHidden: false };
  }
  const viewer = getPlayer(state, viewPlayerId);
  const vis = evt.visibility;
  let visible = false;

  if (vis === "PUBLIC") {
    visible = true;
  } else if (vis === "WOLF") {
    visible = viewer && viewer.role === Role.WOLF;
  } else if (vis === "ACTOR") {
    visible = evt.actorId === viewPlayerId;
  }

  if (!visible) {
    return {
      ...evt,
      descZh: "夜晚行动中（对当前视角隐藏）...",
      descEn: "Night action (hidden from current perspective)...",
      actorId: null,
      targetId: null,
      statement: null,
      recommendation: null,
      isHidden: true,
    };
  }

  const showRec = evt.actorId === viewPlayerId;
  return {
    ...evt,
    recommendation: showRec ? evt.recommendation : null,
    isHidden: false,
  };
}

export function visibleRolesForView(state, viewPlayerId) {
  const out = {};
  if (viewPlayerId == null || viewPlayerId === -1 || state.phase === Phase.GAME_OVER) {
    for (const p of state.players) out[p.id] = p.role;
    return out;
  }
  const viewer = getPlayer(state, viewPlayerId);
  if (!viewer) return out;
  out[viewer.id] = viewer.role;
  if (viewer.role === Role.WOLF) {
    for (const p of state.players) {
      if (p.role === Role.WOLF) out[p.id] = Role.WOLF;
    }
  }
  if (viewer.role === Role.SEER) {
    const priv = state.privateInfo[viewer.id];
    for (const [tid, isW] of Object.entries(priv.seerResults)) {
      if (isW) out[Number(tid)] = Role.WOLF;
    }
  }
  return out;
}
