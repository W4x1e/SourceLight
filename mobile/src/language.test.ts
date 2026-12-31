import { afterEach, expect, it, vi } from "vitest";
import { getLocale, setLocale } from "../../src/i18n";
import { applyLanguage, chooseLanguage, languagePref } from "./language";
import { phoneText } from "./text";

afterEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  await setLocale("en");
});

it("shows the phone's language until one is chosen, then keeps the choice", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["fr-CH", "en"]);
  await applyLanguage();
  expect(getLocale()).toBe("fr");

  await chooseLanguage("de");
  await setLocale("en"); // As after a restart: only what was kept counts.
  await applyLanguage();
  expect(getLocale()).toBe("de");

  await chooseLanguage("system");
  expect(getLocale()).toBe("fr");
});

it("goes by the phone when what was kept isn't a language it has", () => {
  localStorage.setItem("sourcelight.language", "tlh");
  expect(languagePref()).toBe("system");
});

it("words what the phone's core says, and the desktop core it shares", async () => {
  await setLocale("de");
  expect(phoneText("network: the desktop stopped answering")).toBe("Netzwerk: Der Computer antwortet nicht mehr");
  expect(phoneText("this pairing code can't be read: EOF")).toBe("Dieser Kopplungscode ist nicht lesbar: EOF");
  expect(phoneText("photo.jpg: HEIC is not read on this system yet: x")).toContain("HEIC wird");
  expect(phoneText(new Error("disk on fire"))).toBe("disk on fire");
});
