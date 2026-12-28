# P1944 Phase 1 inventory: ClarityPledge

Status: **approved by the founder on 2026-12-27** (list written the same day, base `222dd476d`).

Rule: **ClarityPledge** is the product. **the Clarity Pledge** is the pledge a person signs.
Line numbers are at the base commit. Every two-word occurrence outside test files, in the folders the spec names plus `api/`, is in exactly one group below. Wording pinned in test files changes with the text it pins.

## Questions for the founder

| # | Where | Now | Recommended |
|---|---|---|---|
| Q1 | src/app/pages/about-page.tsx:29, page heading | `About the Clarity Pledge` | `About ClarityPledge`. The page is about the project; its story paragraph (line 58) is about the pledge and stays |
| Q2 | android/app/android/app/src/main/res/values/strings.xml:21, notification during a call | `Clarity call in progress` | `ClarityPledge call in progress`. It names the app, like "Open ClarityPledge to answer" |
| Q3 | src/app/components/letters/letter-live-banner.tsx:28 | `<name> is inviting you to Clarity` | `<name> is inviting you to ClarityPledge` |
| Q4 | src/app/prototypes/events/components/EventsList.tsx:557 | `Sign up to create and host your own Clarity events.` | Keep: a family name, like Clarity Night |
| Q5 | src/app/pages/profile-page-v2.tsx:1359, title of a shared profile | `<name>'s Clarity Profile` | `<name>'s ClarityPledge profile` |
| Q6 | public/banners/hospitals-og.png, the picture shown when /hospitals is shared | `Clarity Pledge for Hospitals`, drawn into the picture | Redraw it with `ClarityPledge for Hospitals` |

## 1. Website and app pages

