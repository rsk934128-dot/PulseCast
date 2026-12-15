package com.example.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatReactionsTest {

    @Test
    fun toggleReactionInMap_addsDeduplicatesAndRemovesEmptyKeys() {
        val addedFirst = toggleReactionInMap(emptyMap(), "👍", "uid_alice")
        assertEquals(mapOf("👍" to listOf("uid_alice")), addedFirst)

        val addedSecond = toggleReactionInMap(addedFirst, "👍", "uid_bob")
        assertEquals(mapOf("👍" to listOf("uid_alice", "uid_bob")), addedSecond)

        val addedDifferent = toggleReactionInMap(addedSecond, "❤️", "uid_alice")
        assertEquals(
            mapOf(
                "👍" to listOf("uid_alice", "uid_bob"),
                "❤️" to listOf("uid_alice")
            ),
            addedDifferent
        )

        // Toggling off removes only the caller's UID and deletes empty emoji keys
        val removedBob = toggleReactionInMap(addedDifferent, "👍", "uid_bob")
        assertEquals(
            mapOf(
                "👍" to listOf("uid_alice"),
                "❤️" to listOf("uid_alice")
            ),
            removedBob
        )

        val removedAliceHeart = toggleReactionInMap(removedBob, "❤️", "uid_alice")
        assertEquals(mapOf("👍" to listOf("uid_alice")), removedAliceHeart)

        // Unsupported emoji is ignored safely
        val ignored = toggleReactionInMap(removedAliceHeart, "💣", "uid_alice")
        assertEquals(mapOf("👍" to listOf("uid_alice")), ignored)
    }

    @Test
    fun summarizeMessageReactions_ordersConsistentWithCuratedListAndMarksCaller() {
        val raw = mapOf(
            "🔥" to listOf("uid_bob"),
            "👍" to listOf("uid_alice", "uid_bob"),
            "invalid" to listOf("uid_alice")
        )
        val summaries = summarizeMessageReactions(raw, currentUserId = "uid_alice")

        assertEquals(2, summaries.size)
        assertEquals("👍", summaries[0].emoji)
        assertEquals(2, summaries[0].count)
        assertTrue(summaries[0].reactedByMe)

        assertEquals("🔥", summaries[1].emoji)
        assertEquals(1, summaries[1].count)
        assertFalse(summaries[1].reactedByMe)
    }
}
