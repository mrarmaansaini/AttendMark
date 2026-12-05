import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { auth, firestore, handleFirestoreError, OperationType } from '../firebase';
import {
  AttendMarkDb,
  DeviceAccountType,
  DeviceSessionDoc,
  Student,
  StudentAuthDoc,
  StudentAuthMethod,
  StudentPassPayload,
  SyncStatus,
  TeacherProfile
} from '../types/attendmark';
import {
  generateWorkspaceCode,
  hashStudentPin,
  hashStudentRoll,
  hashStudentSetupCode,
  hashTeacherEmail,
  hashTeacherPin,
  isValidTeacherEmail,
  normalizeTeacherEmail,
  normalizeWorkspaceCode
} from './attendmarkHelpers';
import {
  buildStudentPassPayload,
  ensureDbIntegrity,
  getStoredStudentPasses,
  removeStoredStudentPassByDocId,
  saveStoredStudentPass,
  saveStoredStudentPasses,
  upsertStoredStudentPass
} from './storage';
import {
  buildDeviceSessionKey,
  claimLocalDeviceLockFallback,
  clearLocalStudentAuthRecord,
  clearLocalStudentDeviceKey,
  formatRemainingCooldown,
  getFriendlyDeviceLabel,
  getLocalStudentAuthRecord,
  getOrCreateDeviceId,
  registerStudentDeviceCredential,
  releaseLocalDeviceLockFallback,
  saveLocalStudentAuthRecord,
  subscribeLocalDeviceLockFallback,
  verifyStudentDeviceCredential
} from './studentSecurity';

const STUDENT_CODE_REGEX = /^AM-[A-Z0-9]{4,16}$/;
const STUDENT_PASS_DOC_REGEX = /^AM-[A-Z0-9]{4,21}$/;
const WORKSPACE_CODE_REGEX = /^[A-Z0-9_-]{6,32}$/;
const STUDENT_LOCKOUT_MS = 5 * 60 * 1000;
const MAX_MULTI_TEACHER_SLOTS = 12;
const PASS_SLOTS_STORAGE_KEY = 'attendmark_pass_slots_v1';
const syncedStudentAuthCache = new Map<string, string>();
const verifiedPassSlotCache = new Map<string, string>();

function loadPersistedSlotMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PASS_SLOTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function getCachedPassSlot(workspaceCode: string, baseCode: string): string | null {
  const key = `${workspaceCode}::${baseCode}`;
  const mem = verifiedPassSlotCache.get(key);
  if (mem) return mem;
  const persisted = loadPersistedSlotMap()[key];
  if (persisted && STUDENT_PASS_DOC_REGEX.test(persisted)) {
    verifiedPassSlotCache.set(key, persisted);
    return persisted;
  }
  return null;
}

function setCachedPassSlot(workspaceCode: string, baseCode: string, docId: string): void {
  const key = `${workspaceCode}::${baseCode}`;
  verifiedPassSlotCache.set(key, docId);
  try {
    const map = loadPersistedSlotMap();
    map[key] = docId;
    localStorage.setItem(PASS_SLOTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota error
  }
}

function clearCachedPassSlot(workspaceCode: string, baseCode: string): void {
  const key = `${workspaceCode}::${baseCode}`;
  verifiedPassSlotCache.delete(key);
  try {
    const map = loadPersistedSlotMap();
    if (key in map) {
      delete map[key];
      localStorage.setItem(PASS_SLOTS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore
  }
}

export function getResolvedStudentPassDocId(workspaceCode: string, uniqueCode: string): string {
  const cleanCode = (uniqueCode || '').trim().toUpperCase();
  const cleanWs = normalizeWorkspaceCode(workspaceCode);
  if (!cleanWs || !cleanCode) return cleanCode;
  return getCachedPassSlot(cleanWs, cleanCode) || cleanCode;
}

function buildPassSlotCandidateId(baseCode: string, slotIndex: number): string {
  if (slotIndex <= 0) return baseCode;
  return `${baseCode}M${slotIndex + 1}`;
}

export async function resolveStudentPassDocIdForWorkspace(
  workspaceCode: string,
  baseCode: string,
  allowClaimNewSlot = true
): Promise<{ passDocId: string; isPrimarySlot: boolean; ownedByCurrentWorkspace: boolean } | null> {
  const cleanCode = (baseCode || '').trim().toUpperCase();
  const cleanWs = normalizeWorkspaceCode(workspaceCode);
  if (!STUDENT_CODE_REGEX.test(cleanCode) || !WORKSPACE_CODE_REGEX.test(cleanWs)) return null;

  const memKey = `${cleanWs}::${cleanCode}`;
  const inMem = verifiedPassSlotCache.get(memKey);
  if (inMem) {
    return {
      passDocId: inMem,
      isPrimarySlot: inMem === cleanCode,
      ownedByCurrentWorkspace: true
    };
  }

  const cached = getCachedPassSlot(cleanWs, cleanCode);
  if (cached) {
    try {
      const snap = await getDoc(doc(firestore, 'studentPasses', cached));
      if (!snap.exists()) {
        if (allowClaimNewSlot && cached === cleanCode) {
          return { passDocId: cached, isPrimarySlot: true, ownedByCurrentWorkspace: true };
        }
      } else if (String(snap.data().workspaceCode || '').toUpperCase() === cleanWs) {
        verifiedPassSlotCache.set(memKey, cached);
        return {
          passDocId: cached,
          isPrimarySlot: cached === cleanCode,
          ownedByCurrentWorkspace: true
        };
      } else {
        clearCachedPassSlot(cleanWs, cleanCode);
      }
    } catch {
      // Fall through to probing
    }
  }

  for (let idx = 0; idx < MAX_MULTI_TEACHER_SLOTS; idx++) {
    const candidateId = buildPassSlotCandidateId(cleanCode, idx);
    if (!STUDENT_PASS_DOC_REGEX.test(candidateId)) continue;
    try {
      const snap = await getDoc(doc(firestore, 'studentPasses', candidateId));
      if (!snap.exists()) {
        if (!allowClaimNewSlot) return null;
        setCachedPassSlot(cleanWs, cleanCode, candidateId);
        return {
          passDocId: candidateId,
          isPrimarySlot: idx === 0,
          ownedByCurrentWorkspace: true
        };
      }
      const existingWs = normalizeWorkspaceCode(String(snap.data().workspaceCode || ''));
      if (existingWs === cleanWs) {
        setCachedPassSlot(cleanWs, cleanCode, candidateId);
        return {
          passDocId: candidateId,
          isPrimarySlot: idx === 0,
          ownedByCurrentWorkspace: true
        };
      }
    } catch {
      // Try next slot if transient error
    }
  }

  return null;
}

export async function inspectStudentIdInCloud(
  uniqueCode: string,
  currentWorkspaceCode?: string
): Promise<{
  existsInCloud: boolean;
  ownedByOtherWorkspace: boolean;
  ownerTeacherName?: string;
  existingStudentName?: string;
  activated: boolean;
}> {
  const cleanCode = (uniqueCode || '').trim().toUpperCase();
  const cleanWs = normalizeWorkspaceCode(currentWorkspaceCode);
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    return { existsInCloud: false, ownedByOtherWorkspace: false, activated: false };
  }

  let primaryOwnerWs = '';
  let ownerTeacherName: string | undefined;
  let existingStudentName: string | undefined;
  let hasAnyActiveSlot = false;
  let slot0Exists = false;

  for (let idx = 0; idx < MAX_MULTI_TEACHER_SLOTS; idx++) {
    const docId = buildPassSlotCandidateId(cleanCode, idx);
    if (!STUDENT_PASS_DOC_REGEX.test(docId)) continue;
    try {
      const snap = await getDoc(doc(firestore, 'studentPasses', docId));
      if (!snap.exists()) break;
      const data = snap.data();
      if (idx === 0) {
        slot0Exists = true;
        primaryOwnerWs = normalizeWorkspaceCode(String(data.workspaceCode || ''));
        ownerTeacherName = String(data.teacher?.fullName || '');
        existingStudentName = String(data.student?.name || '');
      }
      if (data.revoked !== true) {
        const stuCode = String(data.student?.uniqueCode || '').trim().toUpperCase();
        if (stuCode === cleanCode) {
          hasAnyActiveSlot = true;
          if (!primaryOwnerWs) {
            primaryOwnerWs = normalizeWorkspaceCode(String(data.workspaceCode || ''));
          }
          if (!ownerTeacherName) ownerTeacherName = String(data.teacher?.fullName || '');
          if (!existingStudentName) existingStudentName = String(data.student?.name || '');
        }
      }
    } catch {
      break;
    }
  }

  let activated = false;
  try {
    const authSnap = await getDoc(doc(firestore, 'studentAuth', cleanCode));
    if (authSnap.exists()) {
      activated = authSnap.data().activated === true;
    }
  } catch {
    // Ignore pending rules
  }

  const existsInCloud = slot0Exists || hasAnyActiveSlot;
  const ownedByOtherWorkspace = Boolean(
    existsInCloud && cleanWs && primaryOwnerWs && primaryOwnerWs !== cleanWs
  );

  return {
    existsInCloud,
    ownedByOtherWorkspace,
    ownerTeacherName,
    existingStudentName,
    activated
  };
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    code.endsWith('/permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission_denied')
  );
}

export function formatCloudErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Cloud sync error.');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      const inner = parsed.error;
      if (
        inner.toLowerCase().includes('offline') ||
        inner.toLowerCase().includes('unavailable') ||
        inner.toLowerCase().includes('network')
      ) {
        return 'Cloud database is temporarily unreachable. Working in offline cache mode until connection returns.';
      }
      return inner;
    }
  } catch {
    // Not JSON
  }
  if (
    raw.toLowerCase().includes('offline') ||
    raw.toLowerCase().includes('unavailable')
  ) {
    return 'Cloud database is temporarily unreachable. Working in offline cache mode until connection returns.';
  }
  return raw;
}

