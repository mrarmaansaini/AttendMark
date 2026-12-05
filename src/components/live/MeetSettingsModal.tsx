import React, { useState } from 'react';
import {
  Bell,
  Camera,
  FlipHorizontal,
  Lock,
  Mic,
  PenTool,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Speaker,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { LiveMeetingDoc } from '../../types/attendmark';
import {
  CAMERA_BACKGROUND_PRESETS,
  CameraBackgroundId,
  CameraMirrorMode,
  CameraQualityPreset
} from '../../utils/cameraEffects';

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

interface MeetSettingsModalProps {
  open: boolean;
  role: 'teacher' | 'student';
  meeting: LiveMeetingDoc;
  onClose: () => void;
  // Devices & Media Quality
  cameras: MediaDeviceOption[];
  mics: MediaDeviceOption[];
  speakers: MediaDeviceOption[];
  selectedCameraId: string;
  selectedMicId: string;
  selectedSpeakerId: string;
  onChangeCameraId: (id: string) => void;
  onChangeMicId: (id: string) => void;
  onChangeSpeakerId: (id: string) => void;
  cameraQuality: CameraQualityPreset;
  onChangeCameraQuality: (preset: CameraQualityPreset) => void;
  noiseSuppression: boolean;
  onToggleNoiseSuppression: (val: boolean) => void;
  lowLatencyMode: boolean;
  onToggleLowLatencyMode: (val: boolean) => void;
  onReconnectMedia: () => void;
  // Notifications & Volume
  notifSoundEnabled: boolean;
  onToggleNotifSound: (val: boolean) => void;
  notifVolume: number;
  onChangeNotifVolume: (val: number) => void;
  notifToastEnabled: boolean;
  onToggleNotifToast: (val: boolean) => void;
  onTestSound: () => void;
  // Camera Mirror & Background
  mirrorMode: CameraMirrorMode;
  onChangeMirrorMode: (mode: CameraMirrorMode) => void;
  cameraBg: CameraBackgroundId;
  onChangeCameraBg: (bg: CameraBackgroundId) => void;
  // Teacher Host Controls
  onUpdateHostSetting?: (
    patch: Partial<
      Pick<
        LiveMeetingDoc,
        'waitingRoomEnabled' | 'lectureMode' | 'locked' | 'allowWhiteboardDraw' | 'muteAllCounter'
      >
    >
  ) => void;
}

export const MeetSettingsModal: React.FC<MeetSettingsModalProps> = ({
  open,
  role,
  meeting,
  onClose,
  cameras,
  mics,
  speakers,
  selectedCameraId,
  selectedMicId,
  selectedSpeakerId,
  onChangeCameraId,
  onChangeMicId,
  onChangeSpeakerId,
  cameraQuality,
  onChangeCameraQuality,
  noiseSuppression,
  onToggleNoiseSuppression,
  lowLatencyMode,
  onToggleLowLatencyMode,
  onReconnectMedia,
  notifSoundEnabled,
  onToggleNotifSound,
  notifVolume,
  onChangeNotifVolume,
  notifToastEnabled,
  onToggleNotifToast,
  onTestSound,
  mirrorMode,
  onChangeMirrorMode,
  cameraBg,
  onChangeCameraBg,
  onUpdateHostSetting
}) => {
  const [section, setSection] = useState<'av' | 'alerts' | 'bg' | 'room'>('av');

  if (!open) return null;

  const tabs = [
    { id: 'av' as const, label: 'Audio & Video', icon: <Camera className="w-3.5 h-3.5" /> },
    { id: 'alerts' as const, label: 'Volume & Alerts', icon: <Bell className="w-3.5 h-3.5" /> },
    { id: 'bg' as const, label: 'Mirror & Bg', icon: <Sparkles className="w-3.5 h-3.5" /> },
    {
      id: 'room' as const,
      label: role === 'teacher' ? 'Host Controls' : 'Class Info',
      icon: <ShieldCheck className="w-3.5 h-3.5" />
    }
  ];

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] text-white">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                {role === 'teacher' ? 'Teacher Meet Settings' : 'Student Meet Settings'}
              </h3>
              <p className="text-[11px] text-slate-400">
                Configure high-quality camera, low-latency audio, volume alerts &amp; backgrounds
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="Close meet settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 border-b border-slate-800 flex flex-wrap gap-1.5 bg-slate-900/70">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`px-3 py-2 rounded-t-xl text-xs font-bold flex items-center space-x-1.5 border-b-2 transition ${
                section === t.id
                  ? 'border-indigo-500 text-white bg-slate-800/70'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {section === 'av' && (
            <div className="space-y-4">
              {/* Camera Quality */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-200 block">
                  Camera Video Quality
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'fhd', label: 'Full HD 1080p', hint: 'Sharpest video & slides' },
                      { id: 'hd', label: 'HD 720p', hint: 'Recommended high quality' },
                      { id: 'sd', label: 'Balanced 480p', hint: 'Best on slow networks' }
                    ] as const
                  ).map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => onChangeCameraQuality(q.id)}
                      className={`p-2.5 rounded-xl border text-left transition ${
                        cameraQuality === q.id
                          ? 'bg-indigo-600/25 border-indigo-400 text-white'
                          : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <p className="text-xs font-bold">{q.label}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{q.hint}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Device Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center space-x-1.5">
                    <Camera className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Camera Device</span>
                  </label>
                  <select
                    value={selectedCameraId}
                    onChange={(e) => onChangeCameraId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Default System Camera</option>
                    {cameras.map((cam) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center space-x-1.5">
                    <Mic className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Microphone Device</span>
                  </label>
                  <select
                    value={selectedMicId}
                    onChange={(e) => onChangeMicId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Default System Microphone</option>
                    {mics.map((mic) => (
                      <option key={mic.deviceId} value={mic.deviceId}>
                        {mic.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {speakers.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300 flex items-center space-x-1.5">
                    <Speaker className="w-3.5 h-3.5 text-sky-400" />
                    <span>Speaker Output</span>
                  </label>
                  <select
                    value={selectedSpeakerId}
                    onChange={(e) => onChangeSpeakerId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Default System Speakers</option>
                    {speakers.map((sp) => (
                      <option key={sp.deviceId} value={sp.deviceId}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Audio & Latency Toggles */}
              <div className="space-y-2.5 pt-1">
                <ToggleRow
                  label="Noise Suppression & Echo Cancellation"
                  description="Filters background noise and room echo for clear voice."
                  checked={noiseSuppression}
                  onChange={onToggleNoiseSuppression}
                />
                <ToggleRow
                  label="Low-Latency Framerate Priority"
                  description="Keeps video call smooth at 30fps without latency stalls."
                  checked={lowLatencyMode}
                  onChange={onToggleLowLatencyMode}
                />
              </div>

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={onReconnectMedia}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold flex items-center space-x-1.5 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Refresh Camera &amp; Mic Stream</span>
                </button>
              </div>
            </div>
          )}

          {section === 'alerts' && (
            <div className="space-y-4">
              <ToggleRow
                label="Entry & Join Sound Chime"
                description={
                  role === 'teacher'
                    ? 'Plays an alert chime when a student enters the waiting room for admission or joins the class.'
                    : 'Plays a soft chime when participants join the live classroom.'
                }
                checked={notifSoundEnabled}
                onChange={onToggleNotifSound}
              />

              <div className="p-4 rounded-2xl bg-slate-800/60 border border-slate-700/80 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center space-x-2">
                    {notifSoundEnabled && notifVolume > 0 ? (
                      <Volume2 className="w-4 h-4 text-indigo-400" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-slate-400" />
                    )}
                    <span className="text-xs font-bold text-white">Notification Volume</span>
                  </div>
                  <span className="text-xs font-mono font-bold text-indigo-300">
                    {Math.round(notifVolume * 100)}%
                  </span>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(notifVolume * 100)}
                  onChange={(e) => onChangeNotifVolume(Number(e.target.value) / 100)}
                  className="w-full accent-indigo-500 cursor-pointer"
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Distinct chimes for waiting-room admit requests and live joins.
                  </span>
                  <button
                    type="button"
                    onClick={onTestSound}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-bold whitespace-nowrap transition"
                  >
                    Test Sound
                  </button>
                </div>
              </div>

              <ToggleRow
                label="Visual Join & Admit Pop-up Alerts"
                description="Show a live toast banner whenever someone asks to join or enters."
                checked={notifToastEnabled}
                onChange={onToggleNotifToast}
              />
            </div>
          )}

          {section === 'bg' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-200 flex items-center space-x-1.5">
                  <FlipHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Camera Mirror View</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'self', label: 'Self Mirror', hint: 'Only your own preview' },
                      { id: 'all', label: 'Mirror All', hint: 'Everyone sees flipped' },
                      { id: 'none', label: 'True View', hint: 'No mirror (text readable)' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeMirrorMode(opt.id)}
                      className={`p-2.5 rounded-xl border text-left transition ${
                        mirrorMode === opt.id
                          ? 'bg-indigo-600/25 border-indigo-400 text-white'
                          : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <p className="text-xs font-bold">{opt.label}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{opt.hint}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-200">
                  Camera Background Effects (Applied Behind You Only)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {CAMERA_BACKGROUND_PRESETS.map((bg) => {
                    const active = cameraBg === bg.id;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => onChangeCameraBg(bg.id)}
                        className={`p-2 rounded-xl border text-left transition ${
                          active
                            ? 'border-indigo-400 bg-indigo-500/20 ring-1 ring-indigo-400'
                            : 'border-slate-700 bg-slate-800/60 hover:border-slate-500'
                        }`}
                      >
                        <div
                          className={`h-8 w-full rounded-lg border mb-1.5 flex items-center justify-center ${bg.swatchClass}`}
                        >
                          {bg.isTranslucent && (
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-white drop-shadow">
                              Glass
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-white truncate">{bg.label}</p>
                        <p className="text-[10px] text-slate-400 line-clamp-1">{bg.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {section === 'room' && (
            <div className="space-y-3">
              {role === 'teacher' && onUpdateHostSetting ? (
                <>
                  <ToggleRow
                    label="Waiting Room"
                    description="Require host approval before students join the live classroom."
                    checked={meeting.waitingRoomEnabled}
                    onChange={(val) => onUpdateHostSetting({ waitingRoomEnabled: val })}
                  />
                  <ToggleRow
                    label="Lecture Mode (Auto-Mute on Join)"
                    description="Students join muted so lectures start without background chatter."
                    checked={meeting.lectureMode}
                    onChange={(val) => onUpdateHostSetting({ lectureMode: val })}
                  />
                  <ToggleRow
                    label="Lock Classroom"
                    description="Block new students from entering the room."
                    checked={meeting.locked}
                    onChange={(val) => onUpdateHostSetting({ locked: val })}
                  />
                  <ToggleRow
                    label="Allow Students to Draw on Whiteboard"
                    description="Permit admitted students to annotate on the shared whiteboard."
                    checked={meeting.allowWhiteboardDraw}
                    onChange={(val) => onUpdateHostSetting({ allowWhiteboardDraw: val })}
                  />
                  <div className="pt-2 flex items-center justify-between p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700">
                    <div className="flex items-center space-x-2">
                      <Lock className="w-4 h-4 text-amber-400" />
                      <div>
                        <p className="text-xs font-bold text-white">Mute All Participants</p>
                        <p className="text-[10px] text-slate-400">
                          Immediately silence every student microphone in the room.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateHostSetting({
                          muteAllCounter: (meeting.muteAllCounter || 0) + 1
                        })
                      }
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition"
                    >
                      Mute All
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="p-4 rounded-2xl bg-slate-800/60 border border-slate-700 space-y-2">
                    <p className="text-xs font-bold text-white flex items-center space-x-1.5">
                      <PenTool className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Live Classroom Rules &amp; Attendance</span>
                    </p>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                        <span className="text-slate-400 block">Required Attendance</span>
                        <span className="font-bold text-emerald-400">
                          {meeting.minAttendancePct}% of class duration
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                        <span className="text-slate-400 block">Whiteboard Access</span>
                        <span className="font-bold text-indigo-300">
                          {meeting.allowWhiteboardDraw ? 'Drawing Enabled' : 'View Only'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                        <span className="text-slate-400 block">Lecture Mode</span>
                        <span className="font-bold text-slate-200">
                          {meeting.lectureMode ? 'Join Muted' : 'Open Mic'}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                        <span className="text-slate-400 block">Room Lock</span>
                        <span className="font-bold text-slate-200">
                          {meeting.locked ? 'Locked' : 'Open'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/90 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-extrabold transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <div className="p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700/80 flex items-center justify-between gap-3">
    <div className="min-w-0">
      <p className="text-xs font-bold text-white">{label}</p>
      <p className="text-[11px] text-slate-400 mt-0.5">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 ${
        checked ? 'bg-indigo-600' : 'bg-slate-600'
      }`}
    >
      <span
        className={`block w-5 h-5 rounded-full bg-white shadow transform transition ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);
