import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { auth, firestore } from '../firebase';
import {
  ActiveMeetingSummary,
  AttendMarkDb,
  ClassRoom,
  LiveMeetingDoc,
  LobbyStatus,
  MeetingAttendanceSummaryRow,
  MeetingChatMessage,
  MeetingParticipant,
  MeetingPoll,
  MeetingQuestion,
  Student,
  WhiteboardStroke
} from '../types/attendmark';
import { hashTeacherPin, normalizeTeacherEmail, normalizeWorkspaceCode } from './attendmarkHelpers';

export interface MeetingServerConfig {
  livekitConfigured: boolean;
  livekitUrl: string | null;
  maxRecommendedP2P: number;
}

export interface WebRtcSignalPacket {
  id: string;
  fromId: string;
  toId: string;
  type: 'offer' | 'answer' | 'ice';
  payload: string;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function getMeetingServerConfig(): Promise<MeetingServerConfig> {
  try {
    const res = await fetch('/api/meeting/config');
    if (!res.ok) {
      return { livekitConfigured: false, livekitUrl: null, maxRecommendedP2P: 999999 };
    }
    return (await res.json()) as MeetingServerConfig;
  } catch {
    return { livekitConfigured: false, livekitUrl: null, maxRecommendedP2P: 999999 };
  }
}

export async function requestLiveKitToken(params: {
  meetingId: string;
  workspaceCode: string;
  participantId: string;
  participantName: string;
  role: 'teacher' | 'student';
  pinAuthProof?: string;
  studentCode?: string;
}): Promise<{ token: string; url: string } | null> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/meeting/token', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  });
  if (res.status === 503) {
    return null;
  }
  const data = (await res.json()) as { token?: string; url?: string; error?: string };
  if (!res.ok || !data.token || !data.url) {
    throw new Error(data.error || 'Could not authorize live classroom stream.');
  }
  return { token: data.token, url: data.url };
}

export async function sendServerModeration(params: {
  meetingId: string;
  workspaceCode: string;
  pinAuthProof: string;
  action: 'mute-all' | 'mute-participant' | 'kick' | 'set-speak-permission' | 'end-room';
  targetIdentity?: string;
  teacherIdentity?: string;
  canPublish?: boolean;
}): Promise<void> {
  const headers = await getBearerHeaders();
  await fetch('/api/meeting/moderate', {
    method: 'POST',
    headers,
    body: JSON.stringify(params)
  }).catch(() => {});
}

export function generateMeetingId(classId: string): string {
  const cleanClass = (classId || 'cls').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'cls';
  const rand = Math.random().toString(36).slice(2, 8);
  return `mtg_${cleanClass}_${Date.now().toString(36)}_${rand}`;
}

