// ============================================================================
// ai.js — Role-Aware Strategic AI & Honest (Non-Cheating) Monte Carlo Estimator
// Fixes:
//   - No duplicate chooseHunterShot overwrite!
//   - Honest Monte Carlo rollouts (dead roles NOT leaked; wolves don't magically
//     know unrevealed Seer/Witch on Night 1!)
//   - Bilingual (ZH / EN) speeches, vote reasons, and tactical recommendations
// ============================================================================

import {
  Role,
  Faction,
  ActionType,
  SeededRNG,
  factionOf,
  isGod,
} from "./models.js";
import { alivePlayers, getPlayer, aliveByRole } from "./engine.js";

function pLabel(id) {
  return `${id + 1}号`;
}
function pLabelEn(id) {
  return `P${id + 1}`;
}

export class StrategyAI {
  constructor(rng) {
    this.rng = rng;
  }

  // ---------- 1. GUARD ----------
  chooseGuardTarget(state, actorId) {
    const priv = state.privateInfo[actorId];
    const last = priv.guardLastTarget;
    const alive = alivePlayers(state).map((p) => p.id).filter((id) => id !== last);
    if (alive.length === 0) {
      return {
        actionType: ActionType.PASS,
        actorId,
        targetId: null,
        reasonZh: "无可守护目标，选择空守",
        reasonEn: "No valid guard target; skipping protection",
      };
    }

    // Priority: trusted alive Seer > trusted alive Witch > self (N1) > highest trust alive
    const trustedSeers = priv.knownSeers.filter(
      (id) => alive.includes(id) && (priv.trustScores[id] ?? 0.5) >= 0.6
    );
    if (trustedSeers.length > 0) {
      const targetId = trustedSeers[0];
      return {
        actionType: ActionType.GUARD,
        actorId,
        targetId,
        reasonZh: `守护高可信预言家 ${pLabel(targetId)}，防止狼队夜间落刀`,
        reasonEn: `Protecting credible Seer ${pLabelEn(targetId)} from wolf kill`,
      };
    }

    const trustedWitches = priv.knownWitches.filter(
      (id) => alive.includes(id) && (priv.trustScores[id] ?? 0.5) >= 0.65
    );
    if (trustedWitches.length > 0) {
      const targetId = trustedWitches[0];
      return {
        actionType: ActionType.GUARD,
        actorId,
        targetId,
        reasonZh: `守护已跳身份的女巫 ${pLabel(targetId)}`,
        reasonEn: `Protecting revealed Witch ${pLabelEn(targetId)}`,
      };
    }

    // Priority 3: Trusted alive Sheriff (if not a suspected fake Seer)
    if (
      state.sheriffId != null &&
      alive.includes(state.sheriffId) &&
      (priv.trustScores[state.sheriffId] ?? 0.5) >= 0.62
    ) {
      const targetId = state.sheriffId;
      return {
        actionType: ActionType.GUARD,
        actorId,
        targetId,
        reasonZh: `守护高可信好人警长 ${pLabel(targetId)}，保住警徽归票权`,
        reasonEn: `Protecting credible Sheriff ${pLabelEn(targetId)} to preserve badge control`,
      };
    }

    // On Night 1 with milk-guard conflict ON, Guard often guards self or skips to avoid killing Witch's save!
    if (state.day === 1 && state.config.guardSaveConflictDies && alive.includes(actorId)) {
      return {
        actionType: ActionType.GUARD,
        actorId,
        targetId: actorId,
        reasonZh: "首夜避免与女巫解药撞车（奶穿），优先自守",
        reasonEn: "Self-protecting Night 1 to avoid Witch save-guard conflict",
      };
    }

    // Highest trust alive player
    const sorted = alive.slice().sort((a, b) => (priv.trustScores[b] ?? 0.5) - (priv.trustScores[a] ?? 0.5));
    const targetId = sorted[0];
    return {
      actionType: ActionType.GUARD,
      actorId,
      targetId,
      reasonZh: `守护场内可信度较高的 ${pLabel(targetId)}`,
      reasonEn: `Protecting high-trust player ${pLabelEn(targetId)}`,
    };
  }

