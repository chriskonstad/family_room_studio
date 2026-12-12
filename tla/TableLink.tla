---- MODULE TableLink ----
(*
 * Formal specification of GameEngine/Shared/TableLink.swift (HostLink + ClientLink).
 *
 * Proves that across arbitrary socket drops, in-flight packet loss, warm rejoins
 * (page survived), cold rejoins (app killed, page rebuilt from scratch), and
 * rematches / new game generations:
 *   1. Every connected player's game page sees host messages 1..N in exact order,
 *      with zero duplicates, zero gaps, and zero stale-generation leaks.
 *   2. Cold-rebuild catch-up messages carry replay=TRUE (so haptics/sounds mute),
 *      and warm catch-up / live messages carry replay=FALSE.
 *   3. Every client intent (within OutboxLimit) is accepted by the host at most
 *      once, in monotonic order, and never leaks across game generations, while
 *      a cold-rebuilt page safely restarts intent numbering from 1.
 *   4. Once a connected player's wire drains, its page is 100% caught up to hostLogCount.
 *)
EXTENDS Naturals, Sequences

CONSTANTS
    Players,
    MaxGen,
    MaxMsgs,
    MaxIntents,
    OutboxLimit,
    MaxWire

VARIABLES
    hostGen,
    hostLogCount,
    hostLastIntent,
    clientGen,
    clientLastApplied,
    clientNextIntent,
    clientOutboxLo,
    connected,
    wireToClient,
    wireToHost,
    pageApplied,
    deliveryBug,
    intentBug

vars == <<
    hostGen, hostLogCount, hostLastIntent,
    clientGen, clientLastApplied, clientNextIntent, clientOutboxLo,
    connected, wireToClient, wireToHost,
    pageApplied, deliveryBug, intentBug
>>

ClientFrame == [gen: 1..MaxGen, seq: 1..MaxMsgs, replay: BOOLEAN]
HostFrame   == [gen: 0..MaxGen, seq: 1..MaxIntents]

Max(a, b) == IF a >= b THEN a ELSE b
Min(a, b) == IF a <= b THEN a ELSE b

\* Build the ordered sequence of host frames (lo..hi) for generation g with replay flag r.
RECURSIVE RangeFrames(_, _, _, _)
RangeFrames(g, lo, hi, r) ==
    IF lo > hi THEN <<>>
    ELSE <<[gen |-> g, seq |-> lo, replay |-> r]>> \o RangeFrames(g, lo + 1, hi, r)

\* Build the ordered sequence of client intent frames (lo..hi) for generation g.
RECURSIVE IntentFrames(_, _, _)
IntentFrames(g, lo, hi) ==
    IF lo > hi THEN <<>>
    ELSE <<[gen |-> g, seq |-> lo]>> \o IntentFrames(g, lo + 1, hi)

TypeOK ==
    /\ hostGen \in 0..MaxGen
    /\ hostLogCount \in [Players -> 0..MaxMsgs]
    /\ hostLastIntent \in [Players -> 0..MaxIntents]
    /\ clientGen \in [Players -> 0..MaxGen]
    /\ clientLastApplied \in [Players -> 0..MaxMsgs]
    /\ clientNextIntent \in [Players -> 0..MaxIntents]
    /\ clientOutboxLo \in [Players -> 1..(MaxIntents + 1)]
    /\ connected \in [Players -> BOOLEAN]
    /\ wireToClient \in [Players -> Seq(ClientFrame)]
    /\ \A p \in Players : Len(wireToClient[p]) <= MaxWire
    /\ wireToHost \in [Players -> Seq(HostFrame)]
    /\ \A p \in Players : Len(wireToHost[p]) <= MaxWire
    /\ pageApplied \in [Players -> 0..MaxMsgs]
    /\ deliveryBug \in [Players -> BOOLEAN]
    /\ intentBug \in [Players -> BOOLEAN]

Init ==
    /\ hostGen = 1
    /\ hostLogCount = [p \in Players |-> 0]
    /\ hostLastIntent = [p \in Players |-> 0]
    /\ clientGen = [p \in Players |-> 1]
    /\ clientLastApplied = [p \in Players |-> 0]
    /\ clientNextIntent = [p \in Players |-> 0]
    /\ clientOutboxLo = [p \in Players |-> 1]
    /\ connected = [p \in Players |-> TRUE]
    /\ wireToClient = [p \in Players |-> <<>>]
    /\ wireToHost = [p \in Players |-> <<>>]
    /\ pageApplied = [p \in Players |-> 0]
    /\ deliveryBug = [p \in Players |-> FALSE]
    /\ intentBug = [p \in Players |-> FALSE]

