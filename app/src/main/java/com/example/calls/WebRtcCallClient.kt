package com.example.calls

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.example.data.CallSignal
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera1Enumerator
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraEnumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import java.util.concurrent.ConcurrentHashMap

enum class RtcConnectionState {
    WAITING_FOR_PEER,
    CONNECTING,
    CONNECTED,
    RECONNECTING,
    UNAVAILABLE
}

class WebRtcCallClient(
    context: Context,
    private val roomCode: String,
    private val selfUid: String,
    private val initialVideoEnabled: Boolean,
    private val receiveOnly: Boolean = false,
    private val initialFrontCamera: Boolean = true,
    private val turnConfig: TurnRelayConfig? = null,
    private val onSendSignal: suspend (
        recipientId: String,
        type: String,
        sdp: String?,
        sdpMid: String?,
        sdpMLineIndex: Int?,
        candidate: String?
    ) -> Unit
) {
    private val appContext = context.applicationContext
    private val clientJob = SupervisorJob()
    private val scope = CoroutineScope(clientJob + Dispatchers.Main.immediate)

    private val _connectionState = MutableStateFlow(RtcConnectionState.WAITING_FOR_PEER)
    val connectionState: StateFlow<RtcConnectionState> = _connectionState.asStateFlow()

    private val _localVideoTrack = MutableStateFlow<VideoTrack?>(null)
    val localVideoTrack: StateFlow<VideoTrack?> = _localVideoTrack.asStateFlow()

    private val _remoteVideoTrack = MutableStateFlow<VideoTrack?>(null)
    val remoteVideoTrack: StateFlow<VideoTrack?> = _remoteVideoTrack.asStateFlow()

    private val _isMediaReady = MutableStateFlow(false)
    val isMediaReady: StateFlow<Boolean> = _isMediaReady.asStateFlow()

    private val _isScreenSharing = MutableStateFlow(false)
    val isScreenSharing: StateFlow<Boolean> = _isScreenSharing.asStateFlow()

    private val _cameraError = MutableStateFlow<String?>(null)
    val cameraError: StateFlow<String?> = _cameraError.asStateFlow()

    val hasTurnRelay: Boolean
        get() = WebRtcIceConfig.hasRelayServer(turnConfig)

    private val _networkDiagnostics = MutableStateFlow(
        CallNetworkDiagnostics(
            qualityTier = NetworkQualityTier.CONNECTING,
            routeType = IceRouteType.UNKNOWN,
            hasTurnConfigured = hasTurnRelay
        )
    )
    val networkDiagnostics: StateFlow<CallNetworkDiagnostics> = _networkDiagnostics.asStateFlow()

    var eglBase: EglBase? = null
        private set

    private var audioDeviceModule: JavaAudioDeviceModule? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var localAudioSource: AudioSource? = null
    private var localAudioTrack: AudioTrack? = null
    private var videoCapturer: CameraVideoCapturer? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var localVideoSource: VideoSource? = null
    private var cameraVideoTrack: VideoTrack? = null

    private var screenCapturer: VideoCapturer? = null
    private var screenSurfaceTextureHelper: SurfaceTextureHelper? = null
    private var screenVideoSource: VideoSource? = null
    private var screenVideoTrack: VideoTrack? = null

    private val peerConnections = ConcurrentHashMap<String, PeerConnection>()
    private val candidateLock = Any()
    private val pendingIceCandidates = mutableMapOf<String, MutableList<IceCandidate>>()
    private val offeredPeers = ConcurrentHashMap.newKeySet<String>()
    private val offerInFlightPeers = ConcurrentHashMap.newKeySet<String>()
    private val pendingOfferPeers = ConcurrentHashMap.newKeySet<String>()
    private val processedSignalIds = ConcurrentHashMap.newKeySet<String>()
    private val iceRestartCounts = ConcurrentHashMap<String, Int>()
    private val lastIceRestartAtMs = ConcurrentHashMap<String, Long>()
    private val disconnectedRetryJobs = ConcurrentHashMap<String, Job>()
    private var statsPollingJob: Job? = null
    private var lastBitrateSample: DiagnosticsBitrateSample? = null

    private var audioManager: AudioManager? = null
    private var previousAudioMode: Int = AudioManager.MODE_NORMAL
    private var previousSpeakerphone: Boolean = false
    private var previousMicMute: Boolean = false
    private var audioFocusRequest: AudioFocusRequest? = null

    @Volatile
    private var isDisposed = false
    @Volatile
    private var isInitialized = false
    @Volatile
    private var isCameraCapturing = false
    private var isMuted = false
    private var isSpeakerOn = initialVideoEnabled
    private var isVideoEnabled = initialVideoEnabled
    private var isFrontFacingCamera = initialFrontCamera

    fun startIfPermitted() {
        if (isDisposed) return
        if (receiveOnly) {
            val ready = runCatching {
                if (!ensurePeerConnectionFactoryReady()) return@runCatching false
                configureAudioRouting(isSpeakerOn)
                true
            }.getOrElse { error ->
                Log.w(TAG, "Receive-only WebRTC initialization failed: ${error.message}")
                _connectionState.value = RtcConnectionState.UNAVAILABLE
                false
            }
            isInitialized = ready
            _isMediaReady.value = ready
            return
        }

        val hasMic = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        val hasCamera = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic && !hasCamera) return

        val ready = runCatching {
            if (!ensurePeerConnectionFactoryReady()) return@runCatching false
            val factory = peerConnectionFactory ?: return@runCatching false
            val egl = eglBase ?: return@runCatching false

            if (hasMic) {
                ensureAudioInitializedIfPermitted(factory)
            }
            if (isVideoEnabled && hasCamera && !_isScreenSharing.value) {
                startLocalVideoCaptureIfPermitted(factory, egl)
            }

            true
        }.getOrElse { error ->
            Log.w(TAG, "WebRTC initialization skipped or failed: ${error.message}")
            _connectionState.value = RtcConnectionState.UNAVAILABLE
            false
        }

        isInitialized = ready
        _isMediaReady.value = ready
    }

    private fun ensureAudioInitializedIfPermitted(factory: PeerConnectionFactory) {
        val hasMic = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) return
        if (audioManager == null) {
            configureAudioRouting(isSpeakerOn)
        } else {
            runCatching { audioManager?.isMicrophoneMute = isMuted }
        }
        if (localAudioTrack == null) {
            val audioConstraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googHighpassFilter", "true"))
            }
            localAudioSource = factory.createAudioSource(audioConstraints)
            val createdTrack = factory.createAudioTrack("pulsecast_audio_$selfUid", localAudioSource)?.apply {
                setEnabled(!isMuted)
            }
            localAudioTrack = createdTrack
            if (createdTrack != null) {
                val streamId = "pulsecast_stream_$selfUid"
                peerConnections.forEach { (peerId, pc) ->
                    val audioTransceiver = runCatching {
                        pc.transceivers.firstOrNull {
                            it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO
                        }
                    }.getOrNull()
                    if (audioTransceiver != null) {
                        runCatching { audioTransceiver.sender.setTrack(createdTrack, false) }
                        if (audioTransceiver.direction != RtpTransceiver.RtpTransceiverDirection.SEND_RECV &&
                            audioTransceiver.direction != RtpTransceiver.RtpTransceiverDirection.SEND_ONLY
                        ) {
                            val nextDir = if (audioTransceiver.direction == RtpTransceiver.RtpTransceiverDirection.RECV_ONLY) {
                                RtpTransceiver.RtpTransceiverDirection.SEND_RECV
                            } else {
                                RtpTransceiver.RtpTransceiverDirection.SEND_ONLY
                            }
                            runCatching { audioTransceiver.direction = nextDir }
                            createAndSendOffer(peerId, pc)
                        }
                    } else {
                        runCatching { pc.addTrack(createdTrack, listOf(streamId)) }
                        createAndSendOffer(peerId, pc)
                    }
                }
            }
        }
    }

    private fun ensurePeerConnectionFactoryReady(): Boolean {
        if (isDisposed) return false
        if (peerConnectionFactory != null && eglBase != null) return true
        return runCatching {
            ensureNativeInitialized(appContext)
            if (audioManager == null) {
                configureAudioRouting(isSpeakerOn)
            }

            val egl = eglBase ?: EglBase.create().also { eglBase = it }
            val adm = audioDeviceModule ?: run {
                val recordErrorCallback = object : JavaAudioDeviceModule.AudioRecordErrorCallback {
                    override fun onWebRtcAudioRecordInitError(errorMessage: String?) {
                        Log.w(TAG, "AudioRecord init error: $errorMessage")
                    }

                    override fun onWebRtcAudioRecordStartError(
                        errorCode: JavaAudioDeviceModule.AudioRecordStartErrorCode?,
                        errorMessage: String?
                    ) {
                        Log.w(TAG, "AudioRecord start error ($errorCode): $errorMessage")
                    }

                    override fun onWebRtcAudioRecordError(errorMessage: String?) {
                        Log.w(TAG, "AudioRecord error: $errorMessage")
                    }
                }
                val trackErrorCallback = object : JavaAudioDeviceModule.AudioTrackErrorCallback {
                    override fun onWebRtcAudioTrackInitError(errorMessage: String?) {
                        Log.w(TAG, "AudioTrack init error: $errorMessage")
                    }

                    override fun onWebRtcAudioTrackStartError(
                        errorCode: JavaAudioDeviceModule.AudioTrackStartErrorCode?,
                        errorMessage: String?
                    ) {
                        Log.w(TAG, "AudioTrack start error ($errorCode): $errorMessage")
                    }

                    override fun onWebRtcAudioTrackError(errorMessage: String?) {
                        Log.w(TAG, "AudioTrack error: $errorMessage")
                    }
                }
                runCatching {
                    JavaAudioDeviceModule.builder(appContext)
                        .setUseHardwareAcousticEchoCanceler(true)
                        .setUseHardwareNoiseSuppressor(true)
                        .setAudioRecordErrorCallback(recordErrorCallback)
                        .setAudioTrackErrorCallback(trackErrorCallback)
                        .createAudioDeviceModule()
                }.getOrElse {
                    JavaAudioDeviceModule.builder(appContext)
                        .setUseHardwareAcousticEchoCanceler(false)
                        .setUseHardwareNoiseSuppressor(false)
                        .setAudioRecordErrorCallback(recordErrorCallback)
                        .setAudioTrackErrorCallback(trackErrorCallback)
                        .createAudioDeviceModule()
                }.also { audioDeviceModule = it }
            }

            if (peerConnectionFactory == null) {
                peerConnectionFactory = PeerConnectionFactory.builder()
                    .setOptions(PeerConnectionFactory.Options())
                    .setAudioDeviceModule(adm)
                    .setVideoEncoderFactory(
                        DefaultVideoEncoderFactory(egl.eglBaseContext, true, false)
                    )
                    .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
                    .createPeerConnectionFactory()
            }
            true
        }.getOrElse { error ->
            Log.w(TAG, "WebRTC factory initialization failed: ${error.message}")
            false
        }
    }

    private fun selectBestCaptureFormat(
        enumerator: CameraEnumerator,
        deviceName: String
    ): Triple<Int, Int, Int> {
        val formats = runCatching { enumerator.getSupportedFormats(deviceName) }.getOrNull().orEmpty()
        if (formats.isEmpty()) return Triple(640, 480, 24)
        val best = formats.minByOrNull { format ->
            val targetPixels = 960 * 540
            val diff = kotlin.math.abs(format.width * format.height - targetPixels)
            val hdPenalty = if (format.width > 1280 || format.height > 720) 4_000_000 else 0
            diff + hdPenalty
        } ?: return Triple(640, 480, 24)
        val rawFps = if (best.framerate.max > 1000) best.framerate.max / 1000 else best.framerate.max
        val maxFps = rawFps.coerceIn(15, 30)
        return Triple(best.width, best.height, maxFps)
    }

    private var captureWidth = 640
    private var captureHeight = 480
    private var captureFps = 24

    private fun startLocalVideoCaptureIfPermitted(factory: PeerConnectionFactory, egl: EglBase) {
        if (isDisposed) return
        val hasCamera = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasCamera) return
        val existingCameraTrack = cameraVideoTrack
        if (existingCameraTrack != null) {
            existingCameraTrack.setEnabled(isVideoEnabled)
            if (isVideoEnabled && !isCameraCapturing) {
                isCameraCapturing = runCatching {
                    videoCapturer?.startCapture(captureWidth, captureHeight, captureFps)
                    true
                }.getOrDefault(false)
            }
            _cameraError.value = null
            if (!_isScreenSharing.value) {
                _localVideoTrack.value = existingCameraTrack
                attachOrReplaceLocalVideoTrack(existingCameraTrack)
            }
            return
        }

        val enumerators: List<CameraEnumerator> = buildList {
            if (runCatching { Camera2Enumerator.isSupported(appContext) }.getOrDefault(false)) {
                add(Camera2Enumerator(appContext))
            }
            add(Camera1Enumerator(true))
            add(Camera1Enumerator(false))
        }

        val cameraEventsHandler = object : CameraVideoCapturer.CameraEventsHandler {
            override fun onCameraError(errorDescription: String?) {
                if (isDisposed) return
                Log.w(TAG, "Camera runtime error: $errorDescription")
                isCameraCapturing = false
                if (!errorDescription.isNullOrBlank()) {
                    _cameraError.value = errorDescription
                }
            }

            override fun onCameraDisconnected() {
                if (isDisposed) return
                isCameraCapturing = false
            }

            override fun onCameraFreezed(errorDescription: String?) {
                if (isDisposed) return
                Log.w(TAG, "Camera freeze detected: $errorDescription")
            }

            override fun onCameraOpening(cameraName: String?) {}

            override fun onFirstFrameAvailable() {
                if (isDisposed) return
                _cameraError.value = null
            }

            override fun onCameraClosed() {
                isCameraCapturing = false
            }
        }

        var lastFailure: Throwable? = null
        for (enumerator in enumerators) {
            if (isDisposed) return
            val deviceName = runCatching {
                val names = enumerator.deviceNames
                if (isFrontFacingCamera) {
                    names.firstOrNull { enumerator.isFrontFacing(it) } ?: names.firstOrNull()
                } else {
                    names.firstOrNull { !enumerator.isFrontFacing(it) } ?: names.firstOrNull()
                }
            }.getOrNull() ?: continue

            var localCapturer: CameraVideoCapturer? = null
            var localTexHelper: SurfaceTextureHelper? = null
            var localSource: VideoSource? = null
            var localTrack: VideoTrack? = null

            val started = runCatching {
                val capturer = enumerator.createCapturer(deviceName, cameraEventsHandler)
                    ?: error("No capturer available for $deviceName")
                localCapturer = capturer
                val texHelper = SurfaceTextureHelper.create("PulseCastCaptureThread", egl.eglBaseContext)
                    ?: error("SurfaceTextureHelper creation failed")
                localTexHelper = texHelper
                val videoSource = factory.createVideoSource(capturer.isScreencast)
                localSource = videoSource
                val (w, h, fps) = selectBestCaptureFormat(enumerator, deviceName)
                captureWidth = w
                captureHeight = h
                captureFps = fps
                capturer.initialize(texHelper, appContext, videoSource.capturerObserver)
                capturer.startCapture(w, h, fps)
                if (isDisposed) error("Disposed while starting camera")
                val track = factory.createVideoTrack("pulsecast_video_$selfUid", videoSource).apply {
                    setEnabled(isVideoEnabled)
                }
                localTrack = track
                videoCapturer = capturer
                surfaceTextureHelper = texHelper
                localVideoSource = videoSource
                cameraVideoTrack = track
                isCameraCapturing = true
                _cameraError.value = null
                if (!_isScreenSharing.value) {
                    _localVideoTrack.value = track
                    attachOrReplaceLocalVideoTrack(track)
                }
                true
            }.getOrElse { error ->
                lastFailure = error
                Log.w(TAG, "Camera capture attempt failed (${enumerator.javaClass.simpleName}): ${error.message}")
                runCatching { localTrack?.dispose() }
                runCatching { localCapturer?.stopCapture() }
                runCatching { localCapturer?.dispose() }
                runCatching { localSource?.dispose() }
                runCatching { localTexHelper?.dispose() }
                false
            }
            if (started) return
        }

        isCameraCapturing = false
        if (!isDisposed) {
            _cameraError.value = lastFailure?.localizedMessage ?: "Camera device is unavailable"
        }
    }

    fun retryCamera() {
        if (isDisposed) return
        _cameraError.value = null
        isVideoEnabled = true
        if (!ensurePeerConnectionFactoryReady()) return
        val factory = peerConnectionFactory ?: return
        val egl = eglBase ?: return
        startLocalVideoCaptureIfPermitted(factory, egl)
        isInitialized = true
        _isMediaReady.value = true
    }

    fun startScreenShare(permissionResultData: Intent): Boolean {
        if (isDisposed) return false
        if (!ensurePeerConnectionFactoryReady()) return false
        val factory = peerConnectionFactory ?: return false
        val egl = eglBase ?: return false

        releaseScreenResources()

        runCatching { videoCapturer?.stopCapture() }
        isCameraCapturing = false
        cameraVideoTrack?.setEnabled(false)

        return runCatching {
            val projectionCallback = object : MediaProjection.Callback() {
                override fun onStop() {
                    scope.launch {
                        stopScreenShare()
                    }
                }
            }
            val capturer = ScreenCapturerAndroid(permissionResultData, projectionCallback)
            val metrics = appContext.resources.displayMetrics
            val rawW = metrics.widthPixels.coerceAtLeast(360)
            val rawH = metrics.heightPixels.coerceAtLeast(640)
            val scale = minOf(1f, 1280f / maxOf(rawW, rawH).toFloat())
            val captureW = ((rawW * scale).toInt() and 0xFFFE).coerceAtLeast(320)
            val captureH = ((rawH * scale).toInt() and 0xFFFE).coerceAtLeast(320)

            val texHelper = SurfaceTextureHelper.create("PulseCastScreenThread", egl.eglBaseContext)
            val videoSource = factory.createVideoSource(capturer.isScreencast)
            capturer.initialize(texHelper, appContext, videoSource.capturerObserver)
            capturer.startCapture(captureW, captureH, 15)

            val track = factory.createVideoTrack("pulsecast_screen_$selfUid", videoSource).apply {
                setEnabled(true)
            }

            screenCapturer = capturer
            screenSurfaceTextureHelper = texHelper
            screenVideoSource = videoSource
            screenVideoTrack = track
            _isScreenSharing.value = true
            _localVideoTrack.value = track
            isInitialized = true
            _isMediaReady.value = true

            attachOrReplaceLocalVideoTrack(track)
            true
        }.getOrElse { error ->
            Log.w(TAG, "Could not start WebRTC screen share: ${error.message}")
            releaseScreenResources()
            _isScreenSharing.value = false
            ScreenShareService.stop(appContext)
            if (isVideoEnabled) {
                cameraVideoTrack?.let {
                    it.setEnabled(true)
                    if (!isCameraCapturing) {
                        isCameraCapturing = runCatching {
                            videoCapturer?.startCapture(captureWidth, captureHeight, captureFps)
                            true
                        }.getOrDefault(false)
                    }
                    _localVideoTrack.value = it
                }
            } else {
                _localVideoTrack.value = null
            }
            false
        }
    }

    fun stopScreenShare() {
        val wasSharing = _isScreenSharing.value || screenCapturer != null || screenVideoTrack != null
        _isScreenSharing.value = false
        releaseScreenResources()
        ScreenShareService.stop(appContext)
        if (!wasSharing || isDisposed) return

        val factory = peerConnectionFactory
        val egl = eglBase
        if (isVideoEnabled && factory != null && egl != null) {
            if (cameraVideoTrack != null) {
                cameraVideoTrack?.setEnabled(true)
                if (!isCameraCapturing) {
                    isCameraCapturing = runCatching {
                        videoCapturer?.startCapture(captureWidth, captureHeight, captureFps)
                        true
                    }.getOrDefault(false)
                }
                _localVideoTrack.value = cameraVideoTrack
                attachOrReplaceLocalVideoTrack(cameraVideoTrack)
            } else {
                startLocalVideoCaptureIfPermitted(factory, egl)
            }
        } else {
            _localVideoTrack.value = null
            attachOrReplaceLocalVideoTrack(null)
        }
    }

    private fun releaseScreenResources() {
        runCatching { screenVideoTrack?.setEnabled(false) }
        runCatching { screenCapturer?.stopCapture() }
        runCatching { screenCapturer?.dispose() }
        screenCapturer = null

        runCatching { screenVideoSource?.dispose() }
        screenVideoSource = null

        runCatching { screenSurfaceTextureHelper?.dispose() }
        screenSurfaceTextureHelper = null

        runCatching { screenVideoTrack?.dispose() }
        screenVideoTrack = null
    }

    private fun attachOrReplaceLocalVideoTrack(track: VideoTrack?) {
        val streamId = "pulsecast_stream_$selfUid"
        peerConnections.forEach { (peerId, pc) ->
            val videoTransceiver = runCatching {
                pc.transceivers.firstOrNull {
                    it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO
                }
            }.getOrNull()

            if (track != null) {
                if (videoTransceiver != null) {
                    runCatching { videoTransceiver.sender.setTrack(track, false) }
                    val currentDir = videoTransceiver.direction
                    if (currentDir != RtpTransceiver.RtpTransceiverDirection.SEND_RECV &&
                        currentDir != RtpTransceiver.RtpTransceiverDirection.SEND_ONLY
                    ) {
                        val nextDir = if (currentDir == RtpTransceiver.RtpTransceiverDirection.RECV_ONLY) {
                            RtpTransceiver.RtpTransceiverDirection.SEND_RECV
                        } else {
                            RtpTransceiver.RtpTransceiverDirection.SEND_ONLY
                        }
                        runCatching { videoTransceiver.direction = nextDir }
                        createAndSendOffer(peerId, pc)
                    }
                } else {
                    runCatching { pc.addTrack(track, listOf(streamId)) }
                    createAndSendOffer(peerId, pc)
                }
            } else if (videoTransceiver != null) {
                runCatching { videoTransceiver.sender.setTrack(null, false) }
                val currentDir = videoTransceiver.direction
                if (currentDir == RtpTransceiver.RtpTransceiverDirection.SEND_RECV) {
                    runCatching {
                        videoTransceiver.direction = RtpTransceiver.RtpTransceiverDirection.RECV_ONLY
                    }
                    createAndSendOffer(peerId, pc)
                } else if (currentDir == RtpTransceiver.RtpTransceiverDirection.SEND_ONLY) {
                    runCatching {
                        videoTransceiver.direction = RtpTransceiver.RtpTransceiverDirection.INACTIVE
                    }
                    createAndSendOffer(peerId, pc)
                }
            }
        }
    }

    fun syncParticipants(participantIds: List<String>, sessionStatus: String) {
        if (isDisposed || sessionStatus != "active") return
        if (!isInitialized) {
            startIfPermitted()
            if (!isInitialized) return
        }

        val remotePeers = participantIds.filter { it.isNotBlank() && it != selfUid }.distinct()
        if (remotePeers.isEmpty()) {
            _connectionState.value = RtcConnectionState.WAITING_FOR_PEER
            return
        }

        remotePeers.forEach { peerId ->
            val pc = getOrCreatePeerConnection(peerId) ?: return@forEach
            if (selfUid < peerId && offeredPeers.add(peerId)) {
                _connectionState.value = RtcConnectionState.CONNECTING
                createAndSendOffer(peerId, pc)
            }
        }
    }

    fun handleIncomingSignals(signals: List<CallSignal>) {
        if (isDisposed || !isInitialized) return
        for (signal in signals) {
            val key = signal.id.ifBlank {
                "${signal.senderId}:${signal.type}:${signal.sdp?.hashCode() ?: signal.candidate.hashCode()}"
            }
            if (!processedSignalIds.add(key)) continue
            if (signal.senderId == selfUid || signal.senderId.isBlank()) continue
            if (signal.recipientId != selfUid && signal.recipientId != "all") continue

            when (signal.type) {
                "offer" -> {
                    val sdp = signal.sdp ?: continue
                    val pc = getOrCreatePeerConnection(signal.senderId) ?: continue
                    _connectionState.value = RtcConnectionState.CONNECTING
                    val offerDesc = SessionDescription(SessionDescription.Type.OFFER, sdp)
                    val applyRemoteOffer = {
                        if (!isDisposed) {
                            runCatching {
                                pc.setRemoteDescription(object : SimpleSdpObserver("setRemoteOffer") {
                                    override fun onSetSuccess() {
                                        if (isDisposed) return
                                        flushPendingCandidates(signal.senderId, pc)
                                        val constraints = MediaConstraints().apply {
                                            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
                                            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "true"))
                                        }
                                        runCatching {
                                            pc.createAnswer(object : SimpleSdpObserver("createAnswer") {
                                                override fun onCreateSuccess(desc: SessionDescription?) {
                                                    if (desc == null || isDisposed) return
                                                    runCatching {
                                                        pc.setLocalDescription(object : SimpleSdpObserver("setLocalAnswer") {
                                                            override fun onSetSuccess() {
                                                                if (isDisposed) return
                                                                scope.launch {
                                                                    if (isDisposed) return@launch
                                                                    refreshRemoteVideoTrack()
                                                                    onSendSignal(
                                                                        signal.senderId,
                                                                        "answer",
                                                                        desc.description,
                                                                        null,
                                                                        null,
                                                                        null
                                                                    )
                                                                }
                                                            }
                                                        }, desc)
                                                    }
                                                }
                                            }, constraints)
                                        }
                                    }
                                }, offerDesc)
                            }
                        }
                    }
                    val sigState = runCatching { pc.signalingState() }.getOrNull()
                    if (sigState != null && sigState != PeerConnection.SignalingState.STABLE) {
                        val isPolite = selfUid > signal.senderId
                        if (!isPolite) {
                            continue
                        }
                        runCatching {
                            pc.setLocalDescription(object : SimpleSdpObserver("rollbackOffer") {
                                override fun onSetSuccess() {
                                    applyRemoteOffer()
                                }
                            }, SessionDescription(SessionDescription.Type.ROLLBACK, ""))
                        }
                    } else {
                        applyRemoteOffer()
                    }
                }

                "answer" -> {
                    val sdp = signal.sdp ?: continue
                    val pc = peerConnections[signal.senderId] ?: continue
                    val sigState = runCatching { pc.signalingState() }.getOrNull()
                    if (sigState != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) continue
                    val answerDesc = SessionDescription(SessionDescription.Type.ANSWER, sdp)
                    runCatching {
                        pc.setRemoteDescription(object : SimpleSdpObserver("setRemoteAnswer") {
                            override fun onSetSuccess() {
                                if (isDisposed) return
                                flushPendingCandidates(signal.senderId, pc)
                                scope.launch {
                                    if (isDisposed) return@launch
                                    refreshRemoteVideoTrack()
                                    if (runCatching { pc.signalingState() }.getOrNull() == PeerConnection.SignalingState.STABLE &&
                                        pendingOfferPeers.remove(signal.senderId)
                                    ) {
                                        createAndSendOffer(signal.senderId, pc)
                                    }
                                }
                            }
                        }, answerDesc)
                    }
                }

                "candidate" -> {
                    val candidateText = signal.candidate?.takeIf { it.isNotBlank() } ?: continue
                    val sdpMid = signal.sdpMid ?: "0"
                    val sdpMLineIndex = signal.sdpMLineIndex ?: 0
                    val ice = IceCandidate(sdpMid, sdpMLineIndex, candidateText)
                    val pc = peerConnections[signal.senderId]
                    val addedDirectly = synchronized(candidateLock) {
                        if (pc != null && runCatching { pc.remoteDescription != null }.getOrDefault(false)) {
                            true
                        } else {
                            pendingIceCandidates.getOrPut(signal.senderId) { mutableListOf() }.add(ice)
                            false
                        }
                    }
                    if (addedDirectly && pc != null) {
                        runCatching { pc.addIceCandidate(ice) }
                    }
                }
            }
        }
    }

    fun triggerIceRestart() {
        if (isDisposed || !isInitialized) return
        peerConnections.forEach { (peerId, pc) ->
            iceRestartCounts[peerId] = 0
            lastIceRestartAtMs[peerId] = 0L
            attemptIceRestart(peerId, pc, force = true)
        }
    }

    private fun attemptIceRestart(peerId: String, pc: PeerConnection, force: Boolean = false) {
        if (isDisposed) return
        val now = System.currentTimeMillis()
        val lastAt = lastIceRestartAtMs[peerId] ?: 0L
        val count = iceRestartCounts[peerId] ?: 0
        if (!force && (count >= 3 || now - lastAt < 4_000L)) return
        lastIceRestartAtMs[peerId] = now
        iceRestartCounts[peerId] = count + 1
        _connectionState.value = RtcConnectionState.RECONNECTING
        createAndSendOffer(peerId, pc, iceRestart = true)
    }

    private fun createAndSendOffer(peerId: String, pc: PeerConnection, iceRestart: Boolean = false) {
        if (isDisposed) return
        val sigState = runCatching { pc.signalingState() }.getOrNull() ?: return
        if (sigState != PeerConnection.SignalingState.STABLE || !offerInFlightPeers.add(peerId)) {
            pendingOfferPeers.add(peerId)
            return
        }
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "true"))
            if (iceRestart) {
                mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
            }
        }
        runCatching {
            pc.createOffer(object : SimpleSdpObserver("createOffer") {
                override fun onCreateSuccess(desc: SessionDescription?) {
                    if (desc == null || isDisposed) {
                        offerInFlightPeers.remove(peerId)
                        return
                    }
                    if (runCatching { pc.signalingState() }.getOrNull() != PeerConnection.SignalingState.STABLE) {
                        offerInFlightPeers.remove(peerId)
                        pendingOfferPeers.add(peerId)
                        return
                    }
                    runCatching {
                        pc.setLocalDescription(object : SimpleSdpObserver("setLocalOffer") {
                            override fun onSetSuccess() {
                                offerInFlightPeers.remove(peerId)
                                if (isDisposed) return
                                scope.launch {
                                    if (isDisposed) return@launch
                                    onSendSignal(
                                        peerId,
                                        "offer",
                                        desc.description,
                                        null,
                                        null,
                                        null
                                    )
                                }
                            }

                            override fun onSetFailure(error: String?) {
                                super.onSetFailure(error)
                                offerInFlightPeers.remove(peerId)
                                pendingOfferPeers.add(peerId)
                            }
                        }, desc)
                    }.onFailure {
                        offerInFlightPeers.remove(peerId)
                    }
                }

                override fun onCreateFailure(error: String?) {
                    super.onCreateFailure(error)
                    offerInFlightPeers.remove(peerId)
                }
            }, constraints)
        }.onFailure {
            offerInFlightPeers.remove(peerId)
        }
    }

    private fun flushPendingCandidates(peerId: String, pc: PeerConnection) {
        if (isDisposed) return
        val queued = synchronized(candidateLock) {
            pendingIceCandidates.remove(peerId)?.toList().orEmpty()
        }
        queued.forEach { candidate ->
            if (!isDisposed) {
                runCatching { pc.addIceCandidate(candidate) }
            }
        }
    }

    private fun getOrCreatePeerConnection(peerId: String): PeerConnection? {
        peerConnections[peerId]?.let { return it }
        val factory = peerConnectionFactory ?: return null

        val iceServers = WebRtcIceConfig.toPeerConnectionIceServers(turnConfig)
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            iceTransportsType = PeerConnection.IceTransportsType.ALL
            tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
            iceCandidatePoolSize = 4
        }

        val observer = object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {
                if (state == PeerConnection.SignalingState.STABLE && !isDisposed) {
                    scope.launch {
                        if (isDisposed) return@launch
                        refreshRemoteVideoTrack()
                        if (pendingOfferPeers.remove(peerId)) {
                            createAndSendOffer(peerId, pcOrNull() ?: return@launch)
                        }
                    }
                }
            }

            private fun pcOrNull(): PeerConnection? = peerConnections[peerId]

            override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                if (isDisposed) return
                val iceStateLabel = newState?.name?.lowercase() ?: "unknown"
                when (newState) {
                    PeerConnection.IceConnectionState.CHECKING -> {
                        disconnectedRetryJobs.remove(peerId)?.cancel()
                        _connectionState.value = RtcConnectionState.CONNECTING
                        _networkDiagnostics.value = _networkDiagnostics.value.copy(
                            qualityTier = NetworkQualityTier.CONNECTING,
                            iceConnectionState = iceStateLabel
                        )
                    }
                    PeerConnection.IceConnectionState.CONNECTED,
                    PeerConnection.IceConnectionState.COMPLETED -> {
                        disconnectedRetryJobs.remove(peerId)?.cancel()
                        iceRestartCounts[peerId] = 0
                        _connectionState.value = RtcConnectionState.CONNECTED
                        _networkDiagnostics.value = _networkDiagnostics.value.copy(
                            qualityTier = CallNetworkDiagnosticsEngine.classifyNetworkQuality(
                                rtcState = RtcConnectionState.CONNECTED,
                                rttMs = _networkDiagnostics.value.rttMs,
                                packetLossPct = _networkDiagnostics.value.packetLossPct
                            ),
                            iceConnectionState = iceStateLabel
                        )
                        scope.launch {
                            if (!isDisposed) refreshRemoteVideoTrack()
                        }
                    }
                    PeerConnection.IceConnectionState.DISCONNECTED -> {
                        _connectionState.value = RtcConnectionState.RECONNECTING
                        _networkDiagnostics.value = _networkDiagnostics.value.copy(
                            qualityTier = NetworkQualityTier.POOR,
                            iceConnectionState = iceStateLabel
                        )
                        disconnectedRetryJobs.remove(peerId)?.cancel()
                        disconnectedRetryJobs[peerId] = scope.launch {
                            delay(5_000L)
                            if (isDisposed) return@launch
                            val activePc = pcOrNull() ?: return@launch
                            val currentIce = runCatching { activePc.iceConnectionState() }.getOrNull()
                            if (currentIce == PeerConnection.IceConnectionState.DISCONNECTED ||
                                currentIce == PeerConnection.IceConnectionState.FAILED
                            ) {
                                attemptIceRestart(peerId, activePc)
                            }
                        }
                    }
                    PeerConnection.IceConnectionState.FAILED -> {
                        _connectionState.value = RtcConnectionState.RECONNECTING
                        _networkDiagnostics.value = _networkDiagnostics.value.copy(
                            qualityTier = NetworkQualityTier.POOR,
                            iceConnectionState = iceStateLabel
                        )
                        disconnectedRetryJobs.remove(peerId)?.cancel()
                        scope.launch {
                            if (isDisposed) return@launch
                            val activePc = pcOrNull() ?: return@launch
                            attemptIceRestart(peerId, activePc)
                        }
                    }
                    else -> {
                        _networkDiagnostics.value = _networkDiagnostics.value.copy(
                            iceConnectionState = iceStateLabel
                        )
                    }
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}

            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {}

            override fun onIceCandidate(candidate: IceCandidate?) {
                val candidateSdp = candidate?.sdp?.takeIf { it.isNotBlank() } ?: return
                if (isDisposed) return
                scope.launch {
                    if (isDisposed) return@launch
                    onSendSignal(
                        peerId,
                        "candidate",
                        null,
                        candidate.sdpMid,
                        candidate.sdpMLineIndex,
                        candidateSdp
                    )
                }
            }

            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}

            override fun onAddStream(stream: MediaStream?) {
                if (isDisposed) return
                val remoteVideo = stream?.videoTracks?.firstOrNull() ?: return
                scope.launch {
                    if (isDisposed) return@launch
                    if (runCatching { remoteVideo.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)) {
                        updateRemoteVideoTrackIfChanged(remoteVideo)
                    }
                }
            }

            override fun onRemoveStream(stream: MediaStream?) {
                if (isDisposed) return
                scope.launch {
                    if (!isDisposed) refreshRemoteVideoTrack()
                }
            }

            override fun onDataChannel(channel: DataChannel?) {}

            override fun onRenegotiationNeeded() {}

            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {
                if (isDisposed) return
                val track = receiver?.track()
                if (track is VideoTrack) {
                    scope.launch {
                        if (isDisposed) return@launch
                        if (runCatching { track.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)) {
                            updateRemoteVideoTrackIfChanged(track)
                        }
                    }
                }
            }

            override fun onTrack(transceiver: RtpTransceiver?) {
                if (isDisposed) return
                val track = transceiver?.receiver?.track()
                if (track is VideoTrack) {
                    scope.launch {
                        if (isDisposed) return@launch
                        if (runCatching { track.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)) {
                            updateRemoteVideoTrackIfChanged(track)
                        }
                    }
                }
            }
        }

        val pc = factory.createPeerConnection(rtcConfig, observer) ?: return null
        val streamId = "pulsecast_stream_$selfUid"
        val audioTrack = localAudioTrack
        if (audioTrack != null) {
            pc.addTrack(audioTrack, listOf(streamId))
        } else {
            runCatching {
                pc.addTransceiver(
                    MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO,
                    RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY)
                )
            }
        }
        val videoTrack = _localVideoTrack.value
        if (videoTrack != null) {
            pc.addTrack(videoTrack, listOf(streamId))
        } else if (initialVideoEnabled) {
            runCatching {
                pc.addTransceiver(
                    MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
                    RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.RECV_ONLY)
                )
            }
        }
        peerConnections[peerId] = pc
        startDiagnosticsPolling()
        return pc
    }

    private fun startDiagnosticsPolling() {
        if (statsPollingJob?.isActive == true || isDisposed) return
        statsPollingJob = scope.launch {
            while (!isDisposed) {
                val activePc = peerConnections.values.firstOrNull()
                if (activePc != null) {
                    val iceName = runCatching { activePc.iceConnectionState()?.name?.lowercase() }
                        .getOrNull() ?: "new"
                    runCatching {
                        activePc.getStats { report ->
                            if (isDisposed) return@getStats
                            val extracted = CallNetworkDiagnosticsEngine.extractFromRtcStatsReport(
                                report = report,
                                rtcState = _connectionState.value,
                                iceConnectionState = iceName,
                                hasTurnConfigured = hasTurnRelay,
                                previousSample = lastBitrateSample
                            )
                            lastBitrateSample = extracted.nextSample
                            _networkDiagnostics.value = extracted.diagnostics
                        }
                    }
                }
                delay(2_000L)
            }
        }
    }

    fun setMuted(muted: Boolean) {
        isMuted = muted
        runCatching { localAudioTrack?.setEnabled(!muted) }
        runCatching { audioManager?.isMicrophoneMute = muted }
    }

    fun setSpeakerphone(enabled: Boolean) {
        isSpeakerOn = enabled
        applySpeakerRouting(enabled)
    }

    private fun updateRemoteVideoTrackIfChanged(candidate: VideoTrack?) {
        if (isDisposed) return
        val liveCandidate = candidate?.takeIf {
            runCatching { it.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)
        }
        val current = _remoteVideoTrack.value
        if (current === liveCandidate) return
        if (current != null &&
            liveCandidate != null &&
            runCatching {
                current.id() == liveCandidate.id() && current.state() == MediaStreamTrack.State.LIVE
            }.getOrDefault(false)
        ) {
            return
        }
        _remoteVideoTrack.value = liveCandidate
    }

    private fun refreshRemoteVideoTrack() {
        if (isDisposed) return
        val activeTrack = peerConnections.values
            .flatMap { pc -> runCatching { pc.transceivers }.getOrDefault(emptyList()) }
            .firstOrNull { transceiver ->
                if (transceiver.mediaType != MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO) {
                    return@firstOrNull false
                }
                val track = transceiver.receiver?.track() as? VideoTrack ?: return@firstOrNull false
                if (!runCatching { track.state() == MediaStreamTrack.State.LIVE }.getOrDefault(false)) {
                    return@firstOrNull false
                }
                val currentDir = transceiver.currentDirection
                if (currentDir != null) {
                    currentDir == RtpTransceiver.RtpTransceiverDirection.RECV_ONLY ||
                        currentDir == RtpTransceiver.RtpTransceiverDirection.SEND_RECV
                } else {
                    transceiver.direction == RtpTransceiver.RtpTransceiverDirection.RECV_ONLY ||
                        transceiver.direction == RtpTransceiver.RtpTransceiverDirection.SEND_RECV
                }
            }
            ?.receiver
            ?.track() as? VideoTrack
        updateRemoteVideoTrackIfChanged(activeTrack)
    }

    fun setCameraEnabled(enabled: Boolean) {
        val wasEnabled = isVideoEnabled
        isVideoEnabled = enabled
        if (!enabled) {
            _cameraError.value = null
        }
        if (_isScreenSharing.value) {
            if (enabled) {
                stopScreenShare()
            } else {
                runCatching { cameraVideoTrack?.setEnabled(false) }
            }
            return
        }
        val track = cameraVideoTrack
        if (track != null) {
            if (enabled && wasEnabled && isCameraCapturing && _localVideoTrack.value === track) {
                return
            }
            runCatching { track.setEnabled(enabled) }
            if (enabled) {
                if (!isCameraCapturing) {
                    isCameraCapturing = runCatching {
                        videoCapturer?.startCapture(captureWidth, captureHeight, captureFps)
                        true
                    }.getOrDefault(false)
                }
                _cameraError.value = null
                _localVideoTrack.value = track
                attachOrReplaceLocalVideoTrack(track)
            } else {
                runCatching { videoCapturer?.stopCapture() }
                isCameraCapturing = false
                _localVideoTrack.value = null
                attachOrReplaceLocalVideoTrack(null)
            }
        } else if (enabled) {
            startIfPermitted()
            val factory = peerConnectionFactory
            val egl = eglBase
            if (factory != null && egl != null) {
                startLocalVideoCaptureIfPermitted(factory, egl)
            }
        }
    }

    fun switchCamera() {
        if (_isScreenSharing.value || receiveOnly) return
        val capturer = videoCapturer ?: return
        runCatching {
            capturer.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
                override fun onCameraSwitchDone(isFrontCamera: Boolean) {
                    isFrontFacingCamera = isFrontCamera
                }

                override fun onCameraSwitchError(errorDescription: String?) {
                    Log.w(TAG, "Camera switch error: $errorDescription")
                }
            })
        }
    }

    fun setCameraFacing(front: Boolean) {
        if (_isScreenSharing.value || receiveOnly) return
        if (isFrontFacingCamera == front) return
        val capturer = videoCapturer
        if (capturer == null) {
            isFrontFacingCamera = front
            return
        }
        runCatching {
            capturer.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
                override fun onCameraSwitchDone(isFrontCamera: Boolean) {
                    isFrontFacingCamera = isFrontCamera
                }

                override fun onCameraSwitchError(errorDescription: String?) {
                    Log.w(TAG, "Set camera facing error: $errorDescription")
                }
            })
        }
    }

    private fun configureAudioRouting(speakerByDefault: Boolean) {
        val manager = runCatching {
            appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        }.getOrNull() ?: return
        audioManager = manager
        runCatching {
            previousAudioMode = manager.mode
            @Suppress("DEPRECATION")
            previousSpeakerphone = manager.isSpeakerphoneOn
            previousMicMute = manager.isMicrophoneMute

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val focusReq = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .build()
                audioFocusRequest = focusReq
                manager.requestAudioFocus(focusReq)
            } else {
                @Suppress("DEPRECATION")
                manager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_VOICE_CALL,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                )
            }

            manager.mode = AudioManager.MODE_IN_COMMUNICATION
            manager.isMicrophoneMute = isMuted
        }
        applySpeakerRouting(speakerByDefault)
    }

    private fun applySpeakerRouting(enabled: Boolean) {
        val manager = audioManager ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val targetType = if (enabled) {
                    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                } else {
                    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
                val device = manager.availableCommunicationDevices.firstOrNull { it.type == targetType }
                if (device != null) {
                    manager.setCommunicationDevice(device)
                }
            }
            @Suppress("DEPRECATION")
            manager.isSpeakerphoneOn = enabled
        }
    }

    fun dispose() {
        if (isDisposed) return
        isDisposed = true

        _remoteVideoTrack.value = null
        _localVideoTrack.value = null
        _cameraError.value = null
        _isScreenSharing.value = false
        _isMediaReady.value = false

        clientJob.cancel()

        runCatching { localAudioTrack?.setEnabled(false) }
        runCatching { cameraVideoTrack?.setEnabled(false) }
        runCatching { screenVideoTrack?.setEnabled(false) }

        isCameraCapturing = false
        runCatching { videoCapturer?.stopCapture() }
        runCatching { videoCapturer?.dispose() }
        videoCapturer = null

        releaseScreenResources()
        ScreenShareService.stop(appContext)

        statsPollingJob?.cancel()
        statsPollingJob = null
        lastBitrateSample = null
        disconnectedRetryJobs.values.forEach { it.cancel() }
        disconnectedRetryJobs.clear()
        peerConnections.values.forEach { pc ->
            runCatching { pc.close() }
            runCatching { pc.dispose() }
        }
        peerConnections.clear()
        synchronized(candidateLock) {
            pendingIceCandidates.clear()
        }
        offeredPeers.clear()
        offerInFlightPeers.clear()
        pendingOfferPeers.clear()
        processedSignalIds.clear()
        iceRestartCounts.clear()
        lastIceRestartAtMs.clear()

        runCatching { cameraVideoTrack?.dispose() }
        cameraVideoTrack = null

        runCatching { localVideoSource?.dispose() }
        localVideoSource = null

        runCatching { surfaceTextureHelper?.dispose() }
        surfaceTextureHelper = null

        runCatching { localAudioTrack?.dispose() }
        localAudioTrack = null

        runCatching { localAudioSource?.dispose() }
        localAudioSource = null

        runCatching { audioDeviceModule?.release() }
        audioDeviceModule = null

        runCatching { peerConnectionFactory?.dispose() }
        peerConnectionFactory = null

        val eglToRelease = eglBase
        eglBase = null
        if (eglToRelease != null) {
            Handler(Looper.getMainLooper()).postDelayed({
                runCatching { eglToRelease.release() }
            }, 150L)
        }

        audioManager?.let { manager ->
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    manager.clearCommunicationDevice()
                }
                manager.mode = previousAudioMode
                @Suppress("DEPRECATION")
                manager.isSpeakerphoneOn = previousSpeakerphone
                manager.isMicrophoneMute = previousMicMute
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    audioFocusRequest?.let { manager.abandonAudioFocusRequest(it) }
                }
            }
        }
        audioManager = null
    }

    private open class SimpleSdpObserver(private val tag: String) : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription?) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {
            Log.w(TAG, "$tag create failure: $error")
        }
        override fun onSetFailure(error: String?) {
            Log.w(TAG, "$tag set failure: $error")
        }
    }

    companion object {
        private const val TAG = "PulseWebRtc"

        @Volatile
        private var nativeInitialized = false

        private fun ensureNativeInitialized(appContext: Context) {
            if (nativeInitialized) return
            synchronized(this) {
                if (nativeInitialized) return
                PeerConnectionFactory.initialize(
                    PeerConnectionFactory.InitializationOptions.builder(appContext)
                        .setEnableInternalTracer(false)
                        .createInitializationOptions()
                )
                nativeInitialized = true
            }
        }
    }
}
