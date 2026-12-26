# CAIE Cracker

Duolingo-style practice for CAIE A Level **Physics (9702)**, **Chemistry (9701)** and **Mathematics (9709)**, built on a past-paper question bank in Supabase.

How updates reach staging and live: [hosting/GUIDE.md](hosting/GUIDE.md)

## Features
- Email sign-in (password or email link), with progress saved per learner.
- Bite-sized lessons (6 questions) by unit, topic and difficulty (Easy / Medium / Hard / Mixed).
- Full timed papers (1.25 minutes per mark), marked at the end.
- Multiple-choice and numeric answers marked automatically (with the mark-scheme tolerance); written answers self-marked by ticking mark-scheme points.
- Explanations and examiner's comments after each question.
- XP, daily goal, day streak, review of mistakes.
- Progress page with weak-spot analysis by topic, question type and difficulty, plus a 5-week activity grid.

## Stack
Preact + Vite, KaTeX (with mhchem), marked, DOMPurify, Supabase JS. Hosted on Cloudflare Pages; see hosting/GUIDE.md.

## Database (Supabase project `huhzbqlixhhvonslybpn`)
- Reads questions through signed-in-only functions: `app_questions`, `app_paper`, `app_asset`; counts and paper lists through `app_ready_counts` and `app_papers`.
- Progress tables `pp_profiles`, `pp_sessions`, `pp_attempts` (row-level security: each learner sees only their own rows).
- `pp_complete_session` saves a session, clamps marks to each part's real marks, and updates XP and streak.
- `pp_my_stats` returns the data behind the Progress page.

## Develop
```
npm install
npm run dev
```
