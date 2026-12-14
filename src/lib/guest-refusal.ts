/**
 * @file guest-refusal.ts
 * @description P1809 D4: a guest who presses something that leads outside their meeting sees "Sign up to continue". The server is
 * the boundary and marks every such refusal with the hint `p1809_guest`; this reads the mark off the answer, so no button needs
 * to know about guests. Only what a person does by pressing counts: a direct write to a table, or one of the calls below. A
 * background read that is refused stays silent.
 */
export const GUEST_REFUSED_EVENT = 'cp:guest-refused';
const HINT = 'p1809_guest';

const PRESSED_CALLS = new Set([
  'search_profiles', 'start_dm', 'block_user', 'submit_report', 'circle_create', 'circle_create_group', 'circle_add_person',
  'circle_add_people', 'circle_new_link', 'circle_rename', 'point_chat_add_story', 'canvas_set_position', 'canvas_remove_position',
  'canvas_draft_open', 'share_canvas',
]);

function isPress(url: string, method: string): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  const path = new URL(url, window.location.origin).pathname;
  const rpc = /\/rest\/v1\/rpc\/([^/]+)$/.exec(path);
  return rpc ? PRESSED_CALLS.has(rpc[1] ?? '') : path.includes('/rest/v1/');
}

export function withGuestRefusal(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await baseFetch(input, init);
    if (res.status !== 403 || typeof window === 'undefined') return res;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (!isPress(url, method)) return res;
    void res.clone().text().then((body) => {
      if (body.includes(HINT)) window.dispatchEvent(new Event(GUEST_REFUSED_EVENT));
    }).catch(() => undefined);
    return res;
  };
}
