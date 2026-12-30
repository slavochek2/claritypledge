#!/usr/bin/env python3
"""Where the seconds of a commit went: reads cp-step-times.log (INBOX-712).

Usage: python3 scripts/step-times.py [days] [log file]     (default: 7 days, this repo's log)
Prints finished and stopped commit-check runs, then the steps by total time, then main-lock waits.
Written by scripts/lib/step-times.sh; a step under a second is not in the log.
"""
import os
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone


def pct(values, q):
    values = sorted(values)
    return values[min(len(values) - 1, int(q * len(values)))]


def main():
    days = float(sys.argv[1]) if len(sys.argv) > 1 else 7
    if len(sys.argv) > 2:
        log = sys.argv[2]
    else:
        common = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        log = os.path.join(common, "cp-step-times.log")
    if not os.path.exists(log):
        sys.exit(f"no step times yet: {log} does not exist")
    since = datetime.now(timezone.utc) - timedelta(days=days)
    steps, runs, totals, waits, loads, bad = defaultdict(list), set(), {}, [], [], 0
    for path in (log + ".old", log):
        if not os.path.exists(path):
            continue
        with open(path, errors="replace") as fh:
            for line in fh:
                try:
                    ts, kind, run, load, checkout, secs, label = line.rstrip("\n").split("\t")
                    when = datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                    secs = int(secs)
                    load = None if load == "-" else float(load)
                except ValueError:
                    bad += 1
                    continue
                if when < since:
                    continue
                if kind == "main-lock":
                    waits.append((secs, label))
                    continue
                key = (checkout, run)
                runs.add(key)
                if label == "TOTAL":
                    totals[key] = secs
                    if load is not None:
                        loads.append(load)
                else:
                    steps[label].append(secs)
    print(f"last {days:g} days, {log}")
    done = list(totals.values())
    if done:
        print(f"commit checks: {len(done)} finished, median {pct(done, .5)} s, one in ten over {pct(done, .9)} s, "
              f"{sum(done) / 3600:.1f} h in all; {len(runs) - len(totals)} stopped before the end")
    else:
        print(f"commit checks: 0 finished, {len(runs)} stopped before the end")
    if loads:
        print(f"load average at the start: median {pct(loads, .5):.0f}, one in ten over {pct(loads, .9):.0f}")
    if steps:
        print(f"{'total s':>8} {'runs':>5} {'median':>7} {'p90':>5}  step")
        for label, v in sorted(steps.items(), key=lambda kv: -sum(kv[1]))[:15]:
            print(f"{sum(v):>8} {len(v):>5} {pct(v, .5):>7} {pct(v, .9):>5}  {label}")
    if waits:
        got = [s for s, l in waits if not l.startswith("gave up")]
        print(f"main lock: {len(waits)} waits of a second or more, {sum(s for s, _ in waits)} s in all, "
              f"longest {max(s for s, _ in waits)} s, {len(waits) - len(got)} gave up")
    if bad:
        print(f"{bad} line(s) could not be read")


if __name__ == "__main__":
    main()