function truncate(val: string | undefined | null, max: number): string {
  const s = String(val || '').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function sanitizeProfileForCloud(profile: TeacherProfile) {
  return {
    fullName: truncate(profile.fullName || 'Teacher', 120) || 'Teacher',
    email: truncate(normalizeTeacherEmail(profile.email), 160),
    phoneE164: truncate(profile.phoneE164, 32),
    schoolName: truncate(profile.schoolName, 160),
    designation: truncate(profile.designation, 120),
    preferredWhatsAppApp: truncate(profile.preferredWhatsAppApp || 'com.whatsapp', 64),
    lowAttendanceThreshold:
      typeof profile.lowAttendanceThreshold === 'number' &&
      !Number.isNaN(profile.lowAttendanceThreshold)
        ? Math.min(100, Math.max(0, profile.lowAttendanceThreshold))
        : 75
  };
}

function buildWorkspaceDocumentData(
  db: AttendMarkDb,
  workspaceCode: string,
  emailHash: string,
  pinHash: string,
  pinAuthProof: string,
  isCreate: boolean
) {
  const cleanDb = ensureDbIntegrity(db).db;
  const boundedClasses = cleanDb.classes.slice(0, 50);
  const boundedStudents = cleanDb.students.slice(0, 500);
  const boundedExams = cleanDb.exams.slice(0, 200);
  const boundedMarks = cleanDb.marks.slice(0, 2000);
  const boundedNotices = cleanDb.notices.slice(0, 200);

  return {
    workspaceCode,
    teacherEmail: truncate(normalizeTeacherEmail(cleanDb.profile.email), 160),
    emailHash,
    pinHash,
    pinAuthProof,
    hasPin: pinHash.length > 0,
    version: '3.0',
    profile: sanitizeProfileForCloud(cleanDb.profile),
    activeClassId: truncate(cleanDb.activeClassId, 64),
    classes: boundedClasses,
    students: boundedStudents,
    exams: boundedExams,
    marks: boundedMarks,
    attendance: cleanDb.attendance || {},
    notices: boundedNotices,
    updatedAt: serverTimestamp(),
    ...(isCreate ? { createdAt: serverTimestamp() } : {})
  };
}

function buildTeacherIndexData(
  db: AttendMarkDb,
  workspaceCode: string,
  emailHash: string,
  pinHash: string,
  pinAuthProof: string,
  isCreate: boolean
) {
  return {
    emailHash,
    workspaceCode,
    pinHash,
    pinAuthProof,
    hasPin: pinHash.length > 0,
    teacherName: truncate(db.profile.fullName || 'Teacher', 120) || 'Teacher',
    schoolName: truncate(db.profile.schoolName || '', 160),
    updatedAt: serverTimestamp(),
    ...(isCreate ? { createdAt: serverTimestamp() } : {})
  };
}

function buildCloudStudentPassData(
  db: AttendMarkDb,
  workspaceCode: string,
  pinAuthProof: string,
  pass: StudentPassPayload,
  revoked = false,
  passDocId?: string
) {
  const resolvedDocId = (passDocId || pass.student.uniqueCode).trim().toUpperCase();
  return {
    type: 'attendmark_student_pass_v2',
    workspaceCode,
    pinAuthProof,
    uniqueCode: resolvedDocId,
    revoked,
    exportedAt: pass.exportedAt,
    teacher: {
      fullName: truncate(db.profile.fullName || 'Class Teacher', 120),
      email: truncate(normalizeTeacherEmail(db.profile.email), 160),
      schoolName: truncate(db.profile.schoolName || 'AttendMark Academy', 160),
      designation: truncate(db.profile.designation || '', 120),
      phoneE164: truncate(db.profile.phoneE164 || '', 32)
    },
    classInfo: pass.classInfo,
    student: {
      ...pass.student,
      uniqueCode: pass.student.uniqueCode.trim().toUpperCase()
    },
    exams: (pass.exams || []).slice(0, 200),
    studentMarks: (pass.studentMarks || []).slice(0, 200),
    overallRank: Math.max(1, pass.overallRank || 1),
    totalStudents: Math.max(1, pass.totalStudents || 1),
    studentAttendance: pass.studentAttendance || {},
    notices: (pass.notices || []).slice(0, 200),
    updatedAt: serverTimestamp()
  };
}

async function syncStudentPassesToCloud(
  db: AttendMarkDb,
  workspaceCode: string,
  pinAuthProof: string,
  revokedCodes: string[] = []
): Promise<void> {
  const validStudents = db.students
    .filter((s) => STUDENT_CODE_REGEX.test((s.uniqueCode || '').trim().toUpperCase()))
    .slice(0, 500);

  const resolvedOps: Array<{
    code: string;
    baseCode: string;
    isPrimarySlot: boolean;
    student: Student;
    data: Record<string, unknown>;
  }> = [];

  for (let i = 0; i < validStudents.length; i += 10) {
    const chunk = validStudents.slice(i, i + 10);
    const chunkResults = await Promise.all(
      chunk.map(async (stu) => {
        const baseCode = stu.uniqueCode.trim().toUpperCase();
        const slot = await resolveStudentPassDocIdForWorkspace(workspaceCode, baseCode, true);
        if (!slot) return null;

        const pass = buildStudentPassPayload(db, stu);
        if (slot.isPrimarySlot && !stu.linkedExisting && stu.setupCode) {
          const [rollNoHash, setupCodeHash] = await Promise.all([
            hashStudentRoll(baseCode, stu.rollNo),
            hashStudentSetupCode(baseCode, stu.setupCode)
          ]);
          pass.student.rollNoHash = rollNoHash;
          pass.student.setupCodeHash = setupCodeHash;
        } else {
          // Linked multi-teacher enrollment: never overwrite primary student's Security Code or Roll verification
          pass.student.rollNoHash = '';
          pass.student.setupCodeHash = '';
        }

        return {
          code: slot.passDocId,
          baseCode,
          isPrimarySlot: slot.isPrimarySlot,
          student: stu,
          data: buildCloudStudentPassData(db, workspaceCode, pinAuthProof, pass, false, slot.passDocId)
        };
      })
    );
    chunkResults.forEach((item) => {
      if (item) resolvedOps.push(item);
    });
  }

  const activeSet = new Set(resolvedOps.map((o) => o.baseCode));
  const uniqueRevokeBases = Array.from(
    new Set(
      revokedCodes
        .map((c) => c.trim().toUpperCase())
        .filter((c) => STUDENT_CODE_REGEX.test(c) && !activeSet.has(c))
    )
  );

  for (const oldBaseCode of uniqueRevokeBases) {
    const ownedSlot = await resolveStudentPassDocIdForWorkspace(workspaceCode, oldBaseCode, false);
    if (!ownedSlot) continue;
    resolvedOps.push({
      code: ownedSlot.passDocId,
      baseCode: oldBaseCode,
      isPrimarySlot: ownedSlot.isPrimarySlot,
      student: {
        id: 'revoked',
        classId: 'revoked',
        name: 'Revoked Student Access',
        rollNo: '-',
        uniqueCode: oldBaseCode,
        guardianName: '',
        guardianPhoneE164: '',
        whatsappConsent: false,
        notes: ''
      },
      data: {
        type: 'attendmark_student_pass_v2',
        workspaceCode,
        pinAuthProof,
        uniqueCode: ownedSlot.passDocId,
        revoked: true,
        exportedAt: Date.now(),
        teacher: {
          fullName: truncate(db.profile.fullName || 'Class Teacher', 120),
          email: truncate(normalizeTeacherEmail(db.profile.email), 160),
          schoolName: truncate(db.profile.schoolName || '', 160),
          designation: '',
          phoneE164: ''
        },
        classInfo: { id: 'revoked', name: 'Revoked', section: '', academicYear: '' },
        student: {
          id: 'revoked',
          classId: 'revoked',
          name: 'Revoked Student Access',
          rollNo: '-',
          uniqueCode: oldBaseCode,
          guardianName: '',
          guardianPhoneE164: '',
          notes: ''
        },
        exams: [],
        studentMarks: [],
        overallRank: 1,
        totalStudents: 1,
        studentAttendance: {},
        notices: [],
        updatedAt: serverTimestamp()
      }
    });
  }

  // Chunk into batches of <= 400 writes (Firestore batch cap is 500)
  for (let i = 0; i < resolvedOps.length; i += 400) {
    const chunk = resolvedOps.slice(i, i + 400);
    const batch = writeBatch(firestore);
    chunk.forEach((item) => {
      const ref = doc(firestore, 'studentPasses', item.code);
      batch.set(ref, item.data, { merge: true });
    });
    try {
      await batch.commit();
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        // Fallback per doc so a single slot collision never breaks the entire roster sync
        await Promise.all(
          chunk.map(async (item) => {
            try {
              await setDoc(doc(firestore, 'studentPasses', item.code), item.data, { merge: true });
            } catch {
              clearCachedPassSlot(workspaceCode, item.baseCode);
            }
          })
        );
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'studentPasses');
      }
    }
  }

  // Maintain studentAuth ONLY for students owned by this primary workspace without modifying existing setupCodeHash
  const authCandidates = resolvedOps.filter(
    (op) =>
      op.isPrimarySlot &&
      !op.student.linkedExisting &&
      op.student.id !== 'revoked' &&
      op.student.setupCode
  );

  for (let i = 0; i < authCandidates.length; i += 10) {
    const chunk = authCandidates.slice(i, i + 10);
    await Promise.all(
      chunk.map(async (item) => {
        const stu = item.student;
        const code = item.baseCode;
        const cacheKey = `${stu.rollNo}|${stu.setupCode || ''}|${pinAuthProof}`;
        if (syncedStudentAuthCache.get(code) === cacheKey) return;

        const rollNoHash = await hashStudentRoll(code, stu.rollNo);
        const setupCodeHash = await hashStudentSetupCode(code, stu.setupCode || '');
        const authRef = doc(firestore, 'studentAuth', code);
        try {
          const snap = await getDoc(authRef);
          if (!snap.exists()) {
            await setDoc(authRef, {
              uniqueCode: code,
              workspaceCode,
              pinAuthProof,
              rollNoHash,
              setupCodeHash,
              activated: false,
              authMethod: 'none',
              pinHash: '',
              webAuthnCredentialId: '',
              webAuthnPublicKey: '',
              deviceKeyPublicKey: '',
              failedAttempts: 0,
              lockUntil: 0,
              lastMethodLabel: 'Unclaimed',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
          } else {
            const existing = snap.data();
            if (normalizeWorkspaceCode(String(existing.workspaceCode || '')) === workspaceCode) {
              const updates: Record<string, unknown> = {};
              if (existing.rollNoHash !== rollNoHash) {
                updates.rollNoHash = rollNoHash;
              }
              if (!existing.activated && !existing.setupCodeHash && setupCodeHash) {
                updates.setupCodeHash = setupCodeHash;
              }
              if (Object.keys(updates).length > 0) {
                updates.pinAuthProof = pinAuthProof;
                updates.updatedAt = serverTimestamp();
                await updateDoc(authRef, updates);
              }
            }
          }
          syncedStudentAuthCache.set(code, cacheKey);
        } catch {
          // Non-fatal if rule deploy pending or offline
        }
      })
    );
  }
}

export async function prepareTeacherAuthForVerification(
  emailInput: string,
  pinInput: string
): Promise<void> {
  const email = normalizeTeacherEmail(emailInput);
  if (!isValidTeacherEmail(email)) {
    throw new Error('Please enter a valid Teacher Email ID.');
  }
  const rawPin = pinInput.trim();
  if (rawPin.length < 6) {
    throw new Error('Please choose a Teacher Password / PIN of at least 6 characters.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('An internet connection is required to verify your Email ID.');
  }

  const emailHash = await hashTeacherEmail(email);
  const indexRef = doc(firestore, 'teacherIndex', emailHash);
  const existingIndex = await getDoc(indexRef).catch((err) => {
    handleFirestoreError(err, OperationType.GET, `teacherIndex/${emailHash}`);
    return null;
  });
  if (existingIndex && existingIndex.exists()) {
    throw new Error(
      'A cloud workspace already exists for this Teacher Email ID. Please use Sign In instead.'
    );
  }

  if (auth.currentUser && auth.currentUser.email?.toLowerCase() === email) {
    return;
  }

  try {
    await createUserWithEmailAndPassword(auth, email, rawPin);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password Sign-In must be enabled in Firebase Console (Authentication -> Sign-in method -> Email/Password).'
      );
    }
    if (code === 'auth/email-already-in-use') {
      try {
        await signInWithEmailAndPassword(auth, email, rawPin);
      } catch {
        throw new Error(
          'An account with this Email ID already exists. Please Sign In or use Forgot Password.'
        );
      }
    } else if (code === 'auth/weak-password') {
      throw new Error('Password / PIN must be at least 6 characters.');
    } else {
      throw new Error(formatCloudErrorMessage(err));
    }
  }
}

