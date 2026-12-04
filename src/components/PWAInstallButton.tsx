import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'portal' | 'card';
  accent?: 'indigo' | 'sky';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  accent = 'indigo'
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState<'ios' | 'browser' | null>(null);

  // Never show install prompts when already running in standalone installed PWA mode
  if (isInstalled) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowGuide('ios');
    } else {
      setShowGuide('browser');
    }
  };

  // In compact header/portal slots, only display when Chromium prompt is ready or on iOS Safari
  if (variant !== 'card' && !isInstallable && !isIOS) {
    return null;
  }

  const primaryBtnClass =
    accent === 'sky'
      ? 'bg-sky-600 hover:bg-sky-700 text-white'
      : 'bg-indigo-600 hover:bg-indigo-700 text-white';

  return (
    <>
      {variant === 'card' ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start space-x-3">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                accent === 'sky' ? 'bg-sky-50 text-sky-600' : 'bg-indigo-50 text-indigo-600'
              }`}
            >
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                Install AttendMark App (Phone &amp; Desktop)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Install directly on Android, Windows, macOS, or iPhone for instant full-screen
                launch and offline access without needing an .exe or .apk file.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClick}
            className={`px-4 py-2.5 text-xs font-bold rounded-xl shadow-sm transition flex items-center justify-center space-x-1.5 whitespace-nowrap shrink-0 ${primaryBtnClass}`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isInstallable
                ? 'Install App'
                : isIOS
                  ? 'Install on iOS'
                  : 'How to Install App'}
            </span>
          </button>
        </div>
      ) : variant === 'portal' ? (
        <button
          type="button"
          onClick={handleClick}
          className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shadow-sm transition whitespace-nowrap ${primaryBtnClass}`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isInstallable ? 'Install App' : 'Install on iOS'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shadow-sm transition whitespace-nowrap ${primaryBtnClass}`}
          title="Install AttendMark as an app on this device"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {isInstallable ? 'Install App' : 'Install on iOS'}
          </span>
        </button>
      )}

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  {showGuide === 'ios' ? (
                    <Share className="w-4 h-4" />
                  ) : (
                    <Smartphone className="w-4 h-4" />
                  )}
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  {showGuide === 'ios'
                    ? 'Install on iPhone / iPad'
                    : 'Install AttendMark on This Device'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {showGuide === 'ios' ? (
              <ol className="text-xs text-slate-600 space-y-2 leading-relaxed list-decimal list-inside">
                <li>
                  Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> to launch AttendMark v3.0 full-screen like a native app.
                </li>
              </ol>
            ) : (
              <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
                <p>
                  To install AttendMark on <strong>Windows, macOS, or Android</strong>:
                </p>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>Open the app URL directly in Google Chrome or Microsoft Edge.</li>
                  <li>
                    Click the <strong>Install AttendMark</strong> icon in the browser address bar
                    (or open browser menu &rarr; <strong>Install app</strong> /{' '}
                    <strong>Add to Home screen</strong>).
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(null)}
              className="w-full rounded-xl bg-slate-100 hover:bg-slate-200 py-2 text-xs font-bold text-slate-800 transition"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};
