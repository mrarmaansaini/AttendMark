import React, { useEffect, useRef, useState } from 'react';
import {
  KeyRound,
  Mail,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react';
import { ToastType } from '../types/attendmark';
import { isValidTeacherEmail } from '../utils/attendmarkHelpers';
import { ensureFirebaseAuthSession } from '../utils/cloudSync';
import {
  checkFirebaseEmailVerified,
  requestEmailVerification,
  verifyEmailOtpCode
} from '../utils/otpVerification';

interface VerificationFlowCardProps {
  email: string;
  emailVerified: boolean;
  teacherPin?: string;
  onEmailVerified: (verifiedAt: number) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const VerificationFlowCard: React.FC<VerificationFlowCardProps> = ({
  email,
  emailVerified,
  teacherPin,
  onEmailVerified,
  showToast
}) => {
  const [emailStage, setEmailStage] = useState<'idle' | 'otp' | 'link'>('idle');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailError, setEmailError] = useState('');
  const [emailInfo, setEmailInfo] = useState('');

  const emailVerifiedRef = useRef(emailVerified);
  emailVerifiedRef.current = emailVerified;

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = setTimeout(() => setEmailCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [emailCooldown]);

  // Auto-poll Firebase email verification status while awaiting link click
  useEffect(() => {
    if (emailStage !== 'link' || emailVerified) return;
    const interval = setInterval(async () => {
      try {
        const verified = await checkFirebaseEmailVerified(email);
        if (verified && !emailVerifiedRef.current) {
          onEmailVerified(Date.now());
          setEmailStage('idle');
          setEmailInfo('Email ID verified!');
          showToast('Teacher Email ID verified!', 'success');
        }
      } catch {
        // Ignore transient network errors while polling
      }
    }, 3500);
    return () => clearInterval(interval);
  }, [emailStage, emailVerified, email, onEmailVerified, showToast]);

  const handleSendEmailVerification = async () => {
    setEmailError('');
    setEmailInfo('');
    if (!isValidTeacherEmail(email)) {
      setEmailError('Please provide a valid Teacher Email ID first.');
      return;
    }
    setEmailBusy(true);
    try {
      await ensureFirebaseAuthSession(email, teacherPin);
      const res = await requestEmailVerification(email);
      if (res.mode === 'already-verified') {
        onEmailVerified(res.verifiedAt);
        setEmailStage('idle');
        setEmailInfo('Your Email ID is already verified.');
        showToast('Teacher Email ID verified!', 'success');
      } else if (res.mode === 'otp') {
        setEmailStage('otp');
        setEmailCooldown(45);
        setEmailInfo(`A 6-digit OTP was sent to ${email}.`);
        showToast(`Email OTP sent to ${email}`, 'success');
      } else {
        setEmailStage('link');
        setEmailCooldown(45);
        setEmailInfo(
          `Verification link sent to ${email}. Open the email link, then tap "Check Verification Status".`
        );
        showToast(`Verification email sent to ${email}`, 'success');
      }
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Unable to send Email verification.');
    } finally {
      setEmailBusy(false);
    }
  };

  const handleVerifyEmailOtp = async () => {
    setEmailError('');
    if (!/^\d{6}$/.test(emailOtp.trim())) {
      setEmailError('Enter the 6-digit OTP sent to your email.');
      return;
    }
    setEmailBusy(true);
    try {
      const res = await verifyEmailOtpCode(email, emailOtp.trim());
      onEmailVerified(res.verifiedAt);
      setEmailStage('idle');
      setEmailOtp('');
      setEmailInfo('Email ID verified!');
      showToast('Teacher Email ID verified!', 'success');
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Incorrect Email OTP.');
    } finally {
      setEmailBusy(false);
    }
  };

  const handleCheckEmailLinkStatus = async () => {
    setEmailError('');
    setEmailBusy(true);
    try {
      await ensureFirebaseAuthSession(email, teacherPin);
      const ok = await checkFirebaseEmailVerified(email);
      if (ok) {
        onEmailVerified(Date.now());
        setEmailStage('idle');
        setEmailInfo('Email ID verified!');
        showToast('Teacher Email ID verified!', 'success');
      } else {
        setEmailError(
          'Email is not marked verified yet. Please click the verification link in your inbox (check Spam folder too) and try again.'
        );
      }
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Could not refresh email status.');
    } finally {
      setEmailBusy(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 ${
        emailVerified
          ? 'bg-emerald-50/60 border-emerald-200'
          : 'bg-slate-50 border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start space-x-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              emailVerified
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-indigo-100 text-indigo-700'
            }`}
          >
            <Mail className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900">Email ID Verification</p>
            <p className="text-[11px] text-slate-600 truncate">{email || 'No email set'}</p>
          </div>
        </div>

        <span
          className={`px-2.5 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap flex items-center space-x-1 ${
            emailVerified
              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
              : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {emailVerified ? (
            <>
              <ShieldCheck className="w-3 h-3" />
              <span>Verified</span>
            </>
          ) : (
            <>
              <ShieldAlert className="w-3 h-3" />
              <span>Unverified</span>
            </>
          )}
        </span>
      </div>

      {!emailVerified && (
        <div className="space-y-2.5">
          {emailStage === 'otp' && (
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={emailOtp}
                onChange={(e) => {
                  setEmailOtp(e.target.value.replace(/[^\d]/g, '').slice(0, 6));
                  setEmailError('');
                }}
                placeholder="6-digit Email OTP"
                className="flex-1 min-w-[140px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold tracking-widest focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={emailBusy}
                onClick={() => void handleVerifyEmailOtp()}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{emailBusy ? 'Verifying...' : 'Verify Email OTP'}</span>
              </button>
            </div>
          )}

          {emailStage === 'link' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={emailBusy}
                onClick={() => void handleCheckEmailLinkStatus()}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${emailBusy ? 'animate-spin' : ''}`} />
                <span>Check Verification Status</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={emailBusy || emailCooldown > 0}
              onClick={() => void handleSendEmailVerification()}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {emailBusy
                  ? 'Sending...'
                  : emailCooldown > 0
                    ? `Resend in ${emailCooldown}s`
                    : emailStage === 'idle'
                      ? 'Send Email Verification Link'
                      : 'Resend Verification'}
              </span>
            </button>
          </div>

          {emailInfo && (
            <p className="text-[11px] font-medium text-indigo-700 leading-relaxed">{emailInfo}</p>
          )}
          {emailError && (
            <p className="text-[11px] font-semibold text-rose-600 leading-relaxed">{emailError}</p>
          )}
        </div>
      )}
    </div>
  );
};
