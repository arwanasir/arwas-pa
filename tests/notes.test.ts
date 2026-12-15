import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { searchTerms, matchQuery } from "../src/core/fts.js";
import { extractPeriod } from "../src/core/time.js";
import { NOTE_INTENT, parseNote } from "../src/modules/notes/parse.js";
import { NoteStore } from "../src/modules/notes/store.js";
import { JournalStore } from "../src/modules/journal/store.js";

const TZ = "Africa/Addis_Ababa";
const NOW = Date.UTC(2026, 11, 16, 9, 0); // Wed 16 Dec 2026, 12:00 local
const DAY = 86_400_000;

describe("parseNote", () => {
  it("handles the brief's examples", () => {
    expect(parseNote("Remember that I want to learn Redis Streams")).toEqual({ text: "I want to learn Redis Streams", category: null });
    expect(parseNote("Save this idea for my next project")).toEqual({ text: "Idea for my next project", category: "ideas" });
  });
  it("reads #category and other phrasings", () => {
    expect(parseNote("note that the wifi password is on the fridge #home")).toEqual({ text: "The wifi password is on the fridge", category: "home" });
    expect(parseNote("save idea: build a habit tracker")).toEqual({ text: "Build a habit tracker", category: "ideas" });
    expect(parseNote("save link https://example.com #read")).toMatchObject({ category: "read" });
  });
  it("returns null when there is nothing to save", () => {
    expect(parseNote("remember")).toBeNull();
    expect(parseNote("remember that #work")).toBeNull();
  });
  it("detects note sentences but not reminders", () => {
    expect(NOTE_INTENT.test("Remember that I like tea")).toBe(true);
    expect(NOTE_INTENT.test("save this idea for later")).toBe(true);
    expect(NOTE_INTENT.test("remind me tomorrow to call")).toBe(false);
    expect(NOTE_INTENT.test("I remember it was fun")).toBe(false);
  });
});

describe("search terms", () => {
  it("drops filler words", () => {
    expect(searchTerms("What was that project idea I mentioned?")).toEqual(["project", "idea"]);
    expect(matchQuery(["backend", "api"], "and")).toBe('"backend"* "api"*');
    expect(matchQuery(["a", "b"], "or")).toBe('"a"* OR "b"*');
  });
  it("cannot be broken by quotes or operators", () => {
    expect(matchQuery(searchTerms('x" OR "y NEAR(z)'), "and")).not.toContain("NEAR(");
  });
});

describe("periods", () => {
  it("understands yesterday, last week and past N days", () => {
    const y = extractPeriod("redis yesterday", NOW, TZ)!;
    expect(y.rest).toBe("redis");
    expect(y.to - y.from).toBe(DAY);
    const lw = extractPeriod("last week", NOW, TZ)!; // Mon 7 Dec .. Mon 14 Dec (local midnight)
    expect(lw.from).toBe(Date.UTC(2026, 11, 6, 21, 0));
    expect(lw.to).toBe(Date.UTC(2026, 11, 13, 21, 0));
    expect(extractPeriod("past 3 days", NOW, TZ)!.from).toBe(Date.UTC(2026, 11, 12, 21, 0));
    expect(extractPeriod("redis streams", NOW, TZ)).toBeNull();
  });
});

describe("NoteStore", () => {
  let store: NoteStore;
  beforeEach(() => {
    store = new NoteStore(openDb(":memory:"));
    store.create("I want to learn Redis Streams", "learning", NOW - 10 * DAY);
    store.create("Books to read: Dune, Neuromancer", "books", NOW - 8 * DAY);
    store.create("Backend project idea: URL shortener with caching", "ideas", NOW - 2 * DAY);
    store.create("Buy a notebook", "general", NOW - 1000);
  });

  it("lists newest first and filters by category and date", () => {
    expect(store.list().map((n) => n.category)).toEqual(["general", "ideas", "books", "learning"]);
    expect(store.list({ category: "books" })).toHaveLength(1);
    expect(store.list({ from: NOW - 3 * DAY })).toHaveLength(2);
  });

  it("finds notes by meaning-ish words with stemming", () => {
    expect(store.search("learning redis")[0]?.text).toContain("Redis");
    expect(store.search("books I wanted to read")[0]?.text).toContain("Dune");
    expect(store.search("backend")[0]?.category).toBe("ideas");
    expect(store.search("what was that project idea")[0]?.category).toBe("ideas");
  });

  it("falls back to any-word matching and respects filters", () => {
    expect(store.search("redis dune").length).toBe(2);
    expect(store.search("redis", { category: "books" })).toHaveLength(0);
    expect(store.search("zzzz")).toHaveLength(0);
  });

  it("keeps the index in sync on edit and delete", () => {
    const n = store.search("notebook")[0]!;
    store.update(n.id, "Buy a pencil case", "general", NOW);
    expect(store.search("notebook")).toHaveLength(0);
    expect(store.search("pencil")).toHaveLength(1);
    store.delete(n.id);
    expect(store.search("pencil")).toHaveLength(0);
  });

  it("counts categories", () => {
    expect(store.categories().find((c) => c.category === "ideas")?.count).toBe(1);
  });
});

describe("JournalStore", () => {
  let j: JournalStore;
  beforeEach(() => {
    j = new JournalStore(openDb(":memory:"));
    j.add("Finally understood consumer groups today", NOW - 5 * DAY);
    j.add("Felt tired but proud after the presentation", NOW - 1000);
  });

  it("saves with timestamps, lists and searches", () => {
    expect(j.list()[0]?.text).toContain("tired");
    expect(j.search("presentation proud")).toHaveLength(1);
    expect(j.search("consumer", { from: NOW - 2 * DAY })).toHaveLength(0);
  });
  it("deletes and keeps search in sync", () => {
    j.delete(j.search("tired")[0]!.id);
    expect(j.search("tired")).toHaveLength(0);
  });
  it("remembers journal mode", () => {
    expect(j.isModeOn()).toBe(false);
    j.setMode(true);
    expect(j.isModeOn()).toBe(true);
    j.setMode(false);
    expect(j.isModeOn()).toBe(false);
  });
});
