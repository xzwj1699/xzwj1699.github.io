// ============================================================================
// beliefs.js — Real Wired-In Belief & Trust Inference Engine
// Updates every player's private belief state after statements, votes,
// sheriff elections, night reveals, and badge transfers.
// ============================================================================

import { Role, Faction, factionOf } from "./models.js";

function clamp(v, lo = 0.0, hi = 1.0) {
  return Math.max(lo, Math.min(hi, v));
}

export function initPrivateInfo(players) {
  const privateInfo = {};
  for (const obs of players) {
    const trust = {};
    for (const tgt of players) {
      if (obs.id === tgt.id) continue;
      if (obs.role === Role.WOLF) {
        trust[tgt.id] = tgt.role === Role.WOLF ? 1.0 : 0.0;
      } else {
        trust[tgt.id] = 0.5;
      }
    }
    privateInfo[obs.id] = {
      trustScores: trust,
      seerResults: {},          // targetId -> isWolf (true/false)
      witchSaveUsed: false,
      witchPoisonUsed: false,
      witchSavedId: null,       // private knowledge of who Witch saved
      witchPoisonedId: null,
      guardLastTarget: null,    // Guard cannot protect same target 2 nights in a row
      knownSeers: [],           // players who publicly claimed SEER
      knownWitches: [],         // players who publicly claimed WITCH
      knownGuards: [],          // players who publicly claimed GUARD
      seerClaims: {},           // claimerId -> { targetId: isWolf }
      believedSilverWater: null,
      confirmedGood: new Set(), // players observer personally knows are good
      confirmedWolf: new Set(), // players observer personally knows are wolf
    };
    if (obs.role === Role.WOLF) {
      for (const tgt of players) {
        if (tgt.id !== obs.id && tgt.role === Role.WOLF) {
          privateInfo[obs.id].confirmedWolf.add(tgt.id);
        }
      }
    }
  }
  return privateInfo;
}

/**
 * Update all alive observers' beliefs when a player makes a public statement.
 */
