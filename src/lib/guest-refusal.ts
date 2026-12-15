/**
 * @file guest-refusal.ts
 * @description P1809 D4: a guest who presses something that leads outside their meeting sees "Sign up to continue". The server is
 * the boundary and marks every such refusal with the hint `p1809_guest`; this reads the mark off the answer, so no button needs
 * to know about guests. A Mirror answer is refused by its edge function instead, with `guest_not_allowed`. Only what a person does by pressing counts: a direct write to a table, or one of the calls below. A
 * background read that is refused stays silent.
 */
export const GUEST_REFUSED_EVENT = 'cp:guest-refused';
const HINT = 'p1809_guest';

const PRESSED_CALLS = new Set([
  'search_profiles', 'start_dm', 'block_user', 'submit_report', 'circle_create', 'circle_create_group', 'circle_add_person',
  'circle_add_people', 'circle_new_link', 'circle_rename', 'point_chat_add_story', 'canvas_set_position', 'canvas_remove_position',
  'canvas_draft_open', 'share_canvas',
]);

/** Edge functions a person's own press reaches. The others a guest may be refused by run in the background. */
const PRESSED_FUNCTIONS = new Set(['mirror-reply']);
const FUNCTION_REFUSAL = 'guest_not_allowed';

/** Tables the app writes by itself during a guest's call: the training record of their recording, saved when they leave. */
const BACKGROUND_TABLES = new Set(['ml_training_sessions']);

function isPress(url: string, method: string): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  const path = new URL(url, window.location.origin).pathname;
  const fn = /\/functions\/v1\/([^/]+)$/.exec(path);
  if (fn) return PRESSED_FUNCTIONS.has(fn[1] ?? '');
  const rpc = /\/rest\/v1\/rpc\/([^/]+)$/.exec(path);
  if (rpc) return PRESSED_CALLS.has(rpc[1] ?? '');
  const table = /\/rest\/v1\/([^/]+)/.exec(path)?.[1];
  return table !== undefined && !BACKGROUND_TABLES.has(table);
}

export function withGuestRefusal(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await baseFetch(input, init);
    if (res.status !== 403 || typeof window === 'undefined') return res;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (!isPress(url, method)) return res;
    void res.clone().text().then((body) => {
      if (body.includes(HINT) || body.includes(FUNCTION_REFUSAL)) window.dispatchEvent(new Event(GUEST_REFUSED_EVENT));
    }).catch(() => undefined);
    return res;
  };
}
