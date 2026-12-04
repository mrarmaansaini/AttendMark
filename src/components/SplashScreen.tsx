import React from 'react';

interface SplashScreenProps {
  fadingOut: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ fadingOut }) => {
  return (
    <div
      className={`fixed inset-0 bg-slate-900 z-[60] flex flex-col items-center justify-center transition-all duration-700 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="text-center space-y-4 animate-pulse">
        <div className="w-20 h-20 rounded-3xl bg-indigo-950/80 p-1 flex items-center justify-center shadow-2xl mx-auto border border-indigo-400/30">
          <img
            src="/icon.png"
            className="w-full h-full rounded-2xl object-cover"
            alt="AttendMark Logo"
          />
        </div>
        <div className="space-y-1">
          <h1 className="text-3xl font-black text-white tracking-wider">
            AttendMark <span className="text-indigo-400 text-lg font-extrabold">v3.0</span>
          </h1>
          <p className="text-xs text-indigo-200 font-medium tracking-widest uppercase">
            Cloud-Synced Classroom Companion
          </p>
        </div>
      </div>

      <div className="absolute bottom-12 flex flex-col items-center space-y-2">
        <div className="flex space-x-1.5">
          <div className="w-2.5 h-2.5 bg-indigo-400 rounded-full animate-bounce" />
          <div
            className="w-2.5 h-2.5 bg-indigo-400 rounded-full animate-bounce"
            style={{ animationDelay: '0.2s' }}
          />
          <div
            className="w-2.5 h-2.5 bg-indigo-400 rounded-full animate-bounce"
            style={{ animationDelay: '0.4s' }}
          />
        </div>
        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">
          Securing Connection...
        </span>
      </div>
    </div>
  );
};
