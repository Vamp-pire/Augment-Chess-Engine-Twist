// Counter pieces (bear / hedgehog retaliation): for each corpus position
// where the side to move can take a piece with retaliations left, compares
// the engine's score for that capture (old engine vs new engine, fixed node
// budget) with the score after the game itself plays it (site rules, then
// a search). The engine that knows the rule should be closer.
//
//   node tools/counter-check.cjs <worker.js> --old <old fast-engine.js> [--corpus a.jsonl.gz,b.jsonl.gz] [--nodes 60000]
"use strict";
const zlib = require("zlib"), fs = require("fs"), path = require("path");
const { loadGame } = require("./harness.cjs");

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const OLD = require(path.resolve(opt("old")))(), NEW = require(path.join(__dirname, "..", "fast-engine.js"))();
const corpora = opt("corpus", [2, 3, 4].map((c) => `D:/증강체스엔진/booster/test-data/corpus-${c}.jsonl.gz`).join(",")).split(",");
const nodes = Number(opt("nodes", 60000));

(async () => {
  const { game } = loadGame(args[0]);
  let n = 0, errOld = 0, errNew = 0;
  for (const c of corpora) {
    const lines = zlib.gunzipSync(fs.readFileSync(c)).toString().split("\n").filter(Boolean);
    for (const line of lines) {
      const raw = JSON.parse(line);
      let snap, built, session, acts;
      try {
        snap = await game.prepareCanonicalAiSearchSnapshot(raw);
        if (snap.game.status !== "ACTIVE") continue;
        built = await game.adapter.buildInput(snap);
        if (!built.ok) continue;
        if (!built.input.board.some((p) => p?.counters > 0)) continue;
        session = await game.CanonicalEditorSession.restoreForAi(snap);
        acts = game.canonicalAiMoveCandidates(session, { canContinue: () => true }).actions;
      } catch { continue; }
      const input = built.input;
      for (const rm of input.rootMoves) {
        const target = input.board[rm.to];
        if (!target?.counters || target.color === input.board[rm.from]?.color) continue;
        const sq = (i) => `${String.fromCharCode(97 + (i & 7))}${8 - (i >> 3)}`;
        const a = acts.find((x) => x.intent?.kind === "piece_move" && x.intent.payload.from === sq(rm.from) && x.intent.payload.to === sq(rm.to));
        if (!a) continue;
        const one = { ...input, rootMoves: [rm], timeMs: 600000, maxNodes: nodes, freshTT: true };
        const so = OLD.search(one), sn = NEW.search(one);
        const real = await game.adapter.helperTask({ kind: "exact", snapshot: raw, action: { actor: a.actor, intent: a.intent, gameId: a.gameId, revision: a.revision }, actor: a.actor, ctx: { learned: [], restrict: [], eatKinds: [[], []], eatExtra: [false, false], capBans: [] }, per: 1500 });
        if (!real || !so.ok || !sn.ok) continue;
        const cl = (v) => Math.max(-3000, Math.min(3000, v));
        n++; errOld += Math.abs(cl(so.score) - cl(real.score)); errNew += Math.abs(cl(sn.score) - cl(real.score));
        console.log(`${sq(rm.from)}x${sq(rm.to)} (${target.kind}, ${target.counters} left): old ${so.score}, new ${sn.score}, real ${real.score}`);
      }
    }
  }
  console.log(`captures of counter pieces: ${n}; mean |engine - real| (capped at 3000): old ${Math.round(errOld / Math.max(1, n))}, new ${Math.round(errNew / Math.max(1, n))}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