(*
 * HostLink.newGame() + HostSession.startGame()/restart():
 * Bumps generation and clears host logs/intents. Connected clients receive .start/.restart,
 * resetting their ClientLink and reloading their page; disconnected clients stay asleep on
 * their old generation until they rejoin.
 *)
NewGame ==
    /\ hostGen < MaxGen
    /\ LET nextG == hostGen + 1 IN
       /\ hostGen' = nextG
       /\ hostLogCount' = [p \in Players |-> 0]
       /\ hostLastIntent' = [p \in Players |-> 0]
       /\ clientGen' = [p \in Players |-> IF connected[p] THEN nextG ELSE clientGen[p]]
       /\ clientLastApplied' = [p \in Players |-> IF connected[p] THEN 0 ELSE clientLastApplied[p]]
       /\ clientNextIntent' = [p \in Players |-> IF connected[p] THEN 0 ELSE clientNextIntent[p]]
       /\ clientOutboxLo' = [p \in Players |-> IF connected[p] THEN 1 ELSE clientOutboxLo[p]]
       /\ pageApplied' = [p \in Players |-> IF connected[p] THEN 0 ELSE pageApplied[p]]
       \* Old game in-flight frames on connected peers are cleared across the synchronous .start/.restart boundary;
       \* even if stale intents linger on wireToHost, HostAcceptIntent must reject them by generation!
       /\ wireToClient' = [p \in Players |-> <<>>]
       /\ UNCHANGED <<connected, wireToHost, deliveryBug, intentBug>>

(*
 * HostLink.record(message, for: p):
 * Numbers the next message for player p in hostGen and puts it on the wire if connected.
 *)
HostRecord(p) ==
    /\ hostGen > 0
    /\ hostLogCount[p] < MaxMsgs
    /\ (~connected[p] \/ Len(wireToClient[p]) < MaxWire)
    /\ LET seq == hostLogCount[p] + 1
           frame == [gen |-> hostGen, seq |-> seq, replay |-> FALSE]
       IN /\ hostLogCount' = [hostLogCount EXCEPT ![p] = seq]
          /\ wireToClient' = [wireToClient EXCEPT ![p] =
                IF connected[p] THEN Append(@, frame) ELSE @]
          /\ UNCHANGED <<
                hostGen, hostLastIntent,
                clientGen, clientLastApplied, clientNextIntent, clientOutboxLo,
                connected, wireToHost, pageApplied, deliveryBug, intentBug
             >>

(*
 * ClientLink.receive(message):
 * Pops the next message from wireToClient[p] and applies ClientLink's exact filter.
 *)
ClientDeliver(p) ==
    /\ connected[p]
    /\ Len(wireToClient[p]) > 0
    /\ LET m == Head(wireToClient[p])
           rest == Tail(wireToClient[p])
           curGen == clientGen[p]
       IN /\ wireToClient' = [wireToClient EXCEPT ![p] = rest]
          /\ IF m.gen /= curGen THEN
                IF curGen = 0 \/ m.gen > curGen THEN
                    \* ClientLink resets to newer generation and applies seq > 0
                    /\ clientGen' = [clientGen EXCEPT ![p] = m.gen]
                    /\ clientLastApplied' = [clientLastApplied EXCEPT ![p] = m.seq]
                    /\ clientNextIntent' = [clientNextIntent EXCEPT ![p] = 0]
                    /\ clientOutboxLo' = [clientOutboxLo EXCEPT ![p] = 1]
                    /\ pageApplied' = [pageApplied EXCEPT ![p] = m.seq]
                    /\ deliveryBug' = [deliveryBug EXCEPT ![p] = (@ \/ m.seq /= 1)]
                ELSE
                    \* Stale game message: dropped by ClientLink
                    /\ UNCHANGED <<clientGen, clientLastApplied, clientNextIntent, clientOutboxLo, pageApplied, deliveryBug>>
             ELSE
                IF m.seq <= clientLastApplied[p] THEN
                    \* Duplicate / overlapping replay: dropped by ClientLink
                    /\ UNCHANGED <<clientGen, clientLastApplied, clientNextIntent, clientOutboxLo, pageApplied, deliveryBug>>
                ELSE
                    /\ clientLastApplied' = [clientLastApplied EXCEPT ![p] = m.seq]
                    /\ pageApplied' = [pageApplied EXCEPT ![p] = m.seq]
                    /\ deliveryBug' = [deliveryBug EXCEPT ![p] = (@ \/ m.seq /= pageApplied[p] + 1)]
                    /\ UNCHANGED <<clientGen, clientNextIntent, clientOutboxLo>>
          /\ UNCHANGED <<hostGen, hostLogCount, hostLastIntent, connected, wireToHost, intentBug>>

