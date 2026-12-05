import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthPortal } from './components/AuthPortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PrintableReportModal } from './components/PrintableReportModal';
import { SplashScreen } from './components/SplashScreen';
import { ToastContainer } from './components/ToastContainer';
import { StudentShell } from './components/student/StudentShell';
import { TeacherShell } from './components/teacher/TeacherShell';
import {
  AppSession,
  AttendMarkDb,
  ReportCardData,
  ToastItem,
  ToastType
} from './types/attendmark';
import {
  generateWorkspaceCode,
  hashTeacherEmail,
  hashTeacherPin,
  isValidTeacherEmail,
  normalizeTeacherEmail
} from './utils/attendmarkHelpers';
import { normalizePhoneNumberE164 } from './utils/otpVerification';
import {
  claimDeviceSession,
  connectCloudWorkspace,
  deleteCloudWorkspace,
  fetchAllStudentPassesFromCloud,
  formatCloudErrorMessage,
  registerCloudWorkspace,
  releaseDeviceSession,
  sendTeacherPasswordResetLink,
  signOutFirebaseAuth,
  subscribeDeviceSession
} from './utils/cloudSync';
import {
  buildStudentPortalContext,
  createEmptyDb,
  ensureDbIntegrity,
  getAllTeacherAccounts,
  getSession,
  getStoredStudentPasses,
  loadDatabase,
  loadTeachersStore,
  purgeAccountsWithoutEmail,
  saveDatabaseLocal,
  saveTeachersStore,
  setSession
} from './utils/storage';

