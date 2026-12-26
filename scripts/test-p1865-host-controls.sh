#!/bin/bash
# scripts/test-p1865-host-controls.sh — P1865: the host's mute, mute all, remove and let back in, on the server.
#   - each action is refused for a member who is not the host, a person outside the chat, a guest, and a host whose
#     role passed to somebody else; a refused request starts no call and records no join
#   - a removed person is refused entry (42501, hint p1865_removed), and the one-minute check removes them while connected
#   - a removed person is out of the call's recording, even with a fresh pass
#   - Let back in lets them in again; the next call in the same chat starts clean; an action for an ended call does nothing
#   - removing somebody from an event call leaves event_rsvps and event_removals unchanged
#   - removing a guest takes them out of the meeting (no removal row)
#   - the browser reads: only the host sees the removed list; the removed person learns it was the host
# Runs on the active TEST server inside ONE transaction that always ends in ROLLBACK. Exit 0 = pass.
# Output contract: status lines use colons only, never the redirect characters (shell-safety rule).
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
OUT=$("$ROOT/scripts/selfhosted/run-test-sql.sh" < "${P1865_SQL:-$ROOT/scripts/test-p1865-host-controls.sql}")
python3 - "$OUT" <<'PY'
import json, sys
raw = sys.argv[1]
try:
    rows = json.loads(raw)
    res = rows[0]['json_object_agg']
except Exception:
    print('FAIL: no result:', raw[:600]); sys.exit(1)
refused_all = lambda who: ' '.join(f'{who}:{a}:42501' for a in ['mute', 'mute_all', 'remove', 'let_in'])
want = {
    'people_found': '6',
    'host_of_call': 'true',
    # 1. not the host: every action refused, nothing written, no call, no join
    'refused_non_hosts': ' '.join([refused_all('member'), refused_all('outsider'), refused_all('guest')]),
    'refused_no_removal_rows': '0',
    'refused_starts_no_call': 'true',
    'refused_records_no_join': 'true',
    # control: the host passes; removing oneself is a malformed request
    # P1908: these also name the call's open breakout rooms.
    'host_mute': '{"ok": true, "rooms": []}',
    'host_mute_all': '{"ok": true, "rooms": []}',
    'host_remove_self': '22023',
    # 2. removal of a member; Remove takes only someone in the call (H2 is a member who is not)
    'remove_not_in_call': '22023',
    'not_in_call_no_row': '0',
    'reconnect_not_in_people': 'true',
    'reconnect_remove': 'true',
    'reconnect_let_in': 'true',
    'remove_a': '{"ok": true, "guest": false, "rooms": []}',
    'removal_row': '1',
    'a_still_member': 'true',
    'removed_entry_sqlstate': '42501:p1865_removed',
    'removed_still_offered': 'true',
    'removed_entry_no_pass': '0',
    'sweep_removes': '["sid-a"]',
    'removed_recording_call': 'none',
    'member_recording_call': 'true',
    # 3. browser reads
    'view_host_is_host': 'true',
    'view_host_removed_ids': 'true',
    'view_member': '{"is_host": false, "removed": []}',
    'removed_me_b': 'false',
    'removed_me_a': 'true',
    'browser_reads_table': '42501',
    'browser_calls_act': '42501',
    # 4. let back in
    'let_in_a': '{"ok": true}',
    'let_in_row_gone': '0',
    'let_in_recording_call': 'true',
    'let_in_entry_ok': 'true',
    # 5. guest
    'remove_guest': 'true',
    'guest_out_of_meeting': 'true',
    'guest_removed_at_set': 'true',
    'guest_no_removal_row': '0',
    # 6. the host's role passed on
    'remove_b_by_h': 'true',
    'refused_former_host': 'mute:42501 mute_all:42501 remove:42501 let_in:42501',
    'former_host_left_b_removed': '1',
    'new_host_of_call': 'true',
    'remove_a_again_by_h': 'true',
    'new_host_removal_row_kept': '1',
    'removed_new_host_joins': 'no_error',
    'b_still_refused': '42501:p1865_removed',
    'new_host_removed_me': 'false',
    'new_host_view_ids': 'true',
    # 7. an ended call
    'ended_call_action': '42501',
    'ended_call_no_new_row': '0',
    'next_call_entry_ok': 'true',
    # 8. event call
    'event_fixture_rows': '1',
    'event_host_of_call': 'true',
    'event_remove': 'false',
    'event_rsvps_unchanged': 'true',
    'event_removals_unchanged': 'true',
    'event_removed_entry_sqlstate': '42501:p1865_removed',
    'event_guest_act': '42501',
    # 9. one-on-one
    'dm_has_no_host': 'true',
}
bad = {k: (res.get(k), v) for k, v in want.items() if res.get(k) != v}
if bad:
    print('FAIL:', json.dumps(bad)); sys.exit(1)
print('PASS: only the host acts; a removed person is refused as removed and swept; let back in works; event registration and guest rules hold')
PY