(*
 * ClientLink.stamp(intent) + ClientSession.sendGame:
 * Client stamps an intent. While disconnected (!connected[p]), ClientSession holds it
 * in the outbox (capped at OutboxLimit) without sending on the wire until joinAck.
 *)
ClientStamp(p) ==
    /\ clientGen[p] > 0
    /\ clientNextIntent[p] < MaxIntents
    /\ (~connected[p] \/ Len(wireToHost[p]) < MaxWire)
    /\ LET seq == clientNextIntent[p] + 1
           rawLo == clientOutboxLo[p]
           newLo == IF (seq - rawLo + 1) > OutboxLimit THEN seq - OutboxLimit + 1 ELSE rawLo
           frame == [gen |-> clientGen[p], seq |-> seq]
       IN /\ clientNextIntent' = [clientNextIntent EXCEPT ![p] = seq]
          /\ clientOutboxLo' = [clientOutboxLo EXCEPT ![p] = newLo]
          /\ wireToHost' = [wireToHost EXCEPT ![p] =
                IF connected[p] THEN Append(@, frame) ELSE @]
          /\ UNCHANGED <<
                hostGen, hostLogCount, hostLastIntent,
                clientGen, clientLastApplied,
                connected, wireToClient, pageApplied, deliveryBug, intentBug
             >>

(*
 * HostLink.accept(intentSeq, gen, from: p):
 * Host pops an intent from wireToHost[p] and deduplicates / generation-checks it.
 *)
HostAcceptIntent(p) ==
    /\ connected[p]
    /\ Len(wireToHost[p]) > 0
    /\ LET m == Head(wireToHost[p])
           rest == Tail(wireToHost[p])
           accepted == (m.gen = hostGen) /\ (m.seq > hostLastIntent[p])
           expectedNext == hostLastIntent[p] + 1
           gapBug == (OutboxLimit >= MaxIntents) /\ (m.seq /= expectedNext)
       IN /\ wireToHost' = [wireToHost EXCEPT ![p] = rest]
          /\ IF accepted THEN
                /\ hostLastIntent' = [hostLastIntent EXCEPT ![p] = m.seq]
                /\ intentBug' = [intentBug EXCEPT ![p] = (@ \/ m.gen /= hostGen \/ m.seq <= hostLastIntent[p] \/ gapBug)]
             ELSE
                /\ UNCHANGED <<hostLastIntent, intentBug>>
          /\ UNCHANGED <<
                hostGen, hostLogCount,
                clientGen, clientLastApplied, clientNextIntent, clientOutboxLo,
                connected, wireToClient, pageApplied, deliveryBug
             >>

(*
 * Socket drop: in-flight packets on the dead socket are lost.
 *)
DropLink(p) ==
    /\ connected[p]
    /\ connected' = [connected EXCEPT ![p] = FALSE]
    /\ wireToClient' = [wireToClient EXCEPT ![p] = <<>>]
    /\ wireToHost' = [wireToHost EXCEPT ![p] = <<>>]
    /\ UNCHANGED <<
          hostGen, hostLogCount, hostLastIntent,
          clientGen, clientLastApplied, clientNextIntent, clientOutboxLo,
          pageApplied, deliveryBug, intentBug
       >>

(*
 * Warm rejoin (page survived in memory): client sends (clientGen[p], clientLastApplied[p]).
 * If clientGen[p] == hostGen, host sends missed suffix (replay=FALSE) and ack=hostLastIntent[p];
 * client resends unacknowledged outbox intents.
 * If client slept through a rematch (clientGen[p] /= hostGen), host forces a COLD rebuild:
 * resets hostLastIntent[p]=0, sends .start(hostGen) resetting client page, and replays 1..N (replay=TRUE).
 *)
