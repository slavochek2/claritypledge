/**
 * P1899: the one sentence the Android store app says about plans (the founder's wording). Plain text wherever it is shown:
 * never a link, a price or a button, because Google Play forbids linking from the app to a payment outside it.
 * A file of its own, so call screens do not load Support's word checks. Pure: loaded by the app, Deno and vitest.
 */
export const STORE_APP_PLAN_LINE = "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.";

/** The wording before it. Saved Support answers still hold it. */
const EARLIER_PLAN_LINE = "Plans can't be bought in the app. You can manage your plan on our website.";

/** True for an answer that was given only because the member asked inside the app. */
export const isStoreAppPlanLine = (body: string): boolean => body === STORE_APP_PLAN_LINE || body === EARLIER_PLAN_LINE;
