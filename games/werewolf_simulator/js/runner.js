// ============================================================================
// runner.js — Orchestrates ALL 3 Modes:
//   1. Watch & Replay (full AI-vs-AI simulation with win-rate curve + trust matrix)
//   2. Interactive Play Mode (step-by-step state machine pausing whenever Human acts!)
//   3. Batch Monte Carlo Lab (100 / 300 / 1000 games statistical benchmark)
// ============================================================================

import { Role, Faction, Phase, ActionType } from "./models.js";
import {
  createGameState,
  alivePlayers,
  aliveByRole,
  getPlayer,
  checkWinner,
  killPlayer,
  addPublicTag,
  recordEvent,
  resolveNightDeaths,
  canHunterShoot,
} from "./engine.js";
import {
  updateBeliefsOnStatement,
  updateBeliefsOnVote,
  updateBeliefsOnSheriffVote,
  updateBeliefsOnBadgePass,
} from "./beliefs.js";
import { StrategyAI, estimateVillageWinRate } from "./ai.js";

function pZh(id) { return `${id + 1}号`; }
function pEn(id) { return `P${id + 1}`; }

/**
 * Step-capable Werewolf Game Controller powering Watch, Play, and Batch modes.
 */
export class GameRunner {
  constructor(state, options = {}) {
    this.state = state;
    this.ai = new StrategyAI(state.rng);
    this.fastMode = Boolean(options.fastMode); // true in Batch Lab (skips win-rate MC & trust snapshots)
    this.winRateSims = options.winRateSims ?? 36;

    // Interactive Play Mode state
    this.pendingHumanPrompt = null;
    this.discussQueue = [];
    this.sheriffSpeechQueue = [];
    this.voteBuffer = {};
    this.voteReasonBuffer = {};
    this.sheriffVoteBuffer = {};
    this.nightDeathQueue = [];
    this.humanId = state.players.find((p) => p.isHuman)?.id ?? null;

    // Initial event
    if (state.events.length === 0 && !this.fastMode) {
      recordEvent(state, {
        type: "GAME_START",
        phase: state.phase,
        descZh: `对局开始（${state.config.playerCount}人局，种子 #${state.seed}）`,
        descEn: `Game started (${state.config.playerCount}P, Seed #${state.seed})`,
        visibility: "PUBLIC",
        winRateVillage: estimateVillageWinRate(state, -1, this.winRateSims),
      });
    }
  }

  _estimateWR(actorId = -1) {
    if (this.fastMode) return null;
    return estimateVillageWinRate(this.state, -1, this.winRateSims);
  }

  _checkAndFinish() {
    if (this.state.phase === Phase.GAME_OVER) return true;
    const res = checkWinner(this.state);
    if (res) {
      this.state.winner = res.winner;
      this.state.winReason = res.reason;
      this.state.phase = Phase.GAME_OVER;
      if (!this.fastMode) {
        const reasonMapZh = {
          ALL_WOLVES_DEAD: "所有狼人出局，好人阵营获胜！",
          ALL_GODS_DEAD: "神职全部阵亡（屠神），狼人阵营获胜！",
          ALL_VILLAGERS_DEAD: "村民全部阵亡（屠民），狼人阵营获胜！",
          ALL_GOOD_DEAD: "好人全部阵亡（屠城），狼人阵营获胜！",
          WOLVES_MAJORITY: "狼人数量已不低于好人（控场），狼人阵营获胜！",
        };
        const reasonMapEn = {
          ALL_WOLVES_DEAD: "All Werewolves eliminated — Village wins!",
          ALL_GODS_DEAD: "All Gods eliminated (Side Slaughter) — Werewolves win!",
          ALL_VILLAGERS_DEAD: "All Villagers eliminated (Side Slaughter) — Werewolves win!",
          ALL_GOOD_DEAD: "All Good players eliminated — Werewolves win!",
          WOLVES_MAJORITY: "Werewolves reached parity — Werewolves win!",
        };
        recordEvent(this.state, {
          type: "GAME_OVER",
          phase: Phase.GAME_OVER,
          descZh: `游戏结束：${reasonMapZh[res.reason] || res.winner}`,
          descEn: `Game Over: ${reasonMapEn[res.reason] || res.winner}`,
          visibility: "PUBLIC",
          winRateVillage: res.winner === Faction.VILLAGE ? 1.0 : 0.0,
        });
      }
      return true;
    }
    return false;
  }

  /**
   * Run full game automatically (Watch mode or Batch mode).
   */
  runToEnd() {
    let guard = 0;
    while (this.state.phase !== Phase.GAME_OVER && guard < 400) {
      guard++;
      this.advance(null);
      if (this.pendingHumanPrompt) {
        // Auto-resolve if called in non-interactive mode
        this.advance(this.pendingHumanPrompt.defaultDecision);
      }
    }
    return this.state;
  }

