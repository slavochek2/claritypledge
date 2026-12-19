/** How a chat message and the message box look, in one place: the chat and ClarityPledge Support (P1888) draw from here. */

/** One message: the picture, then the header and words. The caller adds its own hover and the space above and below. */
export const ROW_FRAME = 'relative mx-2 flex gap-2.5 rounded-xl px-2';
/** The space around a message that has its own header. */
export const ROW_SPACE = 'pb-1.5 pt-2.5';
export const MARK_COLUMN = 'w-9 shrink-0';
export const HEADER_LINE = 'flex flex-wrap items-baseline gap-x-1.5 leading-6';
export const HEADER_NAME = 'min-w-0 max-w-full truncate text-[15px] text-foreground';
export const HEADER_TIME = 'text-xs text-muted-foreground';
export const MESSAGE_WORDS = 'whitespace-pre-wrap break-words text-[15px] leading-[22px] text-foreground';

export const COMPOSER_FOOTER = 'relative shrink-0 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 lg:px-3 lg:pb-3';
export const COMPOSER_FRAME = 'relative mx-auto w-full max-w-3xl rounded-3xl border bg-background px-1.5 py-1';
export const COMPOSER_BORDER = 'border-gray-300 focus-within:border-gray-400';
export const COMPOSER_HINT = 'pointer-events-none absolute inset-x-0 top-0 block truncate py-2 pl-2 pr-10 text-base leading-6 text-gray-500 md:text-[15px]';
export const COMPOSER_FIELD = 'block max-h-[136px] min-h-10 w-full min-w-0 resize-none bg-transparent py-2 pl-2 pr-10 text-base leading-6 outline-none md:text-[15px]';
export const SEND_LOOK = 'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50';
