import { LOCALES, resolveLocale, setLocale, type LanguagePref } from "../../src/i18n";

/** Where the phone keeps the language chosen in the sync sheet. */
const KEY = "sourcelight.language";

/** The languages to choose from, as the desktop's Settings offers them: the
 *  pseudo-locale in development only. */
export const LANGUAGES: readonly { code: LanguagePref; name: string }[] = [
  ...LOCALES,
  ...(import.meta.env.DEV ? [{ code: "en-XA", name: "Pseudo" } as const] : []),
];

/** What was chosen: a language, or the phone's own until one is. */
export function languagePref(): LanguagePref {
  try {
    const kept = localStorage.getItem(KEY);
    return LANGUAGES.find((l) => l.code === kept)?.code ?? "system";
  } catch {
    return "system";
  }
}

/** Shows the app in the language chosen, or in the phone's. */
export const applyLanguage = () => setLocale(resolveLocale(languagePref()));

/** Keeps the choice and shows the app in it at once. */
export function chooseLanguage(pref: LanguagePref): Promise<void> {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // Not kept: it lasts until the app closes.
    return setLocale(resolveLocale(pref));
  }
  return applyLanguage();
}
