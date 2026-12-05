import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightCircle,
  Briefcase,
  CheckCircle2,
  Cloud,
  FileUp,
  GraduationCap,
  KeyRound,
  LogIn,
  Mail,
  ShieldCheck,
  UserCheck
} from 'lucide-react';
import { AttendMarkDb, SavedTeacherAccount, StudentPassPayload, ToastType } from '../types/attendmark';
import {
  COUNTRY_DIAL_CODES,
  isValidTeacherEmail,
  normalizeTeacherEmail
} from '../utils/attendmarkHelpers';
import { formatCloudErrorMessage, prepareTeacherAuthForVerification } from '../utils/cloudSync';
import { normalizePhoneNumberE164 } from '../utils/otpVerification';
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
    phoneVerified: boolean;
    emailVerifiedAt?: number;
    phoneVerifiedAt?: number;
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
  const [regPhoneVerified, setRegPhoneVerified] = useState(false);
  const [regEmailVerifiedAt, setRegEmailVerifiedAt] = useState<number | undefined>(undefined);
  const [regPhoneVerifiedAt, setRegPhoneVerifiedAt] = useState<number | undefined>(undefined);
  const [onboardError, setOnboardError] = useState('');
  const [registerBusy, setRegisterBusy] = useState(false);

  // Teacher password reset email state (login screen only)
  const [showResetPass, setShowResetPass] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetSentMsg, setResetSentMsg] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  // Student login state
  const [studentCode, setStudentCode] = useState('');
  const [studentError, setStudentError] = useState('');
  const [studentBusy, setStudentBusy] = useState(false);
  const [studentStatusMsg, setStudentStatusMsg] = useState('');
  const [showOfflineFallback, setShowOfflineFallback] = useState(false);

  useEffect(() => {
    setPortalMode(initialMode);
  }, [initialMode]);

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
    () => normalizePhoneNumberE164(regDialCode, regPhoneDigits),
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
    if (!regPhoneE164) {
      setOnboardError('Please enter a valid Phone Number with country code for SMS OTP.');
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
      setRegPhoneVerified(false);
      setRegEmailVerifiedAt(undefined);
      setRegPhoneVerifiedAt(undefined);
      setRegStep('verify');
      showToast('Step 2: Verify your Email ID and Phone Number via OTP.', 'info');
    } catch (err) {
      setOnboardError(formatCloudErrorMessage(err));
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleCompleteVerifiedRegister = async () => {
    setOnboardError('');
    if (!regEmailVerified || !regPhoneVerified) {
      setOnboardError('Please verify both your Email ID and Phone Number via OTP to continue.');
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
        phoneVerified: true,
        emailVerifiedAt: regEmailVerifiedAt || Date.now(),
        phoneVerifiedAt: regPhoneVerifiedAt || Date.now()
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
        setRegPhoneVerified(false);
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

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentError('');
    setStudentBusy(true);
    try {
      const err = await onStudentLogin(studentCode);
      if (err) {
        setStudentError(err);
      }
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
                    {savedAccounts.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-500">
                          Cached on this device
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {savedAccounts.map((acc) => (
                            <button
                              key={acc.key}
                              type="button"
                              onClick={() => {
                                setLoginEmail(acc.profile.email || acc.key);
                                if (acc.profile.workspaceCode) {
                                  setLoginWorkspaceCode(acc.profile.workspaceCode);
                                }
                                setTeacherError('');
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-left transition text-[11px]"
                            >
                              <span className="font-bold text-slate-800 block leading-tight">
                                {acc.profile.fullName || 'Teacher'}
                              </span>
                              <span className="text-[10px] text-indigo-600 font-medium">
                                {acc.profile.email}
                                {acc.profile.workspaceCode ? ` · ${acc.profile.workspaceCode}` : ''}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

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
                        Create a verified cloud teacher account. Both your{' '}
                        <strong>Email ID</strong> and <strong>Phone Number</strong> will be verified
                        by OTP to prevent fake accounts.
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
                            Teacher Phone Number * (OTP Verified)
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
                              required
                              value={regPhoneDigits}
                              onChange={(e) =>
                                setRegPhoneDigits(e.target.value.replace(/[^\d]/g, ''))
                              }
                              placeholder="10-digit mobile number"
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
                              : 'Continue to Email & Phone Verification'}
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
                            <span>Verify Email ID &amp; Phone OTP</span>
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Complete both checks below to activate your verified teacher account.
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
                        phoneE164={regPhoneE164}
                        emailVerified={regEmailVerified}
                        phoneVerified={regPhoneVerified}
                        teacherPin={regPin}
                        allowPhoneEdit={false}
                        containerIdPrefix="auth-register"
                        onEmailVerified={(ts) => {
                          setRegEmailVerified(true);
                          setRegEmailVerifiedAt(ts);
                          setOnboardError('');
                        }}
                        onPhoneVerified={(_verifiedPhone, ts) => {
                          setRegPhoneVerified(true);
                          setRegPhoneVerifiedAt(ts);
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
                        disabled={registerBusy || !regEmailVerified || !regPhoneVerified}
                        onClick={() => void handleCompleteVerifiedRegister()}
                        className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white font-bold text-xs rounded-xl shadow-sm transition whitespace-nowrap"
                      >
                        {registerBusy
                          ? 'Creating Verified Workspace...'
                          : regEmailVerified && regPhoneVerified
                            ? 'Complete Verified Registration & Enter'
                            : 'Verify Email & Phone OTP First'}
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            {/* STUDENT ENTRY PANEL */}
            {portalMode === 'student' && (
              <div className="space-y-4 pt-1">
                <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-100 text-xs text-sky-900 flex items-start space-x-2.5">
                  <KeyRound className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    Enter the <strong>Unique Student ID</strong> given by your teacher (e.g.{' '}
                    <span className="font-mono font-bold">AM-48291A</span>) to open your account
                    from any phone, tablet, or computer.
                  </span>
                </div>

                <form onSubmit={handleStudentSubmit} className="space-y-3">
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
                    className="w-full py-2.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap"
                  >
                    <ArrowRightCircle className="w-4 h-4" />
                    <span>{studentBusy ? 'Opening Your Account...' : 'Open My Student Account'}</span>
                  </button>
                </form>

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
