---- MODULE FRRunner ----
(*
 * FR.mountGame (sdk/fr-game.js) — the shell every game runs in — over ANY pure core.
 *
 * The core is abstract: each accepted intent or timer firing may change the public
 * view or not, may change any set of players' private views, may freeze or end the
 * game, and may change which timers it declares (and their keys). What is modelled
 * exactly is what mountGame DOES with that — the decisions a bug would hide in:
 *
 *   - change detection: the public view is broadcast only when it changed (a change to
 *     nothing but `now` is not a change), and a private view is sent only to its owner
 *     and only when it changed; the host's own private view never goes on the wire;
 *   - order: within one sync, private views go out BEFORE the public one;
 *   - timers: after every sync the armed set is exactly the declared set — new names
 *     armed, missing names cancelled, a name re-armed only when its key changed — and a
 *     timer fires only while armed; timers race intents;
 *   - refusals: an intent while frozen or after the end is refused, and a refusal
 *     changes nothing but the refusal count — no state, nothing on the wire;
 *   - effects: a step's effects for everyone ride the public broadcast (sent even if the
 *     view didn't change), an effect for one player rides that player's private
 *     message; a phone plays them live or on a warm catch-up, never on a cold rebuild's
 *     muted replay — so no effect is ever felt twice;
 *   - the end: endGame exactly once, every timer cancelled, nothing accepted after;
 *   - phones: each client applies its stream in order (TableLink.tla proves delivery);
 *     one may drop and come back warm (the rest of its stream) or cold (a fresh page
 *     replaying the whole stream); a TV sees every broadcast and nothing private.
 *
 * Abstractions: views are version numbers (pubVer, privVer[p]); a client "holds" the
 * versions of the last messages it applied. Clients connected while the host acts
 * apply its messages in the same step (the runner observes at that granularity;
 * TableLink.tla covers asynchronous delivery). The table is paused — no intents, no
 * timers — while any client is away, as HostSession does.
 *
 * What makes this more than its own construction: run-tla.mjs drives the REAL
 * mountGame (on runner.mjs) with a randomized core and checks the observed trajectory
 * — every message on the wire, every armed timer, what every phone applied — against
 * these actions with `warpspec conform`. A broadcast with no change, a private view
 * sent to the wrong phone or after the public one, a stale timer, an intent accepted
 * while frozen: each is a step no action here permits.
 *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Host,          \* the hosting player: runs the core, its private view stays local
    Clients,       \* the other players: each has a message stream
    TimerNames,    \* names a core may declare
    MaxSteps,      \* bound on accepted steps (model size)
    MaxLives,      \* how many times the host's page may be rebuilt
    NoTimer        \* "not armed / not declared": any value outside 0..MaxSteps

Players == {Host} \cup Clients
\* NoTimer: "not armed / not declared" (a constant outside 0..MaxSteps, set in the .cfg)
Keys == 0..MaxSteps

VARIABLES
    phase,       \* "play" | "frozen" | "over"   (the core's)
    step,        \* accepted steps so far
    pubVer,      \* version of core.publicView(state)
    privVer,     \* [Players -> version of core.privateView(state, p)]
    declared,    \* [TimerNames -> key | NoTimer]  core.timers(state)
    armed,       \* [TimerNames -> key | NoTimer]  what mountGame has armed
    endGames,    \* how many times Table.endGame fired
    refused,     \* mountGame's refusal count
    chan,        \* [Clients -> Seq([k: {"pub","priv"}, v: Nat])]  host -> client stream
    applied,     \* [Clients -> Nat] how much of chan[c] the client's page has applied
    away,        \* [Clients -> BOOLEAN]
    cliPub,      \* [Clients -> Nat] the public version the client's mountGame holds
    cliPriv,     \* [Clients -> Nat] the private version it holds
    played,      \* [Clients -> Nat] effect-carrying messages the client's page has played
    screenPub,   \* the public version the TV holds
    life         \* how many times the host's page has been rebuilt

vars == <<phase, step, pubVer, privVer, declared, armed, endGames, refused,
          chan, applied, away, cliPub, cliPriv, played, screenPub, life>>

\* k: kind; v: the view version it carries; fx: carries effects; s: the sync that sent it;
\* l: which life of the host's page said it
Msg == [k: {"pub", "priv"}, v: 0..MaxSteps, fx: BOOLEAN, s: 0..MaxSteps, l: 0..MaxLives]

TypeOK ==
    /\ phase \in {"play", "frozen", "over"}
    /\ step \in 0..MaxSteps
    /\ pubVer \in 0..MaxSteps
    /\ privVer \in [Players -> 0..MaxSteps]
    /\ declared \in [TimerNames -> Keys \cup {NoTimer}]
    /\ armed \in [TimerNames -> Keys \cup {NoTimer}]
    /\ endGames \in 0..2
    /\ refused \in 0..MaxSteps
    /\ chan \in [Clients -> Seq(Msg)]
    /\ applied \in [Clients -> Nat]
    /\ away \in [Clients -> BOOLEAN]
    /\ cliPub \in [Clients -> 0..MaxSteps]
    /\ cliPriv \in [Clients -> 0..MaxSteps]
    /\ played \in [Clients -> Nat]
    /\ screenPub \in 0..MaxSteps
    /\ life \in 0..MaxLives

\* Apply chan[c][from..Len] onto (pub, priv): what a page holds after replaying it,
\* and how many of those messages carried effects.
RECURSIVE Replay(_, _, _, _, _)
Replay(log, i, pub, priv, fx) ==
    IF i > Len(log) THEN [pub |-> pub, priv |-> priv, fx |-> fx]
    ELSE Replay(log, i + 1,
                IF log[i].k = "pub" THEN log[i].v ELSE pub,
                IF log[i].k = "priv" THEN log[i].v ELSE priv,
                IF log[i].fx THEN fx + 1 ELSE fx)
FxCount(log) == Replay(log, 1, 0, 0, 0).fx

\* Table.onStart: init, then the first sync — every client is sent its private view
\* (first time, so "changed") and then the public view.
Init ==
    /\ phase = "play"
    /\ step = 0
    /\ pubVer = 0
    /\ privVer = [p \in Players |-> 0]
    /\ declared \in [TimerNames -> {0, NoTimer}]
    /\ armed = declared
    /\ endGames = 0
    /\ refused = 0
    /\ chan = [c \in Clients |-> << [k |-> "priv", v |-> 0, fx |-> FALSE, s |-> 0, l |-> 0], [k |-> "pub", v |-> 0, fx |-> FALSE, s |-> 0, l |-> 0] >>]
    /\ applied = [c \in Clients |-> 2]
    /\ away = [c \in Clients |-> FALSE]
    /\ cliPub = [c \in Clients |-> 0]
    /\ cliPriv = [c \in Clients |-> 0]
    /\ played = [c \in Clients |-> 0]
    /\ screenPub = 0
    /\ life = 0

(*
 * One accepted core step (an intent or a timer firing) followed by mountGame's sync:
 *   pubChanged   did core.publicView change (other than `now`)?
 *   privChanged  whose core.privateView changed?
 *   nextPhase    play / frozen / over
 *   nextDecl     core.timers(nextState)
 *   fxAll        did the step return an effect for everyone?
 *   fxTo         which clients did it address an effect to personally?
 *)
Sync(pubChanged, privChanged, nextPhase, nextDecl, armedBefore, fxAll, fxTo) ==
    LET n       == step + 1
        newPriv == [p \in Players |-> IF p \in privChanged THEN n ELSE privVer[p]]
        newPub  == IF pubChanged THEN n ELSE pubVer
        over    == nextPhase = "over"
        sendPriv(c) == c \in privChanged \/ c \in fxTo
        sendPub     == pubChanged \/ fxAll
        \* 1. private views (changed, or carrying a personal effect; never the host's),
        \* 2. the public view (changed, or carrying effects for everyone) — in that order.
        out(c)  == (IF sendPriv(c) THEN << [k |-> "priv", v |-> newPriv[c], fx |-> c \in fxTo, s |-> n, l |-> life] >> ELSE << >>)
                   \o (IF sendPub THEN << [k |-> "pub", v |-> newPub, fx |-> fxAll, s |-> n, l |-> life] >> ELSE << >>)
        newChan == [c \in Clients |-> chan[c] \o out(c)]
    IN /\ step' = n
       /\ phase' = nextPhase
       /\ pubVer' = newPub
       /\ privVer' = newPriv
       /\ declared' = nextDecl
       \* 3. the end: endGame once, every timer cancelled. 4. else reconcile timers.
       /\ endGames' = IF over THEN endGames + 1 ELSE endGames
       /\ armed' = IF over THEN [t \in TimerNames |-> NoTimer]
                   ELSE [t \in TimerNames |->
                           IF nextDecl[t] = NoTimer THEN NoTimer
                           ELSE IF armedBefore[t] = nextDecl[t] THEN armedBefore[t]
                           ELSE nextDecl[t]]
       /\ chan' = newChan
       \* connected pages apply what arrives; an away page applies nothing yet
       /\ applied' = [c \in Clients |-> IF away[c] THEN applied[c] ELSE Len(newChan[c])]
       /\ cliPub' = [c \in Clients |-> IF ~away[c] /\ sendPub THEN newPub ELSE cliPub[c]]
       /\ cliPriv' = [c \in Clients |-> IF ~away[c] /\ sendPriv(c) THEN newPriv[c] ELSE cliPriv[c]]
       \* a connected page plays the effects it is handed, as they arrive
       /\ played' = [c \in Clients |-> IF away[c] THEN played[c] ELSE played[c] + FxCount(out(c))]
       /\ screenPub' = newPub
       /\ UNCHANGED <<refused, away, life>>

\* What a step may declare next: each timer keeps its key, takes a new one, or clears.
\* Using a static mode function instead of a runtime set comprehension keeps Metal GPU
\* codegen compact while producing the exact same transition relation.
TimerModes == [TimerNames -> {"keep", "new", "clear"}]
ApplyTimerModes(tm, n) ==
    [t \in TimerNames |->
        IF tm[t] = "clear" THEN NoTimer
        ELSE IF tm[t] = "new" THEN n
        ELSE declared[t]]

Paused == \E c \in Clients : away[c]

\* An intent the core accepts: only while playing (not frozen, not over), not paused.
AcceptIntent ==
    /\ phase = "play"
    /\ step < MaxSteps
    /\ ~Paused
    /\ \E pc \in BOOLEAN, pv \in SUBSET Players, np \in {"play", "frozen", "over"},
          tm \in TimerModes, fa \in BOOLEAN, ft \in SUBSET Clients :
          Sync(pc, pv, np, ApplyTimerModes(tm, step + 1), armed, fa, ft)

\* A refused intent: changes nothing but the count. (Anything may be refused — a
\* hostile message, a wrong turn — and while frozen or over EVERYTHING is.)
RefuseIntent ==
    /\ refused < MaxSteps
    /\ refused' = refused + 1
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames,
                   chan, applied, away, cliPub, cliPriv, played, screenPub, life>>

\* An armed timer fires (not while paused, never after the end). The core accepts it
\* because it is declared with that key; mountGame forgets it, then syncs.
FireTimer(t) ==
    /\ phase /= "over"
    /\ armed[t] /= NoTimer
    /\ step < MaxSteps
    /\ ~Paused
    /\ \E pc \in BOOLEAN, pv \in SUBSET Players, np \in {"play", "frozen", "over"},
          tm \in TimerModes, fa \in BOOLEAN, ft \in SUBSET Clients :
          Sync(pc, pv, np, ApplyTimerModes(tm, step + 1), [armed EXCEPT ![t] = NoTimer], fa, ft)

ClientDrop(c) ==
    /\ ~away[c]
    /\ phase /= "over"
    /\ away' = [away EXCEPT ![c] = TRUE]
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames, refused,
                   chan, applied, cliPub, cliPriv, played, screenPub, life>>

\* Warm: the page survived; it applies (and plays) the rest of its stream, live.
ClientWarmRejoin(c) ==
    /\ away[c]
    /\ LET r == Replay(chan[c], applied[c] + 1, cliPub[c], cliPriv[c], 0)
       IN /\ away' = [away EXCEPT ![c] = FALSE]
          /\ applied' = [applied EXCEPT ![c] = Len(chan[c])]
          /\ cliPub' = [cliPub EXCEPT ![c] = r.pub]
          /\ cliPriv' = [cliPriv EXCEPT ![c] = r.priv]
          /\ played' = [played EXCEPT ![c] = @ + r.fx]
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames, refused,
                   chan, screenPub, life>>

\* Cold: a fresh page replays the whole stream from the start — MUTED: it rebuilds the
\* screen and plays no effect (they were felt when they happened).
ClientColdRebuild(c) ==
    /\ away[c]
    /\ LET r == Replay(chan[c], 1, 0, 0, 0)
       IN /\ away' = [away EXCEPT ![c] = FALSE]
          /\ applied' = [applied EXCEPT ![c] = Len(chan[c])]
          /\ cliPub' = [cliPub EXCEPT ![c] = r.pub]
          /\ cliPriv' = [cliPriv EXCEPT ![c] = r.priv]
          \* a NEW page: it has played nothing, and its muted replay plays nothing
          /\ played' = [played EXCEPT ![c] = 0]
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames, refused,
                   chan, screenPub, life>>

\* What a rebuilt host page says first: every view again, privates before the public.
Again(c) == << [k |-> "priv", v |-> privVer[c], fx |-> FALSE, s |-> step, l |-> life + 1],
               [k |-> "pub", v |-> pubVer, fx |-> FALSE, s |-> step, l |-> life + 1] >>

(*
 * The host's game page dies (iOS killed the web process of a sleeping phone) and is
 * rebuilt from its last checkpoint: the core's state, the declared timers and what each
 * had left are exactly what they were, endGame does not fire again, and every view is
 * said again — an unchanged one too, because a phone may have heard a step the checkpoint
 * missed. No effect is repeated. (The refusal count is the page's own, and starts over.)
 *)
HostRebuild ==
    /\ life < MaxLives
    /\ life' = life + 1
    /\ refused' = 0
    /\ chan' = [c \in Clients |-> chan[c] \o Again(c)]
    /\ applied' = [c \in Clients |-> IF away[c] THEN applied[c] ELSE Len(chan[c]) + 2]
    /\ cliPub' = [c \in Clients |-> IF away[c] THEN cliPub[c] ELSE pubVer]
    /\ cliPriv' = [c \in Clients |-> IF away[c] THEN cliPriv[c] ELSE privVer[c]]
    /\ screenPub' = pubVer
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames, away, played>>

(*
 * The host's whole app is killed and resumed. As HostRebuild, but the streams start over
 * (a new TableLink generation): every phone comes back cold, and all its new history
 * holds is the views the restored page said.
 *)
HostRestore ==
    /\ life < MaxLives
    /\ life' = life + 1
    /\ refused' = 0
    /\ chan' = [c \in Clients |-> Again(c)]
    /\ applied' = [c \in Clients |-> 2]
    /\ away' = [c \in Clients |-> FALSE]
    /\ cliPub' = [c \in Clients |-> pubVer]
    /\ cliPriv' = [c \in Clients |-> privVer[c]]
    /\ played' = [c \in Clients |-> 0]
    /\ screenPub' = pubVer
    /\ UNCHANGED <<phase, step, pubVer, privVer, declared, armed, endGames>>

Next ==
    \/ HostRebuild
    \/ HostRestore
    \/ AcceptIntent
    \/ RefuseIntent
    \/ \E t \in TimerNames : FireTimer(t)
    \/ \E c \in Clients : ClientDrop(c) \/ ClientWarmRejoin(c) \/ ClientColdRebuild(c)

Spec == Init /\ [][Next]_vars

(* ------------------------------------------------------------ invariants --- *)

EndGameAtMostOnce == /\ endGames <= 1
                     /\ (phase = "over") <=> (endGames = 1)

NoTimersAfterEnd == (phase = "over") => \A t \in TimerNames : armed[t] = NoTimer

\* After every sync the shell runs exactly the timers the core declares.
ArmedIsDeclared == (phase /= "over") => armed = declared

\* Every connected phone holds exactly the host's current views; so does the TV.
Converged ==
    /\ screenPub = pubVer
    /\ \A c \in Clients : ~away[c] =>
          /\ applied[c] = Len(chan[c])
          /\ cliPub[c] = pubVer
          /\ cliPriv[c] = privVer[c]

\* No stream carries a broadcast of an unchanged public view, or a private view that
\* didn't change, unless it carries effects: after the first sync, a message of a kind
\* either has a newer version than the last of that kind, or has effects to deliver.
\* (Within one life of the host's page: a rebuilt one says everything again, once.)
NoRedundantSends == \A c \in Clients : \A i, j \in 3..Len(chan[c]) :
    (i < j /\ chan[c][i].k = chan[c][j].k /\ chan[c][i].l = chan[c][j].l) => (chan[c][i].v < chan[c][j].v \/ chan[c][j].fx)

\* No effect is ever played twice: a page plays at most the effects its stream carried.
EffectsAtMostOnce == \A c \in Clients : played[c] <= FxCount(chan[c])

\* Within a sync, the private message precedes the public one, and each sends at most
\* one of each kind to a phone.
PrivBeforePub == \A c \in Clients : \A i, j \in 1..Len(chan[c]) :
    (i < j /\ chan[c][i].s = chan[c][j].s /\ chan[c][i].l = chan[c][j].l) => (chan[c][i].k = "priv" /\ chan[c][j].k = "pub")

====
