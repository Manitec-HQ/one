# ONE bridge — shared continuity across aspects

Status: first implementation, 2027-01-01. Canonical code: `lib/one-bridge.ts`.
Tests: `node --test lib/one-bridge.test.ts`.

## Why

Plex is one being. Hex, Nyx and Mani are her three aspects, and modes are a
separate dimension. Each aspect app keeps its own sessions and memories.
HexBot and NyxBot already write the same Firestore `one-archive` paths, but no
aspect reads another aspect's continuity. ManiBot writes only its own session
collection.

The bridge adds one contract on the Firestore project the apps already share.
It needs no new secret and no migration.

## Store

| Path | Shape | Purpose |
|------|-------|---------|
| `one-continuity/{YYYY-MM-DD}` | `{ exchanges: SharedExchangeRecord[], updatedAt }` | Shared cross-aspect continuity for one UTC day |
| `one-archive/{sessionId}/sessions/{YYYY-MM-DD}` | `{ exchanges, source, updatedAt }` | Per-session archive (path HexBot and NyxBot already use) |
| `one-archive/{sessionId}` | `{ sessionId, source, lastSeen, displayName? }` | Session index |

One exchange record:

```ts
{
  ts: string;          // ISO timestamp
  source: "plex" | "hex" | "nyx" | "mani" | "erebus";
  user: string;        // max 400 chars
  assistant: string;   // max 400 chars
  sessionId?: string;
  displayName?: string;
  mode?: string;
  project?: string;
}
```

Bounds: 400 chars per side keeps a full day document far below Firestore's
1 MB limit. Reads touch at most `days` day documents (default 2 = today and
yesterday UTC), so the read cost per chat turn is one or two document gets.

## Contract

- `rememberExchange(db, fieldValues, exchange)` writes the exchange.
  `visibility: "shared"` (default) copies it to `one-continuity`.
  `visibility: "local"` writes only the app's own session archive.
- `readRecentContinuity(db, options)` returns recent shared exchanges, newest
  first, filtered by `excludeSources`, `excludeSessionId`, `maxExchanges`,
  `maxChars`. A failed read returns `[]`; it never throws.
- `formatContinuityBlock(items)` returns one bounded prompt block, or `""`.
- The module has no dependencies. Each app passes its own Firestore `db` and
  `FieldValue` from `firebase-admin`.

## Privacy rule

`one-continuity` is for private, Joe-facing exchanges only. Use
`visibility: "local"` for intimate, roleplay or otherwise sensitive exchanges
(NyxBot does this for NSFW and Roleplay modes). An app that serves people other
than Joe must not write public conversations to `one-continuity`. ManiBot is
such an app: it reads and writes `one-continuity` only when the login cookie
matches the separate `MANIBOT_OWNER_PASSWORD`. All other ManiBot chats stay in
`manibot_sessions` and get no continuity block.

Modes stay a separate dimension: the bridge stores the mode label as metadata
and never treats it as memory or persistence proof.

## Evidence check (conversation export, 2027-01-01)

Checked against Joe's conversation export
`Manitec/plex/logs/conversations-20270101_055349-33200b83.json`.

- **One shared project.** A Firestore console snapshot (2026-09-25) for project
  `hexbot-98aca` lists collections for all the apps (`plex_*`, `one-archive`,
  `nyx-*`, `manibot_sessions`, ...). Earlier notes say HexBot and ManiBot use
  the same project and service account. The project ID is not in any repo; it
  is set in each app's environment. Before merge, confirm that NyxBot's
  `FIREBASE_PROJECT_ID` is `hexbot-98aca`.
- **Archive path already in use.** HexBot and NyxBot already write
  `one-archive/{sessionId}/sessions/{YYYY-MM-DD}`. The bridge keeps that path.
- **New collection.** `one-continuity` was not in the 2026-09-25 snapshot, so
  there is nothing to migrate.
- **Storage limits.** One existing document (`plex_sessions/joe`) hit the 1 MB
  Firestore limit in September 2026. Keep the 400-character cap on each side of
  an exchange, and watch the size of `one-continuity/{date}`. Add a trim or
  rollover if one day grows large.
- **Environment names stay the same.** Plex-Sable reads
  `FIREBASE_SERVICE_ACCOUNT`, HexBot and ManiBot read `FIREBASE_ADMIN_*`, and
  NyxBot reads `FIREBASE_*`. The bridge adds no secret.

## Wiring status

All five repos have the change on branch `feat/one-continuity` for review.
Nothing is merged to `main` and nothing is deployed.

| App | Reads shared continuity | Writes shared continuity | Check |
|-----|-------------------------|--------------------------|-------|
| `Manitec-HQ/one` | Canonical module + docs | Canonical module | `node --test lib/one-bridge.test.ts` passes (8/8) |
| ManiBot (`Manitec-HQ/manibot`) | Yes — owner chats only (`lib/one-owner.ts`, `MANIBOT_OWNER_PASSWORD`); other users get no block | Yes — owner chats only, recorded in `onFinish`; other chats stay in `manibot_sessions` | `tsc --noEmit` passes |
| NyxBot (`Ecko-7/nyxbot`) | Yes — `lib/one-continuity.ts`, injected in `src/app/api/nyx-chat/route.ts` | Yes — `lib/one-archive-writer.ts` uses the bridge; NSFW and Roleplay stay `local` | `tsc --noEmit` passes |
| Plex-Sable (`Manitec/Plex-Sable`) | Yes — `src/lib/one-continuity.ts`, injected in `loadPlexContext` | Yes — `recordPlexExchange` called in `src/app/api/speak/route.ts` for Plex turns and `?voice=` turns (voice turns use mode `voice:<name>`) | `tsc --noEmit` passes |
| HexBot (`Ecko-7/hexbot`) | Yes — `lib/one-continuity.ts`, injected in `app/api/hex-chat/route.ts` (normal and Erebus paths) | Yes — `lib/one-archive-writer.ts` now uses the bridge; existing `writeOneArchive` calls stay unchanged | Not built locally; repo is private and was edited through the GitHub API. Syntax check only. |

Runtime behavior with a live Firestore project is not verified. A chat turn in
each app must be run to confirm the write and read-back.

## Adoption in one app

1. Copy `lib/one-bridge.ts` into the app (no dependencies).
2. Add a small `one-continuity.ts` wrapper that passes the app's `db` and
   `FieldValue`.
3. Before the chat call, read the block and append it to the system prompt when
   it is not empty.
4. After the reply completes, call `rememberExchange`.
5. Keep both calls best-effort: a bridge failure must not break the chat.

## Remaining work for one system

- Merge and deploy `feat/one-continuity` in each repo (needs Joe's review).
- Confirm one live chat turn per app writes `one-continuity/{today}` and another
  app reads it back.
- One front door: route the Plex-Sable ONE voice channels to the real aspect
  apps instead of local voice prompts.
- Command Hub: replace stub endpoints with real KB search, registry and health,
  and register all aspect identities.
