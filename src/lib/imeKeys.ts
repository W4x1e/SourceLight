/**
 * Keeps the keys an input method is using from reaching the app.
 *
 * Typing Japanese, Enter accepts the word being converted, Escape drops it and
 * the arrows pick another. The fields that act on Enter took it too, so a
 * search ran, a keyword was added or a dialog was answered with the word half
 * written. Handled once, ahead of every other listener, rather than in each
 * field. The field still gets the text: only the app's key handlers don't.
 */
export function installImeGuard(): void {
  window.addEventListener(
    "keydown",
    (e) => {
      const el = e.target as HTMLElement | null;
      // Only while typing: with a Japanese input method on, the app's
      // shortcuts outside a field carry 229 as well.
      if (!el || !(el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      // 229 is WebKit's Enter that ends a conversion, sent once it is over.
      if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation();
    },
    true,
  );
}
