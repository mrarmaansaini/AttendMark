import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  FileUp,
  Fingerprint,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Printer,
  RefreshCw,
  Share2,
  ShieldCheck,
  User,
  Video
} from 'lucide-react';
import {
  AttendanceStatus,
  AttendMarkDb,
  LiveMeetingDoc,
  ReportCardData,
  StudentAuthDoc,
  StudentAuthMethod,
  StudentPassPayload,
  StudentPortalContext,
  StudentTab,
  SyncStatus,
  ToastType
} from '../../types/attendmark';
import { getGrade, isValidTeacherEmail } from '../../utils/attendmarkHelpers';
import {
  changeStudentAuthLock,
  fetchAllStudentPassesFromCloud,
  formatCloudErrorMessage,
  getStudentLockSummary,
  subscribeStudentPass,
  verifyAndActivateStudent
} from '../../utils/cloudSync';
import {
  formatRemainingCooldown,
  hasLocalStudentDeviceKey,
  registerStudentDeviceCredential
} from '../../utils/studentSecurity';
import { fetchMeetingDoc } from '../../utils/liveMeetingSync';
import { LiveClassroomRoom } from '../live/LiveClassroomRoom';
import { saveStoredStudentPass } from '../../utils/storage';
import { PWAInstallButton } from '../PWAInstallButton';

interface StudentShellProps {
  ctx: StudentPortalContext;
  onUpdateDb: (nextDb: AttendMarkDb) => void;
  onRefreshPass: () => void;
  onSwitchTeacher: (workspaceCode: string) => void;
  onLogout: () => void;
  onOpenReportCard: (report: ReportCardData) => void;
  showToast: (message: string, type?: ToastType) => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

export const StudentShell: React.FC<StudentShellProps> = ({
  ctx,
  onUpdateDb,
  onRefreshPass,
  onSwitchTeacher,
  onLogout,
  onOpenReportCard,
  showToast
}) => {
  const [activeTab, setActiveTab] = useState<StudentTab>('dashboard');
  const [noticeFilter, setNoticeFilter] = useState<'ALL' | 'HOMEWORK' | 'EXAM' | 'NOTICE'>('ALL');
  const [calendarCursor, setCalendarCursor] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'
  );

  // Student self-service ID Lock state
  const [lockDoc, setLockDoc] = useState<StudentAuthDoc | null>(null);
  const [lockLoading, setLockLoading] = useState(false);
  const [showLockEditor, setShowLockEditor] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState('');
  const [verifyMode, setVerifyMode] = useState<'device' | 'password'>('device');
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [actRollInput, setActRollInput] = useState('');
  const [actSetupCodeInput, setActSetupCodeInput] = useState('');
  const [targetLockChoice, setTargetLockChoice] = useState<'hybrid' | 'passkey' | 'password'>('hybrid');
  const [newLockPin, setNewLockPin] = useState('');
  const [confirmLockPin, setConfirmLockPin] = useState('');
  const [cooldownTick, setCooldownTick] = useState(Date.now());

  const teacherDocIdsKey = useMemo(
    () =>
      ctx.teachers
        .map((t) => t.passDocId)
        .filter(Boolean)
        .join('|'),
    [ctx.teachers]
  );