export function updateBeliefsOnStatement(state, statement) {
  const speaker = statement.actorId;
  const claimedRole = statement.claimedRole;
  const checks = statement.claimedChecks || {};
  const savedTarget = statement.claimedSave;

  for (const obs of state.players) {
    if (!obs.alive) continue;
    const priv = state.privateInfo[obs.id];
    const isWolf = obs.role === Role.WOLF;

    // 1. Seer claim & check results
    if (claimedRole === Role.SEER) {
      if (!priv.knownSeers.includes(speaker)) priv.knownSeers.push(speaker);
      if (!priv.seerClaims[speaker]) priv.seerClaims[speaker] = {};
      Object.assign(priv.seerClaims[speaker], checks);

      if (!isWolf) {
        if (obs.role === Role.SEER && speaker !== obs.id) {
          // Real Seer knows any other Seer claimer is 100% Wolf!
          priv.trustScores[speaker] = 0.0;
          priv.confirmedWolf.add(speaker);
        } else if (speaker !== obs.id) {
          if (priv.knownSeers.length === 1) {
            priv.trustScores[speaker] = Math.max(priv.trustScores[speaker], 0.72);
          } else {
            // Multiple Seers -> Counter-jump tension!
            for (const cId of priv.knownSeers) {
              if (cId !== obs.id && !priv.confirmedWolf.has(cId) && !priv.confirmedGood.has(cId)) {
                priv.trustScores[cId] = Math.min(priv.trustScores[cId], 0.42);
              }
            }
          }

          // Cross-check against observer's own identity!
          if (obs.id in checks) {
            const claimedWolf = checks[obs.id];
            if (claimedWolf) {
              // Claimed I am a wolf, but I am good -> 100% Fake Seer!
              priv.trustScores[speaker] = 0.0;
              priv.confirmedWolf.add(speaker);
              // Boost the competing Seer if another Seer claimed
              for (const other of priv.knownSeers) {
                if (other !== speaker && other !== obs.id) {
                  priv.trustScores[other] = clamp(priv.trustScores[other] + 0.35);
                }
              }
              auditSheriffVotesForObserver(state, obs.id, speaker, false);
            } else {
              // Gave me Gold Water -> moderate-high trust boost (could still be wolf giving fake gold, so +0.28)
              priv.trustScores[speaker] = clamp(priv.trustScores[speaker] + 0.28, 0.0, 0.88);
            }
          }

          // Cross-check against Witch's own Silver Water or publicly believed Silver Water
          const silver = (obs.role === Role.WITCH && priv.witchSavedId != null)
            ? priv.witchSavedId
            : priv.believedSilverWater;

          if (silver != null) {
            if (silver === speaker) {
              // The Seer claimant IS Silver Water!
              priv.trustScores[speaker] = clamp(Math.max(priv.trustScores[speaker], 0.88));
              for (const other of priv.knownSeers) {
                if (other !== speaker && other !== obs.id) {
                  priv.trustScores[other] = clamp(Math.min(priv.trustScores[other], 0.15));
                }
              }
            } else if (silver in checks) {
              if (!checks[silver]) {
                // Validated Silver Water as good -> credible!
                priv.trustScores[speaker] = clamp(priv.trustScores[speaker] + 0.25, 0.0, 0.92);
              } else {
                // Accused Silver Water as wolf -> very likely fake!
                priv.trustScores[speaker] = clamp(Math.min(priv.trustScores[speaker], 0.08));
              }
            }
          }

          // Propagate check results weighted by observer's trust in speaker
          const speakerTrust = priv.trustScores[speaker] ?? 0.5;
          for (const [tidStr, tgtIsWolf] of Object.entries(checks)) {
            const tid = Number(tidStr);
            if (tid === obs.id || priv.confirmedGood.has(tid) || priv.confirmedWolf.has(tid)) continue;
            const delta = (speakerTrust - 0.5) * 0.65;
            if (speakerTrust >= 0.55) {
              priv.trustScores[tid] = clamp(
                (priv.trustScores[tid] ?? 0.5) + (tgtIsWolf ? -Math.abs(delta) - 0.12 : Math.abs(delta) + 0.08)
              );
            }
          }
        }
      }
    }

    // 2. Witch claim & Silver Water
    if (claimedRole === Role.WITCH) {
      if (!priv.knownWitches.includes(speaker)) priv.knownWitches.push(speaker);
      if (!isWolf && speaker !== obs.id) {
        if (obs.role === Role.WITCH) {
          // Real Witch knows counter-claiming Witch is Wolf
          priv.trustScores[speaker] = 0.0;
          priv.confirmedWolf.add(speaker);
        } else if (priv.knownWitches.length === 1) {
          priv.trustScores[speaker] = clamp(Math.max(priv.trustScores[speaker], 0.86));
          if (savedTarget != null && savedTarget !== obs.id) {
            priv.believedSilverWater = savedTarget;
            priv.trustScores[savedTarget] = clamp(Math.max(priv.trustScores[savedTarget] ?? 0.5, 0.85));
          } else if (savedTarget === obs.id) {
            priv.believedSilverWater = savedTarget;
          }
        } else {
          // Conflicting Witch claims
          for (const wId of priv.knownWitches) {
            if (wId !== obs.id) priv.trustScores[wId] = 0.35;
          }
        }
      }
    }

    // 3. Guard claim
    if (claimedRole === Role.GUARD) {
      if (!priv.knownGuards.includes(speaker)) priv.knownGuards.push(speaker);
      if (!isWolf && speaker !== obs.id) {
        if (obs.role === Role.GUARD) {
          priv.trustScores[speaker] = 0.0;
          priv.confirmedWolf.add(speaker);
        } else if (priv.knownGuards.length === 1) {
          priv.trustScores[speaker] = clamp(Math.max(priv.trustScores[speaker], 0.82));
        } else {
          for (const gId of priv.knownGuards) {
            if (gId !== obs.id) priv.trustScores[gId] = 0.35;
          }
        }
      }
    }

    // 4. General accusation / support in regular statements
    if (!isWolf && speaker !== obs.id && statement.suspectId != null) {
      const spTrust = priv.trustScores[speaker] ?? 0.5;
      const sus = statement.suspectId;
      if (sus === obs.id) {
        // Someone suspects me -> I distrust them slightly
        priv.trustScores[speaker] = clamp((priv.trustScores[speaker] ?? 0.5) - 0.12);
      } else if (spTrust > 0.65 && !priv.confirmedGood.has(sus)) {
        priv.trustScores[sus] = clamp((priv.trustScores[sus] ?? 0.5) - 0.08);
      }
    }
  }
}