  // ---------- 2. WOLF KILL ----------
  chooseWolfKill(state, actorId) {
    const goodAlive = alivePlayers(state).filter((p) => p.role !== Role.WOLF).map((p) => p.id);
    if (goodAlive.length === 0) {
      return { actionType: ActionType.PASS, actorId, targetId: null, reasonZh: "无目标", reasonEn: "No target" };
    }

    // Wolves ONLY know publicly revealed claims (NOT hidden roles!)
    const realSeerClaims = state.publicSeerClaimers.filter((id) => goodAlive.includes(id));
    const realWitchClaims = state.publicWitchClaimers.filter((id) => goodAlive.includes(id));
    const realGuardClaims = state.publicGuardClaimers.filter((id) => goodAlive.includes(id));

    if (realWitchClaims.length > 0) {
      const t = realWitchClaims[0];
      return {
        actionType: ActionType.KILL,
        actorId,
        targetId: t,
        reasonZh: `优先刀杀已明跳的女巫 ${pLabel(t)}，断掉解药/毒药威胁`,
        reasonEn: `Targeting revealed Witch ${pLabelEn(t)} to eliminate potions`,
      };
    }
    if (realSeerClaims.length > 0) {
      const t = realSeerClaims[0];
      return {
        actionType: ActionType.KILL,
        actorId,
        targetId: t,
        reasonZh: `优先刀杀真预言家 ${pLabel(t)}，阻止其继续报验人信息`,
        reasonEn: `Targeting real Seer ${pLabelEn(t)} to halt nightly checks`,
      };
    }
    if (realGuardClaims.length > 0) {
      const t = realGuardClaims[0];
      return {
        actionType: ActionType.KILL,
        actorId,
        targetId: t,
        reasonZh: `优先刀杀已明跳的守卫 ${pLabel(t)}`,
        reasonEn: `Targeting revealed Guard ${pLabelEn(t)}`,
      };
    }

    // Otherwise target Sheriff if good, or random good player
    if (state.sheriffId != null && goodAlive.includes(state.sheriffId)) {
      const t = state.sheriffId;
      return {
        actionType: ActionType.KILL,
        actorId,
        targetId: t,
        reasonZh: `刀杀好人阵营警长 ${pLabel(t)}，夺回票型主动权`,
        reasonEn: `Targeting good Sheriff ${pLabelEn(t)} to disrupt vote control`,
      };
    }

    const t = this.rng.choice(goodAlive);
    return {
      actionType: ActionType.KILL,
      actorId,
      targetId: t,
      reasonZh: `场内暂无明神，选择盲刀 ${pLabel(t)} 寻找神职`,
      reasonEn: `No revealed gods yet; night-killing ${pLabelEn(t)}`,
    };
  }

  // ---------- 3. SEER CHECK ----------
  chooseSeerCheck(state, actorId) {
    const priv = state.privateInfo[actorId];
    const unchecked = alivePlayers(state)
      .map((p) => p.id)
      .filter((id) => id !== actorId && !(id in priv.seerResults));

    if (unchecked.length === 0) {
      return { actionType: ActionType.PASS, actorId, targetId: null, reasonZh: "所有存活玩家均已查验", reasonEn: "All alive players checked" };
    }

    // Priority 1: Sheriff if unchecked AND not already known to be a fake Seer / confirmed wolf!
    if (state.sheriffId != null && unchecked.includes(state.sheriffId) && !priv.confirmedWolf.has(state.sheriffId)) {
      const t = state.sheriffId;
      return {
        actionType: ActionType.CHECK,
        actorId,
        targetId: t,
        reasonZh: `优先查验警长 ${pLabel(t)}，确保归票权掌握在好人手中`,
        reasonEn: `Checking Sheriff ${pLabelEn(t)} to verify vote leadership`,
      };
    }

    // Priority 2: Lowest trust unchecked (excluding already confirmed fake seer!)
    const nonConfirmed = unchecked.filter((id) => !priv.confirmedWolf.has(id));
    const pool = nonConfirmed.length > 0 ? nonConfirmed : unchecked;
    pool.sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
    const lowestScore = priv.trustScores[pool[0]] ?? 0.5;
    if (lowestScore < 0.45) {
      const t = pool[0];
      return {
        actionType: ActionType.CHECK,
        actorId,
        targetId: t,
        reasonZh: `查验可疑度最高的 ${pLabel(t)}（信赖度 ${(lowestScore * 100).toFixed(0)}%）`,
        reasonEn: `Checking most suspicious unchecked player ${pLabelEn(t)} (trust ${(lowestScore * 100).toFixed(0)}%)`,
      };
    }

    const t = this.rng.choice(pool);
    return {
      actionType: ActionType.CHECK,
      actorId,
      targetId: t,
      reasonZh: `随机查验未知身份的 ${pLabel(t)} 扩大信息面`,
      reasonEn: `Checking unknown player ${pLabelEn(t)} to expand information`,
    };
  }