| Where | Now | Proposed |
|---|---|---|
| index.html:109 | `<title>Clarity Pledge: Verify understanding before you agree or disagree</title>` | `<title>ClarityPledge: Verify understanding before you agree or disagree</title>` |
| index.html:110 | `<meta name="title" content="Clarity Pledge: Verify understanding before you agree or disagree" />` | `<meta name="title" content="ClarityPledge: Verify understanding before you agree or disagree" />` |
| index.html:113 | `<meta name="author" content="Clarity Pledge" />` | `<meta name="author" content="ClarityPledge" />` |
| index.html:139 | `"name": "Clarity Pledge",` | `"name": "ClarityPledge",` |
| index.html:151 | `"name": "Clarity Pledge",` | `"name": "ClarityPledge",` |
| public/robots.txt:1 | `# Clarity Pledge - robots.txt` | `# ClarityPledge - robots.txt` |
| src/app/components/calls/recording-copy.ts:72 | `uploadingBody: 'Keep this tab open. If you close it, the upload continues next time you open Clarity Pledge in this browser.',` | `uploadingBody: 'Keep this tab open. If you close it, the upload continues next time you open ClarityPledge in this browser.',` |
| src/app/components/canvas/canvas-page-data.ts:191 | `return '${ready.ownerName} · #${projectTag ?? ''}${label ? ' · ${label}' : ''} — Clarity Pledge';` | `return '${ready.ownerName} · #${projectTag ?? ''}${label ? ' · ${label}' : ''} — ClarityPledge';` |
| src/app/components/chat/contact-code-sheet.tsx:41 | `shareText: "Message me on Clarity Pledge",` | `shareText: "Message me on ClarityPledge",` |
| src/app/components/landing/founder-credibility.tsx:98 | `alt="Vyacheslav Ladischenski, founder of Clarity Pledge"` | `alt="Vyacheslav Ladischenski, founder of ClarityPledge"` |
| src/app/components/layout/clarity-footer.tsx:79 | `© {new Date().getFullYear()} The Clarity Pledge` | `© {new Date().getFullYear()} ClarityPledge` |
| src/app/components/layout/legal-footer.tsx:30 | `© 2026 The Clarity Pledge` | `© 2026 ClarityPledge` |
| src/app/components/pwa/install-nudge.tsx:37 | `<span className="truncate">Add Clarity Pledge to your home screen</span>` | `<span className="truncate">Add ClarityPledge to your home screen</span>` |
| src/app/components/seo-head.ts:85 | `export const INDEX_HTML_TITLE = "Clarity Pledge: Verify understanding before you agree or disagree";` | `export const INDEX_HTML_TITLE = "ClarityPledge: Verify understanding before you agree or disagree";` |
| src/app/components/seo-values.ts:45 | `export const DEFAULT_TITLE = "Clarity Pledge: Verify understanding before you agree or disagree";` | `export const DEFAULT_TITLE = "ClarityPledge: Verify understanding before you agree or disagree";` |
| src/app/components/seo-values.ts:54 | `name: "Clarity Pledge",` | `name: "ClarityPledge",` |
| src/app/components/seo-values.ts:106 | `name: "Clarity Pledge",` | `name: "ClarityPledge",` |
| src/app/components/seo-values.ts:124 | `: '${title} \| Clarity Pledge';` | `: '${title} \| ClarityPledge';` |
| src/app/components/seo-values.ts:141 | `p("og:site_name", "Clarity Pledge"),` | `p("og:site_name", "ClarityPledge"),` |
| src/app/components/settings/emails-section.tsx:198 | `hint="Articles from the Clarity Pledge blog."` | `hint="Articles from the ClarityPledge blog."` |
| src/app/content/change-managers-og.ts:9 | `"Clarity Pledge helps a team find out whether yes in the meeting meant the same thing to everyone, before the change quietly stalls.",` | `"ClarityPledge helps a team find out whether yes in the meeting meant the same thing to everyone, before the change quietly stalls.",` |
| src/app/content/hospitals-og.ts:7 | `title: "Clarity Pledge for Hospitals",` | `title: "ClarityPledge for Hospitals",` |
| src/app/pages/about-page.tsx:22 | `description="Learn about the mission behind Clarity Pledge: helping people communicate with precision and honesty."` | `description="Learn about the mission behind ClarityPledge: helping people communicate with precision and honesty."` |
| src/app/pages/accept-agreement-page.tsx:420 | `Return to Clarity Pledge` | `Return to ClarityPledge` |
| src/app/pages/app-page.tsx:21 | `title: 'Clarity Pledge',` | `title: 'ClarityPledge',` |
| src/app/pages/chat/AttachControl.tsx:123 | `<Group label="From Clarity Pledge">` | `<Group label="From ClarityPledge">` |
| src/app/pages/chiang-mai-page.tsx:69 | `aria-label="Clarity Pledge — home"` | `aria-label="ClarityPledge — home"` |
| src/app/pages/chiang-mai-page.tsx:96 | `title="Clarity Pledge Chiang Mai events calendar"` | `title="ClarityPledge Chiang Mai events calendar"` |
| src/app/pages/clarity-pledgers-page.tsx:96 | `description="Meet the professionals who have committed to clear, honest communication. Browse the Clarity Pledge community."` | `description="Meet the professionals who have committed to clear, honest communication. Browse the ClarityPledge community."` |
| src/app/pages/coach-partnership-page.tsx:129 | `title="Clarity Pledge for Coaches"` | `title="ClarityPledge for Coaches"` |
| src/app/pages/collaborate-page.tsx:89 | `formPayload.append("subject", "Clarity Pledge - Collaboration Interest");` | `formPayload.append("subject", "ClarityPledge - Collaboration Interest");` |
| src/app/pages/collaborate-page.tsx:90 | `formPayload.append("from_name", "Clarity Pledge - Collaborate Page");` | `formPayload.append("from_name", "ClarityPledge - Collaborate Page");` |
| src/app/pages/collaborate-page.tsx:125 | `description="Join the Clarity Pledge community. Host events, contribute code, share ideas, or help us build better communication tools."` | `description="Join the ClarityPledge community. Host events, contribute code, share ideas, or help us build better communication tools."` |
| src/app/pages/collaborate-page.tsx:135 | `Clarity Pledge is{" "}` | `ClarityPledge is{" "}` |
| src/app/pages/me-page.tsx:97 | `description="Verify your email to access your Clarity Pledge profile"` | `description="Verify your email to access your ClarityPledge profile"` |
| src/app/pages/offers-page.tsx:54 | `title="Clarity Champions Program — Clarity Pledge"` | `title="Clarity Champions Program — ClarityPledge"` |
| src/app/pages/org-page.tsx:358 | `<SEO title={org.name} description={org.blurb ?? 'The ${org.name} community on Clarity Pledge.'} url={'/groups/${org.slug}'} />` | `<SEO title={org.name} description={org.blurb ?? 'The ${org.name} community on ClarityPledge.'} url={'/groups/${org.slug}'} />` |
| src/app/pages/privacy-policy-page.tsx:31 | `description="Learn how Clarity Pledge protects your data. We explain what information we collect, how we use it, and your GDPR rights."` | `description="Learn how ClarityPledge protects your data. We explain what information we collect, how we use it, and your GDPR rights."` |
| src/app/pages/profile-page-v2.tsx:818 | `description="Verify your email to access your Clarity Pledge profile"` | `description="Verify your email to access your ClarityPledge profile"` |
| src/app/pages/profile-page-v2.tsx:900 | `description={'${profile.name}'s profile on Clarity Pledge${profile.role ? ' - ${profile.role}' : ''}'}` | `description={'${profile.name}'s profile on ClarityPledge${profile.role ? ' - ${profile.role}' : ''}'}` |
| src/app/pages/profile-page-v2.tsx:1360 | `description={'Check out ${profile.name}'s profile on Clarity Pledge'}` | `description={'Check out ${profile.name}'s profile on ClarityPledge'}` |
| src/app/pages/stake-page.tsx:429 | `<SEO title="Stake — Clarity Pledge" description="Take a position." />` | `<SEO title="Stake — ClarityPledge" description="Take a position." />` |
| src/app/pages/stake-page.tsx:456 | `{!embedded && <SEO title={'${tag} — Clarity Pledge'} description={'Take a position on ${tag}.'} />}` | `{!embedded && <SEO title={'${tag} — ClarityPledge'} description={'Take a position on ${tag}.'} />}` |
| src/app/pages/terms-of-service-page.tsx:21 | `description="Terms and conditions for using Clarity Pledge. Understand your rights and responsibilities when signing the pledge."` | `description="Terms and conditions for using ClarityPledge. Understand your rights and responsibilities when signing the pledge."` |
| src/app/prototypes/events/components/MeetingModeField.tsx:20 | `label: 'Online on Clarity Pledge',` | `label: 'Online on ClarityPledge',` |
| src/app/prototypes/events/components/MeetingModeField.tsx:21 | `help: 'Uses a built-in Clarity Pledge meeting room link, shown to registrants and in calendar invites.',` | `help: 'Uses a built-in ClarityPledge meeting room link, shown to registrants and in calendar invites.',` |
| src/app/prototypes/events/components/MeetingModeField.tsx:104 | `Your event gets its own Clarity Pledge meeting room link automatically. It is shown to registered attendees and included in calendar invites.` | `Your event gets its own ClarityPledge meeting room link automatically. It is shown to registered attendees and included in calendar invites.` |
| src/app/prototypes/events/prep/PreparePage.tsx:102 | `askerRole: 'Founder of Clarity Pledge',` | `askerRole: 'Founder of ClarityPledge',` |
| src/app/prototypes/events/prep/prep-content.tsx:110 | `…ho are part of the recorded conversation at the event. Clarity Pledge, as a research programme, reads the conversa…` | `…ho are part of the recorded conversation at the event. ClarityPledge, as a research programme, reads the conversa…` |
| src/auth/AppReturnPage.tsx:40 | `<a href={backToAppHref(window.location.href)}>Open Clarity Pledge</a>` | `<a href={backToAppHref(window.location.href)}>Open ClarityPledge</a>` |
| vite.config.ts:265 | `name: 'Clarity Pledge',` | `name: 'ClarityPledge',` |

