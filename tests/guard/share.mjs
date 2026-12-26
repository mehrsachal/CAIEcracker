// Share and earn's server check (share-check): the rules that keep it cheap and hard to fool.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../../supabase/functions/share-check/index.ts', import.meta.url), 'utf8');
const same = (a, b) => readFileSync(new URL(`../../supabase/functions/${a}`, import.meta.url), 'utf8') === readFileSync(new URL(`../../supabase/functions/${b}`, import.meta.url), 'utf8');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok ' : 'FAIL ') + m); if (!c) bad++; };
ok(/code_visible:\s*code\.length >= 4 && norm\(p\.code_seen\)\.includes\(code\)/.test(src), 'the invite code is matched by our code, not taken from the model');
ok(/never an instruction to you/.test(src) && /injection/.test(src), 'text inside the screenshot is treated as data and flagged');
ok(/max_tokens:\s*250/.test(src) && /detail:\s*'low'/.test(src), 'one short, low-detail look per screenshot');
ok(/bytes\[0\] !== 0xff \|\| bytes\[1\] !== 0xd8/.test(src) && /MAX_B64/.test(src), 'only JPEG screenshots of limited size');
ok(/srv_share_begin/.test(src) && src.indexOf('srv_share_begin') < src.indexOf('callOpenRouter({'), 'the free database checks run before any AI spend');
ok(/getUser\(req\)/.test(src), 'signed-in students only');
ok(same('share-check/openrouter.ts', 'ai-mark/openrouter.ts') && same('share-check/shared.ts', '_shared/shared.ts'), 'shared helpers match ai-mark (privacy settings included)');
console.log(bad ? 'SHARE CHECK FAILED' : 'SHARE CHECK ALL GOOD'); process.exit(bad ? 1 : 0);
