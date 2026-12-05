import {
  AppSession,
  AttendanceStatus,
  AttendMarkDb,
  ClassRoom,
  SavedTeacherAccount,
  Student,
  StudentPassPayload,
  StudentPortalContext,
  StudentTeacherEnrollment,
  SyncPayload
} from '../types/attendmark';
import {
  generateStudentSetupCode,
  generateUniqueStudentCode,
  getTodayIsoDate,
  isValidTeacherEmail,
  normalizeTeacherEmail
} from './attendmarkHelpers';

export const STORAGE_KEY = 'attendmark_web_db_v1';
export const TEACHERS_STORE_KEY = 'attendmark_teachers_v2';
export const STUDENT_PASS_KEY = 'attendmark_student_pass_v2';
export const STUDENT_PASSES_LIST_KEY = 'attendmark_student_passes_v3';
export const SESSION_KEY = 'attendmark_session_v2';
export const FIREBASE_PROJECT_KEY = 'attendmark_firebase_project_id';
export const FIREBASE_API_KEY = 'attendmark_firebase_api_key';

export function createEmptyDb(): AttendMarkDb {
  return {
    profile: {
      fullName: '',
      email: '',
      phoneE164: '',
      schoolName: '',
      designation: '',
      preferredWhatsAppApp: 'com.whatsapp',
      teacherPin: '',
      lowAttendanceThreshold: 75,
      emailVerified: false,
      phoneVerified: false
    },
    activeClassId: '',
    classes: [],
    students: [],
    exams: [],
    marks: [],
    attendance: {},
    notices: []
  };
}

export function getTeacherAccountKey(profile: { email?: string } | undefined | null): string {
  const email = normalizeTeacherEmail(profile?.email);
  return isValidTeacherEmail(email) ? email : '';
}

export function ensureDbIntegrity(targetDb: unknown): { db: AttendMarkDb; mutated: boolean } {
  if (!targetDb || typeof targetDb !== 'object') {
    return { db: createEmptyDb(), mutated: true };
  }
  const raw = targetDb as Partial<AttendMarkDb>;
  const empty = createEmptyDb();
  const normalized: AttendMarkDb = {
    profile: { ...empty.profile, ...(raw.profile || {}) },
    activeClassId: typeof raw.activeClassId === 'string' ? raw.activeClassId : '',
    classes: Array.isArray(raw.classes) ? raw.classes : [],
    students: Array.isArray(raw.students) ? raw.students.map((s) => ({ ...s })) : [],
    exams: Array.isArray(raw.exams) ? raw.exams : [],
    marks: Array.isArray(raw.marks) ? raw.marks : [],
    attendance:
      raw.attendance && typeof raw.attendance === 'object' && !Array.isArray(raw.attendance)
        ? raw.attendance
        : {},
    notices: Array.isArray(raw.notices) ? raw.notices : []
  };

  const usedCodes = new Set<string>();
  let mutated = false;

  normalized.students.forEach((s) => {
    if (s.uniqueCode && typeof s.uniqueCode === 'string' && s.uniqueCode.trim()) {
      const upper = s.uniqueCode.trim().toUpperCase();
      if (upper !== s.uniqueCode) mutated = true;
      if (usedCodes.has(upper)) {
        s.uniqueCode = generateUniqueStudentCode(usedCodes);
        mutated = true;
      } else {
        s.uniqueCode = upper;
        usedCodes.add(upper);
      }
    } else {
      s.uniqueCode = generateUniqueStudentCode(usedCodes);
      mutated = true;
    }
    if (s.linkedExisting) {
      if (s.setupCode) {
        s.setupCode = '';
        mutated = true;
      }
    } else {
      const cleanSetup = typeof s.setupCode === 'string' ? s.setupCode.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{4,12}$/.test(cleanSetup)) {
        s.setupCode = generateStudentSetupCode();
        mutated = true;
      } else if (cleanSetup !== s.setupCode) {
        s.setupCode = cleanSetup;
        mutated = true;
      }
    }
  });

  return { db: normalized, mutated };
}