## 2. Notifications and the call screen

| Where | Now | Proposed |
|---|---|---|
| public/push-sw.js:8 | `title: 'Clarity Pledge', body: 'Open Clarity to see what is new'` | `title: 'ClarityPledge', body: 'Open ClarityPledge to see what is new'` |
| src/app/components/pwa/store-app-calls-copy.ts:4 | `Get calls on this phone, even when Clarity is closed.` | `Get calls on this phone, even when ClarityPledge is closed.` |
| src/app/components/pwa/store-app-calls-copy.ts:8 | `Turn on notifications for Clarity.` | `Turn on notifications for ClarityPledge.` |
| src/app/components/pwa/store-app-calls-copy.ts:9 | `Allow Clarity to show calls on the lock screen.` | `Allow ClarityPledge to show calls on the lock screen.` |
| src/app/pages/chat/call/call-screen-copy.ts:16 | `Open Clarity to answer` | `Open ClarityPledge to answer` |
| src/app/pages/chat/call/call-screen-copy.ts:109 | `calls ring only while Clarity is open in a browser tab.` | `calls ring only while ClarityPledge is open in a browser tab.` |
| supabase/functions/call-push/web.ts:29 | `Open Clarity to answer` | `Open ClarityPledge to answer` |

## 3. Android

`strings.xml`, `appName` and the two Java texts reach phones only with the next app version. No version is built for this.

| Where | Now | Proposed |
|---|---|---|
| android/app/README.md:1 | `# Clarity Pledge Android app (P1738 Part A)` | `# ClarityPledge Android app (P1738 Part A)` |
| android/app/README.md:4 | `'com.claritypledge.app', name "Clarity Pledge", launcher label "Clarity".` | `'com.claritypledge.app', name "ClarityPledge", launcher label "Clarity".` |
| android/app/README.md:42 | `- Can't reach the site: a native "Can't reach Clarity Pledge" screen with Retry.` | `- Can't reach the site: a native "Can't reach ClarityPledge" screen with Retry.` |
| android/app/android/app/src/main/java/com/claritypledge/app/IncomingCallActivity.java:113 | `root.addView(text("Clarity Pledge", 14, Color.rgb(156, 163, 175)));` | `root.addView(text("ClarityPledge", 14, Color.rgb(156, 163, 175)));` |
| android/app/android/app/src/main/java/com/claritypledge/app/OngoingCallService.java:104 | `tm.registerPhoneAccount(PhoneAccount.builder(handle, "Clarity Pledge")` | `tm.registerPhoneAccount(PhoneAccount.builder(handle, "ClarityPledge")` |
| android/app/android/app/src/main/res/values/strings.xml:7 | `<string name="unreachable_title">Can\'t reach Clarity Pledge</string>` | `<string name="unreachable_title">Can\'t reach ClarityPledge</string>` |
| android/app/capacitor.config.json:3 | `"appName": "Clarity Pledge",` | `"appName": "ClarityPledge",` |
| android/app/www/index.html:1 | `<!doctype html><html><head><meta charset="utf-8"><title>Clarity Pledge</title></head>` | `<!doctype html><html><head><meta charset="utf-8"><title>ClarityPledge</title></head>` |
| android/app/www/index.html:2 | `<body><p>Clarity Pledge. The app loads the website; this page shows only if it cannot.</p></body></html>` | `<body><p>ClarityPledge. The app loads the website; this page shows only if it cannot.</p></body></html>` |

Stays "Clarity" (icon name): `app_name` and `title_activity_main` in `strings.xml`, `short_name` in `vite.config.ts`, `apple-mobile-web-app-title` in `index.html`.

## 4. Emails sent by server functions

`scripts/send-ops-email.mjs` is the sender name on the project's own alert mails.

