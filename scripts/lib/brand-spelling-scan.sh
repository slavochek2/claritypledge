#!/usr/bin/env bash
# brand-spelling-scan.sh — P1944: warn-only matcher for the brand's spelling in new lines.
#
# The rule (docs/decisions.md 2026-12-27, P1944): ClarityPledge, one word, is the product; "the Clarity Pledge", two words,
# is the pledge a person signs.
#
# Usage:  brand_spelling_added_lines | brand_spelling_scan      (sourced; reads the index)
# Input:  one record per line, `path:lineno:text`
# Output: `path:lineno: two-word` or `path:lineno: one-word` for each record that looks wrong. Exit 0 always: advisory.
#
#   two-word  "Clarity Pledge" with none of the/your/their/our/his/her/a/this before it: probably the product.
#   one-word  "ClarityPledge" after a form of sign or take: probably the pledge.
#
# Known limits, accepted in the spec: "The Clarity Pledge is operated by" and "your Clarity Pledge profile" pass
# (a pattern cannot tell them from the pledge), a name broken across two lines passes, and "Clarity" alone is not looked for
# (family names such as Clarity Night use it).
# Perl, not grep: `git grep -E` and BSD grep have no \b here and answer "no match".

brand_spelling_scan() {
  perl -ne '
    chomp;
    next unless /^(.+?):(\d+):(.*)$/;
    my ($f, $n, $t) = ($1, $2, $3);
    $t =~ s/\\[nrt]/  /g;   # in source, a line break inside a text is the two characters \ and n
    my $two = 0;
    while ($t =~ /\bClarity Pledge\b/gi) {
      $two = 1 unless substr($t, 0, $-[0]) =~ /\b(?:the|your|their|our|his|her|a|this)\s+$/i;
    }
    print "$f:$n: two-word\n" if $two;
    print "$f:$n: one-word\n" if $t =~ /\b(?:sign(?:s|ed|ing)?|tak(?:e|es|ing|en)|took)\s+(?:the\s+)?ClarityPledge\b/i;
  '
}

# The files people read the name in. Tests and accepted history (existing migrations, docs) are left out.
brand_spelling_in_scope() {
  local f="$1"
  case "$f" in
    src/tests/*|*/__tests__/*|*.test.*|*.spec.*) return 1 ;;
    src/*|public/*|index.html|vite.config.ts|supabase/functions/*|api/*) return 0 ;;
    android/app/android/app/src/main/res/*|android/app/android/app/src/main/java/*) return 0 ;;
    android/app/capacitor.config.json|android/app/www/*) return 0 ;;
    docs/support-guide.md|content/voice.md) return 0 ;;
    supabase/migrations/*) [ -n "$(git diff --cached --name-only --no-renames --diff-filter=A -- "$f")" ] ;;
    *) return 1 ;;
  esac
}

# `path:lineno:text` for the lines ADDED in the index, in-scope files only.
brand_spelling_added_lines() {
  local f files=()
  while IFS= read -r -d '' f; do
    if brand_spelling_in_scope "$f"; then files+=("$f"); fi
  done < <(git diff --cached --name-only -z --no-renames --diff-filter=AM)
  [ "${#files[@]}" -gt 0 ] || return 0
  git -c core.quotePath=false diff --cached -U0 --no-renames --no-ext-diff --no-color --src-prefix=a/ --dst-prefix=b/ -- "${files[@]}" | LC_ALL=C awk '
    /^diff --git / { file = ""; inhunk = 0; next }
    !inhunk && /^\+\+\+ "?b\// { file = $0; sub(/^\+\+\+ "?b\//, "", file); sub(/"?\t?$/, "", file); next }
    /^@@ / { inhunk = 1; match($0, /\+[0-9]+/); n = substr($0, RSTART + 1, RLENGTH - 1) + 0; next }
    inhunk && /^\+/ { if (file != "") print file ":" n ":" substr($0, 2); n++ }
  '
}
