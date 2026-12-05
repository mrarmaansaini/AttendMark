import React, { useEffect, useState } from 'react';
import {
  Cloud,
  Copy,
  Database,
  Download,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  User
} from 'lucide-react';
import { AttendMarkDb, SyncStatus, TeacherProfile, ToastType } from '../../types/attendmark';
import {
  downloadTextFile,
  getTodayIsoDate,
  hashTeacherPin,
  isValidTeacherEmail,
  normalizeTeacherEmail
} from '../../utils/attendmarkHelpers';
import { updateTeacherAuthPassword } from '../../utils/cloudSync';
import {
  ensureDbIntegrity,
  getTeacherAccountKey,
  loadTeachersStore,
  saveTeachersStore
} from '../../utils/storage';
import { PWAInstallButton } from '../PWAInstallButton';

interface TeacherProfileTabProps {
  db: AttendMarkDb;
  syncStatus: SyncStatus;
  onUpdateProfile: (profile: TeacherProfile, previousPinHash?: string) => void;
  onImportFullDb: (nextDb: AttendMarkDb) => void;
  onDeleteAccount: () => void;
  onLogout: () => void;
  onForcePushCloud: () => Promise<void>;
  onForcePullCloud: () => Promise<void>;
  syncStatusText: string;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherProfileTab: React.FC<TeacherProfileTabProps> = ({
  db,
  syncStatus,
  onUpdateProfile,
  onImportFullDb,
  onDeleteAccount,
  onLogout,
  onForcePushCloud,
  onForcePullCloud,
  syncStatusText,
  showToast
}) => {
  const [fullName, setFullName] = useState(db.profile.fullName || '');
  const [email, setEmail] = useState(db.profile.email || '');
  const [schoolName, setSchoolName] = useState(db.profile.schoolName || '');
  const [designation, setDesignation] = useState(db.profile.designation || '');
  const [phone, setPhone] = useState(db.profile.phoneE164 || '');
  const [pinInput, setPinInput] = useState('');
  const [busySync, setBusySync] = useState(false);

  useEffect(() => {
    setFullName(db.profile.fullName || '');
    setEmail(db.profile.email || '');
    setSchoolName(db.profile.schoolName || '');
    setDesignation(db.profile.designation || '');
    setPhone(db.profile.phoneE164 || '');
  }, [db.profile]);

  const handleSaveProfile = () => {
    const cleanEmail = normalizeTeacherEmail(email);
    if (!isValidTeacherEmail(cleanEmail)) {
      showToast('Please enter a valid Teacher Email ID', 'error');
      return;
    }

    const oldKey = getTeacherAccountKey(db.profile);
    const store = loadTeachersStore();
    if (cleanEmail !== oldKey && store[cleanEmail]) {
      showToast('That Email ID is already used by another teacher account on this device', 'error');
      return;
    }

    if (oldKey && oldKey !== cleanEmail && store[oldKey]) {
      delete store[oldKey];
      saveTeachersStore(store);
    }

    onUpdateProfile({
      ...db.profile,
      fullName: fullName.trim() || db.profile.fullName,
      email: cleanEmail,
      schoolName: schoolName.trim(),
      designation: designation.trim(),
      phoneE164: phone.trim()
    });
    showToast('Profile updated and syncing to cloud!', 'success');
  };

  const handleSavePin = async () => {
    const clean = pinInput.trim();
    if (clean.length < 6) {
      showToast('Please enter a Password / PIN of at least 6 characters', 'error');
      return;
    }
    const prevHash = await hashTeacherPin(db.profile.email, db.profile.teacherPin);
    await updateTeacherAuthPassword(clean);
    onUpdateProfile({ ...db.profile, teacherPin: clean }, prevHash);
    setPinInput('');
    showToast('Teacher Mode Password / PIN updated!', 'success');
  };

  const handleClearPin = async () => {
    const prevHash = await hashTeacherPin(db.profile.email, db.profile.teacherPin);
    onUpdateProfile({ ...db.profile, teacherPin: '' }, prevHash);
    setPinInput('');
    showToast('Teacher Mode PIN removed', 'info');
  };

  const handleCopyWorkspaceCode = async () => {
    const code = db.profile.workspaceCode || '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Copied Workspace Sync Code: ${code}`, 'success');
    } catch {
      showToast(`Workspace Sync Code: ${code}`, 'info');
    }
  };