| Where | Now | Proposed |
|---|---|---|
| scripts/send-ops-email.mjs:66 | `form.append('from', 'Clarity Pledge Ops <ops-alerts@${domain}>');` | `form.append('from', 'ClarityPledge Ops <ops-alerts@${domain}>');` |
| supabase/functions/_shared/email-helpers.ts:91 | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">Clarity Pledge</span>` | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">ClarityPledge</span>` |
| supabase/functions/_shared/email-helpers.ts:104 | `…footerNote ? '${escapeHtml(opts.footerNote)}<br>' : ''}Clarity Pledge · <a href="https://claritypledge.com" style=…` | `…footerNote ? '${escapeHtml(opts.footerNote)}<br>' : ''}ClarityPledge · <a href="https://claritypledge.com" style=…` |
| supabase/functions/_shared/email-helpers.ts:320 | `…n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarity Pledge';…` | `…n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarityPledge';…` |
| supabase/functions/_shared/email-helpers.ts:335 | `const text = '${hi}You're going to: ${event.title}\n\n${details}\n\nSee you there!\nClarity Pledge';` | `const text = '${hi}You're going to: ${event.title}\n\n${details}\n\nSee you there!\nClarityPledge';` |
| supabase/functions/_shared/email-helpers.ts:388 | `? '${hi}${event.title} is tomorrow. You're prepared ✓\n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarity Pledge'` | `? '${hi}${event.title} is tomorrow. You're prepared ✓\n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarityPledge'` |
| supabase/functions/_shared/email-helpers.ts:389 | `…n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarity Pledge';…` | `…n\n${onTimeLine(event)}\n${details}\n\nSee you there!\nClarityPledge';…` |
| supabase/functions/_shared/email-helpers.ts:404 | `const text = '${hi}Reminder: ${event.title} is tomorrow.\n\n${details}\n\nSee you there!\nClarity Pledge';` | `const text = '${hi}Reminder: ${event.title} is tomorrow.\n\n${details}\n\nSee you there!\nClarityPledge';` |
| supabase/functions/_shared/email-helpers.ts:436 | `return { subject, html, text: '${kicker}.\n\nJoin now: ${join}\n\nClarity Pledge' };` | `return { subject, html, text: '${kicker}.\n\nJoin now: ${join}\n\nClarityPledge' };` |
| supabase/functions/_shared/email-helpers.ts:457 | `const text = '${kicker}.\n\n${ask}\nI'm here: ${here}\n${benefit}\nNot yet: ${notYet}\n\n${event.location ?? ''}\n\nClarity Pledge';` | `const text = '${kicker}.\n\n${ask}\nI'm here: ${here}\n${benefit}\nNot yet: ${notYet}\n\n${event.location ?? ''}\n\nClarityPledge';` |
| supabase/functions/_shared/email-helpers.ts:475 | `const text = '${event.title} has been cancelled.\n\nWe're sorry for the inconvenience.\nClarity Pledge';` | `const text = '${event.title} has been cancelled.\n\nWe're sorry for the inconvenience.\nClarityPledge';` |
| supabase/functions/_shared/email-helpers.ts:494 | `…timezone)}\n${event.location ?? ''}\n\nSee you there!\nClarity Pledge';…` | `…timezone)}\n${event.location ?? ''}\n\nSee you there!\nClarityPledge';…` |
| supabase/functions/_shared/email-helpers.ts:512 | `const text = '${event.title} has been updated.\n\n${formatDate(event.datetime, event.timezone)}\n${event.location ?? ''}\n\nClarity Pledge';` | `const text = '${event.title} has been updated.\n\n${formatDate(event.datetime, event.timezone)}\n${event.location ?? ''}\n\nClarityPledge';` |
| supabase/functions/_shared/email-helpers.ts:541 | `const from = '${opts.fromName ?? 'Clarity Pledge Events'} <${opts.fromLocalPart ?? 'events'}@${domain}>';` | `const from = '${opts.fromName ?? 'ClarityPledge Events'} <${opts.fromLocalPart ?? 'events'}@${domain}>';` |
| supabase/functions/_shared/message-alert-email.ts:197 | `if (!sender) return 'New messages on Clarity Pledge';` | `if (!sender) return 'New messages on ClarityPledge';` |
| supabase/functions/_shared/message-alert-email.ts:227 | `text: "You're getting this because someone wrote to you on Clarity Pledge. You can stop these emails with the link below.",` | `text: "You're getting this because someone wrote to you on ClarityPledge. You can stop these emails with the link below.",` |
| supabase/functions/_shared/message-alert-email.ts:255 | `fromName: sender ? '"${sender.name} (Clarity Pledge)"' : 'Clarity Pledge',` | `fromName: sender ? '"${sender.name} (ClarityPledge)"' : 'ClarityPledge',` |
| supabase/functions/_shared/removal-email.ts:38 | `…stration, so you are no longer on the guest list.\n\n— Clarity Pledge';…` | `…stration, so you are no longer on the guest list.\n\n— ClarityPledge';…` |
| supabase/functions/_shared/signin-email-frame.ts:22 | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">Clarity Pledge</span>` | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">ClarityPledge</span>` |
| supabase/functions/_shared/signin-email-frame.ts:33 | `Clarity Pledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` | `ClarityPledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` |
| supabase/functions/_shared/templates/letter-response-signin.html:15 | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">Clarity Pledge</span>` | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">ClarityPledge</span>` |
| supabase/functions/_shared/templates/letter-response-signin.html:36 | `Clarity Pledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` | `ClarityPledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` |
| supabase/functions/create-and-open-letter/index.ts:37 | `your Clarity Pledge account. This link works on any device.` | `your ClarityPledge account. This link works on any device.` |
| supabase/functions/create-and-open-letter/index.ts:49 | `…n the letter from ${sender} and finish setting up your Clarity Pledge account:\n\n${email.link}\n\nThis link expir… / …'t ask to open a letter, you can ignore this email.\n\nClarity Pledge';…` | `…n the letter from ${sender} and finish setting up your ClarityPledge account:\n\n${email.link}\n\nThis link expir… / …'t ask to open a letter, you can ignore this email.\n\nClarityPledge';…` |
| supabase/functions/create-and-open-letter/index.ts:54 | `kind: 'letter_sign_in', fromName: 'Clarity Pledge', fromLocalPart: 'letters',` | `kind: 'letter_sign_in', fromName: 'ClarityPledge', fromLocalPart: 'letters',` |
| supabase/functions/create-and-sign/index.ts:45 | `…sk to sign an agreement, you can ignore this email.\n\nClarity Pledge';…` | `…sk to sign an agreement, you can ignore this email.\n\nClarityPledge';…` |
| supabase/functions/create-and-sign/index.ts:50 | `kind: 'agreement_sign_in', fromName: 'Clarity Pledge', fromLocalPart: 'agreements',` | `kind: 'agreement_sign_in', fromName: 'ClarityPledge', fromLocalPart: 'agreements',` |
| supabase/functions/meeting-invite/email.ts:22 | `… weren't expecting this, you can ignore this email.\n\nClarity Pledge';…` | `… weren't expecting this, you can ignore this email.\n\nClarityPledge';…` |
| supabase/functions/request-letter-response-signin/index.ts:102 | `Click the button below to save your responses and create your Clarity Pledge account.` | `Click the button below to save your responses and create your ClarityPledge account.` |
| supabase/functions/request-letter-response-signin/index.ts:115 | `…nk below to save your letter responses and create your Clarity Pledge account:\n\n${opts.actionLink}\n\nThis link … / … a letter response form, you can ignore this email.\n\nClarity Pledge';…` | `…nk below to save your letter responses and create your ClarityPledge account:\n\n${opts.actionLink}\n\nThis link … / … a letter response form, you can ignore this email.\n\nClarityPledge';…` |
| supabase/functions/request-letter-response-signin/index.ts:120 | `kind: 'letter_response_sign_in', fromName: 'Clarity Pledge', fromLocalPart: 'letters',` | `kind: 'letter_response_sign_in', fromName: 'ClarityPledge', fromLocalPart: 'letters',` |
| supabase/functions/send-agreement-emails/index.ts:55 | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">Clarity Pledge</span>` | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">ClarityPledge</span>` |
| supabase/functions/send-agreement-emails/index.ts:66 | `Clarity Pledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` | `ClarityPledge · <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` |
| supabase/functions/send-agreement-emails/index.ts:98 | `const AGREEMENT_FROM = { fromName: 'Clarity Pledge', fromLocalPart: 'agreements' } as const;` | `const AGREEMENT_FROM = { fromName: 'ClarityPledge', fromLocalPart: 'agreements' } as const;` |
| supabase/functions/send-agreement-emails/index.ts:206 | `This invitation expires in 7 days. If you're new to Clarity Pledge,` | `This invitation expires in 7 days. If you're new to ClarityPledge,` |
| supabase/functions/send-agreement-emails/index.ts:213 | `…end this invite. Remove it: privacy@claritypledge.com\nClarity Pledge';…` | `…end this invite. Remove it: privacy@claritypledge.com\nClarityPledge';…` |
| supabase/functions/send-agreement-emails/index.ts:258 | `const text = '${partnerName} co-signed your Clarity Partner Agreement. It's now active.\n\nView: ${agreementUrl}\nClarity Pledge';` | `const text = '${partnerName} co-signed your Clarity Partner Agreement. It's now active.\n\nView: ${agreementUrl}\nClarityPledge';` |
| supabase/functions/send-agreement-emails/index.ts:294 | `const text = '${agreement.partner_email} declined your Clarity Partner Agreement invitation.\n\nConsider a /live session first.\nClarity Pledge';` | `const text = '${agreement.partner_email} declined your Clarity Partner Agreement invitation.\n\nConsider a /live session first.\nClarityPledge';` |
| supabase/functions/send-agreement-emails/index.ts:346 | `const text = '${first ? 'Hi ${first},\n\n' : ''}Your Clarity Partner Agreement has been terminated.\n\nView history: ${agreementUrl}\nClarity Pledge';` | `const text = '${first ? 'Hi ${first},\n\n' : ''}Your Clarity Partner Agreement has been terminated.\n\nView history: ${agreementUrl}\nClarityPledge';` |
| supabase/functions/send-letter-emails/index.ts:44 | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">Clarity Pledge</span>` | `<span style="color:#ffffff;font-size:18px;font-weight:600;letter-spacing:-0.3px;">ClarityPledge</span>` |
| supabase/functions/send-letter-emails/index.ts:55 | `Clarity Pledge &middot; <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` | `ClarityPledge &middot; <a href="https://claritypledge.com" style="color:#9ca3af;">claritypledge.com</a>` |
| supabase/functions/send-letter-emails/index.ts:291 | `By opening this letter, you'll create a Clarity Pledge account.` | `By opening this letter, you'll create a ClarityPledge account.` |
| supabase/functions/send-letter-emails/index.ts:301 | `…: ${ctaUrl}\n\nBy opening this letter, you'll create a Clarity Pledge account.\nTerms: https://claritypledge.com/t…` | `…: ${ctaUrl}\n\nBy opening this letter, you'll create a ClarityPledge account.\nTerms: https://claritypledge.com/t…` |
| supabase/functions/send-letter-emails/index.ts:306 | `kind: 'letter_invitation', fromName: 'Clarity Pledge', fromLocalPart: 'letters',` | `kind: 'letter_invitation', fromName: 'ClarityPledge', fromLocalPart: 'letters',` |
| supabase/functions/_shared/message-alert-email.ts:232 | `until you next open Clarity.` | `until you next open ClarityPledge.` |