export async function ensureFirebaseAuthSession(
  emailInput: string,
  pinInput?: string
): Promise<void> {
  const cleanEmail = normalizeTeacherEmail(emailInput);
  if (!isValidTeacherEmail(cleanEmail)) {
    throw new Error('A valid Teacher Email ID is required before verification.');
  }
  if (auth.currentUser && auth.currentUser.email?.toLowerCase() === cleanEmail) {
    return;
  }
  const cleanPin = (pinInput || '').trim();
  if (cleanPin.length < 6) {
    throw new Error(
      'Set a Password / PIN (min 6 characters) or sign in online first so OTP verification can authenticate your account.'
    );
  }
  try {
    await signInWithEmailAndPassword(auth, cleanEmail, cleanPin);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
      try {
        await createUserWithEmailAndPassword(auth, cleanEmail, cleanPin);
        return;
      } catch {
        throw new Error('Unable to authenticate this account for OTP verification. Please check your password.');
      }
    }
    throw new Error(formatCloudErrorMessage(err));
  }
}

export async function registerCloudWorkspace(db: AttendMarkDb): Promise<{
  workspaceCode: string;
  db: AttendMarkDb;
}> {
  const email = normalizeTeacherEmail(db.profile.email);
  if (!isValidTeacherEmail(email)) {
    throw new Error('A valid Teacher Email ID is required for cloud sync.');
  }

  const rawPin = (db.profile.teacherPin || '').trim();
  if (rawPin.length < 6) {
    throw new Error('Please choose a Teacher Password / PIN of at least 6 characters.');
  }

  // Register teacher credentials in Firebase Auth if not already active from the verification step
  if (!auth.currentUser || auth.currentUser.email?.toLowerCase() !== email) {
    try {
      await createUserWithEmailAndPassword(auth, email, rawPin);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        throw new Error(
          'Email/Password Sign-In must be enabled in Firebase Console (Authentication -> Sign-in method -> Email/Password) before creating accounts with email reset support.'
        );
      }
      if (code === 'auth/email-already-in-use') {
        try {
          await signInWithEmailAndPassword(auth, email, rawPin);
        } catch {
          throw new Error(
            'An account with this Email ID already exists. Please Sign In or use Forgot Password.'
          );
        }
      } else if (code === 'auth/weak-password') {
        throw new Error('Password / PIN must be at least 6 characters.');
      } else {
        throw new Error(formatCloudErrorMessage(err));
      }
    }
  }

  const emailHash = await hashTeacherEmail(email);
  const indexRef = doc(firestore, 'teacherIndex', emailHash);
  try {
    const existingIndex = await getDoc(indexRef);
    if (existingIndex.exists()) {
      throw new Error(
        'A cloud workspace already exists for this Teacher Email ID. Use Sign In to connect this device.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, `teacherIndex/${emailHash}`);
  }

  let workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  if (!WORKSPACE_CODE_REGEX.test(workspaceCode)) {
    workspaceCode = generateWorkspaceCode();
  }

  // Ensure generated workspaceCode is unused
  for (let attempt = 0; attempt < 5; attempt++) {
    const wsSnap = await getDoc(doc(firestore, 'workspaces', workspaceCode));
    if (!wsSnap.exists()) break;
    workspaceCode = generateWorkspaceCode();
  }

  const nextDb: AttendMarkDb = {
    ...ensureDbIntegrity(db).db,
    profile: {
      ...db.profile,
      email,
      workspaceCode
    }
  };

  const pinHash = await hashTeacherPin(email, nextDb.profile.teacherPin);
  const wsData = buildWorkspaceDocumentData(nextDb, workspaceCode, emailHash, pinHash, pinHash, true);
  const idxData = buildTeacherIndexData(nextDb, workspaceCode, emailHash, pinHash, pinHash, true);

  const batch = writeBatch(firestore);
  batch.set(doc(firestore, 'workspaces', workspaceCode), wsData);
  batch.set(indexRef, idxData);

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${workspaceCode}`);
  }

  await syncStudentPassesToCloud(nextDb, workspaceCode, pinHash);
  await claimDeviceSession({
    accountType: 'teacher',
    identifier: emailHash,
    workspaceCode,
    pinAuthProof: pinHash
  });

  return { workspaceCode, db: nextDb };
}

export async function connectCloudWorkspace(params: {
  email: string;
  pin: string;
  workspaceCode?: string;
}): Promise<AttendMarkDb> {
  const cleanEmail = normalizeTeacherEmail(params.email);
  if (!isValidTeacherEmail(cleanEmail)) {
    throw new Error('Please enter a valid Teacher Email ID.');
  }

  const emailHash = await hashTeacherEmail(cleanEmail);
  let resolvedCode = normalizeWorkspaceCode(params.workspaceCode);

  if (!resolvedCode) {
    const indexPath = `teacherIndex/${emailHash}`;
    try {
      const idxSnap = await getDoc(doc(firestore, 'teacherIndex', emailHash));
      if (!idxSnap.exists()) {
        throw new Error(
          'No cloud workspace found for this Email ID. Register a new account or enter your Workspace Sync Code.'
        );
      }
      resolvedCode = normalizeWorkspaceCode(String(idxSnap.data().workspaceCode || ''));
    } catch (err) {
      if (err instanceof Error && err.message.includes('No cloud workspace found')) {
        throw err;
      }
      handleFirestoreError(err, OperationType.GET, indexPath);
    }
  }

  if (!WORKSPACE_CODE_REGEX.test(resolvedCode)) {
    throw new Error('Invalid Workspace Sync Code format.');
  }

  const wsPath = `workspaces/${resolvedCode}`;
  let wsData: Record<string, unknown> | null = null;
  try {
    const wsSnap = await getDoc(doc(firestore, 'workspaces', resolvedCode));
    if (!wsSnap.exists()) {
      throw new Error(`No cloud workspace found for code "${resolvedCode}".`);
    }
    wsData = wsSnap.data();
  } catch (err) {
    if (err instanceof Error && err.message.includes('No cloud workspace found')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, wsPath);
  }

  if (!wsData || wsData.emailHash !== emailHash) {
    throw new Error('The Teacher Email ID does not match this Workspace Sync Code.');
  }

  const candidatePin = params.pin.trim();
  const candidatePinHash = await hashTeacherPin(cleanEmail, candidatePin);

  let firebaseAuthVerified = false;
  let emailAuthEnabled = true;

  if (candidatePin) {
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, candidatePin);
      firebaseAuthVerified = true;
      if (wsData.pinHash !== candidatePinHash) {
        await cred.user.getIdToken(true).catch(() => {});
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        emailAuthEnabled = false;
      } else if (code === 'auth/too-many-requests') {
        throw new Error(
          'Too many failed login attempts. Please wait a few minutes or use Forgot Password.'
        );
      } else if (code === 'auth/user-disabled') {
        throw new Error('This teacher account has been disabled.');
      } else if (code === 'auth/network-request-failed') {
        throw new Error('Network error reaching Firebase Auth. Check your connection and try again.');
      }
    }
  }

  if (firebaseAuthVerified) {
    // Sync Firestore pinHash if the teacher recently reset their password via email link
    if (wsData.pinHash !== candidatePinHash) {
      const wsRef = doc(firestore, 'workspaces', resolvedCode);
      const idxRef = doc(firestore, 'teacherIndex', emailHash);
      const idxSnap = await getDoc(idxRef).catch(() => null);
      const batch = writeBatch(firestore);
      batch.update(wsRef, {
        pinHash: candidatePinHash,
        pinAuthProof: candidatePinHash,
        hasPin: candidatePinHash.length > 0,
        updatedAt: serverTimestamp()
      });
      if (idxSnap && idxSnap.exists()) {
        batch.update(idxRef, {
          pinHash: candidatePinHash,
          pinAuthProof: candidatePinHash,
          hasPin: candidatePinHash.length > 0,
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit().catch(() => {});
    }
  } else if (wsData.hasPin && candidatePinHash !== wsData.pinHash) {
    throw new Error(
      'Incorrect Teacher Email or Password / PIN. Please try again or request a reset link.'
    );
  } else if (emailAuthEnabled && candidatePin.length >= 6) {
    // Transparently enroll legacy workspace owner into Firebase Auth on successful PIN match
    await createUserWithEmailAndPassword(auth, cleanEmail, candidatePin).catch(() => {});
  }

  const wsCheckEmailHash = emailHash;
  try {
    await claimDeviceSession({
      accountType: 'teacher',
      identifier: wsCheckEmailHash,
      workspaceCode: resolvedCode,
      pinAuthProof: candidatePinHash
    });
  } catch (err) {
    await signOutFirebaseAuth();
    throw err;
  }

  const remoteProfile = (wsData.profile || {}) as Partial<TeacherProfile>;
  const authEmailVerified =
    Boolean(auth.currentUser?.emailVerified) &&
    auth.currentUser?.email?.toLowerCase() === cleanEmail;

  const rawStudents = Array.isArray(wsData.students) ? wsData.students : [];
  const hadMissingSetupCode = rawStudents.some(
    (s) => s && typeof s === 'object' && !String((s as { setupCode?: unknown }).setupCode || '').trim()
  );

  const hydrated = ensureDbIntegrity({
    profile: {
      fullName: remoteProfile.fullName || 'Teacher',
      email: cleanEmail,
      phoneE164: remoteProfile.phoneE164 || '',
      schoolName: remoteProfile.schoolName || '',
      designation: remoteProfile.designation || '',
      preferredWhatsAppApp: remoteProfile.preferredWhatsAppApp || 'com.whatsapp',
      teacherPin: candidatePin,
      workspaceCode: resolvedCode,
      lowAttendanceThreshold:
        typeof remoteProfile.lowAttendanceThreshold === 'number'
          ? remoteProfile.lowAttendanceThreshold
          : 75,
      emailVerified: Boolean(remoteProfile.emailVerified) || authEmailVerified,
      phoneVerified: Boolean(remoteProfile.phoneVerified),
      emailVerifiedAt:
        typeof remoteProfile.emailVerifiedAt === 'number'
          ? remoteProfile.emailVerifiedAt
          : undefined,
      phoneVerifiedAt:
        typeof remoteProfile.phoneVerifiedAt === 'number'
          ? remoteProfile.phoneVerifiedAt
          : undefined
    },
    activeClassId: typeof wsData.activeClassId === 'string' ? wsData.activeClassId : '',
    classes: Array.isArray(wsData.classes) ? wsData.classes : [],
    students: rawStudents,
    exams: Array.isArray(wsData.exams) ? wsData.exams : [],
    marks: Array.isArray(wsData.marks) ? wsData.marks : [],
    attendance:
      wsData.attendance && typeof wsData.attendance === 'object' ? wsData.attendance : {},
    notices: Array.isArray(wsData.notices) ? wsData.notices : []
  }).db;

  if (hadMissingSetupCode && hydrated.students.length > 0) {
    void pushWorkspaceToCloud(hydrated).catch(() => {});
  }

  return hydrated;
}

export async function sendTeacherPasswordResetLink(email: string): Promise<void> {
  const cleanEmail = normalizeTeacherEmail(email);
  if (!isValidTeacherEmail(cleanEmail)) {
    throw new Error('Please enter a valid registered Teacher Email ID.');
  }

  // Verify Email/Password auth provider is enabled (does not create or mutate any user)
  try {
    await signInWithEmailAndPassword(auth, cleanEmail, '__provider_probe_check__');
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email password reset is not enabled yet in Firebase Console. Enable Authentication -> Sign-in method -> Email/Password so Firebase can send secure reset links.'
      );
    }
  }

  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email password reset is not enabled yet in Firebase Console. Enable Authentication -> Sign-in method -> Email/Password.'
      );
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Please enter a valid registered Teacher Email ID.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Too many reset requests. Please wait a few minutes before trying again.');
    }
    throw new Error(formatCloudErrorMessage(err));
  }
}

export async function updateTeacherAuthPassword(newPassword: string): Promise<void> {
  const user = auth.currentUser;
  const clean = newPassword.trim();
  if (!user || clean.length < 6) return;
  await updatePassword(user, clean).catch(() => {});
}

export async function signOutFirebaseAuth(): Promise<void> {
  await signOut(auth).catch(() => {});
}

export async function pushWorkspaceToCloud(
  db: AttendMarkDb,
  options?: {
    revokedStudentCodes?: string[];
    previousPinHash?: string;
    skipStudentPasses?: boolean;
  }
): Promise<string> {
  const email = normalizeTeacherEmail(db.profile.email);
  if (!isValidTeacherEmail(email)) {
    throw new Error('Valid Teacher Email ID required before syncing.');
  }

  const emailHash = await hashTeacherEmail(email);
  let workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  const currentPinHash = await hashTeacherPin(email, db.profile.teacherPin);
  const authProof = options?.previousPinHash !== undefined ? options.previousPinHash : currentPinHash;

  if (!WORKSPACE_CODE_REGEX.test(workspaceCode)) {
    let idxSnap = null;
    try {
      idxSnap = await getDoc(doc(firestore, 'teacherIndex', emailHash));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `teacherIndex/${emailHash}`);
    }
    if (idxSnap && idxSnap.exists() && WORKSPACE_CODE_REGEX.test(String(idxSnap.data().workspaceCode || ''))) {
      workspaceCode = normalizeWorkspaceCode(String(idxSnap.data().workspaceCode));
    } else {
      const reg = await registerCloudWorkspace(db);
      return reg.workspaceCode;
    }
  }

  const wsRef = doc(firestore, 'workspaces', workspaceCode);
  const idxRef = doc(firestore, 'teacherIndex', emailHash);
  let existingWs;
  try {
    existingWs = await getDoc(wsRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `workspaces/${workspaceCode}`);
  }

  if (
    existingWs.exists() &&
    existingWs.data().hasPin &&
    existingWs.data().pinHash !== authProof &&
    auth.currentUser &&
    auth.currentUser.email?.toLowerCase() === email &&
    auth.currentUser.emailVerified
  ) {
    await auth.currentUser.getIdToken(true).catch(() => {});
  }

  if (!existingWs.exists()) {
    const wsData = buildWorkspaceDocumentData(
      db,
      workspaceCode,
      emailHash,
      currentPinHash,
      currentPinHash,
      true
    );
    const idxData = buildTeacherIndexData(
      db,
      workspaceCode,
      emailHash,
      currentPinHash,
      currentPinHash,
      true
    );
    const batch = writeBatch(firestore);
    batch.set(wsRef, wsData);
    batch.set(idxRef, idxData);
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `workspaces/${workspaceCode}`);
    }
  } else {
    const wsUpdate = buildWorkspaceDocumentData(
      db,
      workspaceCode,
      emailHash,
      currentPinHash,
      authProof,
      false
    );
    const idxUpdate = buildTeacherIndexData(
      db,
      workspaceCode,
      emailHash,
      currentPinHash,
      authProof,
      false
    );

    try {
      await updateDoc(wsRef, wsUpdate);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceCode}`);
    }

    try {
      const idxSnap = await getDoc(idxRef);
      if (idxSnap.exists()) {
        await updateDoc(idxRef, {
          pinHash: idxUpdate.pinHash,
          pinAuthProof: idxUpdate.pinAuthProof,
          hasPin: idxUpdate.hasPin,
          teacherName: idxUpdate.teacherName,
          schoolName: idxUpdate.schoolName,
          updatedAt: serverTimestamp()
        });
      } else {
        await setDoc(idxRef, buildTeacherIndexData(db, workspaceCode, emailHash, currentPinHash, currentPinHash, true));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `teacherIndex/${emailHash}`);
    }
  }

  if (!options?.skipStudentPasses) {
    await syncStudentPassesToCloud(
      db,
      workspaceCode,
      currentPinHash,
      options?.revokedStudentCodes || []
    );
  }

  return workspaceCode;
}

