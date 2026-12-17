// P1873: an invented view in the contract's shape (src/lib/replies.ts). No real person.
const lead = (id, first, status, type, extra = {}) => ({
  id, campaign: 'test-campaign', first, name: `${first} Example`, headline: 'Head of Things at Example Co',
  position: 'Head of Things', company: 'Example Co', about: 'Invented person for tests.', mutual: 3,
  profile_url: `https://www.linkedin.com/in/${first.toLowerCase()}-example/`, chat_url: null,
  msg: 1, text: `Hello from ${first}`, at: '2026-12-01T09:00:00.000Z', status, type, draft: null,
  thread: [
    { author: 'me', at: '2026-11-30T09:00:00.000Z', text: 'Invitation text', step: 1 },
    { author: 'them', at: '2026-12-01T09:00:00.000Z', text: `Hello from ${first}`, step: null },
  ],
  assistant: [], send_state: null, ...extra,
})

export function fakeView(canSend = false, n = 4, long = false) {
  const names = ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal']
  const statuses = ['answer', 'answered', 'meeting', 'closed']
  const leads = Array.from({ length: n }, (_, i) =>
    lead(String(1000 + i), names[i % names.length] + (i >= names.length ? i : ''), statuses[i % 4], i % 2 ? 'neutral' : 'positive', long && i === 0 ? { thread: longThread() } : {}))
  return {
    ok: true, version: 1, capabilities: { send: canSend },
    campaigns: [{
      campaign: 'test-campaign', leads, people_messaged: 40, checked: '2026-12-01T10:00:00.000Z', stale: false, failure: null,
      unchecked: 0, read_at: '2026-12-01T10:00:00.000Z',
      meta: { title: 'Test campaign', short: 'Test', status: 'running', target_list_url: 'https://docs.google.com/spreadsheets/d/x/edit', copy_doc_url: null, people_total: '120' },
      numbers: { written_to: 40, replied: n, positive: 2, meetings: 1, messages: [{ step: 1, sent: 40, replied: n, positive: 2 }] },
    }],
  }
}

// A long invented thread, for the "Send stays on screen" layout check.
function longThread() {
  return Array.from({ length: 30 }, (_, i) => ({
    author: i % 2 ? 'them' : 'me', at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00.000Z`,
    text: `Invented message ${i + 1}. `.repeat(1 + (i % 5)), step: i === 0 ? 1 : null,
  }))
}