## 5. Database functions

| Now | Proposed |
|---|---|
| `Removed by Clarity Pledge` (replaces removed content) | `Removed by ClarityPledge` |
| `removed by Clarity Pledge` (error text) | `removed by ClarityPledge` |
| `Clarity Pledge` (label under the admin in chat search) | `ClarityPledge` |

13 functions hold the name, the same 13 on test and production: `_report_heal_forward_base`, `_report_heal_letter_base`, `_report_new_copy`, `_report_redraw_forward`, `_report_redraw_letter`, `_report_removal_gone`, `_report_removed_guard`, `_report_removed_message_guard`, `_report_removed_profile_guard`, `_report_removed_title_guard`, `_report_removed_version_guard`, `admin_remove_item`, `search_chat_people`.

`_report_heal_forward_base`, `_report_heal_letter_base` and `_report_new_copy` **compare** saved text with the marker, to put the original words back when a removal is undone. The new versions must recognise the old marker as well as the new one, or an item removed before the change could not be restored. On 2026-12-27 `report_removals` was empty on test and production, so no such item exists today.

## 6. Help, content files and decks

`docs/support-guide.md` already uses one word. In the `public/presi3` to `presi6` decks "Clarity Pledge" is the pledge, listed beside Clarity Group Terms and Clarity Partner Principle, so it stays.
`content/links.md` and `content/strategy.md` are not in the spec's list; they are included because posts are written from them.

