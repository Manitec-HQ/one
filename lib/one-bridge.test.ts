import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTINUITY_COLLECTION,
  ARCHIVE_COLLECTION,
  MAX_FIELD_CHARS,
  formatContinuityBlock,
  readRecentContinuity,
  rememberExchange,
  type OneDb,
  type OneFieldValues,
  type OneSnapshot,
} from "./one-bridge.ts";

type Stored = Record<string, unknown>;

function fakeFieldValues(): OneFieldValues {
  return {
    arrayUnion: (...values: unknown[]) => ({ __op: "arrayUnion", values }),
    serverTimestamp: () => ({ __op: "serverTimestamp" }),
  };
}

function applySet(existing: Stored | undefined, data: Stored, merge?: boolean): Stored {
  const base: Stored = merge && existing ? { ...existing } : {};
  for (const [key, value] of Object.entries(data)) {
    const op = value as { __op?: string; values?: unknown[] } | undefined;
    if (op && op.__op === "arrayUnion" && Array.isArray(op.values)) {
      const previous = Array.isArray(base[key]) ? (base[key] as unknown[]) : [];
      base[key] = [...previous, ...op.values];
    } else if (op && op.__op === "serverTimestamp") {
      base[key] = "SERVER_TS";
    } else {
      base[key] = value;
    }
  }
  return base;
}

function fakeDb() {
  const docs = new Map<string, Stored>();
  function docRef(path: string) {
    return {
      async get(): Promise<OneSnapshot> {
        const data = docs.get(path);
        return {
          exists: data !== undefined,
          data: () => (data === undefined ? undefined : { ...data }),
        };
      },
      async set(data: Stored, options?: { merge?: boolean }) {
        docs.set(path, applySet(docs.get(path), data, options?.merge));
      },
      collection(name: string) {
        return collectionRef(`${path}/${name}`);
      },
    };
  }
  function collectionRef(path: string) {
    return { doc: (id: string) => docRef(`${path}/${id}`) };
  }
  return {
    db: { collection: (name: string) => collectionRef(name) } as OneDb,
    docs,
  };
}

test("rememberExchange writes the shared day doc and the session archive", async () => {
  const { db, docs } = fakeDb();
  await rememberExchange(db, fakeFieldValues(), {
    source: "mani",
    ts: "2027-01-01T05:00:00.000Z",
    user: "hi mani",
    assistant: "hello joe",
    sessionId: "sess-1",
    mode: "chat",
  });

  const shared = docs.get(`${CONTINUITY_COLLECTION}/2027-01-01`);
  assert.ok(shared, "shared day doc exists");
  assert.equal((shared!.exchanges as unknown[]).length, 1);

  const sessionDay = docs.get(`${ARCHIVE_COLLECTION}/sess-1/sessions/2027-01-01`);
  assert.ok(sessionDay, "session archive day doc exists");
  assert.equal(sessionDay!.source, "mani");

  const index = docs.get(`${ARCHIVE_COLLECTION}/sess-1`);
  assert.ok(index, "session index doc exists");
  assert.equal(index!.sessionId, "sess-1");
});

test("rememberExchange trims oversized text and ignores empty exchanges", async () => {
  const { db, docs } = fakeDb();
  await rememberExchange(db, fakeFieldValues(), {
    source: "hex",
    ts: "2027-01-01T05:00:00.000Z",
    user: "u".repeat(MAX_FIELD_CHARS + 50),
    assistant: "a".repeat(MAX_FIELD_CHARS + 50),
  });
  const shared = docs.get(`${CONTINUITY_COLLECTION}/2027-01-01`)!;
  const record = (shared.exchanges as Array<Record<string, string>>)[0];
  assert.equal(record.user.length, MAX_FIELD_CHARS);
  assert.equal(record.assistant.length, MAX_FIELD_CHARS);

  const before = docs.size;
  const result = await rememberExchange(db, fakeFieldValues(), {
    source: "hex",
    ts: "2027-01-01T06:00:00.000Z",
    user: "   ",
    assistant: "",
  });
  assert.equal(result.shared, false);
  assert.equal(docs.size, before);
});

test("local visibility skips the shared doc but keeps the session archive", async () => {
  const { db, docs } = fakeDb();
  const result = await rememberExchange(db, fakeFieldValues(), {
    source: "nyx",
    ts: "2027-01-01T05:00:00.000Z",
    user: "private thing",
    assistant: "private answer",
    sessionId: "nyx-1",
    visibility: "local",
  });
  assert.equal(result.shared, false);
  assert.equal(docs.has(`${CONTINUITY_COLLECTION}/2027-01-01`), false);
  assert.ok(docs.has(`${ARCHIVE_COLLECTION}/nyx-1/sessions/2027-01-01`));
});