export async function deleteCloudWorkspace(db: AttendMarkDb): Promise<void> {
  const email = normalizeTeacherEmail(db.profile.email);
  const workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  if (!isValidTeacherEmail(email) || !WORKSPACE_CODE_REGEX.test(workspaceCode)) return;

  const emailHash = await hashTeacherEmail(email);
  const currentPinHash = await hashTeacherPin(email, db.profile.teacherPin);
  const wsRef = doc(firestore, 'workspaces', workspaceCode);
  const idxRef = doc(firestore, 'teacherIndex', emailHash);

  const wsSnap = await getDoc(wsRef);
  if (!wsSnap.exists()) return;

  // Revoke all active student passes first while workspace still validates PIN proof
  await syncStudentPassesToCloud(
    { ...db, students: [] },
    workspaceCode,
    currentPinHash,
    db.students.map((s) => s.uniqueCode)
  );

  // Clear hasPin via authenticated update, then delete
  if (wsSnap.data().hasPin) {
    await updateDoc(wsRef, {
      pinHash: '',
      pinAuthProof: currentPinHash,
      hasPin: false,
      updatedAt: serverTimestamp()
    });
    const idxSnap = await getDoc(idxRef);
    if (idxSnap.exists() && idxSnap.data().hasPin) {
      await updateDoc(idxRef, {
        pinHash: '',
        pinAuthProof: currentPinHash,
        hasPin: false,
        updatedAt: serverTimestamp()
      });
    }
  }

  await deleteDoc(idxRef).catch(() => {});
  await deleteDoc(wsRef).catch(() => {});
}

