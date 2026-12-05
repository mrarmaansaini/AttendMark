export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';

export type ExamType = 'UNIT_TEST' | 'MIDTERM' | 'FINAL' | 'QUIZ';

export type NoticeCategory = 'NOTICE' | 'HOMEWORK' | 'EXAM';

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export type TeacherTab =
  | 'dashboard'
  | 'live'
  | 'attendance'
  | 'marks'
  | 'students'
  | 'notices'
  | 'profile';

export type StudentTab =
  | 'dashboard'
  | 'live'
  | 'attendance'
  | 'marks'
  | 'notices'
  | 'profile';

export interface TeacherProfile {
  fullName: string;
  email: string;
  phoneE164: string;
  schoolName: string;
  designation: string;
  preferredWhatsAppApp: string;
  teacherPin: string;
  workspaceCode?: string;
  lowAttendanceThreshold?: number;
  emailVerified?: boolean;
  phoneVerified?: boolean;
  emailVerifiedAt?: number;
  phoneVerifiedAt?: number;
}

export interface ClassRoom {
  id: string;
  name: string;
  subject?: string;
  section: string;
  academicYear: string;
}

export interface Student {
  id: string;
  classId: string;
  name: string;
  rollNo: string;
  uniqueCode: string;
  setupCode?: string;
  linkedExisting?: boolean;
  guardianName: string;
  guardianPhoneE164: string;
  whatsappConsent: boolean;
  notes: string;
}

export interface Exam {
  id: string;
  classId: string;
  name: string;
  maxMarks: number;
  examType: string;
  date: string;
  dateIso?: string;
}

export interface MarkEntry {
  examId: string;
  studentId: string;
  marksObtained: number;
  isAbsent?: boolean;
  isExempt?: boolean;
  remarks?: string;
}

export interface Notice {
  id: string;
  classId: string;
  category: NoticeCategory | string;
  title: string;
  message: string;
  date: string;
  dateIso?: string;
  createdAt: number;
  authorName: string;
}

export interface AttendMarkDb {
  profile: TeacherProfile;
  activeClassId: string;
  classes: ClassRoom[];
  students: Student[];
  exams: Exam[];
  marks: MarkEntry[];
  attendance: Record<string, Record<string, AttendanceStatus>>;
  notices: Notice[];
}

export interface StudentPassExamMark {
  examId: string;
  marksObtained: number;
  rank: number;
  totalStudents: number;
}

export interface ActiveMeetingSummary {
  meetingId: string;
  classId: string;
  className: string;
  title: string;
  startedAt: number;
  waitingRoomEnabled: boolean;
  lectureMode: boolean;
  status: 'live';
}

export interface StudentPassPayload {
  type: 'attendmark_student_pass_v2';
  passDocId?: string;
  workspaceCode?: string;
  exportedAt: number;
  teacher: {
    fullName: string;
    email: string;
    schoolName: string;
    designation: string;
    phoneE164: string;
  };
  classInfo: ClassRoom;
  student: {
    id: string;
    classId: string;
    name: string;
    rollNo: string;
    uniqueCode: string;
    rollNoHash?: string;
    setupCodeHash?: string;
    guardianName: string;
    guardianPhoneE164: string;
    notes: string;
  };
  exams: Exam[];
  studentMarks: StudentPassExamMark[];
  overallRank: number;
  totalStudents: number;
  studentAttendance: Record<string, AttendanceStatus>;
  notices: Notice[];
  activeMeeting?: ActiveMeetingSummary | null;
}

export interface SyncPayload {
  syncCode: string;
  timestamp: number;
  appVersion: string;
  classes: Array<ClassRoom & { isArchived?: boolean; createdAt?: number }>;
  students: Array<Student & { createdAt?: number }>;
  attendance: Array<{
    id: string;
    classId: string;
    studentId: string;
    dateIso: string;
    status: AttendanceStatus;
    remarks: string;
    markedAt: number;
    updatedAt: number;
  }>;
  exams: Array<{
    id: string;
    classId: string;
    name: string;
    examType: string;
    maxMarks: number;
    dateIso: string;
    createdAt?: number;
  }>;
  marks: Array<{
    id: string;
    examId: string;
    studentId: string;
    marksObtained: number;
    isAbsent?: boolean;
    isExempt?: boolean;
    remarks?: string;
    updatedAt?: number;
  }>;
  notices: Notice[];
}

export type AppSession =
  | { role: 'teacher'; teacherEmail: string; workspaceCode?: string }
  | {
      role: 'student';
      studentId: string;
      uniqueCode?: string;
      workspaceCode?: string;
      source: 'db' | 'pass' | 'cloud';
    };

export interface SavedTeacherAccount {
  key: string;
  data: AttendMarkDb;
  profile: TeacherProfile;
}

