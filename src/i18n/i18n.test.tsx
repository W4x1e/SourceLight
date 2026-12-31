import { afterEach, describe, expect, it } from "vitest";
import { isValidElement } from "react";
import { formatNumber, inSentence, resolveLocale, setLocale, t, tx } from ".";
import { pseudo } from "./pseudo";

afterEach(async () => {
  await setLocale("en");
});

describe("t", () => {
  it("fills placeholders and formats numbers for the language", () => {
    expect(t("common.progress", { current: 1200, total: 30000 })).toBe("1,200 / 30,000");
  });

  it("leaves a string parameter as given", () => {
    expect(t("common.showInFileManager", { fileManager: "Finder" })).toBe("Show in Finder");
  });

  it("picks the plural form from count", () => {
    expect(t("common.photos", { count: 1 })).toBe("1 photo");
    expect(t("common.photos", { count: 0 })).toBe("0 photos");
    expect(t("common.photos", { count: 2500 })).toBe("2,500 photos");
  });

  it("formats numbers in the active language", async () => {
    await setLocale("de");
    expect(formatNumber(1234567)).toBe("1.234.567");
    expect(document.documentElement.lang).toBe("de");
  });

  it("falls back to English for a key the language lacks", async () => {
    // Every key is translated today, so one is taken out of German for this.
    const german = (await import("./de")).default as Record<string, unknown>;
    const word = german["common.untitled"];
    delete german["common.untitled"];
    try {
      await setLocale("de");
      expect(t("common.cancel")).toBe("Abbrechen");
      expect(t("common.untitled")).toBe("Untitled");
    } finally {
      german["common.untitled"] = word;
    }
  });

  it("formats in the pseudo-locale with placeholders intact", async () => {
    await setLocale("en-XA");
    const s = t("common.photos", { count: 3 });
    expect(s.startsWith("[")).toBe(true);
    expect(s).toContain("3");
    expect(s).not.toContain("photos");
  });
});

/** Strings English says one way whatever the number, and other languages do not. */
describe("a count of one", () => {
  it("agrees where the language declines the word", async () => {
    await setLocale("es");
    expect(t("common.selected", { count: 1 })).toBe("1 seleccionada");
    expect(t("common.selected", { count: 2 })).toBe("2 seleccionadas");
    expect(t("transfer.import.dayNewOf", { count: 1, total: 5 })).toBe("1 nueva de 5");
    await setLocale("fr");
    expect(t("library.libraryMenu.missing", { count: 1 })).toBe("1 manquante");
    expect(t("library.libraryMenu.missing", { count: 2 })).toBe("2 manquantes");
    await setLocale("de");
    expect(t("library.libraryMenu.missing", { count: 1 })).toBe("1 fehlt");
    expect(t("common.selected", { count: 1 })).toBe("1 ausgewählt");
  });
});

describe("tx", () => {
  it("keeps elements in the sentence, in order", () => {
    const out = tx("common.selected", { count: <b>7</b> }) as unknown[];
    expect(out).toHaveLength(2);
    expect(isValidElement(out[0])).toBe(true);
    expect(out[1]).toBe(" selected");
  });

  it("uses the explicit count for the plural form", () => {
    const one = tx("common.photos", { count: <b>1</b> }, 1) as unknown[];
    expect(one[1]).toBe(" photo");
    const many = tx("common.photos", { count: <b>5</b> }, 5) as unknown[];
    expect(many[1]).toBe(" photos");
  });
});

describe("resolveLocale", () => {
  it("honours an explicit choice", () => {
    expect(resolveLocale("fr", ["de-DE"])).toBe("fr");
  });
  it("matches the system's language, ignoring region", () => {
    expect(resolveLocale("system", ["de-CH", "en-GB"])).toBe("de");
    expect(resolveLocale("system", ["ja"])).toBe("ja");
  });
  it("takes the first language it ships", () => {
    expect(resolveLocale("system", ["nl-NL", "es-MX"])).toBe("es");
  });
  it("falls back to English", () => {
    expect(resolveLocale("system", ["nl-NL"])).toBe("en");
    expect(resolveLocale("system", [])).toBe("en");
  });
});

describe("pseudo", () => {
  it("accents letters but not placeholders", () => {
    expect(pseudo("Hi {name}")).toBe("[Ĥî {name}···]");
  });
});

describe("inSentence", () => {
  it("lowers the first letter in English", () => {
    expect(inSentence("White balance")).toBe("white balance");
  });
  it("leaves an acronym alone", () => {
    expect(inSentence("HSL")).toBe("HSL");
  });
  it("keeps German nouns capitalised", async () => {
    await setLocale("de");
    expect(inSentence("Weißabgleich")).toBe("Weißabgleich");
  });
});