export function subscribeWorkspace(
  workspaceCode: string,
  localEmail: string,
  localPin: string,
  onRemoteUpdate: (remoteDb: AttendMarkDb, updatedMillis: number) => void,
  onStatusChange: (status: SyncStatus) => void
): Unsubscribe {
  const cleanCode = normalizeWorkspaceCode(workspaceCode);
  if (!WORKSPACE_CODE_REGEX.test(cleanCode)) {
    return () => {};
  }

  const wsPath = `workspaces/${cleanCode}`;
  return onSnapshot(
    doc(firestore, 'workspaces', cleanCode),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) {
        onStatusChange('syncing');
      } else if (snapshot.metadata.fromCache) {
        onStatusChange('offline');
      } else {
        onStatusChange('synced');
      }

      if (!snapshot.exists()) return;
      const wsData = snapshot.data();
      const updatedTs = wsData.updatedAt instanceof Timestamp ? wsData.updatedAt.toMillis() : Date.now();
      const remoteProfile = (wsData.profile || {}) as Partial<TeacherProfile>;

      const resolvedEmail = normalizeTeacherEmail(remoteProfile.email || localEmail);
      const authEmailVerified =
        Boolean(auth.currentUser?.emailVerified) &&
        auth.currentUser?.email?.toLowerCase() === resolvedEmail;

      const reconstructed = ensureDbIntegrity({
        profile: {
          fullName: remoteProfile.fullName || 'Teacher',
          email: resolvedEmail,
          phoneE164: remoteProfile.phoneE164 || '',
          schoolName: remoteProfile.schoolName || '',
          designation: remoteProfile.designation || '',
          preferredWhatsAppApp: remoteProfile.preferredWhatsAppApp || 'com.whatsapp',
          teacherPin: localPin,
          workspaceCode: cleanCode,
          lowAttendanceThreshold:
            typeof remoteProfile.lowAttendanceThreshold === 'number'
              ? remoteProfile.lowAttendanceThreshold
              : 75,
          emailVerified: Boolean(remoteProfile.emailVerified) || authEmailVerified,
          phoneVerified: Boolean(remoteProfile.phoneVerified),
          emailVerifiedAt:
            typeof remoteProfile.emailVerifiedAt === 'number'
              ? remoteProfile.emailVerifiedAt
              : undefined,
          phoneVerifiedAt:
            typeof remoteProfile.phoneVerifiedAt === 'number'
              ? remoteProfile.phoneVerifiedAt
              : undefined
        },
        activeClassId: typeof wsData.activeClassId === 'string' ? wsData.activeClassId : '',
        classes: Array.isArray(wsData.classes) ? wsData.classes : [],
        students: Array.isArray(wsData.students) ? wsData.students : [],
        exams: Array.isArray(wsData.exams) ? wsData.exams : [],
        marks: Array.isArray(wsData.marks) ? wsData.marks : [],
        attendance:
          wsData.attendance && typeof wsData.attendance === 'object' ? wsData.attendance : {},
        notices: Array.isArray(wsData.notices) ? wsData.notices : []
      }).db;

      onRemoteUpdate(reconstructed, updatedTs);
    },
    (error) => {
      const errCode = (error as { code?: string })?.code;
      if (errCode === 'unavailable') {
        onStatusChange('offline');
        return;
      }
      onStatusChange('error');
      handleFirestoreError(error, OperationType.GET, wsPath);
    }
  );
}

function parseCloudPassPayload(
  passDocId: string,
  data: Record<string, unknown>
): StudentPassPayload {
  return {
    type: 'attendmark_student_pass_v2',
    passDocId: passDocId.trim().toUpperCase(),
    workspaceCode: String(data.workspaceCode || ''),
    exportedAt: Number(data.exportedAt) || Date.now(),
    teacher: (data.teacher as StudentPassPayload['teacher']) || {
      fullName: 'Class Teacher',
      email: '',
      schoolName: 'AttendMark Academy',
      designation: '',
      phoneE164: ''
    },
    classInfo: data.classInfo as StudentPassPayload['classInfo'],
    student: data.student as StudentPassPayload['student'],
    exams: Array.isArray(data.exams) ? (data.exams as StudentPassPayload['exams']) : [],
    studentMarks: Array.isArray(data.studentMarks)
      ? (data.studentMarks as StudentPassPayload['studentMarks'])
      : [],
    overallRank: Number(data.overallRank) || 1,
    totalStudents: Number(data.totalStudents) || 1,
    studentAttendance: (data.studentAttendance as StudentPassPayload['studentAttendance']) || {},
    notices: Array.isArray(data.notices) ? (data.notices as StudentPassPayload['notices']) : [],
    activeMeeting:
      data.activeMeeting && typeof data.activeMeeting === 'object'
        ? (data.activeMeeting as StudentPassPayload['activeMeeting'])
        : null
  };
}

export async function fetchStudentPassFromCloud(
  uniqueCode: string
): Promise<{ status: 'found'; pass: StudentPassPayload } | { status: 'not_found' } | { status: 'revoked' }> {
  const cleanId = uniqueCode.trim().toUpperCase();
  if (!STUDENT_PASS_DOC_REGEX.test(cleanId)) {
    return { status: 'not_found' };
  }

  const path = `studentPasses/${cleanId}`;
  try {
    const snap = await getDoc(doc(firestore, 'studentPasses', cleanId));
    if (!snap.exists()) {
      return { status: 'not_found' };
    }
    const data = snap.data() as Record<string, unknown>;
    if (data.revoked === true) {
      return { status: 'revoked' };
    }
    const passPayload = parseCloudPassPayload(cleanId, data);
    upsertStoredStudentPass(passPayload);
    return { status: 'found', pass: passPayload };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchAllStudentPassesFromCloud(
  uniqueCode: string
): Promise<
  | { status: 'found'; passes: StudentPassPayload[]; primaryPass: StudentPassPayload | null }
  | { status: 'not_found' }
  | { status: 'revoked' }
> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    return { status: 'not_found' };
  }

  const passes: StudentPassPayload[] = [];
  const seenWorkspaces = new Set<string>();
  let primaryPass: StudentPassPayload | null = null;
  let slot0Revoked = false;

  for (let idx = 0; idx < MAX_MULTI_TEACHER_SLOTS; idx++) {
    const slotDocId = buildPassSlotCandidateId(cleanCode, idx);
    if (!STUDENT_PASS_DOC_REGEX.test(slotDocId)) continue;
    const path = `studentPasses/${slotDocId}`;
    try {
      const snap = await getDoc(doc(firestore, 'studentPasses', slotDocId));
      if (!snap.exists()) {
        break;
      }
      const data = snap.data() as Record<string, unknown>;
      if (data.revoked === true) {
        if (idx === 0) slot0Revoked = true;
        continue;
      }
      const parsed = parseCloudPassPayload(slotDocId, data);
      const stuCode = String(parsed.student?.uniqueCode || '').trim().toUpperCase();
      if (stuCode !== cleanCode) {
        continue;
      }
      if (idx === 0) {
        primaryPass = parsed;
      }
      const wsKey = normalizeWorkspaceCode(parsed.workspaceCode) || slotDocId;
      if (!seenWorkspaces.has(wsKey)) {
        seenWorkspaces.add(wsKey);
        passes.push(parsed);
      }
    } catch (err) {
      if (idx === 0) {
        handleFirestoreError(err, OperationType.GET, path);
      }
      break;
    }
  }

  if (passes.length > 0) {
    saveStoredStudentPasses(passes);
    return { status: 'found', passes, primaryPass };
  }
  if (slot0Revoked) {
    return { status: 'revoked' };
  }
  return { status: 'not_found' };
}