export function loadTeachersStore(): Record<string, AttendMarkDb> {
  try {
    const raw = localStorage.getItem(TEACHERS_STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned: Record<string, AttendMarkDb> = {};
    let changed = false;
    Object.keys(parsed).forEach((k) => {
      const entry = parsed[k];
      const entryEmail = normalizeTeacherEmail(entry?.profile?.email);
      if (!k.startsWith('__legacy__') && isValidTeacherEmail(k) && isValidTeacherEmail(entryEmail)) {
        cleaned[entryEmail] = ensureDbIntegrity(entry).db;
        if (k !== entryEmail) changed = true;
      } else {
        changed = true;
      }
    });
    if (changed) {
      localStorage.setItem(TEACHERS_STORE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function saveTeachersStore(store: Record<string, AttendMarkDb>): void {
  localStorage.setItem(TEACHERS_STORE_KEY, JSON.stringify(store || {}));
}

export function syncActiveDbToTeachersStore(targetDb: AttendMarkDb): void {
  if (!targetDb || !targetDb.profile || !(targetDb.profile.fullName || '').trim()) return;
  const key = getTeacherAccountKey(targetDb.profile);
  if (!key) return;
  const store = loadTeachersStore();
  store[key] = JSON.parse(JSON.stringify(targetDb));
  saveTeachersStore(store);
}

export function loadDatabase(): AttendMarkDb {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    const fresh = createEmptyDb();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  }
  try {
    const parsed = JSON.parse(raw);
    const { db, mutated } = ensureDbIntegrity(parsed);
    if (mutated) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    }
    return db;
  } catch {
    return createEmptyDb();
  }
}

export function saveDatabaseLocal(data: AttendMarkDb): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  syncActiveDbToTeachersStore(data);
}

export function purgeAccountsWithoutEmail(currentDb: AttendMarkDb): AttendMarkDb {
  loadTeachersStore();
  let nextDb = currentDb;

  const hasAnyActiveData = Boolean(
    (nextDb.profile?.fullName || '').trim() ||
      (nextDb.profile?.schoolName || '').trim() ||
      nextDb.classes.length > 0 ||
      nextDb.students.length > 0 ||
      nextDb.exams.length > 0 ||
      nextDb.marks.length > 0 ||
      Object.keys(nextDb.attendance).length > 0 ||
      nextDb.notices.length > 0
  );

  if (!isValidTeacherEmail(nextDb.profile?.email) && hasAnyActiveData) {
    nextDb = createEmptyDb();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDb));
  }

  try {
    const rawPass = localStorage.getItem(STUDENT_PASS_KEY);
    if (rawPass) {
      const parsedPass = JSON.parse(rawPass);
      if (!isValidTeacherEmail(parsedPass?.teacher?.email)) {
        localStorage.removeItem(STUDENT_PASS_KEY);
      }
    }
  } catch {
    localStorage.removeItem(STUDENT_PASS_KEY);
  }

  try {
    const rawSess = sessionStorage.getItem(SESSION_KEY);
    if (rawSess) {
      const sess = JSON.parse(rawSess);
      if (sess?.role === 'teacher' && !isValidTeacherEmail(sess.teacherEmail)) {
        sessionStorage.removeItem(SESSION_KEY);
      }
    }
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
  }

  return nextDb;
}

export function getAllTeacherAccounts(currentDb: AttendMarkDb): SavedTeacherAccount[] {
  syncActiveDbToTeachersStore(currentDb);
  const store = loadTeachersStore();
  return Object.keys(store)
    .map((key) => ({
      key,
      data: store[key],
      profile: store[key].profile
    }))
    .filter(
      (item) =>
        Boolean((item.profile.fullName || '').trim()) && isValidTeacherEmail(item.profile.email)
    );
}

export function getSession(): AppSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AppSession) : null;
  } catch {
    return null;
  }
}

export function setSession(sessionObj: AppSession | null): void {
  if (!sessionObj) {
    sessionStorage.removeItem(SESSION_KEY);
  } else {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
  }
}

