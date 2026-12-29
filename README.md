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

1. Share the sheet as "Anyone with the link" with viewer access.
2. In the app, click «ربط Google Sheets» and paste the link of the tab you want.
3. The first row should contain headers such as `التاريخ`, `الوصف`, `مدين`, `دائن`, and optionally `للعلم فقط`. A single `المبلغ` column with a `النوع` column also works.

The app checks the sheet every few seconds while it is open. A row described as `رصيد أول المدة` sets the opening balance.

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
