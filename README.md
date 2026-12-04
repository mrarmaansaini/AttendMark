# AttendMark v3.0 (React + Vite + Firebase Firestore Edition)

Offline-first, cloud-synchronized attendance tracking, exam marks recording, printable report cards, and WhatsApp guardian messaging for educators, paired with a live Student Portal.

## v3.0 Highlights

- **Real-Time Firebase Firestore Sync (Spark Free Tier)**:
  - Teachers register with their Email ID, PIN, and an auto-generated **Workspace Sync Code** (`AMW-XXXXXX`).
  - Signing in on any mobile, tablet, or desktop browser with Email ID & PIN (plus optional Workspace Sync Code) loads and continuously synchronizes the live register across devices.
  - Offline-first caching keeps attendance and mark entry working smoothly without internet and automatically reconciles changes once back online.
- **Instant Student Account Login**:
  - Students enter their **Unique Student ID** (`AM-XXXXXX`) on any device to open their personal account directly from Cloud Firestore with live attendance, marks, class ranks, report cards, and notices.
- **Hardened Firestore Rules**:
  - Validated with `@firebase/eslint-plugin-security-rules` and backed by `firebase-blueprint.json` with collection-list blocking, strict field/type/size validation, and PIN-proofed workspace writes.

## Scripts

```bash
npm install
npm run dev         # Start Vite dev server on port 3000
npm run lint        # Type-check with TypeScript
npm run lint:rules  # Validate firestore.rules with @firebase/eslint-plugin-security-rules
npm run build       # Production build to dist/
```
