package com.example.calls

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.example.data.CALL_RING_WINDOW_MS
import com.example.data.CallSession
import com.example.data.ChatThread
import com.example.data.isFreshRingingForUser
import com.example.ui.screens.ActiveCallStage
import com.example.ui.theme.PulseCastTheme
import com.google.firebase.Timestamp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.Date

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class IncomingCallAndLiveCallTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun isFreshRingingForUser_filtersHostEndedNonParticipantAndStaleCalls() {
        val nowMs = 1_750_000_000_000L
        val freshTimestamp = Timestamp(Date(nowMs - 5_000L))
        val staleTimestamp = Timestamp(Date(nowMs - CALL_RING_WINDOW_MS - 1_000L))

        val incoming = CallSession(
            id = "PULSE-1122",
            hostId = "uid_alice",
            hostName = "Alice",
            roomCode = "PULSE-1122",
            callType = "audio",
            status = "ringing",
            participantIds = listOf("uid_alice", "uid_bob"),
            createdAt = freshTimestamp,
            updatedAt = freshTimestamp
        )

        assertTrue(incoming.isFreshRingingForUser("uid_bob", nowMs))
        assertFalse(incoming.isFreshRingingForUser("uid_alice", nowMs))
        assertFalse(incoming.isFreshRingingForUser("uid_charol", nowMs))
        assertFalse(incoming.copy(status = "active").isFreshRingingForUser("uid_bob", nowMs))
        assertFalse(incoming.copy(status = "ended").isFreshRingingForUser("uid_bob", nowMs))
        assertFalse(
            incoming.copy(createdAt = staleTimestamp, updatedAt = staleTimestamp)
                .isFreshRingingForUser("uid_bob", nowMs)
        )
    }

    @Test
    fun incomingCallOverlay_displaysCallerInfoAndTriggersAnswerAndDecline() {
        val session = CallSession(
            id = "PULSE-7788",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-7788",
            callType = "video",
            status = "ringing",
            participantIds = listOf("uid_alice", "uid_bob")
        )
        var answered = false
        var declined = false

        composeRule.setContent {
            PulseCastTheme {
                IncomingCallOverlay(
                    session = session,
                    onAnswer = { answered = true },
                    onDecline = { declined = true }
                )
            }
        }

        composeRule.onNodeWithTag("incoming_call_overlay").assertIsDisplayed()
        composeRule.onNodeWithText("Alice Vance").assertIsDisplayed()
        composeRule.onNodeWithText("Incoming Video Call").assertIsDisplayed()
        composeRule.onNodeWithText("Ringing… · Room PULSE-7788").assertIsDisplayed()

        composeRule.onNodeWithTag("incoming_call_accept_button").performClick()
        assertTrue(answered)

        composeRule.onNodeWithTag("incoming_call_decline_button").performClick()
        assertTrue(declined)
    }

    @Test
    fun callNotificationManager_andRingtoneController_createChannelsPostAndStopCleanly() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        val notificationManager = CallNotificationManager(app)
        val systemNm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val shadowNm = shadowOf(systemNm)

        val session = CallSession(
            id = "PULSE-5510",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-5510",
            callType = "audio",
            status = "ringing",
            participantIds = listOf("uid_alice", "uid_bob")
        )

        notificationManager.showIncomingCallNotification(session)
        assertNotNull(systemNm.getNotificationChannel(CallNotificationManager.INCOMING_CHANNEL_ID))
        assertNotNull(systemNm.getNotificationChannel(CallNotificationManager.ONGOING_CHANNEL_ID))
        assertEquals(1, shadowNm.allNotifications.size)

        notificationManager.dismissIncomingCallNotification()
        assertEquals(0, shadowNm.allNotifications.size)

        val ringtoneController = CallRingtoneController(app)
        ringtoneController.startIncomingRingtone(session.roomCode)
        assertTrue(ringtoneController.isRinging)

        ringtoneController.stopIncomingRingtone()
        assertFalse(ringtoneController.isRinging)
        ringtoneController.release()
    }

    @Test
    fun activeCallStage_showsControlsAndEndsCallCleanly() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.RECORD_AUDIO)

        val session = CallSession(
            id = "PULSE-9901",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-9901",
            callType = "audio",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )
        var endedWithDuration: Long? = null

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = { endedWithDuration = it }
                )
            }
        }

        composeRule.onNodeWithTag("active_call_stage").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_mute_button").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_speaker_button").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_camera_button").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_screen_share_button").assertIsDisplayed()
        composeRule.onNodeWithTag("end_call_button").performClick()

        assertNotNull(endedWithDuration)
    }

    @Test
    fun activeVideoCallStage_withoutGrantedPermissions_stillAllowsEndCallAndToggles() {
        val session = CallSession(
            id = "PULSE-9902",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-9902",
            callType = "video",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )
        var endedWithDuration: Long? = null

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = { endedWithDuration = it }
                )
            }
        }

        composeRule.onNodeWithTag("active_call_stage").assertIsDisplayed()
        composeRule.onNodeWithTag("active_call_grant_permissions_button").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_camera_button").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_mute_button").assertIsDisplayed()
        composeRule.onNodeWithTag("end_call_button").assertIsDisplayed().performClick()

        assertNotNull(endedWithDuration)
    }

    @Test
    fun activeVideoCallStage_permissionGrantTransition_remainsStableAndEndsCleanly() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        val session = CallSession(
            id = "PULSE-9904",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-9904",
            callType = "video",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )
        var endedWithDuration: Long? = null

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = { endedWithDuration = it }
                )
            }
        }

        composeRule.onNodeWithTag("active_call_stage").assertIsDisplayed()
        composeRule.onNodeWithTag("active_call_grant_permissions_button").assertIsDisplayed()

        // Simulate user granting Camera + Microphone while incoming/active video call stage is mounted
        shadowOf(app).grantPermissions(
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO
        )
        composeRule.onNodeWithTag("toggle_camera_button").performClick()
        composeRule.onNodeWithTag("toggle_camera_button").performClick()
        composeRule.onNodeWithTag("end_call_button").assertIsDisplayed().performClick()

        assertNotNull(endedWithDuration)
    }

    @Test
    fun callIncomingCoordinator_selectsFreshCallAndRespectsDismissalAndActiveRoom() {
        val nowMs = 1_750_000_000_000L
        val freshTimestamp = Timestamp(Date(nowMs - 4_000L))
        val session = CallSession(
            id = "PULSE-4411",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-4411",
            callType = "video",
            status = "ringing",
            participantIds = listOf("uid_alice", "uid_bob"),
            createdAt = freshTimestamp,
            updatedAt = freshTimestamp
        )

        CallIncomingCoordinator.clearDismissed()
        CallIncomingCoordinator.currentActiveCallRoomCode = null

        val selected = CallIncomingCoordinator.selectFreshIncomingCall(
            sessions = listOf(session),
            currentUserId = "uid_bob",
            nowMs = nowMs
        )
        assertNotNull(selected)
        assertEquals("PULSE-4411", selected?.roomCode)

        CallIncomingCoordinator.dismissCall("PULSE-4411")
        val afterDismiss = CallIncomingCoordinator.selectFreshIncomingCall(
            sessions = listOf(session),
            currentUserId = "uid_bob",
            nowMs = nowMs
        )
        assertEquals(null, afterDismiss)

        CallIncomingCoordinator.clearDismissed()
        CallIncomingCoordinator.currentActiveCallRoomCode = "PULSE-4411"
        val whileInRoom = CallIncomingCoordinator.selectFreshIncomingCall(
            sessions = listOf(session),
            currentUserId = "uid_bob",
            nowMs = nowMs
        )
        assertEquals(null, whileInRoom)
        CallIncomingCoordinator.currentActiveCallRoomCode = null
    }

    @Test
    fun callNotificationManager_buildsAvailabilityNotificationAndRendersCallerAvatar() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        val notificationManager = CallNotificationManager(app)
        val systemNm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val shadowNm = shadowOf(systemNm)

        val availabilityNotification = notificationManager.buildAvailabilityNotification()
        assertNotNull(availabilityNotification)
        assertNotNull(systemNm.getNotificationChannel(CallNotificationManager.AVAILABILITY_CHANNEL_ID))

        val avatar = android.graphics.Bitmap.createBitmap(64, 64, android.graphics.Bitmap.Config.ARGB_8888)
        val session = CallSession(
            id = "PULSE-8822",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-8822",
            callType = "video",
            status = "ringing",
            participantIds = listOf("uid_alice", "uid_bob")
        )
        notificationManager.showIncomingCallNotification(session, callerAvatar = avatar)
        assertEquals(1, shadowNm.allNotifications.size)
        val posted = shadowNm.allNotifications.first()
        assertEquals(2, posted.actions.size)
        notificationManager.dismissIncomingCallNotification()
    }

    @Test
    fun callIncomingCoordinator_persistsSignedInSessionPrefsAndReconnectNotification() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        CallIncomingCoordinator.setSessionPrefs(app, "uid_bob", alertsEnabled = true)
        assertEquals("uid_bob", CallIncomingCoordinator.getPersistedSignedInUid(app))
        assertTrue(CallIncomingCoordinator.isPersistedAlertsEnabled(app))

        val notificationManager = CallNotificationManager(app)
        val systemNm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val shadowNm = shadowOf(systemNm)
        notificationManager.showReconnectCallsPromptNotification()
        assertEquals(1, shadowNm.allNotifications.size)
        notificationManager.dismissReconnectCallsPromptNotification()
        assertEquals(0, shadowNm.allNotifications.size)

        CallIncomingCoordinator.setSessionPrefs(app, null, alertsEnabled = false)
        assertEquals(null, CallIncomingCoordinator.getPersistedSignedInUid(app))
        assertFalse(CallIncomingCoordinator.isPersistedAlertsEnabled(app))
    }

    @Test
    fun activeVideoCallStage_withGrantedPermissions_rendersControlsAndTogglesCameraSafely() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA
        )

        val session = CallSession(
            id = "PULSE-9903",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-9903",
            callType = "video",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )
        var endedWithDuration: Long? = null

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = { endedWithDuration = it }
                )
            }
        }

        composeRule.onNodeWithTag("active_call_stage").assertIsDisplayed()
        composeRule.onNodeWithTag("toggle_camera_button").assertIsDisplayed().performClick()
        composeRule.onNodeWithTag("toggle_camera_button").performClick()
        composeRule.onNodeWithTag("toggle_mute_button").assertIsDisplayed().performClick()
        composeRule.onNodeWithTag("end_call_button").assertIsDisplayed().performClick()

        assertNotNull(endedWithDuration)
    }

    @Test
    fun activeVideoCallStage_crossNetworkHintAndTopBar_doNotOverlap() {
        val session = CallSession(
            id = "PULSE-58B9",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-58B9",
            callType = "video",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = {},
                    initialShowCrossNetworkHint = true
                )
            }
        }

        val statusBounds = composeRule.onNodeWithTag("active_call_status_label").assertIsDisplayed().getBoundsInRoot()
        val shareBounds = composeRule.onNodeWithTag("share_room_button").assertIsDisplayed().getBoundsInRoot()
        val hintBounds = composeRule.onNodeWithTag("cross_network_hint_box").assertIsDisplayed().getBoundsInRoot()
        composeRule.onNodeWithTag("call_retry_network_button").assertIsDisplayed()

        assertTrue("Header status should stay to the left of share button", statusBounds.right <= shareBounds.left)
        assertTrue("Cross-network hint card must appear below header status", hintBounds.top >= statusBounds.bottom)
        assertTrue("Cross-network hint card must appear below share button", hintBounds.top >= shareBounds.bottom)
    }

    @Test
    fun callNotificationManager_postsAndDismissesHighPriorityMessageNotification() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        val notificationManager = CallNotificationManager(app)
        val systemNm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val shadowNm = shadowOf(systemNm)

        notificationManager.showIncomingMessageNotification(
            chatId = "chat_alice_bob",
            senderName = "Alice Vance",
            threadTitle = "Alice Vance",
            messageText = "Hey! Ready for the studio stream?",
            isGroup = false,
            timestampMs = 1_750_000_000_000L
        )

        val channel = systemNm.getNotificationChannel(CallNotificationManager.MESSAGES_CHANNEL_ID)
        assertNotNull(channel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertEquals(1, shadowNm.allNotifications.size)
        val posted = shadowNm.allNotifications.first()
        val intent = shadowOf(posted.contentIntent).savedIntent
        assertEquals(CallActionReceiver.ACTION_OPEN_CHAT, intent.action)
        assertEquals("chat_alice_bob", intent.getStringExtra(CallActionReceiver.EXTRA_CHAT_ID))

        notificationManager.dismissMessageNotification("chat_alice_bob")
        assertEquals(0, shadowNm.allNotifications.size)

        val ringtoneController = CallRingtoneController(app)
        ringtoneController.playMessageNotificationTone()
        ringtoneController.release()
    }

    @Test
    fun messageNotificationCoordinator_seedsBaselineDeduplicatesAndChecksActiveChat() {
        MessageNotificationCoordinator.reset()
        MessageNotificationCoordinator.isAppForeground = true
        MessageNotificationCoordinator.isViewingChatsTab = true
        MessageNotificationCoordinator.activeOpenChatId = "chat_1"

        assertTrue(MessageNotificationCoordinator.isActivelyViewingChat("chat_1"))
        assertFalse(MessageNotificationCoordinator.isActivelyViewingChat("chat_2"))

        val ts1 = Timestamp(Date(1_750_000_010_000L))
        val ts2 = Timestamp(Date(1_750_000_020_000L))
        val historical = ChatThread(
            id = "chat_1",
            title = "Alice",
            lastMessageSenderId = "uid_alice",
            lastMessageText = "Old message",
            lastMessageAt = ts1
        )
        // Initial baseline sync must not alert
        assertTrue(
            MessageNotificationCoordinator.collectNewIncomingThreads(
                chats = listOf(historical),
                currentUserId = "uid_bob",
                alertsEnabled = true
            ).isEmpty()
        )

        val ownNew = historical.copy(
            id = "chat_2",
            lastMessageSenderId = "uid_bob",
            lastMessageText = "Sent by me",
            lastMessageAt = ts2
        )
        val incomingNew = ChatThread(
            id = "chat_3",
            title = "Carol",
            lastMessageSenderId = "uid_carol",
            lastMessageText = "Are you online?",
            lastMessageAt = ts2
        )
        val firstTrigger = MessageNotificationCoordinator.collectNewIncomingThreads(
            chats = listOf(historical, ownNew, incomingNew),
            currentUserId = "uid_bob",
            alertsEnabled = true
        )
        assertEquals(listOf("chat_3"), firstTrigger.map { it.id })

        // Duplicate delivery from another observer must be deduplicated
        assertTrue(
            MessageNotificationCoordinator.collectNewIncomingThreads(
                chats = listOf(historical, ownNew, incomingNew),
                currentUserId = "uid_bob",
                alertsEnabled = true
            ).isEmpty()
        )
        MessageNotificationCoordinator.reset()
        MessageNotificationCoordinator.isAppForeground = false
        MessageNotificationCoordinator.isViewingChatsTab = false
    }

    @Test
    fun activeCallStage_diagnosticsChipAndPanel_toggleCleanly() {
        val app = ApplicationProvider.getApplicationContext<Context>().applicationContext as Application
        shadowOf(app).grantPermissions(Manifest.permission.RECORD_AUDIO)

        val session = CallSession(
            id = "PULSE-DIAG1",
            hostId = "uid_alice",
            hostName = "Alice Vance",
            roomCode = "PULSE-DIAG1",
            callType = "audio",
            status = "active",
            participantIds = listOf("uid_alice", "uid_bob"),
            participantNames = listOf("Alice Vance", "Bob Rivera")
        )

        composeRule.setContent {
            PulseCastTheme {
                ActiveCallStage(
                    session = session,
                    currentUserId = "uid_bob",
                    onEndCall = {}
                )
            }
        }

        composeRule.onNodeWithTag("call_network_diagnostics_chip").assertIsDisplayed().performClick()
        composeRule.onNodeWithTag("call_network_diagnostics_panel").assertIsDisplayed()
        composeRule.onNodeWithTag("latency_diagnostic_gauge").assertIsDisplayed()
        composeRule.onNodeWithTag("packet_loss_diagnostic_gauge").assertIsDisplayed()
        composeRule.onNodeWithTag("diagnostics_reconnect_button").assertIsDisplayed()
        composeRule.onNodeWithTag("diagnostics_close_button").performClick()
        composeRule.onNodeWithTag("call_network_diagnostics_panel").assertDoesNotExist()
    }

    @Test
    fun stunTurnProbeDiagnosticCard_displaysGaugesAndTriggersProbeCallback() {
        var probed = false
        val sampleState = StunTurnProbeState(
            phase = ProbePhase.COMPLETED,
            statusMessage = "TURN relay & STUN verified.",
            stunReachable = true,
            turnReachable = true,
            stunGatherMs = 42,
            turnGatherMs = 108,
            probesSent = 16,
            probesTotal = 16,
            probesReceived = 16,
            avgRttMs = 74,
            minRttMs = 62,
            maxRttMs = 96,
            jitterMs = 11,
            packetLossPct = 0.0,
            verifiedRoute = IceRouteType.TURN_RELAY,
            qualityTier = NetworkQualityTier.EXCELLENT,
            hasTurnConfigured = true
        )

        composeRule.setContent {
            PulseCastTheme {
                StunTurnProbeDiagnosticCard(
                    probeState = sampleState,
                    hasTurnConfigured = true,
                    onRunProbe = { probed = true },
                    buttonTestTag = "calls_run_stun_turn_probe_button"
                )
            }
        }

        composeRule.onNodeWithTag("stun_turn_probe_card").assertIsDisplayed()
        composeRule.onNodeWithTag("latency_diagnostic_gauge").assertIsDisplayed()
        composeRule.onNodeWithTag("packet_loss_diagnostic_gauge").assertIsDisplayed()
        composeRule.onNodeWithTag("stun_turn_probe_summary").assertIsDisplayed()
        composeRule.onNodeWithTag("calls_run_stun_turn_probe_button").assertIsDisplayed().performClick()
        assertTrue(probed)
    }
}
