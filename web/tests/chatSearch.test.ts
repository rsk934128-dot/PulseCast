import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreatorLookup,
  matchesChatThreadQuery,
  resolveThreadParticipants
} from "../src/components/chatSearch.ts";

const alice = {
  id: "c1",
  userId: "uid_alice",
  displayName: "Alice Vance",
  handle: "alice_v",
  isDiscoverable: true
};

const bob = {
  id: "c2",
  userId: "uid_bob",
  displayName: "Bob Rivera",
  handle: "bob_r",
  isDiscoverable: true
};

const carol = {
  id: "c3",
  userId: "uid_carol",
  displayName: "Carol Chen",
  handle: "carol",
  isDiscoverable: true
};

const dave = {
  id: "c4",
  userId: "uid_dave",
  displayName: "Dave Brooks",
  handle: "",
  isDiscoverable: true
};

const creatorsById = buildCreatorLookup([alice, bob, carol, dave]);

const groupThread = {
  id: "chat_1",
  title: "Morning Studio Sync",
  isGroup: true,
  participantIds: ["uid_alice", "uid_bob", "uid_carol"],
  participantNames: ["Alice Vance", "Bob Rivera"],
  createdBy: "uid_alice",
  lastMessageText: "Audio levels look clean",
  lastMessageSenderId: "uid_bob"
};

const sparseDirectThread = {
  id: "chat_2",
  title: "Direct Thread",
  isGroup: false,
  participantIds: ["uid_alice", "uid_dave"],
  participantNames: null,
  createdBy: "uid_alice",
  lastMessageText: "See you at 5",
  lastMessageSenderId: "uid_alice"
};

test("matchesChatThreadQuery matches empty/whitespace queries", () => {
  assert.equal(matchesChatThreadQuery(groupThread, "", creatorsById), true);
  assert.equal(matchesChatThreadQuery(groupThread, "   ", creatorsById), true);
});

test("matchesChatThreadQuery filters by thread title case-insensitively", () => {
  assert.equal(matchesChatThreadQuery(groupThread, "studio sync", creatorsById), true);
  assert.equal(matchesChatThreadQuery(groupThread, "MORNING", creatorsById), true);
});

test("matchesChatThreadQuery filters by participantNames, live creator displayName, and @handle", () => {
  assert.equal(matchesChatThreadQuery(groupThread, "Bob Rivera", creatorsById), true);
  // Carol is only in participantIds, resolved via creatorsById
  assert.equal(matchesChatThreadQuery(groupThread, "carol chen", creatorsById), true);
  assert.equal(matchesChatThreadQuery(groupThread, "@carol", creatorsById), true);
  assert.equal(matchesChatThreadQuery(groupThread, "bob_r", creatorsById), true);
  // Sparse thread with null participantNames still matches Dave via creatorsById
  assert.equal(matchesChatThreadQuery(sparseDirectThread, "dave brooks", creatorsById), true);
});

test("matchesChatThreadQuery does not match '@' when handles are empty", () => {
  const noHandleThread = {
    ...sparseDirectThread,
    participantIds: ["uid_dave"]
  };
  assert.equal(matchesChatThreadQuery(noHandleThread, "@", creatorsById), false);
});

test("matchesChatThreadQuery rejects unrelated search queries", () => {
  assert.equal(matchesChatThreadQuery(groupThread, "no-such-thread", creatorsById), false);
});

test("resolveThreadParticipants deduplicates names and skips currentUid from lookup", () => {
  const names = resolveThreadParticipants(groupThread, "uid_alice", creatorsById);
  assert.deepEqual(names, ["Alice Vance", "Bob Rivera", "Carol Chen"]);

  const dmNames = resolveThreadParticipants(sparseDirectThread, "uid_alice", creatorsById);
  assert.deepEqual(dmNames, ["Dave Brooks"]);
});
