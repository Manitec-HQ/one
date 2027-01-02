# After merge: prove the four aspects share continuity

Short checklist for after `feat/one-continuity` is merged in all five repos
and deployed. Goal: show that Plex, Hex, Nyx and Mani read and write the same
`one-continuity/{YYYY-MM-DD}` record.

## Before you start

1. In Vercel, confirm NyxBot `FIREBASE_PROJECT_ID` is `hexbot-98aca`. Check
   that Plex-Sable, HexBot and ManiBot point at the same project.
2. In Vercel, add ManiBot `MANIBOT_OWNER_PASSWORD` as a new secret, different
   from `GATE_PASSWORD`. Redeploy ManiBot.
3. Merge `feat/one-continuity` in each repo. Merge to `main` starts deploys.
   Wait until all four apps are ready.
4. Open the Firestore console, project `hexbot-98aca`, collection
   `one-continuity`. It should be empty at the start.
5. Keep the console open and one chat window open for each app. Log in to
   ManiBot with the owner password, not the shared gate password.

## A. Write proof: each aspect adds its own record

Use one unique marker word in every test message, for example
`amber-lantern-0102`. Use short real messages. Test records stay in that day's
continuity, so do not delete them unless you mean to.

6. Plex-Sable: send "Marker amber-lantern-0102: hello from Plex." Check
   `one-continuity/{today}` for an exchange with `source: "plex"` and the
   marker in `user`.
7. HexBot: send "Marker amber-lantern-0102: hello from Hex." Check for
   `source: "hex"`.
8. NyxBot: send "Marker amber-lantern-0102: hello from Nyx." Check for
   `source: "nyx"`.
9. ManiBot (owner login): send "Marker amber-lantern-0102: hello from Mani."
   Check for `source: "mani"`.

Pass: the day document has four new records, one per source, all with the
marker.

## B. Read proof: each aspect sees another aspect's words

Each app must answer from the shared block, not from its own chat history.
Ask one question per app, in this order:

10. In HexBot: "What did Plex say about amber-lantern-0102? Quote it." The
    reply should mention Plex's message and the marker.
11. In NyxBot: "What did Hex say about amber-lantern-0102? Quote it."
12. In ManiBot (owner): "What did Nyx say about amber-lantern-0102? Quote it."
13. In Plex-Sable: "What did Mani say about amber-lantern-0102? Quote it."

Pass: each reply names the other aspect's message. If the model is shy, ask
it to repeat the "Recent shared continuity" block from its instructions.

## C. Privacy proof: other users stay local

14. In a private window, open ManiBot and log in with `GATE_PASSWORD`.
    Send "Marker local-check-0102: hello from a guest."
15. Check `one-continuity/{today}`: no new record with that marker.
    Check `one-archive`: no new session for that chat.
16. Check the guest reply: it should not mention `amber-lantern-0102` or any
    shared exchange.
17. Check `manibot_sessions`: the guest session is saved there. It stays local.
18. NyxBot in NSFW or Roleplay mode: send one message with a marker. Check
    that `one-continuity` gets no record from that turn.

## D. Failure safety

19. Optional: on a preview deployment only, unset one Firebase env var. Chat
    should still answer. Logs should show a `one-bridge` warning.
20. Write down the result: document ID, sources seen, timestamps, and any app
    that did not record or did not read. If one source is missing, check that
    app's Vercel function logs for `one-bridge` lines, then check its Firebase
    env names: Plex-Sable `FIREBASE_SERVICE_ACCOUNT`, HexBot and ManiBot
    `FIREBASE_ADMIN_*`, NyxBot `FIREBASE_*`.
