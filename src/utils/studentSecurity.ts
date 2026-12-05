import { DeviceAccountType, StudentAuthDoc } from '../types/attendmark';

const DEVICE_ID_STORAGE_KEY = 'attendmark_device_id_v1';
const STUDENT_DEVICE_KEY_PREFIX = 'attendmark_stu_device_key_v1_';

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function randomChallengeBytes(length = 32): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(length);
  const bytes = new Uint8Array(buf);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'dev_server_fallback';
  try {
    const existing = (localStorage.getItem(DEVICE_ID_STORAGE_KEY) || '').trim();
    if (/^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const bytes = randomChallengeBytes(16);
    const created = `dev_${toBase64Url(bytes)}`.slice(0, 48);
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getFriendlyDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Device';
  const ua = navigator.userAgent || '';
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/OPR\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = 'Desktop';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} · ${os}`.slice(0, 64);
}

export function buildDeviceSessionKey(accountType: DeviceAccountType, identifier: string): string {
  if (accountType === 'teacher') {
    return `TCH_${String(identifier || '').trim().toLowerCase()}`;
  }
  return `STU_${String(identifier || '').trim().toUpperCase()}`;
}

export function isWebAuthnAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export interface StudentDeviceRegistrationResult {
  usedPasskey: boolean;
  webAuthnCredentialId: string;
  webAuthnPublicKey: string;
  deviceKeyPublicKey: string;
}

async function generateAndStoreLocalEcdsaKey(uniqueCode: string): Promise<string> {
  const cleanCode = uniqueCode.trim().toUpperCase();
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Cryptographic device keys are not supported in this browser context.');
  }
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const rawPub = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  const publicBase64 = toBase64Url(new Uint8Array(rawPub));
  localStorage.setItem(
    `${STUDENT_DEVICE_KEY_PREFIX}${cleanCode}`,
    JSON.stringify({ privateJwk, publicBase64, createdAt: Date.now() })
  );
  return publicBase64;
}

export function hasLocalStudentDeviceKey(uniqueCode: string): boolean {
  const cleanCode = uniqueCode.trim().toUpperCase();
  try {
    return Boolean(localStorage.getItem(`${STUDENT_DEVICE_KEY_PREFIX}${cleanCode}`));
  } catch {
    return false;
  }
}

export function clearLocalStudentDeviceKey(uniqueCode: string): void {
  const cleanCode = uniqueCode.trim().toUpperCase();
  try {
    localStorage.removeItem(`${STUDENT_DEVICE_KEY_PREFIX}${cleanCode}`);
  } catch {
    // Ignore storage removal errors
  }
}

export async function registerStudentDeviceCredential(params: {
  uniqueCode: string;
  studentName: string;
  preferPasskey: boolean;
}): Promise<StudentDeviceRegistrationResult> {
  const cleanCode = params.uniqueCode.trim().toUpperCase();

  // Always create a local ECDSA device key as a verified fallback/companion
  const deviceKeyPublicKey = await generateAndStoreLocalEcdsaKey(cleanCode);

  if (!params.preferPasskey || !isWebAuthnAvailable()) {
    return {
      usedPasskey: false,
      webAuthnCredentialId: '',
      webAuthnPublicKey: '',
      deviceKeyPublicKey
    };
  }

  try {
    const userBytes = new TextEncoder().encode(cleanCode);
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallengeBytes(32),
        rp: { name: 'AttendMark Student Portal' },
        user: {
          id: userBytes,
          name: cleanCode,
          displayName: params.studentName || cleanCode
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' }
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'preferred',
          residentKey: 'preferred'
        },
        timeout: 45000
      }
    })) as PublicKeyCredential | null;

    if (cred && cred.rawId) {
      const credId = toBase64Url(new Uint8Array(cred.rawId));
      const resp = cred.response as AuthenticatorAttestationResponse;
      let pubKeyStr = '';
      if (typeof resp.getPublicKey === 'function') {
        const spki = resp.getPublicKey();
        if (spki) {
          pubKeyStr = toBase64Url(new Uint8Array(spki)).slice(0, 512);
        }
      }
      return {
        usedPasskey: true,
        webAuthnCredentialId: credId.slice(0, 512),
        webAuthnPublicKey: pubKeyStr,
        deviceKeyPublicKey
      };
    }
  } catch {
    // Gracefully fall back to ECDSA cryptographic device key if iframe/platform blocks WebAuthn
  }

  return {
    usedPasskey: false,
    webAuthnCredentialId: '',
    webAuthnPublicKey: '',
    deviceKeyPublicKey
  };
}

export async function verifyStudentDeviceCredential(
  uniqueCode: string,
  authDoc: StudentAuthDoc
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const cleanCode = uniqueCode.trim().toUpperCase();

  if (authDoc.webAuthnCredentialId && isWebAuthnAvailable()) {
    try {
      const credIdBytes = fromBase64Url(authDoc.webAuthnCredentialId);
      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge: randomChallengeBytes(32),
          allowCredentials: [
            {
              id: credIdBytes.buffer as ArrayBuffer,
              type: 'public-key'
            }
          ],
          userVerification: 'preferred',
          timeout: 45000
        }
      })) as PublicKeyCredential | null;

      if (assertion && toBase64Url(new Uint8Array(assertion.rawId)) === authDoc.webAuthnCredentialId) {
        return { ok: true };
      }
    } catch {
      // Fall through to ECDSA check if same device key exists or fail with clear message
    }
  }

  if (authDoc.deviceKeyPublicKey && typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const rawStored = localStorage.getItem(`${STUDENT_DEVICE_KEY_PREFIX}${cleanCode}`);
      if (!rawStored) {
        return {
          ok: false,
          reason:
            'This account is bound to another device passkey/key. Sign in from your registered device, use your Backup Password if enabled, or ask your teacher to reset.'
        };
      }
      const parsed = JSON.parse(rawStored) as { privateJwk?: JsonWebKey; publicBase64?: string };
      if (!parsed.privateJwk) {
        return {
          ok: false,
          reason:
            'Local device key not found on this browser. Use Backup Password or ask your teacher to issue a new Setup Code.'
        };
      }

      const privKey = await crypto.subtle.importKey(
        'jwk',
        parsed.privateJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign']
      );
      const challenge = randomChallengeBytes(32);
      const sig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privKey,
        challenge
      );

      const pubBytes = fromBase64Url(authDoc.deviceKeyPublicKey);
      const pubKey = await crypto.subtle.importKey(
        'raw',
        pubBytes.buffer as ArrayBuffer,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      const valid = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pubKey,
        sig,
        challenge
      );
      if (valid) {
        return { ok: true };
      }
    } catch {
      return {
        ok: false,
        reason: 'Could not verify your device key. Try again or use your Backup Password.'
      };
    }
  }

  return {
    ok: false,
    reason:
      'Device biometric passkey could not be verified on this browser. Use Backup Password or ask your teacher to reset your login.'
  };
}

export function formatRemainingCooldown(lockUntilMs: number): string {
  const diffSec = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface LocalStudentAuthCache extends StudentAuthDoc {
  claimedSetupCodeHash?: string;
  localLockUpdatedAt?: number;
}

const LOCAL_STU_AUTH_PREFIX = 'attendmark_stu_auth_v1_';
const LOCAL_DEV_LOCK_PREFIX = 'attendmark_dev_lock_v1_';

export function getLocalStudentAuthRecord(uniqueCode: string): LocalStudentAuthCache | null {
  const cleanCode = String(uniqueCode || '').trim().toUpperCase();
  if (!cleanCode || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_STU_AUTH_PREFIX}${cleanCode}`);
    return raw ? (JSON.parse(raw) as LocalStudentAuthCache) : null;
  } catch {
    return null;
  }
}

