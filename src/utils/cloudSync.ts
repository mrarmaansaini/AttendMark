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
import { buildStudentPassPayload, ensureDbIntegrity, saveStoredStudentPass } from './storage';
import {
  buildDeviceSessionKey,
  claimLocalDeviceLockFallback,
  clearLocalStudentAuthRecord,
  formatRemainingCooldown,
  getFriendlyDeviceLabel,
  getLocalStudentAuthRecord,
  getOrCreateDeviceId,
  releaseLocalDeviceLockFallback,
  saveLocalStudentAuthRecord,
  subscribeLocalDeviceLockFallback
} from './studentSecurity';

const STUDENT_CODE_REGEX = /^AM-[A-Z0-9]{4,16}$/;
const WORKSPACE_CODE_REGEX = /^[A-Z0-9_-]{6,32}$/;
const STUDENT_LOCKOUT_MS = 5 * 60 * 1000;
const syncedStudentAuthCache = new Map<string, string>();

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
  revoked = false
) {
  return {
    type: 'attendmark_student_pass_v2',
    workspaceCode,
    pinAuthProof,
    uniqueCode: pass.student.uniqueCode.trim().toUpperCase(),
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
    student: pass.student,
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

  const ops: Array<{ code: string; data: Record<string, unknown> }> = await Promise.all(
    validStudents.map(async (stu) => {
      const pass = buildStudentPassPayload(db, stu);
      const code = pass.student.uniqueCode.trim().toUpperCase();
      const [rollNoHash, setupCodeHash] = await Promise.all([
        hashStudentRoll(code, stu.rollNo),
        hashStudentSetupCode(code, stu.setupCode || '')
      ]);
      pass.student.rollNoHash = rollNoHash;
      pass.student.setupCodeHash = setupCodeHash;
      return {
        code,
        data: buildCloudStudentPassData(db, workspaceCode, pinAuthProof, pass, false)
      };
    })
  );

  const activeSet = new Set(ops.map((o) => o.code));
  revokedCodes
    .map((c) => c.trim().toUpperCase())
    .filter((c) => STUDENT_CODE_REGEX.test(c) && !activeSet.has(c))
    .forEach((oldCode) => {
      ops.push({
        code: oldCode,
        data: {
          type: 'attendmark_student_pass_v2',
          workspaceCode,
          pinAuthProof,
          uniqueCode: oldCode,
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
            uniqueCode: oldCode,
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
    });

  // Chunk into batches of <= 400 writes (Firestore batch cap is 500)
  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(firestore);
    chunk.forEach((item) => {
      const ref = doc(firestore, 'studentPasses', item.code);
      batch.set(ref, item.data, { merge: true });
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'studentPasses');
    }
  }

  // Ensure studentAuth documents stay initialized/updated for roll numbers without overwriting activated credentials
  const authCandidates = validStudents.filter((stu) => {
    const code = (stu.uniqueCode || '').trim().toUpperCase();
    const cacheKey = `${stu.rollNo}|${stu.setupCode || ''}|${pinAuthProof}`;
    return syncedStudentAuthCache.get(code) !== cacheKey;
  });

  for (let i = 0; i < authCandidates.length; i += 10) {
    const chunk = authCandidates.slice(i, i + 10);
    await Promise.all(
      chunk.map(async (stu) => {
        const code = stu.uniqueCode.trim().toUpperCase();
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
            const updates: Record<string, unknown> = {};
            if (existing.rollNoHash !== rollNoHash) {
              updates.rollNoHash = rollNoHash;
            }
            if (!existing.activated && existing.setupCodeHash !== setupCodeHash && setupCodeHash) {
              updates.setupCodeHash = setupCodeHash;
            }
            if (Object.keys(updates).length > 0) {
              updates.pinAuthProof = pinAuthProof;
              updates.updatedAt = serverTimestamp();
              await updateDoc(authRef, updates);
            }
          }
          syncedStudentAuthCache.set(code, `${stu.rollNo}|${stu.setupCode || ''}|${pinAuthProof}`);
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

export async function fetchStudentPassFromCloud(
  uniqueCode: string
): Promise<{ status: 'found'; pass: StudentPassPayload } | { status: 'not_found' } | { status: 'revoked' }> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    return { status: 'not_found' };
  }

  const path = `studentPasses/${cleanCode}`;
  try {
    const snap = await getDoc(doc(firestore, 'studentPasses', cleanCode));
    if (!snap.exists()) {
      return { status: 'not_found' };
    }
    const data = snap.data();
    if (data.revoked === true) {
      return { status: 'revoked' };
    }
    const passPayload: StudentPassPayload = {
      type: 'attendmark_student_pass_v2',
      workspaceCode: String(data.workspaceCode || ''),
      exportedAt: Number(data.exportedAt) || Date.now(),
      teacher: data.teacher || {
        fullName: 'Class Teacher',
        email: '',
        schoolName: 'AttendMark Academy',
        designation: '',
        phoneE164: ''
      },
      classInfo: data.classInfo,
      student: data.student,
      exams: Array.isArray(data.exams) ? data.exams : [],
      studentMarks: Array.isArray(data.studentMarks) ? data.studentMarks : [],
      overallRank: Number(data.overallRank) || 1,
      totalStudents: Number(data.totalStudents) || 1,
      studentAttendance: data.studentAttendance || {},
      notices: Array.isArray(data.notices) ? data.notices : [],
      activeMeeting:
        data.activeMeeting && typeof data.activeMeeting === 'object'
          ? (data.activeMeeting as StudentPassPayload['activeMeeting'])
          : null
    };
    saveStoredStudentPass(passPayload);
    return { status: 'found', pass: passPayload };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeStudentPass(
  uniqueCode: string,
  onUpdate: (pass: StudentPassPayload) => void,
  onRevoked: () => void,
  onStatusChange: (status: SyncStatus) => void
): Unsubscribe {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (!STUDENT_CODE_REGEX.test(cleanCode)) {
    return () => {};
  }

  const path = `studentPasses/${cleanCode}`;
  return onSnapshot(
    doc(firestore, 'studentPasses', cleanCode),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache) {
        onStatusChange('offline');
      } else {
        onStatusChange('synced');
      }

      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (data.revoked === true) {
        onRevoked();
        return;
      }

      const passPayload: StudentPassPayload = {
        type: 'attendmark_student_pass_v2',
        workspaceCode: String(data.workspaceCode || ''),
        exportedAt: Number(data.exportedAt) || Date.now(),
        teacher: data.teacher || {
          fullName: 'Class Teacher',
          email: '',
          schoolName: 'AttendMark Academy',
          designation: '',
          phoneE164: ''
        },
        classInfo: data.classInfo,
        student: data.student,
        exams: Array.isArray(data.exams) ? data.exams : [],
        studentMarks: Array.isArray(data.studentMarks) ? data.studentMarks : [],
        overallRank: Number(data.overallRank) || 1,
        totalStudents: Number(data.totalStudents) || 1,
        studentAttendance: data.studentAttendance || {},
        notices: Array.isArray(data.notices) ? data.notices : [],
        activeMeeting:
          data.activeMeeting && typeof data.activeMeeting === 'object'
            ? (data.activeMeeting as StudentPassPayload['activeMeeting'])
            : null
      };
      saveStoredStudentPass(passPayload);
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

  const passRes = await fetchStudentPassFromCloud(cleanCode);
  if (passRes.status === 'revoked') {
    return { status: 'revoked' };
  }
  if (passRes.status === 'not_found') {
    return { status: 'not_found' };
  }

  const passRollHash =
    passRes.pass.student.rollNoHash || (await hashStudentRoll(cleanCode, passRes.pass.student.rollNo));
  const passSetupHash = passRes.pass.student.setupCodeHash || '';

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
        workspaceCode: passRes.pass.workspaceCode || '',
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
    // Keep local backup synced with cloud state
    saveLocalStudentAuthRecord({
      ...authDoc,
      claimedSetupCodeHash: passSetupHash || undefined
    });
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
    pass: passRes.pass,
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

  // Always obtain latest pass hashes as authoritative fallback when studentAuth is unavailable/not yet created
  const passRes = await fetchStudentPassFromCloud(cleanCode);
  if (passRes.status === 'revoked') {
    throw new Error('This Unique Student ID has been deactivated by your teacher.');
  }
  if (passRes.status !== 'found' && !cloudDoc) {
    throw new Error('Student record not found in cloud.');
  }

  const localAuth = getLocalStudentAuthRecord(cleanCode);
  const passRollHash =
    passRes.status === 'found'
      ? passRes.pass.student.rollNoHash ||
        (await hashStudentRoll(cleanCode, passRes.pass.student.rollNo))
      : '';
  const passSetupHash =
    passRes.status === 'found' ? passRes.pass.student.setupCodeHash || '' : '';

  const effectiveDoc: StudentAuthDoc = cloudDoc || {
    uniqueCode: cleanCode,
    workspaceCode: passRes.status === 'found' ? passRes.pass.workspaceCode || '' : '',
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

export async function resetStudentAuthByTeacher(
  db: AttendMarkDb,
  student: Student,
  newSetupCode: string
): Promise<void> {
  const email = normalizeTeacherEmail(db.profile.email);
  const workspaceCode = normalizeWorkspaceCode(db.profile.workspaceCode);
  if (!isValidTeacherEmail(email) || !WORKSPACE_CODE_REGEX.test(workspaceCode)) return;

  const pinAuthProof = await hashTeacherPin(email, db.profile.teacherPin);
  const code = student.uniqueCode.trim().toUpperCase();
  clearLocalStudentAuthRecord(code);

  const [rollNoHash, setupCodeHash] = await Promise.all([
    hashStudentRoll(code, student.rollNo),
    hashStudentSetupCode(code, newSetupCode)
  ]);

  // Immediately update studentPasses with refreshed rollNoHash & setupCodeHash (always permitted)
  const pass = buildStudentPassPayload(db, { ...student, setupCode: newSetupCode });
  pass.student.rollNoHash = rollNoHash;
  pass.student.setupCodeHash = setupCodeHash;
  const passCloudData = buildCloudStudentPassData(db, workspaceCode, pinAuthProof, pass, false);
  await setDoc(doc(firestore, 'studentPasses', code), passCloudData, { merge: true }).catch(() => {});

  // Also update/reset studentAuth when rules are active
  const authRef = doc(firestore, 'studentAuth', code);
  try {
    const snap = await getDoc(authRef);
    if (snap.exists()) {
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
        lastMethodLabel: 'Unclaimed (Reset)',
        pinAuthProof,
        updatedAt: serverTimestamp()
      });
    } else {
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
        lastMethodLabel: 'Unclaimed (Reset)',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (err) {
    if (!isPermissionDeniedError(err) && (err as { code?: string })?.code !== 'unavailable') {
      handleFirestoreError(err, OperationType.WRITE, `studentAuth/${code}`);
    }
  }

  syncedStudentAuthCache.set(code, `${student.rollNo}|${newSetupCode}|${pinAuthProof}`);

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
          activeDeviceLabel: sess?.active ? sess.deviceLabel || 'Active device' : null
        };
      })
    );
  }
  return { summaries, rulesPending };
}


