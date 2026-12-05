import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Award,
  BookOpen,
  CalendarCheck,
  Cloud,
  CloudOff,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCog,
  Users,
  Video
} from 'lucide-react';
import {
  AttendanceStatus,
  AttendMarkDb,
  Exam,
  ExamType,
  LiveMeetingDoc,
  Notice,
  NoticeCategory,
  ReportCardData,
  SendQueueItem,
  Student,
  SyncStatus,
  TeacherProfile,
  TeacherTab,
  ToastType
} from '../../types/attendmark';
import {
  downloadTextFile,
  generateStudentSetupCode,
  generateUniqueStudentCode,
  getGrade,
  getTodayIsoDate,
  hashTeacherPin,
  normalizeTeacherEmail,
  ParsedCsvStudent
} from '../../utils/attendmarkHelpers';
import { auth } from '../../firebase';
import {
  connectCloudWorkspace,
  fetchStudentSecurityMapForTeacher,
  formatCloudErrorMessage,
  inspectStudentIdInCloud,
  pushWorkspaceToCloud,
  releaseStudentDeviceLockByTeacher,
  resetStudentAuthByTeacher,
  StudentSecuritySummary,
  subscribeWorkspace
} from '../../utils/cloudSync';
import { loadTeachersStore } from '../../utils/storage';
import { endLiveMeeting } from '../../utils/liveMeetingSync';
import { LiveClassroomRoom } from '../live/LiveClassroomRoom';
import { PWAInstallButton } from '../PWAInstallButton';
import { SendQueueModal } from '../SendQueueModal';
import { TeacherAttendanceTab } from './TeacherAttendanceTab';
import { TeacherDashboardTab } from './TeacherDashboardTab';
import { TeacherLiveTab } from './TeacherLiveTab';
import { TeacherMarksTab } from './TeacherMarksTab';
import {
  ConfirmModal,
  CreateClassModal,
  CreateExamModal,
  CreateNoticeModal,
  CsvImportModal,
  StudentFormModal
} from './TeacherModals';
import { TeacherNoticesTab } from './TeacherNoticesTab';
import { TeacherProfileTab } from './TeacherProfileTab';
import { TeacherStudentsTab } from './TeacherStudentsTab';

interface TeacherShellProps {
  db: AttendMarkDb;
  onUpdateDb: (updater: (prev: AttendMarkDb) => AttendMarkDb) => void;
  onDeleteAccount: () => void;
  onLogout: () => void;
  onOpenReportCard: (report: ReportCardData) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherShell: React.FC<TeacherShellProps> = ({
  db,
  onUpdateDb,
  onDeleteAccount,
  onLogout,
  onOpenReportCard,
  showToast
}) => {
  const [activeTab, setActiveTab] = useState<TeacherTab>('dashboard');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [activeLiveSession, setActiveLiveSession] = useState<{
    meeting: LiveMeetingDoc;
    pinAuthProof: string;
  } | null>(null);

  // Modal states
  const [showCreateClass, setShowCreateClass] = useState(false);
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [showCreateExam, setShowCreateExam] = useState(false);
  const [showImportCsv, setShowImportCsv] = useState(false);
  const [showCreateNotice, setShowCreateNotice] = useState(false);

  // WhatsApp Send Queue modal state
  const [sendQueueState, setSendQueueState] = useState<{
    title: string;
    items: SendQueueItem[];
  } | null>(null);

  // Confirm modal state
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  // Cloud Sync state
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'syncing'
  );
  const [syncStatusText, setSyncStatusText] = useState('');
  const [securityMap, setSecurityMap] = useState<Record<string, StudentSecuritySummary>>({});
  const [securityLoading, setSecurityLoading] = useState(false);

  // Track pending local mutation vs incoming remote snapshot to avoid echo loops
  const dirtyCounterRef = useRef(0);
  const lastUploadedDirtyRef = useRef(0);
  const isApplyingRemoteRef = useRef(false);
  const lastRemoteTimestampRef = useRef(0);
  const pendingRevokedCodesRef = useRef<Set<string>>(new Set());
  const pendingPrevPinHashRef = useRef<string | undefined>(undefined);
  const hasPushErrorRef = useRef(false);

  const activeClass = useMemo(
    () => db.classes.find((c) => c.id === db.activeClassId) || db.classes[0],
    [db.classes, db.activeClassId]
  );