export function getStoredStudentPass(): StudentPassPayload | null {
  try {
    const raw = localStorage.getItem(STUDENT_PASS_KEY);
    return raw ? (JSON.parse(raw) as StudentPassPayload) : null;
  } catch {
    return null;
  }
}

function normalizeEnrollmentKey(p: Pick<StudentPassPayload, 'passDocId' | 'workspaceCode' | 'teacher' | 'student'>): string {
  const ws = String(p.workspaceCode || '').trim().toUpperCase();
  if (ws) return `WS:${ws}`;
  const docId = String(p.passDocId || '').trim().toUpperCase();
  if (docId) return `DOC:${docId}`;
  const tEmail = normalizeTeacherEmail(p.teacher?.email);
  if (tEmail) return `MAIL:${tEmail}`;
  return `STU:${String(p.student?.uniqueCode || '').trim().toUpperCase()}`;
}

export function getStoredStudentPasses(uniqueCode?: string): StudentPassPayload[] {
  const targetCode = (uniqueCode || '').trim().toUpperCase();
  const list: StudentPassPayload[] = [];
  const seen = new Set<string>();

  const pushIfValid = (item: StudentPassPayload | null | undefined) => {
    if (!item || !item.student) return;
    const itemCode = String(item.student.uniqueCode || '').trim().toUpperCase();
    if (targetCode && itemCode !== targetCode) return;
    const key = normalizeEnrollmentKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    list.push(item);
  };

  try {
    const rawList = localStorage.getItem(STUDENT_PASSES_LIST_KEY);
    if (rawList) {
      const parsed = JSON.parse(rawList);
      if (Array.isArray(parsed)) {
        parsed.forEach((p) => pushIfValid(p as StudentPassPayload));
      }
    }
  } catch {
    // Ignore parse error
  }

  pushIfValid(getStoredStudentPass());
  return list;
}

export function saveStoredStudentPasses(passes: StudentPassPayload[]): void {
  const deduped: StudentPassPayload[] = [];
  const seen = new Set<string>();
  (passes || []).forEach((p) => {
    if (!p || !p.student) return;
    const key = normalizeEnrollmentKey(p);
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(p);
  });
  localStorage.setItem(STUDENT_PASSES_LIST_KEY, JSON.stringify(deduped));
  if (deduped.length > 0) {
    localStorage.setItem(STUDENT_PASS_KEY, JSON.stringify(deduped[0]));
  }
}

export function upsertStoredStudentPass(pass: StudentPassPayload): StudentPassPayload[] {
  const cleanCode = String(pass.student?.uniqueCode || '').trim().toUpperCase();
  const existing = cleanCode ? getStoredStudentPasses(cleanCode) : [];
  const nextKey = normalizeEnrollmentKey(pass);
  const filtered = existing.filter((p) => normalizeEnrollmentKey(p) !== nextKey);
  const nextList = [pass, ...filtered];
  saveStoredStudentPasses(nextList);
  return nextList;
}

export function removeStoredStudentPassByDocId(passDocId: string): StudentPassPayload[] {
  const cleanId = passDocId.trim().toUpperCase();
  const existing = getStoredStudentPasses();
  const nextList = existing.filter(
    (p) => String(p.passDocId || p.student?.uniqueCode || '').trim().toUpperCase() !== cleanId
  );
  localStorage.setItem(STUDENT_PASSES_LIST_KEY, JSON.stringify(nextList));
  if (nextList.length > 0) {
    localStorage.setItem(STUDENT_PASS_KEY, JSON.stringify(nextList[0]));
  } else {
    localStorage.removeItem(STUDENT_PASS_KEY);
  }
  return nextList;
}