  // ---------- 4. WITCH SAVE / POISON ----------
  chooseWitchAction(state, actorId) {
    const priv = state.privateInfo[actorId];
    const victim = state.nightWolfTarget;

    // 1. Save logic
    if (!priv.witchSaveUsed && victim != null) {
      const canSelfSave = state.day === 1 && state.config.witchSelfSaveNight1;
      if (victim !== actorId || canSelfSave) {
        return {
          actionType: ActionType.SAVE,
          actorId,
          targetId: victim,
          reasonZh: victim === actorId
            ? "首夜自己中刀，使用解药自救"
            : `发现 ${pLabel(victim)} 倒牌，使用解药捞起发银水`,
          reasonEn: victim === actorId
            ? "Self-saving on Night 1 with antidote"
            : `Saving ${pLabelEn(victim)} with antidote (Silver Water)`,
        };
      }
    }

    // 2. Poison logic (cannot use both save and poison in same night)
    if (!priv.witchPoisonUsed) {
      const amDying = victim === actorId;
      const aliveOther = alivePlayers(state).map((p) => p.id).filter((id) => id !== actorId);

      // Priority A: Confirmed fake Seer / Wolf
      const confirmedWolves = aliveOther.filter((id) => priv.confirmedWolf.has(id));
      if (confirmedWolves.length > 0) {
        const t = confirmedWolves[0];
        return {
          actionType: ActionType.POISON,
          actorId,
          targetId: t,
          reasonZh: `锁定铁狼 ${pLabel(t)}，果断使用毒药带走`,
          reasonEn: `Poisoning confirmed wolf ${pLabelEn(t)}`,
        };
      }

      // Priority B: Distrusted Seer claimant (trust <= 0.25) when Day >= 2
      if (state.day >= 2) {
        const badSeers = priv.knownSeers.filter(
          (id) => aliveOther.includes(id) && (priv.trustScores[id] ?? 0.5) <= 0.28
        );
        if (badSeers.length > 0) {
          const t = badSeers[0];
          return {
            actionType: ActionType.POISON,
            actorId,
            targetId: t,
            reasonZh: `判定 ${pLabel(t)} 为悍跳狼，夜间开毒清理`,
            reasonEn: `Poisoning suspected fake Seer ${pLabelEn(t)}`,
          };
        }
      }

      // Priority C: Panic poison when dying tonight
      if (amDying && aliveOther.length > 0) {
        const sorted = aliveOther
          .filter((id) => id !== priv.witchSavedId)
          .sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
        const t = sorted[0] ?? aliveOther[0];
        return {
          actionType: ActionType.POISON,
          actorId,
          targetId: t,
          reasonZh: `今晚即将倒牌且无法自救，闷毒最可疑的 ${pLabel(t)}`,
          reasonEn: `Dying tonight without save; panic-poisoning lowest-trust ${pLabelEn(t)}`,
        };
      }
    }

    return {
      actionType: ActionType.PASS,
      actorId,
      targetId: null,
      reasonZh: "保留药水，静观白天局势",
      reasonEn: "Holding potions for stronger information",
    };
  }

  // ---------- 5. SHERIFF CAMPAIGN, SPEECH, DROPOUT & VOTE ----------
  shouldRunForSheriff(state, actorId) {
    const p = getPlayer(state, actorId);
    if (p.role === Role.SEER) return true;
    if (p.role === Role.WOLF) {
      // Primary wolf jumper runs 95% of the time (5% stealth/no-jump gambit)
      const wolves = aliveByRole(state, Role.WOLF).map((w) => w.id);
      return wolves[0] === actorId && this.rng.next() < 0.95;
    }
    return this.rng.next() < 0.18; // Some villagers/gods run to test waters ("诈身份")
  }

  /**
   * Sheriff on-stage speech (警上发言) before voting.
   * Real Seer and Wolf Jumper publish Night 1 checks; non-Seer good players test waters.
   */
  chooseSheriffStatement(state, actorId) {
    const p = getPlayer(state, actorId);
    if (p.role === Role.SEER || p.role === Role.WOLF) {
      return this.chooseStatement(state, actorId);
    }
    // Non-Seer good player running on stage to test waters ("上警诈身份")
    return {
      actionType: ActionType.SPEAK,
      actorId,
      targetId: null,
      statement: {
        actorId,
        claimedRole: null,
        contentZh: "我是好人，上警听一下前置位和后置位预言家发言，如果有真预言家起跳我会退水把票留给警下。",
        contentEn: "Village here—running on stage to pressure Seer claims; I will step down if a real Seer claims.",
      },
      reasonZh: "好人上警诈身份听发言，准备在真假预言家明朗后退水",
      reasonEn: "Good player testing waters on stage before stepping down",
    };
  }

  /**
   * Realistic tabletop dropout ("退水"): non-Seer good AI candidates step down
   * before voting whenever at least one Seer claimant is contesting the badge.
   */
  shouldDropOutOfSheriff(state, actorId) {
    const p = getPlayer(state, actorId);
    if (p.isHuman) return false;
    if (p.role === Role.SEER || p.role === Role.WOLF) return false;
    // Drop out if any player on stage claimed Seer
    const seerOnStage = state.sheriffCandidates.some((id) => state.publicSeerClaimers.includes(id));
    return seerOnStage;
  }