export function subscribeStudentPass(
  passDocId: string,
  onUpdate: (pass: StudentPassPayload) => void,
  onRevoked: () => void,
  onStatusChange: (status: SyncStatus) => void
): Unsubscribe {
  const cleanId = passDocId.trim().toUpperCase();
  if (!STUDENT_PASS_DOC_REGEX.test(cleanId)) {
    return () => {};
  }

  const path = `studentPasses/${cleanId}`;
  return onSnapshot(
    doc(firestore, 'studentPasses', cleanId),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) {
        onStatusChange('offline');
      } else {
        onStatusChange('synced');
      }

      if (!snapshot.exists()) return;
      const data = snapshot.data() as Record<string, unknown>;
      if (data.revoked === true) {
        removeStoredStudentPassByDocId(cleanId);
        onRevoked();
        return;
      }

      const passPayload = parseCloudPassPayload(cleanId, data);
      upsertStoredStudentPass(passPayload);
      onUpdate(passPayload);
    },
    (error) => {
      const errCode = (error as { code?: string })?.code;
      if (errCode === 'unavailable') {
        onStatusChange('offline');
        return;
      }
      onStatusChange('error');
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

/* ---------------- Single-Device Session Lock APIs ---------------- */

export async function claimDeviceSession(params: {
  accountType: DeviceAccountType;
  identifier: string;
  workspaceCode?: string;
  pinAuthProof?: string;
}): Promise<void> {
  const sessionKey = buildDeviceSessionKey(params.accountType, params.identifier);
  claimLocalDeviceLockFallback(sessionKey);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const myDeviceId = getOrCreateDeviceId();
  const deviceLabel = getFriendlyDeviceLabel();
  const ref = doc(firestore, 'deviceSessions', sessionKey);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as Partial<DeviceSessionDoc>;
      if (existing.active === true && existing.deviceId && existing.deviceId !== myDeviceId) {
        const activeLabel = existing.deviceLabel || 'another browser/device';
        if (params.accountType === 'teacher') {
          throw new Error(
            `This Teacher ID is already logged in on another device (${activeLabel}). Please log out from that device first.`
          );
        }
        throw new Error(
          `This Student ID is already logged in on another device (${activeLabel}). Please log out from that device first, or ask your teacher to release the device lock.`
        );
      }
      await updateDoc(ref, {
        deviceId: myDeviceId,
        deviceLabel,
        active: true,
        lastSeenAt: Date.now(),
        workspaceCode: params.workspaceCode || '',
        pinAuthProof: params.pinAuthProof || '',
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(ref, {
        sessionKey,
        accountType: params.accountType,
        workspaceCode: params.workspaceCode || '',
        pinAuthProof: params.pinAuthProof || '',
        deviceId: myDeviceId,
        deviceLabel,
        active: true,
        lastSeenAt: Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already logged in on another device')) {
      throw err;
    }
    const errCode = (err as { code?: string })?.code || '';
    if (errCode === 'unavailable' || isPermissionDeniedError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, `deviceSessions/${sessionKey}`);
  }
}

export async function releaseDeviceSession(params: {
  accountType: DeviceAccountType;
  identifier: string;
  workspaceCode?: string;
  pinAuthProof?: string;
  forceTeacherOverride?: boolean;
}): Promise<void> {
  const sessionKey = buildDeviceSessionKey(params.accountType, params.identifier);
  releaseLocalDeviceLockFallback(sessionKey);

  const myDeviceId = getOrCreateDeviceId();
  const ref = doc(firestore, 'deviceSessions', sessionKey);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data() as Partial<DeviceSessionDoc>;
    if (!data.active) return;
    if (!params.forceTeacherOverride && data.deviceId !== myDeviceId) return;

    await updateDoc(ref, {
      active: false,
      lastSeenAt: Date.now(),
      workspaceCode: params.workspaceCode || '',
      pinAuthProof: params.pinAuthProof || '',
      updatedAt: serverTimestamp()
    });
  } catch {
    // Non-fatal during logout/cleanup or pending rules deploy
  }
}

export function subscribeDeviceSession(params: {
  accountType: DeviceAccountType;
  identifier: string;
  onInvalidated: (reason: string) => void;
}): Unsubscribe {
  const sessionKey = buildDeviceSessionKey(params.accountType, params.identifier);
  const myDeviceId = getOrCreateDeviceId();
  const ref = doc(firestore, 'deviceSessions', sessionKey);

  const unsubLocal = subscribeLocalDeviceLockFallback(sessionKey, params.onInvalidated);
  const unsubCloud = onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites || !snap.exists()) return;
      const data = snap.data() as Partial<DeviceSessionDoc>;
      if (data.active === false) {
        params.onInvalidated('Your session was signed out or unlocked from another action.');
      } else if (data.active === true && data.deviceId && data.deviceId !== myDeviceId) {
        params.onInvalidated(
          `This ID is now active on another device (${data.deviceLabel || 'another browser'}).`
        );
      }
    },
    () => {
      // Ignore transient listener or pending-rules permission errors
    }
  );

  return () => {
    unsubLocal();
    unsubCloud();
  };
}

/* ---------------- Anti-Impersonation Student Auth APIs ---------------- */

function parseStudentAuthDoc(raw: Record<string, unknown>, uniqueCode: string): StudentAuthDoc {
  return {
    uniqueCode,
    workspaceCode: String(raw.workspaceCode || ''),
    rollNoHash: String(raw.rollNoHash || ''),
    setupCodeHash: String(raw.setupCodeHash || ''),
    activated: raw.activated === true,
    authMethod: (raw.authMethod as StudentAuthMethod) || 'none',
    pinHash: String(raw.pinHash || ''),
    webAuthnCredentialId: String(raw.webAuthnCredentialId || ''),
    webAuthnPublicKey: String(raw.webAuthnPublicKey || ''),
    deviceKeyPublicKey: String(raw.deviceKeyPublicKey || ''),
    failedAttempts: Number(raw.failedAttempts) || 0,
    lockUntil: Number(raw.lockUntil) || 0,
    lastMethodLabel: String(raw.lastMethodLabel || 'Unclaimed')
  };
}

export async function lookupStudentLoginState(uniqueCode: string): Promise<
  | { status: 'not_found' }
  | { status: 'revoked' }
  | {
      status: 'ready';
      pass: StudentPassPayload;
      authDoc: StudentAuthDoc;
      activeDeviceLabel: string | null;
      lockedByOtherDevice: boolean;
    }
> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    return { status: 'not_found' };
  }

  const passRes = await fetchAllStudentPassesFromCloud(cleanCode);
  if (passRes.status === 'revoked') {
    return { status: 'revoked' };
  }
  if (passRes.status === 'not_found') {
    return { status: 'not_found' };
  }

  const authoritativePass =
    passRes.passes.find((p) => Boolean(p.student.setupCodeHash)) ||
    passRes.primaryPass ||
    passRes.passes[0];

  const passRollHash =
    authoritativePass.student.rollNoHash ||
    (await hashStudentRoll(cleanCode, authoritativePass.student.rollNo));
  const passSetupHash = authoritativePass.student.setupCodeHash || '';

  let authDoc: StudentAuthDoc | null = null;
  let cloudAuthAvailable = false;
  try {
    const authSnap = await getDoc(doc(firestore, 'studentAuth', cleanCode));
    cloudAuthAvailable = true;
    if (authSnap.exists()) {
      authDoc = parseStudentAuthDoc(authSnap.data(), cleanCode);
    }
  } catch {
    cloudAuthAvailable = false;
    authDoc = null;
  }

  // Fallback to local verified auth record + pass hashes when studentAuth doc/rules are pending
  if (!authDoc || !cloudAuthAvailable) {
    const localAuth = getLocalStudentAuthRecord(cleanCode);
    const invalidatedByTeacherReset = Boolean(
      localAuth &&
        passSetupHash &&
        localAuth.claimedSetupCodeHash &&
        passSetupHash !== localAuth.claimedSetupCodeHash
    );
    if (invalidatedByTeacherReset) {
      clearLocalStudentAuthRecord(cleanCode);
    } else if (localAuth && localAuth.activated) {
      authDoc = localAuth;
    }

    if (!authDoc) {
      authDoc = {
        uniqueCode: cleanCode,
        workspaceCode: authoritativePass.workspaceCode || '',
        rollNoHash: passRollHash,
        setupCodeHash: passSetupHash,
        activated: false,
        authMethod: 'none',
        pinHash: '',
        webAuthnCredentialId: '',
        webAuthnPublicKey: '',
        deviceKeyPublicKey: '',
        failedAttempts: localAuth?.failedAttempts || 0,
        lockUntil: localAuth?.lockUntil || 0,
        lastMethodLabel: 'Unclaimed'
      };
    }
  } else if (authDoc.activated && authDoc.rollNoHash) {
    const localAuth = getLocalStudentAuthRecord(cleanCode);
    const invalidatedByTeacherReset = Boolean(
      localAuth &&
        passSetupHash &&
        localAuth.claimedSetupCodeHash &&
        passSetupHash !== localAuth.claimedSetupCodeHash
    );
    if (invalidatedByTeacherReset) {
      clearLocalStudentAuthRecord(cleanCode);
    } else if (
      localAuth &&
      localAuth.activated &&
      localAuth.localLockUpdatedAt &&
      localAuth.rollNoHash === authDoc.rollNoHash
    ) {
      // Student updated their lock locally while Firestore rules deploy is pending
      authDoc = {
        ...localAuth,
        failedAttempts: Math.max(localAuth.failedAttempts || 0, authDoc.failedAttempts || 0),
        lockUntil: Math.max(localAuth.lockUntil || 0, authDoc.lockUntil || 0)
      };
    } else {
      // Keep local backup synced with cloud state
      saveLocalStudentAuthRecord({
        ...authDoc,
        claimedSetupCodeHash: passSetupHash || undefined
      });
    }
  } else if (!authDoc.activated) {
    clearLocalStudentAuthRecord(cleanCode);
  }

  let activeDeviceLabel: string | null = null;
  let lockedByOtherDevice = false;
  try {
    const sessKey = buildDeviceSessionKey('student', cleanCode);
    const sessSnap = await getDoc(doc(firestore, 'deviceSessions', sessKey));
    if (sessSnap.exists()) {
      const sData = sessSnap.data() as Partial<DeviceSessionDoc>;
      if (sData.active === true && sData.deviceId && sData.deviceId !== getOrCreateDeviceId()) {
        lockedByOtherDevice = true;
        activeDeviceLabel = sData.deviceLabel || 'Another device';
      }
    }
  } catch {
    // Ignore pending rules or offline read
  }

  return {
    status: 'ready',
    pass: authoritativePass,
    authDoc,
    activeDeviceLabel,
    lockedByOtherDevice
  };
}

export async function recordStudentAuthFailure(
  uniqueCode: string,
  currentDoc: StudentAuthDoc | null
): Promise<{ failedAttempts: number; lockUntil: number }> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (!currentDoc) {
    return { failedAttempts: 1, lockUntil: 0 };
  }
  const nextAttempts = Math.min(20, (currentDoc.failedAttempts || 0) + 1);
  const nextLockUntil =
    nextAttempts >= 5 ? Date.now() + STUDENT_LOCKOUT_MS : currentDoc.lockUntil || 0;

  const localExisting = getLocalStudentAuthRecord(cleanCode);
  saveLocalStudentAuthRecord({
    ...(localExisting || currentDoc),
    failedAttempts: nextAttempts,
    lockUntil: nextLockUntil
  });

  try {
    await updateDoc(doc(firestore, 'studentAuth', cleanCode), {
      failedAttempts: nextAttempts,
      lockUntil: nextLockUntil,
      updatedAt: serverTimestamp()
    });
  } catch {
    // Ignore if offline or pending rules deploy
  }
  return { failedAttempts: nextAttempts, lockUntil: nextLockUntil };
}

