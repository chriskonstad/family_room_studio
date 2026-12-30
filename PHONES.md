# Test it on your phone, with friends

The Studio tells you whether your game works. The people around the table tell you
whether it's fun, and that takes real phones. Getting a game from the Studio onto
them takes about a minute, and **only one phone needs the file**: whoever hosts.
Everyone who joins gets the game from the host's phone.

## What you need

- **Family Room on every phone.** It's [free on the App Store](https://apps.apple.com/app/id6792999002).
  No account, nothing to sign in to.
- **A `.zip` of your game.** Step 1 makes one.
- **Everyone in the same room**, on the same Wi-Fi. If the network won't let
  phones see each other (guest, hotel and office Wi-Fi often won't), turn Wi-Fi
  off on every phone and they connect to each other directly.

## 1. Make the zip

In the Studio, open your game folder and click **Export .zip**. It writes
`<id>@<version>.zip`, which is exactly what the app imports. Use the
[hosted Studio](https://studio.familyroom.konstad.me) or your own checkout
(see [the Studio](playtest/README.md)).

Zipping the folder yourself works too. The zip needs `manifest.json` and your
entry file (usually `index.html`), either at the top level or inside a single
folder.

If you have node, check the zip before it goes anywhere near a phone:

```sh
node validate.mjs mygame.zip
```

## 2. Put it on the host's phone

Any way of moving a file onto an iPhone works, as long as the zip ends up in the
**Files** app:

- **AirDrop** it from a Mac.
- **Message or email it to yourself**, open the attachment and save it to Files.
- **iCloud Drive, Google Drive, Dropbox**: anything that shows up in Files.
- **Downloaded it on the phone?** Safari saves downloads to Files → Downloads.

Then open Family Room and tap **Add**, at the top right of the game list, and pick
the zip. Your game joins the list next to the built-in games. If the app can't use
the file, it says what's wrong, like a missing `manifest.json` or an entry file that
isn't in the zip.

## 3. Host it

Pick your game and tap **Host**. Everyone else opens Family Room and taps **Join**
on your room, at the top of their screen. Their phones get your game from yours when
the game starts. You don't send them anything, and they don't install anything except
Family Room. An Apple TV or an iPad attached as the shared screen gets the game the
same way.

Friends play your copy without keeping it. It never replaces a game on their phone,
not even another version of the same one: the table plays your version, theirs stays
in their game list, and your copy is gone when they leave. Anyone who wants to keep
it taps **⋯** at the top of the game, or in the lobby between games, and saves it.
Otherwise, to host it themselves later, they need the zip from you.

## 4. Change it, then play again

1. **Bump `version` in `manifest.json`** on every change. Phones decide whether
   they already have your game by its id and version, so a change shipped under the
   old version reaches nobody who already has a copy. They keep playing the old
   code, and the table falls out of step.
2. **Export again, and Add the new zip on the host's phone.** It replaces the old
   version. The app keeps one version of each game.
3. **Host again.** Friends' phones pick up the new version when the game starts.

Tidying up: an imported game has a trash button on its row in the game list.
Built-in games don't.

## When it goes wrong

| What happens | What to do |
|---|---|
| Nobody can see your room | Same Wi-Fi on every phone, or Wi-Fi off on all of them. iOS asks for Local Network permission on first launch, and if that was declined no rooms ever appear. Fix it in Settings → Family Room → Local Network. |
| The app won't add the zip | Read the message it shows. `node validate.mjs mygame.zip` explains more. |
| It works in the Studio but not on a phone | Run `node check.mjs`. It lays out every phone screen in real WebKit, the engine inside the app, at six device sizes, and plays your game to the end under bots. |
| A friend's phone runs an old version | You changed the game without bumping `version`. Bump it, export, Add, host again. |
| Something else | [Support](https://familyroom.konstad.me/support) has the common problems, and an email address that reaches a person. |

## Next

- [Authoring a game](GAME-AUTHORING.md): the full reference, and the file to hand an
  AI that's writing a game for you.
- [The FR library](FR-GAME.md): seats, decks, timers and standings, with a complete
  worked game.
- [The dev kit on GitHub](https://github.com/chriskonstad/family_room_studio):
  free and open source. The samples are the built-in games, so you can copy one.