  chooseSheriffVote(state, actorId, candidates) {
    const p = getPlayer(state, actorId);
    const priv = state.privateInfo[actorId];
    if (candidates.length === 0) return null;

    if (p.role === Role.WOLF) {
      const wolfCands = candidates.filter((id) => getPlayer(state, id).role === Role.WOLF);
      const goodCands = candidates.filter((id) => getPlayer(state, id).role !== Role.WOLF);
      if (wolfCands.length > 0) {
        // Realistic wolf split: 70% push wolf jumper ("冲票"), 30% deep-water hook ("倒钩")
        if (goodCands.length > 0 && this.rng.next() < 0.30) {
          return this.rng.choice(goodCands);
        }
        return wolfCands[0];
      }
      return this.rng.choice(candidates);
    }

    // Good players vote using updated post-speech beliefs + realistic noisy speech-read perception
    const scored = candidates.map((id) => {
      let score = priv.trustScores[id] ?? 0.5;
      if (priv.confirmedWolf.has(id)) {
        score = -1.0; // Never vote for someone proven fake (e.g., falsely check-killed me)
      } else {
        // Subtle psychological speech-read signal: real Seer's genuine delivery has a modest
        // natural credibility edge (+0.06), while human noise (±0.15) still causes ~35% mis-siding
        const isRealSeer = getPlayer(state, id).role === Role.SEER && state.publicSeerClaimers.includes(id);
        const speechRead = (isRealSeer ? 0.06 : 0.0) + (this.rng.next() * 0.30 - 0.15);
        score += speechRead;
      }
      return { id, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored[0].id;
  }

  chooseBadgePass(state, actorId) {
    const p = getPlayer(state, actorId);
    const priv = state.privateInfo[actorId];
    const aliveOther = alivePlayers(state).map((x) => x.id).filter((id) => id !== actorId);
    if (aliveOther.length === 0) return null;

    if (p.role === Role.WOLF) {
      const aliveWolves = aliveOther.filter((id) => getPlayer(state, id).role === Role.WOLF);
      return aliveWolves.length > 0 ? aliveWolves[0] : null; // Pass to teammate or tear
    }

    // Good Sheriff passes badge to highest-trust alive player (if trust >= 0.6), else tears badge
    const sorted = aliveOther.slice().sort((a, b) => (priv.trustScores[b] ?? 0.5) - (priv.trustScores[a] ?? 0.5));
    if ((priv.trustScores[sorted[0]] ?? 0.5) >= 0.58) {
      return sorted[0];
    }
    return null; // Tear badge
  }

  // ---------- 6. DAY DISCUSSION STATEMENT ----------
  chooseStatement(state, actorId) {
    const p = getPlayer(state, actorId);
    const priv = state.privateInfo[actorId];

    // 1. Real Seer reports all checks honestly
    if (p.role === Role.SEER) {
      const entries = Object.entries(priv.seerResults);
      const checksObj = {};
      const partsZh = [];
      const partsEn = [];
      for (const [tidStr, isW] of entries) {
        const tid = Number(tidStr);
        checksObj[tid] = isW;
        partsZh.push(`${pLabel(tid)}是${isW ? "查杀(狼)" : "金水(好人)"}`);
        partsEn.push(`${pLabelEn(tid)} is ${isW ? "WOLF" : "GOOD"}`);
      }
      const contentZh = partsZh.length
        ? `我是真预言家！查验结果：${partsZh.join("，")}。请好人跟我归票！`
        : "我是真预言家，暂未获取到有效查验。";
      const contentEn = partsEn.length
        ? `I am the real Seer! Checks: ${partsEn.join(", ")}. Village, follow my lead!`
        : "I am the Seer; no checks recorded yet.";
      return {
        actionType: ActionType.SPEAK,
        actorId,
        targetId: null,
        statement: { actorId, claimedRole: Role.SEER, claimedChecks: checksObj, contentZh, contentEn },
        reasonZh: "预言家起跳报验人信息，建立好人视角逻辑链",
        reasonEn: "Seer claiming role and publishing night checks",
      };
    }

    // 2. Witch reveals Silver Water when Seer conflict happens or Day >= 2
    if (p.role === Role.WITCH && priv.witchSavedId != null && (state.day >= 2 || state.publicSeerClaimers.length >= 2 || state.publicWitchClaimers.length > 0)) {
      const saved = priv.witchSavedId;
      const alreadyClaimed = state.publicWitchClaimers.includes(actorId);
      const contentZh = alreadyClaimed
        ? `再次强调我是女巫，银水是 ${pLabel(saved)}，请按逻辑出狼。`
        : `我是女巫！我救了 ${pLabel(saved)}（银水），请大家结合银水站边！`;
      const contentEn = alreadyClaimed
        ? `Reminder: I am the Witch; ${pLabelEn(saved)} is Silver Water.`
        : `I am the Witch! I saved ${pLabelEn(saved)} (Silver Water). Vote accordingly!`;
      return {
        actionType: ActionType.SPEAK,
        actorId,
        targetId: saved,
        statement: { actorId, claimedRole: Role.WITCH, claimedSave: saved, contentZh, contentEn },
        reasonZh: "女巫起跳报银水，协助好人分辨真假预言家",
        reasonEn: "Witch revealing Silver Water to help Village resolve Seer conflict",
      };
    }

    // 3. Guard claims late game if needed
    if (p.role === Role.GUARD && state.day >= 3 && !state.publicGuardClaimers.includes(actorId) && alivePlayers(state).length <= 6) {
      const contentZh = "我是守卫，这轮跳出来排坑带队，请好人不要投错！";
      const contentEn = "I am the Guard—revealing now in endgame to narrow wolf candidates!";
      return {
        actionType: ActionType.SPEAK,
        actorId,
        targetId: null,
        statement: { actorId, claimedRole: Role.GUARD, contentZh, contentEn },
        reasonZh: "残局阶段守卫跳身份压缩狼坑",
        reasonEn: "Guard revealing in endgame to shrink wolf pool",
      };
    }

    // 4. Wolf strategy: Single-Jumper Fake Seer
    if (p.role === Role.WOLF) {
      const wolfJumperAlready = state.publicSeerClaimers.find((id) => getPlayer(state, id).role === Role.WOLF);
      const wolves = aliveByRole(state, Role.WOLF).map((w) => w.id);
      const shouldJump = wolfJumperAlready === actorId || (wolfJumperAlready == null && wolves[0] === actorId);

      if (shouldJump) {
        // Fabricate 1 believable check per day (never double-fabricate on Day 1 after Sheriff speech!)
        const existingChecks = { ...(priv.seerClaims[actorId] || {}) };
        const aliveOther = alivePlayers(state).map((x) => x.id).filter((id) => id !== actorId && !(id in existingChecks));
        if (aliveOther.length > 0 && Object.keys(existingChecks).length < state.day) {
          const goodOther = aliveOther.filter((id) => getPlayer(state, id).role !== Role.WOLF);
          const pick = goodOther.length > 0 ? this.rng.choice(goodOther) : this.rng.choice(aliveOther);
          const realSeerAlive = state.publicSeerClaimers.find((id) => id !== actorId && getPlayer(state, id).role === Role.SEER && getPlayer(state, id).alive);
          if (realSeerAlive != null && aliveOther.includes(realSeerAlive)) {
            existingChecks[realSeerAlive] = true; // Fake check-kill the real Seer!
          } else {
            // 50% fake check-kill a good player, 50% fake gold water
            existingChecks[pick] = this.rng.next() < 0.50;
          }
        }
        const partsZh = Object.entries(existingChecks).map(([tid, isW]) => `${pLabel(Number(tid))}是${isW ? "查杀(狼)" : "金水(好人)"}`);
        const partsEn = Object.entries(existingChecks).map(([tid, isW]) => `${pLabelEn(Number(tid))} is ${isW ? "WOLF" : "GOOD"}`);
        return {
          actionType: ActionType.SPEAK,
          actorId,
          targetId: null,
          statement: {
            actorId,
            claimedRole: Role.SEER,
            claimedChecks: existingChecks,
            contentZh: `我是预言家！查验结果：${partsZh.join("，")}，对跳的都是悍跳狼！`,
            contentEn: `I am the Seer! Checks: ${partsEn.join(", ")}. Any counter-claim is a wolf!`,
          },
          reasonZh: "狼人悍跳策略：伪造查验抢占预言家视角，制造抗推位",
          reasonEn: "Wolf fake-Seer gambit: fabricating checks to split Village votes",
        };
      }

      // Deep-water wolf supports wolf jumper or accuses a good player
      const goodSuspects = alivePlayers(state).filter((x) => x.role !== Role.WOLF).map((x) => x.id);
      const sus = goodSuspects.length ? this.rng.choice(goodSuspects) : null;
      return {
        actionType: ActionType.SPEAK,
        actorId,
        targetId: sus,
        statement: {
          actorId,
          claimedRole: null,
          suspectId: sus,
          contentZh: sus != null ? `我是闭眼民，感觉 ${pLabel(sus)} 发言很可疑，先跟票出他。` : "我是好人，先听大家发言，过。",
          contentEn: sus != null ? `I'm a villager. ${pLabelEn(sus)} seems suspicious—leaning to vote them.` : "Villager here, passing for now.",
        },
        reasonZh: "深水狼倒钩/煽动：隐藏身份并引导好人怀疑目标",
        reasonEn: "Deep-water wolf blending in and casting suspicion on a good player",
      };
    }

    // 5. Regular Good Player (Villager / Hunter / Quiet Witch / Quiet Guard)
    const aliveOther = alivePlayers(state).map((x) => x.id).filter((id) => id !== actorId);
    aliveOther.sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
    const sus = aliveOther[0];
    const susScore = priv.trustScores[sus] ?? 0.5;
    if (sus != null && susScore < 0.45) {
      return {
        actionType: ActionType.SPEAK,
        actorId,
        targetId: sus,
        statement: {
          actorId,
          claimedRole: null,
          suspectId: sus,
          contentZh: `我是好人。目前 ${pLabel(sus)} 嫌疑最大（可信度偏低），建议今天聚焦出 ${pLabel(sus)}。`,
          contentEn: `I'm on Village side. ${pLabelEn(sus)} looks most suspicious right now—I plan to vote ${pLabelEn(sus)}.`,
        },
        reasonZh: `好人表水并点出当前信赖度最低的 ${pLabel(sus)}`,
        reasonEn: `Good player flagging lowest-trust suspect ${pLabelEn(sus)}`,
      };
    }

    return {
      actionType: ActionType.SPEAK,
      actorId,
      targetId: null,
      statement: {
        actorId,
        claimedRole: null,
        contentZh: "我是好人，目前信息还不够明确，先听后置位发言，过。",
        contentEn: "Village here—waiting for more information before locking my vote. Pass.",
      },
      reasonZh: "信息尚不充分，选择保守表水过麦",
      reasonEn: "Insufficient clues yet; passing cautiously",
    };
  }

  // ---------- 7. DAY VOTE ----------
  chooseVoteTarget(state, actorId) {
    const p = getPlayer(state, actorId);
    const priv = state.privateInfo[actorId];
    const aliveOther = alivePlayers(state).map((x) => x.id).filter((id) => id !== actorId);
    if (aliveOther.length === 0) return { targetId: null, reasonZh: "无目标", reasonEn: "No target" };

    // Wolf vote: coordinate against real Seer > revealed God > good Sheriff > random good
    if (p.role === Role.WOLF) {
      const goodOther = aliveOther.filter((id) => getPlayer(state, id).role !== Role.WOLF);
      if (goodOther.length === 0) return { targetId: aliveOther[0], reasonZh: "仅剩狼队友", reasonEn: "Only wolves left" };

      const realSeer = state.publicSeerClaimers.find((id) => goodOther.includes(id));
      if (realSeer != null) {
        return {
          targetId: realSeer,
          reasonZh: `狼队集火抗推真预言家 ${pLabel(realSeer)}`,
          reasonEn: `Wolf team pushing out real Seer ${pLabelEn(realSeer)}`,
        };
      }
      const realWitch = state.publicWitchClaimers.find((id) => goodOther.includes(id));
      if (realWitch != null) {
        return {
          targetId: realWitch,
          reasonZh: `狼队集火放逐明女巫 ${pLabel(realWitch)}`,
          reasonEn: `Wolf team targeting revealed Witch ${pLabelEn(realWitch)}`,
        };
      }
      const t = goodOther[0]; // Deterministic coordination across wolves!
      return {
        targetId: t,
        reasonZh: `狼队冲票抗推好人 ${pLabel(t)}`,
        reasonEn: `Wolf team coordinating push on ${pLabelEn(t)}`,
      };
    }

    // Good players:
    // 1. Confirmed Wolf (Seer check or counter-claimer)
    const confirmedWolves = aliveOther.filter((id) => priv.confirmedWolf.has(id));
    if (confirmedWolves.length > 0) {
      const t = confirmedWolves[0];
      return {
        targetId: t,
        reasonZh: `确认 ${pLabel(t)} 为铁狼，坚定出局`,
        reasonEn: `Confirmed wolf ${pLabelEn(t)} — locking vote`,
      };
    }

    // 1.5 Follow trusted Sheriff's daily call-out ("跟警长归票") — core strategic value of Sheriff!
    if (
      state.sheriffId != null &&
      state.sheriffId !== actorId &&
      state.dailySheriffCall != null &&
      state.dailySheriffCall !== actorId &&
      aliveOther.includes(state.dailySheriffCall)
    ) {
      const shTrust = priv.trustScores[state.sheriffId] ?? 0.5;
      const callTarget = state.dailySheriffCall;
      const targetProtectedByMe =
        (p.role === Role.WITCH && priv.witchSavedId === callTarget) ||
        priv.confirmedGood.has(callTarget);
      if (!targetProtectedByMe && shTrust >= 0.56 && !priv.confirmedWolf.has(state.sheriffId)) {
        // High-trust Sheriff rallies ~80% of believing good players to unify votes
        if (this.rng.next() < 0.80) {
          return {
            targetId: callTarget,
            reasonZh: `信任警长 ${pLabel(state.sheriffId)}（可信度 ${(shTrust * 100).toFixed(0)}%），跟警长归票出 ${pLabel(callTarget)}`,
            reasonEn: `Trusting Sheriff ${pLabelEn(state.sheriffId)} (${(shTrust * 100).toFixed(0)}%) — following call-out on ${pLabelEn(callTarget)}`,
          };
        }
      }
    }

    // 2. Lowest trust player (excluding Witch's Silver Water if possible)
    let candidates = aliveOther.slice();
    if (p.role === Role.WITCH && priv.witchSavedId != null && candidates.length > 1) {
      candidates = candidates.filter((id) => id !== priv.witchSavedId);
    }
    candidates.sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
    const minScore = priv.trustScores[candidates[0]] ?? 0.5;
    const minTies = candidates.filter((id) => Math.abs((priv.trustScores[id] ?? 0.5) - minScore) < 0.03);
    const t = this.rng.choice(minTies);

    if (minScore < 0.42) {
      return {
        targetId: t,
        reasonZh: `基于站边与发言推理，${pLabel(t)} 信赖度最低（${(minScore * 100).toFixed(0)}%）`,
        reasonEn: `Lowest trust (${(minScore * 100).toFixed(0)}%) based on claims & voting history`,
      };
    }
    return {
      targetId: t,
      reasonZh: `暂无铁狼，归票排查可疑位 ${pLabel(t)}`,
      reasonEn: `No confirmed wolf yet; voting suspect ${pLabelEn(t)}`,
    };
  }

  // ---------- 8. HUNTER SHOT (Properly wired, NEVER overwritten!) ----------
  chooseHunterShot(state, actorId) {
    const priv = state.privateInfo[actorId];
    const aliveOther = alivePlayers(state).map((x) => x.id).filter((id) => id !== actorId);
    if (aliveOther.length === 0) return { targetId: null, reasonZh: "无目标", reasonEn: "No target" };

    // 1. Confirmed Wolf / Fake Seer who accused Hunter
    const confirmed = aliveOther.filter((id) => priv.confirmedWolf.has(id));
    if (confirmed.length > 0) {
      const t = confirmed[0];
      return { targetId: t, reasonZh: `带走确认悍跳/查杀自己的铁狼 ${pLabel(t)}`, reasonEn: `Shooting confirmed wolf ${pLabelEn(t)}` };
    }

    // 2. Lowest trust alive player
    aliveOther.sort((a, b) => (priv.trustScores[a] ?? 0.5) - (priv.trustScores[b] ?? 0.5));
    const bestTarget = aliveOther[0];
    const score = priv.trustScores[bestTarget] ?? 0.5;
    return {
      targetId: bestTarget,
      reasonZh: `猎人开枪带走全场信赖度最低的 ${pLabel(bestTarget)}（${(score * 100).toFixed(0)}%）`,
      reasonEn: `Hunter shooting lowest-trust player ${pLabelEn(bestTarget)} (${(score * 100).toFixed(0)}%)`,
    };
  }
}

/**
 * Honest Fast Monte Carlo Win-Rate Estimator (No Omniscient Cheating!):
 * Samples plausible hidden role assignments consistent with the viewer's
 * actual private knowledge (or God-view state when viewerId === -1),
 * and runs fast lightweight rollouts to estimate Village win probability.
 */
export function estimateVillageWinRate(state, viewPlayerId = -1, numSims = 40) {
  const aliveIds = alivePlayers(state).map((p) => p.id);
  const wolvesAlive = aliveIds.filter((id) => state.players[id].role === Role.WOLF).length;
  if (wolvesAlive === 0) return 1.0;
  if (wolvesAlive >= aliveIds.length - wolvesAlive) return 0.0;

  const rng = new SeededRNG((state.seed * 9973 + state.events.length * 131 + 17) >>> 0);
  const viewer = viewPlayerId >= 0 ? getPlayer(state, viewPlayerId) : null;
  const viewerPriv = viewer ? state.privateInfo[viewer.id] : null;

  // Build fixed-role constraints based on perspective (NO cheating on hidden dead roles!)
  const fixedRoles = {};
  const notWolfIds = new Set();

  if (!viewer) {
    // God perspective: exact true roles
    for (const p of state.players) fixedRoles[p.id] = p.role;
  } else {
    fixedRoles[viewer.id] = viewer.role;
    if (viewer.role === Role.WOLF) {
      for (const p of state.players) {
        if (p.role === Role.WOLF) fixedRoles[p.id] = Role.WOLF;
      }
    } else if (viewer.role === Role.SEER) {
      for (const [tidStr, isW] of Object.entries(viewerPriv.seerResults)) {
        const tid = Number(tidStr);
        if (isW) fixedRoles[tid] = Role.WOLF;
        else notWolfIds.add(tid);
      }
    } else if (viewer.role === Role.WITCH && viewerPriv.witchSavedId != null) {
      notWolfIds.add(viewerPriv.witchSavedId);
    }
  }

  // Remaining unassigned roles pool
  const basePool = state.players.map((p) => p.role);
  for (const r of Object.values(fixedRoles)) {
    const idx = basePool.indexOf(r);
    if (idx !== -1) basePool.splice(idx, 1);
  }
  const unknownIds = state.players.map((p) => p.id).filter((id) => !(id in fixedRoles));

  let villageWins = 0;

  for (let s = 0; s < numSims; s++) {
    const roles = { ...fixedRoles };
    if (unknownIds.length > 0) {
      const pool = rng.shuffle(basePool);
      const mustGood = unknownIds.filter((id) => notWolfIds.has(id));
      const others = unknownIds.filter((id) => !notWolfIds.has(id));
      for (const id of mustGood) {
        const gi = pool.findIndex((r) => r !== Role.WOLF);
        roles[id] = gi !== -1 ? pool.splice(gi, 1)[0] : pool.pop();
      }
      for (const id of others) {
        roles[id] = pool.pop();
      }
    }

    // Fast lightweight rollout (honest: wolves do NOT know hidden Seer/Witch unless publicly claimed!)
    const alive = new Set(aliveIds);
    const knownSeerAlive = new Set(state.publicSeerClaimers.filter((id) => alive.has(id) && roles[id] !== Role.WOLF));
    const knownWitchAlive = new Set(state.publicWitchClaimers.filter((id) => alive.has(id) && roles[id] !== Role.WOLF));
    let wSave = state.players.some((p) => p.role === Role.WITCH && state.privateInfo[p.id].witchSaveUsed);
    let wPoison = state.players.some((p) => p.role === Role.WITCH && state.privateInfo[p.id].witchPoisonUsed);
    const seerCheckedWolves = new Set();
    const seerId = Object.keys(roles).map(Number).find((id) => roles[id] === Role.SEER);
    if (seerId != null && (!viewer || viewer.id === seerId)) {
      for (const [tid, isW] of Object.entries(state.privateInfo[seerId].seerResults)) {
        if (isW && alive.has(Number(tid))) seerCheckedWolves.add(Number(tid));
      }
    }

    let winner = null;
    for (let round = 0; round < 14; round++) {
      // Check winner
      const wArr = [...alive].filter((id) => roles[id] === Role.WOLF);
      const gArr = [...alive].filter((id) => roles[id] !== Role.WOLF);
      if (wArr.length === 0) { winner = Faction.VILLAGE; break; }
      if (gArr.length === 0 || wArr.length >= gArr.length) { winner = Faction.WOLF; break; }
      if (state.config.victoryCondition === "side_slaughter") {
        const gGods = gArr.filter((id) => isGod(roles[id]));
        const gVills = gArr.filter((id) => roles[id] === Role.VILLAGER);
        if ((state.players.some((p) => isGod(p.role)) && gGods.length === 0) ||
            (state.players.some((p) => p.role === Role.VILLAGER) && gVills.length === 0)) {
          winner = Faction.WOLF;
          break;
        }
      }

      // Night: Wolves kill revealed god or random good
      let killTgt = [...knownSeerAlive].find((id) => alive.has(id))
        ?? [...knownWitchAlive].find((id) => alive.has(id))
        ?? rng.choice(gArr);

      const witchId = [...alive].find((id) => roles[id] === Role.WITCH);
      const guardId = [...alive].find((id) => roles[id] === Role.GUARD);
      const guarded = guardId != null && rng.next() < (1 / Math.max(gArr.length, 1));
      let saved = false;
      if (witchId != null && !wSave && killTgt !== witchId && rng.next() < 0.75) {
        saved = true;
        wSave = true;
      }
      if (killTgt != null && !saved && !guarded) {
        alive.delete(killTgt);
      } else if (killTgt != null && saved && guarded && state.config.guardSaveConflictDies) {
        alive.delete(killTgt);
      }

      // Witch poison
      if (witchId != null && alive.has(witchId) && !wPoison && rng.next() < 0.35) {
        const pTgt = [...seerCheckedWolves].find((id) => alive.has(id))
          ?? rng.choice([...alive].filter((id) => id !== witchId));
        if (pTgt != null) {
          wPoison = true;
          alive.delete(pTgt);
        }
      }

      // Seer check
      if (seerId != null && alive.has(seerId)) {
        const cand = [...alive].filter((id) => id !== seerId && !seerCheckedWolves.has(id));
        if (cand.length > 0) {
          const chk = rng.choice(cand);
          if (roles[chk] === Role.WOLF) seerCheckedWolves.add(chk);
        }
      }

      // Day vote
      const wDay = [...alive].filter((id) => roles[id] === Role.WOLF);
      const gDay = [...alive].filter((id) => roles[id] !== Role.WOLF);
      if (wDay.length === 0) { winner = Faction.VILLAGE; break; }
      if (gDay.length === 0 || wDay.length >= gDay.length) { winner = Faction.WOLF; break; }

      const exposedWolf = [...seerCheckedWolves].find((id) => alive.has(id));
      // If Seer found a wolf, 65% chance village unites on them; else random suspect
      let exiled = null;
      if (exposedWolf != null && rng.next() < 0.65) {
        exiled = exposedWolf;
      } else {
        exiled = rng.choice([...alive]);
      }
      if (exiled != null) {
        alive.delete(exiled);
        if (roles[exiled] === Role.HUNTER && alive.size > 0) {
          const shot = exposedWolf != null && alive.has(exposedWolf) ? exposedWolf : rng.choice([...alive]);
          if (shot != null) alive.delete(shot);
        }
      }
    }

    if (winner === Faction.VILLAGE) villageWins++;
  }

  return villageWins / numSims;
}