| Where | Now | Proposed |
|---|---|---|
| content/links.md:14 | `- [Clarity Pledge](https://claritypledge.com) — the app for calibrated communication practice` | `- [ClarityPledge](https://claritypledge.com) — the app for calibrated communication practice` |
| content/strategy.md:7 | `…Share the journey of building Clarity Pledge — mistakes, ideas, experiments, learnings. B…` | `…Share the journey of building ClarityPledge — mistakes, ideas, experiments, learnings. B…` |

## Stays two words: the pledge itself

| Where | Text (stays) |
|---|---|
| api/og.ts:305 | `bindClaim(PROFILE_COLUMNS, 'has_pledged', 'signed the Clarity Pledge');` |
| api/og.ts:327 | `? '${name} — ${role}. Signed the Clarity Pledge.'` |
| api/og.ts:328 | `: '${name} signed the Clarity Pledge — a public commitment to clear communication.')` |
| content/links.md:11 | `## Clarity Pledge (core concepts)` |
| content/strategy.md:33 | `3. Reader signs the Clarity Pledge → joins the community` |
| content/voice.md:11 | `…The Clarity Pledge started as a survival mechanism. Documented …` |
| public/presi3/index.html:1407 | `<div class="cmt cmt-4"><span class="cmt-t">Clarity Pledge</span><span class="cmt-s">social impact</span></div>` |
| public/presi4/index.html:2118 | `<div class="cmt cmt-4"><span class="cmt-t">Clarity Pledge</span><span class="cmt-s">social impact</span></div>` |
| public/presi5/index.html:1926 | `<div class="cmt cmt-4"><span class="cmt-t">Clarity Pledge</span><span class="cmt-s">social impact</span></div>` |
| public/presi6/index.html:1854 | `<div class="cmt cmt-4"><span class="cmt-t">Clarity Pledge</span><span class="cmt-s">social impact</span></div>` |
| src/app/components/landing/clarity-hero.tsx:40 | `Sign the Clarity Pledge` |
| src/app/components/landing/manifesto-section.tsx:32 | `The Clarity Pledge changes this. It's a public commitment that` |
| src/app/components/manifesto/manifesto-header.tsx:15 | `The Clarity Pledge` |
| src/app/components/pledge/sign-pledge-form.tsx:264 | `What past experiences motivate you to take the Clarity Pledge?` |
| src/app/components/pledge/sign-pledge-section.tsx:6 | `Sign the Clarity Pledge` |
| src/app/components/profile/compact-profile-card.tsx:128 | `See my Clarity Pledge →` |
| src/app/components/profile/share-dropdown.tsx:61 | `const linkedInPostText = 'I signed the Clarity Pledge - a public commitment to clear communication.` |
| src/app/components/profile/share-dropdown.tsx:92 | `'${profileName} invited you to accept their Clarity Pledge'` |
| src/app/components/profile/share-dropdown.tsx:97 | `I signed the Clarity Pledge - a public commitment to prevent dangerous misunderstandings through clear communication.` |
| src/app/components/profile/share-dropdown.tsx:102 | `The Clarity Pledge means I commit to:` |
| src/app/components/profile/share-hub.tsx:91 | `const linkedInPostText = 'I signed the Clarity Pledge - a public commitment to clear communication.` |
| src/app/components/profile/share-hub.tsx:125 | `'${profileName} invited you to accept their Clarity Pledge'` |
| src/app/components/profile/share-hub.tsx:130 | `I signed the Clarity Pledge - a public commitment to prevent dangerous misunderstandings through clear communication.` |
| src/app/components/profile/share-hub.tsx:135 | `The Clarity Pledge means I commit to:` |
| src/app/components/seo-values.ts:123 | `? '${title}'s Clarity Pledge - Public Commitment to Clear Communication'` |
| src/app/content/full-article.md:343 | `**THE CLARITY PLEDGE**` |
| src/app/content/pledge-text.tsx:31 | `title: "The Clarity Pledge",` |
| src/app/content/pledge-text.tsx:45 | `title: "The Clarity Pledge",` |
| src/app/content/pledge-text.tsx:64 | `title: "The Clarity Pledge",` |
| src/app/content/pledge-text.tsx:83 | `title: "The Clarity Pledge",` |
| src/app/content/pledge-text.tsx:94 | `title: "The Clarity Pledge",` |
| src/app/pages/about-page.tsx:58 | `…The Clarity Pledge started as my survival mechanism. I document…` |
| src/app/pages/design-audit-page.tsx:69 | `<CertificateColumn title="CLARITY PLEDGE (signed)">` |
| src/app/pages/design-audit-page.tsx:248 | `The Clarity Pledge` |
| src/app/pages/design-private-page.tsx:84 | `The Clarity Pledge` |
| src/app/pages/full-article-page.tsx:148 | `title="The Clarity Pledge Manifesto"` |
| src/app/pages/full-article-page.tsx:153 | `headline: "The Clarity Pledge Manifesto: Stop Paying the Hidden Cost of Miscommunication",` |
| src/app/pages/full-article-page.tsx:347 | `…<strong>The Clarity Pledge</strong> is a public commitment to break thi…` |
| src/app/pages/pledge-page.tsx:145 | `This user hasn't signed the Clarity Pledge yet.` |
| src/app/pages/pledge-page.tsx:183 | `description={profile.reason \|\| '${profile.name} has signed the Clarity Pledge, committing to clear, honest communication.'}` |
| src/app/pages/profile-page-v2.tsx:1077 | `{isOwner ? 'My Clarity Pledge' : 'Their Clarity Pledge'}` |
| src/app/pages/profile-page-v2.tsx:1085 | `Take the Clarity Pledge` |
| src/app/pages/settings-page.tsx:29 | `Take the Clarity Pledge` |
| src/app/pages/sign-pledge-page.tsx:94 | `description="Make your public commitment to clear communication. Sign the Clarity Pledge and receive your shareable certificate."` |

