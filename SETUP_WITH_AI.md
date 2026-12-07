# Set this project up with any AI (ChatGPT, Claude, Gemini, Cursor...)

1. Upload this whole project (zip or folder) to your AI tool.
2. Paste the prompt below.
3. Follow the steps it gives you. You only need a free [Supabase](https://supabase.com) project.

## Prompt to paste

> This is a Supabase-backed web app. Help me get it running with MY OWN Supabase project.
> 1. Read the README and `supabase/schema.sql`.
> 2. Tell me exactly what to click in the Supabase dashboard and to run all of `supabase/schema.sql` in the SQL Editor.
> 3. Tell me to turn OFF "Confirm email" in Authentication -> Providers -> Email while testing.
> 4. Show me where to paste my Project URL and anon key in `config.js` (never the service-role key).
> 5. Tell me how to run it locally (`python3 -m http.server`, then open http://localhost:8000/login.html).
> 6. Tell me how to test the main flow: sign up a patient, upload a record, create a share code, then sign up a doctor and open that code.
> If something fails, ask me for the exact error message and help me fix it.

## Quick manual setup
1. Create a Supabase project.
2. SQL Editor: run `supabase/schema.sql`.
3. Put your Project URL + anon key in `config.js`.
4. Turn off "Confirm email" for testing.
5. Run it: `python3 -m http.server`, open http://localhost:8000/login.html.

No keys? It still runs in demo mode with sample data.