  const handleExportJson = () => {
    downloadTextFile(
      JSON.stringify(db, null, 2),
      `attendmark_backup_${getTodayIsoDate()}.json`,
      'application/json'
    );
    showToast('Full JSON backup downloaded', 'success');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const imported = JSON.parse(String(ev.target?.result || ''));
        if (imported.classes && imported.students) {
          const { db: normalized } = ensureDbIntegrity(imported);
          normalized.profile = {
            ...normalized.profile,
            fullName: normalized.profile.fullName || db.profile.fullName,
            email: isValidTeacherEmail(normalized.profile.email)
              ? normalized.profile.email
              : db.profile.email,
            schoolName: normalized.profile.schoolName || db.profile.schoolName,
            workspaceCode: db.profile.workspaceCode || normalized.profile.workspaceCode
          };
          if (!isValidTeacherEmail(normalized.profile.email)) {
            showToast('Backup rejected: Teacher Email ID is missing.', 'error');
            return;
          }
          onImportFullDb(normalized);
          showToast('Database restored and syncing to cloud!', 'success');
        } else {
          showToast('Invalid AttendMark backup JSON structure', 'error');
        }
      } catch (err) {
        showToast('Error reading JSON file: ' + (err as Error).message, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const statusBadge =
    syncStatus === 'synced'
      ? { label: 'Live Synced', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
      : syncStatus === 'syncing'
        ? { label: 'Syncing...', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
        : syncStatus === 'offline'
          ? { label: 'Offline (Cached Locally)', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
          : { label: 'Sync Attention Needed', cls: 'bg-rose-50 text-rose-700 border-rose-200' };

  return (
    <section className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Teacher Information Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-lg">
              <User className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-lg">Teacher &amp; School Profile</h3>
              <p className="text-xs text-slate-500">
                Printed on official PDF report cards and WhatsApp dispatches
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Teacher Email ID
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. teacher@school.edu"
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                School / Institute Name
              </label>
              <input
                type="text"
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Designation / Department
              </label>
              <input
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Teacher Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1234567890"
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleSaveProfile}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm rounded-xl transition shadow-sm"
            >
              Save Profile Changes
            </button>

            {/* Teacher Mode PIN Lock Card */}
            <div className="mt-4 pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-800 flex items-center space-x-1.5">
                    <Lock className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Teacher Mode Passcode / PIN</span>
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Protects your cloud workspace across devices.
                  </p>
                </div>
                <span className="text-xs font-semibold text-slate-600">
                  {db.profile.teacherPin ? 'Protected' : 'Not Set'}
                </span>
              </div>
              <div className="flex space-x-2">
                <input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Min 6 characters"
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => void handleSavePin()}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition whitespace-nowrap"
                >
                  Save PIN
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearPin()}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold rounded-xl transition"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Log Out / Switch Teacher */}
            <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-800">Teacher Account Session</h4>
                <p className="text-[11px] text-slate-500">
                  Log out so another teacher or student can sign in.
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log Out</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Install App + Cross-Device Cloud Sync + Backup */}
        <div className="space-y-6">
          <PWAInstallButton variant="card" accent="indigo" />

          {/* Firebase Cloud Sync v3.0 Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Cloud className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-lg">Cross-Device Cloud Sync</h3>
                  <p className="text-xs text-slate-500">
                    Live Firestore sync across mobile, web &amp; desktop
                  </p>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${statusBadge.cls}`}
              >
                {statusBadge.label}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Workspace Sync Code</span>
                <button
                  type="button"
                  onClick={() => void handleCopyWorkspaceCode()}
                  className="text-xs font-bold text-indigo-600 hover:underline flex items-center space-x-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Code</span>
                </button>
              </div>
              <p className="font-mono font-extrabold text-lg text-slate-900 tracking-wider">
                {db.profile.workspaceCode || 'Generating...'}
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Sign in on any other phone, tablet, or desktop using your Teacher Email ID &amp; PIN
                (plus this Workspace Code if needed) to access the exact same live register.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 flex items-start space-x-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Student portals automatically stay up to date in real time whenever a student signs
                in with their Unique Student ID (<span className="font-mono font-bold">AM-XXXXXX</span>).
              </span>
            </div>

            {syncStatusText && (
              <p className="text-[11px] text-slate-500 bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                {syncStatusText}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={busySync}
                onClick={async () => {
                  setBusySync(true);
                  try {
                    await onForcePushCloud();
                  } finally {
                    setBusySync(false);
                  }
                }}
                className="py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition flex items-center justify-center space-x-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busySync ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
              <button
                type="button"
                disabled={busySync}
                onClick={async () => {
                  setBusySync(true);
                  try {
                    await onForcePullCloud();
                  } finally {
                    setBusySync(false);
                  }
                }}
                className="py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 font-bold text-xs rounded-xl transition"
              >
                Pull Latest from Cloud
              </button>
            </div>
          </div>

          {/* Data Backup & Portability Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-lg">
                <Database className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-lg">Data Backup &amp; Migration</h3>
                <p className="text-xs text-slate-500">
                  Export or import your AttendMark data as portable JSON
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-2 text-sm text-slate-600">
              <p className="text-xs leading-relaxed text-slate-500">
                Data is cached locally for offline classroom speed and backed up to your cloud
                workspace automatically.
              </p>

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl transition flex items-center justify-center space-x-2"
                >
                  <Download className="w-4 h-4 text-emerald-600" />
                  <span>Download Full JSON Backup</span>
                </button>

                <label className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-xl transition flex items-center justify-center space-x-2 cursor-pointer">
                  <Upload className="w-4 h-4 text-indigo-600" />
                  <span>Restore from JSON File</span>
                  <input
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={handleImportJson}
                  />
                </label>
              </div>

              <div className="pt-6 border-t border-slate-100">
                <h4 className="text-xs font-bold text-rose-600 uppercase tracking-wider mb-2">
                  Delete Account &amp; Danger Zone
                </h4>
                <button
                  type="button"
                  onClick={onDeleteAccount}
                  className="w-full py-2 border border-rose-200 text-rose-600 hover:bg-rose-50 font-semibold text-xs rounded-xl transition"
                >
                  Delete Account &amp; Purge Cloud/Local Data
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
