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
  isValidTeacherEmail,
  normalizeTeacherEmail
} from './utils/attendmarkHelpers';
import { normalizePhoneNumberE164 } from './utils/otpVerification';
import {
  connectCloudWorkspace,
  deleteCloudWorkspace,
  fetchStudentPassFromCloud,
  formatCloudErrorMessage,
  registerCloudWorkspace,
  sendTeacherPasswordResetLink,
  signOutFirebaseAuth
} from './utils/cloudSync';
import {
  buildStudentPortalContext,
  createEmptyDb,
  ensureDbIntegrity,
  getAllTeacherAccounts,
  getSession,
  getStoredStudentPass,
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
      phoneVerified: boolean;
      emailVerifiedAt?: number;
      phoneVerifiedAt?: number;
    }): Promise<string | null> => {
      const cleanName = data.name.trim();
      const cleanEmail = normalizeTeacherEmail(data.email);
      const cleanPhone = normalizePhoneNumberE164(data.phoneE164);
      const cleanSchool = data.school.trim();
      const cleanPin = data.pin.trim();

      if (!cleanName || !cleanEmail || !cleanSchool) {
        return 'Please enter your Name, Email ID, and School Name.';
      }
      if (!isValidTeacherEmail(cleanEmail)) {
        return 'Please enter a valid Teacher Email ID (must contain @).';
      }
      if (!cleanPhone) {
        return 'Please enter a valid Teacher Phone Number with country code.';
      }
      if (cleanPin.length < 6) {
        return 'Please choose a Password / PIN of at least 6 characters for secure account & email reset support.';
      }
      if (!data.emailVerified || !data.phoneVerified) {
        return 'Both Email ID and Phone Number must be verified by OTP before creating a new account.';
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
        phoneVerified: true,
        emailVerifiedAt: data.emailVerifiedAt || Date.now(),
        phoneVerifiedAt: data.phoneVerifiedAt || Date.now()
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

      // 1. Try live cloud lookup by Unique Student ID first (works on any device!)
      try {
        const cloudRes = await fetchStudentPassFromCloud(cleanCode);
        if (cloudRes.status === 'revoked') {
          return 'This Unique Student ID has been deactivated by your teacher.';
        }
        if (cloudRes.status === 'found') {
          setPassVersion((v) => v + 1);
          setSessionState({
            role: 'student',
            studentId: cloudRes.pass.student.id,
            uniqueCode: cleanCode,
            source: 'cloud'
          });
          showToast(`Welcome, ${cloudRes.pass.student.name}!`, 'success');
          return null;
        }
      } catch {
        // Offline or network error — fall back cleanly to local caches below
      }

      // 2. Check imported / cached Student Pass
      const pass = getStoredStudentPass();
      if (
        pass &&
        pass.student &&
        (pass.student.uniqueCode || '').trim().toUpperCase() === cleanCode
      ) {
        setSessionState({
          role: 'student',
          studentId: pass.student.id,
          uniqueCode: cleanCode,
          source: 'pass'
        });
        showToast(`Welcome, ${pass.student.name}! (Offline Cache)`, 'success');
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
            source: 'db'
          });
          showToast(`Welcome, ${found.name}!`, 'success');
          return null;
        }
      }

      return 'No student account found for that Unique ID. Verify the ID with your teacher and try again.';
    },
    [db.students, savedAccounts, showToast]
  );

  const handleDbUpdatedFromImport = useCallback((nextDb: AttendMarkDb) => {
    const clean = ensureDbIntegrity(nextDb).db;
    setDb(clean);
  }, []);

  const handleLogout = useCallback(() => {
    const wasStudent = session?.role === 'student';
    void signOutFirebaseAuth();
    setSessionState(null);
    setAuthInitialMode(wasStudent ? 'student' : 'teacher');
    showToast('Logged out to portal switcher.', 'info');
  }, [session?.role, showToast]);

  const handleDeleteTeacherAccount = useCallback(() => {
    const targetDb = db;
    void deleteCloudWorkspace(targetDb);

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
    return buildStudentPortalContext(session, db);
  }, [session, db, passVersion]);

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
