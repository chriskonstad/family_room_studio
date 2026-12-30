---- MODULE SessionProtocol ----
(*
 * Formal specification of HostSession × ClientSession × SharedScreen
 * (GameEngine/GameEngine/Shell/HostSession.swift & GameEngine/Shared/ClientSession.swift).
 *
 * Models room lifecycle across lobby, bundle transfer over p2p, in-game play,
 * app background/foreground (.away / .back within AppLifecycleGuard's live-socket
 * window), socket drops & seat-preserving reconnects, mid-game explicit leaves,
 * rematches, return-to-lobby, mid-game switchGame, stopWaiting, and shared TV screens.
 *
 * A joiner whose game PAGE dies (iOS kills the web process of a sleeping phone) drops its
 * own socket and rejoins cold: SocketDrop then ClientReconnect, nothing new. The host's
 * page dying changes nothing here (FRRunner.tla: HostRebuild). The host's whole APP being
 * killed and resumed is HostCrashRestore.
 *
 * The boolean constants FixAwayLobbyBug, FixBundleFetchPauseBug, FixSwitchGameLeftBug,
 * FixBundleFailBug and FixBackgroundRejoinBug toggle the protocol fixes discovered by formal modeling (and
 * review of what the model left out):
 *   - Setting any of them to FALSE causes warpspec to produce a minimal counterexample
 *     violating NoWedgedLobbyWhenAllReady, NoActivePlayWhilePlayerNotReady,
 *     NoZombieLeftInLobby or HonestLoadingHold.
 *   - With all of them TRUE, every safety invariant holds across the complete state space.
 *)
EXTENDS Naturals

CONSTANTS
    Joiners,
    Bundles,
    MaxGen,
    FixAwayLobbyBug,
    FixBundleFetchPauseBug,
    FixSwitchGameLeftBug,
    FixBundleFailBug,
    FixBackgroundRejoinBug

VARIABLES
    hostPhase,
    hostBundle,
    hostGen,
    hostHasResult,
    hostSelfAway,
    seated,
    waitingReason,
    clientPhase,
    clientSeat,
    clientConn,
    clientBg,
    clientSentAway,
    clientCachedBundles,
    screenState,
    screenApproved,
    screenSawPrivate

vars == <<
    hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway,
    seated, waitingReason,
    clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
    screenState, screenApproved, screenSawPrivate
>>

HostPhases   == {"lobby", "inGame", "ended"}
WaitReasons  == {"none", "away", "lost", "left", "loading"}
ClientPhases == {"browsing", "inLobby", "fetchingBundle", "inGame", "ended"}
ConnStates   == {"down", "up"}
ScreenStates == {"off", "pending", "attached", "denied"}

HostPaused ==
    \/ hostSelfAway
    \/ \E p \in seated : waitingReason[p] /= "none"

CanStart ==
    /\ hostPhase = "lobby"
    /\ seated /= {}
    /\ ~hostSelfAway
    /\ \A p \in seated : waitingReason[p] = "none"

TypeOK ==
    /\ hostPhase \in HostPhases
    /\ hostBundle \in Bundles
    /\ hostGen \in 0..MaxGen
    /\ hostHasResult \in BOOLEAN
    /\ hostSelfAway \in BOOLEAN
    /\ seated \in SUBSET Joiners
    /\ waitingReason \in [Joiners -> WaitReasons]
    /\ clientPhase \in [Joiners -> ClientPhases]
    /\ clientSeat \in [Joiners -> ({"none"} \cup Joiners)]
    /\ clientConn \in [Joiners -> ConnStates]
    /\ clientBg \in [Joiners -> BOOLEAN]
    /\ clientSentAway \in [Joiners -> BOOLEAN]
    /\ clientCachedBundles \in [Joiners -> SUBSET Bundles]
    /\ screenState \in ScreenStates
    /\ screenApproved \in BOOLEAN
    /\ screenSawPrivate \in BOOLEAN

Init ==
    /\ hostPhase = "lobby"
    /\ \E b \in Bundles : hostBundle = b
    /\ hostGen = 0
    /\ hostHasResult = FALSE
    /\ hostSelfAway = FALSE
    /\ seated = {}
    /\ waitingReason = [p \in Joiners |-> "none"]
    /\ clientPhase = [p \in Joiners |-> "browsing"]
    /\ clientSeat = [p \in Joiners |-> "none"]
    /\ clientConn = [p \in Joiners |-> "down"]
    /\ clientBg = [p \in Joiners |-> FALSE]
    /\ clientSentAway = [p \in Joiners |-> FALSE]
    \* Non-deterministically allow joiners to start with some, all, or zero bundles cached
    \* (models GE_EMPTY_LIBRARY=1 / imported zip / mixed versions).
    /\ clientCachedBundles \in [Joiners -> SUBSET Bundles]
    /\ screenState = "off"
    /\ screenApproved = FALSE
    /\ screenSawPrivate = FALSE

