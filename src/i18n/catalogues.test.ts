import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AREAS, en } from "./en";
import type { Message } from ".";
import de from "./de";
import es from "./es";
import fr from "./fr";
import ja from "./ja";

/**
 * The checks a translator's typo would otherwise only surface on screen: a
 * placeholder renamed or dropped, a plural made a plain string. `tsc` already
 * refuses a key English does not have and a plural with no `other`.
 */

const LANGUAGES = { de, es, fr, ja } as const;

function placeholders(msg: Message): string[] {
  const forms = typeof msg === "string" ? [msg] : Object.values(msg);
  return [...new Set(forms.flatMap((m) => [...m.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!)))].sort();
}

/** The words each `GLOSSARY.md` settled on, where a string has strayed before. */
describe("the glossaries", () => {
  const all = (catalogue: object) =>
    (Object.entries(catalogue) as [string, Message][]).flatMap(([key, msg]) =>
      (typeof msg === "string" ? [msg] : Object.values(msg)).map((words) => `${key}: ${words.replace(/\{\w+\}/g, "…")}`),
    );

  it("addresses the reader as Sie in German", () => {
    expect(all(de).filter((s) => /: .*\b(du|dich|dir|deine?[mnrs]?|kannst|willst|hast)\b/.test(s))).toEqual([]);
  });

  it("calls a sidecar a fichier annexe and an archivo auxiliar", () => {
    expect([...all(fr), ...all(es)].filter((s) => /: .*sidecar/i.test(s))).toEqual([]);
  });
});

describe("English", () => {
  it("has no key in two areas", () => {
    const total = Object.values(AREAS).reduce<number>((n, a) => n + Object.keys(a).length, 0);
    expect(Object.keys(en).length).toBe(total);
  });

  it("keys every string by its area", () => {
    for (const [area, strings] of Object.entries(AREAS)) {
      for (const key of Object.keys(strings)) expect(key.startsWith(`${area}.`), key).toBe(true);
    }
  });

  it("has no empty strings", () => {
    for (const [key, msg] of Object.entries(en) as [string, Message][]) {
      const forms = typeof msg === "string" ? [msg] : Object.values(msg);
      for (const f of forms) expect(f.length, key).toBeGreaterThan(0);
    }
  });
});

describe.each(Object.entries(LANGUAGES))("%s", (_, catalogue) => {
  const entries = Object.entries(catalogue) as [string, Message][];

  it("keeps each message's placeholders", () => {
    for (const [key, msg] of entries) {
      const source = (en as Record<string, Message>)[key];
      if (source) expect(placeholders(msg), key).toEqual(placeholders(source));
    }
  });

  it("gives forms to plurals, and only to plurals", () => {
    for (const [key, msg] of entries) {
      const source = (en as Record<string, Message>)[key];
      expect(typeof msg, key).toBe(typeof source);
    }
  });
});

/** iOS reads its permission prompts from the bundle, not from a catalogue:
 *  `Info.ios.plist` has the English, and each language an `InfoPlist.strings`. */
describe("the phone app's iOS permission prompts", () => {
  const TAURI = join(__dirname, "..", "..", "mobile", "src-tauri");
  const pairs = (file: string, each: RegExp) =>
    Object.fromEntries([...readFileSync(join(TAURI, file), "utf8").matchAll(each)].map((m) => [m[1]!, m[2]!]));
  const prompts = pairs("Info.ios.plist", /<key>(\w+UsageDescription)<\/key>\s*<string>([^<]+)<\/string>/g);
  const inLanguage = (code: string) =>
    pairs(`gen/apple/sourcelight-mobile_iOS/${code}.lproj/InfoPlist.strings`, /^(\w+) = "([^"]+)";$/gm);

  it("say in English what the plist says", () => {
    expect(Object.keys(prompts).length).toBeGreaterThan(0);
    expect(inLanguage("en")).toEqual(prompts);
  });

  it.each(Object.keys(LANGUAGES))("are all in %s", (code) => {
    expect(Object.keys(inLanguage(code)).sort()).toEqual(Object.keys(prompts).sort());
  });
});
