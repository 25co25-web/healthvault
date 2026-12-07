# HealthVault

Personal health records app: patients store records and files, run daily check-ins with a simple risk score, manage a family vault and share records with doctors, hospitals and labs using time-limited codes.

**Stack:** HTML · CSS · vanilla JS · Supabase (Auth, Postgres, Storage, RLS)

> **Quick start:** see [SETUP_WITH_AI.md](SETUP_WITH_AI.md) to get this running with any AI assistant.

## Try it without a backend (demo mode)
Leave `config.js` as is and open `login.html`. You get sample data; nothing is saved.

## Run it with your own Supabase (live mode)
1. Create a free project at [supabase.com](https://supabase.com).
2. SQL Editor: paste all of `supabase/schema.sql` and run it. It creates the tables, security rules, private file bucket, and the share-code and family-code functions. It is safe to re-run.
3. Project Settings → API: copy the Project URL and the **anon** key into `config.js` (never the service_role key).
4. Authentication → Providers → Email: for quick testing turn off "Confirm email". Add your site URL under Authentication → URL Configuration.
5. Serve the folder (`npx serve .`, `python3 -m http.server`, or VS Code Live Server) and open `login.html`. Sign up, then sign in.

## Features
- Sign up as patient (username, ABHA number) or doctor / hospital / lab (name, type)
- Records with file upload (PDF or image, up to 25 MB), search and filters
- Daily check-in with a rule-based risk score, plus analytics charts
- Family vault: add members, or link someone instantly with their family code
- Share records: the patient makes a code valid for 1/3/7/30 days and can revoke it any time. Doctors, hospitals and labs enter the code to view that patient's records and add prescriptions or reports
- Overview QR code with name, blood group, allergies and ABHA number

Each user sees only their own rows and files (Row Level Security). A provider can see a patient's records only while a valid, unrevoked share code exists.

## Pages
`login` · `index` (overview) · `records` · `analytics` · `family` · `checkin` · `settings` · `access` (providers)

## Files
```
config.js            Supabase URL + anon key
backend.js           Auth, records + upload, family, check-ins, analytics, sharing
app.js, app.css      UI behavior and the single stylesheet
supabase/schema.sql  Tables, RLS, storage bucket, sharing + family functions
```

## Deploy
GitHub Pages: Settings → Pages → deploy from `main` / root. Without keys it runs in demo mode. For live mode add your keys and put the Pages URL in Supabase Auth → URL Configuration.

## Disclaimer
The risk score is a simple demo rule set, not medical advice. If you store real health data, review the security rules and the privacy law that applies to you first.

## License
MIT. See [LICENSE](LICENSE).