/**
 * Update all alive observers' beliefs after a public vote (day exile or sheriff vote).
 */
export function updateBeliefsOnVote(state, voteMap, exiledId = null) {
  for (const obs of state.players) {
    if (!obs.alive || obs.role === Role.WOLF) continue;
    const priv = state.privateInfo[obs.id];

    for (const [voterStr, targetId] of Object.entries(voteMap)) {
      const voterId = Number(voterStr);
      if (voterId === obs.id || targetId == null) continue;
      if (priv.confirmedGood.has(voterId) || priv.confirmedWolf.has(voterId)) continue;

      let t = priv.trustScores[voterId] ?? 0.5;

      // Voted against me -> distrust
      if (targetId === obs.id) {
        t -= 0.22;
      }

      // Voted against someone observer trusts highly (e.g. Seer Gold Water / Silver Water / believed Seer)
      const targetTrust = targetId === obs.id ? 1.0 : (priv.trustScores[targetId] ?? 0.5);
      if (targetTrust >= 0.8) {
        t -= 0.18;
      } else if (targetTrust <= 0.2) {
        // Voted for a known/suspected wolf -> trust boost
        t += 0.14;
      }

      // If observer knows voter is a wolf (e.g., Seer checked), target gets slight good boost
      if (priv.confirmedWolf.has(voterId) && targetId !== obs.id) {
        priv.trustScores[targetId] = clamp((priv.trustScores[targetId] ?? 0.5) + 0.10);
      }

      priv.trustScores[voterId] = clamp(t);
    }

    // If a player died by wolf kill later or Sheriff passed badge, handled separately.
    if (exiledId != null && priv.knownSeers.length >= 2) {
      // Nothing leaked about exiled player's hidden card in standard closed-card Werewolf
    }
  }
}

/**
 * Retroactively audit Day-1 Sheriff Election votes once a Seer claimant is exposed
 * as fake (isCredible=false) or validated by night death (isCredible=true).
 * Models real tabletop Werewolf "查警下票型" (reading the Sheriff vote pattern).
 */
export function auditSheriffVotesForObserver(state, obsId, seerId, isCredible) {
  const sVotes = state.sheriffVotes;
  if (!sVotes || Object.keys(sVotes).length === 0) return;
  const priv = state.privateInfo[obsId];
  if (!priv) return;

  for (const [voterStr, votedCand] of Object.entries(sVotes)) {
    const voterId = Number(voterStr);
    if (voterId === obsId || priv.confirmedGood.has(voterId) || priv.confirmedWolf.has(voterId)) continue;
    if (votedCand === seerId) {
      const delta = isCredible ? 0.12 : -0.22;
      priv.trustScores[voterId] = clamp((priv.trustScores[voterId] ?? 0.5) + delta);
    }
  }
}

/**
 * Update beliefs immediately after the Sheriff election vote.
 * Good voters who already know a candidate is fake (e.g., Real Seer, Witch with Silver Water conflict,
 * or falsely check-killed Good player) immediately lower trust in voters who backed the fake candidate.
 */