  /**
   * Advance the state machine until either GAME_OVER or a Human decision is required.
   * Pass `humanDecision` when resuming from `pendingHumanPrompt`.
   */
  advance(humanDecision = null) {
    const s = this.state;
    let safety = 0;

    while (s.phase !== Phase.GAME_OVER && safety < 200) {
      safety++;

      // Handle pending Hunter shot first
      if (s.pendingHunterId != null) {
        const hid = s.pendingHunterId;
        const hp = getPlayer(s, hid);
        if (hp.isHuman && humanDecision == null) {
          const rec = this.ai.chooseHunterShot(s, hid);
          this.pendingHumanPrompt = {
            kind: "HUNTER_SHOT",
            actorId: hid,
            titleZh: "🔫 猎人技能发动！选择你要带走的目标",
            titleEn: "🔫 Hunter Shot! Choose a player to eliminate",
            options: alivePlayers(s).map((p) => p.id),
            allowPass: true,
            recommendation: rec,
            defaultDecision: { targetId: rec.targetId },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }
        const rec = this.ai.chooseHunterShot(s, hid);
        const shotTarget = hp.isHuman && humanDecision ? humanDecision.targetId : rec.targetId;
        this.pendingHumanPrompt = null;
        humanDecision = null;
        s.pendingHunterId = null;

        if (shotTarget != null) {
          killPlayer(s, shotTarget, "HUNTER");
          if (!this.fastMode) {
            recordEvent(s, {
              type: "HUNTER_SHOT",
              phase: Phase.HUNTER_SHOT,
              actorId: hid,
              targetId: shotTarget,
              descZh: `猎人 ${pZh(hid)} 发动技能开枪带走了 ${pZh(shotTarget)}`,
              descEn: `Hunter ${pEn(hid)} shot and eliminated ${pEn(shotTarget)}`,
              visibility: "PUBLIC",
              recommendation: { actionType: ActionType.SHOOT, targetId: shotTarget, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
              winRateVillage: this._estimateWR(),
            });
          }
          if (s.sheriffId === shotTarget) {
            s.pendingBadgeHolderId = shotTarget;
          }
        } else if (!this.fastMode) {
          recordEvent(s, {
            type: "HUNTER_SHOT",
            phase: Phase.HUNTER_SHOT,
            actorId: hid,
            descZh: `猎人 ${pZh(hid)} 选择压枪不发动技能`,
            descEn: `Hunter ${pEn(hid)} chose not to shoot`,
            visibility: "PUBLIC",
          });
        }
        if (this._checkAndFinish()) return { waiting: false, finished: true };
        continue;
      }

      // Handle pending Sheriff Badge transfer / tear
      if (s.pendingBadgeHolderId != null) {
        const sid = s.pendingBadgeHolderId;
        const sp = getPlayer(s, sid);
        if (sp.isHuman && humanDecision == null) {
          const recTarget = this.ai.chooseBadgePass(s, sid);
          this.pendingHumanPrompt = {
            kind: "BADGE_PASS",
            actorId: sid,
            titleZh: "🏅 你是警长，请选择移交警徽对象（或撕毁警徽）",
            titleEn: "🏅 You were Sheriff — pass the badge or tear it up",
            options: alivePlayers(s).map((p) => p.id),
            allowPass: true,
            recommendation: {
              targetId: recTarget,
              reasonZh: recTarget != null ? `推荐移交给高信赖度玩家 ${pZh(recTarget)}` : "局势不明，建议撕毁警徽",
              reasonEn: recTarget != null ? `Pass to high-trust ${pEn(recTarget)}` : "Unclear board — tear the badge",
            },
            defaultDecision: { targetId: recTarget },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }
        const recTarget = this.ai.chooseBadgePass(s, sid);
        const newSheriff = sp.isHuman && humanDecision ? humanDecision.targetId : recTarget;
        this.pendingHumanPrompt = null;
        humanDecision = null;
        s.pendingBadgeHolderId = null;
        s.sheriffId = newSheriff;

        updateBeliefsOnBadgePass(s, sid, newSheriff);
        if (!this.fastMode) {
          recordEvent(s, {
            type: "SHERIFF_BADGE",
            phase: Phase.SHERIFF_BADGE,
            actorId: sid,
            targetId: newSheriff,
            descZh: newSheriff != null
              ? `警长 ${pZh(sid)} 将警徽移交给 ${pZh(newSheriff)}`
              : `警长 ${pZh(sid)} 选择撕毁警徽（本局无警长）`,
            descEn: newSheriff != null
              ? `Sheriff ${pEn(sid)} passed the badge to ${pEn(newSheriff)}`
              : `Sheriff ${pEn(sid)} tore up the badge`,
            visibility: "PUBLIC",
          });
        }
        continue;
      }

      // === PHASE 1: NIGHT GUARD ===
      if (s.phase === Phase.NIGHT_GUARD) {
        const guards = aliveByRole(s, Role.GUARD);
        if (guards.length === 0) {
          s.phase = Phase.NIGHT_WOLF;
          continue;
        }
        const g = guards[0];
        const priv = s.privateInfo[g.id];
        if (g.isHuman && humanDecision == null) {
          const rec = this.ai.chooseGuardTarget(s, g.id);
          const opts = alivePlayers(s).map((p) => p.id).filter((id) => id !== priv.guardLastTarget);
          this.pendingHumanPrompt = {
            kind: "GUARD",
            actorId: g.id,
            titleZh: `🛡️ 第 ${s.day} 夜 · 守卫行动：选择今晚守护的玩家（不可连守同一人）`,
            titleEn: `🛡️ Night ${s.day} · Guard: Choose a player to protect (no repeat target)`,
            options: opts,
            allowPass: true,
            recommendation: rec,
            defaultDecision: { targetId: rec.targetId },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }
        const rec = this.ai.chooseGuardTarget(s, g.id);
        const tgt = g.isHuman && humanDecision ? humanDecision.targetId : rec.targetId;
        this.pendingHumanPrompt = null;
        humanDecision = null;

        s.nightGuardTarget = tgt;
        priv.guardLastTarget = tgt;
        if (!this.fastMode) {
          recordEvent(s, {
            type: "GUARD",
            phase: Phase.NIGHT_GUARD,
            actorId: g.id,
            targetId: tgt,
            descZh: tgt != null ? `守卫 ${pZh(g.id)} 选择守护 ${pZh(tgt)}` : `守卫 ${pZh(g.id)} 选择空守`,
            descEn: tgt != null ? `Guard ${pEn(g.id)} protected ${pEn(tgt)}` : `Guard ${pEn(g.id)} skipped protection`,
            visibility: "ACTOR",
            recommendation: { actionType: tgt != null ? ActionType.GUARD : ActionType.PASS, targetId: tgt, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
          });
        }
        s.phase = Phase.NIGHT_WOLF;
        continue;
      }

      // === PHASE 2: NIGHT WOLF ===
      if (s.phase === Phase.NIGHT_WOLF) {
        const wolves = aliveByRole(s, Role.WOLF);
        if (wolves.length === 0) {
          s.phase = Phase.NIGHT_SEER;
          continue;
        }
        const humanWolf = wolves.find((w) => w.isHuman);
        const actor = humanWolf || wolves[0];

        if (humanWolf && humanDecision == null) {
          const rec = this.ai.chooseWolfKill(s, actor.id);
          const opts = alivePlayers(s).filter((p) => p.role !== Role.WOLF).map((p) => p.id);
          this.pendingHumanPrompt = {
            kind: "WOLF_KILL",
            actorId: actor.id,
            titleZh: `🐺 第 ${s.day} 夜 · 狼人行动：选择今晚刀杀目标`,
            titleEn: `🐺 Night ${s.day} · Werewolves: Choose tonight's kill target`,
            options: opts,
            allowPass: false,
            recommendation: rec,
            defaultDecision: { targetId: rec.targetId },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }
        const rec = this.ai.chooseWolfKill(s, actor.id);
        const tgt = humanWolf && humanDecision ? humanDecision.targetId : rec.targetId;
        this.pendingHumanPrompt = null;
        humanDecision = null;

        s.nightWolfTarget = tgt;
        if (!this.fastMode) {
          recordEvent(s, {
            type: "WOLF_KILL",
            phase: Phase.NIGHT_WOLF,
            actorId: actor.id,
            targetId: tgt,
            descZh: `狼人阵营决定落刀 ${pZh(tgt)}`,
            descEn: `Werewolves targeted ${pEn(tgt)}`,
            visibility: "WOLF",
            recommendation: { actionType: ActionType.KILL, targetId: tgt, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
            winRateVillage: this._estimateWR(),
          });
        }
        s.phase = Phase.NIGHT_SEER;
        continue;
      }

      // === PHASE 3: NIGHT SEER ===
      if (s.phase === Phase.NIGHT_SEER) {
        const seers = aliveByRole(s, Role.SEER);
        if (seers.length === 0) {
          s.phase = Phase.NIGHT_WITCH;
          continue;
        }
        const seer = seers[0];
        const priv = s.privateInfo[seer.id];
        if (seer.isHuman && humanDecision == null) {
          const rec = this.ai.chooseSeerCheck(s, seer.id);
          const opts = alivePlayers(s).map((p) => p.id).filter((id) => id !== seer.id && !(id in priv.seerResults));
          if (opts.length > 0) {
            this.pendingHumanPrompt = {
              kind: "SEER_CHECK",
              actorId: seer.id,
              titleZh: `🔮 第 ${s.day} 夜 · 预言家行动：选择查验一名玩家身份`,
              titleEn: `🔮 Night ${s.day} · Seer: Choose a player to inspect`,
              options: opts,
              allowPass: false,
              recommendation: rec,
              defaultDecision: { targetId: rec.targetId },
            };
            return { waiting: true, prompt: this.pendingHumanPrompt };
          }
        }
        const rec = this.ai.chooseSeerCheck(s, seer.id);
        const tgt = seer.isHuman && humanDecision ? humanDecision.targetId : rec.targetId;
        this.pendingHumanPrompt = null;
        humanDecision = null;

        if (tgt != null) {
          const isW = getPlayer(s, tgt).role === Role.WOLF;
          priv.seerResults[tgt] = isW;
          if (isW) {
            priv.confirmedWolf.add(tgt);
            priv.trustScores[tgt] = 0.0;
          } else {
            priv.confirmedGood.add(tgt);
            priv.trustScores[tgt] = 1.0;
          }
          if (!this.fastMode) {
            recordEvent(s, {
              type: "SEER_CHECK",
              phase: Phase.NIGHT_SEER,
              actorId: seer.id,
              targetId: tgt,
              descZh: `预言家 ${pZh(seer.id)} 查验了 ${pZh(tgt)}，结果为【${isW ? "狼人" : "好人"}】`,
              descEn: `Seer ${pEn(seer.id)} inspected ${pEn(tgt)} → [${isW ? "WEREWOLF" : "GOOD"}]`,
              visibility: "ACTOR",
              recommendation: { actionType: ActionType.CHECK, targetId: tgt, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
            });
          }
        }
        s.phase = Phase.NIGHT_WITCH;
        continue;
      }

      // === PHASE 4: NIGHT WITCH (ALIVE ONLY — Bug Fixed!) ===
      if (s.phase === Phase.NIGHT_WITCH) {
        const witches = aliveByRole(s, Role.WITCH);
        if (witches.length > 0) {
          const witch = witches[0];
          const priv = s.privateInfo[witch.id];
          const victim = s.nightWolfTarget;
          const canSave = !priv.witchSaveUsed && victim != null && (victim !== witch.id || (s.day === 1 && s.config.witchSelfSaveNight1));
          const canPoison = !priv.witchPoisonUsed;

          if (witch.isHuman && (canSave || canPoison) && humanDecision == null) {
            const rec = this.ai.chooseWitchAction(s, witch.id);
            this.pendingHumanPrompt = {
              kind: "WITCH_ACTION",
              actorId: witch.id,
              victimId: canSave || !priv.witchSaveUsed ? victim : null,
              canSave,
              canPoison,
              poisonOptions: alivePlayers(s).map((p) => p.id).filter((id) => id !== witch.id),
              titleZh: `🧪 第 ${s.day} 夜 · 女巫行动${victim != null && !priv.witchSaveUsed ? `（今晚 ${pZh(victim)} 中刀）` : ""}`,
              titleEn: `🧪 Night ${s.day} · Witch${victim != null && !priv.witchSaveUsed ? ` (${pEn(victim)} was attacked)` : ""}`,
              recommendation: rec,
              defaultDecision: { actionType: rec.actionType, targetId: rec.targetId },
            };
            return { waiting: true, prompt: this.pendingHumanPrompt };
          }

          const rec = this.ai.chooseWitchAction(s, witch.id);
          const actType = witch.isHuman && humanDecision ? humanDecision.actionType : rec.actionType;
          const actTgt = witch.isHuman && humanDecision ? humanDecision.targetId : rec.targetId;
          this.pendingHumanPrompt = null;
          humanDecision = null;

          if (actType === ActionType.SAVE && canSave) {
            priv.witchSaveUsed = true;
            priv.witchSavedId = victim;
            priv.confirmedGood.add(victim);
            priv.trustScores[victim] = 0.95;
            s.nightWitchSaved = true;
            if (!this.fastMode) {
              recordEvent(s, {
                type: "WITCH_SAVE",
                phase: Phase.NIGHT_WITCH,
                actorId: witch.id,
                targetId: victim,
                descZh: `女巫 ${pZh(witch.id)} 使用解药救了 ${pZh(victim)}`,
                descEn: `Witch ${pEn(witch.id)} used antidote to save ${pEn(victim)}`,
                visibility: "ACTOR",
                recommendation: { actionType: ActionType.SAVE, targetId: victim, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
              });
            }
          } else if (actType === ActionType.POISON && canPoison && actTgt != null) {
            priv.witchPoisonUsed = true;
            priv.witchPoisonedId = actTgt;
            s.nightWitchPoisonTarget = actTgt;
            if (!this.fastMode) {
              recordEvent(s, {
                type: "WITCH_POISON",
                phase: Phase.NIGHT_WITCH,
                actorId: witch.id,
                targetId: actTgt,
                descZh: `女巫 ${pZh(witch.id)} 对 ${pZh(actTgt)} 使用了毒药`,
                descEn: `Witch ${pEn(witch.id)} poisoned ${pEn(actTgt)}`,
                visibility: "ACTOR",
                recommendation: { actionType: ActionType.POISON, targetId: actTgt, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
              });
            }
          } else if (!this.fastMode) {
            recordEvent(s, {
              type: "WITCH_PASS",
              phase: Phase.NIGHT_WITCH,
              actorId: witch.id,
              descZh: `女巫 ${pZh(witch.id)} 选择不使用药水`,
              descEn: `Witch ${pEn(witch.id)} chose not to use any potion`,
              visibility: "ACTOR",
              recommendation: { actionType: ActionType.PASS, targetId: null, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
            });
          }
        }

        // Resolve Night Deaths
        const deadObjs = resolveNightDeaths(s, !this.fastMode);
        for (const d of deadObjs) {
          if (canHunterShoot(s, d.id)) s.pendingHunterId = d.id;
          if (s.sheriffId === d.id) s.pendingBadgeHolderId = d.id;
        }
        if (this._checkAndFinish()) return { waiting: false, finished: true };

        // Next phase: Day 1 Sheriff Election (if enabled) or Day Discussion
        if (s.day === 1 && s.config.enableSheriff && !s.sheriffDone) {
          s.phase = Phase.DAY_SHERIFF;
        } else {
          s.phase = Phase.DAY_DISCUSS;
          this.discussQueue = alivePlayers(s).map((p) => p.id);
        }
        continue;
      }

      // === PHASE 5: DAY 1 SHERIFF ELECTION (上警 → 警上发言 → 退水 → 警下投票) ===
      if (s.phase === Phase.DAY_SHERIFF) {
        const alive = alivePlayers(s);
        // Step 5a: Decide initial candidates
        if (s.sheriffInitialCandidates.length === 0) {
          for (const p of alive) {
            if (p.isHuman) {
              if (humanDecision == null) {
                const recRun = this.ai.shouldRunForSheriff(s, p.id);
                this.pendingHumanPrompt = {
                  kind: "SHERIFF_RUN",
                  actorId: p.id,
                  titleZh: "🏅 警长竞选：是否上警竞选警徽（警长拥有 1.5 票与归票权）？",
                  titleEn: "🏅 Sheriff Election: Run for the Sheriff badge (1.5× vote & vote-call)?",
                  recommendation: {
                    run: recRun,
                    reasonZh: recRun ? "你的身份适合上警发言带队争取警徽" : "建议警下听发言投票，观察真假预言家对跳",
                    reasonEn: recRun ? "Your role benefits from speaking on stage for the badge" : "Stay off-stage to read Seer claims before voting",
                  },
                  defaultDecision: { run: recRun },
                };
                return { waiting: true, prompt: this.pendingHumanPrompt };
              }
              if (humanDecision.run) s.sheriffInitialCandidates.push(p.id);
              this.pendingHumanPrompt = null;
              humanDecision = null;
            } else if (this.ai.shouldRunForSheriff(s, p.id)) {
              s.sheriffInitialCandidates.push(p.id);
            }
          }
          // Guarantee at least 1 candidate if enabled
          if (s.sheriffInitialCandidates.length === 0 && alive.length > 0) {
            s.sheriffInitialCandidates.push(alive[0].id);
          }
          s.sheriffCandidates = s.sheriffInitialCandidates.slice();
          this.sheriffSpeechQueue = s.rng.shuffle(s.sheriffCandidates.slice());
        }

        // Step 5b: On-stage speeches (警上发言) before voting!
        if (!s.sheriffSpeechesDone) {
          if (this.sheriffSpeechQueue.length > 0) {
            const speakerId = this.sheriffSpeechQueue[0];
            const sp = getPlayer(s, speakerId);
            if (!sp.alive) {
              this.sheriffSpeechQueue.shift();
              continue;
            }
            if (sp.isHuman && humanDecision == null) {
              const rec = this.ai.chooseSheriffStatement(s, speakerId);
              this.pendingHumanPrompt = {
                kind: "SPEAK",
                actorId: speakerId,
                titleZh: `🏅 警上竞选发言 · 轮到你（${pZh(speakerId)}）发言`,
                titleEn: `🏅 Sheriff Campaign Speech · Your turn (${pEn(speakerId)})`,
                aliveOthers: alivePlayers(s).map((p) => p.id).filter((id) => id !== speakerId),
                recommendation: rec,
                defaultDecision: { statement: rec.statement },
              };
              return { waiting: true, prompt: this.pendingHumanPrompt };
            }

            this.sheriffSpeechQueue.shift();
            const rec = this.ai.chooseSheriffStatement(s, speakerId);
            const stmt = (sp.isHuman && humanDecision && humanDecision.statement) ? humanDecision.statement : rec.statement;
            this.pendingHumanPrompt = null;
            humanDecision = null;
            s.sheriffSpokeIds.push(speakerId);

            if (stmt.claimedRole === Role.SEER) {
              if (!s.publicSeerClaimers.includes(speakerId)) s.publicSeerClaimers.push(speakerId);
              for (const [tidStr, isW] of Object.entries(stmt.claimedChecks || {})) {
                const tid = Number(tidStr);
                addPublicTag(s, tid, isW ? `查杀(${speakerId + 1})` : `金水(${speakerId + 1})`);
              }
            }
            updateBeliefsOnStatement(s, stmt);

            if (!this.fastMode) {
              recordEvent(s, {
                type: "SPEAK",
                phase: Phase.DAY_SHERIFF,
                actorId: speakerId,
                targetId: stmt.suspectId ?? null,
                descZh: `🏅 警上发言：${pZh(speakerId)}${stmt.claimedRole ? `（跳${stmt.claimedRole}）` : "（表水诈身份）"}`,
                descEn: `🏅 Campaign Speech: ${pEn(speakerId)}${stmt.claimedRole ? ` (claimed ${stmt.claimedRole})` : ""}`,
                statement: stmt,
                visibility: "PUBLIC",
                recommendation: { actionType: ActionType.SPEAK, targetId: null, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
                winRateVillage: this._estimateWR(),
              });
            }
            continue;
          }

          // Step 5c: Non-Seer good candidates drop out ("退水") once Seer(s) have claimed
          const dropped = [];
          const remaining = [];
          for (const cid of s.sheriffCandidates) {
            if (this.ai.shouldDropOutOfSheriff(s, cid)) {
              dropped.push(cid);
            } else {
              remaining.push(cid);
            }
          }
          if (remaining.length > 0) {
            s.sheriffCandidates = remaining;
            if (!this.fastMode && dropped.length > 0) {
              recordEvent(s, {
                type: "INFO",
                phase: Phase.DAY_SHERIFF,
                descZh: `警上退水：${dropped.map(pZh).join("、")} 退水，最终警上候选人：${remaining.map(pZh).join("、")}`,
                descEn: `Stepped down: ${dropped.map(pEn).join(", ")}. Final candidates: ${remaining.map(pEn).join(", ")}`,
                visibility: "PUBLIC",
              });
            }
          }
          s.sheriffSpeechesDone = true;
        }

        // Step 5d: Off-stage voting (警下投票 — dropped-out players cannot vote!)
        const cands = s.sheriffCandidates;
        const voters = alive.filter((p) => !s.sheriffInitialCandidates.includes(p.id));
        const humanVoter = voters.find((p) => p.isHuman);

        if (cands.length === 1) {
          s.sheriffId = cands[0];
          s.sheriffDone = true;
          updateBeliefsOnSheriffVote(s, {}, s.sheriffId);
          if (!this.fastMode) {
            recordEvent(s, {
              type: "SHERIFF_ELECTED",
              phase: Phase.DAY_SHERIFF,
              targetId: s.sheriffId,
              descZh: `${pZh(s.sheriffId)} 成为唯一警上候选人，直接当选警长（1.5 票）`,
              descEn: `${pEn(s.sheriffId)} stood unopposed and became Sheriff (1.5× vote)`,
              visibility: "PUBLIC",
            });
          }
        } else {
          if (humanVoter && humanDecision == null) {
            const recTgt = this.ai.chooseSheriffVote(s, humanVoter.id, cands);
            this.pendingHumanPrompt = {
              kind: "SHERIFF_VOTE",
              actorId: humanVoter.id,
              titleZh: `🏅 警长投票：结合警上发言，在候选人中选出警长`,
              titleEn: `🏅 Sheriff Vote: Based on campaign speeches, elect a Sheriff`,
              options: cands,
              allowPass: false,
              recommendation: {
                targetId: recTgt,
                reasonZh: `推荐投给发言可信度较高的候选人 ${pZh(recTgt)}`,
                reasonEn: `Recommended candidate: ${pEn(recTgt)}`,
              },
              defaultDecision: { targetId: recTgt },
            };
            return { waiting: true, prompt: this.pendingHumanPrompt };
          }

          const voteMap = {};
          const tally = {};
          const votingPool = voters.length > 0 ? voters : alive;
          for (const v of votingPool) {
            const tgt = (v.isHuman && humanDecision) ? humanDecision.targetId : this.ai.chooseSheriffVote(s, v.id, cands);
            if (tgt != null) {
              voteMap[v.id] = tgt;
              tally[tgt] = (tally[tgt] || 0) + 1;
            }
          }
          this.pendingHumanPrompt = null;
          humanDecision = null;

          // Random tie-break instead of biasing toward lowest seat ID!
          const entries = Object.entries(tally);
          let winnerId = cands[0];
          if (entries.length > 0) {
            const maxV = Math.max(...entries.map((e) => e[1]));
            const topCands = entries.filter((e) => e[1] === maxV).map((e) => Number(e[0]));
            winnerId = topCands.length === 1 ? topCands[0] : s.rng.choice(topCands);
          }
          s.sheriffId = winnerId;
          s.sheriffVotes = voteMap;
          s.sheriffDone = true;
          updateBeliefsOnSheriffVote(s, voteMap, winnerId);
          if (!this.fastMode) {
            recordEvent(s, {
              type: "SHERIFF_ELECTED",
              phase: Phase.DAY_SHERIFF,
              targetId: winnerId,
              votes: voteMap,
              voteTally: tally,
              descZh: `警长竞选（最终候选：${cands.map(pZh).join("、")}）：${pZh(winnerId)} 当选警长！`,
              descEn: `Sheriff Election (finalists: ${cands.map(pEn).join(", ")}): ${pEn(winnerId)} elected Sheriff!`,
              visibility: "PUBLIC",
            });
          }
        }

        s.phase = Phase.DAY_DISCUSS;
        s.dailySheriffCall = null;
        this.discussQueue = alivePlayers(s).map((p) => p.id);
        continue;
      }

      // === PHASE 6: DAY DISCUSSION ===
      if (s.phase === Phase.DAY_DISCUSS) {
        if (this.discussQueue.length === 0) {
          // Sheriff sets final daily call-out ("归票位") after hearing all speeches!
          if (s.sheriffId != null && getPlayer(s, s.sheriffId)?.alive) {
            const callChoice = this.ai.chooseVoteTarget(s, s.sheriffId);
            s.dailySheriffCall = callChoice.targetId;
          } else {
            s.dailySheriffCall = null;
          }
          s.phase = Phase.DAY_VOTE;
          continue;
        }
        const speakerId = this.discussQueue[0];
        const sp = getPlayer(s, speakerId);
        if (!sp.alive) {
          this.discussQueue.shift();
          continue;
        }

        if (sp.isHuman && humanDecision == null) {
          const rec = this.ai.chooseStatement(s, speakerId);
          this.pendingHumanPrompt = {
            kind: "SPEAK",
            actorId: speakerId,
            titleZh: `🗣️ 第 ${s.day} 天白天 · 轮到你（${pZh(speakerId)}）发言`,
            titleEn: `🗣️ Day ${s.day} Discussion · Your turn to speak (${pEn(speakerId)})`,
            aliveOthers: alivePlayers(s).map((p) => p.id).filter((id) => id !== speakerId),
            recommendation: rec,
            defaultDecision: { statement: rec.statement },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }

        this.discussQueue.shift();
        const rec = this.ai.chooseStatement(s, speakerId);
        const stmt = (sp.isHuman && humanDecision && humanDecision.statement) ? humanDecision.statement : rec.statement;
        this.pendingHumanPrompt = null;
        humanDecision = null;

        // Track public role claims & tags
        if (stmt.claimedRole === Role.SEER) {
          if (!s.publicSeerClaimers.includes(speakerId)) s.publicSeerClaimers.push(speakerId);
          for (const [tidStr, isW] of Object.entries(stmt.claimedChecks || {})) {
            const tid = Number(tidStr);
            addPublicTag(s, tid, isW ? `查杀(${speakerId + 1})` : `金水(${speakerId + 1})`);
          }
        } else if (stmt.claimedRole === Role.WITCH) {
          if (!s.publicWitchClaimers.includes(speakerId)) s.publicWitchClaimers.push(speakerId);
          if (stmt.claimedSave != null) {
            addPublicTag(s, stmt.claimedSave, `银水(${speakerId + 1})`);
          }
        } else if (stmt.claimedRole === Role.GUARD) {
          if (!s.publicGuardClaimers.includes(speakerId)) s.publicGuardClaimers.push(speakerId);
        }

        // CRITICAL FIX: Wire belief updates into every statement!
        updateBeliefsOnStatement(s, stmt);

        if (!this.fastMode) {
          recordEvent(s, {
            type: "SPEAK",
            phase: Phase.DAY_DISCUSS,
            actorId: speakerId,
            targetId: stmt.suspectId ?? stmt.claimedSave ?? null,
            descZh: `${pZh(speakerId)} 发言${stmt.claimedRole ? `（跳${stmt.claimedRole}）` : ""}`,
            descEn: `${pEn(speakerId)} spoke${stmt.claimedRole ? ` (claimed ${stmt.claimedRole})` : ""}`,
            statement: stmt,
            visibility: "PUBLIC",
            recommendation: { actionType: ActionType.SPEAK, targetId: null, reasonZh: rec.reasonZh, reasonEn: rec.reasonEn },
            winRateVillage: this._estimateWR(),
          });
        }
        continue;
      }

      // === PHASE 7: DAY VOTE ===
      if (s.phase === Phase.DAY_VOTE) {
        const alive = alivePlayers(s);
        const humanAlive = alive.find((p) => p.isHuman);

        if (humanAlive && humanDecision == null) {
          const rec = this.ai.chooseVoteTarget(s, humanAlive.id);
          this.pendingHumanPrompt = {
            kind: "DAY_VOTE",
            actorId: humanAlive.id,
            titleZh: `🗳️ 第 ${s.day} 天放逐投票：选择你要投票放逐的玩家`,
            titleEn: `🗳️ Day ${s.day} Vote: Choose a player to exile`,
            options: alive.map((p) => p.id).filter((id) => id !== humanAlive.id),
            allowPass: true,
            recommendation: rec,
            defaultDecision: { targetId: rec.targetId },
          };
          return { waiting: true, prompt: this.pendingHumanPrompt };
        }

        const voteMap = {};
        const voteReasons = {};
        const tally = {};

        for (const p of alive) {
          let tgt, reasonZh, reasonEn;
          if (p.isHuman && humanDecision) {
            tgt = humanDecision.targetId;
            reasonZh = tgt != null ? `玩家手动投票放逐 ${pZh(tgt)}` : "玩家选择弃票";
            reasonEn = tgt != null ? `Human voted to exile ${pEn(tgt)}` : "Human abstained";
          } else {
            const v = this.ai.chooseVoteTarget(s, p.id);
            tgt = v.targetId;
            reasonZh = v.reasonZh;
            reasonEn = v.reasonEn;
          }
          if (tgt != null) {
            voteMap[p.id] = tgt;
            voteReasons[p.id] = { zh: reasonZh, en: reasonEn };
            const weight = s.sheriffId === p.id ? 1.5 : 1.0;
            tally[tgt] = (tally[tgt] || 0) + weight;
          }
        }
        this.pendingHumanPrompt = null;
        humanDecision = null;

        // Tally & tie check
        const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
        let exiledId = null;
        let descZh = "投票结果：无人投票";
        let descEn = "Vote result: No votes cast";
        if (sorted.length > 0) {
          const topId = Number(sorted[0][0]);
          const topVotes = sorted[0][1];
          const isTie = sorted.length > 1 && Math.abs(sorted[1][1] - topVotes) < 0.01;
          if (!isTie) {
            exiledId = topId;
            descZh = `第 ${s.day} 天投票结果：放逐 ${pZh(exiledId)}（${topVotes} 票）`;
            descEn = `Day ${s.day} Vote: ${pEn(exiledId)} exiled (${topVotes} votes)`;
          } else {
            descZh = `第 ${s.day} 天投票结果：平票（${topVotes} 票），无人被放逐`;
            descEn = `Day ${s.day} Vote: Tie (${topVotes} votes) — nobody exiled`;
          }
        }

        // CRITICAL FIX: Wire post-vote trust updates!
        updateBeliefsOnVote(s, voteMap, exiledId);

        // Track Day 1 exile accuracy for Batch Lab stats
        if (s.day === 1 && s.day1ExiledRole == null && exiledId != null) {
          s.day1ExiledRole = getPlayer(s, exiledId).role;
        }
        if (exiledId != null) {
          killPlayer(s, exiledId, "VOTE");
        }

        if (!this.fastMode) {
          recordEvent(s, {
            type: "DAY_VOTE",
            phase: Phase.DAY_VOTE,
            targetId: exiledId,
            votes: voteMap,
            voteReasons,
            voteTally: tally,
            descZh,
            descEn,
            visibility: "PUBLIC",
            winRateVillage: this._estimateWR(),
          });
        }

        if (exiledId != null) {
          if (canHunterShoot(s, exiledId)) s.pendingHunterId = exiledId;
          if (s.sheriffId === exiledId) s.pendingBadgeHolderId = exiledId;
        }

        if (this._checkAndFinish()) return { waiting: false, finished: true };

        // Advance to next night
        s.day += 1;
        s.phase = aliveByRole(s, Role.GUARD).length > 0 ? Phase.NIGHT_GUARD : Phase.NIGHT_WOLF;
        continue;
      }
    }

    return { waiting: false, finished: s.phase === Phase.GAME_OVER };
  }
}

/**
 * Batch Monte Carlo Laboratory: runs N full games in pure JS and returns rich statistics.
 */
export function runBatchSimulation(numGames = 300, playerCount = 9, configOverrides = {}, baseSeed = 1000) {
  const t0 = performance.now();
  let villageWins = 0;
  let wolfWins = 0;
  let day1Exiles = 0;
  let day1WolfExiles = 0;
  const winReasons = {};
  const daysHist = {};
  const roleSurvivalDays = {};
  const roleAliveEnd = {};
  const roleTotal = {};
  let totalDays = 0;

  for (let i = 0; i < numGames; i++) {
    const state = createGameState(baseSeed + i, playerCount, configOverrides, null);
    const runner = new GameRunner(state, { fastMode: true });
    runner.runToEnd();

    if (state.winner === Faction.VILLAGE) villageWins++;
    else wolfWins++;

    if (state.day1ExiledRole) {
      day1Exiles++;
      if (state.day1ExiledRole === Role.WOLF) day1WolfExiles++;
    }

    const rKey = state.winReason || "OTHER";
    winReasons[rKey] = (winReasons[rKey] || 0) + 1;

    totalDays += state.day;
    daysHist[state.day] = (daysHist[state.day] || 0) + 1;

    for (const p of state.players) {
      roleTotal[p.role] = (roleTotal[p.role] || 0) + 1;
      const surv = p.alive ? state.day : (p.deathDay || 1);
      roleSurvivalDays[p.role] = (roleSurvivalDays[p.role] || 0) + surv;
      if (p.alive) roleAliveEnd[p.role] = (roleAliveEnd[p.role] || 0) + 1;
    }
  }

  const pV = villageWins / numGames;
  const se = Math.sqrt((pV * (1 - pV)) / numGames);
  const ci95 = 1.96 * se;

  const roleStats = {};
  for (const r of Object.keys(roleTotal)) {
    roleStats[r] = {
      avgSurvivalDays: +(roleSurvivalDays[r] / roleTotal[r]).toFixed(2),
      endSurvivalPct: +((100 * (roleAliveEnd[r] || 0)) / roleTotal[r]).toFixed(1),
    };
  }

  return {
    numGames,
    villageWins,
    wolfWins,
    villageWinPct: +(100 * pV).toFixed(1),
    wolfWinPct: +(100 * (1 - pV)).toFixed(1),
    ci95Pct: +(100 * ci95).toFixed(1),
    avgDays: +(totalDays / numGames).toFixed(2),
    day1Exiles,
    day1WolfExiles,
    day1AccuracyPct: day1Exiles > 0 ? +((100 * day1WolfExiles) / day1Exiles).toFixed(1) : 0.0,
    winReasons,
    daysHist,
    roleStats,
  };
}

/**
 * Format clean downloadable plain-text log (fixes v1 int-join TypeError bug!).
 */
export function formatGameLog(state, lang = "zh") {
  const isEn = lang === "en";
  const lines = [
    "==================================================",
    isEn
      ? `Werewolf Simulator Log · ${state.config.playerCount}P · Seed #${state.seed}`
      : `狼人杀模拟器对局日志 · ${state.config.playerCount}人局 · 种子 #${state.seed}`,
    "==================================================",
    isEn ? "\n[Role Assignment]" : "\n【玩家身份配置】",
    ...state.players.map((p) => `  ${isEn ? pEn(p.id) : pZh(p.id)}: ${p.role}${p.isHuman ? " (HUMAN)" : ""}`),
    isEn ? "\n[Timeline]" : "\n【对局时间线】",
  ];

  for (const e of state.events) {
    lines.push(`\nStep ${e.step + 1} | Day ${e.day} | ${e.phase}`);
    lines.push(`  ${isEn ? e.descEn : e.descZh}`);
    if (e.statement) {
      lines.push(`  Speech: "${isEn ? e.statement.contentEn : e.statement.contentZh}"`);
    }
    if (e.votes) {
      const grouped = {};
      for (const [voter, tgt] of Object.entries(e.votes)) {
        if (!grouped[tgt]) grouped[tgt] = [];
        grouped[tgt].push(isEn ? pEn(Number(voter)) : pZh(Number(voter)));
      }
      for (const [tgt, voters] of Object.entries(grouped)) {
        lines.push(`  Vote -> ${isEn ? pEn(Number(tgt)) : pZh(Number(tgt))}: ${voters.join(", ")}`);
      }
    }
  }
  lines.push("\n==================================================");
  lines.push(`Winner: ${state.winner || "N/A"} (${state.winReason || ""})`);
  return lines.join("\n");
}