(*
 * A fresh player joins in the lobby and is assigned their seat.
 *)
JoinLobby(p) ==
    /\ hostPhase = "lobby"
    /\ p \notin seated
    /\ clientPhase[p] = "browsing"
    /\ clientSeat[p] = "none"
    /\ clientConn[p] = "down"
    /\ ~clientBg[p]
    /\ seated' = seated \cup {p}
    /\ waitingReason' = [waitingReason EXCEPT ![p] = "none"]
    /\ clientPhase' = [clientPhase EXCEPT ![p] = "inLobby"]
    /\ clientSeat' = [clientSeat EXCEPT ![p] = p]
    /\ clientConn' = [clientConn EXCEPT ![p] = "up"]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway,
          clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host taps Start Game: roster locks, generation increments, connected joiners either
 * enter .inGame directly (bundle cached) or enter .fetchingBundle and send .bundleRequest.
 *)
StartGame ==
    /\ CanStart
    /\ hostGen < MaxGen
    /\ hostPhase' = "inGame"
    /\ hostGen' = hostGen + 1
    /\ hostHasResult' = FALSE
    /\ clientPhase' = [p \in Joiners |->
          IF p \in seated /\ clientConn[p] = "up" THEN
              IF hostBundle \in clientCachedBundles[p] THEN "inGame" ELSE "fetchingBundle"
          ELSE clientPhase[p]]
    /\ waitingReason' = [p \in Joiners |->
          IF p \in seated /\ clientConn[p] = "up" /\ hostBundle \notin clientCachedBundles[p] THEN
              IF FixBundleFetchPauseBug THEN "loading" ELSE waitingReason[p]
          ELSE waitingReason[p]]
    /\ UNCHANGED <<
          hostBundle, hostSelfAway, seated,
          clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Client finishes receiving bundleFile..bundleEnd and installs hostBundle.
 * If foregrounded, sends .back to clear "loading"; if backgrounded, sends .away so
 * the table stays paused ("away") until the player returns to foreground!
 *)
CompleteBundleFetch(p) ==
    /\ clientConn[p] = "up"
    /\ clientPhase[p] = "fetchingBundle"
    /\ clientCachedBundles' = [clientCachedBundles EXCEPT ![p] = @ \cup {hostBundle}]
    /\ clientPhase' = [clientPhase EXCEPT ![p] = IF hostPhase = "inGame" THEN "inGame" ELSE "inLobby"]
    /\ waitingReason' = [waitingReason EXCEPT ![p] =
          IF FixBundleFetchPauseBug /\ @ = "loading" THEN
              IF FixAwayLobbyBug /\ clientBg[p] THEN "away" ELSE "none"
          ELSE @]
    /\ clientSentAway' = [clientSentAway EXCEPT ![p] =
          IF FixBundleFetchPauseBug /\ FixAwayLobbyBug /\ clientBg[p] THEN TRUE ELSE @]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
          clientSeat, clientConn, clientBg,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * The transfer fails (a manifest that won't decode, an install that throws). The client
 * retries the request (no visible change: still fetchingBundle — the model's stutter);
 * when it gives up it shows the failure and CLOSES its socket, so HostSession's drop
 * handling turns the "loading" hold into "lost" and the host can see who is missing.
 * Without the fix the page said "transfer failed" with the socket still open, and the
 * host held the seat as "loading" — the table paused — until someone tapped Stop Waiting.
 *)
FailBundleFetch(p) ==
    /\ clientConn[p] = "up"
    /\ clientPhase[p] = "fetchingBundle"
    /\ clientPhase' = [clientPhase EXCEPT ![p] = "ended"]
    /\ IF FixBundleFailBug THEN
          /\ clientConn' = [clientConn EXCEPT ![p] = "down"]
          /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FALSE]
          /\ waitingReason' = [waitingReason EXCEPT ![p] =
                IF @ = "none" \/ @ = "loading" THEN "lost" ELSE @]
       ELSE
          UNCHANGED <<clientConn, clientSentAway, waitingReason>>
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
          clientSeat, clientBg, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Player backgrounds app: AppLifecycleGuard buys ~30s with socket still up.
 * With FixAwayLobbyBug: ClientSession sends .away in ANY seated phase (inLobby,
 * fetchingBundle, inGame) and HostSession holds the seat as "away" (updating "loading"
 * -> "away" if needed, or holding in lobby so a game cannot start while a player is away).
 * Without FixAwayLobbyBug (original code): only sends .away when clientPhase = "inGame"
 * and hostPhase = "inGame".
 *)