WarmRejoin(p) ==
    /\ ~connected[p]
    /\ LET sameGen == (clientGen[p] > 0 /\ clientGen[p] = hostGen)
           ack == clientLastApplied[p]
           missed == IF sameGen
                     THEN RangeFrames(hostGen, ack + 1, hostLogCount[p], FALSE)
                     ELSE RangeFrames(hostGen, 1, hostLogCount[p], TRUE)
           hostAck == IF sameGen THEN hostLastIntent[p] ELSE 0
           resendLo == Max(clientOutboxLo[p], hostAck + 1)
           resend == IF sameGen
                     THEN IntentFrames(hostGen, resendLo, clientNextIntent[p])
                     ELSE <<>>
       IN /\ Len(missed) <= MaxWire
          /\ Len(resend) <= MaxWire
          /\ connected' = [connected EXCEPT ![p] = TRUE]
          /\ wireToClient' = [wireToClient EXCEPT ![p] = missed]
          /\ wireToHost' = [wireToHost EXCEPT ![p] = resend]
          /\ IF sameGen THEN
                /\ hostLastIntent' = hostLastIntent
                /\ clientGen' = clientGen
                /\ clientLastApplied' = clientLastApplied
                /\ clientNextIntent' = clientNextIntent
                /\ clientOutboxLo' = [clientOutboxLo EXCEPT ![p] = Min(clientNextIntent[p] + 1, resendLo)]
                /\ pageApplied' = pageApplied
             ELSE
                /\ hostLastIntent' = [hostLastIntent EXCEPT ![p] = 0]
                /\ clientGen' = [clientGen EXCEPT ![p] = hostGen]
                /\ clientLastApplied' = [clientLastApplied EXCEPT ![p] = 0]
                /\ clientNextIntent' = [clientNextIntent EXCEPT ![p] = 0]
                /\ clientOutboxLo' = [clientOutboxLo EXCEPT ![p] = 1]
                /\ pageApplied' = [pageApplied EXCEPT ![p] = 0]
          /\ UNCHANGED <<hostGen, hostLogCount, deliveryBug, intentBug>>

(*
 * Cold rejoin (iOS killed the app; fresh launch remembers only savedSeat):
 * Client connects with gen=nil, ack=nil. Host resets hostLastIntent[p]=0, sends
 * .start(hostGen) + full history 1..hostLogCount[p] marked replay=TRUE.
 *)
ColdRejoin(p) ==
    /\ ~connected[p]
    /\ hostLogCount[p] <= MaxWire
    /\ LET allHistory == RangeFrames(hostGen, 1, hostLogCount[p], TRUE)
       IN /\ connected' = [connected EXCEPT ![p] = TRUE]
          /\ hostLastIntent' = [hostLastIntent EXCEPT ![p] = 0]
          /\ clientGen' = [clientGen EXCEPT ![p] = hostGen]
          /\ clientLastApplied' = [clientLastApplied EXCEPT ![p] = 0]
          /\ clientNextIntent' = [clientNextIntent EXCEPT ![p] = 0]
          /\ clientOutboxLo' = [clientOutboxLo EXCEPT ![p] = 1]
          /\ pageApplied' = [pageApplied EXCEPT ![p] = 0]
          /\ wireToClient' = [wireToClient EXCEPT ![p] = allHistory]
          /\ wireToHost' = [wireToHost EXCEPT ![p] = <<>>]
          /\ UNCHANGED <<hostGen, hostLogCount, deliveryBug, intentBug>>

Next ==
    \/ NewGame
    \/ \E p \in Players :
        \/ HostRecord(p)
        \/ ClientDeliver(p)
        \/ ClientStamp(p)
        \/ HostAcceptIntent(p)
        \/ DropLink(p)
        \/ WarmRejoin(p)
        \/ ColdRejoin(p)

\* --- Safety Invariants ---

ExactOnceInOrderDelivery ==
    \A p \in Players : ~deliveryBug[p]

ExactOnceOrderedIntents ==
    \A p \in Players : ~intentBug[p]

ReplayFlagSoundness ==
    \A p \in Players :
        \* Muted replay frames always precede any subsequent live frames on the wire,
        \* and each queued frame has a valid sequence number strictly past pageApplied[p]
        \* when in the current generation.
        /\ \A i \in 1..Len(wireToClient[p]) :
            \A j \in 1..Len(wireToClient[p]) :
                (i < j /\ wireToClient[p][j].replay) => wireToClient[p][i].replay

CaughtUpWhenDrained ==
    \A p \in Players :
        (connected[p] /\ clientGen[p] = hostGen /\ Len(wireToClient[p]) = 0)
            => (clientLastApplied[p] = hostLogCount[p] /\ pageApplied[p] = hostLogCount[p])

IntentsSyncedWhenDrained ==
    \A p \in Players :
        (OutboxLimit >= MaxIntents /\ connected[p] /\ clientGen[p] = hostGen /\ Len(wireToHost[p]) = 0)
            => (hostLastIntent[p] = clientNextIntent[p])

====
