import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { firestore, handleFirestoreError, OperationType } from '../firebase';
import {
  ActiveMeetingSummary,
  AttendanceStatus,
  AttendMarkDb,
  ClassRoom,
  LiveMeetingDoc,
  LobbyStatus,
  MeetingAttendanceSummaryRow,
  MeetingChatMessage,
  MeetingPoll,
  MeetingQuestion,
  Student,
  WhiteboardStroke
} from '../types/attendmark';
import { hashTeacherPin, normalizeWorkspaceCode } from './attendmarkHelpers';
import { getResolvedStudentPassDocId, resolveStudentPassDocIdForWorkspace } from './cloudSync';

export async function resolvePinAuthProof(email: string, rawOrHash: string): Promise<string> {
  const clean = (rawOrHash || '').trim();
  if (!clean) return '';
  if (/^[a-f0-9]{64}$/.test(clean)) return clean;
  return hashTeacherPin(email, clean);
}

export function generateMeetingId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `mtg_${suffix}`;
}

export async function fetchMeetingDoc(meetingId: string): Promise<LiveMeetingDoc | null> {
  const cleanId = meetingId.trim();
  if (!cleanId) return null;
  const path = `meetings/${cleanId}`;
  try {
    const snap = await getDoc(doc(firestore, 'meetings', cleanId));
    if (!snap.exists()) return null;
    return snap.data() as LiveMeetingDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

async function updateClassStudentPassesActiveMeeting(
  db: AttendMarkDb,
  classId: string,
  pinAuthProof: string,
  summary: ActiveMeetingSummary | null
): Promise<void> {
  const workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  const targets = db.students.filter((s) => s.classId === classId && s.uniqueCode);
  const passIds = await Promise.all(
    targets.map(async (stu) => {
      const baseCode = stu.uniqueCode.trim().toUpperCase();
      if (workspaceCode) {
        const slot = await resolveStudentPassDocIdForWorkspace(workspaceCode, baseCode, false);
        if (slot?.passDocId) return slot.passDocId;
      }
      return getResolvedStudentPassDocId(workspaceCode, baseCode);
    })
  );

  for (let i = 0; i < passIds.length; i += 400) {
    const chunk = passIds.slice(i, i + 400);
    const batch = writeBatch(firestore);
    chunk.forEach((passDocId) => {
      batch.update(doc(firestore, 'studentPasses', passDocId), {
        activeMeeting: summary,
        pinAuthProof,
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit().catch(() => {
      // Ignore if student pass has not yet been pushed to cloud
    });
  }
}

export async function startLiveMeeting(params: {
  db: AttendMarkDb;
  cls: ClassRoom;
  title: string;
  minAttendancePct: number;
  waitingRoomEnabled: boolean;
  lectureMode: boolean;
  allowWhiteboardDraw: boolean;
  rawPinOrProof: string;
}): Promise<{ meeting: LiveMeetingDoc; pinAuthProof: string }> {
  const workspaceCode = normalizeWorkspaceCode(params.db.profile.workspaceCode);
  if (!workspaceCode) {
    throw new Error('Sync your workspace to cloud before starting a live classroom.');
  }

  const pinAuthProof = await resolvePinAuthProof(params.db.profile.email, params.rawPinOrProof);
  const meetingId = generateMeetingId();
  const startedAt = Date.now();

  const meeting: LiveMeetingDoc = {
    meetingId,
    workspaceCode,
    classId: params.cls.id,
    className: `${params.cls.name}${params.cls.section ? ` (${params.cls.section})` : ''}`.slice(
      0,
      120
    ),
    title: params.title.trim().slice(0, 160) || `${params.cls.name} Live Class`,
    hostName: (params.db.profile.fullName || 'Teacher').trim().slice(0, 120),
    hostIdentity: 'HOST_TEACHER',
    status: 'live',
    startedAt,
    endedAt: 0,
    minAttendancePct: Math.min(100, Math.max(1, Math.round(params.minAttendancePct || 75))),
    waitingRoomEnabled: params.waitingRoomEnabled,
    lectureMode: params.lectureMode,
    locked: false,
    allowWhiteboardDraw: params.allowWhiteboardDraw,
    muteAllCounter: 0,
    kickedCodes: [],
    activeStageMode: 'grid'
  };

  const path = `meetings/${meetingId}`;
  try {
    await setDoc(doc(firestore, 'meetings', meetingId), {
      ...meeting,
      pinAuthProof,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  const summary: ActiveMeetingSummary = {
    meetingId,
    classId: params.cls.id,
    className: meeting.className,
    title: meeting.title,
    startedAt,
    waitingRoomEnabled: meeting.waitingRoomEnabled,
    lectureMode: meeting.lectureMode,
    status: 'live'
  };

  await updateClassStudentPassesActiveMeeting(params.db, params.cls.id, pinAuthProof, summary);
  return { meeting, pinAuthProof };
}

export async function endLiveMeeting(params: {
  db: AttendMarkDb;
  meeting: LiveMeetingDoc;
  pinAuthProof: string;
}): Promise<void> {
  const proof = await resolvePinAuthProof(params.db.profile.email, params.pinAuthProof);
  const path = `meetings/${params.meeting.meetingId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', params.meeting.meetingId), {
      status: 'ended',
      endedAt: Date.now(),
      pinAuthProof: proof,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  await updateClassStudentPassesActiveMeeting(params.db, params.meeting.classId, proof, null);
}

export async function updateMeetingControls(
  meetingId: string,
  pinAuthProof: string,
  patch: Partial<
    Pick<
      LiveMeetingDoc,
      | 'title'
      | 'waitingRoomEnabled'
      | 'lectureMode'
      | 'locked'
      | 'allowWhiteboardDraw'
      | 'muteAllCounter'
      | 'kickedCodes'
      | 'activeStageMode'
    >
  >
): Promise<void> {
  const path = `meetings/${meetingId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', meetingId), {
      ...patch,
      pinAuthProof,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeMeeting(
  meetingId: string,
  onUpdate: (meeting: LiveMeetingDoc | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(firestore, 'meetings', meetingId),
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as LiveMeetingDoc) : null);
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, `meetings/${meetingId}`);
    }
  );
}

export interface UpsertParticipantJoinResult {
  lobbyStatus: LobbyStatus;
  accumulatedSeconds: number;
  isRejoin: boolean;
  needsAskToJoin: boolean;
}

export async function upsertParticipantJoin(params: {
  meetingId: string;
  participantId: string;
  name: string;
  rollNo: string;
  role: 'teacher' | 'student';
  lobbyStatus: LobbyStatus;
  micMuted: boolean;
  camOff: boolean;
  pinAuthProof?: string;
}): Promise<UpsertParticipantJoinResult> {
  const now = Date.now();
  const docRef = doc(firestore, 'meetings', params.meetingId, 'participants', params.participantId);
  const path = `meetings/${params.meetingId}/participants/${params.participantId}`;

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as {
        lobbyStatus?: LobbyStatus;
        accumulatedSeconds?: number;
      };
      const prevStatus = existingData.lobbyStatus || 'left';
      const prevSeconds = Math.max(0, Number(existingData.accumulatedSeconds) || 0);

      if (params.role === 'teacher') {
        await updateDoc(docRef, {
          name: params.name.slice(0, 120) || 'Teacher',
          rollNo: (params.rollNo || '').slice(0, 32),
          lobbyStatus: 'admitted',
          micMuted: params.micMuted,
          camOff: params.camOff,
          handRaisedAt: 0,
          joinedAt: now,
          lastHeartbeatAt: now,
          leftAt: 0,
          ...(params.pinAuthProof !== undefined ? { pinAuthProof: params.pinAuthProof } : {}),
          updatedAt: serverTimestamp()
        });
        return {
          lobbyStatus: 'admitted',
          accumulatedSeconds: prevSeconds,
          isRejoin: true,
          needsAskToJoin: false
        };
      }

      // Student already has a record in this meeting: if already waiting, resume waiting;
      // otherwise prompt them to "Ask to Join Again" before transitioning to 'waiting'.
      if (prevStatus === 'waiting') {
        return {
          lobbyStatus: 'waiting',
          accumulatedSeconds: prevSeconds,
          isRejoin: true,
          needsAskToJoin: false
        };
      }

      return {
        lobbyStatus: prevStatus,
        accumulatedSeconds: prevSeconds,
        isRejoin: true,
        needsAskToJoin: true
      };
    }

    const payload: Record<string, unknown> = {
      participantId: params.participantId,
      name: params.name.slice(0, 120) || 'Participant',
      rollNo: (params.rollNo || '').slice(0, 32),
      role: params.role,
      lobbyStatus: params.lobbyStatus,
      micMuted: params.micMuted,
      camOff: params.camOff,
      handRaisedAt: 0,
      joinedAt: now,
      lastHeartbeatAt: now,
      leftAt: 0,
      accumulatedSeconds: 0,
      updatedAt: serverTimestamp()
    };
    if (params.role === 'teacher' && params.pinAuthProof !== undefined) {
      payload.pinAuthProof = params.pinAuthProof;
    }
    await setDoc(docRef, payload);
    return {
      lobbyStatus: params.lobbyStatus,
      accumulatedSeconds: 0,
      isRejoin: false,
      needsAskToJoin: false
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function requestParticipantRejoin(params: {
  meetingId: string;
  participantId: string;
  name: string;
  rollNo: string;
  micMuted: boolean;
  camOff: boolean;
}): Promise<void> {
  const now = Date.now();
  const path = `meetings/${params.meetingId}/participants/${params.participantId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', params.meetingId, 'participants', params.participantId), {
      name: params.name.slice(0, 120) || 'Participant',
      rollNo: (params.rollNo || '').slice(0, 32),
      lobbyStatus: 'waiting',
      micMuted: params.micMuted,
      camOff: params.camOff,
      handRaisedAt: 0,
      joinedAt: now,
      lastHeartbeatAt: now,
      leftAt: 0,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateParticipantState(
  meetingId: string,
  participantId: string,
  patch: {
    micMuted?: boolean;
    camOff?: boolean;
    handRaisedAt?: number;
    lastHeartbeatAt?: number;
    leftAt?: number;
    accumulatedSeconds?: number;
    lobbyStatus?: LobbyStatus;
    pinAuthProof?: string;
  }
): Promise<void> {
  const path = `meetings/${meetingId}/participants/${participantId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', meetingId, 'participants', participantId), {
      ...patch,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeParticipants(
  meetingId: string,
  onUpdate: (participants: Array<Record<string, unknown>>) => void
): Unsubscribe {
  const q = query(collection(firestore, 'meetings', meetingId, 'participants'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as Record<string, unknown>));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `meetings/${meetingId}/participants`);
    }
  );
}

export async function sendMeetingChat(params: {
  meetingId: string;
  senderId: string;
  senderName: string;
  senderRole: 'teacher' | 'student';
  text: string;
}): Promise<void> {
  const cleanText = params.text.trim().slice(0, 1000);
  if (!cleanText) return;
  const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `meetings/${params.meetingId}/chat/${id}`;
  try {
    await setDoc(doc(firestore, 'meetings', params.meetingId, 'chat', id), {
      id,
      senderId: params.senderId,
      senderName: params.senderName.slice(0, 120) || 'User',
      senderRole: params.senderRole,
      text: cleanText,
      createdAtMs: Date.now(),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeMeetingChat(
  meetingId: string,
  onUpdate: (messages: MeetingChatMessage[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'chat'),
    orderBy('createdAtMs', 'asc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as MeetingChatMessage));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `meetings/${meetingId}/chat`);
    }
  );
}

export async function createMeetingPoll(params: {
  meetingId: string;
  question: string;
  options: string[];
  pinAuthProof: string;
}): Promise<void> {
  const id = `poll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanOpts = params.options.map((o) => o.trim()).filter(Boolean).slice(0, 10);
  if (!params.question.trim() || cleanOpts.length < 2) return;
  const path = `meetings/${params.meetingId}/polls/${id}`;
  try {
    await setDoc(doc(firestore, 'meetings', params.meetingId, 'polls', id), {
      id,
      question: params.question.trim().slice(0, 240),
      options: cleanOpts,
      votedBy: {},
      isOpen: true,
      pinAuthProof: params.pinAuthProof,
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function voteMeetingPoll(
  meetingId: string,
  poll: MeetingPoll,
  voterId: string,
  optionIdx: number
): Promise<void> {
  const nextVoted = { ...poll.votedBy, [voterId]: optionIdx };
  const path = `meetings/${meetingId}/polls/${poll.id}`;
  try {
    await updateDoc(doc(firestore, 'meetings', meetingId, 'polls', poll.id), {
      votedBy: nextVoted,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleMeetingPollOpen(
  meetingId: string,
  pollId: string,
  isOpen: boolean,
  pinAuthProof: string
): Promise<void> {
  const path = `meetings/${meetingId}/polls/${pollId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', meetingId, 'polls', pollId), {
      isOpen,
      pinAuthProof,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeMeetingPolls(
  meetingId: string,
  onUpdate: (polls: MeetingPoll[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'polls'),
    orderBy('createdAtMs', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as MeetingPoll));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `meetings/${meetingId}/polls`);
    }
  );
}

export async function submitMeetingQuestion(params: {
  meetingId: string;
  authorId: string;
  authorName: string;
  text: string;
}): Promise<void> {
  const cleanText = params.text.trim().slice(0, 600);
  if (!cleanText) return;
  const id = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `meetings/${params.meetingId}/questions/${id}`;
  try {
    await setDoc(doc(firestore, 'meetings', params.meetingId, 'questions', id), {
      id,
      authorId: params.authorId,
      authorName: params.authorName.slice(0, 120) || 'Student',
      text: cleanText,
      answered: false,
      pinned: false,
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMeetingQuestion(
  meetingId: string,
  questionId: string,
  patch: { answered?: boolean; pinned?: boolean },
  pinAuthProof: string
): Promise<void> {
  const path = `meetings/${meetingId}/questions/${questionId}`;
  try {
    await updateDoc(doc(firestore, 'meetings', meetingId, 'questions', questionId), {
      ...patch,
      pinAuthProof,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeMeetingQuestions(
  meetingId: string,
  onUpdate: (questions: MeetingQuestion[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'questions'),
    orderBy('createdAtMs', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as MeetingQuestion));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `meetings/${meetingId}/questions`);
    }
  );
}

export async function saveWhiteboardStrokes(
  meetingId: string,
  strokes: WhiteboardStroke[],
  pinAuthProof?: string
): Promise<void> {
  const payload: Record<string, unknown> = {
    strokes: strokes.slice(-500),
    updatedAt: serverTimestamp()
  };
  if (pinAuthProof !== undefined) {
    payload.pinAuthProof = pinAuthProof;
  }
  const path = `meetings/${meetingId}/whiteboard/main_board`;
  try {
    await setDoc(doc(firestore, 'meetings', meetingId, 'whiteboard', 'main_board'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeWhiteboard(
  meetingId: string,
  onUpdate: (strokes: WhiteboardStroke[]) => void
): Unsubscribe {
  return onSnapshot(
    doc(firestore, 'meetings', meetingId, 'whiteboard', 'main_board'),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const data = snap.data();
      onUpdate(Array.isArray(data.strokes) ? (data.strokes as WhiteboardStroke[]) : []);
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, `meetings/${meetingId}/whiteboard/main_board`);
    }
  );
}

export async function sendWebRtcSignal(params: {
  meetingId: string;
  fromId: string;
  toId: string;
  type: 'offer' | 'answer' | 'ice';
  payload: string;
}): Promise<void> {
  const id = `sig_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `meetings/${params.meetingId}/signals/${id}`;
  try {
    await setDoc(doc(firestore, 'meetings', params.meetingId, 'signals', id), {
      fromId: params.fromId,
      toId: params.toId,
      type: params.type,
      payload: params.payload.slice(0, 25000),
      createdAt: serverTimestamp()
    });
  } catch {
    // Ignore transient signaling errors
  }
}

export function subscribeWebRtcSignals(
  meetingId: string,
  myParticipantId: string,
  onSignal: (signal: { id: string; fromId: string; toId: string; type: 'offer' | 'answer' | 'ice'; payload: string }) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'signals'),
    where('toId', '==', myParticipantId),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const data = change.doc.data() as {
          fromId: string;
          toId: string;
          type: 'offer' | 'answer' | 'ice';
          payload: string;
        };
        if (data.toId === myParticipantId) {
          onSignal({ id: change.doc.id, ...data });
          void deleteDoc(change.doc.ref).catch(() => {});
        }
      });
    },
    () => {
      // Ignore transient signaling listener error
    }
  );
}

export async function buildMeetingAttendanceSummary(params: {
  meeting: LiveMeetingDoc;
  enrolledStudents: Student[];
}): Promise<MeetingAttendanceSummaryRow[]> {
  const snap = await getDocs(
    query(collection(firestore, 'meetings', params.meeting.meetingId, 'participants'), limit(200))
  );
  const byExactId = new Map<string, number>();
  const byBaseCode = new Map<string, number>();
  snap.docs.forEach((d) => {
    const data = d.data() as { participantId?: string; accumulatedSeconds?: number; role?: string };
    if (data.role === 'student' && data.participantId) {
      const pId = data.participantId.toUpperCase();
      const secs = Number(data.accumulatedSeconds) || 0;
      byExactId.set(pId, secs);
      const baseMatch = pId.replace(/M\d{1,2}$/, '');
      byBaseCode.set(baseMatch, Math.max(byBaseCode.get(baseMatch) || 0, secs));
    }
  });

  const endMs = params.meeting.endedAt || Date.now();
  const totalMeetingSeconds = Math.max(60, Math.round((endMs - params.meeting.startedAt) / 1000));
  const threshold = params.meeting.minAttendancePct || 75;

  return params.enrolledStudents.map((student) => {
    const baseCode = (student.uniqueCode || '').trim().toUpperCase();
    const resolvedDocId = getResolvedStudentPassDocId(params.meeting.workspaceCode, baseCode);
    const accSec =
      byExactId.get(resolvedDocId) ?? byExactId.get(baseCode) ?? byBaseCode.get(baseCode) ?? 0;
    const pct = Math.min(100, Math.round((accSec / totalMeetingSeconds) * 100));
    const suggestedStatus: AttendanceStatus = pct >= threshold ? 'PRESENT' : 'ABSENT';
    return {
      student,
      accumulatedSeconds: accSec,
      totalMeetingSeconds,
      percentage: pct,
      suggestedStatus,
      selectedStatus: suggestedStatus
    };
  });
}