ClientBackground(p) ==
    /\ ~clientBg[p]
    /\ p \in seated
    /\ clientPhase[p] \in {"inLobby", "fetchingBundle", "inGame"}
    /\ LET sendsAway == IF FixAwayLobbyBug
                        THEN (clientConn[p] = "up")
                        ELSE (clientConn[p] = "up" /\ clientPhase[p] = "inGame")
           hostAcceptsAway == IF FixAwayLobbyBug
                              THEN (hostPhase \in {"lobby", "inGame"})
                              ELSE (hostPhase = "inGame")
       IN /\ clientBg' = [clientBg EXCEPT ![p] = TRUE]
          /\ clientSentAway' = [clientSentAway EXCEPT ![p] = (@ \/ sendsAway)]
          /\ waitingReason' = [waitingReason EXCEPT ![p] =
                IF sendsAway /\ hostAcceptsAway /\ (@ = "none" \/ @ = "loading") THEN "away" ELSE @]
          /\ UNCHANGED <<
                hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
                clientPhase, clientSeat, clientConn, clientCachedBundles,
                screenState, screenApproved, screenSawPrivate
             >>

(*
 * Player returns to foreground while socket is STILL alive (within ~30s grace window).
 * With FixAwayLobbyBug: ClientSession unconditionally sends .back on a live player socket
 * (unless still fetchingBundle, where CompleteBundleFetch will send .back when ready!).
 * Without FixAwayLobbyBug: ClientSession only sends .back if clientPhase[p] = "inGame".
 *)
ClientForegroundAliveSocket(p) ==
    /\ clientBg[p]
    /\ clientConn[p] = "up"
    /\ clientBg' = [clientBg EXCEPT ![p] = FALSE]
    /\ LET stillLoading == (FixBundleFetchPauseBug /\ clientPhase[p] = "fetchingBundle")
           sendsBack == IF FixAwayLobbyBug
                        THEN ~stillLoading
                        ELSE (clientPhase[p] = "inGame")
       IN /\ clientSentAway' = [clientSentAway EXCEPT ![p] = IF sendsBack THEN FALSE ELSE @]
          /\ waitingReason' = [waitingReason EXCEPT ![p] =
                IF stillLoading /\ @ = "away" THEN "loading"
                ELSE IF sendsBack /\ @ = "away" THEN "none"
                ELSE @]
          /\ UNCHANGED <<
                hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
                clientPhase, clientSeat, clientConn, clientCachedBundles,
                screenState, screenApproved, screenSawPrivate
             >>

(*
 * Socket drops (Wi-Fi blip, iOS suspends backgrounded app, or app killed).
 * Host holds the seat; first waitingReason sticks unless it was "loading", which becomes "lost".
 *)
SocketDrop(p) ==
    /\ clientConn[p] = "up"
    /\ p \in seated
    /\ clientConn' = [clientConn EXCEPT ![p] = "down"]
    /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FALSE]
    /\ waitingReason' = [waitingReason EXCEPT ![p] =
          IF @ = "none" \/ @ = "loading" THEN "lost" ELSE @]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
          clientPhase, clientSeat, clientBg, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Disconnected player reconnects in foreground (warm socket redial or cold app relaunch
 * claiming savedSeat).
 *)
