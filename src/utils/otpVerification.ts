import {
  linkWithCredential,
  PhoneAuthProvider,
  RecaptchaVerifier,
  reload,
  sendEmailVerification,
  updatePhoneNumber
} from 'firebase/auth';
import { auth } from '../firebase';
import { COUNTRY_DIAL_CODES } from './attendmarkHelpers';

export interface OtpCapabilities {
  emailProvider: 'firebase';
  smsProvider: 'firebase';
}

export type EmailVerificationRequestResult =
  | { mode: 'otp'; provider: 'firebase'; expiresInSeconds: number }
  | { mode: 'link'; provider: 'firebase' }
  | { mode: 'already-verified'; verifiedAt: number };

export type PhoneOtpRequestResult =
  | { mode: 'otp'; provider: 'firebase'; expiresInSeconds: number }
  | { mode: 'firebase'; verificationId: string };

const recaptchaRegistry = new Map<string, RecaptchaVerifier>();

export function normalizePhoneNumberE164(dialCodeOrFull: string, localDigits?: string): string {
  if (localDigits !== undefined) {
    const cleanDial = dialCodeOrFull.trim().startsWith('+')
      ? dialCodeOrFull.trim()
      : `+${dialCodeOrFull.replace(/[^\d]/g, '')}`;
    const digits = localDigits.replace(/[^\d]/g, '').replace(/^0+/, '');
    const combined = `${cleanDial}${digits}`;
    return /^\+[1-9]\d{7,14}$/.test(combined) ? combined : '';
  }
  const compact = String(dialCodeOrFull || '')
    .trim()
    .replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : '';
}

export function splitPhoneNumberE164(phoneE164: string): {
  dialCode: string;
  localNumber: string;
} {
  const clean = String(phoneE164 || '')
    .trim()
    .replace(/[\s()-]/g, '');
  if (!clean) {
    return { dialCode: '+91', localNumber: '' };
  }
  const sortedDialCodes = [...COUNTRY_DIAL_CODES].sort(
    (a, b) => b.dialCode.length - a.dialCode.length
  );
  const matched = sortedDialCodes.find((c) => clean.startsWith(c.dialCode));
  if (matched) {
    return {
      dialCode: matched.dialCode,
      localNumber: clean.slice(matched.dialCode.length)
    };
  }
  return {
    dialCode: '+91',
    localNumber: clean.replace(/^\+/, '')
  };
}

function mapFirebaseVerificationError(err: unknown, channel: 'email' | 'phone'): string {
  const code = (err as { code?: string })?.code || '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/too-many-requests') {
    return 'Too many verification attempts. Please wait a few minutes before requesting another code.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while contacting Firebase Authentication. Check your internet connection.';
  }
  if (channel === 'phone') {
    if (code === 'auth/operation-not-allowed') {
      return 'Phone Sign-In is disabled in Firebase Authentication for this project.';
    }
    if (code === 'auth/unauthorized-domain') {
      return 'Add this app hostname under Firebase Authentication -> Settings -> Authorized domains to allow Phone OTP.';
    }
    if (code === 'auth/invalid-phone-number') {
      return 'Please enter a valid mobile number with country code (e.g. +91 9876543210).';
    }
    if (code === 'auth/invalid-verification-code') {
      return 'Incorrect 6-digit SMS OTP code. Please check the code and try again.';
    }
    if (code === 'auth/code-expired') {
      return 'This SMS OTP has expired. Please request a new code.';
    }
    if (code === 'auth/credential-already-in-use') {
      return 'This phone number is already verified on another teacher account.';
    }
    if (code === 'auth/quota-exceeded') {
      return 'SMS OTP quota exceeded for this project. Please try again later.';
    }
    if (code === 'auth/captcha-check-failed') {
      return 'Security verification check failed. Please retry sending the SMS OTP.';
    }
  }
  return rawMsg || `Unable to verify ${channel}. Please try again.`;
}

export async function fetchOtpCapabilities(): Promise<OtpCapabilities> {
  return { emailProvider: 'firebase', smsProvider: 'firebase' };
}

