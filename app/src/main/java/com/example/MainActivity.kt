package com.example

import android.Manifest
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.auth.authStateFlow
import com.example.calls.CallActionBus
import com.example.calls.CallActionReceiver
import com.example.calls.CallIncomingCoordinator
import com.example.calls.CallNotificationAction
import com.example.calls.CallNotificationManager
import com.example.calls.CallRingtoneController
import com.example.calls.IncomingCallListenerService
import com.example.calls.IncomingCallOverlay
import com.example.calls.MessageNotificationCoordinator
import com.example.calls.ScreenShareService
import com.example.data.CallSession
import com.example.data.PulseCastRepository
import com.example.media.FirebaseStorageVideoUploader
import com.example.security.configureAppCheck
import com.example.ui.PulseCastViewModel
import com.example.ui.UiState
import com.example.ui.components.CreatorProfileDialog
import com.example.ui.screens.ActiveCallStage
import com.example.ui.screens.AdminPanelScreen
import com.example.ui.screens.AuthScreen
import com.example.ui.screens.CallsScreen
import com.example.ui.screens.MessagingScreen
import com.example.ui.screens.StudioProfileScreen
import com.example.ui.screens.TargetRemoteConsentOverlay
import com.example.ui.screens.VideoFeedScreen
import com.example.ui.theme.PulseCastTheme
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureAppCheck(this, intent)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        enableEdgeToEdge()
        dispatchCallIntent(intent)
        setContent {
            PulseCastTheme {
                AppNavigation()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        configureAppCheck(this, intent)
        dispatchCallIntent(intent)
    }

    private fun dispatchCallIntent(intent: Intent?) {
        intent ?: return
        if (intent.action == CallActionReceiver.ACTION_OPEN_CHAT) {
            val chatId = intent.getStringExtra(CallActionReceiver.EXTRA_CHAT_ID).orEmpty().trim()
            if (chatId.isNotEmpty()) {
                CallNotificationManager(this).dismissMessageNotification(chatId)
                CallActionBus.emitOpenChat(chatId)
            }
            return
        }
        val roomCode = intent.getStringExtra(CallActionReceiver.EXTRA_ROOM_CODE).orEmpty().trim()
        val callAction = intent.getStringExtra(CallActionReceiver.EXTRA_CALL_ACTION) ?: intent.action
        if (roomCode.isEmpty()) return

        when (callAction) {
            CallActionReceiver.ACTION_ANSWER_CALL -> {
                CallIncomingCoordinator.dismissCall(roomCode)
                CallRingtoneController.stopAllGlobal(this)
                CallNotificationManager(this).dismissIncomingCallNotification()
                CallActionBus.setIncomingPreview(null)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    runCatching {
                        (getSystemService(KEYGUARD_SERVICE) as? KeyguardManager)
                            ?.requestDismissKeyguard(this, null)
                    }
                }
                CallActionBus.emit(CallNotificationAction.Answer(roomCode))
            }

            CallActionReceiver.ACTION_HANGUP_CALL -> {
                CallIncomingCoordinator.dismissCall(roomCode)
                CallRingtoneController.stopAllGlobal(this)
                CallNotificationManager(this).dismissOngoingCallNotification()
                CallNotificationManager(this).dismissIncomingCallNotification()
                CallActionBus.setIncomingPreview(null)
                ScreenShareService.stop(this)
                CallActionBus.emit(CallNotificationAction.Hangup(roomCode))
            }

            CallActionReceiver.ACTION_SHOW_INCOMING_CALL -> {
                if (!CallIncomingCoordinator.isDismissed(roomCode)) {
                    val callerName = intent.getStringExtra(CallActionReceiver.EXTRA_CALLER_NAME).orEmpty()
                    val callType = intent.getStringExtra(CallActionReceiver.EXTRA_CALL_TYPE).orEmpty().ifBlank { "video" }
                    val hostId = intent.getStringExtra(CallActionReceiver.EXTRA_HOST_ID).orEmpty()
                    CallActionBus.setIncomingPreview(
                        CallSession(
                            id = roomCode,
                            hostId = hostId,
                            hostName = callerName,
                            roomCode = roomCode,
                            callType = callType,
                            status = "ringing"
                        )
                    )
                }
            }
        }
    }
}