export function saveLocalStudentAuthRecord(record: LocalStudentAuthCache): void {
  const cleanCode = String(record.uniqueCode || '').trim().toUpperCase();
  if (!cleanCode || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${LOCAL_STU_AUTH_PREFIX}${cleanCode}`, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalStudentAuthRecord(uniqueCode: string): void {
  const cleanCode = String(uniqueCode || '').trim().toUpperCase();
  if (!cleanCode || typeof window === 'undefined') return;
  try {
    localStorage.removeItem(`${LOCAL_STU_AUTH_PREFIX}${cleanCode}`);
  } catch {
    // Ignore
  }
}

interface LocalDeviceLockEntry {
  deviceId: string;
  deviceLabel: string;
  tabId: string;
  active: boolean;
  lastSeenAt: number;
}

const TAB_INSTANCE_ID = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;

export function claimLocalDeviceLockFallback(sessionKey: string): void {
  if (typeof window === 'undefined') return;
  const key = `${LOCAL_DEV_LOCK_PREFIX}${sessionKey}`;
  const entry: LocalDeviceLockEntry = {
    deviceId: getOrCreateDeviceId(),
    deviceLabel: getFriendlyDeviceLabel(),
    tabId: TAB_INSTANCE_ID,
    active: true,
    lastSeenAt: Date.now()
  };
  try {
    localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Ignore
  }
}

export function releaseLocalDeviceLockFallback(sessionKey: string): void {
  if (typeof window === 'undefined') return;
  const key = `${LOCAL_DEV_LOCK_PREFIX}${sessionKey}`;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<LocalDeviceLockEntry>;
    if (parsed.active) {
      localStorage.setItem(
        key,
        JSON.stringify({ ...parsed, active: false, lastSeenAt: Date.now() })
      );
    }
  } catch {
    // Ignore
  }
}

export function subscribeLocalDeviceLockFallback(
  sessionKey: string,
  onInvalidated: (reason: string) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const key = `${LOCAL_DEV_LOCK_PREFIX}${sessionKey}`;
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== key || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as Partial<LocalDeviceLockEntry>;
      if (parsed.active === false) {
        onInvalidated('Your session was signed out from another tab or reset.');
      } else if (parsed.active === true && parsed.tabId && parsed.tabId !== TAB_INSTANCE_ID) {
        onInvalidated('This ID was opened in another browser tab.');
      }
    } catch {
      // Ignore
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}