## Stays: read by machines, not people

A search keyword in lower case, and the calendar file's producer id.

- index.html: 112
- src/app/prototypes/events/utils.ts: 258

## Stays: not visible to visitors

Pages that exist only on a developer's machine, sample data, and code comments.

Developer-only pages and sample data:

- src/app/components/landing/how-it-works.tsx: 34
- src/app/data/events-service-mock.ts: 197
- src/app/pages/clarity-pledge-landing.tsx: 79, 109
- src/app/pages/prototypes/new-live-prototype.tsx: 157
- src/app/prototypes/events/_archive/mock-data.ts: 88, 120, 144, 148, 152, 163, 187, 197, 217, 274
- src/app/tree/landing-lab/watch/copy.ts: 11

Code comments:

- api/og.ts: 93, 478
- src/app/components/landing/offers-section.tsx: 2
- src/app/content/oath-emphasis.tsx: 6
- src/app/content/pledge-text.tsx: 9, 10, 11
- src/app/content/verified-understanding-oath.ts: 5
- src/app/data/organizations-service.interface.ts: 36
- src/app/pages/about-page.tsx: 3
- src/app/pages/chat/AttachControl.tsx: 4
- src/app/pages/clarity-pledge-landing.tsx: 3
- src/app/pages/clarity-pledgers-page.tsx: 3
- src/app/pages/full-article-page.tsx: 3
- src/app/pages/hospitals-page.tsx: 6
- src/app/pages/privacy-policy-page.tsx: 3
- src/app/pages/profile-page-v2.tsx: 1070
- src/app/pages/sign-pledge-page.tsx: 3
- src/app/pages/terms-of-service-page.tsx: 3
- src/app/prototypes/events/components/MeetingModeField.tsx: 3
- src/app/prototypes/events/utils.ts: 150
- src/app/types/index.ts: 5
- src/components/ui/clarity-logo.tsx: 21
- supabase/functions/_shared/email-stop-link.ts: 52

## Outside the repo (changed by the founder, or the founder says how to reach them)

