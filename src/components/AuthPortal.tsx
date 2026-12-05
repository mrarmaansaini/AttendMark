import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightCircle,
  Briefcase,
  CheckCircle2,
  Cloud,
  FileUp,
  Fingerprint,
  GraduationCap,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  Smartphone,
  UserCheck
} from 'lucide-react';
import {
  AttendMarkDb,
  SavedTeacherAccount,
  StudentAuthDoc,
  StudentAuthMethod,
  StudentPassPayload,
  ToastType
} from '../types/attendmark';
import {
  COUNTRY_DIAL_CODES,
  isValidTeacherEmail,
  normalizeTeacherEmail
} from '../utils/attendmarkHelpers';
import {
  formatCloudErrorMessage,
  lookupStudentLoginState,
  prepareTeacherAuthForVerification,
  recordStudentAuthFailure,
  verifyAndActivateStudent,
  verifyStudentPasswordInCloud
} from '../utils/cloudSync';
import { normalizePhoneNumberE164 } from '../utils/otpVerification';
import {
  formatRemainingCooldown,
  registerStudentDeviceCredential,
  verifyStudentDeviceCredential
} from '../utils/studentSecurity';
import { getStoredStudentPass, saveStoredStudentPass } from '../utils/storage';
import { PWAInstallButton } from './PWAInstallButton';
import { VerificationFlowCard } from './VerificationFlowCard';

interface AuthPortalProps {
  initialMode: 'teacher' | 'student';
  db: AttendMarkDb;
  savedAccounts: SavedTeacherAccount[];
  onTeacherSignIn: (params: {
    email: string;
    pin: string;
    workspaceCode?: string;
  }) => Promise<string | null>;
  onTeacherRegister: (data: {
    name: string;
    email: string;
    phoneE164: string;
    school: string;
    pin: string;
    workspaceCode?: string;
    emailVerified: boolean;
    emailVerifiedAt?: number;
  }) => Promise<string | null>;
  onSendPasswordReset: (email: string) => Promise<string | null>;
  onStudentLogin: (code: string) => Promise<string | null>;
  onDbUpdatedFromImport: (nextDb: AttendMarkDb) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const AuthPortal: React.FC<AuthPortalProps> = ({
  initialMode,
  db,
  savedAccounts,
  onTeacherSignIn,
  onTeacherRegister,
  onSendPasswordReset,
  onStudentLogin,
  onDbUpdatedFromImport,
  showToast
}) => {
  const [portalMode, setPortalMode] = useState<'teacher' | 'student'>(initialMode);
  const [teacherSubMode, setTeacherSubMode] = useState<'signin' | 'register'>('signin');

  // Teacher sign-in state
  const [loginEmail, setLoginEmail] = useState<string>(() =>
    savedAccounts.length === 1 ? savedAccounts[0].profile.email || savedAccounts[0].key : ''
  );
  const [loginPin, setLoginPin] = useState('');
  const [loginWorkspaceCode, setLoginWorkspaceCode] = useState('');
  const [showWorkspaceInput, setShowWorkspaceInput] = useState(false);
  const [teacherError, setTeacherError] = useState('');
  const [teacherBusy, setTeacherBusy] = useState(false);

  // Teacher registration state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regDialCode, setRegDialCode] = useState('+91');
  const [regPhoneDigits, setRegPhoneDigits] = useState('');
  const [regSchool, setRegSchool] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regStep, setRegStep] = useState<'details' | 'verify'>('details');
  const [regEmailVerified, setRegEmailVerified] = useState(false);
  const [regEmailVerifiedAt, setRegEmailVerifiedAt] = useState<number | undefined>(undefined);
  const [onboardError, setOnboardError] = useState('');
  const [registerBusy, setRegisterBusy] = useState(false);

