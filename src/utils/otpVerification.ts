import { reload, sendEmailVerification } from 'firebase/auth';
import { auth } from '../firebase';

export type EmailVerificationRequestResult =
  | { mode: 'otp'; provider: 'firebase'; expiresInSeconds: number }
  | { mode: 'link'; provider: 'firebase' }
  | { mode: 'already-verified'; verifiedAt: number };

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

function mapFirebaseEmailVerificationError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/too-many-requests') {
    return 'Too many verification attempts. Please wait a few minutes before requesting another email.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while contacting Firebase Authentication. Check your internet connection.';
  }
  return rawMsg || 'Unable to verify email. Please try again.';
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
    throw new Error(mapFirebaseEmailVerificationError(err));
  }
}

export async function verifyEmailOtpCode(
  email: string,
  _otp: string
): Promise<{ verifiedAt: number }> {
  const verified = await checkFirebaseEmailVerified(email);
  if (!verified) {
    throw new Error(
      'Email verification not yet completed. Please open the verification link in your email.'
    );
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
