import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import {
  BarChart3,
  Check,
  ChevronRight,
  FlipHorizontal,
  Hand,
  HelpCircle,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  PanelRightOpen,
  PenTool,
  PhoneOff,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Users,
  Video,
  VideoOff,
  X
} from 'lucide-react';
import {
  CAMERA_BACKGROUND_PRESETS,
  CameraBackgroundId,
  CameraEffectController,
  CameraMirrorMode,
  createCameraEffectProcessor
} from '../../utils/cameraEffects';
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
}

type MediaStatus = 'requesting' | 'ready' | 'audio-only' | 'video-only' | 'denied' | 'unavailable';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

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
  const [sidePanelOpen, setSidePanelOpen] = useState<boolean>(true);
  const [chatInput, setChatInput] = useState('');
  const [qaInput, setQaInput] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Yes\nNo');

  const [micMuted, setMicMuted] = useState(
    role === 'student' ? initialMeeting.lectureMode : false
  );
  const [camOff, setCamOff] = useState(false);
  const [handRaised, setHandRaised] = useState(false);

  const [rawStream, setRawStream] = useState<MediaStream | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mediaStatus, setMediaStatus] = useState<MediaStatus>('requesting');
  const [mediaErrorMsg, setMediaErrorMsg] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [mirrorMode, setMirrorMode] = useState<CameraMirrorMode>('self');
  const [cameraBg, setCameraBg] = useState<CameraBackgroundId>('none');
  const [showCameraEffects, setShowCameraEffects] = useState(false);

  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const rawStreamRef = useRef<MediaStream | null>(null);
  const effectCtrlRef = useRef<CameraEffectController | null>(null);
  const processedForRawRef = useRef<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const micMutedRef = useRef(micMuted);
  micMutedRef.current = micMuted;
  const camOffRef = useRef(camOff);
  camOffRef.current = camOff;

  const whiteboardContainerRef = useRef<HTMLDivElement | null>(null);
  const konvaStageRef = useRef<Konva.Stage | null>(null);
  const konvaLayerRef = useRef<Konva.Layer | null>(null);
  const [wbColor, setWbColor] = useState('#1e293b');
  const [wbTool, setWbTool] = useState<'pen' | 'eraser'>('pen');
  const strokesRef = useRef<WhiteboardStroke[]>(strokes);
  strokesRef.current = strokes;

  const myParticipant = useMemo(
    () => participants.find((p) => p.participantId === participantId),
    [participants, participantId]
  );

  const myLobbyStatus: LobbyStatus =
    role === 'teacher'
      ? 'admitted'
      : myParticipant?.lobbyStatus ||
        (meeting.waitingRoomEnabled ? 'waiting' : 'admitted');

  const isAdmitted = myLobbyStatus === 'admitted';
  const canDrawOnBoard = role === 'teacher' || meeting.allowWhiteboardDraw;

  // Attach newly granted tracks to all active peer connections & renegotiate
  const syncStreamWithPeers = useCallback(
    async (stream: MediaStream) => {
      for (const [remoteId, pc] of peersRef.current.entries()) {
        if (pc.signalingState === 'closed') continue;
        let tracksAdded = false;
        const senders = pc.getSenders();
        for (const track of stream.getTracks()) {
          const matchingSender = senders.find((s) => s.track && s.track.kind === track.kind);
          if (matchingSender) {
            await matchingSender.replaceTrack(track).catch(() => {});
          } else {
            pc.addTrack(track, stream);
            tracksAdded = true;
          }
        }
        if (tracksAdded && pc.signalingState === 'stable') {
          try {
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
          }
        }
      }
    },
    [meeting.meetingId, participantId]
  );

  // Request camera and microphone permissions with graceful audio-only / video-only fallback
  const requestMediaPermissions = useCallback(
    async (opts?: { wantAudio?: boolean; wantVideo?: boolean; userInitiated?: boolean }) => {
      const wantAudio = opts?.wantAudio ?? true;
      const wantVideo = opts?.wantVideo ?? true;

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
          audio: wantAudio
            ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            : false,
          video: wantVideo ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false
        });
        status = wantAudio && wantVideo ? 'ready' : wantAudio ? 'audio-only' : 'video-only';
      } catch (err) {
        lastErr = err;
        // Fallback to audio-only if video device is missing/busy
        if (wantAudio && wantVideo) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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
                video: { facingMode: 'user' }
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
      localStreamRef.current = stream;
      setRawStream(stream);
      setLocalStream(stream);
      setMediaStatus(status);
      setMediaErrorMsg('');

      await syncStreamWithPeers(stream);
      if (opts?.userInitiated) {
        showToast('Camera & microphone connected!', 'success');
      }
      return stream;
    },
    [meeting.meetingId, participantId, showToast, syncStreamWithPeers]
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

    return () => {
      active = false;
      if (effectCtrlRef.current) {
        effectCtrlRef.current.dispose();
        effectCtrlRef.current = null;
        processedForRawRef.current = null;
      }
      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
        rawStreamRef.current = null;
      }
      localStreamRef.current = null;
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
    };
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply camera-only background & mirror effects without restarting hardware devices
  useEffect(() => {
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
        void syncStreamWithPeers(ctrl.stream);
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
        void syncStreamWithPeers(rawStream);
      }
    }
  }, [rawStream, cameraBg, mirrorMode, camOff, syncStreamWithPeers]);

  // Re-attach local <video> stream whenever stream, camOff, or stage mode changes
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      void localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, camOff, meeting.activeStageMode]);

  // Register participant & subscribe to meeting state
  useEffect(() => {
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
    }).catch(() => {});

    const unsubMeeting = subscribeMeeting(initialMeeting.meetingId, (nextDoc) => {
      if (!nextDoc) return;
      setMeeting(nextDoc);
      if (role === 'student' && nextDoc.status === 'ended') {
        showToast('The teacher has ended this live class.', 'info');
        void onExitRoom();
      }
    });

    const unsubParticipants = subscribeParticipants(initialMeeting.meetingId, (rows) => {
      setParticipants(rows as unknown as ParticipantItem[]);
    });

    const unsubChat = subscribeMeetingChat(initialMeeting.meetingId, setChatMessages);
    const unsubPolls = subscribeMeetingPolls(initialMeeting.meetingId, setPolls);
    const unsubQa = subscribeMeetingQuestions(initialMeeting.meetingId, setQuestions);
    const unsubWb = subscribeWhiteboard(initialMeeting.meetingId, setStrokes);

    return () => {
      unsubMeeting();
      unsubParticipants();
      unsubChat();
      unsubPolls();
      unsubQa();
      unsubWb();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMeeting.meetingId]);

  // React to teacher mute-all counter or kick
  useEffect(() => {
    if (role !== 'student') return;
    if (meeting.kickedCodes.includes(participantId) || myLobbyStatus === 'kicked' || myLobbyStatus === 'denied') {
      showToast('You were removed from this live classroom.', 'error');
      void onExitRoom();
    }
  }, [role, meeting.kickedCodes, myLobbyStatus, participantId, onExitRoom, showToast]);

  const prevMuteCounterRef = useRef(initialMeeting.muteAllCounter);
  useEffect(() => {
    if (role === 'student' && meeting.muteAllCounter > prevMuteCounterRef.current) {
      prevMuteCounterRef.current = meeting.muteAllCounter;
      setMicMuted(true);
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
  const accSecondsRef = useRef(0);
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

  // WebRTC Peer Signaling
  useEffect(() => {
    if (!isAdmitted) return;

    const getOrCreatePeer = (remoteId: string, initiator: boolean) => {
      let pc = peersRef.current.get(remoteId);
      if (pc && pc.signalingState !== 'closed') return pc;

      pc = new RTCPeerConnection(ICE_CONFIG);
      peersRef.current.set(remoteId, pc);

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc?.addTrack(track, localStreamRef.current!);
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
        if (pc?.iceConnectionState === 'failed' || pc?.iceConnectionState === 'closed') {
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
          }
        })();
      }

      return pc;
    };

    const unsubSignals = subscribeWebRtcSignals(meeting.meetingId, participantId, async (sig) => {
      try {
        const pc = getOrCreatePeer(sig.fromId, false);
        if (sig.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.payload)));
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
          await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(sig.payload)));
        } else if (sig.type === 'ice') {
          await pc.addIceCandidate(new RTCIceCandidate(JSON.parse(sig.payload)));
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
        setRemoteStreams((prev) => {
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
  }, [isAdmitted, meeting.meetingId, participantId, participants]);

  // Konva Whiteboard setup & sync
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
      if (!canDrawOnBoard) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      isDrawing = true;
      activeStroke = {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: wbTool,
        color: wbTool === 'eraser' ? '#ffffff' : wbColor,
        strokeWidth: wbTool === 'eraser' ? 18 : 3,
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

    return () => {
      stage.destroy();
      konvaStageRef.current = null;
      konvaLayerRef.current = null;
    };
  }, [
    meeting.activeStageMode,
    meeting.meetingId,
    canDrawOnBoard,
    wbColor,
    wbTool,
    participantId,
    role,
    pinAuthProof
  ]);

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
    // If unmuting and we don't have an audio track yet, actively request mic permission on click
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
    // If turning camera on and we don't have a video track yet, actively request camera permission on click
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
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextCamOff;
    });
    void updateParticipantState(meeting.meetingId, participantId, { camOff: nextCamOff }).catch(
      () => {}
    );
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

  const handleLeaveOrEnd = async () => {
    if (role === 'teacher') {
      const summary = await buildMeetingAttendanceSummary({
        meeting: { ...meeting, endedAt: Date.now() },
        enrolledStudents
      }).catch(() => []);
      await onExitRoom(summary);
    } else {
      await onExitRoom();
    }
  };

  const waitingStudents = participants.filter((p) => p.lobbyStatus === 'waiting');
  const admittedParticipants = participants.filter((p) => p.lobbyStatus === 'admitted');
  const hasVideoTrack = Boolean(localStream && localStream.getVideoTracks().length > 0);
  const hasAudioTrack = Boolean(localStream && localStream.getAudioTracks().length > 0);

  if (!isAdmitted) {
    return (
      <div className="fixed inset-0 bg-slate-950 text-white z-50 flex items-center justify-center p-6">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-8 text-center space-y-5 shadow-2xl">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
            <ShieldCheck className="w-8 h-8 text-indigo-400 animate-pulse" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-extrabold">{meeting.title}</h2>
            <p className="text-xs text-slate-400">
              You are in the classroom waiting room. Please wait for your teacher ({meeting.hostName})
              to admit you.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onExitRoom()}
            className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-xs font-bold rounded-xl transition"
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
      <header className="h-14 px-4 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center space-x-3 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
            Live
          </span>
          <div className="truncate">
            <h2 className="text-sm font-bold truncate">{meeting.title}</h2>
            <p className="text-[11px] text-slate-400 truncate">
              {meeting.className} &middot; {admittedParticipants.length} in room
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {role === 'teacher' && (
            <>
              <button
                type="button"
                onClick={() =>
                  void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                    activeStageMode: meeting.activeStageMode === 'grid' ? 'whiteboard' : 'grid'
                  })
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${
                  meeting.activeStageMode === 'whiteboard'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                }`}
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
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center space-x-1.5"
              >
                {meeting.locked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span className="hidden sm:inline">{meeting.locked ? 'Locked' : 'Lock Room'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleLeaveOrEnd()}
            className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-extrabold flex items-center space-x-1.5"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            <span>{role === 'teacher' ? 'End Class' : 'Leave'}</span>
          </button>
        </div>
      </header>

      {/* Main Stage + Single Right-Side Panel (Chat, People, Polls, Q&A) */}
      <div className="flex-1 min-h-0 flex flex-row">
        {/* Stage */}
        <div className="flex-1 min-w-0 min-h-0 p-4 flex flex-col gap-3">
          {(mediaStatus === 'denied' || mediaStatus === 'unavailable' || mediaErrorMsg) && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center space-x-2 text-amber-200">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{mediaErrorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => void requestMediaPermissions({ wantAudio: true, wantVideo: true, userInitiated: true })}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0 transition"
              >
                Allow Camera &amp; Mic
              </button>
            </div>
          )}

          {meeting.activeStageMode === 'whiteboard' ? (
            <div className="flex-1 bg-white rounded-2xl overflow-hidden flex flex-col text-slate-900">
              <div className="px-4 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">
                  Interactive Classroom Whiteboard
                  {!canDrawOnBoard && ' (View Only)'}
                </span>
                {canDrawOnBoard && (
                  <div className="flex items-center space-x-2">
                    {['#1e293b', '#4f46e5', '#dc2626', '#16a34a'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setWbTool('pen');
                          setWbColor(c);
                        }}
                        className={`w-5 h-5 rounded-full border-2 ${
                          wbTool === 'pen' && wbColor === c
                            ? 'border-slate-900 scale-110'
                            : 'border-white'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => setWbTool('eraser')}
                      className={`px-2 py-1 rounded text-[11px] font-bold ${
                        wbTool === 'eraser' ? 'bg-slate-800 text-white' : 'bg-white text-slate-700'
                      }`}
                    >
                      Eraser
                    </button>
                    {role === 'teacher' && (
                      <button
                        type="button"
                        onClick={() => {
                          setStrokes([]);
                          void saveWhiteboardStrokes(meeting.meetingId, [], pinAuthProof);
                        }}
                        className="px-2 py-1 rounded text-[11px] font-bold bg-rose-100 text-rose-700 flex items-center space-x-1"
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
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 overflow-y-auto">
              {/* Self tile */}
              <div
                className={`relative rounded-2xl overflow-hidden min-h-[180px] flex items-center justify-center border transition-colors ${
                  cameraBg === 'translucent' && !camOff && hasVideoTrack
                    ? 'bg-white/10 backdrop-blur-md border-white/30 shadow-lg shadow-indigo-500/10'
                    : 'bg-slate-900 border-slate-800'
                }`}
              >
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover transition-transform ${
                    mirrorMode === 'self' ? 'scale-x-[-1]' : 'scale-x-100'
                  } ${cameraBg === 'translucent' ? 'opacity-90' : ''} ${
                    camOff || !hasVideoTrack ? 'hidden' : ''
                  }`}
                />
                {(camOff || !hasVideoTrack) && (
                  <div className="flex flex-col items-center space-y-2">
                    <div className="w-14 h-14 rounded-full bg-indigo-600/30 text-indigo-300 flex items-center justify-center font-extrabold text-xl">
                      {participantName.charAt(0).toUpperCase()}
                    </div>
                    {!hasVideoTrack && mediaStatus !== 'requesting' && (
                      <span className="text-[11px] text-slate-400">
                        {hasAudioTrack ? 'Audio Only' : 'Camera Off'}
                      </span>
                    )}
                  </div>
                )}
                {(cameraBg !== 'none' || mirrorMode !== 'self') && !camOff && hasVideoTrack && (
                  <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-slate-950/65 backdrop-blur-sm border border-white/15 text-[10px] font-semibold text-indigo-200 flex items-center space-x-1">
                    <Sparkles className="w-3 h-3 text-indigo-400" />
                    <span>
                      {CAMERA_BACKGROUND_PRESETS.find((b) => b.id === cameraBg)?.label || 'Original'}
                      {mirrorMode === 'all'
                        ? ' · Mirror All'
                        : mirrorMode === 'none'
                          ? ' · True View'
                          : ''}
                    </span>
                  </div>
                )}
                <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-semibold flex items-center space-x-1.5">
                  <span>
                    {participantName} (You{role === 'teacher' ? ' · Host' : ''})
                  </span>
                  {(micMuted || !hasAudioTrack) && <MicOff className="w-3.5 h-3.5 text-rose-400" />}
                </div>
              </div>

              {/* Other admitted participants */}
              {admittedParticipants
                .filter((p) => p.participantId !== participantId)
                .map((p) => (
                  <RemoteParticipantTile
                    key={p.participantId}
                    participant={p}
                    stream={remoteStreams[p.participantId]}
                  />
                ))}
            </div>
          )}

          {/* Bottom Media Controls */}
          <div className="relative flex flex-wrap items-center justify-center gap-2.5 py-1">
            {showCameraEffects && (
              <div className="absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 w-[min(94vw,26rem)] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-4 space-y-3.5 z-30">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-extrabold text-white flex items-center space-x-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Camera Mirror &amp; Backgrounds</span>
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      Applies strictly to your camera view (not the app)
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

            <button
              type="button"
              onClick={() => void toggleMic()}
              className={`p-3 rounded-2xl transition ${
                micMuted || !hasAudioTrack
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-white'
              }`}
              title={micMuted || !hasAudioTrack ? 'Unmute / Enable Mic' : 'Mute Mic'}
            >
              {micMuted || !hasAudioTrack ? (
                <MicOff className="w-5 h-5" />
              ) : (
                <Mic className="w-5 h-5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void toggleCam()}
              className={`p-3 rounded-2xl transition ${
                camOff || !hasVideoTrack
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-white'
              }`}
              title={camOff || !hasVideoTrack ? 'Turn Camera On' : 'Turn Camera Off'}
            >
              {camOff || !hasVideoTrack ? (
                <VideoOff className="w-5 h-5" />
              ) : (
                <Video className="w-5 h-5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowCameraEffects((v) => !v)}
              className={`px-3.5 py-3 rounded-2xl text-xs font-bold flex items-center space-x-1.5 transition ${
                showCameraEffects || cameraBg !== 'none' || mirrorMode !== 'self'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
              }`}
              title="Select Camera Mirror View & Camera Backgrounds"
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden sm:inline">Mirror &amp; Bg</span>
            </button>
            {role === 'student' && (
              <button
                type="button"
                onClick={toggleHand}
                className={`px-4 py-3 rounded-2xl text-xs font-bold flex items-center space-x-1.5 transition ${
                  handRaised
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 hover:bg-slate-700 text-white'
                }`}
              >
                <Hand className="w-4 h-4" />
                <span>{handRaised ? 'Lower Hand' : 'Raise Hand'}</span>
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
                className="px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-xs font-bold"
              >
                Mute All
              </button>
            )}
          </div>
        </div>

        {/* Single Right-Side Panel (Expanded Drawer or Collapsed Right Rail) for Chat, People, Polls & Q&A */}
        {sidePanelOpen ? (
          <aside className="w-72 sm:w-80 border-l border-slate-800 bg-slate-900 flex flex-col shrink-0">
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
                    onClick={() => handleSelectOrCollapseTab(tab.id)}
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
                className="px-2.5 border-l border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition flex items-center justify-center"
                title="Collapse Panel"
                aria-label="Collapse Chat, People, Polls and Q&A panel"
              >
                <ChevronRight className="w-4 h-4" />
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

            {/* People & Waiting Room */}
            {sidePanel === 'people' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                {role === 'teacher' && waitingStudents.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold text-amber-400 uppercase">
                      Waiting Room ({waitingStudents.length})
                    </p>
                    {waitingStudents.map((w) => (
                      <div
                        key={w.participantId}
                        className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold truncate">{w.name}</span>
                        <div className="flex items-center space-x-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void updateParticipantState(meeting.meetingId, w.participantId, {
                                lobbyStatus: 'admitted',
                                pinAuthProof
                              })
                            }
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
                            const nextKicked = Array.from(
                              new Set([...meeting.kickedCodes, p.participantId])
                            );
                            void updateMeetingControls(meeting.meetingId, pinAuthProof, {
                              kickedCodes: nextKicked
                            });
                            void updateParticipantState(meeting.meetingId, p.participantId, {
                              lobbyStatus: 'kicked',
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
          <aside className="w-12 border-l border-slate-800 bg-slate-900 flex flex-col items-center py-2.5 gap-2 shrink-0">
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
    </div>
  );
};

const RemoteParticipantTile: React.FC<{
  participant: ParticipantItem;
  stream?: MediaStream;
}> = ({ participant, stream }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
      void videoRef.current.play().catch(() => {});
    }
  }, [stream]);

  return (
    <div className="relative bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden min-h-[180px] flex items-center justify-center">
      {stream && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className={participant.camOff ? 'w-0 h-0 opacity-0 pointer-events-none absolute' : 'w-full h-full object-cover'}
        />
      )}
      {(!stream || participant.camOff) && (
        <div className="w-14 h-14 rounded-full bg-slate-800 text-slate-300 flex items-center justify-center font-extrabold text-xl">
          {(participant.name || 'U').charAt(0).toUpperCase()}
        </div>
      )}
      <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-semibold flex items-center space-x-1.5">
        <span>
          {participant.name}
          {participant.role === 'teacher' ? ' · Host' : ''}
        </span>
        {participant.micMuted && <MicOff className="w-3.5 h-3.5 text-rose-400" />}
      </div>
    </div>
  );
};