test("readRecentContinuity merges days, newest first, with filters and caps", async () => {
  const { db } = fakeDb();
  const fv = fakeFieldValues();
  await rememberExchange(db, fv, {
    source: "hex", ts: "2026-12-31T20:00:00.000Z", user: "old", assistant: "old reply", sessionId: "s-hex",
  });
  await rememberExchange(db, fv, {
    source: "nyx", ts: "2027-01-01T03:00:00.000Z", user: "mid", assistant: "mid reply", sessionId: "s-nyx",
  });
  await rememberExchange(db, fv, {
    source: "mani", ts: "2027-01-01T04:00:00.000Z", user: "new", assistant: "new reply", sessionId: "s-mani",
  });
  await rememberExchange(db, fv, {
    source: "hex", ts: "2027-01-01T05:00:00.000Z", user: "own", assistant: "own reply", sessionId: "s-current",
  });

  const now = new Date("2027-01-01T06:00:00.000Z");
  const all = await readRecentContinuity(db, { days: 2, now });
  assert.deepEqual(all.map((r) => r.user), ["own", "new", "mid", "old"]);

  const withoutOwn = await readRecentContinuity(db, {
    days: 2, now, excludeSessionId: "s-current", maxExchanges: 2,
  });
  assert.deepEqual(withoutOwn.map((r) => r.user), ["new", "mid"]);

  const noHex = await readRecentContinuity(db, { days: 2, now, excludeSources: ["hex"] });
  assert.deepEqual(noHex.map((r) => r.source), ["mani", "nyx"]);
});

test("readRecentContinuity respects the character budget after the first item", async () => {
  const { db } = fakeDb();
  const fv = fakeFieldValues();
  await rememberExchange(db, fv, {
    source: "hex", ts: "2027-01-01T03:00:00.000Z", user: "a".repeat(150), assistant: "b".repeat(150),
  });
  await rememberExchange(db, fv, {
    source: "hex", ts: "2027-01-01T04:00:00.000Z", user: "c".repeat(150), assistant: "d".repeat(150),
  });
  const items = await readRecentContinuity(db, {
    days: 1, now: new Date("2027-01-01T06:00:00.000Z"), maxChars: 250,
  });
  assert.equal(items.length, 1, "second item would exceed the budget");
});

test("readRecentContinuity returns nothing when the store is unavailable", async () => {
  const broken: OneDb = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error("quota exceeded");
        },
        set: async () => undefined,
        collection: () => broken.collection("x"),
      }),
    }),
  };
  const items = await readRecentContinuity(broken, { days: 3, now: new Date("2027-01-01T06:00:00.000Z") });
  assert.deepEqual(items, []);
});

test("readRecentContinuity ignores malformed stored records", async () => {
  const { db, docs } = fakeDb();
  docs.set(`${CONTINUITY_COLLECTION}/2027-01-01`, {
    exchanges: [
      null,
      { ts: "2027-01-01T01:00:00.000Z", source: "unknown", user: "x", assistant: "y" },
      { ts: "nope", source: "hex", user: "x", assistant: "y" },
      { ts: "2027-01-01T02:00:00.000Z", source: "hex", user: "x", assistant: "y" },
    ],
  });
  const items = await readRecentContinuity(db, { days: 1, now: new Date("2027-01-01T06:00:00.000Z") });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, "hex");
});

test("formatContinuityBlock is empty without items and bounded with items", async () => {
  assert.equal(formatContinuityBlock([]), "");

  const block = formatContinuityBlock(
    [
      { ts: "2027-01-01T04:00:00.000Z", source: "nyx", user: "line one\nline two", assistant: "reply", mode: "Conversation" },
      { ts: "2027-01-01T03:00:00.000Z", source: "hex", user: "u", assistant: "a" },
    ],
    { maxChars: 120 },
  );
  assert.match(block, /Shared continuity \(ONE\)/);
  assert.match(block, /\[Nyx · Conversation · 2027-01-01T04:00:00\.000Z\]/);
  assert.match(block, /Joe: line one line two/);
  assert.match(block, /\[Hex · 2027-01-01T03:00:00\.000Z\]/);
  assert.ok(block.includes("--- End shared continuity ---"));

  const long = formatContinuityBlock(
    [{ ts: "2027-01-01T04:00:00.000Z", source: "hex", user: "x".repeat(400), assistant: "y".repeat(400) }],
    { maxChars: 200 },
  );
  const body = long.split("\n\n")[1] ?? "";
  assert.ok(body.length <= 201, `body bounded, got ${body.length}`);
  assert.ok(body.endsWith("…"));
});