export function saveStoredStudentPass(pass: StudentPassPayload): void {
  localStorage.setItem(STUDENT_PASS_KEY, JSON.stringify(pass));
  const existing = getStoredStudentPasses(pass.student?.uniqueCode);
  const nextKey = normalizeEnrollmentKey(pass);
  const merged = existing.some((p) => normalizeEnrollmentKey(p) === nextKey)
    ? existing.map((p) => (normalizeEnrollmentKey(p) === nextKey ? pass : p))
    : [...existing, pass];
  localStorage.setItem(STUDENT_PASSES_LIST_KEY, JSON.stringify(merged));
}

export function getStoredFirebaseConfig(): { projectId: string; apiKey: string } {
  return {
    projectId: (localStorage.getItem(FIREBASE_PROJECT_KEY) || '').trim(),
    apiKey: (localStorage.getItem(FIREBASE_API_KEY) || '').trim()
  };
}

export function setStoredFirebaseConfig(projectId: string, apiKey: string): void {
  localStorage.setItem(FIREBASE_PROJECT_KEY, (projectId || '').trim());
  localStorage.setItem(FIREBASE_API_KEY, (apiKey || '').trim());
}

export function getFirestoreUrl(projectId: string, docPath: string, apiKey: string): string {
  if (projectId === 'attendmark-sync') {
    return `https://firestore.googleapis.com/v1/projects/attendmark-sync/databases/(default)/documents/attendmark_synced_data/${apiKey}`;
  }
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${docPath}`;
  return apiKey ? `${base}?key=${apiKey}` : base;
}

export function buildSyncPayload(db: AttendMarkDb): SyncPayload {
  const syncClasses = db.classes.map((c) => ({
    id: c.id,
    name: c.name,
    subject: c.subject || c.name,
    section: c.section || 'A',
    academicYear: c.academicYear || '2024-2025',
    isArchived: false,
    createdAt: Date.now()
  }));

  const syncStudents = db.students.map((s) => ({
    id: s.id,
    classId: s.classId,
    name: s.name,
    rollNo: s.rollNo,
    uniqueCode: s.uniqueCode || '',
    guardianName: s.guardianName || '',
    guardianPhoneE164: s.guardianPhoneE164 || '',
    whatsappConsent: s.whatsappConsent !== false,
    notes: s.notes || '',
    createdAt: Date.now()
  }));

  const syncAttendance: SyncPayload['attendance'] = [];
  Object.keys(db.attendance || {}).forEach((key) => {
    const parts = key.split('_');
    const dateIso = parts[0];
    const classId = parts.slice(1).join('_') || db.classes[0]?.id || '';
    const studentsMap = db.attendance[key] || {};
    Object.keys(studentsMap).forEach((studentId) => {
      syncAttendance.push({
        id: `${classId}_${studentId}_${dateIso}`,
        classId,
        studentId,
        dateIso,
        status: studentsMap[studentId],
        remarks: '',
        markedAt: Date.now(),
        updatedAt: Date.now()
      });
    });
  });

  const syncExams = db.exams.map((e) => ({
    id: e.id,
    classId: e.classId,
    name: e.name,
    examType: e.examType || 'UNIT_TEST',
    maxMarks: Number(e.maxMarks) || 100,
    dateIso: e.date || e.dateIso || getTodayIsoDate(),
    createdAt: Date.now()
  }));

  const syncMarks = db.marks.map((m) => ({
    id: `${m.examId}-${m.studentId}`,
    examId: m.examId,
    studentId: m.studentId,
    marksObtained: Number(m.marksObtained) || 0,
    isAbsent: Boolean(m.isAbsent),
    isExempt: Boolean(m.isExempt),
    remarks: m.remarks || '',
    updatedAt: Date.now()
  }));

  return {
    syncCode: 'firebase',
    timestamp: Date.now(),
    appVersion: '2.0',
    classes: syncClasses,
    students: syncStudents,
    attendance: syncAttendance,
    exams: syncExams,
    marks: syncMarks,
    notices: db.notices || []
  };
}

export function ingestSyncPayload(currentDb: AttendMarkDb, payload: SyncPayload): AttendMarkDb {
  if (!payload || !payload.classes) {
    throw new Error('Invalid payload structure from Firebase');
  }

  const nextDb: AttendMarkDb = JSON.parse(JSON.stringify(currentDb));

  if (payload.classes.length > 0) {
    nextDb.classes = payload.classes.map((c) => ({
      id: c.id,
      name: c.name,
      subject: c.subject,
      section: c.section || 'A',
      academicYear: c.academicYear || '2024-2025'
    }));
    if (!nextDb.classes.some((c) => c.id === nextDb.activeClassId)) {
      nextDb.activeClassId = nextDb.classes[0]?.id || '';
    }
  }

  if (payload.students && payload.students.length > 0) {
    const used = new Set<string>();
    nextDb.students = payload.students.map((s) => {
      let code = (s.uniqueCode || '').trim().toUpperCase();
      if (!code || used.has(code)) {
        code = generateUniqueStudentCode(used);
      } else {
        used.add(code);
      }
      return {
        id: s.id,
        classId: s.classId,
        name: s.name,
        rollNo: s.rollNo,
        uniqueCode: code,
        guardianName: s.guardianName || '',
        guardianPhoneE164: s.guardianPhoneE164 || '',
        whatsappConsent: s.whatsappConsent !== false,
        notes: s.notes || ''
      };
    });
  }

  if (payload.exams && payload.exams.length > 0) {
    nextDb.exams = payload.exams.map((e) => ({
      id: e.id,
      classId: e.classId,
      name: e.name,
      maxMarks: e.maxMarks,
      examType: e.examType,
      date: e.dateIso
    }));
  }

  if (payload.marks && payload.marks.length > 0) {
    nextDb.marks = payload.marks.map((m) => ({
      examId: m.examId,
      studentId: m.studentId,
      marksObtained: m.marksObtained
    }));
  }

  if (payload.attendance && payload.attendance.length > 0) {
    nextDb.attendance = nextDb.attendance || {};
    payload.attendance.forEach((rec) => {
      const key = `${rec.dateIso}_${rec.classId}`;
      if (!nextDb.attendance[key]) nextDb.attendance[key] = {};
      nextDb.attendance[key][rec.studentId] = rec.status;
    });
  }

  if (Array.isArray(payload.notices)) {
    nextDb.notices = payload.notices;
  }

  return ensureDbIntegrity(nextDb).db;
}

export function buildStudentPassPayload(db: AttendMarkDb, student: Student): StudentPassPayload {
  const cls: ClassRoom = db.classes.find((c) => c.id === student.classId) ||
    db.classes[0] || {
      id: student.classId,
      name: 'Class',
      section: 'A',
      academicYear: '2024-2025'
    };

  const classId = cls.id;
  const classStudents = db.students.filter((s) => s.classId === classId);
  const classExams = db.exams.filter((e) => e.classId === classId);

  const studentExamRecords = classExams.map((ex) => {
    const marksMap: Record<string, number> = {};
    db.marks
      .filter((m) => m.examId === ex.id)
      .forEach((m) => {
        marksMap[m.studentId] = m.marksObtained;
      });
    const ranked = classStudents
      .map((cs) => ({
        id: cs.id,
        score: marksMap[cs.id] !== undefined ? marksMap[cs.id] : 0
      }))
      .sort((a, b) => b.score - a.score);
    const rankIdx = ranked.findIndex((r) => r.id === student.id);
    const myScore = marksMap[student.id] !== undefined ? marksMap[student.id] : 0;
    return {
      examId: ex.id,
      marksObtained: myScore,
      rank: rankIdx >= 0 ? rankIdx + 1 : 1,
      totalStudents: Math.max(1, classStudents.length)
    };
  });

  const overallTotals = classStudents
    .map((cs) => {
      let sum = 0;
      classExams.forEach((ex) => {
        const m = db.marks.find((mk) => mk.examId === ex.id && mk.studentId === cs.id);
        sum += m ? Number(m.marksObtained) || 0 : 0;
      });
      return { id: cs.id, sum };
    })
    .sort((a, b) => b.sum - a.sum);

  const overallRank = Math.max(1, overallTotals.findIndex((o) => o.id === student.id) + 1);

  const studentAttendance: Record<string, AttendanceStatus> = {};
  Object.keys(db.attendance || {}).forEach((key) => {
    if (key.endsWith(`_${classId}`) && db.attendance[key][student.id]) {
      const dateIso = key.split('_')[0];
      studentAttendance[dateIso] = db.attendance[key][student.id];
    }
  });

  const classNotices = (db.notices || []).filter((n) => !n.classId || n.classId === classId);

  return {
    type: 'attendmark_student_pass_v2',
    workspaceCode: db.profile.workspaceCode || '',
    exportedAt: Date.now(),
    teacher: {
      fullName: db.profile.fullName || 'Class Teacher',
      email: db.profile.email || '',
      schoolName: db.profile.schoolName || 'AttendMark Academy',
      designation: db.profile.designation || '',
      phoneE164: db.profile.phoneE164 || ''
    },
    classInfo: cls,
    student: {
      id: student.id,
      classId: student.classId,
      name: student.name,
      rollNo: student.rollNo,
      uniqueCode: student.uniqueCode,
      guardianName: student.guardianName || '',
      guardianPhoneE164: student.guardianPhoneE164 || '',
      notes: student.notes || ''
    },
    exams: classExams,
    studentMarks: studentExamRecords,
    overallRank,
    totalStudents: Math.max(1, classStudents.length),
    studentAttendance,
    notices: classNotices
  };
}

function passPayloadToEnrollment(pass: StudentPassPayload): StudentTeacherEnrollment {
  const examRanksByExamId: Record<string, number> = {};
  (pass.studentMarks || []).forEach((sm) => {
    examRanksByExamId[sm.examId] = sm.rank || 1;
  });
  return {
    passDocId: (pass.passDocId || pass.student.uniqueCode || '').trim().toUpperCase(),
    workspaceCode: (pass.workspaceCode || '').trim().toUpperCase(),
    student: {
      ...pass.student,
      whatsappConsent: true
    },
    cls: pass.classInfo || {
      id: pass.student.classId,
      name: 'Class',
      section: 'A',
      academicYear: '2024-2025'
    },
    teacher: pass.teacher || {
      fullName: 'Class Teacher',
      schoolName: 'AttendMark Academy',
      designation: '',
      phoneE164: ''
    },
    exams: pass.exams || [],
    marks: (pass.studentMarks || []).map((sm) => ({
      examId: sm.examId,
      studentId: pass.student.id,
      marksObtained: sm.marksObtained,
      rank: sm.rank || 1,
      totalStudents: pass.totalStudents || 1
    })),
    attendanceByDate: pass.studentAttendance || {},
    notices: pass.notices || [],
    overallRank: pass.overallRank || 1,
    totalStudents: pass.totalStudents || 1,
    examRanksByExamId,
    activeMeeting: pass.activeMeeting ?? null,
    exportedAt: pass.exportedAt
  };
}

function dbStudentToEnrollment(targetDb: AttendMarkDb, student: Student): StudentTeacherEnrollment {
  const cls: ClassRoom = targetDb.classes.find((c) => c.id === student.classId) || {
    id: student.classId,
    name: 'Class',
    section: 'A',
    academicYear: '2024-2025'
  };
  const classStudents = targetDb.students.filter((s) => s.classId === cls.id);
  const exams = targetDb.exams.filter((e) => e.classId === cls.id);
  const marks = targetDb.marks.filter((m) => m.studentId === student.id);

  const examRanksByExamId: Record<string, number> = {};
  exams.forEach((ex) => {
    const map: Record<string, number> = {};
    targetDb.marks
      .filter((m) => m.examId === ex.id)
      .forEach((m) => {
        map[m.studentId] = m.marksObtained;
      });
    const sorted = classStudents
      .map((cs) => ({
        id: cs.id,
        score: map[cs.id] !== undefined ? map[cs.id] : 0
      }))
      .sort((a, b) => b.score - a.score);
    const idx = sorted.findIndex((r) => r.id === student.id);
    examRanksByExamId[ex.id] = idx >= 0 ? idx + 1 : 1;
  });

  const overallTotals = classStudents
    .map((cs) => {
      let sum = 0;
      exams.forEach((ex) => {
        const m = targetDb.marks.find((mk) => mk.examId === ex.id && mk.studentId === cs.id);
        sum += m ? Number(m.marksObtained) || 0 : 0;
      });
      return { id: cs.id, sum };
    })
    .sort((a, b) => b.sum - a.sum);

  const overallRank = Math.max(1, overallTotals.findIndex((o) => o.id === student.id) + 1);

  const attendanceByDate: Record<string, AttendanceStatus> = {};
  Object.keys(targetDb.attendance || {}).forEach((key) => {
    if (key.endsWith(`_${cls.id}`) && targetDb.attendance[key][student.id]) {
      const dateIso = key.split('_')[0];
      attendanceByDate[dateIso] = targetDb.attendance[key][student.id];
    }
  });

  const notices = (targetDb.notices || []).filter((n) => !n.classId || n.classId === cls.id);

  return {
    passDocId: (student.uniqueCode || '').trim().toUpperCase(),
    workspaceCode: (targetDb.profile.workspaceCode || '').trim().toUpperCase(),
    student,
    cls,
    teacher: targetDb.profile,
    exams,
    marks,
    attendanceByDate,
    notices,
    overallRank,
    totalStudents: Math.max(1, classStudents.length),
    examRanksByExamId,
    activeMeeting: null
  };
}

export function buildStudentPortalContext(
  session: AppSession | null,
  db: AttendMarkDb,
  savedAccounts: SavedTeacherAccount[] = []
): StudentPortalContext | null {
  if (!session || session.role !== 'student') return null;

  const cleanCode = (session.uniqueCode || '').trim().toUpperCase();
  const enrollments: StudentTeacherEnrollment[] = [];
  const seenKeys = new Set<string>();

  const pushEnrollment = (enr: StudentTeacherEnrollment) => {
    const wsKey = (enr.workspaceCode || '').trim().toUpperCase();
    const emailKey = normalizeTeacherEmail(enr.teacher?.email);
    const dedupeKey = wsKey ? `WS:${wsKey}` : emailKey ? `MAIL:${emailKey}` : `DOC:${enr.passDocId}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    enrollments.push(enr);
  };

  if (session.source === 'pass' || session.source === 'cloud') {
    const passes = getStoredStudentPasses(cleanCode || undefined);
    passes.forEach((p) => pushEnrollment(passPayloadToEnrollment(p)));
  }

  // Merge any local saved teacher accounts containing this student (works offline / same browser)
  const localSources: AttendMarkDb[] = [db, ...savedAccounts.map((a) => a.data)];
  localSources.forEach((srcDb) => {
    const stu = (srcDb.students || []).find(
      (s) =>
        (cleanCode && (s.uniqueCode || '').trim().toUpperCase() === cleanCode) ||
        (session.source === 'db' && s.id === session.studentId)
    );
    if (stu) {
      pushEnrollment(dbStudentToEnrollment(srcDb, stu));
    }
  });

  if (enrollments.length === 0) return null;

  const targetWs = (session.workspaceCode || '').trim().toUpperCase();
  const selected =
    (targetWs &&
      enrollments.find((e) => e.workspaceCode === targetWs || e.passDocId === targetWs)) ||
    enrollments[0];

  return {
    passDocId: selected.passDocId,
    student: selected.student,
    cls: selected.cls,
    teacher: selected.teacher,
    exams: selected.exams,
    marks: selected.marks,
    attendanceByDate: selected.attendanceByDate,
    notices: selected.notices,
    overallRank: selected.overallRank,
    totalStudents: selected.totalStudents,
    examRanksByExamId: selected.examRanksByExamId,
    workspaceCode: selected.workspaceCode,
    activeMeeting: selected.activeMeeting ?? null,
    teachers: enrollments
  };
}