export function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [splashFading, setSplashFading] = useState(false);

  const [db, setDb] = useState<AttendMarkDb>(() => purgeAccountsWithoutEmail(loadDatabase()));
  const [session, setSessionState] = useState<AppSession | null>(() => getSession());
  const [authInitialMode, setAuthInitialMode] = useState<'teacher' | 'student'>('teacher');
  const [passVersion, setPassVersion] = useState(0);

  const [reportCard, setReportCard] = useState<ReportCardData | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Splash animation timers
  useEffect(() => {
    const fadeTimer = setTimeout(() => setSplashFading(true), 1200);
    const removeTimer = setTimeout(() => setShowSplash(false), 1900);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, []);

  // Persist db whenever it updates
  useEffect(() => {
    saveDatabaseLocal(db);
  }, [db]);

  // Persist session whenever it updates
  useEffect(() => {
    setSession(session);
  }, [session]);

  const showToast = useCallback((message: string, type: ToastType = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // Single-device real-time enforcement for restored or active sessions (both Teacher & Student)
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let unsub: (() => void) | null = null;

    const forceSignOutRemote = (reason: string) => {
      if (cancelled) return;
      const wasStudent = session.role === 'student';
      void signOutFirebaseAuth();
      setSessionState(null);
      setAuthInitialMode(wasStudent ? 'student' : 'teacher');
      showToast(reason, 'warning');
    };

    const startGuard = async () => {
      try {
        if (session.role === 'teacher' && isValidTeacherEmail(session.teacherEmail)) {
          const emailHash = await hashTeacherEmail(session.teacherEmail);
          if (cancelled) return;
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            const pinAuthProof = await hashTeacherPin(session.teacherEmail, db.profile.teacherPin);
            await claimDeviceSession({
              accountType: 'teacher',
              identifier: emailHash,
              workspaceCode: session.workspaceCode || db.profile.workspaceCode || '',
              pinAuthProof
            }).catch((err) => {
              if (err instanceof Error && err.message.includes('already logged in on another device')) {
                forceSignOutRemote(err.message);
                return Promise.reject(err);
              }
            });
          }
          if (cancelled) return;
          unsub = subscribeDeviceSession({
            accountType: 'teacher',
            identifier: emailHash,
            onInvalidated: forceSignOutRemote
          });
        } else if (session.role === 'student' && session.uniqueCode) {
          const cleanCode = session.uniqueCode.trim().toUpperCase();
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            await claimDeviceSession({
              accountType: 'student',
              identifier: cleanCode
            }).catch((err) => {
              if (err instanceof Error && err.message.includes('already logged in on another device')) {
                forceSignOutRemote(err.message);
                return Promise.reject(err);
              }
            });
          }
          if (cancelled) return;
          unsub = subscribeDeviceSession({
            accountType: 'student',
            identifier: cleanCode,
            onInvalidated: forceSignOutRemote
          });
        }
      } catch {
        // Handled by forceSignOutRemote when conflicted
      }
    };

    void startGuard();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [session, db.profile.teacherPin, db.profile.workspaceCode, showToast]);

  const savedAccounts = useMemo(() => getAllTeacherAccounts(db), [db]);

  const handleTeacherSignIn = useCallback(
    async ({
      email,
      pin,
      workspaceCode
    }: {
      email: string;
      pin: string;
      workspaceCode?: string;
    }): Promise<string | null> => {
      const cleanEmail = normalizeTeacherEmail(email);
      if (!isValidTeacherEmail(cleanEmail)) {
        return 'Please enter a valid Teacher Email ID (e.g. teacher@school.edu).';
      }

      const matchedLocal = savedAccounts.find(
        (a) => a.key === cleanEmail || normalizeTeacherEmail(a.profile.email) === cleanEmail
      );

      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

      // Always verify against Firebase Auth / Cloud Firestore first when online (or when workspaceCode provided)
      // so email-reset passwords and cross-device edits take effect immediately even on cached devices.
      if (isOnline || workspaceCode) {
        try {
          const remoteDb = await connectCloudWorkspace({
            email: cleanEmail,
            pin,
            workspaceCode: workspaceCode || undefined
          });
          setDb(remoteDb);
          setSessionState({
            role: 'teacher',
            teacherEmail: cleanEmail,
            workspaceCode: remoteDb.profile.workspaceCode
          });
          showToast(
            `Connected workspace ${remoteDb.profile.workspaceCode} as ${remoteDb.profile.fullName}`,
            'success'
          );
          return null;
        } catch (err) {
          const msg = formatCloudErrorMessage(err);
          const isAuthFailure =
            msg.includes('Incorrect Teacher Email or Password') ||
            msg.includes('Too many failed login attempts') ||
            msg.includes('does not match this Workspace Sync Code') ||
            msg.includes('Invalid Workspace Sync Code') ||
            msg.includes('already logged in on another device') ||
            msg.includes('disabled');
          if (isAuthFailure || !matchedLocal) {
            return msg;
          }
          // Fall through to local offline cache check only if cloud is unreachable or account is local-only
        }
      }

      if (matchedLocal) {
        const expectedPin = (matchedLocal.profile.teacherPin || '').trim();
        if (expectedPin && pin.trim() !== expectedPin) {
          return 'Incorrect Teacher Password / PIN. Please try again.';
        }
        const integrityDb = ensureDbIntegrity(matchedLocal.data).db;
        setDb(integrityDb);
        setSessionState({
          role: 'teacher',
          teacherEmail: matchedLocal.key,
          workspaceCode: integrityDb.profile.workspaceCode
        });
        showToast(`Signed in as ${integrityDb.profile.fullName || 'Teacher'}`, 'success');
        return null;
      }

      return 'No teacher account found for that Email ID.';
    },
    [savedAccounts, showToast]
  );

  const handleTeacherRegister = useCallback(
    async (data: {
      name: string;
      email: string;
      phoneE164: string;
      school: string;
      pin: string;
      emailVerified: boolean;
      emailVerifiedAt?: number;
    }): Promise<string | null> => {
      const cleanName = data.name.trim();
      const cleanEmail = normalizeTeacherEmail(data.email);
      const rawPhone = data.phoneE164.trim();
      const cleanPhone = rawPhone ? normalizePhoneNumberE164(rawPhone) : '';
      const cleanSchool = data.school.trim();
      const cleanPin = data.pin.trim();

      if (!cleanName || !cleanEmail || !cleanSchool) {
        return 'Please enter your Name, Email ID, and School Name.';
      }
      if (!isValidTeacherEmail(cleanEmail)) {
        return 'Please enter a valid Teacher Email ID (must contain @).';
      }
      if (rawPhone && !cleanPhone) {
        return 'Please enter a valid Teacher Phone Number with country code.';
      }
      if (cleanPin.length < 6) {
        return 'Please choose a Password / PIN of at least 6 characters for secure account & email reset support.';
      }
      if (!data.emailVerified) {
        return 'Email ID must be verified before creating a new account.';
      }
      const existing = savedAccounts.find(
        (a) => a.key === cleanEmail || normalizeTeacherEmail(a.profile.email) === cleanEmail
      );
      if (existing) {
        return 'An account with this Email ID already exists on this device. Please use Sign In instead.';
      }

      const freshDb = createEmptyDb();
      freshDb.profile = {
        ...freshDb.profile,
        fullName: cleanName,
        email: cleanEmail,
        phoneE164: cleanPhone,
        schoolName: cleanSchool,
        teacherPin: cleanPin,
        workspaceCode: generateWorkspaceCode(),
        emailVerified: true,
        emailVerifiedAt: data.emailVerifiedAt || Date.now()
      };

      try {
        const { db: cloudDb, workspaceCode } = await registerCloudWorkspace(freshDb);
        setDb(cloudDb);
        setSessionState({ role: 'teacher', teacherEmail: cleanEmail, workspaceCode });
        showToast(
          `Verified workspace ${workspaceCode} created and synced! Welcome, ${cleanName}!`,
          'success'
        );
        return null;
      } catch (err) {
        return formatCloudErrorMessage(err);
      }
    },
    [savedAccounts, showToast]
  );

  const handleSendPasswordResetLink = useCallback(
    async (email: string): Promise<string | null> => {
      const cleanEmail = normalizeTeacherEmail(email);
      if (!isValidTeacherEmail(cleanEmail)) {
        return 'Please enter a valid registered Teacher Email ID.';
      }
      try {
        await sendTeacherPasswordResetLink(cleanEmail);
        showToast(
          'If an account exists for that email, a password reset link has been sent to your inbox.',
          'success'
        );
        return null;
      } catch (err) {
        return formatCloudErrorMessage(err);
      }
    },
    [showToast]
  );

  const handleStudentLogin = useCallback(
    async (code: string): Promise<string | null> => {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) {
        return 'Please enter your Unique Student ID.';
      }

      // 1. Try live cloud lookup (all teachers linked to this Unique Student ID) & single-device claim
      try {
        const cloudRes = await fetchAllStudentPassesFromCloud(cleanCode);
        if (cloudRes.status === 'revoked') {
          return 'This Unique Student ID has been deactivated by your teacher.';
        }
        if (cloudRes.status === 'found') {
          const primary = cloudRes.primaryPass || cloudRes.passes[0];
          await claimDeviceSession({
            accountType: 'student',
            identifier: cleanCode,
            workspaceCode: primary.workspaceCode || ''
          });
          setPassVersion((v) => v + 1);
          setSessionState({
            role: 'student',
            studentId: primary.student.id,
            uniqueCode: cleanCode,
            workspaceCode: primary.workspaceCode || '',
            source: 'cloud'
          });
          showToast(
            cloudRes.passes.length > 1
              ? `Welcome, ${primary.student.name}! (${cloudRes.passes.length} teachers connected)`
              : `Welcome, ${primary.student.name}!`,
            'success'
          );
          return null;
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('already logged in on another device')) {
          return err.message;
        }
        // Offline or network error — fall back cleanly to local caches below
      }

      // 2. Check imported / cached Student Passes (supports multiple teachers offline)
      const cachedPasses = getStoredStudentPasses(cleanCode);
      if (cachedPasses.length > 0) {
        const firstPass = cachedPasses[0];
        setSessionState({
          role: 'student',
          studentId: firstPass.student.id,
          uniqueCode: cleanCode,
          workspaceCode: firstPass.workspaceCode || '',
          source: 'pass'
        });
        showToast(
          cachedPasses.length > 1
            ? `Welcome, ${firstPass.student.name}! (${cachedPasses.length} teachers offline cache)`
            : `Welcome, ${firstPass.student.name}! (Offline Cache)`,
          'success'
        );
        return null;
      }

      // 3. Check active db
      const activeStudent = db.students.find(
        (s) => (s.uniqueCode || '').trim().toUpperCase() === cleanCode
      );
      if (activeStudent) {
        setSessionState({
          role: 'student',
          studentId: activeStudent.id,
          uniqueCode: cleanCode,
          workspaceCode: db.profile.workspaceCode || '',
          source: 'db'
        });
        showToast(`Welcome, ${activeStudent.name}!`, 'success');
        return null;
      }

      // 4. Check all saved teacher accounts on this device
      for (const acc of savedAccounts) {
        const found = (acc.data.students || []).find(
          (s) => (s.uniqueCode || '').trim().toUpperCase() === cleanCode
        );
        if (found) {
          setDb(ensureDbIntegrity(acc.data).db);
          setSessionState({
            role: 'student',
            studentId: found.id,
            uniqueCode: cleanCode,
            workspaceCode: acc.profile.workspaceCode || '',
            source: 'db'
          });
          showToast(`Welcome, ${found.name}!`, 'success');
          return null;
        }
      }

      return 'No student account found for that Unique ID. Verify the ID with your teacher and try again.';
    },
    [db.profile.workspaceCode, db.students, savedAccounts, showToast]
  );

  const handleDbUpdatedFromImport = useCallback((nextDb: AttendMarkDb) => {
    const clean = ensureDbIntegrity(nextDb).db;
    setDb(clean);
  }, []);

  const handleLogout = useCallback(() => {
    const activeSess = session;
    const activeDb = db;
    const wasStudent = activeSess?.role === 'student';

    setSessionState(null);
    setAuthInitialMode(wasStudent ? 'student' : 'teacher');
    showToast('Logged out to portal switcher.', 'info');

    void (async () => {
      try {
        if (activeSess?.role === 'teacher' && isValidTeacherEmail(activeSess.teacherEmail)) {
          const emailHash = await hashTeacherEmail(activeSess.teacherEmail);
          const pinAuthProof = await hashTeacherPin(activeSess.teacherEmail, activeDb.profile.teacherPin);
          await releaseDeviceSession({
            accountType: 'teacher',
            identifier: emailHash,
            workspaceCode: activeSess.workspaceCode || activeDb.profile.workspaceCode || '',
            pinAuthProof
          });
        } else if (activeSess?.role === 'student' && activeSess.uniqueCode) {
          await releaseDeviceSession({
            accountType: 'student',
            identifier: activeSess.uniqueCode
          });
        }
      } finally {
        await signOutFirebaseAuth();
      }
    })();
  }, [session, db, showToast]);

  const handleDeleteTeacherAccount = useCallback(() => {
    const targetDb = db;
    void (async () => {
      if (isValidTeacherEmail(targetDb.profile.email)) {
        const emailHash = await hashTeacherEmail(targetDb.profile.email);
        const pinAuthProof = await hashTeacherPin(targetDb.profile.email, targetDb.profile.teacherPin);
        await releaseDeviceSession({
          accountType: 'teacher',
          identifier: emailHash,
          workspaceCode: targetDb.profile.workspaceCode || '',
          pinAuthProof
        });
      }
      await deleteCloudWorkspace(targetDb);
    })();

    const emailKey = normalizeTeacherEmail(targetDb.profile.email);
    const store = loadTeachersStore();
    if (emailKey && store[emailKey]) {
      delete store[emailKey];
      saveTeachersStore(store);
    }
    const empty = createEmptyDb();
    setDb(empty);
    setSessionState(null);
    setAuthInitialMode('teacher');
    showToast('Teacher account and cloud/local records deleted.', 'success');
  }, [db, showToast]);

  const studentContext = useMemo(() => {
    void passVersion;
    return buildStudentPortalContext(session, db, savedAccounts);
  }, [session, db, savedAccounts, passVersion]);

  const handleSwitchStudentTeacher = useCallback((workspaceCode: string) => {
    setSessionState((prev) =>
      prev && prev.role === 'student' ? { ...prev, workspaceCode } : prev
    );
  }, []);

  const isTeacherActive =
    session?.role === 'teacher' &&
    Boolean((db.profile.fullName || '').trim()) &&
    isValidTeacherEmail(db.profile.email);

  const isStudentActive = session?.role === 'student' && Boolean(studentContext);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col flex-1">
        <ToastContainer toasts={toasts} />
        {showSplash && <SplashScreen fadingOut={splashFading} />}

        {!isTeacherActive && !isStudentActive && (
          <AuthPortal
            initialMode={authInitialMode}
            db={db}
            savedAccounts={savedAccounts}
            onTeacherSignIn={handleTeacherSignIn}
            onTeacherRegister={handleTeacherRegister}
            onSendPasswordReset={handleSendPasswordResetLink}
            onStudentLogin={handleStudentLogin}
            onDbUpdatedFromImport={handleDbUpdatedFromImport}
            showToast={showToast}
          />
        )}

        {isTeacherActive && (
          <TeacherShell
            db={db}
            onUpdateDb={(updater) => setDb((prev) => ensureDbIntegrity(updater(prev)).db)}
            onDeleteAccount={handleDeleteTeacherAccount}
            onLogout={handleLogout}
            onOpenReportCard={setReportCard}
            showToast={showToast}
          />
        )}

        {isStudentActive && studentContext && (
          <StudentShell
            ctx={studentContext}
            onUpdateDb={handleDbUpdatedFromImport}
            onRefreshPass={() => setPassVersion((v) => v + 1)}
            onSwitchTeacher={handleSwitchStudentTeacher}
            onLogout={handleLogout}
            onOpenReportCard={setReportCard}
            showToast={showToast}
          />
        )}

        <PrintableReportModal report={reportCard} onClose={() => setReportCard(null)} />
        <OfflineIndicator />
      </div>
    </ErrorBoundary>
  );
}

export default App;
