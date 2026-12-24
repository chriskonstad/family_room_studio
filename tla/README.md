# tla/ — formal specs of the shell, and the gate that keeps them honest

The connection guarantees in `CLAUDE.md` ("every message, in order, exactly once";
"a pause changes nothing but timing") are not just tested here — they are
**model-checked**: every reachable state of a small but complete model is
explored, and every invariant is checked in each one. Then the real code is held
to the model by **trace conformance**, so a spec that drifts from the code fails
the gate instead of quietly proving something about a program nobody runs.

```sh
node tla/run-tla.mjs          # part of `node check.mjs`; ~2s on a laptop CPU
node tla/run-tla.mjs --gpu    # the deeper *_gpu.cfg models, on Metal/CUDA
```

Needs [`warpspec`](https://github.com/praveenperera/warpspec) (TLA+ model checker
with a `conform` mode). CI installs a pinned, checksum-verified release — see
`.github/workflows/check.yml`. Locally:
`gh release download v0.4.0 -R praveenperera/warpspec -p '*aarch64-apple-darwin.tar.gz'`
and put `warpspec` on your PATH (or `~/.local/bin`).

## The specs

| Spec | Models | Key invariants |
|---|---|---|
| `TableLink.tla` | `GameEngine/Shared/TableLink.swift` (HostLink + ClientLink): per-player numbered streams, socket drops, in-flight loss, warm and cold rejoin, new game generations, the intent outbox | `ExactOnceInOrderDelivery`, `ExactOnceOrderedIntents`, `ReplayFlagSoundness` (cold catch-up is muted), `CaughtUpWhenDrained` |
| `SessionProtocol.tla` | `HostSession.swift` × `ClientSession.swift` × the shared screen: lobby, bundle transfer, background/foreground (`.away`/`.back`), reconnects, return-to-lobby, switch game, Stop Waiting, TV attach/deny, a phone reconnecting while still in the background, the host's app killed and resumed | `NoActivePlayWhilePlayerNotReady`, `NoWedgedLobbyWhenAllReady`, `NoZombieLeftInLobby`, `NoGhostSeatedClient`, `ScreenAndWaitSoundness` |
| `PauseClock.tla` | `sdk/table-sdk.js` timer shim + `FR.clock`: pause/resume, host clock streaming, cold history replay | `GameTimeExact`, `TimerAccuracyAcrossPauses`, `LivePhoneClockExact`, `ColdRebuildDriftBounded` |
| `FRRunner.tla` | `FR.mountGame` over any pure core (abstract: each step may or may not change the public view, any players' private views, the phase, the declared timers): broadcast only on change, privates only to their owner and before the public, timers reconciled by key and racing intents, refusals that change nothing, the end, warm and cold rejoin, the host's page rebuilt from its checkpoint (`HostRebuild`) and its app resumed (`HostRestore`) | `EndGameAtMostOnce`, `NoTimersAfterEnd`, `ArmedIsDeclared`, `Converged`, `NoRedundantSends`, `PrivBeforePub` |

`*.cfg` is the CI-sized model; `*_gpu.cfg` the same spec with bigger bounds.

## What `run-tla.mjs` checks (all of it, every run)

1. **Parse** — every module through SANY.
2. **Model check** — every spec, every invariant, the whole state space.
3. **Spec mutants** — `SessionProtocol.tla` has a `Fix…Bug` constant for each
   protocol bug the model found. Each is flipped to `FALSE` and the checker must
   produce a counterexample against the named invariant. A spec that can no longer
   see the bug it was written for fails the gate.
4. **Scenario conformance** — `conformance/tla-scenarios.json` holds hand-written
   step-by-step scenarios; each must be a real behaviour of its spec.
5. **Implementation conformance** — the same scenarios driven through the *real*
   code, the observed states checked against the spec:
   - Swift: `GameEngineTests/TLAConformanceTests.swift` (in the app repo) replays
     each scenario against real `HostLink`/`ClientLink`/`HostSession`/`ClientSession`
     objects, asserts state parity step by step, and writes the trajectory to
     `traces/swift-*.jsonl`, which this gate conforms against the spec.
   - JS: `table-sdk.js` + `FR.clock` → `PauseClock`; `harness/runner.mjs` warm and
     cold catch-up → `TableLink`; and the real `FR.mountGame` driven by a
     **randomized** core over 12 seeds → `FRRunner` (`FRRunner_conform.cfg`): every
     message on every phone's stream, every armed timer, the refusal count and what
     each phone's page holds, step by step. A tampered trace (a redundant broadcast)
     must be rejected, so the check can't pass vacuously.

**What FRRunner's invariants are, honestly.** They state `mountGame`'s contract, and
the spec's actions are written to keep it, so model checking alone mostly confirms the
spec is self-consistent. The guarantee about the real code comes from conformance:
the real `mountGame` must take only steps these actions allow. Game-specific
properties (privacy of a hand, a game always being able to finish) are not here; they
are checked per game by `harness/explore.mjs`.

## Keeping it current — the rule

**A change to connection, session, pause or clock behaviour is a spec change
first.** In this order:

1. Change the `.tla` (new action, new variable, changed guard). Run the gate: if an
   invariant breaks, the checker hands you the shortest interleaving that breaks
   it — that is the design review.
2. If you're fixing a bug the model found, add a `Fix…Bug` constant gating the fix
   and a mutant line in `run-tla.mjs`, so the spec keeps proving the bug is gone.
3. Add or extend a scenario in `conformance/tla-scenarios.json` that exercises it.
4. Change the code. Run `TLAConformanceTests` in the app repo — it replays the
   scenarios and rewrites `traces/swift-*.jsonl`. Commit the traces with the code.
5. `node check.mjs`.

When planning a change, ask the model first: add the behaviour to the spec and see
what breaks before writing any Swift.

**Abstractions to know about.** The models are small on purpose (two players, two
messages, two generations): bugs in this kind of protocol show up in small
interleavings. Strings stand in for payloads; time is a counter. A spec says
nothing about what it doesn't model, and the header comment of each `.tla` says
exactly what that is.
