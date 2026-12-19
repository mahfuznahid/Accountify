# Accountify

Accountify is a single-PC, offline-first financial application. React/Vite provides the UI, Dexie/IndexedDB stores the working data locally, and Supabase PostgreSQL stores a private cloud backup.

## Run locally

```bash
npm install
npm run dev
```

The application works locally without Supabase or an internet connection. CRUD changes are committed to IndexedDB with an outbox entry in the same transaction. The outbox retries when the network returns and Supabase is authorized.

The initial country list is Ecuador, Panama, and Nicaragua. Existing installs add any missing defaults and archive unchanged legacy defaults; custom or edited countries are preserved.

Settings includes a confirmed **Reset Local Data** action. It removes local users, daily records, custom countries, their queued changes, and backup status metadata while preserving predefined countries, unrelated settings, the Dexie schema, and the Supabase session. It does not call Supabase, blocks syncing during the reset, and skips the immediate reset-triggered auto-sync; later normal sync cycles resume.

## Supabase setup

1. Create a Supabase project.
2. Configure Supabase Auth email magic links and an SMTP provider. Add the app's local and deployed URLs to the Auth redirect allowlist.
3. Run **only** `supabase/migrations/001_accountify.sql` in the Supabase SQL editor. This is the complete, current schema. `002_pairing_devices.sql` was removed and must not be run.
4. Configure the one allowed owner email in the SQL editor, replacing the example:

   ```sql
   update public.accountify_setup
   set owner_email = lower('owner@example.com'), updated_at = now()
   where id = 1;
   ```

5. Copy `.env.example` to `.env.local` and set the project's public URL and anon/publishable key:

   ```text
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```

6. Start Accountify. The owner sign-in screen sends a magic link; open it on this PC using the allowlisted email. Accountify calls `claim_accountify_owner()` after verification and displays the application only when the RPC confirms ownership. Other authenticated emails are denied access.

The owner email allowlist is configured in the database, and the migration's owner-claim function only permits that verified account to initialize ownership. The Supabase client stores its refresh session in this browser profile, so the owner normally authorizes once. A previously verified owner can continue using local data offline on this PC; cloud access still requires connectivity and remains protected by RLS. Clearing browser data or signing out requires another magic link. No service-role key belongs in frontend environment variables or source.

The one-time email authorization is necessary to associate cloud records with a verified owner identity. It is not a recurring login requirement. Do not make the owner email unrestricted or disable RLS.

Offline owner authorization is limited to seven days after the last successful online owner check; reconnect while that assertion is still valid to refresh it. Accountify's IndexedDB contents are not encrypted by the application, so protect the operating-system and browser profile with a private account and screen lock. Store downloaded JSON/CSV exports securely as well.

## Cloud backup and restore

- Local CRUD saves to IndexedDB first.
- Changes are queued atomically with local writes.
- When signed in and online, Accountify uploads idempotent upserts to `account_users`, `countries`, and `daily_records`; settings remain local because the migration has no cloud settings table.
- Uploads verify the active owner session and stored cloud revision. A newer cloud revision is reported as a conflict; local data and its queued change remain untouched.
- Offline changes remain in the Dexie outbox. Reconnecting forces a retry; other failures use capped exponential backoff. Settings and Backup & Restore show pending counts, last success, errors, and manual retry.
- Restore previews validated cloud row counts, then adds only missing IDs in one IndexedDB transaction. Existing local IDs and same-user/date records are kept. Untouched seeded country rows equivalent to cloud rows are retained as hidden local aliases to avoid duplicate-name conflicts.
- JSON imports validate IDs, references, OTP fields, amounts, and calculated totals before writing anything locally.
- JSON file import/export and CSV record export remain available.

To verify a live backup, sign in as the configured owner, add or edit a local record while online, then open **Backup & Restore → Back Up Now**. Confirm that the pending count clears and the matching owner-scoped row appears in Supabase Table Editor. For offline retry, disconnect the network, make a local change, confirm it remains queued, then reconnect and wait for the automatic retry. To verify recovery without deleting existing data, use a separate browser profile on this PC, sign in as the same owner, choose **Restore from Cloud**, review the row counts, and confirm the add-only restore.

## Production build

```bash
npm run build
npm run preview
```

## Database migration history

The previous `001_accountify.sql` workspace schema and `002_pairing_devices.sql` pairing schema have been replaced by the clean single-owner `001_accountify.sql`. No migration has been applied by this project session. For a new Supabase database, execute that migration once, then set the allowlisted owner email using the SQL above.