export async function clearStudentAuthFailures(
  uniqueCode: string,
  currentDoc: StudentAuthDoc | null
): Promise<void> {
  if (!currentDoc || (currentDoc.failedAttempts === 0 && currentDoc.lockUntil === 0)) return;
  const cleanCode = uniqueCode.trim().toUpperCase();

  const localExisting = getLocalStudentAuthRecord(cleanCode);
  if (localExisting) {
    saveLocalStudentAuthRecord({ ...localExisting, failedAttempts: 0, lockUntil: 0 });
  }

  try {
    await updateDoc(doc(firestore, 'studentAuth', cleanCode), {
      failedAttempts: 0,
      lockUntil: 0,
      updatedAt: serverTimestamp()
    });
  } catch {
    // Non-fatal
  }
}

export async function verifyAndActivateStudent(params: {
  uniqueCode: string;
  rollNo: string;
  setupCode: string;
  authMethod: StudentAuthMethod;
  pin?: string;
  webAuthnCredentialId?: string;
  webAuthnPublicKey?: string;
  deviceKeyPublicKey?: string;
  lastMethodLabel: string;
}): Promise<StudentAuthDoc> {
  const cleanCode = params.uniqueCode.trim().toUpperCase();
  const authRef = doc(firestore, 'studentAuth', cleanCode);

  let cloudDoc: StudentAuthDoc | null = null;
  let cloudReadable = false;
  try {
    const authSnap = await getDoc(authRef);
    cloudReadable = true;
    if (authSnap.exists()) {
      cloudDoc = parseStudentAuthDoc(authSnap.data(), cleanCode);
    }
  } catch (err) {
    if (!isPermissionDeniedError(err) && (err as { code?: string })?.code !== 'unavailable') {
      throw err;
    }
  }

  // Always obtain latest pass hashes as authoritative fallback across multi-teacher passes
  const passRes = await fetchAllStudentPassesFromCloud(cleanCode);
  if (passRes.status === 'revoked') {
    throw new Error('This Unique Student ID has been deactivated by your teacher.');
  }
  if (passRes.status !== 'found' && !cloudDoc) {
    throw new Error('Student record not found in cloud.');
  }

  const authoritativePass =
    passRes.status === 'found'
      ? passRes.passes.find((p) => Boolean(p.student.setupCodeHash)) ||
        passRes.primaryPass ||
        passRes.passes[0]
      : null;

  const localAuth = getLocalStudentAuthRecord(cleanCode);
  const passRollHash = authoritativePass
    ? authoritativePass.student.rollNoHash ||
      (await hashStudentRoll(cleanCode, authoritativePass.student.rollNo))
    : '';
  const passSetupHash = authoritativePass ? authoritativePass.student.setupCodeHash || '' : '';

  const effectiveDoc: StudentAuthDoc = cloudDoc || {
    uniqueCode: cleanCode,
    workspaceCode: authoritativePass?.workspaceCode || '',
    rollNoHash: passRollHash,
    setupCodeHash: passSetupHash,
    activated: false,
    authMethod: 'none',
    pinHash: '',
    webAuthnCredentialId: '',
    webAuthnPublicKey: '',
    deviceKeyPublicKey: '',
    failedAttempts: localAuth?.failedAttempts || 0,
    lockUntil: localAuth?.lockUntil || 0,
    lastMethodLabel: 'Unclaimed'
  };

  if (effectiveDoc.lockUntil > Date.now()) {
    throw new Error(
      `Too many wrong attempts. Try again in ${formatRemainingCooldown(effectiveDoc.lockUntil)} or ask your teacher to reset.`
    );
  }
  if (effectiveDoc.activated) {
    throw new Error('This Student ID is already activated. Please use your sign-in method.');
  }

  const expectedRollHash = effectiveDoc.rollNoHash || passRollHash;
  const expectedSetupHash = effectiveDoc.setupCodeHash || passSetupHash;

  const rollHash = await hashStudentRoll(cleanCode, params.rollNo);
  const setupHash = await hashStudentSetupCode(cleanCode, params.setupCode);

  const rollMatches = Boolean(expectedRollHash && rollHash === expectedRollHash);
  const setupMatches =
    !expectedSetupHash || Boolean(setupHash && setupHash === expectedSetupHash);

  if (!rollMatches || !setupMatches) {
    const failState = await recordStudentAuthFailure(cleanCode, effectiveDoc);
    if (failState.lockUntil > Date.now()) {
      throw new Error(
        `5 incorrect verification attempts. Account locked for 5:00 — ask your teacher to reset.`
      );
    }
    const remaining = Math.max(0, 5 - failState.failedAttempts);
    throw new Error(
      `Roll Number or One-Time Setup Code does not match (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`
    );
  }

  const pinHash = params.pin ? await hashStudentPin(cleanCode, params.pin) : '';

  const nextDoc: StudentAuthDoc = {
    ...effectiveDoc,
    rollNoHash: expectedRollHash,
    setupCodeHash: '',
    activated: true,
    authMethod: params.authMethod,
    pinHash,
    webAuthnCredentialId: params.webAuthnCredentialId || '',
    webAuthnPublicKey: params.webAuthnPublicKey || '',
    deviceKeyPublicKey: params.deviceKeyPublicKey || '',
    failedAttempts: 0,
    lockUntil: 0,
    lastMethodLabel: params.lastMethodLabel.slice(0, 64)
  };

  if (cloudReadable && cloudDoc) {
    try {
      await updateDoc(authRef, {
        setupCodeHash: '',
        activated: true,
        authMethod: nextDoc.authMethod,
        pinHash: nextDoc.pinHash,
        webAuthnCredentialId: nextDoc.webAuthnCredentialId,
        webAuthnPublicKey: nextDoc.webAuthnPublicKey,
        deviceKeyPublicKey: nextDoc.deviceKeyPublicKey,
        failedAttempts: 0,
        lockUntil: 0,
        lastMethodLabel: nextDoc.lastMethodLabel,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      if (!isPermissionDeniedError(err) && (err as { code?: string })?.code !== 'unavailable') {
        handleFirestoreError(err, OperationType.UPDATE, `studentAuth/${cleanCode}`);
      }
    }
  }

  saveLocalStudentAuthRecord({
    ...nextDoc,
    claimedSetupCodeHash: expectedSetupHash || undefined
  });

  return nextDoc;
}

export async function verifyStudentPasswordInCloud(
  uniqueCode: string,
  pinInput: string,
  authDoc: StudentAuthDoc
): Promise<boolean> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (authDoc.lockUntil > Date.now()) {
    throw new Error(
      `Too many wrong attempts. Try again in ${formatRemainingCooldown(authDoc.lockUntil)} or ask your teacher to reset.`
    );
  }
  const candidateHash = await hashStudentPin(cleanCode, pinInput);
  if (!authDoc.pinHash || candidateHash !== authDoc.pinHash) {
    const fail = await recordStudentAuthFailure(cleanCode, authDoc);
    if (fail.lockUntil > Date.now()) {
      throw new Error('5 failed attempts. Account locked for 5 minutes — ask your teacher to reset.');
    }
    const rem = Math.max(0, 5 - fail.failedAttempts);
    throw new Error(`Incorrect Password / PIN (${rem} attempt${rem === 1 ? '' : 's'} left).`);
  }
  await clearStudentAuthFailures(cleanCode, authDoc);
  return true;
}

export async function getStudentLockSummary(uniqueCode: string): Promise<StudentAuthDoc | null> {
  const cleanCode = (uniqueCode || '').trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) return null;
  try {
    const state = await lookupStudentLoginState(cleanCode);
    if (state.status === 'ready') {
      return state.authDoc;
    }
  } catch {
    // Fall through to local fallback if offline or blocked
  }
  return getLocalStudentAuthRecord(cleanCode);
}

