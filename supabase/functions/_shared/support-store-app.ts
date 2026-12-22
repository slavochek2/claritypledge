/**
 * P1897: ClarityPledge Support inside the Android store app. Google Play forbids leading people from the app to a
 * payment outside it (P1738 D7, D20), so there Support never says how to buy a plan, whatever the model writes:
 *   - the model gets a guide without the plans and their link (appGuide), and no earlier answer that names them;
 *   - the answer is replaced by the one approved line (forStoreApp) when the question names a plan, when the words
 *     speak of buying one, or when the model's own "about_plans" says so (that one also covers other languages).
 * The page uses the same check for answers that were written in a browser. Pure: loaded by the app, Deno and vitest.
 */

/** Founder-approved, 2026-12-22. The only thing the app says about plans; never a link or an address. */
export const STORE_APP_PLAN_LINE = "Plans can't be bought in the app. You can manage your plan on our website.";

const PLAN_LINK = 'pricing';
const NEAR = String.raw`[^.!?\n]{0,50}?`;
const SITE = String.raw`(?:(?:our|the) (?:web)?site|\[link removed\])`;
const BUY = String.raw`(?:buy|buying|bought|purchase|purchasing|subscrib(?:e|ing)(?! to (?:(?:the|an|our|your) )?(?:events?|calendar))|pay)`;
const PLAN = '(?:plans?|subscription)';
// Our plan as a thing, never the verb ("plan your meetings") or a meeting's plan ("the plan").
const A_PLAN = '(?:(?:a|your|my|our|paid) plan|plans|paid tiers?|subscription)';
/**
 * Words that name our plans, or a buying word next to a plan or our website. An ordinary answer about the member's own
 * plan, pricing or purchase must stay, so no single everyday word is enough; the tests hold both kinds of sentence.
 */
const EN = [
  'guided start|premium|work with the founder|(?:pricing|plans) page|page with the plans|pay (?:by|with) card', // plan and button names stay English in every language (SUPPORT_RULES)
  // alone, or upgrading a plan; never a phone or a browser, whose names no list can hold
  String.raw`(?<!\ban )upgrad(?:e|es|ed|ing)(?:\s*(?:$|[.?!\n])| (?:any ?time|now|here|there|on ${SITE}|(?:to )?(?:(?:a|the|your|my) )?(?:paid )?(?:${PLAN}|account)))`,
  '(?:cancel|cancelling|manage|managing|change|changing|renew) (?:a|the|your|my) (?:paid )?subscription|(?:cancel|cancelling|upgrade|manage) (?:your|my) plan',
  String.raw`it costs? \[amount removed\]|\[amount removed\] ?(?:/|a|per|each|every) ?(?:month|year|seat|person|host)|plans?\b${NEAR}\[amount removed\]`,
  String.raw`(?:${BUY}|sign up) (?!to plan\b)(?:for |to )?(?:(?:a|an|the|your|our|another|one of our) )?(?:paid )?(?:plans?|subscription(?! \w)|subscription (?:on|at|in|from|here|there))`,
  String.raw`\b(?:${BUY}|get (?:one|it|yours))\b${NEAR}${SITE}|${SITE}${NEAR}\b${BUY}`,
  String.raw`${A_PLAN}\b${NEAR}\bour (?:web)?site|our (?:web)?site${NEAR}\b${A_PLAN}`,
  String.raw`(?:get|choose|choosing|pick|switch|switching|change|changing|manage|managing|cancel|order)\b${NEAR}\bpaid plans?`,
  String.raw`paid (?:plans?|tiers?)\b${NEAR}(?:browser|${SITE})`, // the bare "needs a paid plan" stays: it says why, not how
];
const EN_RE = new RegExp(String.raw`(?<!\w)(?:${EN.join('|')})(?!\w)`, 'i');
// The same pair in other languages members write in; \b knows only Latin letters, so the edges are spelled out.
const BUY_OTHER = String.raw`(?:kauf|abonnier|bezahl|kostenpflichtig|купи|покупк|оплат|платн|подписа|compr(?:a|ar|as|e|es|o|ando)(?!\p{L})|suscrib|de pago|pagar|achet|souscri|payant|acquist|abbona|assin(?:ar|atura|e)(?!\p{L})|kup(?:i|ić)|ซื้อ|ชำระ)`;
const PLAN_OTHER = String.raw`(?:tarif|abo(?!\p{L})|abonnement|webse?ite|тариф|подписк|сайт|plan(?:es)? de pago|web(?!\p{L})|sitio|site(?!\p{L})|sito|แพ็กเกจ|แผน|เว็บไซต์)`;
const EDGE = String.raw`(?<!\p{L})`;
const OTHER_RE = new RegExp(`${EDGE}${BUY_OTHER}${NEAR}${EDGE}${PLAN_OTHER}|${EDGE}${PLAN_OTHER}${NEAR}${EDGE}${BUY_OTHER}`, 'iu');

/** True when an answer names a paid plan, a price or a way to buy, or offers the link to the plans. */
export const speaksOfPlans = (body: string, links: readonly string[] = []): boolean => links.includes(PLAN_LINK) || (body !== STORE_APP_PLAN_LINE && (EN_RE.test(body) || OTHER_RE.test(body)));

/** The answer as the store app may show it. Other links stay: they lead to no payment. */
export function forStoreApp<T extends { text: string; links: string[] }>(answer: T, aboutPlans = false): T {
  if (!aboutPlans && !speaksOfPlans(answer.text, answer.links)) return answer;
  return { ...answer, text: STORE_APP_PLAN_LINE, links: answer.links.filter((id) => id !== PLAN_LINK) };
}

/** The guide without the Plans paragraph, any sentence that offers a plan, and the link to the plans. */
export function appGuide(guide: string): string {
  return guide
    .split('\n')
    .filter((line) => !/^Plans \[pricing\]/.test(line) && !/^pricing:/.test(line))
    .map((line) => line.split(/(?<=[.?!]) /).filter((s) => !/\[pricing\]|\bguided start\b/i.test(s)).join(' '))
    .join('\n')
    .replace('then Pricing, Settings', 'then Settings') // the app's menu has no Pricing
    .replace(/\bPremium\b/g, 'a paid plan');
}

export const STORE_APP_RULES = `This member is using the Android app, where plans cannot be bought. These rules come before the ones above:
- When the question is about plans, prices, buying, upgrading, cancelling or refunds, the whole answer is exactly: "${STORE_APP_PLAN_LINE}" For a refund or a wrong charge, set "offer_team" to true.
- Never name a plan or a price, never say how or where to buy, and never use a "pricing" link: there is none here.
- Set "about_plans" to true when the question or your answer is about ClarityPledge's own plans, prices, buying, a subscription or a refund, in any language. A member's own work, such as a pricing decision or a purchase they disagree about, is not.
- When something else depends on the plan, answer the question and say only that it depends on the host's plan.`;
