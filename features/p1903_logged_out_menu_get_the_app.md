---
status: in-progress
type: bug
rank: 443
severity: medium
workstream: product
date_reported: '2026-12-23'
created_date: '2026-12-23'
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [app, navigation, install]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
related: [p1901]
---

# P1903: The public menu has no "Get the app"

## Summary

The logged-out menu has no way to the app page. P1901 added "Get the app" only to the signed-in account block.

> Founder, 2026-12-23: *"get the app doenst dhow on moible in the menue?"*, with a screenshot of the logged-out menu
> on `/feed` at 370px.

## Root Cause

`src/app/components/layout/navigation-menu-items.tsx` draws the row only inside the account block. The signed-out
block does not have it, and neither does a signed-in member's menu on the public website (`omitAccountGroup`).

## Reproduction Steps

1. Open claritypledge.com/feed logged out, phone width.
2. Open the menu.
3. No "Get the app" between "About" and "Create Account", or anywhere else.

**Reproduction rate:** 100%

## Expected Behavior

Every public menu (phone and computer) has "Get the app", opening `/app`, under the same rule as the account menu:
not inside the Android app, not in the home-screen web app, not right after a web install.

## Actual Behavior

No row. A visitor without an account cannot find the app from the menu.

## Affected Files

- `src/app/components/layout/navigation-menu-items.tsx`: both variants of the public menu

## Severity

**Medium**: the app page works by address; only the way to it is missing.

## Fix Approach

Render the existing row in the public menu when the account block is not drawn.

Not in scope: showing the row in the home-screen web app (a separate founder call).

## Resolution

The public menus draw the existing row whenever no account block is drawn. Canary: `src/tests/p1903-public-menu-get-app.test.tsx`
(4 of 10 failed before the fix, 10 pass after). Reported to analytics as `pwa_install_prompted`, `source: public_menu`.

## Acceptance Criteria

- [ ] Logged out, phone menu: "Get the app" is there and opens `/app`
- [ ] Logged out, computer menu: the same
- [ ] A signed-in member's menu on the public website has it exactly once
- [ ] The signed-in account menus still show it exactly once
- [ ] Inside the Android app and in the home-screen web app there is no row