export async function createLiveMeeting(params: {
  db: AttendMarkDb;
  cls: ClassRoom;
  title: string;
  waitingRoomEnabled: boolean;
  lectureMode: boolean;
  minAttendancePct?: number;
}): Promise<{ meeting: LiveMeetingDoc; pinAuthProof: string }> {
  const workspaceCode = normalizeWorkspaceCode(params.db.profile.workspaceCode);
  if (!workspaceCode) {
    throw new Error('Sync your workspace to Firebase before launching a Live Class.');
  }

  const cleanEmail = normalizeTeacherEmail(params.db.profile.email);
  const pinAuthProof = await hashTeacherPin(cleanEmail, params.db.profile.teacherPin);
  const meetingId = generateMeetingId(params.cls.id);
  const startedAt = Date.now();
  const hostIdentity = 'HOST_TEACHER';

  const meeting: LiveMeetingDoc = {
    meetingId,
    workspaceCode,
    classId: params.cls.id,
    className: params.cls.name.slice(0, 120),
    title: (params.title.trim() || `${params.cls.name} Live Class`).slice(0, 160),
    hostName: (params.db.profile.fullName || 'Teacher').slice(0, 120),
    hostIdentity,
    status: 'live',
    startedAt,
    endedAt: 0,
    minAttendancePct: params.minAttendancePct || 75,
    waitingRoomEnabled: params.waitingRoomEnabled,
    lectureMode: params.lectureMode,
    locked: false,
    allowWhiteboardDraw: false,
    muteAllCounter: 0,
    kickedCodes: [],
    activeStageMode: 'grid'
  };

  // 1. Commit meeting parent document first so it exists in Firestore
  await setDoc(doc(firestore, 'meetings', meetingId), {
    ...meeting,
    pinAuthProof,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  // 2. Commit initial host participant and whiteboard subcollection documents
  await Promise.all([
    setDoc(doc(firestore, 'meetings', meetingId, 'participants', hostIdentity), {
      participantId: hostIdentity,
      name: meeting.hostName,
      rollNo: 'HOST',
      role: 'teacher',
      lobbyStatus: 'admitted',
      micMuted: false,
      camOff: false,
      handRaisedAt: 0,
      joinedAt: startedAt,
      lastHeartbeatAt: startedAt,
      accumulatedSeconds: 0,
      pinAuthProof,
      updatedAt: serverTimestamp()
    }),
    setDoc(doc(firestore, 'meetings', meetingId, 'whiteboard', 'board'), {
      strokes: [],
      pinAuthProof,
      updatedAt: serverTimestamp()
    })
  ]);

  // Notify enrolled students on their StudentPass documents
  const activeSummary: ActiveMeetingSummary = {
    meetingId,
    classId: meeting.classId,
    className: meeting.className,
    title: meeting.title,
    startedAt,
    waitingRoomEnabled: meeting.waitingRoomEnabled,
    lectureMode: meeting.lectureMode,
    status: 'live'
  };

  const classStudents = params.db.students.filter(
    (s) => s.classId === params.cls.id && /^AM-[A-Z0-9]{4,16}$/.test((s.uniqueCode || '').trim().toUpperCase())
  );

  for (let i = 0; i < classStudents.length; i += 350) {
    const chunk = classStudents.slice(i, i + 350);
    const passBatch = writeBatch(firestore);
    for (const s of chunk) {
      const code = s.uniqueCode.trim().toUpperCase();
      passBatch.update(doc(firestore, 'studentPasses', code), {
        pinAuthProof,
        activeMeeting: activeSummary,
        updatedAt: serverTimestamp()
      });
    }
    await passBatch.commit().catch(() => {});
  }

  return { meeting, pinAuthProof };
}

export async function updateMeetingHostSettings(params: {
  meetingId: string;
  pinAuthProof: string;
  patch: Partial<
    Pick<
      LiveMeetingDoc,
      | 'waitingRoomEnabled'
      | 'lectureMode'
      | 'locked'
      | 'allowWhiteboardDraw'
      | 'muteAllCounter'
      | 'kickedCodes'
      | 'activeStageMode'
      | 'title'
    >
  >;
}): Promise<void> {
  await updateDoc(doc(firestore, 'meetings', params.meetingId), {
    ...params.patch,
    pinAuthProof: params.pinAuthProof,
    updatedAt: serverTimestamp()
  });
}

export async function endLiveMeeting(params: {
  db: AttendMarkDb;
  meeting: LiveMeetingDoc;
  pinAuthProof: string;
}): Promise<{ endedAt: number; participants: MeetingParticipant[] }> {
  const endedAt = Date.now();
  const participantsSnap = await getDocs(
    collection(firestore, 'meetings', params.meeting.meetingId, 'participants')
  );
  const participants = participantsSnap.docs.map((d) => d.data() as MeetingParticipant);

  await updateDoc(doc(firestore, 'meetings', params.meeting.meetingId), {
    status: 'ended',
    endedAt,
    pinAuthProof: params.pinAuthProof,
    updatedAt: serverTimestamp()
  });

  // Clear activeMeeting pointer on enrolled studentPasses
  const classStudents = params.db.students.filter(
    (s) =>
      s.classId === params.meeting.classId &&
      /^AM-[A-Z0-9]{4,16}$/.test((s.uniqueCode || '').trim().toUpperCase())
  );
  for (let i = 0; i < classStudents.length; i += 350) {
    const chunk = classStudents.slice(i, i + 350);
    const passBatch = writeBatch(firestore);
    for (const s of chunk) {
      const code = s.uniqueCode.trim().toUpperCase();
      passBatch.update(doc(firestore, 'studentPasses', code), {
        pinAuthProof: params.pinAuthProof,
        activeMeeting: null,
        updatedAt: serverTimestamp()
      });
    }
    await passBatch.commit().catch(() => {});
  }

  await sendServerModeration({
    meetingId: params.meeting.meetingId,
    workspaceCode: params.meeting.workspaceCode,
    pinAuthProof: params.pinAuthProof,
    action: 'end-room'
  });

  return { endedAt, participants };
}

export function computeMeetingAttendanceSummary(params: {
  students: Student[];
  participants: MeetingParticipant[];
  startedAt: number;
  endedAt: number;
  minPct?: number;
}): MeetingAttendanceSummaryRow[] {
  const minPct = params.minPct || 75;
  const totalMeetingSeconds = Math.max(60, Math.round((params.endedAt - params.startedAt) / 1000));
  const byCode = new Map<string, MeetingParticipant>();
  params.participants.forEach((p) => {
    if (p.role === 'student') {
      byCode.set(p.participantId.trim().toUpperCase(), p);
    }
  });

  return params.students.map((student) => {
    const code = (student.uniqueCode || '').trim().toUpperCase();
    const record = byCode.get(code);
    const accSec = record ? Math.max(0, Math.round(record.accumulatedSeconds || 0)) : 0;
    const pct = Math.min(100, Math.round((accSec / totalMeetingSeconds) * 100));
    const suggestedStatus =
      pct >= minPct ? 'PRESENT' : accSec > 0 ? 'LATE' : 'ABSENT';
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

export async function joinMeetingAsStudent(params: {
  meeting: LiveMeetingDoc;
  student: Student;
  micMuted: boolean;
  camOff: boolean;
}): Promise<MeetingParticipant> {
  const code = params.student.uniqueCode.trim().toUpperCase();
  const ref = doc(firestore, 'meetings', params.meeting.meetingId, 'participants', code);
  const existing = await getDoc(ref);
  const now = Date.now();

  if (existing.exists()) {
    const prev = existing.data() as MeetingParticipant;
    if (prev.lobbyStatus === 'kicked' || prev.lobbyStatus === 'denied') {
      throw new Error('You cannot re-enter this live class session.');
    }
    await updateDoc(ref, {
      micMuted: params.micMuted,
      camOff: params.camOff,
      lastHeartbeatAt: now,
      updatedAt: serverTimestamp()
    });
    return { ...prev, micMuted: params.micMuted, camOff: params.camOff, lastHeartbeatAt: now };
  }

  const initialLobby: LobbyStatus = params.meeting.waitingRoomEnabled ? 'waiting' : 'admitted';
  const entry: MeetingParticipant = {
    participantId: code,
    name: params.student.name.slice(0, 120),
    rollNo: params.student.rollNo.slice(0, 32),
    role: 'student',
    lobbyStatus: initialLobby,
    micMuted: params.micMuted,
    camOff: params.camOff,
    handRaisedAt: 0,
    joinedAt: now,
    lastHeartbeatAt: now,
    accumulatedSeconds: 0
  };

  await setDoc(ref, {
    ...entry,
    updatedAt: serverTimestamp()
  });

  return entry;
}

export async function updateStudentSelfState(params: {
  meetingId: string;
  participantId: string;
  patch: Partial<
    Pick<
      MeetingParticipant,
      'micMuted' | 'camOff' | 'handRaisedAt' | 'lastHeartbeatAt' | 'accumulatedSeconds'
    >
  >;
}): Promise<void> {
  await updateDoc(
    doc(firestore, 'meetings', params.meetingId, 'participants', params.participantId),
    {
      ...params.patch,
      updatedAt: serverTimestamp()
    }
  );
}

export async function hostModerateParticipant(params: {
  meetingId: string;
  participantId: string;
  pinAuthProof: string;
  patch: Partial<Pick<MeetingParticipant, 'lobbyStatus' | 'micMuted' | 'handRaisedAt'>>;
}): Promise<void> {
  await updateDoc(
    doc(firestore, 'meetings', params.meetingId, 'participants', params.participantId),
    {
      ...params.patch,
      pinAuthProof: params.pinAuthProof,
      updatedAt: serverTimestamp()
    }
  );
}

export async function fetchMeetingDoc(meetingId: string): Promise<LiveMeetingDoc | null> {
  const snap = await getDoc(doc(firestore, 'meetings', meetingId));
  return snap.exists() ? (snap.data() as LiveMeetingDoc) : null;
}

export function subscribeMeeting(
  meetingId: string,
  onUpdate: (docData: LiveMeetingDoc | null) => void
): Unsubscribe {
  return onSnapshot(doc(firestore, 'meetings', meetingId), (snap) => {
    onUpdate(snap.exists() ? (snap.data() as LiveMeetingDoc) : null);
  });
}

export function subscribeMeetingParticipants(
  meetingId: string,
  onUpdate: (list: MeetingParticipant[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(firestore, 'meetings', meetingId, 'participants'),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as MeetingParticipant));
    }
  );
}

export function subscribeMeetingChat(
  meetingId: string,
  onUpdate: (messages: MeetingChatMessage[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'chat'),
    orderBy('createdAtMs', 'asc')
  );
  return onSnapshot(q, (snap) => {
    onUpdate(snap.docs.map((d) => d.data() as MeetingChatMessage));
  });
}

export async function sendChatMessage(params: {
  meetingId: string;
  senderId: string;
  senderName: string;
  senderRole: 'teacher' | 'student';
  text: string;
}): Promise<void> {
  const clean = params.text.trim().slice(0, 1000);
  if (!clean) return;
  const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(firestore, 'meetings', params.meetingId, 'chat', id), {
    id,
    senderId: params.senderId,
    senderName: params.senderName.slice(0, 120),
    senderRole: params.senderRole,
    text: clean,
    createdAtMs: Date.now(),
    createdAt: serverTimestamp()
  });
}

export function subscribeMeetingPolls(
  meetingId: string,
  onUpdate: (polls: MeetingPoll[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'polls'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(q, (snap) => {
    onUpdate(snap.docs.map((d) => d.data() as MeetingPoll));
  });
}

export async function createMeetingPoll(params: {
  meetingId: string;
  pinAuthProof: string;
  question: string;
  options: string[];
}): Promise<void> {
  const id = `poll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(firestore, 'meetings', params.meetingId, 'polls', id), {
    id,
    question: params.question.trim().slice(0, 240),
    options: params.options.map((o) => o.trim().slice(0, 120)).filter(Boolean).slice(0, 10),
    votedBy: {},
    isOpen: true,
    pinAuthProof: params.pinAuthProof,
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function voteMeetingPoll(params: {
  meetingId: string;
  pollId: string;
  voterId: string;
  optionIndex: number;
}): Promise<void> {
  await updateDoc(doc(firestore, 'meetings', params.meetingId, 'polls', params.pollId), {
    [`votedBy.${params.voterId}`]: params.optionIndex,
    updatedAt: serverTimestamp()
  });
}

export async function closeMeetingPoll(params: {
  meetingId: string;
  pollId: string;
  pinAuthProof: string;
}): Promise<void> {
  await updateDoc(doc(firestore, 'meetings', params.meetingId, 'polls', params.pollId), {
    isOpen: false,
    pinAuthProof: params.pinAuthProof,
    updatedAt: serverTimestamp()
  });
}

export function subscribeMeetingQuestions(
  meetingId: string,
  onUpdate: (items: MeetingQuestion[]) => void
): Unsubscribe {
  const q = query(
    collection(firestore, 'meetings', meetingId, 'questions'),
    orderBy('createdAtMs', 'desc')
  );
  return onSnapshot(q, (snap) => {
    onUpdate(snap.docs.map((d) => d.data() as MeetingQuestion));
  });
}

export async function submitMeetingQuestion(params: {
  meetingId: string;
  authorId: string;
  authorName: string;
  text: string;
}): Promise<void> {
  const clean = params.text.trim().slice(0, 600);
  if (!clean) return;
  const id = `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(firestore, 'meetings', params.meetingId, 'questions', id), {
    id,
    authorId: params.authorId,
    authorName: params.authorName.slice(0, 120),
    text: clean,
    answered: false,
    pinned: false,
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function updateMeetingQuestionHost(params: {
  meetingId: string;
  questionId: string;
  pinAuthProof: string;
  answered?: boolean;
  pinned?: boolean;
}): Promise<void> {
  const patch: Record<string, unknown> = {
    pinAuthProof: params.pinAuthProof,
    updatedAt: serverTimestamp()
  };
  if (params.answered !== undefined) patch.answered = params.answered;
  if (params.pinned !== undefined) patch.pinned = params.pinned;
  await updateDoc(
    doc(firestore, 'meetings', params.meetingId, 'questions', params.questionId),
    patch
  );
}

export function subscribeWhiteboard(
  meetingId: string,
  onUpdate: (strokes: WhiteboardStroke[]) => void
): Unsubscribe {
  return onSnapshot(
    doc(firestore, 'meetings', meetingId, 'whiteboard', 'board'),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const data = snap.data();
      onUpdate(Array.isArray(data.strokes) ? (data.strokes as WhiteboardStroke[]) : []);
    }
  );
}

export async function saveWhiteboardStrokes(params: {
  meetingId: string;
  strokes: WhiteboardStroke[];
  pinAuthProof?: string;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    strokes: params.strokes.slice(-500),
    updatedAt: serverTimestamp()
  };
  if (params.pinAuthProof) {
    payload.pinAuthProof = params.pinAuthProof;
  }
  await setDoc(
    doc(firestore, 'meetings', params.meetingId, 'whiteboard', 'board'),
    payload,
    { merge: true }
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
  await setDoc(doc(firestore, 'meetings', params.meetingId, 'signals', id), {
    fromId: params.fromId,
    toId: params.toId,
    type: params.type,
    payload: params.payload.slice(0, 25000),
    createdAt: serverTimestamp()
  });
}

export function subscribeWebRtcSignals(
  meetingId: string,
  myId: string,
  onSignal: (packet: WebRtcSignalPacket) => void
): Unsubscribe {
  return onSnapshot(collection(firestore, 'meetings', meetingId, 'signals'), (snap) => {
    snap.docChanges().forEach((change) => {
      if (change.type !== 'added') return;
      const data = change.doc.data() as Omit<WebRtcSignalPacket, 'id'>;
      if (data.toId === myId) {
        onSignal({ id: change.doc.id, ...data });
        void deleteDoc(change.doc.ref).catch(() => {});
      }
    });
  });
}