  // Discover any newly linked teachers on mount and subscribe live to all teacher passes for this Unique ID
  useEffect(() => {
    const code = (ctx.student.uniqueCode || '').trim().toUpperCase();
    if (!code) return;

    let cancelled = false;

    void fetchAllStudentPassesFromCloud(code)
      .then((res) => {
        if (!cancelled && res.status === 'found') {
          onRefreshPass();
        }
      })
      .catch(() => {});

    const docIds = teacherDocIdsKey
      ? Array.from(new Set(teacherDocIdsKey.split('|').filter(Boolean)))
      : [code];

    const unsubs = docIds.map((docId) =>
      subscribeStudentPass(
        docId,
        () => {
          onRefreshPass();
        },
        () => {
          void fetchAllStudentPassesFromCloud(code)
            .then((res) => {
              if (cancelled) return;
              if (res.status === 'found') {
                onRefreshPass();
                const stillActive = res.passes.some(
                  (p) => p.workspaceCode === ctx.workspaceCode
                );
                if (!stillActive && res.passes[0]?.workspaceCode) {
                  onSwitchTeacher(res.passes[0].workspaceCode);
                }
                showToast('One linked class was removed; your other teacher records remain active.', 'info');
              } else {
                showToast(
                  'Your Unique Student ID has been deactivated or updated by your teacher.',
                  'warning'
                );
                onLogout();
              }
            })
            .catch(() => {
              onRefreshPass();
            });
        },
        (status) => setSyncStatus(status)
      )
    );

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
    // Subscribe per unique student code & active teacher slot docs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.student.uniqueCode, teacherDocIdsKey]);

  // Load current Student ID lock status when opening Profile tab
  useEffect(() => {
    const code = (ctx.student.uniqueCode || '').trim().toUpperCase();
    if (!code || activeTab !== 'profile') return;
    let cancelled = false;
    setLockLoading(true);
    void getStudentLockSummary(code)
      .then((docSummary) => {
        if (cancelled) return;
        setLockDoc(docSummary);
        if (docSummary?.activated) {
          const supportsDev =
            docSummary.authMethod === 'passkey' ||
            docSummary.authMethod === 'device_key' ||
            docSummary.authMethod === 'hybrid';
          const hasPin = Boolean(docSummary.pinHash);
          if (supportsDev && (hasLocalStudentDeviceKey(code) || !hasPin)) {
            setVerifyMode('device');
          } else {
            setVerifyMode('password');
          }
          if (docSummary.authMethod === 'password') {
            setTargetLockChoice('password');
          } else if (docSummary.authMethod === 'passkey' || docSummary.authMethod === 'device_key') {
            setTargetLockChoice('passkey');
          } else {
            setTargetLockChoice('hybrid');
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLockLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ctx.student.uniqueCode, activeTab]);

  useEffect(() => {
    if (!lockDoc?.lockUntil || lockDoc.lockUntil <= Date.now()) return;
    const id = window.setInterval(() => setCooldownTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lockDoc?.lockUntil]);

  const isLockCooldown = Boolean(lockDoc?.lockUntil && lockDoc.lockUntil > cooldownTick);
  const lockCooldownText =
    lockDoc?.lockUntil && lockDoc.lockUntil > cooldownTick
      ? formatRemainingCooldown(lockDoc.lockUntil)
      : '';

  // Attendance stats
  const attendanceStats = useMemo(() => {
    const entries = Object.entries(ctx.attendanceByDate).sort((a, b) => b[0].localeCompare(a[0]));
    let present = 0;
    let absent = 0;
    let late = 0;
    let excused = 0;
    entries.forEach(([, st]) => {
      if (st === 'PRESENT') present++;
      else if (st === 'ABSENT') absent++;
      else if (st === 'LATE') late++;
      else if (st === 'EXCUSED') excused++;
    });
    const total = entries.length;
    const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 100;
    return { entries, present, absent, late, excused, total, rate };
  }, [ctx.attendanceByDate]);

  // Academic summary
  const marksSummary = useMemo(() => {
    let totalMax = 0;
    let totalObtained = 0;
    const rows = ctx.exams.map((ex) => {
      const m = ctx.marks.find((mk) => mk.examId === ex.id);
      const obtained = m ? Number(m.marksObtained) || 0 : 0;
      totalMax += ex.maxMarks;
      totalObtained += obtained;
      const pct = ex.maxMarks > 0 ? (obtained / ex.maxMarks) * 100 : 0;
      const grade = getGrade(pct);
      const rank = ctx.examRanksByExamId[ex.id] || 1;
      return {
        exam: ex,
        obtained,
        pct,
        grade,
        rank,
        passed: pct >= 33
      };
    });
    const avgPct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
    const avgGrade = totalMax > 0 ? getGrade(avgPct) : '-';
    return { rows, totalMax, totalObtained, avgPct, avgGrade };
  }, [ctx.exams, ctx.marks, ctx.examRanksByExamId]);

  const sortedNotices = useMemo(
    () => [...ctx.notices].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    [ctx.notices]
  );

  const filteredNotices = useMemo(() => {
    if (noticeFilter === 'ALL') return sortedNotices;
    return sortedNotices.filter((n) => (n.category || 'NOTICE') === noticeFilter);
  }, [sortedNotices, noticeFilter]);

  const handleOpenMyReportCard = () => {
    const report: ReportCardData = {
      schoolName: ctx.teacher.schoolName || 'AttendMark Academy',
      academicYear: ctx.cls.academicYear || '2024-2025',
      studentName: ctx.student.name,
      rollNo: ctx.student.rollNo,
      className: `${ctx.cls.name} (${ctx.cls.section || 'General'})`,
      guardianPhone: ctx.student.guardianPhoneE164 || '-',
      teacherName: ctx.teacher.fullName || 'Class Teacher',
      rows: marksSummary.rows.map((r) => ({
        examName: r.exam.name,
        maxMarks: r.exam.maxMarks,
        marksObtained: r.obtained,
        percentage: r.pct,
        grade: r.grade,
        passed: r.passed
      })),
      totalMax: marksSummary.totalMax,
      totalObtained: marksSummary.totalObtained,
      overallPct: marksSummary.avgPct,
      overallGrade: marksSummary.avgGrade === '-' ? 'F' : marksSummary.avgGrade,
      overallPassed: marksSummary.avgPct >= 33
    };
    onOpenReportCard(report);
  };

  const [activeLiveRoom, setActiveLiveRoom] = useState<{
    meeting: LiveMeetingDoc;
    participantId: string;
  } | null>(null);

  const liveTeacherEnrollments = useMemo(
    () => ctx.teachers.filter((t) => t.activeMeeting && t.activeMeeting.status === 'live'),
    [ctx.teachers]
  );

  const handleCopyUniqueCode = async () => {
    try {
      await navigator.clipboard.writeText(ctx.student.uniqueCode);
      showToast(`Copied Unique Student ID: ${ctx.student.uniqueCode}`, 'success');
    } catch {
      showToast(`Unique Student ID: ${ctx.student.uniqueCode}`, 'info');
    }
  };

  const handleShareStudentId = async () => {
    const code = (ctx.student.uniqueCode || '').trim().toUpperCase();
    if (!code) return;
    const portalUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const shareText = `AttendMark v3.0 Student Access\nStudent: ${ctx.student.name} (Roll ${
      ctx.student.rollNo
    }, ${ctx.cls.name})\nPermanent Student ID: ${code}\n${
      portalUrl ? `Portal: ${portalUrl}\n` : ''
    }Open AttendMark -> Student Mode and enter this ID to view attendance, marks, and join live classes.`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `AttendMark ID - ${ctx.student.name}`,
          text: shareText
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }

    await handleCopyUniqueCode();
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
              'This Student Pass lacks a valid Teacher Email ID. Ask your teacher to re-export.',
              'error'
            );
            return;
          }
          saveStoredStudentPass(passData);
          onRefreshPass();
          showToast('Student Pass updated!', 'success');
        } else if (data && data.classes && data.students) {
          if (!isValidTeacherEmail(data.profile?.email)) {
            showToast('Backup file lacks a valid Teacher Email ID.', 'error');
            return;
          }
          onUpdateDb(data as AttendMarkDb);
          showToast('Class backup loaded!', 'success');
        } else {
          showToast('Unrecognized JSON file.', 'error');
        }
      } catch (err) {
        showToast('Failed to read JSON: ' + (err as Error).message, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCloudRefresh = async () => {
    setIsSyncing(true);
    try {
      const res = await fetchAllStudentPassesFromCloud(ctx.student.uniqueCode);
      if (res.status === 'found') {
        onRefreshPass();
        setSyncStatus('synced');
        showToast(
          res.passes.length > 1
            ? `Synced latest records across ${res.passes.length} teachers!`
            : 'Latest records synced from cloud!',
          'success'
        );
      } else if (res.status === 'revoked') {
        showToast('This Unique Student ID was deactivated by your teacher.', 'error');
        onLogout();
      } else {
        showToast('No cloud snapshot found yet—showing cached records.', 'info');
      }
    } catch (err) {
      setSyncStatus('offline');
      showToast(formatCloudErrorMessage(err), 'warning');
    } finally {
      setIsSyncing(false);
    }
  };

  const openLockEditor = () => {
    const code = (ctx.student.uniqueCode || '').trim().toUpperCase();
    setLockError('');
    setCurrentPinInput('');
    setActRollInput('');
    setActSetupCodeInput('');
    setNewLockPin('');
    setConfirmLockPin('');
    if (lockDoc?.activated) {
      const supportsDev =
        lockDoc.authMethod === 'passkey' ||
        lockDoc.authMethod === 'device_key' ||
        lockDoc.authMethod === 'hybrid';
      const hasPin = Boolean(lockDoc.pinHash);
      setVerifyMode(supportsDev && (hasLocalStudentDeviceKey(code) || !hasPin) ? 'device' : 'password');
      if (lockDoc.authMethod === 'password') setTargetLockChoice('password');
      else if (lockDoc.authMethod === 'passkey' || lockDoc.authMethod === 'device_key') {
        setTargetLockChoice('passkey');
      } else {
        setTargetLockChoice('hybrid');
      }
    } else {
      setTargetLockChoice('hybrid');
    }
    setShowLockEditor(true);
  };

  const handleSaveIdLock = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = (ctx.student.uniqueCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    setLockError('');

    if (targetLockChoice === 'hybrid' || targetLockChoice === 'password') {
      if (newLockPin.trim().length < 6) {
        setLockError('Choose a new Password / PIN of at least 6 characters.');
        return;
      }
      if (newLockPin.trim() !== confirmLockPin.trim()) {
        setLockError('New Password / PIN and Confirm Password do not match.');
        return;
      }
    }

    setLockBusy(true);
    try {
      if (!lockDoc || !lockDoc.activated) {
        if (!actRollInput.trim()) {
          setLockError('Enter your Roll Number to verify your identity.');
          return;
        }
        if (lockDoc?.setupCodeHash && !actSetupCodeInput.trim()) {
          setLockError('Enter the Permanent Security Code assigned by your teacher.');
          return;
        }

        let chosenMethod: StudentAuthMethod = 'password';
        let webAuthnCredentialId = '';
        let webAuthnPublicKey = '';
        let deviceKeyPublicKey = '';
        let methodLabel = 'Password / PIN';

        if (targetLockChoice === 'passkey' || targetLockChoice === 'hybrid') {
          const reg = await registerStudentDeviceCredential({
            uniqueCode: cleanCode,
            studentName: ctx.student.name || cleanCode,
            preferPasskey: true
          });
          webAuthnCredentialId = reg.webAuthnCredentialId;
          webAuthnPublicKey = reg.webAuthnPublicKey;
          deviceKeyPublicKey = reg.deviceKeyPublicKey;
          if (targetLockChoice === 'hybrid') {
            chosenMethod = 'hybrid';
            methodLabel = reg.usedPasskey
              ? 'Passkey + Backup Password'
              : 'Device Key + Backup Password';
          } else {
            chosenMethod = reg.usedPasskey ? 'passkey' : 'device_key';
            methodLabel = reg.usedPasskey
              ? 'Fingerprint / Face Passkey'
              : 'Passwordless Device Key';
          }
        }

        const updatedDoc = await verifyAndActivateStudent({
          uniqueCode: cleanCode,
          rollNo: actRollInput.trim(),
          setupCode: actSetupCodeInput.trim(),
          authMethod: chosenMethod,
          pin: targetLockChoice === 'passkey' ? undefined : newLockPin.trim(),
          webAuthnCredentialId,
          webAuthnPublicKey,
          deviceKeyPublicKey,
          lastMethodLabel: methodLabel
        });
        setLockDoc(updatedDoc);
        setShowLockEditor(false);
        setNewLockPin('');
        setConfirmLockPin('');
        setActRollInput('');
        setActSetupCodeInput('');
        showToast(`ID lock active: ${updatedDoc.lastMethodLabel}`, 'success');
      } else {
        if (verifyMode === 'password' && !currentPinInput.trim()) {
          setLockError('Enter your current Password / PIN to authorize this change.');
          return;
        }
        const res = await changeStudentAuthLock({
          uniqueCode: cleanCode,
          verificationMode: verifyMode,
          currentPin: currentPinInput.trim(),
          targetChoice: targetLockChoice,
          newPin: newLockPin.trim(),
          studentName: ctx.student.name
        });
        setLockDoc(res.authDoc);
        setShowLockEditor(false);
        setCurrentPinInput('');
        setNewLockPin('');
        setConfirmLockPin('');
        showToast(
          res.cloudSynced
            ? `ID lock updated (${res.authDoc.lastMethodLabel}). Your Permanent Security Code stayed unchanged.`
            : `ID lock updated on this device (${res.authDoc.lastMethodLabel}). Your Permanent Security Code stayed unchanged.`,
          'success'
        );
      }
    } catch (err) {
      const refreshed = await getStudentLockSummary(cleanCode).catch(() => null);
      if (refreshed) setLockDoc(refreshed);
      setLockError(formatCloudErrorMessage(err));
    } finally {
      setLockBusy(false);
    }
  };

  const calendarCells = useMemo(() => {
    const { year, month } = calendarCursor;
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{
      key: string;
      day: number | null;
      dateIso: string | null;
      status: AttendanceStatus | null;
    }> = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push({ key: `blank-${i}`, day: null, dateIso: null, status: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateIso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        key: dateIso,
        day: d,
        dateIso,
        status: ctx.attendanceByDate[dateIso] || null
      });
    }
    return cells;
  }, [calendarCursor, ctx.attendanceByDate]);

  const navItems: Array<{ id: StudentTab; label: string; mobLabel: string; icon: React.ReactNode }> = [
    {
      id: 'dashboard',
      label: 'My Dashboard',
      mobLabel: 'Home',
      icon: <LayoutDashboard className="w-4 h-4" />
    },
    {
      id: 'live',
      label: 'Live Class',
      mobLabel: 'Live',
      icon: <Video className="w-4 h-4" />
    },
    {
      id: 'attendance',
      label: 'Attendance History',
      mobLabel: 'Attend',
      icon: <CalendarDays className="w-4 h-4" />
    },
    {
      id: 'marks',
      label: 'Marks & Report Card',
      mobLabel: 'Marks',
      icon: <Award className="w-4 h-4" />
    },
    {
      id: 'notices',
      label: 'Notices & Teacher',
      mobLabel: 'Notices',
      icon: <Megaphone className="w-4 h-4" />
    },
    {
      id: 'profile',
      label: 'My Profile & Sync',
      mobLabel: 'Profile',
      icon: <User className="w-4 h-4" />
    }
  ];

  const getStatusBadge = (status: AttendanceStatus) => {
    switch (status) {
      case 'PRESENT':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'ABSENT':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'LATE':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'EXCUSED':
        return 'bg-sky-50 text-sky-700 border-sky-200';
    }
  };

  const getCategoryBadge = (category: string) => {
    if (category === 'HOMEWORK') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (category === 'EXAM') return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-sky-50 text-sky-700 border-sky-200';
  };

  const studentInitial = (ctx.student.name || 'S').charAt(0).toUpperCase();

  return (
    <div className="flex-1 flex flex-col">
      {/* STUDENT TOP HEADER */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3 shrink-0">
            <img
              src="/icon.png"
              className="w-10 h-10 rounded-xl shadow-md shadow-sky-200/50 object-cover border border-sky-100"
              alt="AttendMark"
            />
            <div>
              <span className="text-xl font-extrabold tracking-tight bg-gradient-to-r from-sky-600 to-indigo-700 bg-clip-text text-transparent">
                AttendMark
              </span>
              <span className="hidden sm:inline-block ml-2 text-xs font-semibold text-sky-700 font-mono">
                v3.0
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3">
            <div
              className={`hidden sm:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap ${
                syncStatus === 'offline'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              {syncStatus === 'offline' ? (
                <CloudOff className="w-3.5 h-3.5" />
              ) : (
                <Cloud className="w-3.5 h-3.5" />
              )}
              <span>{syncStatus === 'offline' ? 'Offline Cache' : 'Live Sync'}</span>
            </div>

            <div className="hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-xs">
              <span className="text-sky-600 font-semibold">ID:</span>
              <span className="font-mono font-extrabold text-sky-900">{ctx.student.uniqueCode}</span>
            </div>

            <div className="hidden md:flex items-center space-x-2 pl-2 border-l border-slate-200">
              <div className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center font-bold text-xs">
                <span>{studentInitial}</span>
              </div>
              <div>
                <p className="text-xs font-bold text-slate-800 leading-tight">{ctx.student.name}</p>
                <p className="text-[10px] text-slate-400 leading-tight">
                  {ctx.cls.name} ({ctx.cls.section || 'General'})
                </p>
              </div>
            </div>

            <PWAInstallButton variant="header" accent="sky" />

            <button
              type="button"
              onClick={onLogout}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition border border-slate-200 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-600" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* STUDENT MAIN CONTAINER */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1 w-full flex flex-col md:flex-row gap-6">
        {/* STUDENT SIDEBAR */}
        <aside className="w-full md:w-64 shrink-0 no-print hidden md:block">
          <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm sticky top-24 space-y-1">
            {navItems.map((item) => {
              const isSelected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-sm transition ${
                    isSelected
                      ? 'font-bold bg-sky-50 text-sky-700 shadow-sm'
                      : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* STUDENT PANELS */}
        <main className="flex-1 min-w-0 pb-20 md:pb-6 space-y-5">
          {ctx.teachers.length > 1 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    My Enrolled Teachers ({ctx.teachers.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Switch teachers to view each subject&apos;s attendance, marks, notices, and live
                    classes.
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-sky-700">
                  Active: {ctx.teacher.fullName || 'Class Teacher'} &middot; {ctx.cls.name}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {ctx.teachers.map((t) => {
                  const isActive =
                    (t.workspaceCode && t.workspaceCode === ctx.workspaceCode) ||
                    (!t.workspaceCode && t.passDocId === ctx.passDocId);
                  const isLive = t.activeMeeting?.status === 'live';
                  return (
                    <button
                      key={`${t.workspaceCode || t.passDocId}_${t.teacher.email}`}
                      type="button"
                      onClick={() => onSwitchTeacher(t.workspaceCode || t.passDocId)}
                      className={`p-3 rounded-xl border text-left transition flex items-start justify-between gap-2 ${
                        isActive
                          ? 'border-sky-600 bg-sky-50/80 ring-2 ring-sky-500/20'
                          : 'border-slate-200 bg-slate-50/60 hover:bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {t.teacher.fullName || 'Class Teacher'}
                        </p>
                        <p className="text-[11px] font-semibold text-indigo-700 truncate">
                          {t.cls.name} ({t.cls.section || 'General'})
                        </p>
                        <p className="text-[10px] text-slate-400 truncate mt-0.5">
                          {t.teacher.schoolName || 'AttendMark Academy'}
                        </p>
                      </div>
                      <div className="shrink-0 flex flex-col items-end space-y-1">
                        {isLive && (
                          <span className="text-[10px] font-extrabold text-rose-600 whitespace-nowrap">
                            ● Live
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold whitespace-nowrap ${
                            isActive ? 'text-sky-700' : 'text-slate-400'
                          }`}
                        >
                          {isActive ? 'Viewing' : 'Switch'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1. STUDENT DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {liveTeacherEnrollments.map((liveTeacher) => {
                const meeting = liveTeacher.activeMeeting;
                if (!meeting) return null;
                return (
                  <div
                    key={meeting.meetingId}
                    className="bg-gradient-to-r from-rose-600 via-indigo-600 to-violet-700 rounded-3xl p-5 text-white shadow-xl flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white shrink-0">
                        <Video className="w-6 h-6 animate-bounce" />
                      </div>
                      <div>
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 bg-white/25 rounded-md">
                          Live Class Now &middot; {liveTeacher.teacher.fullName || 'Teacher'}
                        </span>
                        <h3 className="text-lg font-bold mt-1">{meeting.title}</h3>
                        <p className="text-xs text-rose-100">
                          {meeting.className} &middot; Host is live
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const docData = await fetchMeetingDoc(meeting.meetingId);
                        if (docData) {
                          setActiveLiveRoom({
                            meeting: docData,
                            participantId:
                              liveTeacher.passDocId ||
                              ctx.passDocId ||
                              ctx.student.uniqueCode.trim().toUpperCase()
                          });
                        } else {
                          showToast('Could not load live meeting details.', 'error');
                        }
                      }}
                      className="px-5 py-3 bg-white text-rose-700 hover:bg-rose-50 text-xs font-extrabold rounded-2xl shadow-lg transition whitespace-nowrap"
                    >
                      Join Live Class
                    </button>
                  </div>
                );
              })}

              <div className="bg-gradient-to-r from-sky-600 via-indigo-700 to-violet-700 rounded-3xl p-6 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <span className="text-[11px] font-bold text-sky-200 font-mono">
                    Roll No {ctx.student.rollNo} &middot; ID {ctx.student.uniqueCode}
                  </span>
                  <h2 className="text-2xl font-extrabold mt-0.5">Hello, {ctx.student.name}</h2>
                  <p className="text-xs text-sky-100/90 mt-1">
                    {ctx.cls.name} ({ctx.cls.section || 'General'}) &middot; Teacher:{' '}
                    {ctx.teacher.fullName || 'Class Teacher'} &middot;{' '}
                    {ctx.teacher.schoolName || 'AttendMark Academy'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenMyReportCard}
                  className="px-4 py-2.5 bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-extrabold rounded-xl shadow transition flex items-center space-x-1.5 self-start sm:self-auto whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>My Report Card (PDF)</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">Attendance Rate</p>
                  <p className="text-2xl font-bold text-emerald-600 mt-1 tabular-nums">
                    {attendanceStats.rate}%
                  </p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">Classes Attended</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {attendanceStats.present + attendanceStats.late} / {attendanceStats.total}
                  </p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">Average Grade</p>
                  <p className="text-2xl font-bold text-indigo-600 mt-1">{marksSummary.avgGrade}</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">Class Rank</p>
                  <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
                    #{ctx.overallRank} / {ctx.totalStudents}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-slate-800 text-sm">Recent Attendance</h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('attendance')}
                      className="text-xs font-semibold text-sky-600 hover:text-sky-800"
                    >
                      View Calendar &rarr;
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {attendanceStats.entries.length === 0 ? (
                      <p className="text-xs text-slate-400 py-4 text-center">
                        No attendance records synced yet.
                      </p>
                    ) : (
                      attendanceStats.entries.slice(0, 5).map(([dateIso, status]) => (
                        <div key={dateIso} className="py-2.5 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 font-mono">{dateIso}</span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] border ${getStatusBadge(
                              status
                            )}`}
                          >
                            {status}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-slate-800 text-sm">Latest Notices &amp; Homework</h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('notices')}
                      className="text-xs font-semibold text-sky-600 hover:text-sky-800"
                    >
                      See All &rarr;
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {sortedNotices.length === 0 ? (
                      <p className="text-xs text-slate-400 py-4 text-center">
                        No notices published for this class yet.
                      </p>
                    ) : (
                      sortedNotices.slice(0, 3).map((n) => (
                        <div
                          key={n.id}
                          className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="font-bold text-slate-700">
                              {n.category || 'NOTICE'}
                            </span>
                            <span className="font-mono">{n.date}</span>
                          </div>
                          <p className="text-xs font-bold text-slate-800">{n.title}</p>
                          <p className="text-[11px] text-slate-600 line-clamp-2">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 1.5 LIVE CLASS TAB */}
          {activeTab === 'live' && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Live Classroom</h1>
                <p className="text-sm text-slate-500">
                  Join live video lectures, interactive whiteboard, polls, Q&amp;A, and auto 75% attendance tracking.
                </p>
              </div>

              {liveTeacherEnrollments.length > 0 ? (
                <div className="space-y-4">
                  {liveTeacherEnrollments.map((liveTeacher) => {
                    const meeting = liveTeacher.activeMeeting;
                    if (!meeting) return null;
                    return (
                      <div
                        key={meeting.meetingId}
                        className="bg-gradient-to-r from-rose-600 via-indigo-600 to-violet-700 rounded-3xl p-6 text-white shadow-xl space-y-4"
                      >
                        <div className="flex items-center space-x-3">
                          <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white shrink-0">
                            <Video className="w-6 h-6 animate-bounce" />
                          </div>
                          <div>
                            <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 bg-white/25 rounded-md">
                              Active Live Class &middot; {liveTeacher.teacher.fullName || 'Teacher'}
                            </span>
                            <h3 className="text-xl font-bold mt-1">{meeting.title}</h3>
                            <p className="text-xs text-rose-100">
                              {meeting.className} &middot; Started at{' '}
                              {new Date(meeting.startedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={async () => {
                            const docData = await fetchMeetingDoc(meeting.meetingId);
                            if (docData) {
                              setActiveLiveRoom({
                                meeting: docData,
                                participantId:
                                  liveTeacher.passDocId ||
                                  ctx.passDocId ||
                                  ctx.student.uniqueCode.trim().toUpperCase()
                              });
                            } else {
                              showToast('Could not load live meeting details.', 'error');
                            }
                          }}
                          className="w-full py-3.5 bg-white text-rose-700 hover:bg-rose-50 text-sm font-extrabold rounded-2xl shadow-lg transition flex items-center justify-center space-x-2"
                        >
                          <Video className="w-4 h-4" />
                          <span>Join Live Class Room Now</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
                  <div className="w-16 h-16 mx-auto rounded-3xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                    <Video className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">No Active Live Class Right Now</h3>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    When any of your teachers starts a live class, a notification and one-tap join button will appear here automatically.
                  </p>
                </div>
              )}
            </div>
          )}

          {activeLiveRoom && (
            <LiveClassroomRoom
              role="student"
              initialMeeting={activeLiveRoom.meeting}
              participantId={activeLiveRoom.participantId}
              participantName={ctx.student.name}
              participantRollNo={ctx.student.rollNo}
              studentRecord={ctx.student}
              onExitRoom={() => {
                setActiveLiveRoom(null);
                onRefreshPass();
              }}
              showToast={showToast}
            />
          )}

          {/* 2. STUDENT ATTENDANCE */}
          {activeTab === 'attendance' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">My Attendance Record</h1>
                <p className="text-sm text-slate-500">
                  Day-by-day presence log synced live from your teacher.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
                  <p className="text-xs font-semibold text-emerald-700">Present</p>
                  <p className="text-2xl font-extrabold text-emerald-800 tabular-nums">
                    {attendanceStats.present}
                  </p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4">
                  <p className="text-xs font-semibold text-rose-700">Absent</p>
                  <p className="text-2xl font-extrabold text-rose-800 tabular-nums">
                    {attendanceStats.absent}
                  </p>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                  <p className="text-xs font-semibold text-amber-700">Late</p>
                  <p className="text-2xl font-extrabold text-amber-800 tabular-nums">
                    {attendanceStats.late}
                  </p>
                </div>
                <div className="bg-sky-50 border border-sky-200 rounded-2xl p-4">
                  <p className="text-xs font-semibold text-sky-700">Excused</p>
                  <p className="text-2xl font-extrabold text-sky-800 tabular-nums">
                    {attendanceStats.excused}
                  </p>
                </div>
              </div>

              {/* Monthly Attendance Calendar */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm">Monthly Attendance Calendar</h3>
                    <p className="text-xs text-slate-500">
                      Color-coded daily status for{' '}
                      <span className="font-semibold text-slate-700">
                        {MONTH_NAMES[calendarCursor.month]} {calendarCursor.year}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCalendarCursor((prev) =>
                          prev.month === 0
                            ? { year: prev.year - 1, month: 11 }
                            : { year: prev.year, month: prev.month - 1 }
                        )
                      }
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-bold text-slate-800 min-w-[110px] text-center">
                      {MONTH_NAMES[calendarCursor.month]} {calendarCursor.year}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCalendarCursor((prev) =>
                          prev.month === 11
                            ? { year: prev.year + 1, month: 0 }
                            : { year: prev.year, month: prev.month + 1 }
                        )
                      }
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-400 uppercase">
                  <div>Sun</div>
                  <div>Mon</div>
                  <div>Tue</div>
                  <div>Wed</div>
                  <div>Thu</div>
                  <div>Fri</div>
                  <div>Sat</div>
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {calendarCells.map((cell) => {
                    if (!cell.day) {
                      return <div key={cell.key} className="h-12 rounded-xl bg-slate-50/40" />;
                    }
                    let cellCls =
                      'h-12 rounded-xl border flex flex-col items-center justify-center text-xs transition ';
                    let tag = '';
                    if (cell.status === 'PRESENT') {
                      cellCls += 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold';
                      tag = 'P';
                    } else if (cell.status === 'ABSENT') {
                      cellCls += 'bg-rose-50 border-rose-300 text-rose-800 font-bold';
                      tag = 'A';
                    } else if (cell.status === 'LATE') {
                      cellCls += 'bg-amber-50 border-amber-300 text-amber-800 font-bold';
                      tag = 'L';
                    } else if (cell.status === 'EXCUSED') {
                      cellCls += 'bg-sky-50 border-sky-300 text-sky-800 font-bold';
                      tag = 'E';
                    } else {
                      cellCls += 'bg-white border-slate-100 text-slate-500';
                    }
                    return (
                      <div key={cell.key} className={cellCls} title={cell.dateIso || ''}>
                        <span className="tabular-nums">{cell.day}</span>
                        {tag && <span className="text-[9px] font-black leading-none mt-0.5">{tag}</span>}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 pt-1">
                  <span>P · Present</span>
                  <span>A · Absent</span>
                  <span>L · Late</span>
                  <span>E · Excused</span>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="font-bold text-slate-800 text-sm">Date-by-Date Attendance Log</h3>
                  <span className="text-xs text-slate-500 tabular-nums">
                    Total Days: {attendanceStats.total}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase border-b border-slate-200">
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4">Class</th>
                        <th className="py-3 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {attendanceStats.entries.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-8 text-center text-xs text-slate-400">
                            No attendance dates marked yet.
                          </td>
                        </tr>
                      ) : (
                        attendanceStats.entries.map(([dateIso, status]) => (
                          <tr key={dateIso} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700">
                              {dateIso}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600">{ctx.cls.name}</td>
                            <td className="py-3 px-4 text-right">
                              <span
                                className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] border ${getStatusBadge(
                                  status
                                )}`}
                              >
                                {status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 3. STUDENT MARKS */}
          {activeTab === 'marks' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">My Marks &amp; Report Card</h1>
                  <p className="text-sm text-slate-500 tabular-nums">
                    {marksSummary.rows.length > 0
                      ? `Cumulative: ${marksSummary.totalObtained} / ${
                          marksSummary.totalMax
                        } (${marksSummary.avgPct.toFixed(1)}%) · Grade ${
                          marksSummary.avgGrade
                        } · Class Rank #${ctx.overallRank}`
                      : 'No exams recorded yet.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenMyReportCard}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm flex items-center space-x-1.5 self-start sm:self-auto whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print / Save Report Card PDF</span>
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase border-b border-slate-200">
                        <th className="py-3 px-4">Subject / Exam</th>
                        <th className="py-3 px-4">Type &amp; Date</th>
                        <th className="py-3 px-4 text-center">Marks</th>
                        <th className="py-3 px-4 text-center">%</th>
                        <th className="py-3 px-4 text-center">Grade</th>
                        <th className="py-3 px-4 text-center">Class Rank</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {marksSummary.rows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-xs text-slate-400">
                            No exams have been published for your class yet.
                          </td>
                        </tr>
                      ) : (
                        marksSummary.rows.map((row) => (
                          <tr key={row.exam.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-bold text-slate-900">{row.exam.name}</td>
                            <td className="py-3 px-4 text-xs text-slate-500">
                              {row.exam.examType || 'EXAM'} &middot;{' '}
                              {row.exam.date || row.exam.dateIso || ''}
                            </td>
                            <td className="py-3 px-4 text-center font-bold text-slate-800 tabular-nums">
                              {row.obtained} / {row.exam.maxMarks}
                            </td>
                            <td className="py-3 px-4 text-center text-xs font-semibold text-slate-700 tabular-nums">
                              {row.pct.toFixed(1)}%
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-lg text-xs font-extrabold ${
                                  row.passed
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {row.grade}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center text-xs font-bold text-indigo-700 tabular-nums">
                              #{row.rank} / {ctx.totalStudents}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 4. STUDENT NOTICES & TEACHER */}
          {activeTab === 'notices' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Notices, Homework &amp; Teacher</h1>
                  <p className="text-sm text-slate-500">
                    Announcements and assignments shared by your class teacher.
                  </p>
                </div>
                <div className="flex items-center space-x-2">
                  {(['ALL', 'HOMEWORK', 'EXAM', 'NOTICE'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setNoticeFilter(cat)}
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition whitespace-nowrap ${
                        noticeFilter === cat
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {cat === 'ALL'
                        ? 'All'
                        : cat === 'HOMEWORK'
                          ? 'Homework'
                          : cat === 'EXAM'
                            ? 'Exams'
                            : 'Notices'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {filteredNotices.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
                    <Bell className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-700">No notices in this category</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Announcements posted by your teacher will appear here.
                    </p>
                  </div>
                ) : (
                  filteredNotices.map((n) => (
                    <div
                      key={n.id}
                      className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${getCategoryBadge(
                            n.category
                          )}`}
                        >
                          {n.category || 'NOTICE'}
                        </span>
                        <span className="text-xs text-slate-400 font-mono">{n.date}</span>
                      </div>
                      <h4 className="font-bold text-slate-900 text-sm">{n.title}</h4>
                      <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                        {n.message}
                      </p>
                      <p className="text-[11px] text-slate-400 pt-1">
                        Posted by {n.authorName || ctx.teacher.fullName || 'Class Teacher'}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-3">
                <h3 className="font-bold text-slate-800 text-sm flex items-center space-x-2">
                  <ShieldCheck className="w-4 h-4 text-indigo-600" />
                  <span>Active Teacher &amp; School Details</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs pt-1">
                  <div>
                    <span className="text-slate-400 block">Teacher Name</span>
                    <span className="font-bold text-slate-800 text-sm">
                      {ctx.teacher.fullName || 'Class Teacher'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Teacher Email ID</span>
                    <span className="font-bold text-indigo-600 text-sm break-all">
                      {ctx.teacher.email || '-'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">School / Institute</span>
                    <span className="font-bold text-slate-800 text-sm">
                      {ctx.teacher.schoolName || 'AttendMark Academy'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Contact / Department</span>
                    <span className="font-bold text-slate-800 text-sm">
                      {[ctx.teacher.designation, ctx.teacher.phoneE164].filter(Boolean).join(' · ') ||
                        '-'}
                    </span>
                  </div>
                </div>
              </div>

              {ctx.teachers.length > 1 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-3">
                  <h3 className="font-bold text-slate-800 text-sm">
                    All Enrolled Teachers &amp; Classes ({ctx.teachers.length})
                  </h3>
                  <div className="divide-y divide-slate-100">
                    {ctx.teachers.map((t) => {
                      const isActive =
                        (t.workspaceCode && t.workspaceCode === ctx.workspaceCode) ||
                        (!t.workspaceCode && t.passDocId === ctx.passDocId);
                      return (
                        <div
                          key={`${t.workspaceCode || t.passDocId}_list`}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <p className="font-bold text-slate-900">
                              {t.teacher.fullName || 'Class Teacher'}{' '}
                              <span className="font-semibold text-indigo-700">
                                &middot; {t.cls.name} ({t.cls.section || 'General'})
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {t.teacher.schoolName || 'AttendMark Academy'}
                              {t.teacher.email ? ` · ${t.teacher.email}` : ''}
                              {t.teacher.phoneE164 ? ` · ${t.teacher.phoneE164}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onSwitchTeacher(t.workspaceCode || t.passDocId)}
                            className={`px-3 py-1.5 rounded-xl font-bold text-xs transition whitespace-nowrap ${
                              isActive
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {isActive ? 'Currently Viewing' : 'View Teacher'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. STUDENT PROFILE & SYNC */}
          {activeTab === 'profile' && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">My Student Profile</h1>
                <p className="text-sm text-slate-500">
                  Your unique access ID, guardian contact, and live cloud sync.
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <span className="text-[11px] font-bold text-sky-600">
                      Student Identity Card (Read-Only)
                    </span>
                    <h3 className="text-lg font-extrabold text-slate-900 mt-0.5">
                      {ctx.student.name}
                    </h3>
                  </div>
                  <div className="flex items-center space-x-2 self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => void handleCopyUniqueCode()}
                      className="px-3.5 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 font-mono font-extrabold text-xs rounded-xl border border-sky-200 transition flex items-center space-x-1.5"
                      title="Copy Permanent ID"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{ctx.student.uniqueCode}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShareStudentId()}
                      className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200 transition flex items-center space-x-1"
                      title="Share Permanent Student ID"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share ID</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400">Full Name</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">{ctx.student.name}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Roll Number</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">{ctx.student.rollNo}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Class &amp; Section</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">
                      {ctx.cls.name} ({ctx.cls.section || 'General'})
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Academic Year</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">
                      {ctx.cls.academicYear || '2024-2025'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Guardian Name</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">
                      {ctx.student.guardianName || '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Guardian Phone</span>
                    <p className="font-bold text-slate-800 text-sm mt-0.5 font-mono">
                      {ctx.student.guardianPhoneE164 || '-'}
                    </p>
                  </div>
                </div>
              </div>

              {/* ID LOCK & LOGIN SECURITY CARD */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                      <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
                      <span>ID Lock &amp; Login Security</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Choose how you unlock <span className="font-mono font-bold">{ctx.student.uniqueCode}</span> on sign-in. Your teacher-assigned Security Code never changes.
                    </p>
                  </div>
                  {!showLockEditor && (
                    <button
                      type="button"
                      disabled={lockLoading}
                      onClick={openLockEditor}
                      className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center justify-center space-x-1.5 whitespace-nowrap self-start sm:self-auto"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>{lockDoc?.activated ? 'Change ID Lock' : 'Set ID Lock'}</span>
                    </button>
                  )}
                </div>

                {!showLockEditor ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <span className="text-slate-400">Current ID Lock Mode</span>
                      <p className="font-bold text-slate-800 text-sm mt-0.5">
                        {lockLoading
                          ? 'Checking lock status...'
                          : lockDoc?.activated
                            ? lockDoc.lastMethodLabel || 'Protected Lock'
                            : 'Not Activated Yet'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-400">Device Credential on This Browser</span>
                      <p className="font-bold text-slate-800 text-sm mt-0.5">
                        {lockLoading
                          ? '...'
                          : lockDoc?.authMethod === 'password'
                            ? 'Password Only (No Device Key)'
                            : hasLocalStudentDeviceKey(ctx.student.uniqueCode)
                              ? 'Bound to This Device'
                              : lockDoc?.activated
                                ? 'Bound to Another Device / Passkey'
                                : 'Will Bind on Setup'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveIdLock} className="space-y-4 pt-3 border-t border-slate-100">
                    {isLockCooldown && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold flex items-center justify-between gap-2">
                        <span>Too many wrong tries. Try again after cooldown or ask your teacher to reset.</span>
                        <span className="font-mono tabular-nums shrink-0">{lockCooldownText}</span>
                      </div>
                    )}

                    {/* Step 1: Verify Current Identity */}
                    {!lockDoc || !lockDoc.activated ? (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold text-slate-700">
                          1. Verify Your Identity First
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-slate-600 mb-1">
                              Your Roll Number *
                            </label>
                            <input
                              type="text"
                              required
                              value={actRollInput}
                              onChange={(e) => {
                                setActRollInput(e.target.value);
                                setLockError('');
                              }}
                              placeholder={`e.g. ${ctx.student.rollNo || '101'}`}
                              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                            />
                          </div>
                          {Boolean(lockDoc?.setupCodeHash) && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 mb-1">
                                Permanent Security Code *
                              </label>
                              <input
                                type="text"
                                required
                                value={actSetupCodeInput}
                                onChange={(e) => {
                                  setActSetupCodeInput(e.target.value);
                                  setLockError('');
                                }}
                                placeholder="e.g. K7M9P2"
                                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono font-bold uppercase tracking-wider focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs font-semibold text-slate-700">
                          1. Verify Current Lock ({lockDoc.lastMethodLabel})
                        </p>

                        {lockDoc.authMethod === 'hybrid' && Boolean(lockDoc.pinHash) && (
                          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl text-[11px] font-bold">
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyMode('device');
                                setLockError('');
                              }}
                              className={`py-1.5 px-2.5 rounded-lg transition whitespace-nowrap ${
                                verifyMode === 'device'
                                  ? 'bg-white text-sky-700 shadow-sm'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Verify Device Passkey / Key
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyMode('password');
                                setLockError('');
                              }}
                              className={`py-1.5 px-2.5 rounded-lg transition whitespace-nowrap ${
                                verifyMode === 'password'
                                  ? 'bg-white text-sky-700 shadow-sm'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Verify Current Password
                            </button>
                          </div>
                        )}

                        {verifyMode === 'device' ? (
                          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start space-x-2.5">
                            <Fingerprint className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                            <span>
                              Your registered biometric passkey or cryptographic key on this device
                              will be verified automatically when you save.
                            </span>
                          </div>
                        ) : (
                          <div>
                            <label className="block text-xs font-semibold text-slate-600 mb-1">
                              Current Password / PIN *
                            </label>
                            <input
                              type="password"
                              required
                              value={currentPinInput}
                              onChange={(e) => {
                                setCurrentPinInput(e.target.value);
                                setLockError('');
                              }}
                              placeholder="Enter your existing Password / PIN"
                              autoComplete="current-password"
                              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Step 2: Choose New Lock */}
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-slate-700">
                        2. Choose New Unlock Method
                      </p>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => {
                            setTargetLockChoice('hybrid');
                            setLockError('');
                          }}
                          className={`py-1.5 px-2 rounded-lg transition whitespace-nowrap ${
                            targetLockChoice === 'hybrid'
                              ? 'bg-white text-sky-700 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Passkey + PIN
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTargetLockChoice('passkey');
                            setLockError('');
                          }}
                          className={`py-1.5 px-2 rounded-lg transition whitespace-nowrap ${
                            targetLockChoice === 'passkey'
                              ? 'bg-white text-sky-700 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Device Lock Only
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTargetLockChoice('password');
                            setLockError('');
                          }}
                          className={`py-1.5 px-2 rounded-lg transition whitespace-nowrap ${
                            targetLockChoice === 'password'
                              ? 'bg-white text-sky-700 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Password Only
                        </button>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {targetLockChoice === 'hybrid' &&
                          'Binds this device’s biometric passkey / key, plus a new Backup Password / PIN.'}
                        {targetLockChoice === 'passkey' &&
                          'No password needed — locks directly to this device’s biometric passkey or key.'}
                        {targetLockChoice === 'password' &&
                          'Removes device binding and unlocks using only your personal Password / PIN.'}
                      </p>
                    </div>

                    {(targetLockChoice === 'hybrid' || targetLockChoice === 'password') && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            {targetLockChoice === 'hybrid'
                              ? 'New Backup Password / PIN *'
                              : 'New Personal Password / PIN *'}{' '}
                            (Min 6 chars)
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={newLockPin}
                            onChange={(e) => {
                              setNewLockPin(e.target.value);
                              setLockError('');
                            }}
                            placeholder="At least 6 characters"
                            autoComplete="new-password"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Confirm New Password / PIN *
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={confirmLockPin}
                            onChange={(e) => {
                              setConfirmLockPin(e.target.value);
                              setLockError('');
                            }}
                            placeholder="Re-enter new password"
                            autoComplete="new-password"
                            className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex items-center space-x-2 text-[11px] text-slate-500">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        Only your login lock changes — your Permanent ID ({ctx.student.uniqueCode}) and Security Code remain identical.
                      </span>
                    </div>

                    {lockError && (
                      <p className="text-xs font-semibold text-rose-600 leading-relaxed">
                        {lockError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={lockBusy || isLockCooldown}
                        className="px-4 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>
                          {lockBusy
                            ? 'Updating ID Lock...'
                            : lockDoc?.activated
                              ? 'Verify & Update ID Lock'
                              : 'Verify & Lock ID'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={lockBusy}
                        onClick={() => {
                          setShowLockEditor(false);
                          setLockError('');
                        }}
                        className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-bold rounded-xl transition whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">Live Sync &amp; Offline Backup</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Single-Device Lock Active &middot; Log out below before signing in on another device.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => void handleCloudRefresh()}
                    className="px-4 py-2.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl transition flex items-center justify-center space-x-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>{isSyncing ? 'Syncing...' : 'Refresh Live Cloud Data'}</span>
                  </button>

                  <label className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition flex items-center justify-center space-x-1.5 cursor-pointer">
                    <FileUp className="w-4 h-4 text-indigo-600" />
                    <span>Import Student Pass (.json)</span>
                    <input
                      type="file"
                      accept=".json"
                      className="hidden"
                      onChange={handleImportJson}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={onLogout}
                    className="px-4 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition flex items-center justify-center space-x-1.5"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Log Out / Switch Mode</span>
                  </button>
                </div>
              </div>

              <PWAInstallButton variant="card" accent="sky" />
            </div>
          )}
        </main>
      </div>

      {/* MOBILE FLOATING BOTTOM DOCK */}
      <div className="md:hidden fixed bottom-3 left-4 right-4 z-40 no-print">
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-slate-200/80 shadow-xl px-2 py-1.5 flex items-center justify-around">
          {navItems.map((item) => {
            const isSelected = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center py-1 px-2 transition ${
                  isSelected
                    ? 'text-sky-600 font-bold'
                    : 'text-slate-400 hover:text-slate-700 font-medium'
                }`}
              >
                {item.icon}
                <span className="text-[10px] mt-0.5">{item.mobLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
