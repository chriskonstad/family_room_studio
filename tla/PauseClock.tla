---- MODULE PauseClock ----
(*
 * Formal specification of tools/sdk/table-sdk.js (installTimerShim) +
 * tools/sdk/fr-game.js (FR.clock) across pauses, resumes, host clock streaming,
 * and cold history rebuilds.
 *
 * Proves:
 *   1. GameNow == (paused ? pausedSince : wallTime) - pausedTotal equals exact
 *      cumulative unpaused elapsed time, never creeping during pauses.
 *   2. One-shot timers armed for delay D never fire while paused and never fire
 *      early or late in game time across arbitrary pause/resume cycles.
 *   3. A live phone's extrapolated FR.clock matches the host's game clock across pauses.
 *   4. After a cold history replay burst at any later moment, a rebuilt phone's
 *      extrapolated clock lags hostClockNow by at most StreamPeriod.
 *)
EXTENDS Naturals

CONSTANTS
    MaxWall,
    TimerDelay,
    StreamPeriod

VARIABLES
    wallTime,
    trueGameTime,
    paused,
    pausedSince,
    pausedTotal,
    timerArmed,
    timerStartGame,
    timerDueWall,
    timerRemaining,
    timerFiredBad,
    hostClockNow,
    sinceLastStream,
    lastStreamedNow,
    phoneNowMs,
    phoneSeenGameNow,
    rebuiltActive,
    rebuiltNowMs,
    rebuiltSeenGameNow

vars == <<
    wallTime, trueGameTime, paused, pausedSince, pausedTotal,
    timerArmed, timerStartGame, timerDueWall, timerRemaining, timerFiredBad,
    hostClockNow, sinceLastStream, lastStreamedNow,
    phoneNowMs, phoneSeenGameNow,
    rebuiltActive, rebuiltNowMs, rebuiltSeenGameNow
>>

GameNow ==
    (IF paused THEN pausedSince ELSE wallTime) - pausedTotal

PhoneExtrapolatedNow ==
    phoneNowMs + (GameNow - phoneSeenGameNow)

RebuiltExtrapolatedNow ==
    rebuiltNowMs + (GameNow - rebuiltSeenGameNow)

TypeOK ==
    /\ wallTime \in 0..MaxWall
    /\ trueGameTime \in 0..MaxWall
    /\ paused \in BOOLEAN
    /\ pausedSince \in 0..MaxWall
    /\ pausedTotal \in 0..MaxWall
    /\ timerArmed \in BOOLEAN
    /\ timerStartGame \in 0..MaxWall
    /\ timerDueWall \in 0..(MaxWall + TimerDelay)
    /\ timerRemaining \in 0..TimerDelay
    /\ timerFiredBad \in BOOLEAN
    /\ hostClockNow \in 0..MaxWall
    /\ sinceLastStream \in 0..StreamPeriod
    /\ lastStreamedNow \in 0..MaxWall
    /\ phoneNowMs \in 0..MaxWall
    /\ phoneSeenGameNow \in 0..MaxWall
    /\ rebuiltActive \in BOOLEAN
    /\ rebuiltNowMs \in 0..MaxWall
    /\ rebuiltSeenGameNow \in 0..MaxWall

Init ==
    /\ wallTime = 0
    /\ trueGameTime = 0
    /\ paused = FALSE
    /\ pausedSince = 0
    /\ pausedTotal = 0
    /\ timerArmed = TRUE
    /\ timerStartGame = 0
    /\ timerDueWall = TimerDelay
    /\ timerRemaining = TimerDelay
    /\ timerFiredBad = FALSE
    /\ hostClockNow = 0
    /\ sinceLastStream = 0
    /\ lastStreamedNow = 0
    /\ phoneNowMs = 0
    /\ phoneSeenGameNow = 0
    /\ rebuiltActive = FALSE
    /\ rebuiltNowMs = 0
    /\ rebuiltSeenGameNow = 0

(*
 * Pause the table (installTimerShim.setPaused(true)):
 * Records pausedSince = wallTime and snapshots remaining = Max(0, due - wallTime).
 *)
Pause ==
    /\ ~paused
    /\ paused' = TRUE
    /\ pausedSince' = wallTime
    /\ timerRemaining' =
          IF timerArmed THEN
              IF timerDueWall >= wallTime THEN timerDueWall - wallTime ELSE 0
          ELSE 0
    /\ UNCHANGED <<
          wallTime, trueGameTime, pausedTotal,
          timerArmed, timerStartGame, timerDueWall, timerFiredBad,
          hostClockNow, sinceLastStream, lastStreamedNow,
          phoneNowMs, phoneSeenGameNow,
          rebuiltActive, rebuiltNowMs, rebuiltSeenGameNow
       >>

(*
 * Resume the table (installTimerShim.setPaused(false)):
 * Accumulates pausedTotal += wallTime - pausedSince and rearms due = wallTime + remaining.
 *)
Resume ==
    /\ paused
    /\ paused' = FALSE
    /\ pausedTotal' = pausedTotal + (wallTime - pausedSince)
    /\ timerDueWall' = IF timerArmed THEN wallTime + timerRemaining ELSE 0
    /\ UNCHANGED <<
          wallTime, trueGameTime, pausedSince,
          timerArmed, timerStartGame, timerRemaining, timerFiredBad,
          hostClockNow, sinceLastStream, lastStreamedNow,
          phoneNowMs, phoneSeenGameNow,
          rebuiltActive, rebuiltNowMs, rebuiltSeenGameNow
       >>

