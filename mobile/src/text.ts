import { formatNumber } from "../../src/i18n";
import { translateCoreError, translateKnown } from "../../src/lib/coreText";

/**
 * A failure as a command gave it, in the app's language. The phone's Rust
 * core and its plugins say theirs in English (`mobile.msg.*` in the catalogue
 * has them word for word); the shared develop crate's are the desktop's. What
 * neither knows, such as the system's own words, is shown as it came.
 */
export function phoneText(e: unknown): string {
  const said = e instanceof Error ? e.message : String(e);
  const known = translateKnown(said, "mobile.msg.");
  return known === said ? translateCoreError(said) : known;
}

/** `v` with this many decimals, in the language's own notation: 1.50, 1,50.
 *  One that rounds to zero is zero, never -0.00. */
export const decimals = (v: number, digits: number) =>
  formatNumber(Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v, { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** 0..1 as a percentage, as the language writes it: 50%, 50 %. */
export const share = (v: number) => formatNumber(v, { style: "percent" });