  // Teacher password reset email state (login screen only)
  const [showResetPass, setShowResetPass] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetSentMsg, setResetSentMsg] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  // Student login & anti-impersonation verification state
  const [studentCode, setStudentCode] = useState('');
  const [studentStage, setStudentStage] = useState<'lookup' | 'activate' | 'unlock' | 'blocked'>('lookup');
  const [studentAuthDoc, setStudentAuthDoc] = useState<StudentAuthDoc | null>(null);
  const [studentPassPreview, setStudentPassPreview] = useState<StudentPassPayload | null>(null);
  const [studentBlockedMsg, setStudentBlockedMsg] = useState('');
  const [actRollNo, setActRollNo] = useState('');
  const [actSetupCode, setActSetupCode] = useState('');
  const [actMethod, setActMethod] = useState<'hybrid' | 'passkey' | 'password'>('hybrid');
  const [actPin, setActPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [useBackupPin, setUseBackupPin] = useState(false);
  const [cooldownTick, setCooldownTick] = useState(0);
  const [studentError, setStudentError] = useState('');
  const [studentBusy, setStudentBusy] = useState(false);
  const [studentStatusMsg, setStudentStatusMsg] = useState('');
  const [showOfflineFallback, setShowOfflineFallback] = useState(false);

  useEffect(() => {
    setPortalMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!studentAuthDoc || studentAuthDoc.lockUntil <= Date.now()) return;
    const timer = setInterval(() => {
      setCooldownTick((t) => t + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [studentAuthDoc]);

  useEffect(() => {
    if (savedAccounts.length === 1 && !loginEmail) {
      setLoginEmail(savedAccounts[0].profile.email || savedAccounts[0].key);
    }
  }, [savedAccounts, loginEmail]);

  const matchedLocalAccount = useMemo(() => {
    const clean = normalizeTeacherEmail(loginEmail);
    return savedAccounts.find(
      (a) => a.key === clean || normalizeTeacherEmail(a.profile.email) === clean
    );
  }, [savedAccounts, loginEmail]);

  const defaultStudentStatus = useMemo(() => {
    const totalStudentsCount =
      savedAccounts.reduce((acc, a) => acc + (a.data?.students?.length || 0), 0) ||
      db.students.length;
    const pass = getStoredStudentPass();
    if (totalStudentsCount > 0) {
      return `${totalStudentsCount} student record(s) cached offline on this device.`;
    }
    if (pass && pass.student) {
      return `Offline pass cached for ${pass.student.name}.`;
    }
    return '';
  }, [savedAccounts, db.students.length]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherError('');
    setTeacherBusy(true);
    try {
      const err = await onTeacherSignIn({
        email: loginEmail,
        pin: loginPin,
        workspaceCode: loginWorkspaceCode.trim() || undefined
      });
      if (err) {
        setTeacherError(err);
      }
    } finally {
      setTeacherBusy(false);
    }
  };

  const regPhoneE164 = useMemo(
    () => (regPhoneDigits.trim() ? normalizePhoneNumberE164(regDialCode, regPhoneDigits) : ''),
    [regDialCode, regPhoneDigits]
  );

  const handleProceedToVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setOnboardError('');
    const cleanName = regName.trim();
    const cleanEmail = normalizeTeacherEmail(regEmail);
    const cleanSchool = regSchool.trim();
    const cleanPin = regPin.trim();

    if (!cleanName || !cleanEmail || !cleanSchool) {
      setOnboardError('Please enter your Name, Email ID, and School Name.');
      return;
    }
    if (!isValidTeacherEmail(cleanEmail)) {
      setOnboardError('Please enter a valid Teacher Email ID (e.g. teacher@school.edu).');
      return;
    }
    if (regPhoneDigits.trim() && !regPhoneE164) {
      setOnboardError('Please enter a valid Phone Number with country code, or leave it blank.');
      return;
    }
    if (cleanPin.length < 6) {
      setOnboardError('Password / PIN must be at least 6 characters.');
      return;
    }

    const existingLocal = savedAccounts.find(
      (a) => a.key === cleanEmail || normalizeTeacherEmail(a.profile.email) === cleanEmail
    );
    if (existingLocal) {
      setOnboardError(
        'An account with this Email ID already exists on this device. Please use Sign In instead.'
      );
      return;
    }

    setRegisterBusy(true);
    try {
      await prepareTeacherAuthForVerification(cleanEmail, cleanPin);
      setRegEmailVerified(false);
      setRegEmailVerifiedAt(undefined);
      setRegStep('verify');
      showToast('Step 2: Verify your Email ID to activate your teacher account.', 'info');
    } catch (err) {
      setOnboardError(formatCloudErrorMessage(err));
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleCompleteVerifiedRegister = async () => {
    setOnboardError('');
    if (!regEmailVerified) {
      setOnboardError('Please verify your Email ID to continue.');
      return;
    }
    setRegisterBusy(true);
    try {
      const err = await onTeacherRegister({
        name: regName,
        email: normalizeTeacherEmail(regEmail),
        phoneE164: regPhoneE164,
        school: regSchool,
        pin: regPin,
        emailVerified: true,
        emailVerifiedAt: regEmailVerifiedAt || Date.now()
      });
      if (err) {
        setOnboardError(err);
      } else {
        setRegName('');
        setRegEmail('');
        setRegPhoneDigits('');
        setRegSchool('');
        setRegPin('');
        setRegStep('details');
        setRegEmailVerified(false);
      }
    } finally {
      setRegisterBusy(false);
    }
  };

  const openResetPassView = () => {
    const clean = normalizeTeacherEmail(loginEmail);
    const localAcc = savedAccounts.find(
      (a) => a.key === clean || normalizeTeacherEmail(a.profile.email) === clean
    );
    setResetEmail(loginEmail.trim() || localAcc?.profile.email || '');
    setResetError('');
    setResetSentMsg('');
    setShowResetPass(true);
  };

  const handleResetPassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError('');
    setResetSentMsg('');
    setResetBusy(true);
    try {
      const err = await onSendPasswordReset(resetEmail);
      if (err) {
        setResetError(err);
      } else {
        setResetSentMsg(
          `If an account is registered for ${normalizeTeacherEmail(resetEmail)}, a password reset link has been sent. Open the link in your email to set a new password, then sign in here.`
        );
      }
    } finally {
      setResetBusy(false);
    }
  };

  const resetStudentFlow = () => {
    setStudentStage('lookup');
    setStudentAuthDoc(null);
    setStudentPassPreview(null);
    setStudentBlockedMsg('');
    setActRollNo('');
    setActSetupCode('');
    setActPin('');
    setUnlockPin('');
    setUseBackupPin(false);
    setStudentError('');
  };

  const handleStudentLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = studentCode.trim().toUpperCase();
    if (!cleanCode) {
      setStudentError('Please enter your Unique Student ID.');
      return;
    }
    setStudentError('');
    setStudentBusy(true);
    try {
      const state = await lookupStudentLoginState(cleanCode);
      if (state.status === 'revoked') {
        setStudentError('This Unique Student ID has been deactivated by your teacher.');
        return;
      }
      if (state.status === 'not_found') {
        // Offline / local pass fallback only if genuinely not in cloud or offline
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const err = await onStudentLogin(cleanCode);
          if (err) setStudentError(err);
          return;
        }
        setStudentError('No student account found for that Unique ID. Verify with your teacher.');
        return;
      }

      setStudentPassPreview(state.pass);
      setStudentAuthDoc(state.authDoc);

      if (state.lockedByOtherDevice) {
        setStudentBlockedMsg(
          `This Student ID is already logged in on another device (${state.activeDeviceLabel || 'another browser'}). Log out from that device first, or ask your teacher to release the device lock.`
        );
        setStudentStage('blocked');
        return;
      }

      if (!state.authDoc || !state.authDoc.activated) {
        setActRollNo('');
        setActSetupCode('');
        setActPin('');
        setActMethod('hybrid');
        setStudentStage('activate');
      } else {
        setUnlockPin('');
        setUseBackupPin(state.authDoc.authMethod === 'password');
        setStudentStage('unlock');
      }
    } catch (err) {
      // Allow offline cache login strictly when cloud is unreachable
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineErr = await onStudentLogin(cleanCode);
        if (offlineErr) setStudentError(offlineErr);
        else return;
      } else {
        setStudentError(formatCloudErrorMessage(err));
      }
    } finally {
      setStudentBusy(false);
    }
  };

  const handleStudentActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = studentCode.trim().toUpperCase();
    setStudentError('');

    if (!actRollNo.trim()) {
      setStudentError('Enter your Roll Number to verify your identity.');
      return;
    }
    if (studentAuthDoc?.setupCodeHash && !actSetupCode.trim()) {
      setStudentError('Enter the 6-character Permanent Security Code shared by your teacher.');
      return;
    }
    if ((actMethod === 'password' || actMethod === 'hybrid') && actPin.trim().length < 6) {
      setStudentError('Choose a Password / PIN of at least 6 characters.');
      return;
    }

    setStudentBusy(true);
    try {
      let chosenMethod: StudentAuthMethod = 'password';
      let webAuthnCredentialId = '';
      let webAuthnPublicKey = '';
      let deviceKeyPublicKey = '';
      let methodLabel = 'Password / PIN';

      if (actMethod === 'passkey' || actMethod === 'hybrid') {
        const reg = await registerStudentDeviceCredential({
          uniqueCode: cleanCode,
          studentName: studentPassPreview?.student.name || cleanCode,
          preferPasskey: true
        });
        webAuthnCredentialId = reg.webAuthnCredentialId;
        webAuthnPublicKey = reg.webAuthnPublicKey;
        deviceKeyPublicKey = reg.deviceKeyPublicKey;

        if (actMethod === 'hybrid') {
          chosenMethod = 'hybrid';
          methodLabel = reg.usedPasskey
            ? 'Passkey + Backup Password'
            : 'Device Key + Backup Password';
        } else {
          chosenMethod = reg.usedPasskey ? 'passkey' : 'device_key';
          methodLabel = reg.usedPasskey ? 'Fingerprint / Face Passkey' : 'Passwordless Device Key';
        }
      }

      const updatedDoc = await verifyAndActivateStudent({
        uniqueCode: cleanCode,
        rollNo: actRollNo.trim(),
        setupCode: actSetupCode.trim(),
        authMethod: chosenMethod,
        pin: actMethod === 'passkey' ? undefined : actPin.trim(),
        webAuthnCredentialId,
        webAuthnPublicKey,
        deviceKeyPublicKey,
        lastMethodLabel: methodLabel
      });
      setStudentAuthDoc(updatedDoc);

      const loginErr = await onStudentLogin(cleanCode);
      if (loginErr) {
        setStudentError(loginErr);
      }
    } catch (err) {
      // Refresh cooldown doc if locked
      const refreshed = await lookupStudentLoginState(cleanCode).catch(() => null);
      if (refreshed && refreshed.status === 'ready' && refreshed.authDoc) {
        setStudentAuthDoc(refreshed.authDoc);
      }
      setStudentError(formatCloudErrorMessage(err));
    } finally {
      setStudentBusy(false);
    }
  };

  const handleStudentDeviceUnlock = async () => {
    if (!studentAuthDoc) return;
    const cleanCode = studentCode.trim().toUpperCase();
    if (studentAuthDoc.lockUntil > Date.now()) {
      setStudentError(
        `Account temporarily locked. Try again in ${formatRemainingCooldown(studentAuthDoc.lockUntil)}.`
      );
      return;
    }

    setStudentError('');
    setStudentBusy(true);
    try {
      const res = await verifyStudentDeviceCredential(cleanCode, studentAuthDoc);
      if (!res.ok) {
        const fail = await recordStudentAuthFailure(cleanCode, studentAuthDoc);
        setStudentAuthDoc((prev) =>
          prev ? { ...prev, failedAttempts: fail.failedAttempts, lockUntil: fail.lockUntil } : prev
        );
        setStudentError(res.reason);
        return;
      }
      const loginErr = await onStudentLogin(cleanCode);
      if (loginErr) setStudentError(loginErr);
    } catch (err) {
      setStudentError(formatCloudErrorMessage(err));
    } finally {
      setStudentBusy(false);
    }
  };

  const handleStudentPasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentAuthDoc) return;
    const cleanCode = studentCode.trim().toUpperCase();
    setStudentError('');
    setStudentBusy(true);
    try {
      await verifyStudentPasswordInCloud(cleanCode, unlockPin.trim(), studentAuthDoc);
      const loginErr = await onStudentLogin(cleanCode);
      if (loginErr) setStudentError(loginErr);
    } catch (err) {
      const refreshed = await lookupStudentLoginState(cleanCode).catch(() => null);
      if (refreshed && refreshed.status === 'ready' && refreshed.authDoc) {
        setStudentAuthDoc(refreshed.authDoc);
      }
      setStudentError(formatCloudErrorMessage(err));
    } finally {
      setStudentBusy(false);
    }
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(String(ev.target?.result || ''));
        if (data && data.type === 'attendmark_student_pass_v2' && data.student) {
          const passData = data as StudentPassPayload;
          if (!isValidTeacherEmail(passData.teacher?.email)) {
            showToast(
              'This Student Pass is missing a valid Teacher Email ID. Ask your teacher to re-export.',
              'error'
            );
            return;
          }
          saveStoredStudentPass(passData);
          setStudentStatusMsg(
            `Student Pass loaded for ${passData.student.name}. Enter your Unique ID above to open your account.`
          );
          showToast('Student Pass imported! Enter your Unique ID above.', 'success');
        } else if (data && data.classes && data.students) {
          if (!isValidTeacherEmail(data.profile?.email)) {
            showToast(
              'This backup belongs to an account without a Teacher Email ID and cannot be loaded.',
              'error'
            );
            return;
          }
          onDbUpdatedFromImport(data as AttendMarkDb);
          setStudentStatusMsg(
            `Class data loaded (${data.students.length} students). Enter your Unique ID above.`
          );
          showToast('Class backup loaded! Enter your Unique ID to enter.', 'success');
        } else {
          showToast(
            'Unrecognized JSON file. Ask your teacher for a Student Pass or Backup JSON.',
            'error'
          );
        }
      } catch (err) {
        showToast('Failed to read JSON: ' + (err as Error).message, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto no-print">
      <div className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl overflow-hidden flex flex-col md:flex-row my-auto">
        {/* Left Brand Column */}
        <div className="w-full md:w-5/12 bg-gradient-to-br from-indigo-700 via-indigo-800 to-violet-900 p-8 text-white flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur-md p-1 border border-white/20 shadow-lg shrink-0">
                <img
                  src="/icon.png"
                  className="w-full h-full rounded-xl object-cover"
                  alt="AttendMark"
                />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <h2 className="text-2xl font-extrabold tracking-tight">AttendMark</h2>
                  <span className="text-xs font-bold text-indigo-200 font-mono">v3.0</span>
                </div>
                <p className="text-xs text-indigo-100/80 mt-0.5">
                  Cloud-Synced Attendance, Marks &amp; Student Portal
                </p>
              </div>
            </div>

            <div className="pt-4 space-y-3">
              <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 space-y-1">
                <p className="text-xs font-bold text-white flex items-center space-x-2">
                  <UserCheck className="w-4 h-4 text-emerald-300" />
                  <span>For Teachers</span>
                </p>
                <p className="text-[11px] text-indigo-100/80 leading-relaxed">
                  Manage classes, mark attendance, enter exam scores, and sync automatically across
                  mobile, web, and desktop using your Email ID, PIN &amp; Workspace Code.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15 space-y-1">
                <p className="text-xs font-bold text-white flex items-center space-x-2">
                  <GraduationCap className="w-4 h-4 text-sky-300" />
                  <span>For Students</span>
                </p>
                <p className="text-[11px] text-indigo-100/80 leading-relaxed">
                  Open your personal account on any device using just the{' '}
                  <strong>Unique Student ID</strong> provided by your teacher to check live
                  attendance, marks, report cards, and notices.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-6 mt-6 border-t border-white/10 flex items-center justify-between text-[11px] text-indigo-200/80">
            <span>Firebase Live Sync &middot; Offline-First</span>
            <span>Cross-Device v3.0</span>
          </div>
        </div>

        {/* Right Login / Mode Switcher Column */}
        <div className="flex-1 p-6 sm:p-8 flex flex-col justify-between space-y-5">
          <div className="space-y-5">
            <div>
              <p className="text-xs font-semibold text-indigo-600">Select Mode Before Login</p>
              <h3 className="text-xl font-extrabold text-slate-900 mt-0.5">
                How would you like to enter?
              </h3>
            </div>

            {/* 2 Mode Selector Buttons */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setPortalMode('teacher');
                  setTeacherError('');
                }}
                className={`p-3.5 rounded-2xl border-2 text-left transition flex flex-col space-y-1 ${
                  portalMode === 'teacher'
                    ? 'border-indigo-600 bg-indigo-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                      portalMode === 'teacher'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-indigo-50 text-indigo-700'
                    }`}
                  >
                    <Briefcase className="w-4 h-4" />
                  </span>
                  <span className="text-[11px] font-semibold text-indigo-600 whitespace-nowrap">
                    Cloud Sync
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900 pt-1">Teacher Mode</p>
                <p className="text-[11px] text-slate-500">Manage register &amp; marks</p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPortalMode('student');
                  setStudentError('');
                }}
                className={`p-3.5 rounded-2xl border-2 text-left transition flex flex-col space-y-1 ${
                  portalMode === 'student'
                    ? 'border-sky-600 bg-sky-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                      portalMode === 'student'
                        ? 'bg-sky-600 text-white'
                        : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    <GraduationCap className="w-4 h-4" />
                  </span>
                  <span className="text-[11px] font-semibold text-sky-700 whitespace-nowrap">
                    Unique ID
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900 pt-1">Student Mode</p>
                <p className="text-[11px] text-slate-500">View my attendance &amp; results</p>
              </button>
            </div>

            {/* TEACHER ENTRY PANEL */}
            {portalMode === 'teacher' && (
              <div className="space-y-4 pt-1">
                {/* Segmented Switcher: Sign In / Connect vs Create New Account */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherSubMode('signin');
                      setTeacherError('');
                      setShowResetPass(false);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                      teacherSubMode === 'signin'
                        ? 'bg-white text-indigo-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sign In / Connect Device
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherSubMode('register');
                      setOnboardError('');
                      setShowResetPass(false);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                      teacherSubMode === 'register'
                        ? 'bg-white text-indigo-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Register New Teacher
                  </button>
                </div>

                {teacherSubMode === 'signin' ? (
                  showResetPass ? (
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-slate-900">
                            Reset Password via Email Link
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Only the owner of the registered email inbox can reset the password.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowResetPass(false);
                            setResetError('');
                          }}
                          className="text-xs font-semibold text-indigo-600 hover:underline flex items-center space-x-1 shrink-0"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Back to Sign In</span>
                        </button>
                      </div>

                      <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100 text-[11px] text-indigo-900 flex items-start space-x-2">
                        <Mail className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                        <span>
                          Enter your registered Teacher Email ID. A secure reset link will be sent
                          directly to that email inbox. Public password changes are disabled.
                        </span>
                      </div>

                      <form onSubmit={handleResetPassSubmit} className="space-y-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Registered Teacher Email ID *
                          </label>
                          <input
                            type="email"
                            required
                            value={resetEmail}
                            onChange={(e) => {
                              setResetEmail(e.target.value);
                              setResetError('');
                            }}
                            placeholder="e.g. teacher@school.edu"
                            autoComplete="email"
                            className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>

                        {resetError && (
                          <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                            {resetError}
                          </p>
                        )}

                        {resetSentMsg && (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-start space-x-2 leading-relaxed">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{resetSentMsg}</span>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={resetBusy}
                          className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>
                            {resetBusy
                              ? 'Sending Reset Link...'
                              : 'Send Reset Link to Registered Email'}
                          </span>
                        </button>
                      </form>
                    </div>
                  ) : (
                  <div className="space-y-3">
                    <form onSubmit={handleSignInSubmit} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Teacher Email ID *
                        </label>
                        <input
                          type="email"
                          required
                          value={loginEmail}
                          onChange={(e) => {
                            setLoginEmail(e.target.value);
                            setTeacherError('');
                          }}
                          placeholder="e.g. teacher@school.edu"
                          autoComplete="email"
                          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-slate-600">
                            Teacher Password / PIN{' '}
                            {matchedLocalAccount ? '*' : '(if set on your workspace)'}
                          </label>
                          <button
                            type="button"
                            onClick={openResetPassView}
                            className="text-[11px] font-semibold text-indigo-600 hover:underline"
                          >
                            Forgot Password? Send Reset Link
                          </button>
                        </div>
                        <input
                          type="password"
                          required={Boolean(matchedLocalAccount?.profile.teacherPin)}
                          value={loginPin}
                          onChange={(e) => setLoginPin(e.target.value)}
                          placeholder="Enter your password or PIN"
                          autoComplete="current-password"
                          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-mono tracking-widest focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowWorkspaceInput((v) => !v)}
                          className="text-[11px] font-semibold text-indigo-600 hover:underline flex items-center space-x-1"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          <span>
                            {showWorkspaceInput
                              ? 'Hide Workspace Sync Code field'
                              : 'Have a Workspace Sync Code? (Optional)'}
                          </span>
                        </button>
                      </div>

                      {showWorkspaceInput && (
                        <input
                          type="text"
                          value={loginWorkspaceCode}
                          onChange={(e) => setLoginWorkspaceCode(e.target.value)}
                          placeholder="e.g. AMW-7K92XP"
                          className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                        />
                      )}

                      {teacherError && (
                        <p className="text-xs font-semibold text-rose-600">{teacherError}</p>
                      )}

                      <button
                        type="submit"
                        disabled={teacherBusy}
                        className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>
                          {teacherBusy
                            ? 'Connecting & Syncing Workspace...'
                            : 'Sign In to Teacher Mode'}
                        </span>
                      </button>
                    </form>
                  </div>
                  )
                ) : (
                  regStep === 'details' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Create a verified cloud teacher account. Your{' '}
                        <strong>Email ID</strong> will be verified to prevent fake accounts.
                      </p>

                      <form onSubmit={handleProceedToVerification} className="space-y-2.5">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Teacher Full Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={regName}
                            onChange={(e) => setRegName(e.target.value)}
                            placeholder="e.g. Alex Rivera"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Teacher Email ID *
                          </label>
                          <input
                            type="email"
                            required
                            value={regEmail}
                            onChange={(e) => setRegEmail(e.target.value)}
                            placeholder="e.g. alex.rivera@school.edu"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Teacher Phone Number (Optional)
                          </label>
                          <div className="flex gap-2">
                            <select
                              value={regDialCode}
                              onChange={(e) => setRegDialCode(e.target.value)}
                              className="px-2.5 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                              aria-label="Country dial code"
                            >
                              {COUNTRY_DIAL_CODES.map((c) => (
                                <option key={`${c.code}-${c.dialCode}`} value={c.dialCode}>
                                  {c.code} ({c.dialCode})
                                </option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              value={regPhoneDigits}
                              onChange={(e) =>
                                setRegPhoneDigits(e.target.value.replace(/[^\d]/g, ''))
                              }
                              placeholder="Optional contact mobile number"
                              className="flex-1 px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            School / Institute Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={regSchool}
                            onChange={(e) => setRegSchool(e.target.value)}
                            placeholder="e.g. St. Xavier's International School"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Teacher Password / PIN * (Min 6 characters)
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={regPin}
                            onChange={(e) => setRegPin(e.target.value)}
                            placeholder="Protects your cloud workspace & email reset"
                            autoComplete="new-password"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>

                        {onboardError && (
                          <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                            {onboardError}
                          </p>
                        )}

                        <div className="pt-1">
                          <button
                            type="submit"
                            disabled={registerBusy}
                            className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition whitespace-nowrap"
                          >
                            {registerBusy
                              ? 'Preparing Verification...'
                              : 'Continue to Email Verification'}
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-slate-900 flex items-center space-x-1.5">
                            <ShieldCheck className="w-4 h-4 text-indigo-600" />
                            <span>Verify Email ID</span>
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Complete email verification below to activate your verified teacher
                            account.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setRegStep('details');
                            setOnboardError('');
                          }}
                          className="text-xs font-semibold text-indigo-600 hover:underline flex items-center space-x-1 shrink-0"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Edit Details</span>
                        </button>
                      </div>

                      <VerificationFlowCard
                        email={normalizeTeacherEmail(regEmail)}
                        emailVerified={regEmailVerified}
                        teacherPin={regPin}
                        onEmailVerified={(ts) => {
                          setRegEmailVerified(true);
                          setRegEmailVerifiedAt(ts);
                          setOnboardError('');
                        }}
                        showToast={showToast}
                      />

                      {onboardError && (
                        <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                          {onboardError}
                        </p>
                      )}

                      <button
                        type="button"
                        disabled={registerBusy || !regEmailVerified}
                        onClick={() => void handleCompleteVerifiedRegister()}
                        className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white font-bold text-xs rounded-xl shadow-sm transition whitespace-nowrap"
                      >
                        {registerBusy
                          ? 'Creating Verified Workspace...'
                          : regEmailVerified
                            ? 'Complete Verified Registration & Enter'
                            : 'Verify Email ID First'}
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            {/* STUDENT ENTRY PANEL */}
            {portalMode === 'student' && (
              <div className="space-y-4 pt-1">
                {(() => {
                  void cooldownTick;
                  const isCooldown = Boolean(studentAuthDoc && studentAuthDoc.lockUntil > Date.now());
                  const cooldownText =
                    isCooldown && studentAuthDoc
                      ? formatRemainingCooldown(studentAuthDoc.lockUntil)
                      : '';

                  if (studentStage === 'blocked') {
                    return (
                      <div className="space-y-3">
                        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                          <div className="flex items-center space-x-2 text-amber-900">
                            <Smartphone className="w-4 h-4 text-amber-700 shrink-0" />
                            <h4 className="text-sm font-bold">Already Active on Another Device</h4>
                          </div>
                          <p className="text-xs text-amber-900 leading-relaxed">
                            {studentBlockedMsg}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={resetStudentFlow}
                            className="flex-1 py-2.5 px-4 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl transition whitespace-nowrap"
                          >
                            Use Different ID
                          </button>
                          <button
                            type="button"
                            disabled={studentBusy}
                            onClick={(ev) => void handleStudentLookup(ev)}
                            className="flex-1 py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition whitespace-nowrap"
                          >
                            {studentBusy ? 'Checking...' : 'Check Lock Again'}
                          </button>
                        </div>
                      </div>
                    );
                  }

                  if (studentStage === 'activate') {
                    return (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-bold text-slate-900">
                              Activate Student ID
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              <span className="font-mono font-bold text-sky-700">
                                {studentCode.trim().toUpperCase()}
                              </span>
                              {studentPassPreview?.student?.name
                                ? ` · ${studentPassPreview.student.name}`
                                : ''}
                              {' · First-time verification'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={resetStudentFlow}
                            className="text-xs font-semibold text-sky-700 hover:underline flex items-center space-x-1 shrink-0"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Change ID</span>
                          </button>
                        </div>

                        {isCooldown && (
                          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold flex items-center justify-between gap-2">
                            <span>Too many wrong tries. Locked for safety.</span>
                            <span className="font-mono tabular-nums">{cooldownText}</span>
                          </div>
                        )}

                        <form onSubmit={handleStudentActivateSubmit} className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 mb-1">
                                Roll / Seat Number *
                              </label>
                              <input
                                type="text"
                                required
                                value={actRollNo}
                                onChange={(e) => {
                                  setActRollNo(e.target.value);
                                  setStudentError('');
                                }}
                                placeholder="e.g. 101"
                                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 mb-1">
                                Permanent Security Code {studentAuthDoc?.setupCodeHash ? '*' : '(If given)'}
                              </label>
                              <input
                                type="text"
                                required={Boolean(studentAuthDoc?.setupCodeHash)}
                                value={actSetupCode}
                                onChange={(e) => {
                                  setActSetupCode(e.target.value.toUpperCase());
                                  setStudentError('');
                                }}
                                placeholder="e.g. K7P9M2"
                                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                              />
                            </div>
                          </div>

                          <div>
                            <p className="text-xs font-semibold text-slate-600 mb-1.5">
                              Choose How to Unlock Future Logins
                            </p>
                            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                              <button
                                type="button"
                                onClick={() => {
                                  setActMethod('hybrid');
                                  setStudentError('');
                                }}
                                className={`py-2 px-2 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                                  actMethod === 'hybrid'
                                    ? 'bg-white text-sky-700 shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Passkey + PIN
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActMethod('passkey');
                                  setStudentError('');
                                }}
                                className={`py-2 px-2 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                                  actMethod === 'passkey'
                                    ? 'bg-white text-sky-700 shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Device Lock Only
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActMethod('password');
                                  setStudentError('');
                                }}
                                className={`py-2 px-2 rounded-lg text-[11px] font-bold transition whitespace-nowrap ${
                                  actMethod === 'password'
                                    ? 'bg-white text-sky-700 shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Password Only
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                              {actMethod === 'hybrid'
                                ? 'Binds fingerprint / face passkey (or cryptographic device key) plus a backup password.'
                                : actMethod === 'passkey'
                                  ? 'No password needed — locked directly to this device’s biometric passkey or key.'
                                  : 'Protects your ID with a personal 6+ character password.'}
                            </p>
                          </div>

                          {(actMethod === 'hybrid' || actMethod === 'password') && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 mb-1">
                                {actMethod === 'hybrid'
                                  ? 'Backup Password / PIN * (Min 6 chars)'
                                  : 'Create Password / PIN * (Min 6 chars)'}
                              </label>
                              <input
                                type="password"
                                required
                                minLength={6}
                                value={actPin}
                                onChange={(e) => {
                                  setActPin(e.target.value);
                                  setStudentError('');
                                }}
                                placeholder="At least 6 characters"
                                autoComplete="new-password"
                                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                              />
                            </div>
                          )}

                          {studentError && (
                            <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                              {studentError}
                            </p>
                          )}

                          <button
                            type="submit"
                            disabled={studentBusy || isCooldown}
                            className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                          >
                            <ShieldCheck className="w-4 h-4" />
                            <span>
                              {studentBusy
                                ? 'Verifying & Activating...'
                                : 'Verify & Activate Account'}
                            </span>
                          </button>
                        </form>
                      </div>
                    );
                  }

                  if (studentStage === 'unlock' && studentAuthDoc) {
                    const supportsDevice =
                      studentAuthDoc.authMethod === 'passkey' ||
                      studentAuthDoc.authMethod === 'device_key' ||
                      studentAuthDoc.authMethod === 'hybrid';
                    const hasPasswordOption =
                      studentAuthDoc.authMethod === 'password' ||
                      (studentAuthDoc.authMethod === 'hybrid' && Boolean(studentAuthDoc.pinHash));

                    return (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-bold text-slate-900">
                              Verify Your Identity
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              <span className="font-mono font-bold text-sky-700">
                                {studentAuthDoc.uniqueCode}
                              </span>
                              {studentPassPreview?.student?.name
                                ? ` · ${studentPassPreview.student.name}`
                                : ''}
                              {` · ${studentAuthDoc.lastMethodLabel}`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={resetStudentFlow}
                            className="text-xs font-semibold text-sky-700 hover:underline flex items-center space-x-1 shrink-0"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Change ID</span>
                          </button>
                        </div>

                        {isCooldown && (
                          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold flex items-center justify-between gap-2">
                            <span>Too many wrong tries. Try again after cooldown or ask your teacher to reset.</span>
                            <span className="font-mono tabular-nums shrink-0">{cooldownText}</span>
                          </div>
                        )}

                        {supportsDevice && !useBackupPin && (
                          <div className="space-y-3">
                            <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start space-x-2.5">
                              <Fingerprint className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                              <span>
                                This Student ID is bound to your registered device passkey / key to
                                block fake logins.
                              </span>
                            </div>

                            {studentError && (
                              <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                                {studentError}
                              </p>
                            )}

                            <button
                              type="button"
                              disabled={studentBusy || isCooldown}
                              onClick={() => void handleStudentDeviceUnlock()}
                              className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                            >
                              <Fingerprint className="w-4 h-4" />
                              <span>
                                {studentBusy
                                  ? 'Verifying Device Key...'
                                  : 'Unlock with Device Passkey / Key'}
                              </span>
                            </button>

                            {hasPasswordOption && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUseBackupPin(true);
                                  setStudentError('');
                                }}
                                className="w-full text-center text-xs font-semibold text-sky-700 hover:underline"
                              >
                                Use Backup Password / PIN instead
                              </button>
                            )}
                          </div>
                        )}

                        {(!supportsDevice || useBackupPin) && (
                          <form onSubmit={handleStudentPasswordUnlock} className="space-y-3">
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="block text-xs font-semibold text-slate-600">
                                  Personal Password / PIN *
                                </label>
                                {supportsDevice && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUseBackupPin(false);
                                      setStudentError('');
                                    }}
                                    className="text-[11px] font-semibold text-sky-700 hover:underline"
                                  >
                                    Use Passkey instead
                                  </button>
                                )}
                              </div>
                              <input
                                type="password"
                                required
                                value={unlockPin}
                                onChange={(e) => {
                                  setUnlockPin(e.target.value);
                                  setStudentError('');
                                }}
                                placeholder="Enter your Password / PIN"
                                autoComplete="current-password"
                                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-mono tracking-widest focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                              />
                            </div>

                            {studentError && (
                              <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                                {studentError}
                              </p>
                            )}

                            <button
                              type="submit"
                              disabled={studentBusy || isCooldown}
                              className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                            >
                              <Lock className="w-4 h-4" />
                              <span>
                                {studentBusy ? 'Verifying...' : 'Unlock Student Account'}
                              </span>
                            </button>

                            <p className="text-[11px] text-slate-500 text-center">
                              Forgot your password? Ask your teacher to reset it from Student
                              Management.
                            </p>
                          </form>
                        )}
                      </div>
                    );
                  }

                  return (
                    <>
                      <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start space-x-2.5">
                        <KeyRound className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                        <span>
                          Enter your <strong>Unique Student ID</strong> (e.g.{' '}
                          <span className="font-mono font-bold">AM-48291A</span>). New IDs verify
                          your Roll No &amp; Security Code; active IDs verify your Passkey or
                          Password.
                        </span>
                      </div>

                      <form onSubmit={handleStudentLookup} className="space-y-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Student Unique ID *
                          </label>
                          <input
                            type="text"
                            required
                            value={studentCode}
                            onChange={(e) => {
                              setStudentCode(e.target.value);
                              setStudentError('');
                            }}
                            placeholder="e.g. AM-48291A"
                            autoComplete="off"
                            className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                          />
                        </div>

                        {studentError && (
                          <p className="text-xs font-semibold text-rose-600">{studentError}</p>
                        )}

                        <button
                          type="submit"
                          disabled={studentBusy}
                          className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                        >
                          <ArrowRightCircle className="w-4 h-4" />
                          <span>{studentBusy ? 'Checking ID...' : 'Continue to Verification'}</span>
                        </button>
                      </form>
                    </>
                  );
                })()}

                {/* Offline JSON Backup Fallback */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowOfflineFallback((v) => !v)}
                    className="text-[11px] font-semibold text-slate-500 hover:text-indigo-600 transition"
                  >
                    {showOfflineFallback
                      ? 'Hide offline JSON import'
                      : 'Working offline without internet? Import JSON backup / pass'}
                  </button>

                  {showOfflineFallback && (
                    <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition flex items-center justify-center space-x-1.5 cursor-pointer">
                      <FileUp className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Import Student Pass / Class Backup (.json)</span>
                      <input
                        type="file"
                        accept=".json"
                        className="hidden"
                        onChange={handleImportJson}
                      />
                    </label>
                  )}

                  {(studentStatusMsg || defaultStudentStatus) && (
                    <p className="text-[11px] text-slate-500">
                      {studentStatusMsg || defaultStudentStatus}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] text-slate-400">
              &copy; 2026 AttendMark v3.0 &middot; Teacher &amp; Student Cloud Portal
            </p>
            <PWAInstallButton variant="portal" accent={portalMode === 'student' ? 'sky' : 'indigo'} />
          </div>
        </div>
      </div>
    </div>
  );
};
