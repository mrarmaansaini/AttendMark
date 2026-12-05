import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import {
  BarChart3,
  Check,
  ChevronRight,
  Eraser,
  FlipHorizontal,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PanelRightOpen,
  PenTool,
  PhoneOff,
  Pin,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import {
  CAMERA_BACKGROUND_PRESETS,
  CameraBackgroundId,
  CameraEffectController,
  CameraMirrorMode,
  CameraQualityPreset,
  createCameraEffectProcessor,
  warmupPersonSegmenter
} from '../../utils/cameraEffects';
import { playMeetNotificationSound, unlockMeetAudio } from '../../utils/meetAudioAlerts';
import {
  LiveMeetingDoc,
  LobbyStatus,
  MeetingAttendanceSummaryRow,
  MeetingChatMessage,
  MeetingPoll,
  MeetingQuestion,
  Student,
  ToastType,
  WhiteboardStroke
} from '../../types/attendmark';
import {
  buildMeetingAttendanceSummary,
  createMeetingPoll,
  requestParticipantRejoin,
  saveWhiteboardStrokes,
  sendMeetingChat,
  sendWebRtcSignal,
  subscribeMeeting,
  subscribeMeetingChat,
  subscribeMeetingPolls,
  subscribeMeetingQuestions,
  subscribeParticipants,
  subscribeWebRtcSignals,
  subscribeWhiteboard,
  submitMeetingQuestion,
  toggleMeetingPollOpen,
  updateMeetingControls,
  updateMeetingQuestion,
  updateParticipantState,
  upsertParticipantJoin,
  voteMeetingPoll
} from '../../utils/liveMeetingSync';
import { MediaDeviceOption, MeetSettingsModal } from './MeetSettingsModal';

interface LiveClassroomRoomProps {
  role: 'teacher' | 'student';
  initialMeeting: LiveMeetingDoc;
  participantId: string;
  participantName: string;
  participantRollNo?: string;
  studentRecord?: Student;
  enrolledStudents?: Student[];
  pinAuthProof?: string;
  onExitRoom: (summary?: MeetingAttendanceSummaryRow[]) => void | Promise<void>;
  showToast: (message: string, type?: ToastType) => void;
}

interface ParticipantItem {
  participantId: string;
  name: string;
  rollNo: string;
  role: 'teacher' | 'student';
  lobbyStatus: LobbyStatus;
  micMuted: boolean;
  camOff: boolean;
  handRaisedAt: number;
  accumulatedSeconds: number;
  joinedAt?: number;
  leftAt?: number;
}

type MediaStatus = 'requesting' | 'ready' | 'audio-only' | 'video-only' | 'denied' | 'unavailable';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ],
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
  iceCandidatePoolSize: 4
};

const PEN_SIZES = [
  { value: 2, label: 'Fine' },
  { value: 4, label: 'Med' },
  { value: 8, label: 'Bold' },
  { value: 14, label: 'Marker' }
] as const;

const ERASER_SIZES = [
  { value: 12, label: 'S' },
  { value: 24, label: 'M' },
  { value: 40, label: 'L' },
  { value: 64, label: 'XL' }
] as const;

function buildVideoConstraint(
  quality: CameraQualityPreset,
  deviceId: string
): MediaTrackConstraints {
  const base: MediaTrackConstraints =
    quality === 'fhd'
      ? { width: { ideal: 1920, min: 640 }, height: { ideal: 1080, min: 360 }, frameRate: { ideal: 30, max: 30 } }
      : quality === 'hd'
        ? { width: { ideal: 1280, min: 640 }, height: { ideal: 720, min: 360 }, frameRate: { ideal: 30, max: 30 } }
        : { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 24 } };

  if (deviceId) {
    base.deviceId = { exact: deviceId };
  } else {
    base.facingMode = 'user';
  }
  return base;
}

function buildAudioConstraint(
  deviceId: string,
  noiseSuppression: boolean
): MediaTrackConstraints {
  const base: MediaTrackConstraints = {
    echoCancellation: noiseSuppression,
    noiseSuppression,
    autoGainControl: true
  };
  if (deviceId) {
    base.deviceId = { exact: deviceId };
  }
  return base;
}