export function updateBeliefsOnSheriffVote(state, voteMap, winnerId) {
  if (!voteMap) return;
  for (const obs of state.players) {
    if (!obs.alive || obs.role === Role.WOLF) continue;
    const priv = state.privateInfo[obs.id];

    for (const [voterStr, candId] of Object.entries(voteMap)) {
      const voterId = Number(voterStr);
      if (voterId === obs.id || candId == null) continue;
      if (priv.confirmedGood.has(voterId) || priv.confirmedWolf.has(voterId)) continue;

      const candTrust = candId === obs.id ? 1.0 : (priv.trustScores[candId] ?? 0.5);
      if (priv.confirmedWolf.has(candId) || candTrust <= 0.2) {
        // Voted to give Sheriff badge to a fake Seer -> strong wolf-teammate suspicion (警下冲票)
        priv.trustScores[voterId] = clamp((priv.trustScores[voterId] ?? 0.5) - 0.20);
      } else if (candId === obs.id || candTrust >= 0.78) {
        // Backed my trusted Seer / me -> mild trust boost
        priv.trustScores[voterId] = clamp((priv.trustScores[voterId] ?? 0.5) + 0.08);
      }
    }

    // Small baseline authority boost if a neutral candidate won Sheriff cleanly unopposed
    if (winnerId != null && winnerId !== obs.id && priv.knownSeers.length <= 1 && !priv.confirmedWolf.has(winnerId)) {
      priv.trustScores[winnerId] = clamp(Math.max(priv.trustScores[winnerId] ?? 0.5, 0.62));
    }
  }
}

/**
 * Update beliefs when players die at night (wolf kill implies victim is almost certainly good,
 * unless self-kill gambit — good players strongly trust wolf-killed victims' prior statements!).
 */
export function updateBeliefsOnNightDeaths(state, deadIds) {
  if (!deadIds || deadIds.length === 0) return;
  for (const obs of state.players) {
    if (!obs.alive || obs.role === Role.WOLF) continue;
    const priv = state.privateInfo[obs.id];
    for (const did of deadIds) {
      // If a Seer claimant died at night, their credibility jumps sharply (real Seer eaten by wolves!)
      if (priv.knownSeers.includes(did) && !priv.confirmedWolf.has(did)) {
        priv.trustScores[did] = clamp(Math.max(priv.trustScores[did] ?? 0.5, 0.88));
        // Retroactively reward those who voted for the real Seer on Day 1 Sheriff election
        auditSheriffVotesForObserver(state, obs.id, did, true);
        // Apply their checks with high confidence
        const checks = priv.seerClaims[did] || {};
        for (const [tidStr, isW] of Object.entries(checks)) {
          const tid = Number(tidStr);
          if (tid === obs.id) continue;
          priv.trustScores[tid] = isW
            ? clamp(Math.min(priv.trustScores[tid] ?? 0.5, 0.12))
            : clamp(Math.max(priv.trustScores[tid] ?? 0.5, 0.85));
        }
        // Lower competing alive Seer claimant AND audit their Sheriff voters!
        for (const other of priv.knownSeers) {
          if (other !== did && other !== obs.id) {
            priv.trustScores[other] = clamp(Math.min(priv.trustScores[other] ?? 0.5, 0.15));
            auditSheriffVotesForObserver(state, obs.id, other, false);
          }
        }
      }
    }
  }
}

/**
 * Update beliefs when Sheriff passes badge upon death.
 */
export function updateBeliefsOnBadgePass(state, oldSheriffId, newSheriffId) {
  if (newSheriffId == null) return;
  for (const obs of state.players) {
    if (!obs.alive || obs.role === Role.WOLF) continue;
    const priv = state.privateInfo[obs.id];
    const oldTrust = priv.trustScores[oldSheriffId] ?? 0.5;
    if (oldTrust >= 0.6 && newSheriffId !== obs.id) {
      priv.trustScores[newSheriffId] = clamp((priv.trustScores[newSheriffId] ?? 0.5) + 0.25);
    }
  }
}

export function snapshotTrustScores(state) {
  const snap = {};
  for (const p of state.players) {
    const priv = state.privateInfo[p.id];
    snap[p.id] = { ...priv.trustScores };
  }
  return snap;
}