export interface StudentTeacherEnrollment {
  passDocId: string;
  workspaceCode: string;
  student: Student;
  cls: ClassRoom;
  teacher: Partial<TeacherProfile>;
  exams: Exam[];
  marks: Array<{
    examId: string;
    studentId: string;
    marksObtained: number;
    rank?: number;
    totalStudents?: number;
  }>;
  attendanceByDate: Record<string, AttendanceStatus>;
  notices: Notice[];
  overallRank: number;
  totalStudents: number;
  examRanksByExamId: Record<string, number>;
  activeMeeting?: ActiveMeetingSummary | null;
  exportedAt?: number;
}

export interface StudentPortalContext {
  passDocId?: string;
  student: Student;
  cls: ClassRoom;
  teacher: Partial<TeacherProfile>;
  exams: Exam[];
  marks: Array<{
    examId: string;
    studentId: string;
    marksObtained: number;
    rank?: number;
    totalStudents?: number;
  }>;
  attendanceByDate: Record<string, AttendanceStatus>;
  notices: Notice[];
  overallRank: number;
  totalStudents: number;
  examRanksByExamId: Record<string, number>;
  workspaceCode?: string;
  activeMeeting?: ActiveMeetingSummary | null;
  teachers: StudentTeacherEnrollment[];
}

export interface SendQueueItem {
  id: string;
  studentId: string;
  studentName: string;
  rollNo: string;
  recipientName: string;
  recipientPhoneE164: string;
  messageText: string;
  status: 'PENDING' | 'OPENED' | 'SENT' | 'SKIPPED';
  skipReason?: string;
}

export type ToastType = 'info' | 'success' | 'error' | 'warning';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

export interface ReportCardData {
  schoolName: string;
  academicYear: string;
  studentName: string;
  rollNo: string;
  className: string;
  guardianPhone: string;
  teacherName: string;
  rows: Array<{
    examName: string;
    maxMarks: number;
    marksObtained: number;
    percentage: number;
    grade: string;
    passed: boolean;
  }>;
  totalMax: number;
  totalObtained: number;
  overallPct: number;
  overallGrade: string;
  overallPassed: boolean;
}

export type MeetingStatus = 'live' | 'ended';
export type LobbyStatus = 'waiting' | 'admitted' | 'denied' | 'kicked' | 'left';

export interface LiveMeetingDoc {
  meetingId: string;
  workspaceCode: string;
  classId: string;
  className: string;
  title: string;
  hostName: string;
  hostIdentity: string;
  status: MeetingStatus;
  startedAt: number;
  endedAt: number;
  minAttendancePct: number;
  waitingRoomEnabled: boolean;
  lectureMode: boolean;
  locked: boolean;
  allowWhiteboardDraw: boolean;
  muteAllCounter: number;
  kickedCodes: string[];
  activeStageMode: 'grid' | 'whiteboard';
}

export interface MeetingParticipant {
  participantId: string;
  name: string;
  rollNo: string;
  role: 'teacher' | 'student';
  lobbyStatus: LobbyStatus;
  micMuted: boolean;
  camOff: boolean;
  handRaisedAt: number;
  joinedAt: number;
  lastHeartbeatAt: number;
  leftAt?: number;
  accumulatedSeconds: number;
}

export interface MeetingChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: 'teacher' | 'student';
  text: string;
  createdAtMs: number;
}

export interface MeetingPoll {
  id: string;
  question: string;
  options: string[];
  votedBy: Record<string, number>;
  isOpen: boolean;
  createdAtMs: number;
}

export interface MeetingQuestion {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  answered: boolean;
  pinned: boolean;
  createdAtMs: number;
}

export interface WhiteboardStroke {
  id: string;
  tool: 'pen' | 'eraser' | 'line' | 'rect' | 'circle';
  color: string;
  strokeWidth: number;
  points: number[];
  authorId: string;
}

export interface MeetingAttendanceSummaryRow {
  student: Student;
  accumulatedSeconds: number;
  totalMeetingSeconds: number;
  percentage: number;
  suggestedStatus: AttendanceStatus;
  selectedStatus: AttendanceStatus;
}

export type StudentAuthMethod = 'none' | 'passkey' | 'device_key' | 'password' | 'hybrid';

export interface StudentAuthDoc {
  uniqueCode: string;
  workspaceCode: string;
  rollNoHash: string;
  setupCodeHash: string;
  activated: boolean;
  authMethod: StudentAuthMethod;
  pinHash: string;
  webAuthnCredentialId: string;
  webAuthnPublicKey: string;
  deviceKeyPublicKey: string;
  failedAttempts: number;
  lockUntil: number;
  lastMethodLabel: string;
}

export type DeviceAccountType = 'teacher' | 'student';

export interface DeviceSessionDoc {
  sessionKey: string;
  accountType: DeviceAccountType;
  deviceId: string;
  deviceLabel: string;
  active: boolean;
  lastSeenAt: number;
}