export async function requestEmailVerification(
  email: string
): Promise<EmailVerificationRequestResult> {
  const cleanEmail = email.trim().toLowerCase();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Teacher authentication session is not active.');
  }

  try {
    await reload(user);
    if (user.emailVerified && user.email?.toLowerCase() === cleanEmail) {
      return { mode: 'already-verified', verifiedAt: Date.now() };
    }
    await sendEmailVerification(user);
    return { mode: 'link', provider: 'firebase' };
  } catch (err) {
    throw new Error(mapFirebaseVerificationError(err, 'email'));
  }
}

export async function verifyEmailOtpCode(
  email: string,
  _otp: string
): Promise<{ verifiedAt: number }> {
  const verified = await checkFirebaseEmailVerified(email);
  if (!verified) {
    throw new Error('Email verification not yet completed. Please open the verification link in your email.');
  }
  return { verifiedAt: Date.now() };
}

export async function checkFirebaseEmailVerified(expectedEmail?: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  await reload(user);
  await user.getIdToken(true).catch(() => {});
  const matchesEmail =
    !expectedEmail || user.email?.toLowerCase() === expectedEmail.trim().toLowerCase();
  return Boolean(user.emailVerified && matchesEmail);
}

export function clearRecaptchaVerifier(containerId: string): void {
  const existing = recaptchaRegistry.get(containerId);
  if (existing) {
    try {
      existing.clear();
    } catch {
      // Ignore cleanup errors
    }
    recaptchaRegistry.delete(containerId);
  }
  if (typeof document !== 'undefined') {
    const el = document.getElementById(containerId);
    if (el) {
      el.innerHTML = '';
    }
  }
}

export async function requestPhoneOtp(params: {
  phoneE164: string;
  recaptchaContainerId: string;
}): Promise<PhoneOtpRequestResult> {
  const phoneE164 = normalizePhoneNumberE164(params.phoneE164);
  if (!phoneE164) {
    throw new Error('Please enter a valid phone number with country code (e.g. +919876543210).');
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Teacher authentication session is not active.');
  }

  const containerEl = document.getElementById(params.recaptchaContainerId);
  if (!containerEl) {
    throw new Error('Verification container is unavailable. Please retry.');
  }

  clearRecaptchaVerifier(params.recaptchaContainerId);

  try {
    const verifier = new RecaptchaVerifier(auth, containerEl, { size: 'invisible' });
    recaptchaRegistry.set(params.recaptchaContainerId, verifier);
    const provider = new PhoneAuthProvider(auth);
    const verificationId = await provider.verifyPhoneNumber(phoneE164, verifier);
    return { mode: 'firebase', verificationId };
  } catch (err) {
    clearRecaptchaVerifier(params.recaptchaContainerId);
    throw new Error(mapFirebaseVerificationError(err, 'phone'));
  }
}

export async function verifyPhoneOtpCode(params: {
  phoneE164: string;
  otp: string;
  verificationId?: string;
}): Promise<{ verifiedAt: number }> {
  const phoneE164 = normalizePhoneNumberE164(params.phoneE164);
  const otp = params.otp.trim();
  if (!phoneE164) {
    throw new Error('Valid phone number required.');
  }
  if (!/^\d{6}$/.test(otp)) {
    throw new Error('Please enter the 6-digit SMS OTP code.');
  }
  if (!params.verificationId) {
    throw new Error('Verification session expired. Please request a new SMS OTP.');
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Teacher authentication session is not active.');
  }

  const credential = PhoneAuthProvider.credential(params.verificationId, otp);
  try {
    await linkWithCredential(user, credential);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/provider-already-linked') {
      try {
        await updatePhoneNumber(user, credential);
      } catch (updateErr) {
        throw new Error(mapFirebaseVerificationError(updateErr, 'phone'));
      }
    } else {
      throw new Error(mapFirebaseVerificationError(err, 'phone'));
    }
  }
  await reload(user).catch(() => {});
  return { verifiedAt: Date.now() };
}