(*
 * Advance wall clock by 1 unit.
 * - While paused: wallTime advances, trueGameTime and hostClockNow stay frozen!
 * - While unpaused: cannot advance past a due timer without firing it first, nor past
 *   StreamPeriod without streaming the host clock.
 *)
WallTick ==
    /\ wallTime < MaxWall
    /\ (~paused /\ timerArmed) => (wallTime < timerDueWall)
    /\ (~paused) => (sinceLastStream < StreamPeriod)
    /\ wallTime' = wallTime + 1
    /\ IF paused THEN
          /\ UNCHANGED <<
                trueGameTime, paused, pausedSince, pausedTotal,
                timerArmed, timerStartGame, timerDueWall, timerRemaining, timerFiredBad,
                hostClockNow, sinceLastStream, lastStreamedNow,
                phoneNowMs, phoneSeenGameNow,
                rebuiltActive, rebuiltNowMs, rebuiltSeenGameNow
             >>
       ELSE
          LET nextGame == trueGameTime + 1
              nextSince == sinceLastStream + 1
              doStream == (nextSince = StreamPeriod)
          IN /\ trueGameTime' = nextGame
             /\ hostClockNow' = nextGame
             /\ IF doStream THEN
                    /\ sinceLastStream' = 0
                    /\ lastStreamedNow' = nextGame
                    /\ phoneNowMs' = nextGame
                    /\ phoneSeenGameNow' = nextGame
                    /\ rebuiltNowMs' = IF rebuiltActive THEN nextGame ELSE rebuiltNowMs
                    /\ rebuiltSeenGameNow' = IF rebuiltActive THEN nextGame ELSE rebuiltSeenGameNow
                ELSE
                    /\ sinceLastStream' = nextSince
                    /\ UNCHANGED <<lastStreamedNow, phoneNowMs, phoneSeenGameNow, rebuiltNowMs, rebuiltSeenGameNow>>
             /\ UNCHANGED <<
                   paused, pausedSince, pausedTotal,
                   timerArmed, timerStartGame, timerDueWall, timerRemaining, timerFiredBad,
                   rebuiltActive
                >>

(*
 * Host publishes a game-event broadcast at the current instant (stamping hostClockNow).
 *)
HostPublishNow ==
    /\ ~paused
    /\ sinceLastStream > 0
    /\ sinceLastStream' = 0
    /\ lastStreamedNow' = hostClockNow
    /\ phoneNowMs' = hostClockNow
    /\ phoneSeenGameNow' = GameNow
    /\ rebuiltNowMs' = IF rebuiltActive THEN hostClockNow ELSE rebuiltNowMs
    /\ rebuiltSeenGameNow' = IF rebuiltActive THEN GameNow ELSE rebuiltSeenGameNow
    /\ UNCHANGED <<
          wallTime, trueGameTime, paused, pausedSince, pausedTotal,
          timerArmed, timerStartGame, timerDueWall, timerRemaining, timerFiredBad,
          hostClockNow, rebuiltActive
       >>

(*
 * Due timer fires while unpaused at wallTime == timerDueWall.
 *)
FireTimer ==
    /\ ~paused
    /\ timerArmed
    /\ wallTime = timerDueWall
    /\ timerArmed' = FALSE
    /\ timerRemaining' = 0
    /\ timerFiredBad' = (timerFiredBad \/ (trueGameTime /= timerStartGame + TimerDelay))
    /\ UNCHANGED <<
          wallTime, trueGameTime, paused, pausedSince, pausedTotal,
          timerStartGame, timerDueWall,
          hostClockNow, sinceLastStream, lastStreamedNow,
          phoneNowMs, phoneSeenGameNow,
          rebuiltActive, rebuiltNowMs, rebuiltSeenGameNow
       >>

(*
 * Cold rebuild of a phone from the message log at the current moment:
 * Replays every historical broadcast in one burst, so the last `state.now` it sees
 * is `lastStreamedNow`, anchored at current `GameNow`.
 *)
ColdRebuildPhone ==
    /\ ~rebuiltActive
    /\ rebuiltActive' = TRUE
    /\ rebuiltNowMs' = lastStreamedNow
    /\ rebuiltSeenGameNow' = GameNow
    /\ UNCHANGED <<
          wallTime, trueGameTime, paused, pausedSince, pausedTotal,
          timerArmed, timerStartGame, timerDueWall, timerRemaining, timerFiredBad,
          hostClockNow, sinceLastStream, lastStreamedNow,
          phoneNowMs, phoneSeenGameNow
       >>

Next ==
    \/ Pause
    \/ Resume
    \/ WallTick
    \/ HostPublishNow
    \/ FireTimer
    \/ ColdRebuildPhone

\* --- Safety Invariants ---

GameTimeExact ==
    GameNow = trueGameTime

TimerAccuracyAcrossPauses ==
    /\ ~timerFiredBad
    /\ (timerArmed /\ ~paused) => (timerDueWall - wallTime = (timerStartGame + TimerDelay) - trueGameTime)
    /\ (timerArmed /\ paused)  => (timerRemaining = (timerStartGame + TimerDelay) - trueGameTime)

LivePhoneClockExact ==
    PhoneExtrapolatedNow = hostClockNow

ColdRebuildDriftBounded ==
    rebuiltActive =>
        /\ RebuiltExtrapolatedNow <= hostClockNow
        /\ (hostClockNow - RebuiltExtrapolatedNow) <= StreamPeriod

====