  const classStudents = useMemo(() => {
    if (!activeClass) return [];
    return db.students
      .filter((s) => s.classId === activeClass.id)
      .sort((a, b) => a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true }));
  }, [db.students, activeClass]);

  const classExams = useMemo(() => {
    if (!activeClass) return [];
    return db.exams.filter((e) => e.classId === activeClass.id);
  }, [db.exams, activeClass]);

  const existingUniqueCodes = useMemo(
    () => new Set(db.students.map((s) => (s.uniqueCode || '').toUpperCase()).filter(Boolean)),
    [db.students]
  );

  // Helper that wraps onUpdateDb and marks dirty for cloud push
  const mutateDb = useCallback(
    (updater: (prev: AttendMarkDb) => AttendMarkDb) => {
      dirtyCounterRef.current += 1;
      onUpdateDb(updater);
    },
    [onUpdateDb]
  );

  // Subscribe to live Firestore workspace changes (real-time cross-device sync)
  useEffect(() => {
    const wsCode = db.profile.workspaceCode;
    if (!wsCode) return;

    const unsub = subscribeWorkspace(
      wsCode,
      db.profile.email,
      db.profile.teacherPin,
      (remoteDb, updatedMillis) => {
        // Ignore stale or self-echo snapshots while local dirty writes are pending
        if (dirtyCounterRef.current > lastUploadedDirtyRef.current) return;
        if (updatedMillis <= lastRemoteTimestampRef.current) return;
        lastRemoteTimestampRef.current = updatedMillis;

        // Avoid redundant state replacement if serialized content matches
        const stripVolatile = (d: AttendMarkDb) =>
          JSON.stringify({
            profile: { ...d.profile, teacherPin: '', emailVerified: false, emailVerifiedAt: 0 },
            activeClassId: d.activeClassId,
            classes: d.classes,
            students: d.students,
            exams: d.exams,
            marks: d.marks,
            attendance: d.attendance,
            notices: d.notices
          });

        if (stripVolatile(remoteDb) === stripVolatile(db)) {
          return;
        }

        isApplyingRemoteRef.current = true;
        onUpdateDb((prev) => {
          const sameEmail =
            normalizeTeacherEmail(prev.profile.email) ===
            normalizeTeacherEmail(remoteDb.profile.email);
          const keepEmailVerified =
            Boolean(remoteDb.profile.emailVerified) ||
            (sameEmail && Boolean(prev.profile.emailVerified));
          const keepEmailVerifiedAt =
            remoteDb.profile.emailVerifiedAt ||
            (sameEmail ? prev.profile.emailVerifiedAt : undefined);
          return {
            ...remoteDb,
            profile: {
              ...remoteDb.profile,
              emailVerified: keepEmailVerified,
              emailVerifiedAt: keepEmailVerifiedAt
            }
          };
        });
        setSyncStatusText(`Synced live at ${new Date().toLocaleTimeString()}`);
        setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 100);
      },
      (status) => {
        if (status === 'synced' && hasPushErrorRef.current) {
          return;
        }
        setSyncStatus(status);
      }
    );

    return () => unsub();
    // Intentionally re-subscribe only when workspace identity or auth credentials change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.profile.workspaceCode, db.profile.email, db.profile.teacherPin]);

  // Hydrate emailVerified from Firebase Auth when auth restores asynchronously after reload
  useEffect(() => {
    const cleanEmail = normalizeTeacherEmail(db.profile.email);
    if (!cleanEmail) return;
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user?.emailVerified && user.email?.toLowerCase() === cleanEmail && !db.profile.emailVerified) {
        isApplyingRemoteRef.current = true;
        onUpdateDb((prev) => ({
          ...prev,
          profile: {
            ...prev.profile,
            emailVerified: true,
            emailVerifiedAt: prev.profile.emailVerifiedAt || Date.now()
          }
        }));
        setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 100);
      }
    });
    return () => unsub();
  }, [db.profile.email, db.profile.emailVerified, onUpdateDb]);

  // Auto-migrate legacy v2.0 local teachers without a workspaceCode & push debounced local edits
  useEffect(() => {
    if (isApplyingRemoteRef.current) return;

    const needsInitialProvision = !db.profile.workspaceCode;
    const hasPendingEdits = dirtyCounterRef.current > lastUploadedDirtyRef.current;

    if (!needsInitialProvision && !hasPendingEdits) return;

    const snapshotDirtyTarget = dirtyCounterRef.current;
    setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'syncing');

    const timer = setTimeout(async () => {
      const revokedCodes = Array.from(pendingRevokedCodesRef.current);
      const prevPinHash = pendingPrevPinHashRef.current;
      try {
        const assignedCode = await pushWorkspaceToCloud(db, {
          revokedStudentCodes: revokedCodes,
          previousPinHash: prevPinHash
        });
        pendingRevokedCodesRef.current.clear();
        pendingPrevPinHashRef.current = undefined;
        lastUploadedDirtyRef.current = snapshotDirtyTarget;

        if (!db.profile.workspaceCode && assignedCode) {
          isApplyingRemoteRef.current = true;
          onUpdateDb((prev) => ({
            ...prev,
            profile: { ...prev.profile, workspaceCode: assignedCode }
          }));
          setTimeout(() => {
            isApplyingRemoteRef.current = false;
          }, 100);
        }

        hasPushErrorRef.current = false;
        setSyncStatus('synced');
        setSyncStatusText(`Synced to cloud (${assignedCode}) at ${new Date().toLocaleTimeString()}`);
      } catch (err) {
        const offline = typeof navigator !== 'undefined' && !navigator.onLine;
        hasPushErrorRef.current = !offline;
        setSyncStatus(offline ? 'offline' : 'error');
        setSyncStatusText(
          offline
            ? 'Offline: edits saved locally and will sync automatically when online.'
            : formatCloudErrorMessage(err)
        );
      }
    }, needsInitialProvision ? 300 : 900);

    return () => clearTimeout(timer);
  }, [db, onUpdateDb]);

  // Listen to browser online/offline transitions
  useEffect(() => {
    const handleOnline = () => {
      dirtyCounterRef.current += 1;
      setSyncStatus('syncing');
    };
    const handleOffline = () => {
      setSyncStatus('offline');
      setSyncStatusText('Offline: working from local device cache.');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleForcePushCloud = async () => {
    setSyncStatus('syncing');
    try {
      const revokedCodes = Array.from(pendingRevokedCodesRef.current);
      const prevPinHash = pendingPrevPinHashRef.current;
      const assignedCode = await pushWorkspaceToCloud(db, {
        revokedStudentCodes: revokedCodes,
        previousPinHash: prevPinHash
      });
      pendingRevokedCodesRef.current.clear();
      pendingPrevPinHashRef.current = undefined;
      lastUploadedDirtyRef.current = dirtyCounterRef.current;
      if (!db.profile.workspaceCode && assignedCode) {
        onUpdateDb((prev) => ({
          ...prev,
          profile: { ...prev.profile, workspaceCode: assignedCode }
        }));
      }
      hasPushErrorRef.current = false;
      setSyncStatus('synced');
      setSyncStatusText(`Cloud synced (${assignedCode}) at ${new Date().toLocaleTimeString()}`);
      showToast('All classroom records and student passes synced to cloud!', 'success');
    } catch (err) {
      hasPushErrorRef.current = true;
      setSyncStatus('error');
      const msg = formatCloudErrorMessage(err);
      setSyncStatusText(msg);
      showToast(msg, 'error');
    }
  };

  const handleForcePullCloud = async () => {
    setSyncStatus('syncing');
    try {
      const remote = await connectCloudWorkspace({
        email: db.profile.email,
        pin: db.profile.teacherPin,
        workspaceCode: db.profile.workspaceCode
      });
      isApplyingRemoteRef.current = true;
      onUpdateDb(() => remote);
      setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 150);
      setSyncStatus('synced');
      setSyncStatusText(`Pulled latest cloud data at ${new Date().toLocaleTimeString()}`);
      showToast('Pulled latest classroom records from cloud!', 'success');
    } catch (err) {
      setSyncStatus('error');
      const msg = formatCloudErrorMessage(err);
      setSyncStatusText(msg);
      showToast(msg, 'error');
    }
  };

  // Handlers
  const handleCreateClass = (name: string, section: string, academicYear: string) => {
    const newId = 'cls_' + Date.now();
    mutateDb((prev) => ({
      ...prev,
      classes: [...prev.classes, { id: newId, name, section, academicYear }],
      activeClassId: newId
    }));
    showToast(`Class "${name}" created!`, 'success');
  };

  const handleDeleteCurrentClass = () => {
    if (!activeClass) {
      showToast('No class selected to delete.', 'warning');
      return;
    }
    const target = activeClass;
    setConfirmState({
      title: `Delete "${target.name}"?`,
      message: `Are you sure you want to permanently delete "${target.name}" and all of its student records, attendance logs, and exam marks? This action is irreversible.`,
      confirmLabel: 'Delete Class',
      onConfirm: () => {
        db.students
          .filter((s) => s.classId === target.id)
          .forEach((s) => pendingRevokedCodesRef.current.add(s.uniqueCode));
        mutateDb((prev) => {
          const remainingClasses = prev.classes.filter((c) => c.id !== target.id);
          const examIdsToRemove = new Set(
            prev.exams.filter((e) => e.classId === target.id).map((e) => e.id)
          );
          const nextAttendance = { ...prev.attendance };
          Object.keys(nextAttendance).forEach((k) => {
            if (k.endsWith(`_${target.id}`)) delete nextAttendance[k];
          });
          return {
            ...prev,
            classes: remainingClasses,
            students: prev.students.filter((s) => s.classId !== target.id),
            exams: prev.exams.filter((e) => e.classId !== target.id),
            marks: prev.marks.filter((m) => !examIdsToRemove.has(m.examId)),
            attendance: nextAttendance,
            activeClassId: remainingClasses[0]?.id || ''
          };
        });
        setConfirmState(null);
        showToast('Class and associated records deleted.', 'success');
      }
    });
  };

  const handleMarkAllPresent = () => {
    if (!activeClass) {
      showToast('Create a class first', 'warning');
      return;
    }
    const attKey = `${selectedDate}_${activeClass.id}`;
    mutateDb((prev) => {
      const nextLog = { ...(prev.attendance[attKey] || {}) };
      classStudents.forEach((s) => {
        nextLog[s.id] = 'PRESENT';
      });
      return {
        ...prev,
        attendance: { ...prev.attendance, [attKey]: nextLog }
      };
    });
    showToast('Marked all students as PRESENT', 'success');
  };

  const handleSetStudentAttendance = (studentId: string, status: AttendanceStatus) => {
    if (!activeClass) return;
    const attKey = `${selectedDate}_${activeClass.id}`;
    mutateDb((prev) => ({
      ...prev,
      attendance: {
        ...prev.attendance,
        [attKey]: {
          ...(prev.attendance[attKey] || {}),
          [studentId]: status
        }
      }
    }));
  };

  const handleExportTodayAttendanceCsv = () => {
    if (!activeClass) {
      showToast('Create or select a class first', 'warning');
      return;
    }
    const today = getTodayIsoDate();
    const attKey = `${today}_${activeClass.id}`;
    const dayLog = db.attendance[attKey] || {};
    let csv = 'Roll No,Student Name,Guardian Name,Guardian Phone,Status,Date,Class\n';
    classStudents.forEach((s) => {
      const st = dayLog[s.id] || 'PRESENT';
      csv += `"${s.rollNo}","${s.name}","${s.guardianName}","${s.guardianPhoneE164}","${st}","${today}","${activeClass.name}"\n`;
    });
    downloadTextFile(
      csv,
      `attendance_${activeClass.name.replace(/\s+/g, '_')}_${today}.csv`
    );
    showToast('Attendance CSV downloaded', 'success');
  };

  const handleExportMasterCsv = () => {
    if (!activeClass || classExams.length === 0) {
      showToast('No exams recorded to build matrix', 'error');
      return;
    }
    const headers = ['Roll No', 'Student Name'];
    classExams.forEach((ex) => headers.push(`${ex.name} (Max ${ex.maxMarks})`));
    headers.push('Total Marks', 'Max Total', 'Cumulative %', 'Overall Grade');

    let csv = headers.map((h) => `"${h}"`).join(',') + '\n';

    classStudents.forEach((s) => {
      const row: Array<string | number> = [`"${s.rollNo}"`, `"${s.name}"`];
      let totalObtained = 0;
      let totalMax = 0;

      classExams.forEach((ex) => {
        const entry = db.marks.find((m) => m.examId === ex.id && m.studentId === s.id);
        const score = entry ? entry.marksObtained : 0;
        totalObtained += score;
        totalMax += ex.maxMarks;
        row.push(score);
      });

      const cumPct = totalMax > 0 ? parseFloat(((totalObtained / totalMax) * 100).toFixed(1)) : 0;
      const cumGrade = getGrade(cumPct);
      row.push(totalObtained, totalMax, `${cumPct}%`, `"${cumGrade}"`);
      csv += row.join(',') + '\n';
    });

    downloadTextFile(csv, `master_marks_${activeClass.name.replace(/\s+/g, '_')}.csv`);
    showToast('Master Subject-Wise CSV downloaded', 'success');
  };

  const handleCreateExam = (name: string, maxMarks: number, examType: ExamType) => {
    if (!activeClass) {
      showToast('Please create a class first', 'error');
      return;
    }
    const newId = 'ex_' + Date.now();
    mutateDb((prev) => ({
      ...prev,
      exams: [
        ...prev.exams,
        {
          id: newId,
          classId: activeClass.id,
          name,
          maxMarks,
          examType,
          date: getTodayIsoDate()
        }
      ]
    }));
    setSelectedExamId(newId);
    showToast(`Exam "${name}" added!`, 'success');
  };

  const handleDeleteExam = (exam: Exam) => {
    setConfirmState({
      title: `Delete "${exam.name}"?`,
      message: 'This will remove this exam and all student marks recorded for it.',
      confirmLabel: 'Delete Exam',
      onConfirm: () => {
        mutateDb((prev) => ({
          ...prev,
          exams: prev.exams.filter((e) => e.id !== exam.id),
          marks: prev.marks.filter((m) => m.examId !== exam.id)
        }));
        setConfirmState(null);
        showToast(`Exam "${exam.name}" deleted`, 'info');
      }
    });
  };

  const handleSaveMark = (examId: string, studentId: string, value: number) => {
    mutateDb((prev) => {
      const idx = prev.marks.findIndex((m) => m.examId === examId && m.studentId === studentId);
      const nextMarks = [...prev.marks];
      if (idx >= 0) {
        nextMarks[idx] = { ...nextMarks[idx], marksObtained: value };
      } else {
        nextMarks.push({ examId, studentId, marksObtained: value });
      }
      return { ...prev, marks: nextMarks };
    });
  };

  const checkExistingStudentAcrossTeachers = async (
    cleanCode: string
  ): Promise<{ isLinkedExisting: boolean; ownerTeacherName?: string }> => {
    const myWs = (db.profile.workspaceCode || '').trim().toUpperCase();
    const myEmail = normalizeTeacherEmail(db.profile.email);
    const store = loadTeachersStore();
    for (const [key, acc] of Object.entries(store)) {
      if (normalizeTeacherEmail(key) === myEmail) continue;
      if (myWs && (acc.profile?.workspaceCode || '').trim().toUpperCase() === myWs) continue;
      const found = (acc.students || []).find(
        (s) => (s.uniqueCode || '').trim().toUpperCase() === cleanCode
      );
      if (found) {
        return {
          isLinkedExisting: true,
          ownerTeacherName: acc.profile?.fullName || 'another teacher'
        };
      }
    }

    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const cloudInfo = await inspectStudentIdInCloud(cleanCode, db.profile.workspaceCode).catch(
        () => null
      );
      if (cloudInfo && cloudInfo.existsInCloud && cloudInfo.ownedByOtherWorkspace) {
        return {
          isLinkedExisting: true,
          ownerTeacherName: cloudInfo.ownerTeacherName
        };
      }
    }

    return { isLinkedExisting: false };
  };

  const handleSaveStudent = async (data: {
    id?: string;
    name: string;
    rollNo: string;
    uniqueCode: string;
    guardianName: string;
    guardianPhoneE164: string;
    whatsappConsent: boolean;
    notes: string;
  }) => {
    if (!activeClass) {
      showToast('Please create a class first before adding students', 'error');
      return;
    }
    if (data.id) {
      const existingStu = db.students.find((s) => s.id === data.id);
      const immutableCode = existingStu?.uniqueCode?.trim()
        ? existingStu.uniqueCode
        : data.uniqueCode;
      mutateDb((prev) => ({
        ...prev,
        students: prev.students.map((s) =>
          s.id === data.id
            ? {
                ...s,
                name: data.name,
                rollNo: data.rollNo,
                uniqueCode: immutableCode,
                setupCode: s.linkedExisting ? '' : s.setupCode || generateStudentSetupCode(),
                guardianName: data.guardianName,
                guardianPhoneE164: data.guardianPhoneE164,
                whatsappConsent: data.whatsappConsent,
                notes: data.notes
              }
            : s
        )
      }));
      showToast(`Student "${data.name}" updated`, 'success');
    } else {
      const cleanCode = data.uniqueCode.trim().toUpperCase();
      const crossInfo = await checkExistingStudentAcrossTeachers(cleanCode);
      const newSetupCode = crossInfo.isLinkedExisting ? '' : generateStudentSetupCode();
      const newStudent: Student = {
        id: 'stu_' + Date.now(),
        classId: activeClass.id,
        name: data.name,
        rollNo: data.rollNo,
        uniqueCode: cleanCode,
        setupCode: newSetupCode,
        linkedExisting: crossInfo.isLinkedExisting || undefined,
        guardianName: data.guardianName,
        guardianPhoneE164: data.guardianPhoneE164,
        whatsappConsent: data.whatsappConsent,
        notes: data.notes
      };
      mutateDb((prev) => ({
        ...prev,
        students: [...prev.students, newStudent]
      }));
      if (crossInfo.isLinkedExisting) {
        showToast(
          `Linked existing ID ${cleanCode} (${data.name})${
            crossInfo.ownerTeacherName ? ` · Shared with ${crossInfo.ownerTeacherName}` : ''
          }. Security Code stays unchanged!`,
          'success'
        );
      } else {
        showToast(
          `Student "${data.name}" added! ID: ${cleanCode} · Permanent Security Code: ${newSetupCode}`,
          'success'
        );
      }
    }
  };

  const handleDeleteStudent = (student: Student) => {
    setConfirmState({
      title: `Remove ${student.name}?`,
      message: 'All of this student’s attendance and marks will also be deleted.',
      confirmLabel: 'Delete Student',
      onConfirm: () => {
        pendingRevokedCodesRef.current.add(student.uniqueCode);
        mutateDb((prev) => ({
          ...prev,
          students: prev.students.filter((s) => s.id !== student.id),
          marks: prev.marks.filter((m) => m.studentId !== student.id)
        }));
        setConfirmState(null);
        showToast('Student deleted', 'info');
      }
    });
  };

  const handleImportCsvStudents = async (parsed: ParsedCsvStudent[]) => {
    if (!activeClass) {
      showToast('Create a class first before importing students', 'error');
      return;
    }
    const used = new Set(existingUniqueCodes);
    const added: Student[] = [];
    let linkedCount = 0;

    for (let idx = 0; idx < parsed.length; idx++) {
      const row = parsed[idx];
      const hasSuppliedCode = Boolean(row.uniqueCode && !used.has(row.uniqueCode));
      const code = hasSuppliedCode ? row.uniqueCode : generateUniqueStudentCode(used);
      used.add(code);

      let isLinkedExisting = false;
      if (hasSuppliedCode) {
        const crossInfo = await checkExistingStudentAcrossTeachers(code);
        isLinkedExisting = crossInfo.isLinkedExisting;
        if (isLinkedExisting) linkedCount++;
      }

      added.push({
        id: `stu_${Date.now()}_${idx}`,
        classId: activeClass.id,
        name: row.name,
        rollNo: row.rollNo,
        uniqueCode: code,
        setupCode: isLinkedExisting ? '' : generateStudentSetupCode(),
        linkedExisting: isLinkedExisting || undefined,
        guardianName: row.guardianName,
        guardianPhoneE164: row.guardianPhone,
        whatsappConsent: true,
        notes: row.notes
      });
    }

    mutateDb((prev) => ({
      ...prev,
      students: [...prev.students, ...added]
    }));
    showToast(
      linkedCount > 0
        ? `Imported ${added.length} students (${linkedCount} linked to existing multi-teacher IDs).`
        : `Successfully imported ${added.length} students with permanent Security Codes!`,
      'success'
    );
  };

  const refreshSecurityMap = useCallback(
    async (targetStudents: Student[], manualRefresh = false) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (manualRefresh) {
          showToast('You are offline. Showing locally cached student records.', 'warning');
        }
        return;
      }
      setSecurityLoading(true);
      try {
        if (manualRefresh && db.profile.workspaceCode) {
          await pushWorkspaceToCloud(db).catch(() => {});
        }
        if (targetStudents.length === 0) {
          setSecurityMap({});
          if (manualRefresh) showToast('No students in this class to refresh.', 'info');
          return;
        }
        const { summaries, rulesPending } = await fetchStudentSecurityMapForTeacher(targetStudents);
        setSecurityMap(summaries);
        if (manualRefresh) {
          showToast(
            rulesPending
              ? 'Records synced to cloud. Publish Firestore rules for live device lock status.'
              : 'Student security status and device locks refreshed from cloud.',
            'success'
          );
        }
      } catch (err) {
        if (manualRefresh) {
          showToast(formatCloudErrorMessage(err), 'error');
        }
      } finally {
        setSecurityLoading(false);
      }
    },
    [db, showToast]
  );

  useEffect(() => {
    if (activeTab === 'students') {
      void refreshSecurityMap(classStudents, false);
    }
  }, [activeTab, classStudents, refreshSecurityMap]);

  const unlockStudentLoginKeepCode = async (student: Student) => {
    const cleanCode = (student.uniqueCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (student.linkedExisting) {
      showToast(
        'This student belongs to another teacher’s primary roster. Only their primary teacher can reset login credentials.',
        'warning'
      );
      return;
    }

    // Never mutate an existing Security Code; only initialize if empty on a legacy record
    const permanentSetupCode = (student.setupCode || generateStudentSetupCode()).trim().toUpperCase();
    const updatedStudent: Student = student.setupCode
      ? student
      : { ...student, setupCode: permanentSetupCode };
    const updatedDb: AttendMarkDb = student.setupCode
      ? db
      : {
          ...db,
          students: db.students.map((s) => (s.id === student.id ? updatedStudent : s))
        };

    if (!student.setupCode) {
      mutateDb((prev) => ({
        ...prev,
        students: prev.students.map((s) =>
          s.id === student.id ? { ...s, setupCode: permanentSetupCode } : s
        )
      }));
    }

    setSecurityMap((prev) => ({
      ...prev,
      [cleanCode]: {
        activated: false,
        authMethod: 'none',
        lastMethodLabel: 'Unclaimed (Unlocked)',
        isCooldownLocked: false,
        lockUntil: 0,
        activeDeviceLabel: null
      }
    }));

    try {
      await resetStudentAuthByTeacher(updatedDb, updatedStudent, permanentSetupCode);
      if (updatedDb.profile.workspaceCode) {
        await pushWorkspaceToCloud(updatedDb, { skipStudentPasses: true }).catch(() => {});
      }
      showToast(
        `Login unlocked for ${student.name}. Permanent Security Code remains ${permanentSetupCode}.`,
        'success'
      );
    } catch (err) {
      showToast(formatCloudErrorMessage(err), 'error');
    }
  };

  const handleResetStudentSecurity = (student: Student) => {
    const cleanCode = (student.uniqueCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (student.linkedExisting) {
      showToast(
        'Only this student’s primary teacher can unlock or reset their login credentials.',
        'warning'
      );
      return;
    }
    setConfirmState({
      title: `Unlock & Reset ${student.name}'s Login?`,
      message: `This will clear ${student.name}'s Passkey / Password and release any active device lock for ${cleanCode}. Their permanent Security Code (${student.setupCode || 'unchanged'}) will NOT change.`,
      confirmLabel: 'Unlock & Reset Login',
      onConfirm: () => {
        setConfirmState(null);
        void unlockStudentLoginKeepCode(student);
      }
    });
  };

  const handleReleaseStudentDeviceLock = async (student: Student) => {
    const cleanCode = (student.uniqueCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    try {
      await releaseStudentDeviceLockByTeacher(db, cleanCode);
      setSecurityMap((prev) => ({
        ...prev,
        [cleanCode]: {
          ...(prev[cleanCode] || {
            activated: false,
            authMethod: 'none',
            lastMethodLabel: 'Unclaimed',
            isCooldownLocked: false,
            lockUntil: 0
          }),
          activeDeviceLabel: null
        }
      }));
      showToast(
        `Device lock released for ${student.name}. They can now sign in from another device.`,
        'success'
      );
    } catch (err) {
      showToast(formatCloudErrorMessage(err), 'error');
    }
  };

  const handleCreateNotice = (category: NoticeCategory, title: string, message: string) => {
    if (!activeClass) {
      showToast('Create a class first before publishing notices', 'error');
      return;
    }
    const newNotice: Notice = {
      id: 'ntc_' + Date.now(),
      classId: activeClass.id,
      category,
      title,
      message,
      date: getTodayIsoDate(),
      createdAt: Date.now(),
      authorName: db.profile.fullName || 'Class Teacher'
    };
    mutateDb((prev) => ({
      ...prev,
      notices: [newNotice, ...prev.notices]
    }));
    showToast('Notice published live to Student Portal!', 'success');
  };

  const handleDeleteNotice = (notice: Notice) => {
    setConfirmState({
      title: 'Delete Notice?',
      message: `Remove "${notice.title}" from the notice board?`,
      confirmLabel: 'Delete',
      onConfirm: () => {
        mutateDb((prev) => ({
          ...prev,
          notices: prev.notices.filter((n) => n.id !== notice.id)
        }));
        setConfirmState(null);
        showToast('Notice deleted', 'info');
      }
    });
  };

  const navItems: Array<{ id: TeacherTab; label: string; mobLabel: string; icon: React.ReactNode }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      mobLabel: 'Dash',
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
      label: 'Attendance',
      mobLabel: 'Attend',
      icon: <CalendarCheck className="w-4 h-4" />
    },
    {
      id: 'marks',
      label: 'Marks & Reports',
      mobLabel: 'Marks',
      icon: <Award className="w-4 h-4" />
    },
    {
      id: 'students',
      label: 'Students Roster',
      mobLabel: 'Roster',
      icon: <Users className="w-4 h-4" />
    },
    {
      id: 'notices',
      label: 'Notices & Homework',
      mobLabel: 'Notices',
      icon: <Megaphone className="w-4 h-4" />
    },
    {
      id: 'profile',
      label: 'Cloud Sync & Settings',
      mobLabel: 'Sync',
      icon: <UserCog className="w-4 h-4" />
    }
  ];

  const teacherInitial = (db.profile.fullName || 'Teacher').charAt(0).toUpperCase();

  return (
    <div className="flex-1 flex flex-col">
      {/* TOP HEADER */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          {/* Brand Logo */}
          <div className="flex items-center space-x-3 shrink-0">
            <img
              src="/icon.png"
              className="w-10 h-10 rounded-xl shadow-md shadow-indigo-200/50 object-cover border border-indigo-100"
              alt="AttendMark"
            />
            <div>
              <span className="text-xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-700 to-violet-800 bg-clip-text text-transparent">
                AttendMark
              </span>
              <span className="hidden sm:inline-block ml-2 text-xs font-semibold text-indigo-600 font-mono">
                v3.0
              </span>
            </div>
          </div>

          {/* Class Selector & Quick Actions */}
          <div className="flex items-center space-x-2 sm:space-x-3">
            <div className="flex items-center space-x-2 bg-slate-100/80 hover:bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 transition">
              <BookOpen className="w-4 h-4 text-indigo-600 shrink-0" />
              {db.classes.length > 0 ? (
                <select
                  value={activeClass?.id || ''}
                  onChange={(e) => {
                    const clsId = e.target.value;
                    const cls = db.classes.find((c) => c.id === clsId);
                    mutateDb((prev) => ({ ...prev, activeClassId: clsId }));
                    if (cls) showToast(`Switched to ${cls.name}`, 'success');
                  }}
                  className="bg-transparent text-sm font-semibold text-slate-800 focus:outline-none cursor-pointer pr-1 max-w-[160px]"
                >
                  {db.classes.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name} ({cls.section || 'General'})
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-semibold text-slate-500">No Classes</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowCreateClass(true)}
              className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-xl border border-indigo-200 transition"
              title="Add New Class"
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleDeleteCurrentClass}
              className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl border border-rose-200 transition"
              title="Delete Selected Class"
            >
              <Trash2 className="w-4 h-4" />
            </button>

            {/* Real-Time Cloud Sync Status Button */}
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`hidden lg:flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border font-semibold text-xs transition whitespace-nowrap ${
                syncStatus === 'synced'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : syncStatus === 'offline'
                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    : syncStatus === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      : 'border-indigo-200 bg-indigo-50 text-indigo-700'
              }`}
              title="Open Cross-Device Sync Settings"
            >
              {syncStatus === 'offline' ? (
                <CloudOff className="w-3.5 h-3.5" />
              ) : syncStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Cloud className="w-3.5 h-3.5" />
              )}
              <span>
                {syncStatus === 'synced'
                  ? db.profile.workspaceCode || 'Live Synced'
                  : syncStatus === 'syncing'
                    ? 'Syncing...'
                    : syncStatus === 'offline'
                      ? 'Offline Cache'
                      : 'Sync Error'}
              </span>
            </button>

            <PWAInstallButton variant="header" accent="indigo" />

            <button
              type="button"
              onClick={onLogout}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition border border-slate-200 whitespace-nowrap"
              title="Log Out / Switch Teacher or Student Mode"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-600" />
              <span className="hidden sm:inline">Log Out</span>
            </button>

            {/* Teacher Profile Pill */}
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="hidden md:flex items-center space-x-2 pl-3 border-l border-slate-200 cursor-pointer group text-left"
            >
              <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs group-hover:bg-indigo-600 group-hover:text-white transition">
                <span>{teacherInitial}</span>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-800 group-hover:text-indigo-600 transition leading-tight">
                  {db.profile.fullName || 'Teacher'}
                </p>
                <p className="text-[10px] text-indigo-600 font-medium truncate max-w-[140px] leading-tight">
                  {db.profile.email || ''}
                </p>
                <p className="text-[10px] text-slate-400 truncate max-w-[140px] leading-tight">
                  {db.profile.schoolName || 'AttendMark Academy'}
                </p>
              </div>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN CONTAINER */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1 w-full flex flex-col md:flex-row gap-6">
        {/* DESKTOP SIDEBAR */}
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
                      ? 'font-bold bg-indigo-50 text-indigo-700 shadow-sm'
                      : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}

            <div className="pt-4 mt-4 border-t border-slate-100 px-3">
              <div className="flex items-center justify-between text-xs text-slate-400 font-medium mb-2">
                <span>Quick Export</span>
              </div>
              <button
                type="button"
                onClick={handleExportMasterCsv}
                className="w-full text-left flex items-center space-x-2 text-xs text-indigo-600 hover:text-indigo-800 py-1.5 font-medium transition"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Master Marks CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportTodayAttendanceCsv}
                className="w-full text-left flex items-center space-x-2 text-xs text-emerald-600 hover:text-emerald-800 py-1.5 font-medium transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Today&apos;s Attendance CSV</span>
              </button>
            </div>
          </div>
        </aside>

        {/* CONTENT PANELS */}
        <main className="flex-1 min-w-0 pb-20 md:pb-6">
          {!db.profile.emailVerified && activeTab !== 'profile' && (
            <div className="mb-5 bg-indigo-50 border border-indigo-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-start space-x-2.5">
                <ShieldAlert className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-indigo-950">
                  Please verify your Email ID to complete your teacher account verification.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shrink-0 transition"
              >
                Verify in Settings
              </button>
            </div>
          )}

          {!activeClass && activeTab !== 'profile' && (
            <div className="mb-5 bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center justify-between gap-4">
              <p className="text-xs font-medium text-amber-900">
                Create your first class to begin adding students, taking attendance, and recording
                exam marks.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateClass(true)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shrink-0"
              >
                + Create Class
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <TeacherDashboardTab
              profile={db.profile}
              activeClass={activeClass}
              students={classStudents}
              exams={classExams}
              marks={db.marks}
              attendance={db.attendance}
              onSwitchTab={setActiveTab}
              onMarkAllPresent={handleMarkAllPresent}
              onOpenExam={(examId) => {
                setSelectedExamId(examId);
                setActiveTab('marks');
              }}
            />
          )}

          {activeTab === 'live' && activeClass && (
            <TeacherLiveTab
              db={db}
              activeClass={activeClass}
              classStudents={classStudents}
              pinAuthProof={
                db.profile.teacherPin ? db.profile.teacherPin : ''
              }
              onStartLiveMeeting={(meeting, proof) => {
                setActiveLiveSession({ meeting, pinAuthProof: proof });
              }}
              onCommitAttendance={(classId, date, attendanceMap) => {
                mutateDb((prev) => {
                  const key = `${date}_${classId}`;
                  const existing = prev.attendance[key] || {};
                  return {
                    ...prev,
                    attendance: {
                      ...prev.attendance,
                      [key]: { ...existing, ...attendanceMap }
                    }
                  };
                });
              }}
              showToast={showToast}
            />
          )}

          {activeLiveSession && (
            <LiveClassroomRoom
              role="teacher"
              initialMeeting={activeLiveSession.meeting}
              participantId="HOST_TEACHER"
              participantName={db.profile.fullName || 'Teacher'}
              enrolledStudents={classStudents}
              pinAuthProof={activeLiveSession.pinAuthProof}
              onExitRoom={async (summary) => {
                if (summary) {
                  try {
                    await endLiveMeeting({
                      db,
                      meeting: activeLiveSession.meeting,
                      pinAuthProof: activeLiveSession.pinAuthProof
                    });
                  } catch {
                    // Ignore already ended
                  }
                }
                setActiveLiveSession(null);
              }}
              showToast={showToast}
            />
          )}

          {activeTab === 'attendance' && (
            <TeacherAttendanceTab
              profile={db.profile}
              activeClass={activeClass}
              students={classStudents}
              selectedDate={selectedDate}
              onChangeDate={setSelectedDate}
              attendance={db.attendance}
              onSetStudentAttendance={handleSetStudentAttendance}
              onMarkAllPresent={handleMarkAllPresent}
              onOpenSendQueue={(title, items) => setSendQueueState({ title, items })}
              showToast={showToast}
            />
          )}

          {activeTab === 'marks' && (
            <TeacherMarksTab
              profile={db.profile}
              activeClass={activeClass}
              students={classStudents}
              exams={classExams}
              marks={db.marks}
              selectedExamId={selectedExamId}
              onSelectExamId={setSelectedExamId}
              onOpenCreateExam={() => setShowCreateExam(true)}
              onDeleteExam={handleDeleteExam}
              onSaveMark={handleSaveMark}
              onExportMasterCsv={handleExportMasterCsv}
              onOpenReportCard={onOpenReportCard}
              onOpenSendQueue={(title, items) => setSendQueueState({ title, items })}
              showToast={showToast}
            />
          )}

          {activeTab === 'students' && (
            <TeacherStudentsTab
              db={db}
              activeClass={activeClass}
              students={classStudents}
              securityMap={securityMap}
              securityLoading={securityLoading}
              onRefreshSecurity={() => void refreshSecurityMap(classStudents, true)}
              onResetStudentSecurity={handleResetStudentSecurity}
              onReleaseDeviceLock={(s) => void handleReleaseStudentDeviceLock(s)}
              onOpenAddStudent={() => {
                setEditingStudent(null);
                setShowStudentModal(true);
              }}
              onOpenEditStudent={(s) => {
                setEditingStudent(s);
                setShowStudentModal(true);
              }}
              onOpenImportCsv={() => setShowImportCsv(true)}
              onDeleteStudent={handleDeleteStudent}
              showToast={showToast}
            />
          )}

          {activeTab === 'notices' && (
            <TeacherNoticesTab
              activeClass={activeClass}
              notices={db.notices}
              onOpenCreateNotice={() => setShowCreateNotice(true)}
              onDeleteNotice={handleDeleteNotice}
            />
          )}

          {activeTab === 'profile' && (
            <TeacherProfileTab
              db={db}
              syncStatus={syncStatus}
              onUpdateProfile={(profile: TeacherProfile, previousPinHash?: string) => {
                if (previousPinHash !== undefined) {
                  pendingPrevPinHashRef.current = previousPinHash;
                }
                mutateDb((prev) => ({ ...prev, profile }));
              }}
              onImportFullDb={(nextDb) => mutateDb(() => nextDb)}
              onDeleteAccount={() =>
                setConfirmState({
                  title: 'Delete Teacher Account?',
                  message:
                    "Are you absolutely sure you want to delete this teacher account? This will wipe this teacher's classes, student rosters, exam marks, and attendance records from both this device and the cloud workspace.",
                  confirmLabel: 'Delete Account',
                  onConfirm: () => {
                    setConfirmState(null);
                    onDeleteAccount();
                  }
                })
              }
              onLogout={onLogout}
              onForcePushCloud={handleForcePushCloud}
              onForcePullCloud={handleForcePullCloud}
              syncStatusText={syncStatusText}
              showToast={showToast}
            />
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
                    ? 'text-indigo-600 font-bold'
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

      {/* MODALS */}
      <CreateClassModal
        open={showCreateClass}
        onClose={() => setShowCreateClass(false)}
        onCreate={handleCreateClass}
      />

      <StudentFormModal
        open={showStudentModal}
        editingStudent={editingStudent}
        existingCodes={existingUniqueCodes}
        onClose={() => setShowStudentModal(false)}
        onSave={(data) => void handleSaveStudent(data)}
        showToast={showToast}
      />

      <CreateExamModal
        open={showCreateExam}
        onClose={() => setShowCreateExam(false)}
        onCreate={handleCreateExam}
      />

      <CsvImportModal
        open={showImportCsv}
        onClose={() => setShowImportCsv(false)}
        onImport={(rows) => void handleImportCsvStudents(rows)}
        showToast={showToast}
      />

      <CreateNoticeModal
        open={showCreateNotice}
        onClose={() => setShowCreateNotice(false)}
        onCreate={handleCreateNotice}
      />

      {sendQueueState && (
        <SendQueueModal
          title={sendQueueState.title}
          items={sendQueueState.items}
          onUpdateItems={(items) =>
            setSendQueueState((prev) => (prev ? { ...prev, items } : null))
          }
          onClose={() => setSendQueueState(null)}
        />
      )}

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