export const LiveClassroomRoom: React.FC<LiveClassroomRoomProps> = ({
  role,
  initialMeeting,
  participantId,
  participantName,
  participantRollNo = '',
  enrolledStudents = [],
  pinAuthProof = '',
  onExitRoom,
  showToast
}) => {
  const [meeting, setMeeting] = useState<LiveMeetingDoc>(initialMeeting);
  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [chatMessages, setChatMessages] = useState<MeetingChatMessage[]>([]);
  const [polls, setPolls] = useState<MeetingPoll[]>([]);
  const [questions, setQuestions] = useState<MeetingQuestion[]>([]);
  const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);

  const [sidePanel, setSidePanel] = useState<'chat' | 'people' | 'polls' | 'qa'>('chat');
  const [sidePanelOpen, setSidePanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [chatInput, setChatInput] = useState('');
  const [qaInput, setQaInput] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Yes\nNo');

  const [micMuted, setMicMuted] = useState(
    role === 'student' ? initialMeeting.lectureMode : false
  );
  const [camOff, setCamOff] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [speakingMap, setSpeakingMap] = useState<Record<string, boolean>>({});
  const [recentSpeakers, setRecentSpeakers] = useState<Record<string, number>>({});

  const [rawStream, setRawStream] = useState<MediaStream | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mediaStatus, setMediaStatus] = useState<MediaStatus>('requesting');
  const [mediaErrorMsg, setMediaErrorMsg] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenSharing, setRemoteScreenSharing] = useState<Record<string, boolean>>({});

  // Camera effects & screen sharing
  const [mirrorMode, setMirrorMode] = useState<CameraMirrorMode>('self');
  const [cameraBg, setCameraBg] = useState<CameraBackgroundId>('none');
  const [showCameraEffects, setShowCameraEffects] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);

  // Meet settings & devices
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceOption[]>([]);
  const [mics, setMics] = useState<MediaDeviceOption[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [selectedMicId, setSelectedMicId] = useState('');
  const [selectedSpeakerId, setSelectedSpeakerId] = useState('');
  const [cameraQuality, setCameraQuality] = useState<CameraQualityPreset>('hd');
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [lowLatencyMode, setLowLatencyMode] = useState(true);

  // Notification chimes & volume
  const [notifSoundEnabled, setNotifSoundEnabled] = useState(true);
  const [notifVolume, setNotifVolume] = useState(0.75);
  const [notifToastEnabled, setNotifToastEnabled] = useState(true);

  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const dataChannelsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const iceRestartTimersRef = useRef<Map<string, number>>(new Map());

  const rawStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const effectCtrlRef = useRef<CameraEffectController | null>(null);
  const processedForRawRef = useRef<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  const micMutedRef = useRef(micMuted);
  micMutedRef.current = micMuted;
  const camOffRef = useRef(camOff);
  camOffRef.current = camOff;
  const isScreenSharingRef = useRef(isScreenSharing);
  isScreenSharingRef.current = isScreenSharing;
  const cameraQualityRef = useRef(cameraQuality);
  cameraQualityRef.current = cameraQuality;
  const lowLatencyModeRef = useRef(lowLatencyMode);
  lowLatencyModeRef.current = lowLatencyMode;
  const notifSoundEnabledRef = useRef(notifSoundEnabled);
  notifSoundEnabledRef.current = notifSoundEnabled;
  const notifVolumeRef = useRef(notifVolume);
  notifVolumeRef.current = notifVolume;
  const notifToastEnabledRef = useRef(notifToastEnabled);
  notifToastEnabledRef.current = notifToastEnabled;

  // Whiteboard state & refs (avoid recreating Konva stage on tool/color/size switch)
  const whiteboardContainerRef = useRef<HTMLDivElement | null>(null);
  const konvaStageRef = useRef<Konva.Stage | null>(null);
  const konvaLayerRef = useRef<Konva.Layer | null>(null);
  const [wbColor, setWbColor] = useState('#1e293b');
  const [wbTool, setWbTool] = useState<'pen' | 'eraser'>('pen');
  const [wbPenSize, setWbPenSize] = useState<number>(4);
  const [wbEraserSize, setWbEraserSize] = useState<number>(24);
  const strokesRef = useRef<WhiteboardStroke[]>(strokes);
  strokesRef.current = strokes;
  const wbToolRef = useRef(wbTool);
  wbToolRef.current = wbTool;
  const wbColorRef = useRef(wbColor);
  wbColorRef.current = wbColor;
  const wbPenSizeRef = useRef(wbPenSize);
  wbPenSizeRef.current = wbPenSize;
  const wbEraserSizeRef = useRef(wbEraserSize);
  wbEraserSizeRef.current = wbEraserSize;

  // Participant arrival / leave / rejoin tracking
  const participantsInitializedRef = useRef(false);
  const prevLobbyStatusByIdRef = useRef<Map<string, LobbyStatus>>(new Map());
  const accSecondsRef = useRef(0);
  const exitReasonRef = useRef<'none' | 'left' | 'kicked' | 'ended'>('none');
  const hadActiveLobbyInSessionRef = useRef(false);

  const [joinState, setJoinState] = useState<'checking' | 'ask-to-rejoin' | 'ready'>(() =>
    role === 'teacher' ? 'ready' : 'checking'
  );
  const [rejoinHistoryNote, setRejoinHistoryNote] = useState<'left' | 'kicked' | 'denied' | null>(null);
  const [rejoinRequestSending, setRejoinRequestSending] = useState(false);
  const [dismissedLeftIds, setDismissedLeftIds] = useState<string[]>([]);
  const [recentLeftNotice, setRecentLeftNotice] = useState<{ name: string; at: number } | null>(
    null
  );

  const myParticipant = useMemo(
    () => participants.find((p) => p.participantId === participantId),
    [participants, participantId]
  );

  const myLobbyStatus: LobbyStatus =
    role === 'teacher'
      ? 'admitted'
      : joinState !== 'ready'
        ? 'waiting'
        : myParticipant?.lobbyStatus ||
          (meeting.waitingRoomEnabled ? 'waiting' : 'admitted');

  if (
    role === 'student' &&
    joinState === 'ready' &&
    (myLobbyStatus === 'waiting' || myLobbyStatus === 'admitted')
  ) {
    hadActiveLobbyInSessionRef.current = true;
  }

  const isAdmitted = myLobbyStatus === 'admitted';
  const canDrawOnBoard = role === 'teacher' || meeting.allowWhiteboardDraw;
  const canDrawOnBoardRef = useRef(canDrawOnBoard);
  canDrawOnBoardRef.current = canDrawOnBoard;
  const admittedParticipantsRefForAudio = useRef<ParticipantItem[]>([]);
  admittedParticipantsRefForAudio.current = participants.filter(
    (p) => p.lobbyStatus === 'admitted'
  );
  const isStudentActiveInRoomRef = useRef(false);
  isStudentActiveInRoomRef.current =
    role === 'student' &&
    joinState === 'ready' &&
    (myLobbyStatus === 'admitted' || myLobbyStatus === 'waiting');

  // Unlock Web Audio on user interaction in the meet room
  useEffect(() => {
    const unlock = () => unlockMeetAudio();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Keep fullscreen state synced with browser Escape/fullscreen gestures
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullScreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // Monitor audio levels across local and remote streams to highlight & promote active speakers
  useEffect(() => {
    if (!isAdmitted || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    const analysers: Array<{
      id: string;
      analyser: AnalyserNode;
      data: Uint8Array<ArrayBuffer>;
      source: MediaStreamAudioSourceNode;
      muted: boolean;
    }> = [];

    const attachStream = (id: string, stream: MediaStream | null | undefined, muted: boolean) => {
      if (!ctx || !stream) return;
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) return;
      try {
        const audioOnlyStream = new MediaStream(audioTracks);
        const source = ctx.createMediaStreamSource(audioOnlyStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        analysers.push({ id, analyser, data, source, muted });
      } catch {
        // Ignore streams without playable audio source
      }
    };

    attachStream('self', localStream, micMuted);
    admittedParticipantsRefForAudio.current.forEach((p) => {
      if (p.participantId !== participantId) {
        attachStream(p.participantId, remoteStreams[p.participantId], p.micMuted);
      }
    });

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const lastChangeMap: Record<string, boolean> = {};
    const interval = window.setInterval(() => {
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const nextSpeaking: Record<string, boolean> = {};
      const now = Date.now();
      let speakingChanged = false;
      const newlySpokeIds: string[] = [];

      analysers.forEach((entry) => {
        if (entry.muted) {
          nextSpeaking[entry.id] = false;
        } else {
          entry.analyser.getByteFrequencyData(entry.data);
          let sum = 0;
          for (let i = 0; i < entry.data.length; i += 1) {
            sum += entry.data[i];
          }
          const avg = sum / Math.max(1, entry.data.length);
          const isSpeakingNow = avg > 14;
          nextSpeaking[entry.id] = isSpeakingNow;
          if (isSpeakingNow && !lastChangeMap[entry.id]) {
            newlySpokeIds.push(entry.id);
          }
        }
        if (Boolean(lastChangeMap[entry.id]) !== Boolean(nextSpeaking[entry.id])) {
          speakingChanged = true;
          lastChangeMap[entry.id] = Boolean(nextSpeaking[entry.id]);
        }
      });

      if (speakingChanged) {
        setSpeakingMap(nextSpeaking);
      }
      if (newlySpokeIds.length > 0) {
        setRecentSpeakers((prev) => {
          const updated = { ...prev };
          newlySpokeIds.forEach((id) => {
            updated[id] = now;
          });
          return updated;
        });
      }
    }, 220);

    return () => {
      window.clearInterval(interval);
      analysers.forEach((entry) => {
        try {
          entry.source.disconnect();
          entry.analyser.disconnect();
        } catch {
          // Ignore disconnect error
        }
      });
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    };
  }, [isAdmitted, localStream, micMuted, participantId, participants, remoteStreams]);

  // Pre-warm MediaPipe segmenter smoothly after entering room
  useEffect(() => {
    const timer = setTimeout(() => {
      void warmupPersonSegmenter();
    }, 600);
    return () => clearTimeout(timer);
  }, []);

  const refreshMediaDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      const audioIns = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
      const audioOuts = list
        .filter((d) => d.kind === 'audiooutput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Speaker ${i + 1}` }));
      setCameras(cams);
      setMics(audioIns);
      setSpeakers(audioOuts);
    } catch {
      // Ignore enumerate failure
    }
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return;
    const handler = () => void refreshMediaDevices();
    navigator.mediaDevices.addEventListener('devicechange', handler);
    return () => navigator.mediaDevices.removeEventListener('devicechange', handler);
  }, [refreshMediaDevices]);

  const tuneSenderParams = useCallback(async (sender: RTCRtpSender, isScreen = false) => {
    if (!sender.track || sender.track.kind !== 'video') return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (lowLatencyModeRef.current) {
        params.degradationPreference = 'maintain-framerate';
      }
      params.encodings[0].maxBitrate = isScreen
        ? 3_500_000
        : cameraQualityRef.current === 'fhd'
          ? 2_500_000
          : cameraQualityRef.current === 'hd'
            ? 1_800_000
            : 850_000;
      params.encodings[0].maxFramerate =
        isScreen || cameraQualityRef.current !== 'sd' ? 30 : 24;
      await sender.setParameters(params).catch(() => {});
    } catch {
      // Some browsers restrict setParameters
    }
  }, []);

  const broadcastScreenShareMeta = useCallback((active: boolean) => {
    const payload = JSON.stringify({ type: 'screen-share', active });
    dataChannelsRef.current.forEach((dc) => {
      if (dc.readyState === 'open') {
        try {
          dc.send(payload);
        } catch {
          // Ignore channel write error
        }
      }
    });
  }, []);

  // Attach newly granted or swapped tracks to all active peer connections
  const syncStreamWithPeers = useCallback(
    async (stream: MediaStream, opts?: { isScreen?: boolean }) => {
      for (const [remoteId, pc] of peersRef.current.entries()) {
        if (pc.signalingState === 'closed') continue;
        let tracksAdded = false;
        const senders = pc.getSenders();
        for (const track of stream.getTracks()) {
          const matchingSender = senders.find((s) => s.track && s.track.kind === track.kind);
          if (matchingSender) {
            await matchingSender.replaceTrack(track).catch(() => {});
            await tuneSenderParams(matchingSender, Boolean(opts?.isScreen));
          } else {
            const added = pc.addTrack(track, stream);
            await tuneSenderParams(added, Boolean(opts?.isScreen));
            tracksAdded = true;
          }
        }
        if (tracksAdded && pc.signalingState === 'stable') {
          try {
            makingOfferRef.current.set(remoteId, true);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await sendWebRtcSignal({
              meetingId: meeting.meetingId,
              fromId: participantId,
              toId: remoteId,
              type: 'offer',
              payload: JSON.stringify(offer)
            });
          } catch {
            // Ignore negotiation race
          } finally {
            makingOfferRef.current.set(remoteId, false);
          }
        }
      }
    },
    [meeting.meetingId, participantId, tuneSenderParams]
  );

  // Request camera and microphone permissions with high quality + graceful fallback
  const requestMediaPermissions = useCallback(
    async (opts?: {
      wantAudio?: boolean;
      wantVideo?: boolean;
      userInitiated?: boolean;
      cameraId?: string;
      micId?: string;
      quality?: CameraQualityPreset;
      noiseSupp?: boolean;
    }) => {
      const wantAudio = opts?.wantAudio ?? true;
      const wantVideo = opts?.wantVideo ?? true;
      const camId = opts?.cameraId ?? selectedCameraId;
      const micId = opts?.micId ?? selectedMicId;
      const quality = opts?.quality ?? cameraQuality;
      const noiseSupp = opts?.noiseSupp ?? noiseSuppression;

      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaStatus('unavailable');
        setMediaErrorMsg('Camera/Mic API is not supported in this browser or requires HTTPS.');
        return null;
      }

      setMediaStatus('requesting');
      setMediaErrorMsg('');

      let stream: MediaStream | null = null;
      let status: MediaStatus = 'ready';
      let lastErr: unknown = null;

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: wantAudio ? buildAudioConstraint(micId, noiseSupp) : false,
          video: wantVideo ? buildVideoConstraint(quality, camId) : false
        });
        status = wantAudio && wantVideo ? 'ready' : wantAudio ? 'audio-only' : 'video-only';
      } catch (err) {
        lastErr = err;
        // Retry with relaxed video constraints if exact quality/device failed
        if (wantVideo) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: wantAudio ? buildAudioConstraint(micId, noiseSupp) : false,
              video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
            });
            status = wantAudio ? 'ready' : 'video-only';
          } catch (relaxedErr) {
            lastErr = relaxedErr;
          }
        }

        // Fallback to audio-only if video device is missing/busy
        if (!stream && wantAudio && wantVideo) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: buildAudioConstraint(micId, noiseSupp),
              video: false
            });
            status = 'audio-only';
            setCamOff(true);
            void updateParticipantState(meeting.meetingId, participantId, { camOff: true }).catch(
              () => {}
            );
          } catch (audioErr) {
            // Fallback to video-only if mic device is missing
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: buildVideoConstraint(quality, camId)
              });
              status = 'video-only';
              setMicMuted(true);
              void updateParticipantState(meeting.meetingId, participantId, {
                micMuted: true
              }).catch(() => {});
            } catch (videoErr) {
              lastErr = videoErr || audioErr;
            }
          }
        }
      }

      if (!stream) {
        const errName = (lastErr as { name?: string })?.name || '';
        const denied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
        setMediaStatus(denied ? 'denied' : 'unavailable');
        setMediaErrorMsg(
          denied
            ? 'Camera/Microphone permission was blocked. Allow access in your browser site settings and click Retry.'
            : 'No working camera or microphone found. You can still participate via Chat, Polls & Q&A.'
        );
        if (opts?.userInitiated) {
          showToast(
            denied
              ? 'Please allow Camera and Microphone permissions in your browser address bar.'
              : 'No camera or microphone hardware detected.',
            'warning'
          );
        }
        return null;
      }

      stream.getVideoTracks().forEach((t) => {
        t.contentHint = 'motion';
      });

      // Dispose any active canvas effect & stop old hardware tracks before swapping
      if (effectCtrlRef.current) {
        effectCtrlRef.current.dispose();
        effectCtrlRef.current = null;
        processedForRawRef.current = null;
      }
      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      stream.getAudioTracks().forEach((t) => {
        t.enabled = !micMutedRef.current;
      });
      stream.getVideoTracks().forEach((t) => {
        t.enabled = !camOffRef.current;
      });

      rawStreamRef.current = stream;
      setRawStream(stream);
      setMediaStatus(status);
      setMediaErrorMsg('');
      void refreshMediaDevices();

      // If teacher is currently screen-sharing, keep presenting the screen video track while updating mic audio
      if (isScreenSharingRef.current && screenStreamRef.current) {
        const combined = new MediaStream();
        screenStreamRef.current.getVideoTracks().forEach((t) => combined.addTrack(t));
        const audioTrack =
          stream.getAudioTracks()[0] || screenStreamRef.current.getAudioTracks()[0];
        if (audioTrack) combined.addTrack(audioTrack);
        localStreamRef.current = combined;
        setLocalStream(combined);
        await syncStreamWithPeers(combined, { isScreen: true });
      } else {
        localStreamRef.current = stream;
        setLocalStream(stream);
        await syncStreamWithPeers(stream, { isScreen: false });
      }

      if (opts?.userInitiated) {
        showToast('Camera & microphone connected in HD!', 'success');
      }
      return stream;
    },
    [
      cameraQuality,
      meeting.meetingId,
      noiseSuppression,
      participantId,
      refreshMediaDevices,
      selectedCameraId,
      selectedMicId,
      showToast,
      syncStreamWithPeers
    ]
  );

  // Initialize local camera/mic on mount
  useEffect(() => {
    let active = true;
    const init = async () => {
      const stream = await requestMediaPermissions();
      if (!active && stream) {
        stream.getTracks().forEach((t) => t.stop());
        rawStreamRef.current = null;
        localStreamRef.current = null;
      }
    };
    void init();

    const timersMap = iceRestartTimersRef.current;
    const peersMap = peersRef.current;
    const dcMap = dataChannelsRef.current;

    return () => {
      active = false;
      timersMap.forEach((id) => window.clearTimeout(id));
      timersMap.clear();
      if (effectCtrlRef.current) {
        effectCtrlRef.current.dispose();
        effectCtrlRef.current = null;
        processedForRawRef.current = null;
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
        rawStreamRef.current = null;
      }
      localStreamRef.current = null;
      dcMap.forEach((dc) => dc.close());
      dcMap.clear();
      peersMap.forEach((pc) => pc.close());
      peersMap.clear();
    };
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply camera-only background & mirror effects without restarting hardware devices (paused while screen sharing)
  useEffect(() => {
    if (isScreenSharing) {
      if (effectCtrlRef.current) {
        effectCtrlRef.current.dispose();
        effectCtrlRef.current = null;
        processedForRawRef.current = null;
      }
      return;
    }

    if (!rawStream) return;

    const hasVideo = rawStream.getVideoTracks().length > 0;
    const needsProcessing = hasVideo && !camOff && (cameraBg !== 'none' || mirrorMode === 'all');

    if (needsProcessing) {
      if (effectCtrlRef.current && processedForRawRef.current === rawStream) {
        effectCtrlRef.current.update({
          backgroundId: cameraBg,
          mirrorOutgoing: mirrorMode === 'all'
        });
      } else {
        if (effectCtrlRef.current) {
          effectCtrlRef.current.dispose();
        }
        const ctrl = createCameraEffectProcessor(rawStream, {
          backgroundId: cameraBg,
          mirrorOutgoing: mirrorMode === 'all'
        });
        effectCtrlRef.current = ctrl;
        processedForRawRef.current = rawStream;
        localStreamRef.current = ctrl.stream;
        setLocalStream(ctrl.stream);
        void syncStreamWithPeers(ctrl.stream, { isScreen: false });
      }
    } else {
      if (effectCtrlRef.current) {
        effectCtrlRef.current.dispose();
        effectCtrlRef.current = null;
        processedForRawRef.current = null;
      }
      if (localStreamRef.current !== rawStream) {
        localStreamRef.current = rawStream;
        setLocalStream(rawStream);
        void syncStreamWithPeers(rawStream, { isScreen: false });
      }
    }
  }, [rawStream, cameraBg, mirrorMode, camOff, isScreenSharing, syncStreamWithPeers]);

  // Re-attach local <video> stream whenever stream, camOff, screen share, or stage mode changes
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      void localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, camOff, isScreenSharing, meeting.activeStageMode]);

  // Stop teacher screen share cleanly & restore camera
  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    setIsScreenSharing(false);
    isScreenSharingRef.current = false;
    broadcastScreenShareMeta(false);

    // Restore actual camera state to participants collection
    void updateParticipantState(meeting.meetingId, participantId, {
      camOff: camOffRef.current
    }).catch(() => {});

    const raw = rawStreamRef.current;
    if (raw) {
      localStreamRef.current = raw;
      setLocalStream(raw);
      void syncStreamWithPeers(raw, { isScreen: false });
    }
  }, [broadcastScreenShareMeta, meeting.meetingId, participantId, syncStreamWithPeers]);

  // Start / stop screen share (Teacher only)
  const toggleScreenShare = async () => {
    if (role !== 'teacher') return;

    if (isScreenSharing) {
      stopScreenShare();
      showToast('Screen sharing stopped.', 'info');
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('Screen sharing is not supported in this browser.', 'error');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 }
        },
        audio: true
      });

      const screenVideo = displayStream.getVideoTracks()[0];
      if (!screenVideo) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }

      screenVideo.contentHint = 'detail';
      screenVideo.onended = () => {
        stopScreenShare();
      };

      screenStreamRef.current = displayStream;

      const combined = new MediaStream();
      combined.addTrack(screenVideo);
      const micAudio = rawStreamRef.current?.getAudioTracks()[0];
      const tabAudio = displayStream.getAudioTracks()[0];
      if (micAudio) {
        combined.addTrack(micAudio);
      } else if (tabAudio) {
        combined.addTrack(tabAudio);
      }

      isScreenSharingRef.current = true;
      setIsScreenSharing(true);
      localStreamRef.current = combined;
      setLocalStream(combined);

      if (meeting.activeStageMode !== 'grid') {
        void updateMeetingControls(meeting.meetingId, pinAuthProof, {
          activeStageMode: 'grid'
        }).catch(() => {});
      }

      // Ensure student tiles show the teacher's video feed while screen sharing
      void updateParticipantState(meeting.meetingId, participantId, {
        camOff: false
      }).catch(() => {});

      await syncStreamWithPeers(combined, { isScreen: true });
      broadcastScreenShareMeta(true);
      showToast('Sharing your screen with the class!', 'success');
    } catch (err) {
      const name = (err as { name?: string })?.name || '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        showToast('Could not start screen share.', 'error');
      }
    }
  };

  // Register participant & subscribe to meeting state
  useEffect(() => {
    let active = true;
    void upsertParticipantJoin({
      meetingId: initialMeeting.meetingId,
      participantId,
      name: participantName,
      rollNo: participantRollNo,
      role,
      lobbyStatus: role === 'teacher' || !initialMeeting.waitingRoomEnabled ? 'admitted' : 'waiting',
      micMuted,
      camOff,
      pinAuthProof: role === 'teacher' ? pinAuthProof : undefined
    })
      .then((res) => {
        if (!active) return;
        accSecondsRef.current = res.accumulatedSeconds || 0;
        if (role === 'student' && res.needsAskToJoin) {
          setRejoinHistoryNote(
            res.lobbyStatus === 'kicked' || res.lobbyStatus === 'denied'
              ? res.lobbyStatus
              : 'left'
          );
          setJoinState('ask-to-rejoin');
        } else {
          if (res.lobbyStatus === 'waiting' || res.lobbyStatus === 'admitted') {
            hadActiveLobbyInSessionRef.current = true;
          }
          setJoinState('ready');
        }
      })
      .catch(() => {
        if (active) setJoinState('ready');
      });

    const unsubMeeting = subscribeMeeting(initialMeeting.meetingId, (nextDoc) => {
      if (!nextDoc) return;
      setMeeting(nextDoc);
      if (role === 'student' && nextDoc.status === 'ended') {
        exitReasonRef.current = 'ended';
        showToast('The teacher has ended this live class.', 'info');
        void onExitRoom();
      }
    });

    const unsubParticipants = subscribeParticipants(initialMeeting.meetingId, (rows) => {
      const list = rows as unknown as ParticipantItem[];
      setParticipants(list);

      if (!participantsInitializedRef.current) {
        if (list.length > 0) {
          participantsInitializedRef.current = true;
          const initMap = new Map<string, LobbyStatus>();
          list.forEach((item) => initMap.set(item.participantId, item.lobbyStatus));
          prevLobbyStatusByIdRef.current = initMap;
        }
        return;
      }

      const prevMap = prevLobbyStatusByIdRef.current;
      const nextMap = new Map<string, LobbyStatus>();
      const newWaiting: Array<{ participant: ParticipantItem; isRejoin: boolean }> = [];
      const newAdmitted: Array<{ participant: ParticipantItem; isRejoin: boolean }> = [];
      const newlyLeft: ParticipantItem[] = [];
      const reactivatedIds: string[] = [];

      list.forEach((p) => {
        nextMap.set(p.participantId, p.lobbyStatus);
        if (p.participantId === participantId) return;

        const prevStatus = prevMap.get(p.participantId);
        if (p.lobbyStatus === 'waiting' && prevStatus !== 'waiting') {
          newWaiting.push({
            participant: p,
            isRejoin:
              prevStatus === 'left' ||
              prevStatus === 'kicked' ||
              prevStatus === 'denied' ||
              (p.leftAt || 0) > 0
          });
        } else if (p.lobbyStatus === 'admitted' && prevStatus !== 'admitted') {
          newAdmitted.push({
            participant: p,
            isRejoin: prevStatus === 'left' || prevStatus === 'kicked' || (p.leftAt || 0) > 0
          });
          reactivatedIds.push(p.participantId);
        } else if (
          p.lobbyStatus === 'left' &&
          (prevStatus === 'admitted' || prevStatus === 'waiting')
        ) {
          newlyLeft.push(p);
          reactivatedIds.push(p.participantId);
        }
      });

      prevLobbyStatusByIdRef.current = nextMap;

      if (reactivatedIds.length > 0) {
        setDismissedLeftIds((prev) => prev.filter((id) => !reactivatedIds.includes(id)));
      }

      if (newWaiting.length > 0 && role === 'teacher') {
        if (notifSoundEnabledRef.current) {
          playMeetNotificationSound('admit-request', notifVolumeRef.current);
        }
        if (notifToastEnabledRef.current) {
          const rejoining = newWaiting.filter((x) => x.isRejoin).map((x) => x.participant.name);
          const fresh = newWaiting.filter((x) => !x.isRejoin).map((x) => x.participant.name);
          if (rejoining.length > 0) {
            showToast(`${rejoining.join(', ')} is asking to rejoin the meeting.`, 'info');
          }
          if (fresh.length > 0) {
            showToast(`${fresh.join(', ')} entered waiting room to be admitted.`, 'info');
          }
        }
      } else if (newAdmitted.length > 0) {
        if (notifSoundEnabledRef.current) {
          playMeetNotificationSound('participant-joined', notifVolumeRef.current);
        }
        if (notifToastEnabledRef.current) {
          const rejoined = newAdmitted.filter((x) => x.isRejoin).map((x) => x.participant.name);
          const fresh = newAdmitted.filter((x) => !x.isRejoin).map((x) => x.participant.name);
          if (rejoined.length > 0) {
            showToast(`${rejoined.join(', ')} rejoined the meeting.`, 'success');
          }
          if (fresh.length > 0) {
            showToast(`${fresh.join(', ')} joined the live class.`, 'success');
          }
        }
      }

      if (newlyLeft.length > 0) {
        const names = newlyLeft.map((l) => l.name).join(', ');
        setRecentLeftNotice({ name: names, at: Date.now() });
        if (notifToastEnabledRef.current) {
          showToast(
            `${names} ${newlyLeft.length > 1 ? 'have' : 'has'} left the meeting.`,
            'info'
          );
        }
      }
    });

    const unsubChat = subscribeMeetingChat(initialMeeting.meetingId, setChatMessages);
    const unsubPolls = subscribeMeetingPolls(initialMeeting.meetingId, setPolls);
    const unsubQa = subscribeMeetingQuestions(initialMeeting.meetingId, setQuestions);
    const unsubWb = subscribeWhiteboard(initialMeeting.meetingId, setStrokes);

    return () => {
      active = false;
      unsubMeeting();
      unsubParticipants();
      unsubChat();
      unsubPolls();
      unsubQa();
      unsubWb();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMeeting.meetingId]);

  // Mark student as left if tab closes or component unmounts unexpectedly
  useEffect(() => {
    if (role !== 'student') return;
    const markLeftOnUnload = () => {
      if (isStudentActiveInRoomRef.current && exitReasonRef.current === 'none') {
        exitReasonRef.current = 'left';
        void updateParticipantState(initialMeeting.meetingId, participantId, {
          lobbyStatus: 'left',
          camOff: true,
          micMuted: true,
          handRaisedAt: 0,
          leftAt: Date.now()
        }).catch(() => {});
      }
    };
    window.addEventListener('pagehide', markLeftOnUnload);
    return () => {
      window.removeEventListener('pagehide', markLeftOnUnload);
      markLeftOnUnload();
    };
  }, [initialMeeting.meetingId, participantId, role]);

  // Auto-hide recent leave banner after 12 seconds
  useEffect(() => {
    if (!recentLeftNotice) return;
    const timer = window.setTimeout(() => {
      setRecentLeftNotice((cur) => (cur?.at === recentLeftNotice.at ? null : cur));
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [recentLeftNotice]);

  // React to teacher kick or deny (only once student has entered/requested join in this session)
  useEffect(() => {
    if (role !== 'student' || joinState !== 'ready' || !hadActiveLobbyInSessionRef.current) return;
    if (
      meeting.kickedCodes.includes(participantId) ||
      myLobbyStatus === 'kicked' ||
      myLobbyStatus === 'denied'
    ) {
      exitReasonRef.current = 'kicked';
      showToast(
        myLobbyStatus === 'denied'
          ? 'Your request to join was declined by the teacher.'
          : 'You were removed from this live classroom.',
        'error'
      );
      void onExitRoom();
    }
  }, [role, joinState, meeting.kickedCodes, myLobbyStatus, participantId, onExitRoom, showToast]);

  const prevMuteCounterRef = useRef(initialMeeting.muteAllCounter);
  useEffect(() => {
    if (role === 'student' && meeting.muteAllCounter > prevMuteCounterRef.current) {
      prevMuteCounterRef.current = meeting.muteAllCounter;
      setMicMuted(true);
      rawStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      void updateParticipantState(meeting.meetingId, participantId, { micMuted: true }).catch(
        () => {}
      );
      showToast('Host muted all participants.', 'info');
    }
  }, [meeting.muteAllCounter, meeting.meetingId, participantId, role, showToast]);

  // Heartbeat every 10s for accurate live attendance duration
  useEffect(() => {
    if (!isAdmitted) return;
    const timer = setInterval(() => {
      accSecondsRef.current += 10;
      void updateParticipantState(meeting.meetingId, participantId, {
        lastHeartbeatAt: Date.now(),
        accumulatedSeconds: accSecondsRef.current
      }).catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
  }, [isAdmitted, meeting.meetingId, participantId]);

  // WebRTC Peer Signaling with Perfect Negotiation + ICE Queuing + Auto-Recovery
  useEffect(() => {
    if (!isAdmitted) return;

    const isPolitePeer = (remoteId: string) => participantId > remoteId;

    const flushPendingIce = async (remoteId: string, pc: RTCPeerConnection) => {
      const queued = pendingIceRef.current.get(remoteId);
      if (!queued || queued.length === 0 || !pc.remoteDescription?.type) return;
      pendingIceRef.current.delete(remoteId);
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore stale ICE candidate
        }
      }
    };

    const attachDataChannel = (remoteId: string, dc: RTCDataChannel) => {
      dataChannelsRef.current.set(remoteId, dc);
      dc.onopen = () => {
        if (role === 'teacher' && isScreenSharingRef.current) {
          try {
            dc.send(JSON.stringify({ type: 'screen-share', active: true }));
          } catch {
            // Ignore
          }
        }
      };
      dc.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data || '')) as {
            type?: string;
            active?: boolean;
          };
          if (parsed.type === 'screen-share') {
            setRemoteScreenSharing((prev) => ({ ...prev, [remoteId]: Boolean(parsed.active) }));
          }
        } catch {
          // Ignore malformed channel message
        }
      };
      dc.onclose = () => {
        if (dataChannelsRef.current.get(remoteId) === dc) {
          dataChannelsRef.current.delete(remoteId);
        }
      };
    };

    const getOrCreatePeer = (remoteId: string, initiator: boolean) => {
      let pc = peersRef.current.get(remoteId);
      if (pc && pc.signalingState !== 'closed') return pc;

      pc = new RTCPeerConnection(ICE_CONFIG);
      peersRef.current.set(remoteId, pc);

      if (initiator) {
        try {
          const dc = pc.createDataChannel('room-meta', { ordered: true });
          attachDataChannel(remoteId, dc);
        } catch {
          // Ignore DataChannel creation error
        }
      } else {
        pc.ondatachannel = (ev) => {
          attachDataChannel(remoteId, ev.channel);
        };
      }

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          const sender = pc?.addTrack(track, localStreamRef.current!);
          if (sender) {
            void tuneSenderParams(sender, isScreenSharingRef.current);
          }
        });
      }

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (stream) {
          setRemoteStreams((prev) => ({ ...prev, [remoteId]: stream }));
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendWebRtcSignal({
            meetingId: meeting.meetingId,
            fromId: participantId,
            toId: remoteId,
            type: 'ice',
            payload: JSON.stringify(ev.candidate)
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        const existingTimer = iceRestartTimersRef.current.get(remoteId);
        if (existingTimer) {
          window.clearTimeout(existingTimer);
          iceRestartTimersRef.current.delete(remoteId);
        }

        if (!pc || pc.signalingState === 'closed') return;

        if (pc.iceConnectionState === 'disconnected') {
          const tId = window.setTimeout(() => {
            if (pc && pc.iceConnectionState === 'disconnected' && pc.signalingState !== 'closed') {
              try {
                pc.restartIce?.();
              } catch {
                // Ignore restartIce unsupported
              }
            }
          }, 1500);
          iceRestartTimersRef.current.set(remoteId, tId);
        } else if (pc.iceConnectionState === 'failed') {
          pc.close();
          peersRef.current.delete(remoteId);
          pendingIceRef.current.delete(remoteId);
          setRemoteStreams((prev) => {
            if (!prev[remoteId]) return prev;
            const next = { ...prev };
            delete next[remoteId];
            return next;
          });
          setRemoteScreenSharing((prev) => {
            if (!prev[remoteId]) return prev;
            const next = { ...prev };
            delete next[remoteId];
            return next;
          });
          // Re-initiate connection smoothly if still in room
          if (participantId < remoteId) {
            getOrCreatePeer(remoteId, true);
          }
        } else if (pc.iceConnectionState === 'closed') {
          setRemoteStreams((prev) => {
            if (!prev[remoteId]) return prev;
            const next = { ...prev };
            delete next[remoteId];
            return next;
          });
        }
      };

      if (initiator) {
        void (async () => {
          try {
            makingOfferRef.current.set(remoteId, true);
            const offer = await pc!.createOffer();
            await pc!.setLocalDescription(offer);
            await sendWebRtcSignal({
              meetingId: meeting.meetingId,
              fromId: participantId,
              toId: remoteId,
              type: 'offer',
              payload: JSON.stringify(offer)
            });
          } catch {
            // Ignore negotiation race
          } finally {
            makingOfferRef.current.set(remoteId, false);
          }
        })();
      }

      return pc;
    };

    const unsubSignals = subscribeWebRtcSignals(meeting.meetingId, participantId, async (sig) => {
      try {
        const pc = getOrCreatePeer(sig.fromId, false);
        if (sig.type === 'offer') {
          const offerCollision =
            Boolean(makingOfferRef.current.get(sig.fromId)) || pc.signalingState !== 'stable';
          if (offerCollision && !isPolitePeer(sig.fromId)) {
            return;
          }
          if (offerCollision && isPolitePeer(sig.fromId)) {
            await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
          }
          await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.payload)));
          await flushPendingIce(sig.fromId, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendWebRtcSignal({
            meetingId: meeting.meetingId,
            fromId: participantId,
            toId: sig.fromId,
            type: 'answer',
            payload: JSON.stringify(answer)
          });
        } else if (sig.type === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.payload)));
            await flushPendingIce(sig.fromId, pc);
          }
        } else if (sig.type === 'ice') {
          const candidateInit = JSON.parse(sig.payload) as RTCIceCandidateInit;
          if (!pc.remoteDescription || !pc.remoteDescription.type) {
            const list = pendingIceRef.current.get(sig.fromId) || [];
            list.push(candidateInit);
            pendingIceRef.current.set(sig.fromId, list);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(candidateInit));
          }
        }
      } catch {
        // Ignore stale signaling
      }
    });

    const activeIds = new Set(
      participants
        .filter((p) => p.lobbyStatus === 'admitted' && p.participantId !== participantId)
        .map((p) => p.participantId)
    );

    // Clean up peers no longer admitted
    peersRef.current.forEach((pc, remoteId) => {
      if (!activeIds.has(remoteId)) {
        pc.close();
        peersRef.current.delete(remoteId);
        pendingIceRef.current.delete(remoteId);
        dataChannelsRef.current.get(remoteId)?.close();
        dataChannelsRef.current.delete(remoteId);
        setRemoteStreams((prev) => {
          if (!prev[remoteId]) return prev;
          const next = { ...prev };
          delete next[remoteId];
          return next;
        });
        setRemoteScreenSharing((prev) => {
          if (!prev[remoteId]) return prev;
          const next = { ...prev };
          delete next[remoteId];
          return next;
        });
      }
    });

    // Initiate connections deterministically (lexicographically smaller ID initiates)
    participants
      .filter((p) => p.lobbyStatus === 'admitted' && p.participantId !== participantId)
      .forEach((p) => {
        if (!peersRef.current.has(p.participantId) && participantId < p.participantId) {
          getOrCreatePeer(p.participantId, true);
        }
      });

    return () => unsubSignals();
  }, [isAdmitted, meeting.meetingId, participantId, participants, role, tuneSenderParams]);

  // Konva Whiteboard setup & sync (uses refs for tool/color/sizes so stage never flickers)
  useEffect(() => {
    if (meeting.activeStageMode !== 'whiteboard' || !whiteboardContainerRef.current) {
      konvaStageRef.current?.destroy();
      konvaStageRef.current = null;
      konvaLayerRef.current = null;
      return;
    }

    const container = whiteboardContainerRef.current;
    const width = Math.max(320, container.clientWidth);
    const height = Math.max(280, container.clientHeight);
    const stage = new Konva.Stage({ container, width, height });
    const layer = new Konva.Layer();
    stage.add(layer);
    konvaStageRef.current = stage;
    konvaLayerRef.current = layer;

    let isDrawing = false;
    let activeStroke: WhiteboardStroke | null = null;
    let activeLine: Konva.Line | null = null;

    stage.on('mousedown touchstart', () => {
      if (!canDrawOnBoardRef.current) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      isDrawing = true;
      const tool = wbToolRef.current;
      activeStroke = {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool,
        color: tool === 'eraser' ? '#ffffff' : wbColorRef.current,
        strokeWidth: tool === 'eraser' ? wbEraserSizeRef.current : wbPenSizeRef.current,
        points: [pos.x, pos.y],
        authorId: participantId
      };
      activeLine = new Konva.Line({
        stroke: activeStroke.color,
        strokeWidth: activeStroke.strokeWidth,
        lineCap: 'round',
        lineJoin: 'round',
        points: activeStroke.points
      });
      layer.add(activeLine);
    });

    stage.on('mousemove touchmove', () => {
      if (!isDrawing || !activeStroke || !activeLine) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      activeStroke.points = [...activeStroke.points, pos.x, pos.y];
      (activeLine as unknown as { points: (pts: number[]) => unknown }).points(activeStroke.points);
      layer.batchDraw();
    });

    const finishStroke = () => {
      if (!isDrawing || !activeStroke) return;
      isDrawing = false;
      const nextStrokes = [...strokesRef.current, activeStroke];
      activeStroke = null;
      activeLine = null;
      setStrokes(nextStrokes);
      void saveWhiteboardStrokes(
        meeting.meetingId,
        nextStrokes,
        role === 'teacher' ? pinAuthProof : undefined
      );
    };

    stage.on('mouseup touchend', finishStroke);

    const resizeObs =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!whiteboardContainerRef.current) return;
            const nextW = Math.max(320, whiteboardContainerRef.current.clientWidth);
            const nextH = Math.max(280, whiteboardContainerRef.current.clientHeight);
            stage.width(nextW);
            stage.height(nextH);
            layer.batchDraw();
          })
        : null;
    if (resizeObs) {
      resizeObs.observe(container);
    }

    return () => {
      resizeObs?.disconnect();
      stage.destroy();
      konvaStageRef.current = null;
      konvaLayerRef.current = null;
    };
  }, [meeting.activeStageMode, meeting.meetingId, participantId, role, pinAuthProof]);

  useEffect(() => {
    const layer = konvaLayerRef.current;
    if (!layer) return;
    layer.destroyChildren();
    strokes.forEach((st) => {
      layer.add(
        new Konva.Line({
          stroke: st.color,
          strokeWidth: st.strokeWidth,
          lineCap: 'round',
          lineJoin: 'round',
          points: st.points
        })
      );
    });
    layer.batchDraw();
  }, [strokes, meeting.activeStageMode]);

  const toggleMic = async () => {
    const nextMuted = !micMuted;
    if (!nextMuted && (!rawStreamRef.current || rawStreamRef.current.getAudioTracks().length === 0)) {
      micMutedRef.current = false;
      setMicMuted(false);
      const granted = await requestMediaPermissions({
        wantAudio: true,
        wantVideo: !camOff,
        userInitiated: true
      });
      if (!granted || granted.getAudioTracks().length === 0) {
        setMicMuted(true);
        return;
      }
      void updateParticipantState(meeting.meetingId, participantId, { micMuted: false }).catch(
        () => {}
      );
      return;
    }

    setMicMuted(nextMuted);
    rawStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    void updateParticipantState(meeting.meetingId, participantId, { micMuted: nextMuted }).catch(
      () => {}
    );
  };

  const toggleCam = async () => {
    const nextCamOff = !camOff;
    if (!nextCamOff && (!rawStreamRef.current || rawStreamRef.current.getVideoTracks().length === 0)) {
      camOffRef.current = false;
      setCamOff(false);
      const granted = await requestMediaPermissions({
        wantAudio: true,
        wantVideo: true,
        userInitiated: true
      });
      if (!granted || granted.getVideoTracks().length === 0) {
        setCamOff(true);
        return;
      }
      void updateParticipantState(meeting.meetingId, participantId, { camOff: false }).catch(
        () => {}
      );
      return;
    }

    setCamOff(nextCamOff);
    rawStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextCamOff;
    });
    if (!isScreenSharingRef.current) {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = !nextCamOff;
      });
    }
    void updateParticipantState(meeting.meetingId, participantId, {
      camOff: isScreenSharingRef.current ? false : nextCamOff
    }).catch(() => {});
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    void updateParticipantState(meeting.meetingId, participantId, {
      handRaisedAt: next ? Date.now() : 0
    }).catch(() => {});
  };

  const handleSelectOrCollapseTab = (tabId: 'chat' | 'people' | 'polls' | 'qa') => {
    if (sidePanelOpen && sidePanel === tabId) {
      setSidePanelOpen(false);
    } else {
      setSidePanel(tabId);
      setSidePanelOpen(true);
    }
  };

  const handleAskToRejoin = async () => {
    if (rejoinRequestSending) return;
    setRejoinRequestSending(true);
    try {
      await requestParticipantRejoin({
        meetingId: meeting.meetingId,
        participantId,
        name: participantName,
        rollNo: participantRollNo,
        micMuted,
        camOff
      });
      hadActiveLobbyInSessionRef.current = true;
      setJoinState('ready');
      showToast('Rejoin request sent to your teacher.', 'info');
    } catch {
      showToast('Could not send rejoin request. Room may be locked or ended.', 'error');
    } finally {
      setRejoinRequestSending(false);
    }
  };

  const handleLeaveOrEnd = async () => {
    if (isScreenSharingRef.current) {
      stopScreenShare();
    }
    if (role === 'teacher') {
      exitReasonRef.current = 'ended';
      const summary = await buildMeetingAttendanceSummary({
        meeting: { ...meeting, endedAt: Date.now() },
        enrolledStudents
      }).catch(() => []);
      await onExitRoom(summary);
    } else {
      exitReasonRef.current = 'left';
      if (isStudentActiveInRoomRef.current) {
        await updateParticipantState(meeting.meetingId, participantId, {
          lobbyStatus: 'left',
          camOff: true,
          micMuted: true,
          handRaisedAt: 0,
          leftAt: Date.now()
        }).catch(() => {});
      }
      await onExitRoom();
    }
  };

  const waitingStudents = participants.filter((p) => p.lobbyStatus === 'waiting');
  const admittedParticipants = participants.filter((p) => p.lobbyStatus === 'admitted');
  const leftParticipants = participants
    .filter((p) => p.lobbyStatus === 'left')
    .sort((a, b) => (b.leftAt || 0) - (a.leftAt || 0));

  // Compute CSS Grid order so pinned/presenting tile is 1st, active speaker rises to front, followed by recent speakers & raised hands
  const getTileOrder = useCallback(
    (tileKey: string, isPresenting: boolean, isHandRaised: boolean, isHost: boolean) => {
      if (pinnedId === tileKey || isPresenting) return 0;
      if (speakingMap[tileKey]) return 1;
      const spokeAt = recentSpeakers[tileKey] || 0;
      if (spokeAt > 0) {
        const ageSec = Math.floor((Date.now() - spokeAt) / 1000);
        if (ageSec < 12) return 2 + Math.min(11, ageSec);
      }
      if (isHandRaised) return 20;
      if (isHost) return 30;
      return 40;
    },
    [pinnedId, recentSpeakers, speakingMap]
  );

  const sortedAdmittedParticipants = useMemo(() => {
    return [...admittedParticipants].sort((a, b) => {
      const aOrder = getTileOrder(
        a.participantId,
        Boolean(remoteScreenSharing[a.participantId]),
        a.handRaisedAt > 0,
        a.role === 'teacher'
      );
      const bOrder = getTileOrder(
        b.participantId,
        Boolean(remoteScreenSharing[b.participantId]),
        b.handRaisedAt > 0,
        b.role === 'teacher'
      );
      if (aOrder !== bOrder) return aOrder - bOrder;
      return (b.handRaisedAt || 0) - (a.handRaisedAt || 0);
    });
  }, [admittedParticipants, getTileOrder, remoteScreenSharing]);

  const hasVideoTrack = Boolean(localStream && localStream.getVideoTracks().length > 0);
  const hasAudioTrack = Boolean(localStream && localStream.getAudioTracks().length > 0);
  const selfIsSpotlight = isScreenSharing || pinnedId === 'self';
  const selfIsSpeaking = Boolean(speakingMap['self']) && !micMuted && hasAudioTrack;
  const selfTileOrder = getTileOrder(
    'self',
    isScreenSharing,
    role === 'student' && handRaised,
    role === 'teacher'
  );

  if (!isAdmitted) {
    if (joinState === 'checking') {
      return (
        <div className="fixed inset-0 bg-slate-950 text-white z-50 flex items-center justify-center p-6">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-8 text-center space-y-4 shadow-2xl">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
              <ShieldCheck className="w-8 h-8 text-indigo-400 animate-pulse" />
            </div>
            <h2 className="text-xl font-extrabold">{meeting.title}</h2>
            <p className="text-xs text-slate-400">Connecting to live classroom...</p>
          </div>
        </div>
      );
    }

    if (joinState === 'ask-to-rejoin') {
      return (
        <div className="fixed inset-0 bg-slate-950 text-white z-50 flex items-center justify-center p-6">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-8 text-center space-y-5 shadow-2xl">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
              <Users className="w-8 h-8 text-amber-400" />
            </div>
            <div className="space-y-2">
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                Re-entering Classroom
              </span>
              <h2 className="text-xl font-extrabold">{meeting.title}</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                {rejoinHistoryNote === 'kicked' || rejoinHistoryNote === 'denied'
                  ? `You were previously removed or declined from this session. Ask ${meeting.hostName} to join again.`
                  : `You left this meeting earlier. Ask ${meeting.hostName} to let you join again.`}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={rejoinRequestSending}
                onClick={() => void handleAskToRejoin()}
                className="w-full sm:w-auto px-6 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold rounded-full shadow-lg transition"
              >
                {rejoinRequestSending ? 'Sending Request...' : 'Ask to Join Again'}
              </button>
              <button
                type="button"
                onClick={() => void onExitRoom()}
                className="w-full sm:w-auto px-5 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-full transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 bg-slate-950 text-white z-50 flex items-center justify-center p-6">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-8 text-center space-y-5 shadow-2xl">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
            <ShieldCheck className="w-8 h-8 text-indigo-400 animate-pulse" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-extrabold">{meeting.title}</h2>
            <p className="text-xs text-slate-400">
              {rejoinHistoryNote
                ? `Asking to join again. Please wait for your teacher (${meeting.hostName}) to admit you back in.`
                : `You are in the classroom waiting room. Please wait for your teacher (${meeting.hostName}) to admit you.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLeaveOrEnd()}
            className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-xs font-bold rounded-full transition"
          >
            Leave Waiting Room
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-slate-950 text-white z-50 flex flex-col">
      {/* Top Bar */}
      <header className="h-12 sm:h-14 px-3 sm:px-4 border-b border-slate-800/80 bg-slate-900/95 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center space-x-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded-full bg-rose-600 text-[10px] font-extrabold uppercase tracking-wider shrink-0 flex items-center space-x-1">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            <span>Live</span>
          </span>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold truncate leading-tight">{meeting.title}</h2>
            <p className="text-[10px] sm:text-[11px] text-slate-400 truncate leading-tight">
              {meeting.className} &middot; {admittedParticipants.length} in meet
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-1.5 sm:space-x-2 shrink-0">
          {role === 'teacher' && (
            <>
              <button
                type="button"
                onClick={() =>
                  void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                    activeStageMode: meeting.activeStageMode === 'grid' ? 'whiteboard' : 'grid'
                  })
                }
                className={`p-2 sm:px-3 sm:py-1.5 rounded-full text-xs font-bold transition flex items-center space-x-1.5 ${
                  meeting.activeStageMode === 'whiteboard'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                }`}
                title={meeting.activeStageMode === 'whiteboard' ? 'Video Grid' : 'Whiteboard'}
                aria-label="Toggle Whiteboard"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {meeting.activeStageMode === 'whiteboard' ? 'Video Grid' : 'Whiteboard'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                    locked: !meeting.locked
                  })
                }
                className="p-2 sm:px-3 sm:py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center space-x-1.5 transition"
                title={meeting.locked ? 'Unlock Room' : 'Lock Room'}
                aria-label="Toggle Room Lock"
              >
                {meeting.locked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span className="hidden sm:inline">{meeting.locked ? 'Locked' : 'Lock'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(() => {});
                setIsFullScreen(true);
              } else {
                document.exitFullscreen().catch(() => {});
                setIsFullScreen(false);
              }
            }}
            className="p-2 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            title={isFullScreen ? 'Exit Full Screen' : 'Full Screen'}
            aria-label="Toggle Full Screen"
          >
            {isFullScreen ? (
              <Minimize2 className="w-4 h-4 text-sky-400" />
            ) : (
              <Maximize2 className="w-4 h-4 text-sky-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleLeaveOrEnd()}
            className="px-3 sm:px-3.5 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-xs font-extrabold flex items-center space-x-1.5 shadow-lg shadow-rose-950/50 transition"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            <span>{role === 'teacher' ? 'End' : 'Leave'}</span>
          </button>
        </div>
      </header>

      {/* Main Stage + Responsive Right Drawer / Mobile Bottom Sheet */}
      <div className="flex-1 min-h-0 flex flex-row relative">
        {/* Stage */}
        <div className="flex-1 min-w-0 min-h-0 p-2.5 sm:p-4 flex flex-col gap-2.5">
          {role === 'teacher' && waitingStudents.length > 0 && !sidePanelOpen && (
            <button
              type="button"
              onClick={() => {
                setSidePanel('people');
                setSidePanelOpen(true);
              }}
              className="px-3.5 py-2 rounded-2xl bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center justify-between gap-2 hover:bg-amber-500/25 transition shrink-0"
            >
              <span className="flex items-center space-x-2 truncate">
                <Users className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="truncate">
                  {waitingStudents.length} student{waitingStudents.length > 1 ? 's' : ''} asking to join
                </span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold shrink-0">
                Review
              </span>
            </button>
          )}
          {recentLeftNotice && (
            <div className="px-3.5 py-2 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs font-semibold flex items-center justify-between gap-2 shrink-0">
              <span className="truncate">
                {recentLeftNotice.name} has left the meeting.
              </span>
              <button
                type="button"
                onClick={() => setRecentLeftNotice(null)}
                className="p-0.5 rounded-full text-rose-300 hover:text-white hover:bg-rose-500/20 shrink-0"
                aria-label="Dismiss leave notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {(mediaStatus === 'denied' || mediaStatus === 'unavailable' || mediaErrorMsg) && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center space-x-2 text-amber-200">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{mediaErrorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  void requestMediaPermissions({ wantAudio: true, wantVideo: true, userInitiated: true })
                }
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0 transition"
              >
                Allow Camera &amp; Mic
              </button>
            </div>
          )}

          {meeting.activeStageMode === 'whiteboard' ? (
            <div className="flex-1 bg-white rounded-2xl overflow-hidden flex flex-col text-slate-900">
              <div className="px-4 py-2 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  Interactive Classroom Whiteboard
                  {!canDrawOnBoard && ' (View Only)'}
                </span>
                {canDrawOnBoard && (
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Pen Tool & Colors */}
                    <div className="flex items-center space-x-1.5 bg-white px-2 py-1 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setWbTool('pen')}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold flex items-center space-x-1 ${
                          wbTool === 'pen' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <PenTool className="w-3 h-3" />
                        <span>Pen</span>
                      </button>
                      {['#1e293b', '#4f46e5', '#dc2626', '#16a34a', '#d97706'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => {
                            setWbTool('pen');
                            setWbColor(c);
                          }}
                          className={`w-4 h-4 rounded-full border-2 transition ${
                            wbTool === 'pen' && wbColor === c
                              ? 'border-slate-900 scale-110'
                              : 'border-white shadow-sm'
                          }`}
                          style={{ backgroundColor: c }}
                          aria-label={`Select color ${c}`}
                        />
                      ))}
                      <div className="h-4 w-px bg-slate-200 mx-0.5" />
                      {PEN_SIZES.map((sz) => (
                        <button
                          key={sz.value}
                          type="button"
                          onClick={() => {
                            setWbTool('pen');
                            setWbPenSize(sz.value);
                          }}
                          title={`Pen size ${sz.label} (${sz.value}px)`}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center space-x-1 transition ${
                            wbTool === 'pen' && wbPenSize === sz.value
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <span
                            className="inline-block rounded-full bg-current"
                            style={{
                              width: Math.min(10, Math.max(3, sz.value)),
                              height: Math.min(10, Math.max(3, sz.value))
                            }}
                          />
                          <span>{sz.value}</span>
                        </button>
                      ))}
                    </div>

                    {/* Eraser Tool & Sizes */}
                    <div className="flex items-center space-x-1 bg-white px-2 py-1 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setWbTool('eraser')}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold flex items-center space-x-1 ${
                          wbTool === 'eraser'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Eraser className="w-3 h-3" />
                        <span>Eraser</span>
                      </button>
                      {ERASER_SIZES.map((sz) => (
                        <button
                          key={sz.value}
                          type="button"
                          onClick={() => {
                            setWbTool('eraser');
                            setWbEraserSize(sz.value);
                          }}
                          title={`Eraser size ${sz.label} (${sz.value}px)`}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition ${
                            wbTool === 'eraser' && wbEraserSize === sz.value
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>

                    {/* Undo / Clear */}
                    {strokes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = strokes.slice(0, -1);
                          setStrokes(next);
                          void saveWhiteboardStrokes(
                            meeting.meetingId,
                            next,
                            role === 'teacher' ? pinAuthProof : undefined
                          );
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center space-x-1"
                        title="Undo last stroke"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>Undo</span>
                      </button>
                    )}

                    {role === 'teacher' && (
                      <button
                        type="button"
                        onClick={() => {
                          setStrokes([]);
                          void saveWhiteboardStrokes(meeting.meetingId, [], pinAuthProof);
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-100 text-rose-700 hover:bg-rose-200 flex items-center space-x-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div ref={whiteboardContainerRef} className="flex-1 w-full h-full cursor-crosshair" />
            </div>
          ) : (
            <div className="flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3 overflow-y-auto content-start items-start pb-2">
              {/* Self tile */}
              <div
                style={{ order: selfIsSpotlight ? -1 : selfTileOrder }}
                className={`relative rounded-3xl overflow-hidden flex items-center justify-center border transition-all ${
                  selfIsSpotlight
                    ? 'col-span-full order-first h-[230px] sm:h-[360px] lg:h-[420px] bg-slate-950 border-indigo-500/70 shadow-xl'
                    : cameraBg === 'translucent' && !camOff && hasVideoTrack
                      ? `h-32 max-h-32 bg-white/10 backdrop-blur-xl shadow-lg shadow-indigo-500/10 ${
                          selfIsSpeaking
                            ? 'border-emerald-400 ring-2 ring-emerald-400/70'
                            : 'border-white/30'
                        }`
                      : `h-32 max-h-32 bg-slate-950 ${
                          selfIsSpeaking
                            ? 'border-emerald-400 ring-2 ring-emerald-400/70 shadow-lg shadow-emerald-500/20'
                            : 'border-slate-800'
                        }`
                }`}
              >
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-contain transition-transform ${
                    !isScreenSharing && mirrorMode === 'self' ? 'scale-x-[-1]' : 'scale-x-100'
                  } ${!isScreenSharing && (camOff || !hasVideoTrack) ? 'hidden' : ''}`}
                />
                {!isScreenSharing && (camOff || !hasVideoTrack) && (
                  <div className="flex flex-col items-center space-y-1">
                    <div
                      className={`w-11 h-11 rounded-full flex items-center justify-center font-extrabold text-base ${
                        selfIsSpeaking
                          ? 'bg-emerald-500/25 text-emerald-300 ring-2 ring-emerald-400'
                          : 'bg-indigo-600/30 text-indigo-300'
                      }`}
                    >
                      {participantName.charAt(0).toUpperCase()}
                    </div>
                    {!hasVideoTrack && mediaStatus !== 'requesting' && (
                      <span className="text-[10px] text-slate-400">
                        {hasAudioTrack ? 'Audio Only' : 'Cam Off'}
                      </span>
                    )}
                  </div>
                )}

                {isScreenSharing ? (
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-indigo-600/90 text-white text-[10px] font-bold flex items-center space-x-1 shadow">
                    <MonitorUp className="w-3 h-3" />
                    <span>Presenting</span>
                  </div>
                ) : (
                  (cameraBg !== 'none' || mirrorMode !== 'self') &&
                  !camOff &&
                  hasVideoTrack && (
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-950/70 backdrop-blur-sm border border-white/15 text-[9px] font-semibold text-indigo-200 flex items-center space-x-1">
                      <Sparkles className="w-2.5 h-2.5 text-indigo-400" />
                      <span className="max-w-[70px] truncate">
                        {CAMERA_BACKGROUND_PRESETS.find((b) => b.id === cameraBg)?.label || 'Effect'}
                      </span>
                    </div>
                  )
                )}

                {role === 'student' && handRaised && !isScreenSharing && (
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold flex items-center space-x-1 shadow">
                    <span>✋</span>
                    <span className="hidden sm:inline">Hand</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setPinnedId(pinnedId === 'self' ? null : 'self')}
                  className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-950/70 hover:bg-indigo-600 text-white transition shadow"
                  title={pinnedId === 'self' ? 'Unpin' : 'Pin to Spotlight'}
                >
                  <Pin className={`w-3 h-3 ${pinnedId === 'self' ? 'text-indigo-400 rotate-45' : ''}`} />
                </button>

                <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between pointer-events-none">
                  <div className="px-2 py-0.5 rounded-full bg-slate-950/80 backdrop-blur-sm text-[10px] sm:text-[11px] font-semibold flex items-center space-x-1 max-w-full truncate">
                    {selfIsSpeaking && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    )}
                    <span className="truncate">
                      {participantName} (You{role === 'teacher' ? ' · Host' : ''})
                    </span>
                    {(micMuted || !hasAudioTrack) && (
                      <MicOff className="w-3 h-3 text-rose-400 shrink-0" />
                    )}
                  </div>
                </div>
              </div>

              {/* Other admitted participants */}
              {sortedAdmittedParticipants
                .filter((p) => p.participantId !== participantId)
                .map((p) => {
                  const pPresenting = Boolean(remoteScreenSharing[p.participantId]);
                  const pOrder = getTileOrder(
                    p.participantId,
                    pPresenting,
                    p.handRaisedAt > 0,
                    p.role === 'teacher'
                  );
                  return (
                    <RemoteParticipantTile
                      key={p.participantId}
                      participant={p}
                      stream={remoteStreams[p.participantId]}
                      isPresentingScreen={pPresenting}
                      speakerDeviceId={selectedSpeakerId}
                      isPinned={pinnedId === p.participantId}
                      isSpeaking={Boolean(speakingMap[p.participantId]) && !p.micMuted}
                      gridOrder={pOrder}
                      onPin={() =>
                        setPinnedId(pinnedId === p.participantId ? null : p.participantId)
                      }
                    />
                  );
                })}

              {/* Left participants (frozen image + explicit "Left the meeting" badge) */}
              {leftParticipants
                .filter(
                  (p) =>
                    p.participantId !== participantId &&
                    !dismissedLeftIds.includes(p.participantId)
                )
                .map((p) => (
                  <RemoteParticipantTile
                    key={`${p.participantId}_left`}
                    participant={p}
                    stream={undefined}
                    isPresentingScreen={false}
                    speakerDeviceId={selectedSpeakerId}
                    isPinned={false}
                    isSpeaking={false}
                    hasLeft
                    gridOrder={90}
                    onPin={() => {}}
                    onDismissLeft={() =>
                      setDismissedLeftIds((prev) =>
                        prev.includes(p.participantId) ? prev : [...prev, p.participantId]
                      )
                    }
                  />
                ))}
            </div>
          )}

          {/* Google Meet-Style Floating Bottom Control Dock */}
          <div className="relative shrink-0 pt-1">
            {showCameraEffects && (
              <div className="absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-[min(94vw,26rem)] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-4 space-y-3.5 z-50">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-extrabold text-white flex items-center space-x-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Camera Mirror &amp; Backgrounds</span>
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      Applies strictly to the background behind you (not the app)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCameraEffects(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                    aria-label="Close camera settings"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Mirror View Selector */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center space-x-1">
                    <FlipHorizontal className="w-3 h-3 text-indigo-400" />
                    <span>Camera Mirror View</span>
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'self', label: 'Self Mirror', hint: 'Only your preview' },
                        { id: 'all', label: 'Mirror All', hint: 'Everyone sees flipped' },
                        { id: 'none', label: 'True View', hint: 'No mirror (text readable)' }
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMirrorMode(opt.id)}
                        className={`px-2 py-2 rounded-xl border text-left transition ${
                          mirrorMode === opt.id
                            ? 'bg-indigo-600/25 border-indigo-400 text-white'
                            : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <p className="text-[11px] font-bold leading-tight">{opt.label}</p>
                        <p className="text-[9px] text-slate-400 leading-tight mt-0.5">{opt.hint}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Camera Backgrounds (Including Translucent) */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Camera Background
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {CAMERA_BACKGROUND_PRESETS.map((bg) => {
                      const active = cameraBg === bg.id;
                      return (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() => setCameraBg(bg.id)}
                          title={bg.description}
                          className={`p-1.5 rounded-xl border text-center transition ${
                            active
                              ? 'border-indigo-400 bg-indigo-500/20 ring-1 ring-indigo-400'
                              : 'border-slate-700 bg-slate-800/60 hover:border-slate-500'
                          }`}
                        >
                          <div
                            className={`h-7 w-full rounded-lg border mb-1 flex items-center justify-center ${bg.swatchClass}`}
                          >
                            {bg.isTranslucent && (
                              <span className="text-[8px] font-extrabold uppercase tracking-wider text-white drop-shadow">
                                Glass
                              </span>
                            )}
                          </div>
                          <span className="block text-[10px] font-semibold text-slate-200 truncate">
                            {bg.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="mx-auto w-fit max-w-full bg-slate-900/95 backdrop-blur-xl border border-slate-800/90 rounded-full px-2 sm:px-3.5 py-1.5 shadow-2xl flex items-center gap-1 sm:gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => void toggleMic()}
                className={`w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 transition ${
                  micMuted || !hasAudioTrack
                    ? 'bg-rose-600 text-white shadow-lg shadow-rose-950/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-white'
                }`}
                title={micMuted || !hasAudioTrack ? 'Unmute / Enable Mic' : 'Mute Mic'}
                aria-label="Toggle Microphone"
              >
                {micMuted || !hasAudioTrack ? (
                  <MicOff className="w-4 h-4 sm:w-5 sm:h-5" />
                ) : (
                  <Mic className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void toggleCam()}
                className={`w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 transition ${
                  camOff || !hasVideoTrack
                    ? 'bg-rose-600 text-white shadow-lg shadow-rose-950/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-white'
                }`}
                title={camOff || !hasVideoTrack ? 'Turn Camera On' : 'Turn Camera Off'}
                aria-label="Toggle Camera"
              >
                {camOff || !hasVideoTrack ? (
                  <VideoOff className="w-4 h-4 sm:w-5 sm:h-5" />
                ) : (
                  <Video className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowCameraEffects((v) => !v)}
                className={`h-9 sm:h-11 px-2.5 sm:px-3.5 rounded-full text-xs font-bold flex items-center space-x-1.5 shrink-0 transition ${
                  showCameraEffects || cameraBg !== 'none' || mirrorMode !== 'self'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                }`}
                title="Camera Mirror & Backgrounds"
                aria-label="Camera Mirror and Backgrounds"
              >
                <Sparkles className="w-4 h-4" />
                <span className="hidden md:inline">BG &amp; Mirror</span>
              </button>

              {role === 'teacher' && (
                <button
                  type="button"
                  onClick={() => void toggleScreenShare()}
                  className={`h-9 sm:h-11 px-2.5 sm:px-3.5 rounded-full text-xs font-bold flex items-center space-x-1.5 shrink-0 transition ${
                    isScreenSharing
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                  title={isScreenSharing ? 'Stop Sharing Screen' : 'Share Screen'}
                  aria-label="Toggle Screen Share"
                >
                  {isScreenSharing ? (
                    <MonitorOff className="w-4 h-4" />
                  ) : (
                    <MonitorUp className="w-4 h-4" />
                  )}
                  <span className="hidden md:inline">
                    {isScreenSharing ? 'Stop Share' : 'Share Screen'}
                  </span>
                </button>
              )}

              {role === 'student' && (
                <button
                  type="button"
                  onClick={toggleHand}
                  className={`h-9 sm:h-11 px-2.5 sm:px-4 rounded-full text-xs font-bold flex items-center space-x-1.5 shrink-0 transition ${
                    handRaised
                      ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-950/30'
                      : 'bg-slate-800 hover:bg-slate-700 text-white'
                  }`}
                  title={handRaised ? 'Lower Hand' : 'Raise Hand'}
                >
                  <span className="text-sm leading-none">✋</span>
                  <span className="hidden sm:inline">{handRaised ? 'Lower' : 'Raise Hand'}</span>
                </button>
              )}

              {role === 'teacher' && (
                <button
                  type="button"
                  onClick={() =>
                    void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                      muteAllCounter: (meeting.muteAllCounter || 0) + 1
                    })
                  }
                  className="h-9 sm:h-11 px-2.5 sm:px-3.5 rounded-full bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center space-x-1.5 shrink-0 transition"
                  title="Mute All Students"
                  aria-label="Mute All"
                >
                  <VolumeX className="w-4 h-4 text-rose-400" />
                  <span className="hidden md:inline">Mute All</span>
                </button>
              )}

              {/* Mobile Quick Panel Toggles (Google Meet style) */}
              <div className="md:hidden h-5 w-px bg-slate-700/80 mx-0.5 shrink-0" />
              <button
                type="button"
                onClick={() => handleSelectOrCollapseTab('chat')}
                className={`md:hidden relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition ${
                  sidePanelOpen && sidePanel === 'chat'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-200'
                }`}
                aria-label="In-call messages"
              >
                <MessageSquare className="w-4 h-4" />
                {chatMessages.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-indigo-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {chatMessages.length > 99 ? '99+' : chatMessages.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleSelectOrCollapseTab('people')}
                className={`md:hidden relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition ${
                  sidePanelOpen && sidePanel === 'people'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-200'
                }`}
                aria-label="People"
              >
                <Users className="w-4 h-4" />
                {(admittedParticipants.length > 0 || (role === 'teacher' && waitingStudents.length > 0)) && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center ${
                      role === 'teacher' && waitingStudents.length > 0
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-600 text-white'
                    }`}
                  >
                    {admittedParticipants.length + (role === 'teacher' ? waitingStudents.length : 0)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleSelectOrCollapseTab('polls')}
                className={`md:hidden relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition ${
                  sidePanelOpen && sidePanel === 'polls'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-200'
                }`}
                aria-label="Polls"
              >
                <BarChart3 className="w-4 h-4" />
                {polls.some((p) => p.isOpen) && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400" />
                )}
              </button>
              <button
                type="button"
                onClick={() => handleSelectOrCollapseTab('qa')}
                className={`md:hidden relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition ${
                  sidePanelOpen && sidePanel === 'qa'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-200'
                }`}
                aria-label="Q&A"
              >
                <HelpCircle className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 transition"
                title="Audio, Video, Volume & Meet Settings"
                aria-label="Open Meet Settings"
              >
                <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Single Right-Side Panel (Expanded Drawer or Collapsed Right Rail) for Chat, People, Polls & Q&A */}
        {sidePanelOpen ? (
          <aside className="fixed inset-x-0 top-12 bottom-[72px] z-40 rounded-t-3xl md:rounded-none md:static md:inset-auto md:w-80 border-t md:border-t-0 md:border-l border-slate-800 bg-slate-900/98 backdrop-blur-xl flex flex-col shrink-0 shadow-2xl overflow-hidden">
            <div className="md:hidden flex justify-center pt-2 pb-1">
              <div className="w-10 h-1 rounded-full bg-slate-700" />
            </div>
            <div className="flex items-stretch border-b border-slate-800">
              <div className="grid grid-cols-4 flex-1 text-[11px] font-bold">
                {(
                  [
                    { id: 'chat', label: 'Chat', icon: <MessageSquare className="w-3.5 h-3.5" /> },
                    {
                      id: 'people',
                      label: `People (${admittedParticipants.length})`,
                      icon: <Users className="w-3.5 h-3.5" />
                    },
                    { id: 'polls', label: 'Polls', icon: <BarChart3 className="w-3.5 h-3.5" /> },
                    { id: 'qa', label: 'Q&A', icon: <HelpCircle className="w-3.5 h-3.5" /> }
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSidePanel(tab.id)}
                    className={`py-2.5 px-1 flex items-center justify-center space-x-1 border-b-2 transition ${
                      sidePanel === tab.id
                        ? 'border-indigo-500 text-white bg-slate-800/50'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.icon}
                    <span className="truncate">{tab.label}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setSidePanelOpen(false)}
                className="px-3 border-l border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition flex items-center justify-center"
                title="Close Panel"
                aria-label="Close Chat, People, Polls and Q&A panel"
              >
                <X className="w-4 h-4 md:hidden" />
                <ChevronRight className="w-4 h-4 hidden md:block" />
              </button>
            </div>

            {/* Chat */}
            {sidePanel === 'chat' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                  {chatMessages.length === 0 ? (
                    <p className="text-slate-500 text-center py-6">No messages yet.</p>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className="bg-slate-800/70 rounded-xl p-2.5 space-y-0.5">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-bold text-indigo-300">
                            {m.senderName} {m.senderRole === 'teacher' ? '· Host' : ''}
                          </span>
                        </div>
                        <p className="text-slate-200 break-words">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatInput.trim()) return;
                    void sendMeetingChat({
                      meetingId: meeting.meetingId,
                      senderId: participantId,
                      senderName: participantName,
                      senderRole: role,
                      text: chatInput
                    });
                    setChatInput('');
                  }}
                  className="p-2.5 border-t border-slate-800 flex space-x-2"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Send message..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}

            {/* People, Waiting Room & Left Meeting */}
            {sidePanel === 'people' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                {role === 'teacher' && waitingStudents.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold text-amber-400 uppercase flex items-center space-x-1.5">
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Asking to Join ({waitingStudents.length})</span>
                    </p>
                    {waitingStudents.map((w) => (
                      <div
                        key={w.participantId}
                        className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold truncate block">{w.name}</span>
                          {(w.accumulatedSeconds || 0) > 0 && (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                              Rejoining
                            </span>
                          )}
                        </div>
                        <div className="flex items-center space-x-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (meeting.kickedCodes.includes(w.participantId)) {
                                void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                                  kickedCodes: meeting.kickedCodes.filter(
                                    (c) => c !== w.participantId
                                  )
                                });
                              }
                              void updateParticipantState(meeting.meetingId, w.participantId, {
                                lobbyStatus: 'admitted',
                                leftAt: 0,
                                pinAuthProof
                              });
                            }}
                            className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                            title="Admit"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void updateParticipantState(meeting.meetingId, w.participantId, {
                                lobbyStatus: 'denied',
                                pinAuthProof
                              })
                            }
                            className="p-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
                            title="Deny"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-slate-400 uppercase">
                    In Meeting ({admittedParticipants.length})
                  </p>
                  {admittedParticipants.map((p) => (
                    <div
                      key={p.participantId}
                      className="p-2.5 rounded-xl bg-slate-800/60 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">
                          {p.name} {p.role === 'teacher' ? '(Host)' : ''}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {p.handRaisedAt > 0 ? 'Hand raised' : p.rollNo || p.participantId}
                        </p>
                      </div>
                      {role === 'teacher' && p.role === 'student' && (
                        <button
                          type="button"
                          onClick={() => {
                            void updateParticipantState(meeting.meetingId, p.participantId, {
                              lobbyStatus: 'kicked',
                              leftAt: Date.now(),
                              pinAuthProof
                            });
                          }}
                          className="px-2 py-1 rounded bg-rose-600/20 text-rose-400 hover:bg-rose-600 hover:text-white text-[10px] font-bold"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {leftParticipants.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                    <p className="text-[11px] font-bold text-rose-400 uppercase">
                      Left Meeting ({leftParticipants.length})
                    </p>
                    {leftParticipants.map((p) => (
                      <div
                        key={p.participantId}
                        className="p-2.5 rounded-xl bg-rose-950/25 border border-rose-500/20 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-200 truncate">{p.name}</p>
                          <p className="text-[10px] text-rose-300/80">
                            Left the meeting
                            {p.leftAt
                              ? ` · ${new Date(p.leftAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}`
                              : ''}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-bold shrink-0">
                          Left
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Polls */}
            {sidePanel === 'polls' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                {role === 'teacher' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const opts = pollOptionsText
                        .split('\n')
                        .map((o) => o.trim())
                        .filter(Boolean);
                      if (!pollQuestion.trim() || opts.length < 2) return;
                      void createMeetingPoll({
                        meetingId: meeting.meetingId,
                        question: pollQuestion,
                        options: opts,
                        pinAuthProof
                      });
                      setPollQuestion('');
                    }}
                    className="p-3 rounded-xl bg-slate-800/80 space-y-2"
                  >
                    <input
                      type="text"
                      value={pollQuestion}
                      onChange={(e) => setPollQuestion(e.target.value)}
                      placeholder="Poll question..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={pollOptionsText}
                      onChange={(e) => setPollOptionsText(e.target.value)}
                      placeholder="One option per line"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 font-bold"
                    >
                      Launch Poll
                    </button>
                  </form>
                )}

                {polls.map((poll) => {
                  const totalVotes = Object.keys(poll.votedBy || {}).length;
                  return (
                    <div key={poll.id} className="p-3 rounded-xl bg-slate-800/60 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-white">{poll.question}</p>
                        {role === 'teacher' && (
                          <button
                            type="button"
                            onClick={() =>
                              void toggleMeetingPollOpen(
                                meeting.meetingId,
                                poll.id,
                                !poll.isOpen,
                                pinAuthProof
                              )
                            }
                            className="text-[10px] px-2 py-0.5 rounded bg-slate-700 text-slate-200"
                          >
                            {poll.isOpen ? 'Close' : 'Reopen'}
                          </button>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {poll.options.map((opt, idx) => {
                          const count = Object.values(poll.votedBy || {}).filter(
                            (v) => v === idx
                          ).length;
                          const mine = poll.votedBy?.[participantId] === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              disabled={!poll.isOpen}
                              onClick={() =>
                                void voteMeetingPoll(meeting.meetingId, poll, participantId, idx)
                              }
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between ${
                                mine
                                  ? 'border-indigo-500 bg-indigo-500/20 text-white'
                                  : 'border-slate-700 bg-slate-900/50 text-slate-300'
                              }`}
                            >
                              <span>{opt}</span>
                              <span className="font-mono text-[11px]">
                                {count} ({totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0}
                                %)
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Q&A */}
            {sidePanel === 'qa' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
                  {questions.length === 0 ? (
                    <p className="text-slate-500 text-center py-6">No questions submitted yet.</p>
                  ) : (
                    questions.map((q) => (
                      <div key={q.id} className="p-2.5 rounded-xl bg-slate-800/70 space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-bold text-sky-300">{q.authorName}</span>
                          {q.answered && <span className="text-emerald-400 font-bold">Answered</span>}
                        </div>
                        <p className="text-slate-200">{q.text}</p>
                        {role === 'teacher' && !q.answered && (
                          <button
                            type="button"
                            onClick={() =>
                              void updateMeetingQuestion(
                                meeting.meetingId,
                                q.id,
                                { answered: true },
                                pinAuthProof
                              )
                            }
                            className="text-[10px] font-bold text-emerald-400 hover:underline"
                          >
                            Mark Answered
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!qaInput.trim()) return;
                    void submitMeetingQuestion({
                      meetingId: meeting.meetingId,
                      authorId: participantId,
                      authorName: participantName,
                      text: qaInput
                    });
                    setQaInput('');
                  }}
                  className="p-2.5 border-t border-slate-800 flex space-x-2"
                >
                  <input
                    type="text"
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder="Ask a question..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}
          </aside>
        ) : (
          <aside className="hidden md:flex w-12 border-l border-slate-800 bg-slate-900 flex-col items-center py-2.5 gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSidePanelOpen(true)}
              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white flex items-center justify-center transition"
              title="Expand Chat, People, Polls & Q&A"
              aria-label="Expand right panel"
            >
              <PanelRightOpen className="w-4 h-4" />
            </button>
            <div className="w-6 h-px bg-slate-800 my-0.5" />
            {(
              [
                {
                  id: 'chat',
                  label: 'Chat',
                  count: chatMessages.length,
                  icon: <MessageSquare className="w-4 h-4" />
                },
                {
                  id: 'people',
                  label: 'People',
                  count: admittedParticipants.length + (role === 'teacher' ? waitingStudents.length : 0),
                  icon: <Users className="w-4 h-4" />
                },
                {
                  id: 'polls',
                  label: 'Polls',
                  count: polls.filter((p) => p.isOpen).length,
                  icon: <BarChart3 className="w-4 h-4" />
                },
                {
                  id: 'qa',
                  label: 'Q&A',
                  count: questions.filter((q) => !q.answered).length,
                  icon: <HelpCircle className="w-4 h-4" />
                }
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectOrCollapseTab(item.id)}
                className="relative w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-indigo-600 text-slate-300 hover:text-white flex items-center justify-center transition"
                title={`Open ${item.label}`}
                aria-label={`Open ${item.label}`}
              >
                {item.icon}
                {item.count > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-indigo-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {item.count > 99 ? '99+' : item.count}
                  </span>
                )}
              </button>
            ))}
          </aside>
        )}
      </div>

      {/* Meet Settings Modal (Teacher & Student) */}
      <MeetSettingsModal
        open={showSettingsModal}
        role={role}
        meeting={meeting}
        onClose={() => setShowSettingsModal(false)}
        cameras={cameras}
        mics={mics}
        speakers={speakers}
        selectedCameraId={selectedCameraId}
        selectedMicId={selectedMicId}
        selectedSpeakerId={selectedSpeakerId}
        onChangeCameraId={(id) => {
          setSelectedCameraId(id);
          void requestMediaPermissions({ cameraId: id, wantAudio: true, wantVideo: true });
        }}
        onChangeMicId={(id) => {
          setSelectedMicId(id);
          void requestMediaPermissions({ micId: id, wantAudio: true, wantVideo: !camOff });
        }}
        onChangeSpeakerId={(id) => setSelectedSpeakerId(id)}
        cameraQuality={cameraQuality}
        onChangeCameraQuality={(q) => {
          setCameraQuality(q);
          cameraQualityRef.current = q;
          void requestMediaPermissions({ quality: q, wantAudio: true, wantVideo: !camOff });
        }}
        noiseSuppression={noiseSuppression}
        onToggleNoiseSuppression={(val) => {
          setNoiseSuppression(val);
          void requestMediaPermissions({ noiseSupp: val, wantAudio: true, wantVideo: !camOff });
        }}
        lowLatencyMode={lowLatencyMode}
        onToggleLowLatencyMode={(val) => {
          setLowLatencyMode(val);
          lowLatencyModeRef.current = val;
          peersRef.current.forEach((pc) => {
            pc.getSenders().forEach((s) => void tuneSenderParams(s, isScreenSharingRef.current));
          });
        }}
        onReconnectMedia={() => {
          void requestMediaPermissions({ wantAudio: true, wantVideo: true, userInitiated: true });
        }}
        notifSoundEnabled={notifSoundEnabled}
        onToggleNotifSound={(val) => setNotifSoundEnabled(val)}
        notifVolume={notifVolume}
        onChangeNotifVolume={(val) => setNotifVolume(val)}
        notifToastEnabled={notifToastEnabled}
        onToggleNotifToast={(val) => setNotifToastEnabled(val)}
        onTestSound={() => {
          unlockMeetAudio();
          playMeetNotificationSound('admit-request', notifVolume || 0.7);
        }}
        mirrorMode={mirrorMode}
        onChangeMirrorMode={setMirrorMode}
        cameraBg={cameraBg}
        onChangeCameraBg={setCameraBg}
        onUpdateHostSetting={
          role === 'teacher'
            ? (patch) => {
                void updateMeetingControls(meeting.meetingId, pinAuthProof, patch);
              }
            : undefined
        }
      />
    </div>
  );
};

const RemoteParticipantTile: React.FC<{
  participant: ParticipantItem;
  stream?: MediaStream;
  isPresentingScreen?: boolean;
  speakerDeviceId?: string;
  isPinned?: boolean;
  isSpeaking?: boolean;
  hasLeft?: boolean;
  gridOrder?: number;
  onPin: () => void;
  onDismissLeft?: () => void;
}> = ({
  participant,
  stream,
  isPresentingScreen = false,
  speakerDeviceId = '',
  isPinned = false,
  isSpeaking = false,
  hasLeft = false,
  gridOrder = 40,
  onPin,
  onDismissLeft
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastFrameRef = useRef<string | null>(null);
  const [frozenDataUrl, setFrozenDataUrl] = useState<string | null>(null);

  const captureSnapshot = useCallback(() => {
    const v = videoRef.current;
    if (!v || v.videoWidth <= 0 || v.videoHeight <= 0) return null;
    try {
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      const url = c.toDataURL('image/jpeg', 0.85);
      lastFrameRef.current = url;
      return url;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    if (!hasLeft && el && stream && !participant.camOff) {
      setFrozenDataUrl(null);
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      void el.play().catch(() => {});

      // Keep recent frame buffered in case camera stops or participant leaves
      const snapInterval = window.setInterval(() => {
        captureSnapshot();
      }, 1500);
      return () => window.clearInterval(snapInterval);
    }

    const snap = captureSnapshot() || lastFrameRef.current;
    if (snap) {
      setFrozenDataUrl(snap);
    }
  }, [captureSnapshot, hasLeft, participant.camOff, stream]);

  useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (el && speakerDeviceId && typeof el.setSinkId === 'function') {
      void el.setSinkId(speakerDeviceId).catch(() => {});
    }
  }, [speakerDeviceId, stream]);

  const showLiveVideo = !hasLeft && Boolean(stream && !participant.camOff);
  const showFrozen = !showLiveVideo && Boolean(frozenDataUrl);
  const isSpotlight = !hasLeft && (isPresentingScreen || isPinned);

  return (
    <div
      style={{ order: isSpotlight ? -1 : gridOrder }}
      className={`relative border rounded-3xl overflow-hidden flex items-center justify-center transition-all ${
        isSpotlight
          ? 'col-span-full order-first h-[230px] sm:h-[360px] lg:h-[420px] bg-slate-950 border-indigo-500/70 shadow-xl'
          : `h-32 max-h-32 bg-slate-950 ${
              hasLeft
                ? 'border-rose-500/40 opacity-80'
                : isSpeaking
                  ? 'border-emerald-400 ring-2 ring-emerald-400/70 shadow-lg shadow-emerald-500/20'
                  : 'border-slate-800'
            }`
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`w-full h-full object-contain ${showLiveVideo ? '' : 'hidden'}`}
      />
      {showFrozen ? (
        <img
          src={frozenDataUrl!}
          className={`w-full h-full object-contain ${hasLeft ? 'grayscale-[40%] opacity-80' : ''}`}
          alt="Frozen Frame"
        />
      ) : (
        !showLiveVideo && (
          <div
            className={`w-11 h-11 rounded-full flex items-center justify-center font-extrabold text-base ${
              hasLeft
                ? 'bg-rose-950/60 text-rose-300 border border-rose-500/30'
                : isSpeaking
                  ? 'bg-emerald-500/25 text-emerald-300 ring-2 ring-emerald-400'
                  : 'bg-slate-800 text-slate-300'
            }`}
          >
            {(participant.name || 'U').charAt(0).toUpperCase()}
          </div>
        )
      )}
      {hasLeft && (
        <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-rose-600/90 text-white text-[10px] font-extrabold shadow">
          Left meeting
        </div>
      )}
      {isPresentingScreen && !hasLeft && (
        <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-indigo-600/90 text-white text-[10px] font-bold flex items-center space-x-1 shadow">
          <MonitorUp className="w-3 h-3" />
          <span className="truncate max-w-[140px]">{participant.name} presenting</span>
        </div>
      )}
      {participant.handRaisedAt > 0 && !isPresentingScreen && !hasLeft && (
        <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold flex items-center space-x-1 shadow">
          <span>✋</span>
          <span className="hidden sm:inline">Hand</span>
        </div>
      )}
      {hasLeft ? (
        onDismissLeft && (
          <button
            type="button"
            onClick={onDismissLeft}
            className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-950/75 hover:bg-rose-600 text-white transition shadow"
            title="Dismiss"
            aria-label={`Dismiss ${participant.name}`}
          >
            <X className="w-3 h-3" />
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={onPin}
          className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-950/70 hover:bg-indigo-600 text-white transition shadow"
          title={isPinned ? 'Unpin' : 'Pin to Spotlight'}
        >
          <Pin className={`w-3 h-3 ${isPinned ? 'text-indigo-400 rotate-45' : ''}`} />
        </button>
      )}
      <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between pointer-events-none">
        <div className="px-2 py-0.5 rounded-full bg-slate-950/80 backdrop-blur-sm text-[10px] sm:text-[11px] font-semibold flex items-center space-x-1 max-w-full truncate">
          {isSpeaking && !hasLeft && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          )}
          <span className="truncate">
            {participant.name}
            {participant.role === 'teacher' ? ' · Host' : ''}
            {hasLeft ? ' (Left)' : ''}
          </span>
          {participant.micMuted && !hasLeft && (
            <MicOff className="w-3 h-3 text-rose-400 shrink-0" />
          )}
        </div>
      </div>
    </div>
  );
};