ClientReconnect(p) ==
    /\ clientConn[p] = "down"
    /\ clientSeat[p] = p
    /\ IF hostPhase = "ended" \/ p \notin seated THEN
          /\ clientBg' = [clientBg EXCEPT ![p] = FALSE]
          /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FALSE]
          /\ clientPhase' = [clientPhase EXCEPT ![p] = "ended"]
          /\ clientSeat' = [clientSeat EXCEPT ![p] = "none"]
          /\ UNCHANGED <<
                hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway,
                seated, waitingReason, clientConn, clientCachedBundles,
                screenState, screenApproved, screenSawPrivate
             >>
       ELSE
          /\ clientBg' = [clientBg EXCEPT ![p] = FALSE]
          /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FALSE]
          /\ clientConn' = [clientConn EXCEPT ![p] = "up"]
          /\ IF hostPhase = "lobby" THEN
                /\ waitingReason' = [waitingReason EXCEPT ![p] = "none"]
                /\ clientPhase' = [clientPhase EXCEPT ![p] = "inLobby"]
             ELSE \* hostPhase = "inGame"
                IF hostBundle \in clientCachedBundles[p] THEN
                    /\ waitingReason' = [waitingReason EXCEPT ![p] = "none"]
                    /\ clientPhase' = [clientPhase EXCEPT ![p] = "inGame"]
                ELSE
                    /\ clientPhase' = [clientPhase EXCEPT ![p] = "fetchingBundle"]
                    /\ waitingReason' = [waitingReason EXCEPT ![p] =
                          IF FixBundleFetchPauseBug THEN "loading" ELSE "none"]
          /\ UNCHANGED <<
                hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
                clientSeat, clientCachedBundles,
                screenState, screenApproved, screenSawPrivate
             >>

(*
 * The same, but the app is still in the BACKGROUND: the link died and was redialled inside
 * the ~30s grace window (the host's own phone blinked, wifi roamed). A rejoin clears the
 * hold, so without the fix the table played on with nobody looking at that phone: the
 * client must say `.away` again on the new socket.
 *)
ClientReconnectInBackground(p) ==
    /\ clientConn[p] = "down"
    /\ clientSeat[p] = p
    /\ clientBg[p]
    /\ p \in seated
    /\ hostPhase \in {"lobby", "inGame"}
    /\ clientConn' = [clientConn EXCEPT ![p] = "up"]
    /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FixBackgroundRejoinBug]
    /\ LET missing == hostPhase = "inGame" /\ hostBundle \notin clientCachedBundles[p]
       IN /\ clientPhase' = [clientPhase EXCEPT ![p] =
                IF hostPhase = "lobby" THEN "inLobby" ELSE IF missing THEN "fetchingBundle" ELSE "inGame"]
          /\ waitingReason' = [waitingReason EXCEPT ![p] =
                IF FixBackgroundRejoinBug THEN "away" ELSE IF missing THEN "loading" ELSE "none"]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated,
          clientSeat, clientBg, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * The host's app is killed (swiped away, jetsammed) and the host taps Resume. The room
 * comes back from disk under the same name and token: same seats, same game, a NEW link
 * generation (so no phone can mistake the restored stream for the one it had), and every
 * joiner's seat held until their phone, which has been redialling all along, is back.
 *)
HostCrashRestore ==
    /\ hostPhase \in {"lobby", "inGame"}
    /\ hostPhase = "inGame" => hostGen < MaxGen
    /\ hostGen' = IF hostPhase = "inGame" THEN hostGen + 1 ELSE hostGen
    /\ hostSelfAway' = FALSE
    /\ waitingReason' = [p \in Joiners |->
          IF p \in seated THEN (IF waitingReason[p] = "left" THEN "left" ELSE "lost") ELSE "none"]
    /\ clientConn' = [p \in Joiners |-> "down"]
    /\ clientSentAway' = [p \in Joiners |-> FALSE]
    /\ screenState' = "off"
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostHasResult, seated,
          clientPhase, clientSeat, clientBg, clientCachedBundles,
          screenApproved, screenSawPrivate
       >>

(*
 * Player explicitly taps "Leave" (forgets savedSeat).
 * In lobby: seat freed immediately. Mid-game: seat held as "left" until host returns to lobby.
 *
 * A game the host sent is BORROWED, not installed: the phone plays it from a side folder
 * and never writes it over its own library, and leaving throws the borrowed copies away
 * (ClientSession.shutdown -> GameLibrary.clearBorrowed). What survives is the library,
 * which may already hold any of them (built in, imported, or saved from a host on
 * purpose), so the model keeps an arbitrary subset. Joining again re-fetches the rest.
 *)