private enum class PulseTab(
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val tag: String
) {
    FEED("Feed", Icons.Filled.PlayCircle, Icons.Outlined.PlayCircle, "nav_feed"),
    CHATS("Chats", Icons.AutoMirrored.Filled.Chat, Icons.AutoMirrored.Outlined.Chat, "nav_chats"),
    CALLS("Calls", Icons.Filled.Call, Icons.Outlined.Call, "nav_calls"),
    STUDIO("Studio", Icons.Filled.Person, Icons.Outlined.Person, "nav_studio"),
    ADMIN("Admin", Icons.Filled.AdminPanelSettings, Icons.Outlined.AdminPanelSettings, "nav_admin")
}

@Composable
fun AppNavigation() {
    val auth = Firebase.auth
    val currentUser by auth.authStateFlow().collectAsStateWithLifecycle(initialValue = auth.currentUser)
    var authRefreshTick by remember { mutableIntStateOf(0) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, auth) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && auth.currentUser != null) {
                authRefreshTick++
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val context = LocalContext.current
    val user = remember(currentUser, authRefreshTick) { currentUser ?: auth.currentUser }

    LaunchedEffect(user?.uid) {
        if (user == null) {
            CallIncomingCoordinator.setSessionPrefs(context, null, false)
            MessageNotificationCoordinator.reset()
            IncomingCallListenerService.stop(context)
        }
    }

    if (user == null) {
        AuthScreen(onAuthSuccess = { authRefreshTick++ })
    } else {
        key(user.uid) {
            PulseCastMainShell(
                currentUserId = user.uid,
                displayName = user.displayName ?: "PulseCast Creator",
                email = user.email ?: "",
                isEmailVerified = user.isEmailVerified,
                photoUrl = user.photoUrl?.toString()
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PulseCastMainShell(
    currentUserId: String,
    displayName: String,
    email: String,
    isEmailVerified: Boolean,
    photoUrl: String?
) {
    val viewModel: PulseCastViewModel = viewModel(
        key = currentUserId,
        factory = viewModelFactory {
            initializer {
                val app = checkNotNull(this[APPLICATION_KEY])
                val databaseId = app.getString(R.string.firestore_database_id)
                val db = FirebaseFirestore.getInstance(databaseId)
                PulseCastViewModel(
                    repository = PulseCastRepository(
                        db = db,
                        videoUploader = FirebaseStorageVideoUploader(appContext = app.applicationContext)
                    ),
                    currentUserId = currentUserId,
                    currentUserName = displayName,
                    currentUserEmail = email,
                    currentUserEmailVerified = isEmailVerified,
                    currentUserPhotoUrl = photoUrl
                )
            }
        }
    )

    val context = LocalContext.current
    val isAdmin by viewModel.isAdmin.collectAsStateWithLifecycle()
    val incomingCall by viewModel.incomingCallSession.collectAsStateWithLifecycle()
    val serviceIncomingCall by CallIncomingCoordinator.serviceIncomingCall.collectAsStateWithLifecycle()
    val pendingIncomingPreview by CallActionBus.pendingIncomingPreview.collectAsStateWithLifecycle()
    val activeCall by viewModel.activeCallSession.collectAsStateWithLifecycle()
    val activeCallSignals by viewModel.activeCallSignals.collectAsStateWithLifecycle()
    val userAccount by viewModel.userAccountState.collectAsStateWithLifecycle()
    val creatorsState by viewModel.creatorsState.collectAsStateWithLifecycle()
    val callParticipantProfiles by viewModel.callParticipantProfiles.collectAsStateWithLifecycle()
    val publicVideosState by viewModel.publicVideosState.collectAsStateWithLifecycle()
    val inspectingCreator by viewModel.inspectingCreator.collectAsStateWithLifecycle()
    val likedVideoIds by viewModel.likedVideoIds.collectAsStateWithLifecycle()
    val likingVideoIds by viewModel.likingVideoIds.collectAsStateWithLifecycle()
    val selectedChatId by viewModel.selectedChatId.collectAsStateWithLifecycle()
    val pendingNotificationAction by CallActionBus.pendingAction.collectAsStateWithLifecycle()
    val pendingOpenChatId by CallActionBus.pendingOpenChatId.collectAsStateWithLifecycle()
    val incomingOrActiveRemoteSession by viewModel.incomingOrActiveRemoteSession.collectAsStateWithLifecycle()
    val targetRemoteSignals by viewModel.targetRemoteSignals.collectAsStateWithLifecycle()
    val publicAppConfig by viewModel.publicAppConfig.collectAsStateWithLifecycle()
    val turnConfig = remember(publicAppConfig) { publicAppConfig?.toTurnRelayConfig() }

    val creatorsById = remember(creatorsState, callParticipantProfiles) {
        buildMap {
            (creatorsState as? UiState.Success)?.data?.forEach { profile ->
                if (profile.userId.isNotBlank()) put(profile.userId, profile)
            }
            putAll(callParticipantProfiles)
        }
    }

    val visibleTabs = remember(isAdmin) {
        if (isAdmin) PulseTab.entries else PulseTab.entries.filter { it != PulseTab.ADMIN }
    }

    var currentTab by rememberSaveable { mutableStateOf(PulseTab.FEED) }
    val snackbarHostState = remember { SnackbarHostState() }

    val callNotificationManager = remember(context) { CallNotificationManager(context) }
    val callRingtoneController = remember(context) { CallRingtoneController(context) }

    val pushAlertsEnabled = (userAccount?.pushCallAlerts != false) || (userAccount?.pushMessageAlerts != false)

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted && pushAlertsEnabled) {
            IncomingCallListenerService.start(context)
        }
    }

    LaunchedEffect(Unit) {
        callNotificationManager.ensureChannels()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    LaunchedEffect(currentUserId, pushAlertsEnabled) {
        viewModel.registerDeviceContext(context)
        CallIncomingCoordinator.setSessionPrefs(context, currentUserId, pushAlertsEnabled)
        if (pushAlertsEnabled) {
            IncomingCallListenerService.start(context)
        } else {
            IncomingCallListenerService.stop(context)
        }
    }

    LaunchedEffect(currentTab, selectedChatId) {
        MessageNotificationCoordinator.isViewingChatsTab = (currentTab == PulseTab.CHATS)
        MessageNotificationCoordinator.activeOpenChatId = selectedChatId
        if (currentTab == PulseTab.CHATS && !selectedChatId.isNullOrBlank()) {
            callNotificationManager.dismissMessageNotification(selectedChatId!!)
        }
    }

    LaunchedEffect(pendingOpenChatId) {
        val chatId = pendingOpenChatId ?: return@LaunchedEffect
        currentTab = PulseTab.CHATS
        viewModel.selectChat(chatId)
        callNotificationManager.dismissMessageNotification(chatId)
        CallActionBus.clearOpenChat(chatId)
    }

    LaunchedEffect(viewModel) {
        kotlinx.coroutines.flow.combine(
            viewModel.chatsState,
            viewModel.userAccountState
        ) { state, account ->
            state to (account?.pushMessageAlerts != false)
        }.collect { (state, messageAlertsEnabled) ->
            val threads = (state as? UiState.Success)?.data ?: return@collect
            val newThreads = MessageNotificationCoordinator.collectNewIncomingThreads(
                chats = threads,
                currentUserId = currentUserId,
                alertsEnabled = messageAlertsEnabled
            )
            for (chat in newThreads) {
                if (MessageNotificationCoordinator.isActivelyViewingChat(chat.id)) {
                    callNotificationManager.dismissMessageNotification(chat.id)
                    continue
                }
                val senderId = chat.lastMessageSenderId.trim()
                val liveCreators = (viewModel.creatorsState.value as? UiState.Success)?.data.orEmpty()
                val profile = liveCreators.firstOrNull { it.userId == senderId }
                    ?: viewModel.callParticipantProfiles.value[senderId]
                val senderName = profile?.displayName?.takeIf { it.isNotBlank() }
                    ?: MessageNotificationCoordinator.resolveSenderName(chat)
                val senderAvatar = CallIncomingCoordinator.decodeAvatarBitmap(profile?.avatarBase64)
                val timestampMs = (chat.lastMessageAt ?: chat.updatedAt)?.toDate()?.time
                    ?: System.currentTimeMillis()
                val isForeground = MessageNotificationCoordinator.isAppForeground
                callNotificationManager.showIncomingMessageNotification(
                    chatId = chat.id,
                    senderName = senderName,
                    threadTitle = chat.title,
                    messageText = chat.lastMessageText,
                    isGroup = chat.isGroup,
                    senderAvatar = senderAvatar,
                    timestampMs = timestampMs,
                    silent = isForeground
                )
                if (isForeground || !callNotificationManager.hasNotificationPermission()) {
                    callRingtoneController.playMessageNotificationTone()
                }
            }
        }
    }

    DisposableEffect(callRingtoneController, callNotificationManager) {
        onDispose {
            callRingtoneController.stopOutgoingRingback()
            callRingtoneController.release()
            if (!CallIncomingCoordinator.isBackgroundServiceRunning) {
                callNotificationManager.dismissIncomingCallNotification()
            }
            callNotificationManager.dismissOngoingCallNotification()
        }
    }

    LaunchedEffect(pendingNotificationAction) {
        val action = pendingNotificationAction ?: return@LaunchedEffect
        if (action is CallNotificationAction.Answer) {
            CallIncomingCoordinator.dismissCall(action.roomCode)
            CallRingtoneController.stopAllGlobal(context)
            callRingtoneController.stopIncomingRingtone()
            callNotificationManager.dismissIncomingCallNotification()
            CallActionBus.setIncomingPreview(null)
            currentTab = PulseTab.CALLS
        }
        viewModel.handleCallNotificationAction(action)
        CallActionBus.clear(action)
    }

    LaunchedEffect(viewModel) {
        kotlinx.coroutines.flow.combine(
            viewModel.incomingCallSession,
            viewModel.userAccountState
        ) { call, account -> call to (account?.pushCallAlerts != false) }
            .collect { (call, alertsEnabled) ->
                if (call != null && alertsEnabled) {
                    val roomCode = call.roomCode.ifBlank { call.id }
                    if (!CallIncomingCoordinator.isBackgroundServiceRunning &&
                        CallIncomingCoordinator.tryClaimRinging(roomCode)
                    ) {
                        val creatorAvatarB64 =
                            viewModel.callParticipantProfiles.value[call.hostId]?.avatarBase64
                                ?: (viewModel.creatorsState.value as? UiState.Success)?.data
                                    ?.firstOrNull { it.userId == call.hostId }?.avatarBase64
                        val callerAvatar = CallIncomingCoordinator.decodeAvatarBitmap(creatorAvatarB64)
                        callNotificationManager.showIncomingCallNotification(call, callerAvatar)
                        callRingtoneController.startIncomingRingtone(roomCode)
                    }
                } else {
                    if (!CallIncomingCoordinator.isBackgroundServiceRunning) {
                        callRingtoneController.stopIncomingRingtone()
                        callNotificationManager.dismissIncomingCallNotification()
                    }
                }
            }
    }

    LaunchedEffect(viewModel) {
        viewModel.activeCallSession.collect { call ->
            if (call != null && call.status == "ringing" && call.hostId == currentUserId) {
                callRingtoneController.startOutgoingRingback(call.roomCode)
            } else {
                callRingtoneController.stopOutgoingRingback()
            }
            if (call != null && call.status == "active") {
                callNotificationManager.showOngoingCallNotification(call)
            } else {
                callNotificationManager.dismissOngoingCallNotification()
            }
        }
    }

    LaunchedEffect(isAdmin) {
        if (!isAdmin && currentTab == PulseTab.ADMIN) {
            currentTab = PulseTab.FEED
        }
    }

    LaunchedEffect(viewModel) {
        viewModel.snackbarEvents.collect { message ->
            snackbarHostState.showSnackbar(message)
        }
    }

    val shellLifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(shellLifecycleOwner, viewModel) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> {
                    MessageNotificationCoordinator.isAppForeground = true
                    viewModel.setUserOnline(true)
                    viewModel.setDeviceOnline(true)
                }
                Lifecycle.Event.ON_STOP -> {
                    MessageNotificationCoordinator.isAppForeground = false
                    viewModel.setUserOnline(false)
                    viewModel.setDeviceOnline(false)
                }
                else -> Unit
            }
        }
        shellLifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            MessageNotificationCoordinator.isAppForeground = false
            shellLifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    LaunchedEffect(shellLifecycleOwner, viewModel) {
        shellLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                delay(60_000L)
                viewModel.recordRecentActivity(force = true)
            }
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val useRail = maxWidth >= 600.dp

        Box(modifier = Modifier.fillMaxSize()) {
            if (activeCall == null) {
                Scaffold(
                    snackbarHost = { SnackbarHost(snackbarHostState) },
                    topBar = {
                    TopAppBar(
                        title = {
                            Text(
                                text = when (currentTab) {
                                    PulseTab.FEED -> "PulseCast Feed"
                                    PulseTab.CHATS -> "Messages"
                                    PulseTab.CALLS -> "Audio & Video Calls"
                                    PulseTab.STUDIO -> "Creator Studio"
                                    PulseTab.ADMIN -> "Admin Console"
                                },
                                style = MaterialTheme.typography.headlineSmall
                            )
                        }
                    )
                },
                bottomBar = {
                    if (!useRail && activeCall == null) {
                        NavigationBar {
                            visibleTabs.forEach { tab ->
                                val selected = currentTab == tab
                                NavigationBarItem(
                                    selected = selected,
                                    onClick = { currentTab = tab },
                                    icon = {
                                        Icon(
                                            imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                                            contentDescription = tab.label
                                        )
                                    },
                                    label = { Text(tab.label) },
                                    modifier = Modifier.testTag(tab.tag)
                                )
                            }
                        }
                    }
                }
            ) { innerPadding ->
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(innerPadding)
                ) {
                    if (useRail && activeCall == null) {
                        NavigationRail {
                            visibleTabs.forEach { tab ->
                                val selected = currentTab == tab
                                NavigationRailItem(
                                    selected = selected,
                                    onClick = { currentTab = tab },
                                    icon = {
                                        Icon(
                                            imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                                            contentDescription = tab.label
                                        )
                                    },
                                    label = { Text(tab.label) },
                                    modifier = Modifier.testTag(tab.tag)
                                )
                            }
                        }
                    }

                    when (currentTab) {
                        PulseTab.FEED -> VideoFeedScreen(viewModel = viewModel, modifier = Modifier.weight(1f))
                        PulseTab.CHATS -> MessagingScreen(
                            viewModel = viewModel,
                            onNavigateToCall = { currentTab = PulseTab.CALLS },
                            modifier = Modifier.weight(1f)
                        )
                        PulseTab.CALLS -> CallsScreen(
                            viewModel = viewModel,
                            modifier = Modifier.weight(1f),
                            renderActiveCallStage = false
                        )
                        PulseTab.STUDIO -> StudioProfileScreen(
                            viewModel = viewModel,
                            onSignedOut = {},
                            modifier = Modifier.weight(1f)
                        )
                            PulseTab.ADMIN -> if (isAdmin) {
                                AdminPanelScreen(viewModel = viewModel, modifier = Modifier.weight(1f))
                            } else {
                                VideoFeedScreen(viewModel = viewModel, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                }
            }

            if (activeCall != null) {
                val liveSession = activeCall!!
                val peerCreator = remember(liveSession, creatorsById, currentUserId) {
                    val peerId = liveSession.participantIds.firstOrNull { it != currentUserId }
                        ?: liveSession.hostId
                    creatorsById[peerId]
                }
                ActiveCallStage(
                    session = liveSession,
                    currentUserId = currentUserId,
                    signals = activeCallSignals,
                    onSendSignal = { recipientId, type, sdp, sdpMid, sdpMLineIndex, candidate ->
                        viewModel.sendCallSignal(
                            callId = liveSession.roomCode,
                            recipientId = recipientId,
                            type = type,
                            sdp = sdp,
                            sdpMid = sdpMid,
                            sdpMLineIndex = sdpMLineIndex,
                            candidate = candidate
                        )
                    },
                    onEndCall = { duration ->
                        CallRingtoneController.stopAllGlobal(context)
                        callRingtoneController.stopOutgoingRingback()
                        callRingtoneController.stopIncomingRingtone()
                        callNotificationManager.dismissOngoingCallNotification()
                        callNotificationManager.dismissIncomingCallNotification()
                        ScreenShareService.stop(context)
                        viewModel.endActiveCall(duration)
                    },
                    modifier = Modifier.fillMaxSize(),
                    peerPhotoUrl = peerCreator?.photoUrl,
                    peerAvatarBase64 = peerCreator?.avatarBase64,
                    peerFallbackName = peerCreator?.displayName,
                    turnConfig = turnConfig
                )
                SnackbarHost(
                    hostState = snackbarHostState,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 72.dp, start = 16.dp, end = 16.dp)
                )
            } else {
                val displayIncomingCall = incomingCall ?: serviceIncomingCall ?: pendingIncomingPreview
                if (displayIncomingCall != null) {
                    val ringingCall = displayIncomingCall
                    val callerCreator = creatorsById[ringingCall.hostId]
                    IncomingCallOverlay(
                        session = ringingCall,
                        onAnswer = {
                            CallIncomingCoordinator.dismissCall(ringingCall.roomCode.ifBlank { ringingCall.id })
                            CallRingtoneController.stopAllGlobal(context)
                            callRingtoneController.stopIncomingRingtone()
                            callNotificationManager.dismissIncomingCallNotification()
                            CallActionBus.setIncomingPreview(null)
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && context is android.app.Activity) {
                                runCatching {
                                    (context.getSystemService(android.content.Context.KEYGUARD_SERVICE) as? KeyguardManager)
                                        ?.requestDismissKeyguard(context, null)
                                }
                            }
                            viewModel.acceptIncomingCall(ringingCall)
                            currentTab = PulseTab.CALLS
                        },
                        onDecline = {
                            CallIncomingCoordinator.dismissCall(ringingCall.roomCode.ifBlank { ringingCall.id })
                            CallRingtoneController.stopAllGlobal(context)
                            callRingtoneController.stopIncomingRingtone()
                            callNotificationManager.dismissIncomingCallNotification()
                            CallActionBus.setIncomingPreview(null)
                            viewModel.declineIncomingCall(ringingCall)
                        },
                        modifier = Modifier.fillMaxSize(),
                        callerPhotoUrl = callerCreator?.photoUrl,
                        callerAvatarBase64 = callerCreator?.avatarBase64
                    )
                } else if (inspectingCreator != null) {
                    val targetCreator = inspectingCreator!!
                    val creatorVideos = remember(publicVideosState, targetCreator.userId) {
                        (publicVideosState as? UiState.Success)?.data
                            ?.filter { it.authorId == targetCreator.userId }
                            .orEmpty()
                    }
                    CreatorProfileDialog(
                        creator = targetCreator,
                        isCurrentUser = targetCreator.userId == currentUserId,
                        creatorVideos = creatorVideos,
                        onDismiss = { viewModel.closeCreatorProfile() },
                        onMessageClick = { peer ->
                            viewModel.closeCreatorProfile()
                            viewModel.startOrOpenDirectChat(peer)
                            currentTab = PulseTab.CHATS
                        },
                        onAudioCallClick = { peer ->
                            viewModel.closeCreatorProfile()
                            viewModel.startCall("audio", targetCreator = peer)
                            currentTab = PulseTab.CALLS
                        },
                        onVideoCallClick = { peer ->
                            viewModel.closeCreatorProfile()
                            viewModel.startCall("video", targetCreator = peer)
                            currentTab = PulseTab.CALLS
                        },
                        onVideoClick = { video ->
                            viewModel.closeCreatorProfile()
                            viewModel.selectVideo(video.id)
                            currentTab = PulseTab.FEED
                        },
                        onEditOwnProfile = {
                            viewModel.closeCreatorProfile()
                            currentTab = PulseTab.STUDIO
                        },
                        likedVideoIds = likedVideoIds,
                        likingVideoIds = likingVideoIds,
                        onToggleLike = { video -> viewModel.toggleVideoLike(video.id) }
                    )
                }
            }

            incomingOrActiveRemoteSession?.let { remoteSession ->
                TargetRemoteConsentOverlay(
                    session = remoteSession,
                    signals = targetRemoteSignals,
                    onApprove = { viewModel.respondToRemoteDeviceRequest(remoteSession, approve = true) },
                    onDecline = { viewModel.respondToRemoteDeviceRequest(remoteSession, approve = false) },
                    onStop = { viewModel.stopTargetRemoteDeviceSession(remoteSession) },
                    onSendSignal = { type, sdp, sdpMid, sdpMLineIndex, candidate ->
                        viewModel.sendRemoteDeviceSignal(
                            sessionId = remoteSession.sessionId,
                            senderRole = "device",
                            recipientRole = "admin",
                            type = type,
                            sdp = sdp,
                            sdpMid = sdpMid,
                            sdpMLineIndex = sdpMLineIndex,
                            candidate = candidate
                        )
                    },
                    modifier = Modifier.fillMaxSize(),
                    turnConfig = turnConfig
                )
            }
        }
    }
}
