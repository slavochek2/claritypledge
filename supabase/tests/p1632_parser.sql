-- P1632 test: speaker-name parsing (spec section 4), ten multi-speaker texts incl. non-Latin names. Raises on a failure; NOTICE 'PASS' per text.
DO $t$
DECLARE
  c record; r jsonb; n int := 0;
  c_pat constant text := '^[[:space:]]*([^[:space:][:digit:][:punct:][:cntrl:]][^[:digit:][:cntrl:]:@!?,;()"/\\]{0,38}[^[:space:][:digit:][:cntrl:]:@!?,;()"/\\-])[[:space:]]*:([[:space:]].*)?$';
BEGIN
  FOR c IN SELECT * FROM (VALUES
    (1, E'Sam Lee: hi\nPat Kim: hello\nSam Lee: bye\nPat Kim: ok', 'Sam Lee', true, 'sam lee'),
    (2, E'Title line\n\nSam: one\nwrapped text\n\nPat: two\n\nSam: three\n\nPat: four', 'Sam Lee', true, 'sam'),
    (3, E'Sam Lee: a\nSam Jones: b\nSam Lee: c\nSam Jones: d', 'Sam Lee', true, 'sam lee'),
    (4, E'Sam: a\nSam Jones: b\nSam: c\nSam Jones: d', 'Sam Lee', true, NULL),
    (5, E'Speaker 1: a\nSpeaker 2: b\nSpeaker 1: c\nSpeaker 2: d', 'Sam Lee', false, NULL),
    (6, E'Sam: a\nPat: b\n\nstray line with no name\nSam: c\nPat: d', 'Sam', false, NULL),
    (7, E'Sam: a\nPat: b', 'Sam', false, NULL),
    (8, E'Иван Петров: привет\nМария Иванова: здравствуй\nИван Петров: пока\nМария Иванова: ок', 'Иван Петров', true, 'иван петров'),
    (9, E'李明: 你好\n王芳: 你好\n李明: 再见\n王芳: 好', '李明', true, '李明'),
    (10, E'Zoë: a\nMüller: b\nZoë: c\nMüller: d\n', 'Zoë Ng', true, 'zoë')
  ) v(i, txt, owner, want_clear, want_owner) LOOP
    r := public._clarify_parse_speakers(c.txt, c.owner);
    IF (r ->> 'clear')::boolean IS DISTINCT FROM c.want_clear OR (r ->> 'owner_label') IS DISTINCT FROM c.want_owner THEN
      RAISE EXCEPTION 'FAIL text %: got clear=% owner=% (want % %)', c.i, r ->> 'clear', r ->> 'owner_label', c.want_clear, c.want_owner;
    END IF;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'PASS % multi-speaker texts parse as specified', n;
  -- a wrapped line stays with its speaker; the title above the first name is ignored
  r := public._clarify_parse_speakers(E'Title\n\nSam: one\nwrapped\n\nPat: two\n\nSam: three\n\nPat: four', 'Sam');
  IF r #>> '{blocks,0,text}' <> 'one wrapped' THEN RAISE EXCEPTION 'FAIL wrapped line: %', r; END IF;
  RAISE NOTICE 'PASS wrapped line stays with its speaker';
  -- locale: the label pattern must match non-Latin names under the C collation too ([[:alpha:]] would not)
  IF NOT ('Иван Петров: привет' COLLATE "C" ~ c_pat) OR NOT ('李明: 你好' COLLATE "C" ~ c_pat) THEN RAISE EXCEPTION 'FAIL label pattern under C collation'; END IF;
  IF 'Speaker 1: a' COLLATE "C" ~ c_pat OR 'a@b.c: x' COLLATE "C" ~ c_pat THEN RAISE EXCEPTION 'FAIL label pattern matched a digit or @ label'; END IF;
  RAISE NOTICE 'PASS label pattern is locale independent (C collation)';
END
$t$;