ClientLeaveExplicit(p) ==
    /\ clientConn[p] = "up"
    /\ p \in seated
    /\ clientConn' = [clientConn EXCEPT ![p] = "down"]
    /\ clientSeat' = [clientSeat EXCEPT ![p] = "none"]
    /\ clientPhase' = [clientPhase EXCEPT ![p] = "browsing"]
    /\ clientBg' = [clientBg EXCEPT ![p] = FALSE]
    /\ clientSentAway' = [clientSentAway EXCEPT ![p] = FALSE]
    /\ IF hostPhase = "inGame" THEN
          /\ seated' = seated
          /\ waitingReason' = [waitingReason EXCEPT ![p] = "left"]
       ELSE
          /\ seated' = seated \ {p}
          /\ waitingReason' = [waitingReason EXCEPT ![p] = "none"]
    /\ \E kept \in SUBSET clientCachedBundles[p] :
          clientCachedBundles' = [clientCachedBundles EXCEPT ![p] = kept]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host backgrounds / foregrounds its own app mid-game.
 *)
HostStepAway ==
    /\ hostPhase = "inGame"
    /\ ~hostSelfAway
    /\ hostSelfAway' = TRUE
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

HostStepBack ==
    /\ hostSelfAway
    /\ hostSelfAway' = FALSE
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host game finishes normally (only possible while unpaused!).
 *)
HostGameEnds ==
    /\ hostPhase = "inGame"
    /\ ~hostHasResult
    /\ ~HostPaused
    /\ hostHasResult' = TRUE
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host taps Play Again / Restart (rematch of current bundle; pause survives).
 *)
HostRestart ==
    /\ hostPhase = "inGame"
    /\ hostGen < MaxGen
    /\ hostGen' = hostGen + 1
    /\ hostHasResult' = FALSE
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host returns to lobby (Back to Lobby / End this game).
 * Evicts explicitly "left" seats; clears "loading" holds since no game is running.
 *)
HostReturnToLobby ==
    /\ hostPhase = "inGame"
    /\ hostPhase' = "lobby"
    /\ hostHasResult' = FALSE
    /\ hostSelfAway' = FALSE
    /\ seated' = {p \in seated : waitingReason[p] /= "left"}
    /\ waitingReason' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] = "left" THEN "none"
          ELSE IF waitingReason[p] = "loading" THEN
              (IF clientBg[p] THEN "away" ELSE "none")
          ELSE waitingReason[p]]
    /\ clientPhase' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "left" /\ clientConn[p] = "up" THEN "inLobby"
          ELSE clientPhase[p]]
    /\ UNCHANGED <<
          hostBundle, hostGen,
          clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Host picks "Choose Another Game" (from lobby or directly from in-game menu).
 * Bug #3: Without FixSwitchGameLeftBug, switchGame forgot to evict "left" players!
 *)
HostSwitchGame(b) ==
    /\ hostPhase \in {"lobby", "inGame"}
    /\ b /= hostBundle
    /\ hostBundle' = b
    /\ hostPhase' = "lobby"
    /\ hostHasResult' = FALSE
    /\ hostSelfAway' = FALSE
    /\ seated' = {p \in seated : ~(FixSwitchGameLeftBug /\ waitingReason[p] = "left")}
    /\ waitingReason' = [p \in Joiners |->
          IF p \in seated /\ FixSwitchGameLeftBug /\ waitingReason[p] = "left" THEN "none"
          ELSE IF FixBundleFetchPauseBug /\ waitingReason[p] = "loading" THEN
              (IF clientBg[p] THEN "away" ELSE "none")
          ELSE waitingReason[p]]
    /\ clientPhase' = [p \in Joiners |->
          IF p \in seated /\ ~(FixSwitchGameLeftBug /\ waitingReason[p] = "left") /\ clientConn[p] = "up" THEN "inLobby"
          ELSE clientPhase[p]]
    /\ UNCHANGED <<
          hostGen,
          clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Lobby only: Host taps "Stop Waiting" to release seats held for absent players.
 * Must also close/end any still-open socket (e.g., an "away" backgrounded phone) so
 * no client remains connected believing it holds a ghost seat.
 *)
HostStopWaiting ==
    /\ hostPhase = "lobby"
    /\ \E p \in seated : waitingReason[p] /= "none"
    /\ seated' = {p \in seated : waitingReason[p] = "none"}
    /\ waitingReason' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "none" THEN "none" ELSE waitingReason[p]]
    /\ clientConn' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "none" THEN "down" ELSE clientConn[p]]
    /\ clientSeat' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "none" /\ clientConn[p] = "up" THEN "none" ELSE clientSeat[p]]
    /\ clientPhase' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "none" /\ clientConn[p] = "up" THEN "ended" ELSE clientPhase[p]]
    /\ clientSentAway' = [p \in Joiners |->
          IF p \in seated /\ waitingReason[p] /= "none" THEN FALSE ELSE clientSentAway[p]]
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway,
          clientBg, clientCachedBundles,
          screenState, screenApproved, screenSawPrivate
       >>

