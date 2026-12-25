# App shell: how to plug in (for the social, arena, engine, schools and quiz helpers)

The shell owns the frame (ribbon, four tabs, desktop sidebar), routing, Home, Practice, design tokens and
the small components in `src/kit.jsx`. Your screens plug in through **`src/shell/slots.jsx`**: change the one
line for your slot to point at your own file. Until you do, a placeholder shows, so no tab is ever blank.

## Routes (hash)
| Route | Shows |
|---|---|
| `#/home` | Home (eager, paints from the boot cache) |
| `#/practice`, `#/practice/papers`, `#/practice/drills` | Practice and its segment |
| `#/friends[/anything]` | `FriendsScreen` slot, `subpage` = the rest of the path |
| `#/me[/anything]` | `MeScreen` slot, `subpage` = the rest (`me/badges/<id>` is linked from Home's badge tile, `me/settings` is free for you) |
| `#/me/progress` | the old Progress screen (shell renders it; take it over in Me if you like) |
| `#/arena[/anything]` | `ArenaScreen` slot (full screen inside the frame; realtime only here) |
| `#/store`, `#/admin`, `#/terms` `#/privacy` `#/refunds` `#/contact` | as before |
| old `#/learn` `#/papers` `#/progress` `#/profile` | redirect to `practice`, `practice/papers`, `me/progress`, `me` |

Navigate with the `go('friends/duels')` prop (no leading `#/`).

## Tab slots: `FriendsScreen`, `MeScreen`, `ArenaScreen`
```js
// src/shell/slots.jsx
export const FriendsScreen = lazyScreen(() => import('../screens/Friends.jsx'), 'Friends', 'list');
export const MeScreen      = lazyScreen(() => import('../screens/Me.jsx'), 'Me', 'list');
export const ArenaScreen   = lazyScreen(() => import('../screens/Arena.jsx'), 'Arena', 'list');
```
The third argument is the skeleton shape shown while your chunk loads: `'list'`, `'grid'` or `'home'`.
A chunk that fails to load shows "This page could not load" with Try again; you don't need your own.

Props every tab slot receives:
| Prop | What |
|---|---|
| `user` | Supabase user (`id`, `email`) |
| `me` | `app_me` result: `credits`, `is_admin`, `settings`, `profile` |
| `profile`, `setProfile` | the student's `pp_profiles` row and its setter (call after you save) |
| `stats` | `pp_my_stats(null)` result (`by_topic`, `by_subject`, `daily`, `recent`) |
| `topics`, `ready` | syllabus topics and ready-question counts (as `Learn.jsx` uses them) |
| `subject`, `setSubject` | the selected subject code |
| `go(route)` | navigate |
| `onStart(cfg)` | start a question set (see cfg below); resolves to `null` or the error |
| `refreshMe()` | reload credits and profile |
| `subpage` | the rest of the route after the tab name |

Rules that still apply: your screen file is lazy (keep it out of `main.jsx`), no realtime outside the arena,
bots labelled "Practice bot" everywhere a student sees them, nothing loads on Home's behalf.

## Home slots (engine helper)
- `HOME_DATA`: `null` or `(ctx) => Promise<home_v1>`; `ctx = { user, profile, subject }`. Called once on idle
  after Home has painted and again after each finished set; cached per student in `localStorage`
  (`cc.home.v1.<uid>`), shown first on the next launch. Home never waits for it.
- `home_v1` fields Home reads (all optional; missing ones fall back to what the boot data already has):
  `today_minutes`, `goal_minutes`, `set_preview { minutes, subjects: [code], review_share }`,
  `crash_mode`, `crash_label`, `nudge { id, kind, text, action, route, tone }` (`route: 'start'` starts a 5 min set,
  any other value is passed to `go`; dismissing rests that `kind` for 7 days on the device),
  `focus_next [{ topic_id, unit_id, subject_code, title, marks_left, open_mistakes, freq_label }]` (≤ 3),
  `answers_total` (Focus next shows from 20), `countdown` (`{ date, subject, paper, days }` or the engine's
  `pp__countdown` object with `status: 'ok'`), `next_badge { id, name, progress, target, unit }`,
  `radar` (one line, exam season), `progress_days [{ day, minutes }]` (desktop 5-week grid).
- `TODAY_SET`: `null` or `(home, { kind, subject, profile }) => cfg` (may be async). `kind` is `today`,
  `short` (comeback, 5 min) or `more` (after the goal). Return a cfg for `onStart`.
- `StudyPlanBody`: the study plan sheet body, opened from the countdown tile. Props `{ home, go, onStart, onClose }`.

## Practice slots
- `PRACTICE_DATA` (engine): `null` or `(subject, ctx) => Promise<practice_v1>`, called after Practice paints,
  cached per subject (`cc.practice.v1.<code>`). Fields: `predicted { grade, papers, next_threshold }`,
  `coverage { earned, partial, missed, untouched }`, `units [{ id, code, name, level ('AS'|'A2'|null),
  points [{ id, code, name, state ('earned'|'partial'|'missed'|'untouched'), mastered, changed, accuracy,
  attempts, open_mistakes, last_label, freq_label, kind ('point'|'unit') }] }]`, `due_count`.
  Without it the grid is worked out on the device from `topics` and `stats` (`practiceFromStats`).
- `DRILLS` (schools helper): `null` hides the Drills segment. Otherwise
  `{ has: (subject) => boolean, View: lazyScreen(() => import('../screens/Drills.jsx'), 'Drills', 'grid') }`;
  `View` gets `{ subject, go, onStartDrill }` (`onStartDrill` is `onStart`).
- Paper access: Practice hides the Papers segment when `me.papers_access === false` (no padlocks anywhere).
  If you add that field to `app_me`, it switches with Admin's papers_open and scan grants.

## Starting a set: `onStart(cfg)`
`{ mode: 'lesson'|'review'|'weak'|'paper', subject, unitId?, topicId?, dmin?, dmax?, limit?, qmode: 'new'|'mistakes',
components?, kind?, title, instant?, ai?, daily? }`. It calls `app_questions` and opens the quiz player.
It resolves to `null` on success or the error (with `daily: true` the shell doesn't show its own error banner).

## Events
`import { track } from '../shell/events.js'` then `track('name', data)`. Events queue on the device and leave
at most once every 30 s or when the page is hidden, through one sink: the engine registers it with
`setEventSink(async (batch) => ...)` where `batch = [{ name, at, data }]`. Until then nothing is sent.
Home and Practice already track the events listed in specs 01 and 02.

## Components (`src/kit.jsx`; `ui.jsx` re-exports them)
`Btn` (`kind`: primary, secondary, quiet, icon; `loading`), `Ring` (`num` + `label` in words, or children with
`label` for screen readers), `Sheet` (bottom sheet, centred dialog on desktop, phone back button closes it),
`Nib` (`mood`: happy, thinking, keepgoing, celebrate, focused, sleepy; inline sprite), `Skeleton`, `ListRow`,
`NudgeCard`, `SubjectTile` (two-letter mark), `Toggle`, `ErrorBox` (`still` = what still works).
Line icons: `import { Icon } from '../icons.jsx'`, `<Icon name="flame" />`. No emoji as icons.
Tokens are CSS variables in `src/shell.css` (`--brand`, `--ink`, `--pencil`, `--surface`, `--earned`, ...);
older names (`--green`, `--blue`, `--card`) map onto them.

## Resume
`loadResume` / `clearResume` moved to `src/resume.js` (Player.jsx re-exports them), so Home can show
"Continue" without loading the player's code.