export async function changeStudentAuthLock(params: {
  uniqueCode: string;
  verificationMode: 'device' | 'password';
  currentPin?: string;
  targetChoice: 'hybrid' | 'passkey' | 'password';
  newPin?: string;
  studentName?: string;
}): Promise<{ authDoc: StudentAuthDoc; cloudSynced: boolean }> {
  const cleanCode = (params.uniqueCode || '').trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    throw new Error('Invalid Unique Student ID.');
  }

  let currentDoc: StudentAuthDoc | null = await getStudentLockSummary(cleanCode);
  if (!currentDoc || !currentDoc.activated) {
    throw new Error('Verify and activate your Student ID first before updating an existing lock.');
  }

  if (currentDoc.lockUntil > Date.now()) {
    throw new Error(
      `Account temporarily locked due to failed attempts. Try again in ${formatRemainingCooldown(currentDoc.lockUntil)} or ask your teacher to unlock.`
    );
  }

  const trimmedNewPin = (params.newPin || '').trim();
  if ((params.targetChoice === 'hybrid' || params.targetChoice === 'password') && trimmedNewPin.length < 6) {
    throw new Error('Choose a new Password / PIN of at least 6 characters.');
  }

  // Step 1: Verify current identity BEFORE mutating any local cryptographic key or cloud state
  if (params.verificationMode === 'device') {
    const supportsDevice =
      currentDoc.authMethod === 'passkey' ||
      currentDoc.authMethod === 'device_key' ||
      currentDoc.authMethod === 'hybrid';
    if (!supportsDevice) {
      throw new Error('Current lock is Password Only. Enter your Current Password to continue.');
    }
    const devRes = await verifyStudentDeviceCredential(cleanCode, currentDoc);
    if (!devRes.ok) {
      await recordStudentAuthFailure(cleanCode, currentDoc);
      throw new Error(devRes.reason);
    }
    await clearStudentAuthFailures(cleanCode, currentDoc);
  } else {
    if (!currentDoc.pinHash) {
      throw new Error('This account uses Device Lock Only. Confirm with your Device Passkey / Key.');
    }
    await verifyStudentPasswordInCloud(cleanCode, (params.currentPin || '').trim(), currentDoc);
  }

  // Step 2: Prepare new credential material AFTER verification succeeds
  let chosenMethod: StudentAuthMethod = 'password';
  let webAuthnCredentialId = '';
  let webAuthnPublicKey = '';
  let deviceKeyPublicKey = '';
  let methodLabel = 'Password / PIN';

  if (params.targetChoice === 'passkey' || params.targetChoice === 'hybrid') {
    const reg = await registerStudentDeviceCredential({
      uniqueCode: cleanCode,
      studentName: params.studentName || cleanCode,
      preferPasskey: true
    });
    webAuthnCredentialId = reg.webAuthnCredentialId;
    webAuthnPublicKey = reg.webAuthnPublicKey;
    deviceKeyPublicKey = reg.deviceKeyPublicKey;

    if (params.targetChoice === 'hybrid') {
      chosenMethod = 'hybrid';
      methodLabel = reg.usedPasskey
        ? 'Passkey + Backup Password'
        : 'Device Key + Backup Password';
    } else {
      chosenMethod = reg.usedPasskey ? 'passkey' : 'device_key';
      methodLabel = reg.usedPasskey ? 'Fingerprint / Face Passkey' : 'Passwordless Device Key';
    }
  } else {
    clearLocalStudentDeviceKey(cleanCode);
  }

  const newPinHash =
    chosenMethod === 'password' || chosenMethod === 'hybrid'
      ? await hashStudentPin(cleanCode, trimmedNewPin)
      : '';

  const nextDoc: StudentAuthDoc = {
    ...currentDoc,
    activated: true,
    authMethod: chosenMethod,
    pinHash: newPinHash,
    webAuthnCredentialId,
    webAuthnPublicKey,
    deviceKeyPublicKey,
    failedAttempts: 0,
    lockUntil: 0,
    lastMethodLabel: methodLabel.slice(0, 64)
  };

  // Step 3: Persist to Firestore studentAuth (when rules allow & doc exists) + local cache
  let cloudSynced = false;
  const authRef = doc(firestore, 'studentAuth', cleanCode);
  try {
    const cloudSnap = await getDoc(authRef);
    if (cloudSnap.exists()) {
      const cloudExisting = parseStudentAuthDoc(cloudSnap.data(), cleanCode);
      if (cloudExisting.activated) {
        await updateDoc(authRef, {
          authMethod: nextDoc.authMethod,
          pinHash: nextDoc.pinHash,
          webAuthnCredentialId: nextDoc.webAuthnCredentialId,
          webAuthnPublicKey: nextDoc.webAuthnPublicKey,
          deviceKeyPublicKey: nextDoc.deviceKeyPublicKey,
          failedAttempts: 0,
          lockUntil: 0,
          lastMethodLabel: nextDoc.lastMethodLabel,
          pinAuthProof: cloudExisting.pinHash || '',
          updatedAt: serverTimestamp()
        });
        cloudSynced = true;
      }
    }
  } catch (err) {
    if (!isPermissionDeniedError(err) && (err as { code?: string })?.code !== 'unavailable') {
      handleFirestoreError(err, OperationType.UPDATE, `studentAuth/${cleanCode}`);
    }
    cloudSynced = false;
  }

  const localExisting = getLocalStudentAuthRecord(cleanCode);
  saveLocalStudentAuthRecord({
    ...nextDoc,
    claimedSetupCodeHash: localExisting?.claimedSetupCodeHash || undefined,
    localLockUpdatedAt: cloudSynced ? undefined : Date.now()
  });

  return { authDoc: nextDoc, cloudSynced };
}

export async function resetStudentAuthByTeacher(
  db: AttendMarkDb,
  student: Student,
  permanentSetupCode: string
): Promise<void> {
  if (student.linkedExisting) {
    throw new Error(
      'This Student ID belongs to another teacher’s primary roster. Only their primary teacher can reset login credentials.'
    );
  }
  const email = normalizeTeacherEmail(db.profile.email);
  const workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  if (!isValidTeacherEmail(email) || !WORKSPACE_CODE_REGEX.test(workspaceCode)) return;

  const pinAuthProof = await hashTeacherPin(email, db.profile.teacherPin);
  const code = student.uniqueCode.trim().toUpperCase();
  const fixedSetupCode = (permanentSetupCode || student.setupCode || '').trim().toUpperCase();
  clearLocalStudentAuthRecord(code);

  const [rollNoHash, setupCodeHash] = await Promise.all([
    hashStudentRoll(code, student.rollNo),
    hashStudentSetupCode(code, fixedSetupCode)
  ]);

  const slot = await resolveStudentPassDocIdForWorkspace(workspaceCode, code, true);
  const targetPassDocId = slot?.passDocId || code;

  // Immediately update studentPasses keeping the exact same permanent setupCodeHash
  const pass = buildStudentPassPayload(db, { ...student, setupCode: fixedSetupCode });
  pass.student.rollNoHash = rollNoHash;
  pass.student.setupCodeHash = setupCodeHash;
  const passCloudData = buildCloudStudentPassData(
    db,
    workspaceCode,
    pinAuthProof,
    pass,
    false,
    targetPassDocId
  );
  await setDoc(doc(firestore, 'studentPasses', targetPassDocId), passCloudData, { merge: true }).catch(
    () => {}
  );

  // Also unlock studentAuth when rules are active without changing the permanent security code
  const authRef = doc(firestore, 'studentAuth', code);
  try {
    const snap = await getDoc(authRef);
    if (snap.exists()) {
      const existingWs = normalizeWorkspaceCode(String(snap.data().workspaceCode || ''));
      if (!existingWs || existingWs === workspaceCode) {
        await updateDoc(authRef, {
          rollNoHash,
          setupCodeHash,
          activated: false,
          authMethod: 'none',
          pinHash: '',
          webAuthnCredentialId: '',
          webAuthnPublicKey: '',
          deviceKeyPublicKey: '',
          failedAttempts: 0,
          lockUntil: 0,
          lastMethodLabel: 'Unclaimed (Unlocked)',
          pinAuthProof,
          updatedAt: serverTimestamp()
        });
      }
    } else if (!slot || slot.isPrimarySlot) {
      await setDoc(authRef, {
        uniqueCode: code,
        workspaceCode,
        pinAuthProof,
        rollNoHash,
        setupCodeHash,
        activated: false,
        authMethod: 'none',
        pinHash: '',
        webAuthnCredentialId: '',
        webAuthnPublicKey: '',
        deviceKeyPublicKey: '',
        failedAttempts: 0,
        lockUntil: 0,
        lastMethodLabel: 'Unclaimed (Unlocked)',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    if (!isPermissionDeniedError(err) && (err as { code?: string })?.code !== 'unavailable') {
      handleFirestoreError(err, OperationType.WRITE, `studentAuth/${code}`);
    }
  }

  syncedStudentAuthCache.set(code, `${student.rollNo}|${fixedSetupCode}|${pinAuthProof}`);

  await releaseDeviceSession({
    accountType: 'student',
    identifier: code,
    workspaceCode,
    pinAuthProof,
    forceTeacherOverride: true
  });
}

export async function releaseStudentDeviceLockByTeacher(
  db: AttendMarkDb,
  uniqueCode: string
): Promise<void> {
  const email = normalizeTeacherEmail(db.profile.email);
  const workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  if (!isValidTeacherEmail(email) || !WORKSPACE_CODE_REGEX.test(workspaceCode)) return;
  const pinAuthProof = await hashTeacherPin(email, db.profile.teacherPin);
  await releaseDeviceSession({
    accountType: 'student',
    identifier: uniqueCode.trim().toUpperCase(),
    workspaceCode,
    pinAuthProof,
    forceTeacherOverride: true
  });
}

export interface StudentSecuritySummary {
  activated: boolean;
  authMethod: StudentAuthMethod;
  lastMethodLabel: string;
  isCooldownLocked: boolean;
  lockUntil: number;
  activeDeviceLabel: string | null;
  linkedToOtherTeacher?: boolean;
}

export async function fetchStudentSecurityMapForTeacher(
  students: Student[]
): Promise<{ summaries: Record<string, StudentSecuritySummary>; rulesPending: boolean }> {
  const summaries: Record<string, StudentSecuritySummary> = {};
  let rulesPending = false;
  const valid = students
    .filter((s) => STUDENT_CODE_REGEX.test((s.uniqueCode || '').trim().toUpperCase()))
    .slice(0, 120);

  for (let i = 0; i < valid.length; i += 15) {
    const chunk = valid.slice(i, i + 15);
    await Promise.all(
      chunk.map(async (s) => {
        const code = s.uniqueCode.trim().toUpperCase();
        let a: StudentAuthDoc | null = null;
        let sess: Partial<DeviceSessionDoc> | null = null;

        try {
          const authSnap = await getDoc(doc(firestore, 'studentAuth', code));
          a = authSnap.exists() ? parseStudentAuthDoc(authSnap.data(), code) : null;
        } catch (err) {
          if (isPermissionDeniedError(err)) {
            rulesPending = true;
          }
          a = getLocalStudentAuthRecord(code);
        }

        try {
          const sessSnap = await getDoc(
            doc(firestore, 'deviceSessions', buildDeviceSessionKey('student', code))
          );
          sess = sessSnap.exists() ? (sessSnap.data() as Partial<DeviceSessionDoc>) : null;
        } catch (err) {
          if (isPermissionDeniedError(err)) {
            rulesPending = true;
          }
        }

        summaries[code] = {
          activated: Boolean(a?.activated),
          authMethod: a?.authMethod || 'none',
          lastMethodLabel: a?.lastMethodLabel || 'Unclaimed',
          isCooldownLocked: Boolean(a && a.lockUntil > Date.now()),
          lockUntil: a?.lockUntil || 0,
          activeDeviceLabel: sess?.active ? sess.deviceLabel || 'Active device' : null,
          linkedToOtherTeacher: Boolean(s.linkedExisting)
        };
      })
    );
  }
  return { summaries, rulesPending };
}


