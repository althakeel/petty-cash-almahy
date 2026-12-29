# بيتي كاش د. الماحي

Arabic petty cash ledger built with Next.js and Supabase.

## Firebase login

Enable Email/Password in Firebase Authentication and add the administrator in Users.
The visible username `Admin@almahy` maps to `admin@almahy.com` by default.
Set `FIREBASE_ADMIN_EMAIL` to override that address. Copy the account UID to
`FIREBASE_ADMIN_UID` and set `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and
`NEXT_PUBLIC_FIREBASE_API_KEY` from the same Firebase project.
Use .env.local for development and Vercel environment variables for production.
Restart locally or redeploy after changes. Never put the password in environment files.
Sessions end when the Firebase ID token expires (about one hour) or on logout.

## Connect Supabase

1. Copy `.env.example` to `.env.local`.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and the server-only `SUPABASE_SECRET_KEY` on every deployment.
3. In the Supabase SQL editor, run `supabase/schema.sql`.
4. Restart the server.

Until those values are set, data is kept locally in `data/ledger.json`. To move local data into Supabase, download a backup before connecting and restore it afterwards.

## Connect Google Sheets

1. Keep the spreadsheet private. Set the same `GOOGLE_SHEET_URL` and `GOOGLE_APPS_SCRIPT_SECRET` in Script Properties and server environment variables. Set the server's `GOOGLE_APPS_SCRIPT_URL` to the web app URL ending in /exec.
2. Preview and confirm the connection under Google Sheets in the app.
3. The first row should contain headers such as `التاريخ`, `الوصف`, `مدين`, `دائن`, and optionally `للعلم فقط`. A single `المبلغ` column with a `النوع` column also works.

The visible dashboard checks the linked sheet every 3 seconds. Slow requests can delay updates, and overlapping checks share the active sync. A row described as `رصيد أول المدة` sets the opening balance. In the standard main ledger, editing B–E with a description and a nonzero amount fills a blank A cell with the spreadsheet's local date. Enter the actual date for older transactions. Existing undated rows are left alone until edited.

### Almahy history

The Almahy tab imports from the header onward even if an older deployment setting
specifies GOOGLE_SHEET_FIRST_ROW=52. Blank dates appear under No Date and All
Periods. They sort before dated transactions and contribute to the opening
balance of dated periods. The bank deposits between الرصيد and إجمالي الإيداعات
are memos. The importer ignores subtotals and derives the opening difference
from المتبقي النقدي (currently C21) minus prior cash movements. Editing an earlier
cash amount changes that difference while the checkpoint stays fixed. Later cash
edits change the closing balance. Keep these section labels and the checkpoint
intact. If they are missing, sync stops to protect the existing ledger.

### Quick Entry

Save the complete Code.gs in the existing Google Apps Script project. Select
`setupQuickEntry` and run it once as the spreadsheet owner. It checks the connected
ledger headings, reuses the edit trigger and adds a Quick Entry tab. Leave
GOOGLE_SHEET_URL pointed at the original ledger. The web app reader is unchanged.

Enter one transaction per row in columns A–E. Paste a complete row or type a
sentence such as `Paid AED 250 for petrol` or `استلمت ٣٠٠٠ درهم`. Use DD/MM/YYYY
or YYYY-MM-DD. Enter the date first if entering separate cells for a past transaction.
The first complete entry posts immediately. Missing dates default to the first
edit date in the spreadsheet time zone and are marked as inferred.

Column F shows status. G–J show the detected values. Fix red rows in A–E,
including the direction (Paid or Received). Amber rows match an existing
date, direction, amount and description. Review them before entering a genuine
repeat transaction directly in the ledger. Correct green entries in the original
ledger only. Clearing Quick Entry does not reverse a posted transaction.
Leave the status and preview columns intact and always use a fresh row.

### Edit notifications

1. Deploy the app with the same sheet settings. Verify the fixed HTTPS target in Code.gs matches your production domain before installing the trigger.
2. In Apps Script, save Code.gs, select `installLedgerSync`, click Run and authorize it once. Repeat after changing workbooks. Only the trigger needs updating when doPost is unchanged.
3. For instant dashboard notifications, first apply the restrictive supabase/schema.sql, then set NEXT_PUBLIC_LEDGER_REALTIME=true and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in the app environment and rebuild. Keep SUPABASE_SECRET_KEY server-only. The public channel carries no ledger values and only triggers a fresh authenticated read.

Manual edits trigger an import even with the app closed. Polling also handles missed notifications, formula recalculations and programmatic edits while a dashboard is visible. Manually refresh if needed.

For a private sheet, set `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_PRIVATE_KEY` in `.env.local` and share the sheet with that email.

## Run

```
npm install
npm run dev
```

Open http://localhost:3000.

For production:

```
npm run build
npm start
```

## Test

```
npm test
```
