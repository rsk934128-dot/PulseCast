package com.example.ui.screens

import com.example.data.ChatThread
import com.example.data.CreatorProfile
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatThreadSearchTest {

    private val alice = CreatorProfile(
        id = "c1",
        userId = "uid_alice",
        displayName = "Alice Vance",
        handle = "alice_v"
    )
    private val bob = CreatorProfile(
        id = "c2",
        userId = "uid_bob",
        displayName = "Bob Rivera",
        handle = "bob_r"
    )
    private val carol = CreatorProfile(
        id = "c3",
        userId = "uid_carol",
        displayName = "Carol Chen",
        handle = "carol"
    )
    private val noHandleCreator = CreatorProfile(
        id = "c4",
        userId = "uid_dave",
        displayName = "Dave Brooks",
        handle = ""
    )

    private val creatorsById = listOf(alice, bob, carol, noHandleCreator).associateBy { it.userId }

    private val studioGroupThread = ChatThread(
        id = "thread_group",
        title = "Podcast Editing Crew",
        isGroup = true,
        participantIds = listOf("uid_alice", "uid_bob", "uid_carol"),
        participantNames = listOf("Alice Vance", "Bob Rivera"),
        lastMessageText = "Uploaded the rough cut"
    )

    private val sparseDirectThread = ChatThread(
        id = "thread_dm",
        title = "Direct Sync",
        isGroup = false,
        participantIds = listOf("uid_alice", "uid_dave"),
        participantNames = null,
        lastMessageText = "Ready for call"
    )

    @Test
    fun matchesEmptyOrWhitespaceQuery() {
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "", creatorsById))
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "   ", creatorsById))
    }

    @Test
    fun matchesThreadTitleCaseInsensitive() {
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "editing crew", creatorsById))
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "PODCAST", creatorsById))
    }

    @Test
    fun matchesStoredParticipantNames() {
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "bob rivera", creatorsById))
    }

    @Test
    fun matchesLiveCreatorDisplayNameAndHandleFromParticipantIds() {
        // Carol is not listed in participantNames, only in participantIds -> creatorsById
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "carol chen", creatorsById))
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "@carol", creatorsById))
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "bob_r", creatorsById))
        // Sparse direct thread without participantNames still matches Dave via creatorsById
        assertTrue(matchesThreadSearchQuery(sparseDirectThread, "dave brooks", creatorsById))
    }

    @Test
    fun doesNotMatchEmptyHandleWithLiteralAtQuery() {
        val noHandleThread = sparseDirectThread.copy(participantIds = listOf("uid_dave"))
        assertFalse(matchesThreadSearchQuery(noHandleThread, "@", creatorsById))
    }

    @Test
    fun matchesLastMessagePreviewAndRejectsNonMatches() {
        assertTrue(matchesThreadSearchQuery(studioGroupThread, "rough cut", creatorsById))
        assertFalse(matchesThreadSearchQuery(studioGroupThread, "nonexistent person", creatorsById))
    }
}