(*
 * Shared Screen (Apple TV / iPad) actions: never holds a seat, never pauses,
 * auto-attaches on reconnect once approved, and never sees private player sends.
 *)
ScreenConnect ==
    /\ hostPhase \in {"lobby", "inGame"}
    /\ screenState = "off"
    /\ screenState' = IF screenApproved THEN "attached" ELSE "pending"
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenApproved, screenSawPrivate
       >>

HostAllowScreen ==
    /\ screenState = "pending"
    /\ screenState' = "attached"
    /\ screenApproved' = TRUE
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenSawPrivate
       >>

HostDenyScreen ==
    /\ screenState = "pending"
    /\ screenState' = "denied"
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenApproved, screenSawPrivate
       >>

ScreenDrop ==
    /\ screenState \in {"pending", "attached", "denied"}
    /\ screenState' = "off"
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenApproved, screenSawPrivate
       >>

(*
 * Host sends a private message to a seated player p: by construction (lookup by playerId),
 * screens are unreachable, so screenSawPrivate remains FALSE.
 *)
HostPrivateSend(p) ==
    /\ hostPhase = "inGame"
    /\ p \in seated
    /\ screenSawPrivate' = screenSawPrivate
    /\ UNCHANGED <<
          hostPhase, hostBundle, hostGen, hostHasResult, hostSelfAway, seated, waitingReason,
          clientPhase, clientSeat, clientConn, clientBg, clientSentAway, clientCachedBundles,
          screenState, screenApproved
       >>

Next ==
    \/ StartGame
    \/ HostStepAway
    \/ HostStepBack
    \/ HostGameEnds
    \/ HostRestart
    \/ HostReturnToLobby
    \/ HostStopWaiting
    \/ HostCrashRestore
    \/ ScreenConnect
    \/ HostAllowScreen
    \/ HostDenyScreen
    \/ ScreenDrop
    \/ \E b \in Bundles : HostSwitchGame(b)
    \/ \E p \in Joiners :
        \/ JoinLobby(p)
        \/ CompleteBundleFetch(p)
        \/ FailBundleFetch(p)
        \/ ClientBackground(p)
        \/ ClientForegroundAliveSocket(p)
        \/ SocketDrop(p)
        \/ ClientReconnect(p)
        \/ ClientReconnectInBackground(p)
        \/ ClientLeaveExplicit(p)
        \/ HostPrivateSend(p)

\* --- Safety Invariants ---

\* 1. Play never proceeds unpaused while any seated player lacks a live, foreground, bundle-loaded game page.
NoActivePlayWhilePlayerNotReady ==
    (hostPhase = "inGame" /\ ~hostHasResult) =>
        ((\E p \in seated :
            \/ clientConn[p] /= "up"
            \/ clientPhase[p] /= "inGame"
            \/ clientBg[p])
         => HostPaused)

\* 2. The lobby is never wedged waiting on a player who is connected and in the foreground.
NoWedgedLobbyWhenAllReady ==
    (hostPhase = "lobby" /\ ~hostSelfAway) =>
        (\A p \in seated :
            (clientConn[p] = "up" /\ ~clientBg[p]) => waitingReason[p] = "none")

\* 3. No zombie "left" or "loading" hold survives into the lobby.
NoZombieLeftInLobby ==
    (hostPhase = "lobby") =>
        (\A p \in Joiners : waitingReason[p] \notin {"left", "loading"})

\* 3b. A seat held as "loading" belongs to a phone that is still loading it.
HonestLoadingHold ==
    \A p \in Joiners : waitingReason[p] = "loading" =>
        (clientConn[p] = "up" /\ clientPhase[p] = "fetchingBundle")

\* 4. No connected active client holds a ghost seat outside the host's roster.
NoGhostSeatedClient ==
    \A p \in Joiners :
        (clientConn[p] = "up" /\ clientPhase[p] \in {"inLobby", "fetchingBundle", "inGame"})
            => (p \in seated /\ clientSeat[p] = p)

\* 5. Unseated players never block the table, and screens never see private state.
ScreenAndWaitSoundness ==
    /\ ~screenSawPrivate
    /\ \A p \in Joiners : (waitingReason[p] /= "none") => (p \in seated)

====
