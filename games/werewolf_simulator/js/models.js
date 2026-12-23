// ============================================================================
// models.js — Roles, Phases, Board Presets, Rule Config & Seeded PRNG
// ============================================================================

export const Role = Object.freeze({
  WOLF: "WOLF",
  SEER: "SEER",
  WITCH: "WITCH",
  HUNTER: "HUNTER",
  GUARD: "GUARD",
  VILLAGER: "VILLAGER",
});

export const Faction = Object.freeze({
  WOLF: "WOLF",
  VILLAGE: "VILLAGE",
});

export const Phase = Object.freeze({
  NIGHT_GUARD: "NIGHT_GUARD",
  NIGHT_WOLF: "NIGHT_WOLF",
  NIGHT_SEER: "NIGHT_SEER",
  NIGHT_WITCH: "NIGHT_WITCH",
  DAY_SHERIFF: "DAY_SHERIFF",
  DAY_DISCUSS: "DAY_DISCUSS",
  DAY_VOTE: "DAY_VOTE",
  HUNTER_SHOT: "HUNTER_SHOT",
  SHERIFF_BADGE: "SHERIFF_BADGE",
  GAME_OVER: "GAME_OVER",
});

export const ActionType = Object.freeze({
  GUARD: "GUARD",
  KILL: "KILL",
  CHECK: "CHECK",
  SAVE: "SAVE",
  POISON: "POISON",
  PASS: "PASS",
  SPEAK: "SPEAK",
  VOTE: "VOTE",
  SHOOT: "SHOOT",
  SHERIFF_RUN: "SHERIFF_RUN",
  SHERIFF_VOTE: "SHERIFF_VOTE",
  BADGE_PASS: "BADGE_PASS",
});

export const GOD_ROLES = new Set([Role.SEER, Role.WITCH, Role.HUNTER, Role.GUARD]);

export const ROLE_META = {
  [Role.WOLF]:     { zh: "狼人",   en: "Werewolf", icon: "🐺", color: "#dc2626", faction: Faction.WOLF },
  [Role.SEER]:     { zh: "预言家", en: "Seer",     icon: "🔮", color: "#0284c7", faction: Faction.VILLAGE },
  [Role.WITCH]:    { zh: "女巫",   en: "Witch",    icon: "🧪", color: "#7c3aed", faction: Faction.VILLAGE },
  [Role.HUNTER]:   { zh: "猎人",   en: "Hunter",   icon: "🔫", color: "#ea580c", faction: Faction.VILLAGE },
  [Role.GUARD]:    { zh: "守卫",   en: "Guard",    icon: "🛡️", color: "#0d9488", faction: Faction.VILLAGE },
  [Role.VILLAGER]: { zh: "村民",   en: "Villager", icon: "🌾", color: "#16a34a", faction: Faction.VILLAGE },
};

export const BOARD_PRESETS = {
  6: {
    count: 6,
    labelZh: "6人局 · 2狼 2民 预女",
    labelEn: "6P · 2W 2V Seer Witch",
    roles: [Role.WOLF, Role.WOLF, Role.VILLAGER, Role.VILLAGER, Role.SEER, Role.WITCH],
    defaultVictory: "city_slaughter",
    defaultSheriff: false,
  },
  9: {
    count: 9,
    labelZh: "9人局 · 3狼 3民 预女猎",
    labelEn: "9P · 3W 3V Seer Witch Hunter",
    roles: [Role.WOLF, Role.WOLF, Role.WOLF, Role.VILLAGER, Role.VILLAGER, Role.VILLAGER, Role.SEER, Role.WITCH, Role.HUNTER],
    defaultVictory: "side_slaughter",
    defaultSheriff: true,
  },
  12: {
    count: 12,
    labelZh: "12人局 · 4狼 4民 预女猎守",
    labelEn: "12P · 4W 4V Seer Witch Hunter Guard",
    roles: [
      Role.WOLF, Role.WOLF, Role.WOLF, Role.WOLF,
      Role.VILLAGER, Role.VILLAGER, Role.VILLAGER, Role.VILLAGER,
      Role.SEER, Role.WITCH, Role.HUNTER, Role.GUARD,
    ],
    defaultVictory: "side_slaughter",
    defaultSheriff: true,
  },
};

export function factionOf(role) {
  return role === Role.WOLF ? Faction.WOLF : Faction.VILLAGE;
}

export function isGod(role) {
  return GOD_ROLES.has(role);
}

/**
 * Deterministic Mulberry32 PRNG for reproducible game seeds.
 */
export class SeededRNG {
  constructor(seed) {
    this.seed = (Number(seed) || 1) >>> 0;
    this._state = this.seed || 1;
  }

  next() {
    let t = (this._state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min, max) {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  choice(arr) {
    if (!arr || arr.length === 0) return null;
    return arr[Math.floor(this.next() * arr.length)];
  }

  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

export function defaultConfig(playerCount = 9, overrides = {}) {
  const preset = BOARD_PRESETS[playerCount] || BOARD_PRESETS[9];
  return {
    playerCount: preset.count,
    rolesList: preset.roles.slice(),
    victoryCondition: preset.defaultVictory, // "side_slaughter" | "city_slaughter"
    enableSheriff: preset.defaultSheriff,
    witchSelfSaveNight1: true,
    guardSaveConflictDies: true, // 同守同救奶穿
    ...overrides,
  };
}
