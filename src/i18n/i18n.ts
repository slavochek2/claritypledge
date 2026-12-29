/**
 * @file i18n.ts
 * @description P1945: the one translation object of the app. English is active from the first import, so text can be
 * read at any time (tests, module scope, before the first render) and is never a key or empty.
 *
 * The English stays in the code (scripts/i18n/lingui.config.ts `descriptorFields: 'message'`), so English needs no catalog and a
 * message missing from another language shows its English. Neither the English nor the translations are precompiled, which is
 * why the message compiler is registered in production too.
 */
import { i18n } from '@lingui/core';
import { compileEnglish } from './compile-message';
import { SOURCE_LANGUAGE } from './languages';

// Reads only the English: the translations arrive read (language-store.ts).
i18n.setMessagesCompiler(compileEnglish);
if (!i18n.locale) i18n.loadAndActivate({ locale: SOURCE_LANGUAGE, messages: {} });

export { i18n };