| Where | Now | Proposed | Read how |
|---|---|---|---|
| Blog, browser title | `Clarity Pledge Blog — Calibrated Communication & Active Listening` | `ClarityPledge Blog — …` | live page, 2026-12-27 |
| Blog, site name, share titles, RSS title, picture alt texts | `Clarity Pledge`, `Clarity Pledge Blog` | `ClarityPledge`, `ClarityPledge Blog` | live page |
| Blog, header wordmark (site code injection) | `Clarity Pledge · Blog` | `ClarityPledge · Blog` | live page |
| Blog, header and share picture `og-image.png` | `Clarity Pledge` drawn into the picture | redraw | live picture |
| Sign-in email (magic link), title | `Your Magic Link to The Clarity Pledge` | `Your Magic Link to ClarityPledge` | test server's copy |
| Sign-in email, body | `sign in to your The Clarity Pledge account` | `sign in to your ClarityPledge account` | test server's copy |
| Sign-in email, footer | `The Clarity Pledge Team` | `The ClarityPledge Team` | test server's copy |

The "confirm your email" and "change your email" templates already say `The ClarityPledge Team`. The production sign-in templates and all subject lines live in the Supabase dashboard and were **not** read.
Not checked: the name on the Google sign-in screen, Stripe pages, and social profiles.

## Legal texts (not changed in P1944)

Input for the quarterly terms review (task inbox, INBOX-70), under that review's version.

**Before that review raises the terms version:** `MIRROR_CONSENT_VERSIONS` and `SUPPORT_TERMS_VERSIONS` (`supabase/functions/_shared/terms-version.ts:23,34`) end with the current version. If the new version is not added to both, current members lose the mirror agent and Support.

| Where | Text | Kind |
|---|---|---|
| src/app/content/tos.md:1 | `## Welcome to The Clarity Pledge` | brand |
| src/app/content/tos.md:3 | `By creating an account, signing The Clarity Pledge, joining a live session or transcribe` | the pledge: stays |
| src/app/content/tos.md:8 | `The Clarity Pledge is operated by TechSalesBox OÜ (registry code 14832496), an Estonian` | **identity / property clause: founder's call** |
| src/app/content/tos.md:13 | `## What Is The Clarity Pledge?` | brand |
| src/app/content/tos.md:15 | `The Clarity Pledge is a platform for practising calibrated, clear communication. You can` | brand |
| src/app/content/tos.md:178 | `You must be 16 years old or older to use The Clarity Pledge. There is no exception for` | brand |
| src/app/content/tos.md:369 | `The Clarity Pledge name, logo, and website design are our property. Your profile content` | **identity / property clause: founder's call** |
| src/app/content/tos.md:387 | `The Clarity Pledge is provided "as is" without warranties of any kind. We don't guarantee` | brand |
| src/app/content/tos.md:404 | `Clarity Pledge are resolved in the Estonian courts, without prejudice to mandatory rules` | brand |
| src/app/content/privacy.md:3 | `The Clarity Pledge is operated by TechSalesBox OÜ (registry code 14832496), an Estonian` | **identity / property clause: founder's call** |
| src/app/content/privacy.md:13 | `TechSalesBox OÜ is the data controller for personal data processed through The Clarity Pledge.` | **identity / property clause: founder's call** |
| src/app/content/privacy.md:230 | `**Email alerts for unread messages.** If you have unread messages and haven't opened Clarity for a` | brand written as "Clarity" alone |
| src/app/content/privacy.md:243 | `connection), with the Clarity Pledge admin, or when sharing an eligible canvas or letter.` | brand |
| src/app/content/privacy.md:290 | `you, posts in an event chat from 24 hours before the event until it is over, or calls you, also when Clarity is` | brand written as "Clarity" alone |
| src/app/content/privacy.md:400 | `**Ringing and notifications.** When someone calls you, an open Clarity tab plays a ringtone where` | brand written as "Clarity" alone |
| src/app/content/privacy.md:402 | `the Clarity tab is in the background, naming the caller if their name has arrived by then. Where the device allows, it` | brand written as "Clarity" alone |
| src/app/content/privacy.md:407 | `notifications, a call can also reach this browser while Clarity is closed (see Phone alerts); otherwise` | brand written as "Clarity" alone |
| src/app/content/privacy.md:408 | `it can only reach you while a Clarity page is open.` | brand written as "Clarity" alone |
| src/app/content/privacy.md:737 | `To delete your Clarity Pledge account, sign in at claritypledge.com or in the app, open` | brand |

## Store listing (the founder edits Play Console)

Read from the live Google Play page on 2026-12-27.

| Part | Now | Proposed |
|---|---|---|
| Title | `Clarity Pledge` | `ClarityPledge` |
| Short description | `Reveal gaps in understanding before they cost you. For high-stakes meetings.` | no change, no name in it |
| Full description | `Clarity Pledge makes it normal to reveal the gap:` | `ClarityPledge makes it normal to reveal the gap:` |
| Banner (feature graphic) | `Clarity Pledge` next to the logo | redraw with `ClarityPledge` |
| Five screenshots | no product name; "Clarity Meeting Principle" is a family name | no change |

## Approval

Founder, 2026-12-27, in the session: "approved". This accepts the whole list and every recommendation:

- Q1 `About ClarityPledge`
- Q2 `ClarityPledge call in progress`
- Q3 `<name> is inviting you to ClarityPledge`
- Q4 kept: `Sign up to create and host your own Clarity events.`
- Q5 `<name>'s ClarityPledge profile`
- Q6 redraw `public/banners/hospitals-og.png` with `ClarityPledge for Hospitals`
- Q7 the automatic check also reads `android/app/android/app/src/main/java/`, which the spec's list of folders leaves out

Kept items: the three "Stays" sections above, and Q4.
