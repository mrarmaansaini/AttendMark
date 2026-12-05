import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LocalVideoTrack,
  Participant,
  RemoteParticipant,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets
} from 'livekit-client';
import {
  BarChart2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  Hand,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  PhoneOff,
  Pin,
  Plus,
  Radio,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  Video,
  VideoOff,
  X
} from 'lucide-react';
import {
  LiveMeetingDoc,
  MeetingChatMessage,
  MeetingParticipant,
  MeetingPoll,
  MeetingQuestion,
  Student,
  ToastType,
  WhiteboardStroke
} from '../../types/attendmark';
import {
  closeMeetingPoll,
  createMeetingPoll,
  getMeetingServerConfig,
  hostModerateParticipant,
  joinMeetingAsStudent,
  MeetingServerConfig,
  requestLiveKitToken,
  saveWhiteboardStrokes,
  sendChatMessage,
  sendServerModeration,
  sendWebRtcSignal,
  submitMeetingQuestion,
  subscribeMeeting,
  subscribeMeetingChat,
  subscribeMeetingParticipants,
  subscribeMeetingPolls,
  subscribeMeetingQuestions,
  subscribeWebRtcSignals,
  subscribeWhiteboard,
  updateMeetingHostSettings,
  updateMeetingQuestionHost,
  updateStudentSelfState,
  voteMeetingPoll
} from '../../utils/liveMeetingSync';
import { CollaborativeWhiteboard } from './CollaborativeWhiteboard';

interface LiveClassroomRoomProps {
  role: 'teacher' | 'student';
  initialMeeting: LiveMeetingDoc;
  participantId: string;
  participantName: string;
  participantRollNo?: string;
  studentRecord?: Student;
  enrolledStudents?: Student[];
  pinAuthProof?: string;
  onExitRoom: (endedMeetingSummary?: { endedAt: number; participants: MeetingParticipant[] }) => void;
  showToast: (message: string, type?: ToastType) => void;
}

interface RemoteTileData {
  identity: string;
  name: string;
  role: 'teacher' | 'student';
  videoTrack?: MediaStreamTrack;
  screenTrack?: MediaStreamTrack;
  audioTrack?: MediaStreamTrack;
  isSpeaking?: boolean;
  micMuted?: boolean;
}

interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPct: number;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }]
};

const REACTION_EMOJIS = ['👍', '👏', '❓', '🎉', '❤️'];

function formatDurationClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const VideoTile: React.FC<{
  name: string;
  subtitle?: string;
  videoTrack?: MediaStreamTrack;
  audioTrack?: MediaStreamTrack;
  isLocal?: boolean;
  isMuted?: boolean;
  isSpeaking?: boolean;
  handRaised?: boolean;
  isScreen?: boolean;
}> = ({
  name,
  subtitle,
  videoTrack,
  audioTrack,
  isLocal,
  isMuted,
  isSpeaking,
  handRaised,
  isScreen
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (videoTrack) {
      el.srcObject = new MediaStream([videoTrack]);
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [videoTrack]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || isLocal) return;
    if (audioTrack) {
      el.srcObject = new MediaStream([audioTrack]);
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [audioTrack, isLocal]);

  const initial = (name || '?').trim().charAt(0).toUpperCase();

  return (
    <div
      className={`relative rounded-2xl overflow-hidden bg-slate-800 border transition-colors flex items-center justify-center ${
        isScreen ? 'aspect-video w-full h-full' : 'aspect-video w-full'
      } ${isSpeaking ? 'border-indigo-400 ring-2 ring-indigo-500/40' : 'border-slate-700/80'}`}
    >
      {videoTrack ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`w-full h-full ${isScreen ? 'object-contain bg-black' : 'object-cover'} ${
            isLocal && !isScreen ? '-scale-x-100' : ''
          }`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center space-y-2 p-4">
          <div className="w-14 h-14 rounded-full bg-indigo-600/30 border border-indigo-400/40 flex items-center justify-center text-xl font-bold text-indigo-100">
            {initial}
          </div>
          <span className="text-xs font-medium text-slate-300">Camera Off</span>
        </div>
      )}

      {!isLocal && audioTrack && <audio ref={audioRef} autoPlay playsInline />}

      {handRaised && (
        <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold flex items-center space-x-1 shadow-md">
          <Hand className="w-3.5 h-3.5" />
          <span>Hand Raised</span>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5 text-xs text-white font-semibold">
          <span className="truncate">{name}</span>
          {subtitle && (
            <>
              <span className="text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="text-[11px] text-slate-300 font-mono truncate">{subtitle}</span>
            </>
          )}
        </div>
        <span
          className={`p-1 rounded-md shrink-0 ${
            isMuted ? 'bg-rose-600/90 text-white' : 'bg-slate-900/70 text-emerald-300'
          }`}
          title={isMuted ? 'Muted' : 'Mic Active'}
        >
          {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
        </span>
      </div>
    </div>
  );
};

export const LiveClassroomRoom: React.FC<LiveClassroomRoomProps> = ({
  role,
  initialMeeting,
  participantId,
  participantName,
  participantRollNo = '',
  studentRecord,
  enrolledStudents = [],
  pinAuthProof = '',
  onExitRoom,
  showToast
}) => {
  const isHost = role === 'teacher';

  const [meeting, setMeeting] = useState<LiveMeetingDoc>(initialMeeting);
  const [serverConfig, setServerConfig] = useState<MeetingServerConfig | null>(null);
  const [transportMode, setTransportMode] = useState<
    'checking' | 'livekit' | 'webrtc' | 'jitsi'
  >('checking');
  const jitsiContainerRef = useRef<HTMLDivElement | null>(null);

  // Pre-join / Waiting Room Gate
  const [phase, setPhase] = useState<'prejoin' | 'waiting' | 'connected' | 'blocked'>(
    isHost ? 'connected' : 'prejoin'
  );
  const [blockReason, setBlockReason] = useState('');

  // Media state
  const [micMuted, setMicMuted] = useState(!isHost);
  const [camOff, setCamOff] = useState(!isHost);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteTiles, setRemoteTiles] = useState<RemoteTileData[]>([]);
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());

  // Classroom Firestore state
  const [participants, setParticipants] = useState<MeetingParticipant[]>([]);
  const [chatMessages, setChatMessages] = useState<MeetingChatMessage[]>([]);
  const [polls, setPolls] = useState<MeetingPoll[]>([]);
  const [questions, setQuestions] = useState<MeetingQuestion[]>([]);
  const [whiteboardStrokes, setWhiteboardStrokes] = useState<WhiteboardStroke[]>([]);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);

  // UI Layout state
  const [sideOpen, setSideOpen] = useState(true);
  const [sideTab, setSideTab] = useState<'people' | 'chat' | 'polls' | 'attendance'>('people');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [galleryPage, setGalleryPage] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Chat / Poll / Q&A inputs
  const [chatInput, setChatInput] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsInput, setPollOptionsInput] = useState('Yes\nNo');
  const [showPollForm, setShowPollForm] = useState(false);
  const [questionInput, setQuestionInput] = useState('');

  // Recording state (Teacher)
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordAudioCtxRef = useRef<AudioContext | null>(null);

  // Refs for cleanup and WebRTC / LiveKit transport
  const livekitRoomRef = useRef<Room | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const lastMuteCounterRef = useRef<number>(initialMeeting.muteAllCounter || 0);
  const participantsRef = useRef<MeetingParticipant[]>([]);

  useEffect(() => {
    participantsRef.current = participants;
  }, [participants]);

  // 1. Live Meeting Document, Participants, Chat, Polls, Q&A, Whiteboard subscriptions
  useEffect(() => {
    const mId = initialMeeting.meetingId;
    const unsubs = [
      subscribeMeeting(mId, (next) => {
        if (!next) return;
        setMeeting(next);
        if (next.status === 'ended') {
          if (isHost) {
            onExitRoom({ endedAt: next.endedAt || Date.now(), participants: participantsRef.current });
          } else {
            setBlockReason('The teacher has ended this live class session.');
            setPhase('blocked');
          }
        }
        if (!isHost && next.kickedCodes?.includes(participantId)) {
          setBlockReason('You were removed from this live session by the teacher.');
          setPhase('blocked');
        }
      }),
      subscribeMeetingParticipants(mId, (list) => {
        setParticipants(list);
        if (!isHost) {
          const mine = list.find((p) => p.participantId === participantId);
          if (mine) {
            if (mine.lobbyStatus === 'kicked' || mine.lobbyStatus === 'denied') {
              setBlockReason(
                mine.lobbyStatus === 'kicked'
                  ? 'You were removed from this class by the teacher.'
                  : 'Your request to join was declined by the teacher.'
              );
              setPhase('blocked');
            } else if (mine.lobbyStatus === 'admitted' && phase === 'waiting') {
              setPhase('connected');
            }
          }
        }
      }),
      subscribeMeetingChat(mId, setChatMessages),
      subscribeMeetingPolls(mId, setPolls),
      subscribeMeetingQuestions(mId, setQuestions),
      subscribeWhiteboard(mId, setWhiteboardStrokes)
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [initialMeeting.meetingId, isHost, participantId, phase, onExitRoom]);

  // 2. React to Host Mute-All Counter
  useEffect(() => {
    if (isHost) return;
    if (meeting.muteAllCounter > lastMuteCounterRef.current) {
      lastMuteCounterRef.current = meeting.muteAllCounter;
      setMicMuted(true);
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      if (livekitRoomRef.current) {
        void livekitRoomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
      }
      void updateStudentSelfState({
        meetingId: meeting.meetingId,
        participantId,
        patch: { micMuted: true }
      }).catch(() => {});
      showToast('Teacher muted all students.', 'info');
    }
  }, [meeting.muteAllCounter, meeting.meetingId, isHost, participantId, showToast]);

  // 3. Session Clock
  useEffect(() => {
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - meeting.startedAt) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [meeting.startedAt]);

  // 4. Student 30-second Attendance Heartbeat (only while admitted & live)
  const myParticipantRecord = useMemo(
    () => participants.find((p) => p.participantId === participantId),
    [participants, participantId]
  );

  const accumulatedSecondsRef = useRef<number>(0);
  useEffect(() => {
    if (myParticipantRecord) {
      accumulatedSecondsRef.current = Math.max(
        accumulatedSecondsRef.current,
        myParticipantRecord.accumulatedSeconds || 0
      );
    }
  }, [myParticipantRecord]);

  useEffect(() => {
    if (isHost || phase !== 'connected' || meeting.status !== 'live') return;
    let lastTick = Date.now();
    const interval = setInterval(() => {
      const now = Date.now();
      const delta = Math.min(45, Math.max(1, Math.round((now - lastTick) / 1000)));
      lastTick = now;
      const nextTotal = accumulatedSecondsRef.current + delta;
      accumulatedSecondsRef.current = nextTotal;
      void updateStudentSelfState({
        meetingId: meeting.meetingId,
        participantId,
        patch: {
          accumulatedSeconds: nextTotal,
          lastHeartbeatAt: now
        }
      }).catch(() => {});
    }, 30000);

    return () => {
      const now = Date.now();
      const delta = Math.min(45, Math.max(0, Math.round((now - lastTick) / 1000)));
      if (delta > 2) {
        const nextTotal = accumulatedSecondsRef.current + delta;
        accumulatedSecondsRef.current = nextTotal;
        void updateStudentSelfState({
          meetingId: meeting.meetingId,
          participantId,
          patch: {
            accumulatedSeconds: nextTotal,
            lastHeartbeatAt: now
          }
        }).catch(() => {});
      }
      clearInterval(interval);
    };
  }, [isHost, phase, meeting.status, meeting.meetingId, participantId]);

  // 5. Fetch server config & local preview media
  useEffect(() => {
    let active = true;
    void getMeetingServerConfig().then((cfg) => {
      if (!active) return;
      setServerConfig(cfg);
      setTransportMode(cfg.livekitConfigured ? 'livekit' : 'jitsi');
    });

    const acquireMedia = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: { width: { ideal: 640 }, height: { ideal: 360 } }
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !micMuted;
        });
        stream.getVideoTracks().forEach((t) => {
          t.enabled = !camOff;
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
      } catch {
        // Fallback audio-only if camera absent/denied
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (!active) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return;
          }
          audioOnly.getAudioTracks().forEach((t) => {
            t.enabled = !micMuted;
          });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setCamOff(true);
        } catch {
          setMicMuted(true);
          setCamOff(true);
        }
      }
    };

    void acquireMedia();

    return () => {
      active = false;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      livekitRoomRef.current?.disconnect();
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Helper to spawn floating emoji reactions
  const pushFloatingReaction = useCallback((emoji: string, senderName: string) => {
    const id = `rx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const leftPct = 15 + Math.floor(Math.random() * 70);
    setReactions((prev) => [...prev.slice(-12), { id, emoji, senderName, leftPct }]);
    setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2600);
  }, []);

  // 6A. LiveKit SFU Room Connection
  const syncLiveKitTiles = useCallback((room: Room) => {
    const tiles: RemoteTileData[] = [];
    room.remoteParticipants.forEach((rp: RemoteParticipant) => {
      let videoTrack: MediaStreamTrack | undefined;
      let screenTrack: MediaStreamTrack | undefined;
      let audioTrack: MediaStreamTrack | undefined;

      rp.trackPublications.forEach((pub: RemoteTrackPublication) => {
        if (!pub.track) return;
        if (pub.source === Track.Source.ScreenShare && pub.kind === Track.Kind.Video) {
          screenTrack = pub.track.mediaStreamTrack;
        } else if (pub.kind === Track.Kind.Video) {
          videoTrack = pub.track.mediaStreamTrack;
        } else if (pub.kind === Track.Kind.Audio) {
          audioTrack = pub.track.mediaStreamTrack;
        }
      });

      let parsedRole: 'teacher' | 'student' = 'student';
      try {
        const meta = JSON.parse(rp.metadata || '{}') as { role?: string };
        if (meta.role === 'teacher') parsedRole = 'teacher';
      } catch {
        if (rp.identity === 'HOST_TEACHER') parsedRole = 'teacher';
      }

      tiles.push({
        identity: rp.identity,
        name: rp.name || rp.identity,
        role: parsedRole,
        videoTrack,
        screenTrack,
        audioTrack,
        isSpeaking: rp.isSpeaking,
        micMuted: !rp.isMicrophoneEnabled
      });
    });
    setRemoteTiles(tiles);
  }, []);

  useEffect(() => {
    if (phase !== 'connected' || transportMode !== 'livekit' || !serverConfig?.livekitConfigured) {
      return;
    }

    let cancelled = false;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: VideoPresets.h540.resolution
      }
    });
    livekitRoomRef.current = room;

  // Jitsi Meet External API Effect (Zero API Keys, Free Maximum Participants)
  useEffect(() => {
    if (phase !== 'connected' || (transportMode as string) !== 'jitsi') return;
    let jitsiApi: any = null;

    const loadJitsi = () => {
      if ((window as any).JitsiMeetExternalAPI) {
        initJitsi();
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://meet.jit.si/external_api.js';
      script.async = true;
      script.onload = () => initJitsi();
      document.body.appendChild(script);
    };

    const initJitsi = () => {
      if (!jitsiContainerRef.current) return;
      const domain = 'meet.jit.si';
      const roomName = `attendmark_${meeting.meetingId}`.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const options = {
        roomName,
        width: '100%',
        height: '100%',
        parentNode: jitsiContainerRef.current,
        userInfo: {
          displayName: `${participantName} (${role === 'teacher' ? 'Host' : participantId})`
        },
        configOverwrite: {
          startWithAudioMuted: micMuted,
          startWithVideoMuted: camOff,
          prejoinPageEnabled: false
        },
        interfaceConfigOverwrite: {
          SHOW_JITSI_WATERMARK: false,
          WATERMARK_LINK: ''
        }
      };
      try {
        jitsiApi = new (window as any).JitsiMeetExternalAPI(domain, options);
        showToast('Connected to Jitsi Meet (Free & Unlimited Participants)!', 'success');
      } catch {
        // Fallback
      }
    };

    loadJitsi();

    return () => {
      if (jitsiApi) {
        try {
          jitsiApi.dispose();
        } catch {}
      }
    };
  }, [phase, transportMode, meeting.meetingId, participantName, role, participantId, micMuted, camOff, showToast]);

    const connectLiveKit = async () => {
      try {
        const creds = await requestLiveKitToken({
          meetingId: meeting.meetingId,
          workspaceCode: meeting.workspaceCode,
          participantId,
          participantName,
          role,
          pinAuthProof: isHost ? pinAuthProof : undefined,
          studentCode: !isHost ? participantId : undefined
        });
        if (!creds || cancelled) {
          if (!creds) setTransportMode('webrtc');
          return;
        }

        room
          .on(RoomEvent.ParticipantConnected, () => syncLiveKitTiles(room))
          .on(RoomEvent.ParticipantDisconnected, () => syncLiveKitTiles(room))
          .on(RoomEvent.TrackSubscribed, () => syncLiveKitTiles(room))
          .on(RoomEvent.TrackUnsubscribed, () => syncLiveKitTiles(room))
          .on(RoomEvent.TrackMuted, () => syncLiveKitTiles(room))
          .on(RoomEvent.TrackUnmuted, () => syncLiveKitTiles(room))
          .on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
            setActiveSpeakers(new Set(speakers.map((s) => s.identity)));
          })
          .on(RoomEvent.DataReceived, (payload: Uint8Array) => {
            try {
              const decoded = JSON.parse(new TextDecoder().decode(payload)) as {
                kind?: string;
                emoji?: string;
                senderName?: string;
              };
              if (decoded.kind === 'reaction' && decoded.emoji) {
                pushFloatingReaction(decoded.emoji, decoded.senderName || 'Participant');
              }
            } catch {
              // Ignore malformed data channel messages
            }
          })
          .on(RoomEvent.Disconnected, () => {
            if (!cancelled && !isHost) {
              setRemoteTiles([]);
            }
          });

        await room.connect(creds.url, creds.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }

        // Publish existing local tracks or toggle devices
        if (localStreamRef.current) {
          const audioTrack = localStreamRef.current.getAudioTracks()[0];
          const videoTrack = localStreamRef.current.getVideoTracks()[0];
          if (audioTrack) {
            await room.localParticipant.publishTrack(audioTrack).catch(() => {});
          }
          if (videoTrack && !camOff) {
            await room.localParticipant
              .publishTrack(new LocalVideoTrack(videoTrack), { simulcast: true })
              .catch(() => {});
          }
        }
        syncLiveKitTiles(room);
      } catch (err) {
        if (!cancelled) {
          showToast((err as Error).message || 'LiveKit connection issue; switching transport.', 'warning');
          setTransportMode('webrtc');
        }
      }
    };

    void connectLiveKit();

    return () => {
      cancelled = true;
      void room.disconnect();
      livekitRoomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, transportMode, serverConfig?.livekitConfigured, meeting.meetingId]);

  // LiveKit Gallery Pagination: only subscribe to remote cameras on the current page
  const pageSize = 9;
  const totalPages = Math.max(1, Math.ceil((1 + remoteTiles.length) / pageSize));
  const clampedPage = Math.min(galleryPage, totalPages - 1);

  useEffect(() => {
    const room = livekitRoomRef.current;
    if (!room || transportMode !== 'livekit') return;
    const startIdx = clampedPage === 0 ? 0 : clampedPage * pageSize - 1;
    const countOnPage = clampedPage === 0 ? pageSize - 1 : pageSize;
    const visibleSet = new Set(
      remoteTiles.slice(startIdx, startIdx + countOnPage).map((t) => t.identity)
    );
    room.remoteParticipants.forEach((rp: any) => {
      const shouldSubscribe = visibleSet.has(rp.identity) || rp.identity === 'HOST_TEACHER';
      rp.trackPublications.forEach((pub: any) => {
        if (pub.kind === Track.Kind.Video && pub.source !== Track.Source.ScreenShare) {
          pub.setSubscribed(shouldSubscribe);
        }
      });
    });
  }, [clampedPage, remoteTiles, transportMode]);

  // 6B. Built-in WebRTC Mesh Fallback (when LiveKit env vars are not configured)
  useEffect(() => {
    if (phase !== 'connected' || transportMode !== 'webrtc') return;

    const pcs = peerConnectionsRef.current;

    const upsertPeerTile = (peerId: string, stream: MediaStream) => {
      const info = participantsRef.current.find((p) => p.participantId === peerId);
      setRemoteTiles((prev) => {
        const nextTile: RemoteTileData = {
          identity: peerId,
          name: info?.name || peerId,
          role: info?.role || (peerId === 'HOST_TEACHER' ? 'teacher' : 'student'),
          videoTrack: stream.getVideoTracks()[0],
          audioTrack: stream.getAudioTracks()[0],
          micMuted: info?.micMuted
        };
        const idx = prev.findIndex((t) => t.identity === peerId);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = nextTile;
          return copy;
        }
        return [...prev, nextTile];
      });
    };

    const getOrCreatePc = (peerId: string): RTCPeerConnection => {
      const existing = pcs.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcs.set(peerId, pc);

      localStreamRef.current?.getTracks().forEach((track) => {
        if (localStreamRef.current) {
          pc.addTrack(track, localStreamRef.current);
        }
      });

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendWebRtcSignal({
            meetingId: meeting.meetingId,
            fromId: participantId,
            toId: peerId,
            type: 'ice',
            payload: JSON.stringify(ev.candidate)
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        upsertPeerTile(peerId, stream);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setRemoteTiles((prev) => prev.filter((t) => t.identity !== peerId));
        }
      };

      return pc;
    };

    const unsubSignals = subscribeWebRtcSignals(
      meeting.meetingId,
      participantId,
      async (packet) => {
        const pc = getOrCreatePc(packet.fromId);
        try {
          if (packet.type === 'offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(packet.payload)));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendWebRtcSignal({
              meetingId: meeting.meetingId,
              fromId: participantId,
              toId: packet.fromId,
              type: 'answer',
              payload: JSON.stringify(answer)
            });
          } else if (packet.type === 'answer') {
            await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(packet.payload)));
          } else if (packet.type === 'ice') {
            await pc.addIceCandidate(new RTCIceCandidate(JSON.parse(packet.payload)));
          }
        } catch {
          // Ignore transient signaling races
        }
      }
    );

    // UltraCast Infinity Topology:
    // Teachers connect to all admitted students requesting feed; students connect directly to the teacher broadcaster (HOST_TEACHER) & any spotlighted speakers.
    const targetPeers = isHost
      ? participants.filter((p) => p.lobbyStatus === 'admitted' && p.participantId !== participantId)
      : participants.filter((p) => p.role === 'teacher' || p.participantId === 'HOST_TEACHER' || (p.handRaisedAt > 0 && p.lobbyStatus === 'admitted'));

    targetPeers.forEach((peer) => {
      if (pcs.has(peer.participantId)) return;
      if (participantId < peer.participantId) {
        const pc = getOrCreatePc(peer.participantId);
        void pc
          .createOffer()
          .then(async (offer) => {
            await pc.setLocalDescription(offer);
            await sendWebRtcSignal({
              meetingId: meeting.meetingId,
              fromId: participantId,
              toId: peer.participantId,
              type: 'offer',
              payload: JSON.stringify(offer)
            });
          })
          .catch(() => {});
      }
    });

    return () => {
      unsubSignals();
    };
  }, [phase, transportMode, meeting.meetingId, participantId, participants]);

  // Actions: Pre-Join Student Entry
  const handleStudentJoinClick = async () => {
    if (!studentRecord) return;
    if (meeting.locked) {
      showToast('This meeting room has been locked by the teacher.', 'error');
      return;
    }
    try {
      const joined = await joinMeetingAsStudent({
        meeting,
        student: studentRecord,
        micMuted,
        camOff
      });
      if (joined.lobbyStatus === 'waiting') {
        setPhase('waiting');
      } else if (joined.lobbyStatus === 'admitted') {
        setPhase('connected');
      } else {
        setBlockReason('You cannot join this meeting session.');
        setPhase('blocked');
      }
    } catch (err) {
      showToast((err as Error).message || 'Could not join live class.', 'error');
    }
  };

  // Actions: Mic / Cam / Screen Share
  const toggleMic = async () => {
    const nextMuted = !micMuted;
    setMicMuted(nextMuted);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.localParticipant.setMicrophoneEnabled(!nextMuted).catch(() => {});
    }
    if (!isHost) {
      void updateStudentSelfState({
        meetingId: meeting.meetingId,
        participantId,
        patch: { micMuted: nextMuted }
      }).catch(() => {});
    }
  };

  const toggleCam = async () => {
    const nextOff = !camOff;
    setCamOff(nextOff);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.localParticipant.setCameraEnabled(!nextOff).catch(() => {});
    }
    if (!isHost) {
      void updateStudentSelfState({
        meetingId: meeting.meetingId,
        participantId,
        patch: { camOff: nextOff }
      }).catch(() => {});
    }
  };

  const stopScreenShare = useCallback(async () => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setScreenStream(null);
    setScreenSharing(false);
    if (livekitRoomRef.current) {
      await livekitRoomRef.current.localParticipant.setScreenShareEnabled(false).catch(() => {});
    } else {
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      if (camTrack) {
        peerConnectionsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) void sender.replaceTrack(camTrack);
        });
      }
    }
  }, []);

  const toggleScreenShare = async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      const screenTrack = display.getVideoTracks()[0];
      screenStreamRef.current = display;
      setScreenStream(display);
      setScreenSharing(true);

      screenTrack.onended = () => {
        void stopScreenShare();
      };

      if (livekitRoomRef.current) {
        await livekitRoomRef.current.localParticipant.publishTrack(screenTrack, {
          source: Track.Source.ScreenShare
        });
      } else {
        peerConnectionsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) void sender.replaceTrack(screenTrack);
        });
      }
    } catch {
      showToast('Screen sharing cancelled or unavailable.', 'info');
    }
  };

  const toggleHandRaise = async () => {
    if (isHost) return;
    const isRaised = Boolean(myParticipantRecord?.handRaisedAt);
    await updateStudentSelfState({
      meetingId: meeting.meetingId,
      participantId,
      patch: { handRaisedAt: isRaised ? 0 : Date.now() }
    });
  };

  const handleSendReaction = async (emoji: string) => {
    pushFloatingReaction(emoji, participantName);
    if (livekitRoomRef.current) {
      const bytes = new TextEncoder().encode(
        JSON.stringify({ kind: 'reaction', emoji, senderName: participantName })
      );
      await livekitRoomRef.current.localParticipant
        .publishData(bytes, { reliable: false })
        .catch(() => {});
    }
  };

  // Host moderation handlers
  const handleMuteAll = async () => {
    if (!isHost) return;
    await updateMeetingHostSettings({
      meetingId: meeting.meetingId,
      pinAuthProof,
      patch: { muteAllCounter: (meeting.muteAllCounter || 0) + 1 }
    });
    await sendServerModeration({
      meetingId: meeting.meetingId,
      workspaceCode: meeting.workspaceCode,
      pinAuthProof,
      action: 'mute-all',
      teacherIdentity: participantId
    });
    showToast('All students muted.', 'info');
  };

  const handleKickParticipant = async (targetId: string) => {
    if (!isHost) return;
    const nextKicked = Array.from(new Set([...(meeting.kickedCodes || []), targetId]));
    await updateMeetingHostSettings({
      meetingId: meeting.meetingId,
      pinAuthProof,
      patch: { kickedCodes: nextKicked }
    });
    await hostModerateParticipant({
      meetingId: meeting.meetingId,
      participantId: targetId,
      pinAuthProof,
      patch: { lobbyStatus: 'kicked' }
    });
    await sendServerModeration({
      meetingId: meeting.meetingId,
      workspaceCode: meeting.workspaceCode,
      pinAuthProof,
      action: 'kick',
      targetIdentity: targetId
    });
    showToast('Participant removed from session.', 'warning');
  };

  const handleAdmitAll = async () => {
    if (!isHost) return;
    const waiting = participants.filter((p) => p.lobbyStatus === 'waiting');
    await Promise.all(
      waiting.map((w) =>
        hostModerateParticipant({
          meetingId: meeting.meetingId,
          participantId: w.participantId,
          pinAuthProof,
          patch: { lobbyStatus: 'admitted' }
        })
      )
    );
    showToast(`Admitted ${waiting.length} waiting student(s).`, 'success');
  };

  // Teacher Local Recording (.webm export)
  const toggleRecording = () => {
    if (!isHost) return;
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const targetStream = new MediaStream();
      const videoSource =
        screenStreamRef.current?.getVideoTracks()[0] || localStreamRef.current?.getVideoTracks()[0];
      if (videoSource) {
        targetStream.addTrack(videoSource);
      }

      const audioCtx = new AudioContext();
      recordAudioCtxRef.current = audioCtx;
      const dest = audioCtx.createMediaStreamDestination();

      const localAudio = localStreamRef.current?.getAudioTracks()[0];
      if (localAudio) {
        audioCtx.createMediaStreamSource(new MediaStream([localAudio])).connect(dest);
      }
      remoteTiles.forEach((tile) => {
        if (tile.audioTrack) {
          audioCtx.createMediaStreamSource(new MediaStream([tile.audioTrack])).connect(dest);
        }
      });
      dest.stream.getAudioTracks().forEach((t) => targetStream.addTrack(t));

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(targetStream, { mimeType });
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `attendmark_${meeting.className.replace(/\s+/g, '_')}_${Date.now()}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        void recordAudioCtxRef.current?.close().catch(() => {});
        showToast('Class recording exported (.webm)!', 'success');
      };

      recorder.start(1000);
      recorderRef.current = recorder;
      setIsRecording(true);
      showToast('Recording started (local .webm export).', 'info');
    } catch {
      showToast('Local recording requires microphone/video permission in this browser.', 'error');
    }
  };

  // Filtered participant lists
  const waitingStudents = useMemo(
    () => participants.filter((p) => p.lobbyStatus === 'waiting'),
    [participants]
  );

  const admittedParticipants = useMemo(() => {
    const q = peopleSearch.toLowerCase().trim();
    return participants
      .filter((p) => p.lobbyStatus === 'admitted')
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.participantId.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.handRaisedAt && b.handRaisedAt) return a.handRaisedAt - b.handRaisedAt;
        if (a.handRaisedAt) return -1;
        if (b.handRaisedAt) return 1;
        if (a.role === 'teacher') return -1;
        if (b.role === 'teacher') return 1;
        return a.name.localeCompare(b.name);
      });
  }, [participants, peopleSearch]);

  const spotlightScreenTile = useMemo(() => {
    if (screenSharing && screenStream) {
      return {
        name: `${participantName} (Your Screen)`,
        track: screenStream.getVideoTracks()[0]
      };
    }
    const remoteScreen = remoteTiles.find((t) => t.screenTrack);
    if (remoteScreen?.screenTrack) {
      return {
        name: `${remoteScreen.name} (Screen Share)`,
        track: remoteScreen.screenTrack
      };
    }
    return null;
  }, [screenSharing, screenStream, participantName, remoteTiles]);

  // Student personal 75% progress
  const myAttendancePct = useMemo(() => {
    const total = Math.max(60, elapsedSec);
    const mine = myParticipantRecord?.accumulatedSeconds || accumulatedSecondsRef.current;
    return Math.min(100, Math.round((mine / total) * 100));
  }, [elapsedSec, myParticipantRecord?.accumulatedSeconds]);

  // Pre-Join / Waiting / Blocked states
  if (phase === 'prejoin') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-6 space-y-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-indigo-400">{meeting.className}</p>
              <h2 className="text-xl font-bold mt-0.5">{meeting.title}</h2>
              <p className="text-xs text-slate-400 mt-1">
                Host: {meeting.hostName} · ID: <span className="font-mono">{participantId}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExitRoom()}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <VideoTile
            name={participantName}
            subtitle={participantId}
            videoTrack={!camOff ? localStream?.getVideoTracks()[0] : undefined}
            isLocal
            isMuted={micMuted}
          />

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => void toggleMic()}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition ${
                  micMuted
                    ? 'bg-rose-600/20 border-rose-500/40 text-rose-200'
                    : 'bg-slate-800 border-slate-700 text-white'
                }`}
              >
                {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{micMuted ? 'Mic Muted' : 'Mic On'}</span>
              </button>
              <button
                type="button"
                onClick={() => void toggleCam()}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition ${
                  camOff
                    ? 'bg-rose-600/20 border-rose-500/40 text-rose-200'
                    : 'bg-slate-800 border-slate-700 text-white'
                }`}
              >
                {camOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                <span>{camOff ? 'Camera Off' : 'Camera On'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleStudentJoinClick()}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg transition whitespace-nowrap"
            >
              {meeting.waitingRoomEnabled ? 'Enter Waiting Room' : 'Join Live Class'}
            </button>
          </div>

          <p className="text-[11px] text-slate-400">
            Attendance Rule: Attend at least{' '}
            <span className="font-mono font-bold text-emerald-400">
              {meeting.minAttendancePct}%
            </span>{' '}
            of this live session to be marked Present automatically.
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'waiting') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-7 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
            <Clock className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold">Waiting Room</h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            You are in the lobby for <span className="font-semibold text-white">{meeting.title}</span>.
            Please wait while {meeting.hostName} admits you into the classroom.
          </p>
          <button
            type="button"
            onClick={() => onExitRoom()}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-xl text-slate-200"
          >
            Leave Lobby
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'blocked') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-7 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-600/20 border border-rose-500/30 flex items-center justify-center text-rose-300">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold">Session Ended</h2>
          <p className="text-xs text-slate-300 leading-relaxed">{blockReason}</p>
          <button
            type="button"
            onClick={() => onExitRoom()}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-xs font-bold rounded-xl text-white"
          >
            Return to Student Portal
          </button>
        </div>
      </div>
    );
  }

  // Connected Classroom View
  const pagedRemoteTiles = remoteTiles.slice(
    clampedPage === 0 ? 0 : clampedPage * pageSize - 1,
    clampedPage === 0 ? pageSize - 1 : clampedPage * pageSize + pageSize - 1
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      {/* Top Studio Header */}
      <header className="px-4 py-2.5 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center space-x-3 min-w-0">
          <span className="inline-flex items-center space-x-1.5 text-xs font-bold text-rose-400 shrink-0">
            <Radio className="w-3.5 h-3.5" />
            <span>LIVE</span>
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{meeting.title}</h2>
            <p className="text-[11px] text-slate-400 flex items-center space-x-1.5 truncate">
              <span>{meeting.className}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{formatDurationClock(elapsedSec)}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {admittedParticipants.length} in room
              </span>
              <span>·</span>
              <span className="text-emerald-400 font-bold inline-flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>UltraCast™ Infinity</span>
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          {!isHost && (
            <div className="hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs">
              <span className="text-slate-400">Attendance</span>
              <span
                className={`font-mono font-bold tabular-nums ${
                  myAttendancePct >= meeting.minAttendancePct ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {myAttendancePct}%
              </span>
              <span className="text-[11px] text-slate-400">
                / {meeting.minAttendancePct}% req
              </span>
            </div>
          )}

          {isHost && waitingStudents.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSideOpen(true);
                setSideTab('people');
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold whitespace-nowrap"
            >
              {waitingStudents.length} Waiting
            </button>
          )}

          <button
            type="button"
            onClick={() => setSideOpen((v) => !v)}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            title={sideOpen ? 'Hide Classroom Side Panel' : 'Open Classroom Side Panel'}
          >
            {sideOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Stage + Side-Deck */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Stage Canvas */}
        <div className="flex-1 flex flex-col p-3 sm:p-4 min-w-0 overflow-y-auto relative">
          {/* Floating Emoji Reactions Layer */}
          <div className="pointer-events-none fixed inset-x-0 bottom-24 h-48 overflow-hidden z-20">
            {reactions.map((rx) => (
              <div
                key={rx.id}
                style={{ left: `${rx.leftPct}%` }}
                className="absolute bottom-0 flex flex-col items-center animate-bounce transition-opacity duration-700"
              >
                <span className="text-2xl drop-shadow-md">{rx.emoji}</span>
                <span className="text-[10px] font-semibold bg-black/70 text-white px-1.5 py-0.5 rounded">
                  {rx.senderName}
                </span>
              </div>
            ))}
          </div>

          {transportMode === 'jitsi' ? (
            <div className="flex-1 min-h-[420px] w-full h-full rounded-2xl overflow-hidden bg-black relative shadow-lg flex flex-col">
              <div ref={jitsiContainerRef} className="flex-1 w-full h-full" />
            </div>
          ) : meeting.activeStageMode === 'whiteboard' ? (
            <div className="flex-1 min-h-[380px] flex flex-col gap-3">
              <div className="flex-1 min-h-0">
                <CollaborativeWhiteboard
                  strokes={whiteboardStrokes}
                  canDraw={isHost || meeting.allowWhiteboardDraw}
                  isHost={isHost}
                  allowStudentDraw={meeting.allowWhiteboardDraw}
                  authorId={participantId}
                  onToggleStudentDraw={(allow) =>
                    void updateMeetingHostSettings({
                      meetingId: meeting.meetingId,
                      pinAuthProof,
                      patch: { allowWhiteboardDraw: allow }
                    })
                  }
                  onCommitStrokes={(next) =>
                    void saveWhiteboardStrokes({
                      meetingId: meeting.meetingId,
                      strokes: next,
                      pinAuthProof: isHost ? pinAuthProof : undefined
                    })
                  }
                />
              </div>
            </div>
          ) : spotlightScreenTile ? (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              <div className="flex-1 min-h-[280px]">
                <VideoTile
                  name={spotlightScreenTile.name}
                  videoTrack={spotlightScreenTile.track}
                  isScreen
                  isMuted={false}
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 shrink-0">
                <VideoTile
                  name={`${participantName} (You)`}
                  subtitle={isHost ? 'Host' : participantId}
                  videoTrack={!camOff ? localStream?.getVideoTracks()[0] : undefined}
                  isLocal
                  isMuted={micMuted}
                />
                {remoteTiles.slice(0, 5).map((t) => (
                  <VideoTile
                    key={t.identity}
                    name={t.name}
                    subtitle={t.role === 'teacher' ? 'Host' : t.identity}
                    videoTrack={t.videoTrack}
                    audioTrack={t.audioTrack}
                    isMuted={t.micMuted}
                    isSpeaking={t.isSpeaking || activeSpeakers.has(t.identity)}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between gap-3">
              <div
                className={`grid gap-3 flex-1 auto-rows-fr ${
                  remoteTiles.length === 0
                    ? 'grid-cols-1 max-w-3xl mx-auto w-full'
                    : remoteTiles.length <= 3
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {clampedPage === 0 && (
                  <VideoTile
                    name={`${participantName} (You)`}
                    subtitle={isHost ? 'Teacher Host' : participantId}
                    videoTrack={!camOff ? localStream?.getVideoTracks()[0] : undefined}
                    isLocal
                    isMuted={micMuted}
                    handRaised={!isHost && Boolean(myParticipantRecord?.handRaisedAt)}
                    isSpeaking={activeSpeakers.has(participantId)}
                  />
                )}
                {pagedRemoteTiles.map((tile) => {
                  const pInfo = participants.find((p) => p.participantId === tile.identity);
                  return (
                    <VideoTile
                      key={tile.identity}
                      name={tile.name}
                      subtitle={tile.role === 'teacher' ? 'Teacher Host' : tile.identity}
                      videoTrack={tile.videoTrack}
                      audioTrack={tile.audioTrack}
                      isMuted={tile.micMuted ?? pInfo?.micMuted}
                      handRaised={Boolean(pInfo?.handRaisedAt)}
                      isSpeaking={tile.isSpeaking || activeSpeakers.has(tile.identity)}
                    />
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-center space-x-3 pt-1">
                  <button
                    type="button"
                    disabled={clampedPage === 0}
                    onClick={() => setGalleryPage((p) => Math.max(0, p - 1))}
                    className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-mono tabular-nums text-slate-300">
                    Page {clampedPage + 1} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedPage >= totalPages - 1}
                    onClick={() => setGalleryPage((p) => Math.min(totalPages - 1, p + 1))}
                    className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Classroom Side-Deck */}
        {sideOpen && (
          <aside className="w-full sm:w-88 lg:w-96 bg-slate-900 border-l border-slate-800 flex flex-col shrink-0 absolute sm:static inset-0 z-30">
            {/* Side Tabs */}
            <div className="p-2 border-b border-slate-800 grid grid-cols-4 gap-1">
              {[
                { id: 'people' as const, label: 'People', icon: <Users className="w-3.5 h-3.5" /> },
                { id: 'chat' as const, label: 'Chat', icon: <MessageSquare className="w-3.5 h-3.5" /> },
                { id: 'polls' as const, label: 'Polls', icon: <BarChart2 className="w-3.5 h-3.5" /> },
                { id: 'attendance' as const, label: '75%', icon: <CheckCircle2 className="w-3.5 h-3.5" /> }
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSideTab(t.id)}
                  className={`py-2 px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1 transition whitespace-nowrap ${
                    sideTab === t.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {/* 1. PEOPLE & MODERATION */}
            {sideTab === 'people' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {isHost && (
                  <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700 space-y-2">
                    <p className="text-[11px] font-bold text-slate-300">Host Moderation</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleMuteAll()}
                        className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-950 border border-slate-700 text-[11px] font-semibold flex items-center justify-center space-x-1"
                      >
                        <MicOff className="w-3.5 h-3.5 text-rose-400" />
                        <span>Mute All</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updateMeetingHostSettings({
                            meetingId: meeting.meetingId,
                            pinAuthProof,
                            patch: { locked: !meeting.locked }
                          })
                        }
                        className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center space-x-1 ${
                          meeting.locked
                            ? 'bg-rose-600/20 border-rose-500/40 text-rose-200'
                            : 'bg-slate-900 border-slate-700 text-slate-200'
                        }`}
                      >
                        {meeting.locked ? (
                          <Lock className="w-3.5 h-3.5" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                        <span>{meeting.locked ? 'Locked' : 'Lock Room'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {isHost && waitingStudents.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">
                        Waiting Room ({waitingStudents.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleAdmitAll()}
                        className="text-[11px] font-bold text-emerald-300 hover:underline"
                      >
                        Admit All
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {waitingStudents.map((w) => (
                        <div
                          key={w.participantId}
                          className="flex items-center justify-between bg-slate-900/90 px-2.5 py-2 rounded-lg text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{w.name}</p>
                            <p className="text-[10px] font-mono text-slate-400">{w.participantId}</p>
                          </div>
                          <div className="flex items-center space-x-1">
                            <button
                              type="button"
                              onClick={() =>
                                void hostModerateParticipant({
                                  meetingId: meeting.meetingId,
                                  participantId: w.participantId,
                                  pinAuthProof,
                                  patch: { lobbyStatus: 'admitted' }
                                })
                              }
                              className="p-1.5 rounded bg-emerald-600 text-white"
                              title="Admit"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void hostModerateParticipant({
                                  meetingId: meeting.meetingId,
                                  participantId: w.participantId,
                                  pinAuthProof,
                                  patch: { lobbyStatus: 'denied' }
                                })
                              }
                              className="p-1.5 rounded bg-rose-600 text-white"
                              title="Deny"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={peopleSearch}
                    onChange={(e) => setPeopleSearch(e.target.value)}
                    placeholder="Search participants..."
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  {admittedParticipants.map((p) => (
                    <div
                      key={p.participantId}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-800/50 border border-slate-800 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <span className="font-semibold text-white truncate">{p.name}</span>
                          {p.handRaisedAt > 0 && (
                            <Hand className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                        </div>
                        <p className="text-[10px] font-mono text-slate-400">
                          {p.role === 'teacher' ? 'Host' : p.participantId}
                        </p>
                      </div>

                      <div className="flex items-center space-x-1 shrink-0">
                        {p.micMuted ? (
                          <MicOff className="w-3.5 h-3.5 text-rose-400" />
                        ) : (
                          <Mic className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        {isHost && p.role === 'student' && (
                          <>
                            {p.handRaisedAt > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  void hostModerateParticipant({
                                    meetingId: meeting.meetingId,
                                    participantId: p.participantId,
                                    pinAuthProof,
                                    patch: { handRaisedAt: 0 }
                                  });
                                  if (meeting.lectureMode) {
                                    void sendServerModeration({
                                      meetingId: meeting.meetingId,
                                      workspaceCode: meeting.workspaceCode,
                                      pinAuthProof,
                                      action: 'set-speak-permission',
                                      targetIdentity: p.participantId,
                                      canPublish: true
                                    });
                                  }
                                }}
                                className="p-1 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                                title="Acknowledge / Lower Hand"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleKickParticipant(p.participantId)}
                              className="p-1 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"
                              title="Remove from Meeting"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 2. LIVE CHAT & REACTIONS */}
            {sideTab === 'chat' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-8">
                      No messages yet. Say hello to start class discussion!
                    </p>
                  ) : (
                    chatMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`p-2.5 rounded-xl text-xs space-y-1 ${
                          msg.senderId === participantId
                            ? 'bg-indigo-600/25 border border-indigo-500/30 ml-4'
                            : 'bg-slate-800/80 border border-slate-700/70 mr-4'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-bold text-indigo-300">
                            {msg.senderName}
                            {msg.senderRole === 'teacher' ? ' · Host' : ''}
                          </span>
                          <span className="text-slate-400 font-mono">
                            {new Date(msg.createdAtMs).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </span>
                        </div>
                        <p className="text-slate-100 whitespace-pre-wrap break-words">{msg.text}</p>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatInput.trim()) return;
                    const txt = chatInput;
                    setChatInput('');
                    void sendChatMessage({
                      meetingId: meeting.meetingId,
                      senderId: participantId,
                      senderName: participantName,
                      senderRole: role,
                      text: txt
                    });
                  }}
                  className="p-3 border-t border-slate-800 flex space-x-2"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Type a message..."
                    className="flex-1 px-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="p-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}

            {/* 3. POLLS & Q&A */}
            {sideTab === 'polls' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-200">Live Polls</h4>
                    {isHost && (
                      <button
                        type="button"
                        onClick={() => setShowPollForm((v) => !v)}
                        className="text-[11px] font-bold text-indigo-400 hover:underline flex items-center space-x-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{showPollForm ? 'Cancel' : 'New Poll'}</span>
                      </button>
                    )}
                  </div>

                  {isHost && showPollForm && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const opts = pollOptionsInput
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean);
                        if (!pollQuestion.trim() || opts.length < 2) {
                          showToast('Enter a question and at least 2 options.', 'error');
                          return;
                        }
                        void createMeetingPoll({
                          meetingId: meeting.meetingId,
                          pinAuthProof,
                          question: pollQuestion,
                          options: opts
                        });
                        setPollQuestion('');
                        setPollOptionsInput('Yes\nNo');
                        setShowPollForm(false);
                      }}
                      className="p-3 rounded-xl bg-slate-800 border border-slate-700 space-y-2"
                    >
                      <input
                        type="text"
                        required
                        value={pollQuestion}
                        onChange={(e) => setPollQuestion(e.target.value)}
                        placeholder="Poll question..."
                        className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                      />
                      <textarea
                        rows={3}
                        value={pollOptionsInput}
                        onChange={(e) => setPollOptionsInput(e.target.value)}
                        placeholder="One option per line..."
                        className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg"
                      >
                        Launch Poll
                      </button>
                    </form>
                  )}

                  {polls.map((poll) => {
                    const votes = Object.values(poll.votedBy || {});
                    const totalVotes = votes.length;
                    const myVote = poll.votedBy?.[participantId];
                    return (
                      <div
                        key={poll.id}
                        className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-bold text-white">{poll.question}</p>
                          {isHost && poll.isOpen && (
                            <button
                              type="button"
                              onClick={() =>
                                void closeMeetingPoll({
                                  meetingId: meeting.meetingId,
                                  pollId: poll.id,
                                  pinAuthProof
                                })
                              }
                              className="text-[10px] font-semibold text-rose-300 hover:underline shrink-0"
                            >
                              Close
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          {poll.options.map((opt, idx) => {
                            const count = votes.filter((v) => v === idx).length;
                            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                            const chosen = myVote === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={!poll.isOpen}
                                onClick={() =>
                                  void voteMeetingPoll({
                                    meetingId: meeting.meetingId,
                                    pollId: poll.id,
                                    voterId: participantId,
                                    optionIndex: idx
                                  })
                                }
                                className={`w-full text-left p-2 rounded-lg border text-xs relative overflow-hidden transition ${
                                  chosen
                                    ? 'border-indigo-400 bg-indigo-600/20'
                                    : 'border-slate-700 bg-slate-900/70 hover:border-slate-600'
                                }`}
                              >
                                <div
                                  className="absolute inset-y-0 left-0 bg-indigo-500/20 pointer-events-none"
                                  style={{ width: `${pct}%` }}
                                />
                                <div className="relative flex items-center justify-between gap-2">
                                  <span>{opt}</span>
                                  <span className="font-mono tabular-nums text-[11px] text-slate-300">
                                    {pct}% ({count})
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Q&A Section */}
                <div className="pt-3 border-t border-slate-800 space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-200">Classroom Q&amp;A</h4>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!questionInput.trim()) return;
                      const txt = questionInput;
                      setQuestionInput('');
                      void submitMeetingQuestion({
                        meetingId: meeting.meetingId,
                        authorId: participantId,
                        authorName: participantName,
                        text: txt
                      });
                    }}
                    className="flex space-x-2"
                  >
                    <input
                      type="text"
                      value={questionInput}
                      onChange={(e) => setQuestionInput(e.target.value)}
                      placeholder="Ask a question..."
                      className="flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-indigo-600 text-white text-xs font-bold rounded-lg"
                    >
                      Ask
                    </button>
                  </form>

                  <div className="space-y-2">
                    {[...questions]
                      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
                      .map((q) => (
                        <div
                          key={q.id}
                          className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                            q.pinned
                              ? 'bg-indigo-600/20 border-indigo-500/40'
                              : 'bg-slate-800/70 border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span className="font-semibold text-slate-200">{q.authorName}</span>
                            {q.answered && (
                              <span className="text-emerald-400 font-bold">Answered</span>
                            )}
                          </div>
                          <p className="text-slate-100">{q.text}</p>
                          {isHost && (
                            <div className="flex items-center space-x-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMeetingQuestionHost({
                                    meetingId: meeting.meetingId,
                                    questionId: q.id,
                                    pinAuthProof,
                                    answered: !q.answered
                                  })
                                }
                                className="text-[11px] font-semibold text-emerald-300 hover:underline"
                              >
                                {q.answered ? 'Reopen' : 'Mark Answered'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMeetingQuestionHost({
                                    meetingId: meeting.meetingId,
                                    questionId: q.id,
                                    pinAuthProof,
                                    pinned: !q.pinned
                                  })
                                }
                                className="text-[11px] font-semibold text-indigo-300 hover:underline flex items-center space-x-0.5"
                              >
                                <Pin className="w-3 h-3" />
                                <span>{q.pinned ? 'Unpin' : 'Pin'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {/* 4. LIVE 75% ATTENDANCE TRACKER */}
            {sideTab === 'attendance' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 space-y-1">
                  <p className="text-xs font-bold text-white">
                    Auto-Attendance Threshold: {meeting.minAttendancePct}%
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Students active for at least {meeting.minAttendancePct}% of class duration are
                    marked Present automatically when you end the session.
                  </p>
                </div>

                {isHost ? (
                  <div className="space-y-1.5">
                    {enrolledStudents.map((stu) => {
                      const code = stu.uniqueCode.trim().toUpperCase();
                      const rec = participants.find((p) => p.participantId === code);
                      const accSec = rec?.accumulatedSeconds || 0;
                      const totalSec = Math.max(60, elapsedSec);
                      const pct = Math.min(100, Math.round((accSec / totalSec) * 100));
                      const qualifies = pct >= meeting.minAttendancePct;
                      return (
                        <div
                          key={stu.id}
                          className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-800 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-white truncate">
                              {stu.rollNo} · {stu.name}
                            </span>
                            <span
                              className={`font-mono font-bold tabular-nums shrink-0 ${
                                qualifies
                                  ? 'text-emerald-400'
                                  : accSec > 0
                                    ? 'text-amber-400'
                                    : 'text-slate-400'
                              }`}
                            >
                              {pct}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                qualifies ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300 font-semibold">Your Active Time</span>
                      <span className="font-mono font-bold tabular-nums text-white">
                        {formatDurationClock(
                          myParticipantRecord?.accumulatedSeconds || accumulatedSecondsRef.current
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300 font-semibold">Current Attendance Rate</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          myAttendancePct >= meeting.minAttendancePct
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {myAttendancePct}% ({myAttendancePct >= meeting.minAttendancePct ? 'Qualified' : 'In Progress'})
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Studio Control Bar */}
      <footer className="px-3 sm:px-6 py-3 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center space-x-1.5">
          {REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => void handleSendReaction(emoji)}
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-base flex items-center justify-center transition"
              title={`Send ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void toggleMic()}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition whitespace-nowrap ${
              micMuted
                ? 'bg-rose-600/25 border border-rose-500/40 text-rose-200'
                : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white'
            }`}
          >
            {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span className="hidden sm:inline">{micMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleCam()}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition whitespace-nowrap ${
              camOff
                ? 'bg-rose-600/25 border border-rose-500/40 text-rose-200'
                : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white'
            }`}
          >
            {camOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
            <span className="hidden sm:inline">{camOff ? 'Start Video' : 'Stop Video'}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleScreenShare()}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition whitespace-nowrap ${
              screenSharing
                ? 'bg-indigo-600 border-indigo-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-white'
            }`}
          >
            <MonitorUp className="w-4 h-4" />
            <span className="hidden sm:inline">{screenSharing ? 'Stop Share' : 'Share Screen'}</span>
          </button>

          {isHost && (
            <button
              type="button"
              onClick={() =>
                void updateMeetingHostSettings({
                  meetingId: meeting.meetingId,
                  pinAuthProof,
                  patch: {
                    activeStageMode: meeting.activeStageMode === 'whiteboard' ? 'grid' : 'whiteboard'
                  }
                })
              }
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition whitespace-nowrap ${
                meeting.activeStageMode === 'whiteboard'
                  ? 'bg-indigo-600 border-indigo-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-white'
              }`}
            >
              <PenTool className="w-4 h-4" />
              <span className="hidden sm:inline">
                {meeting.activeStageMode === 'whiteboard' ? 'Show Cameras' : 'Whiteboard'}
              </span>
            </button>
          )}

          {!isHost && (
            <button
              type="button"
              onClick={() => void toggleHandRaise()}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition whitespace-nowrap ${
                myParticipantRecord?.handRaisedAt
                  ? 'bg-amber-500 border-amber-400 text-slate-950'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-white'
              }`}
            >
              <Hand className="w-4 h-4" />
              <span className="hidden sm:inline">
                {myParticipantRecord?.handRaisedAt ? 'Lower Hand' : 'Raise Hand'}
              </span>
            </button>
          )}

          {isHost && (
            <button
              type="button"
              onClick={toggleRecording}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition whitespace-nowrap ${
                isRecording
                  ? 'bg-rose-600 border-rose-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-white'
              }`}
            >
              <CircleDot className="w-4 h-4" />
              <span className="hidden sm:inline">{isRecording ? 'Stop Rec' : 'Record'}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            if (isRecording && recorderRef.current) {
              recorderRef.current.stop();
              setIsRecording(false);
            }
            if (isHost) {
              onExitRoom({ endedAt: Date.now(), participants: participantsRef.current });
            } else {
              onExitRoom();
            }
          }}
          className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl flex items-center space-x-1.5 transition whitespace-nowrap"
        >
          <PhoneOff className="w-4 h-4" />
          <span>{isHost ? 'End Class & Sync 75% Attendance' : 'Leave Class'}</span>
        </button>
      </footer>
    </div>
  );
};
