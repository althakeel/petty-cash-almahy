# بيتي كاش د. الماحي

Arabic petty cash ledger built with Next.js and Supabase.

## Connect Supabase

1. Copy `.env.example` to `.env.local`.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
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
