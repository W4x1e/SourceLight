import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../i18n";
import { describeCapture, describeISODay, describeMoment, describePhotoTime, earliest, formatCapture, parseCapture, shifted, shiftSeconds, toInputValue } from "./captureTime";

describe("capture times", () => {
  it("reads and writes the catalogue's form without moving the clock", () => {
    const d = parseCapture("2025-06-14 10:00:05")!;
    expect(formatCapture(d)).toBe("2025-06-14 10:00:05");
    expect(toInputValue(d)).toBe("2025-06-14T10:00:05");
    // A date-time field's own form, with and without seconds.
    expect(formatCapture(parseCapture("2025-06-14T10:30")!)).toBe("2025-06-14 10:30:00");
    expect(parseCapture(null)).toBeNull();
    expect(parseCapture("soon")).toBeNull();
  });

  it("totals a shift in seconds, earlier as negative", () => {
    expect(shiftSeconds({ later: true, days: 1, hours: 2, minutes: 3, seconds: 4 })).toBe(93784);
    expect(shiftSeconds({ later: false, days: 0, hours: 1, minutes: 0, seconds: 0 })).toBe(-3600);
    expect(shiftSeconds({ later: true, days: NaN, hours: 1.9, minutes: 0, seconds: 0 })).toBe(3600);
  });

  /** The preview that says whether a shift is right: the catalogue moves the
   *  camera's clock, which knows nothing of summer time here. */
  it("shifts past a change of summer time without gaining or losing an hour", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      const winter = parseCapture("2026-01-10 14:00:00")!;
      expect(formatCapture(shifted(winter, 150 * 86400))).toBe("2026-06-09 14:00:00");
      expect(formatCapture(shifted(parseCapture("2026-06-09 14:00:00")!, -150 * 86400))).toBe("2026-01-10 14:00:00");
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("finds the earliest of a selection, skipping photos with no time", () => {
    const first = earliest([
      { captureDate: "2025-06-14 10:05:00" },
      { captureDate: null },
      { captureDate: "2025-06-14 09:59:59" },
    ]);
    expect(formatCapture(first!)).toBe("2025-06-14 09:59:59");
    expect(earliest([{ captureDate: null }])).toBeNull();
  });

  describe("said for people", () => {
    afterEach(async () => {
      await setLocale("en");
    });

    it("reads day first on a 24-hour clock in English, as the grid does", () => {
      expect(describeCapture(parseCapture("2025-06-14 15:04:05"))).toBe("14 Jun 2025, 15:04:05");
      expect(describeCapture(parseCapture("2025-01-03 09:02:00"))).toBe("3 Jan 2025, 09:02:00");
    });

    it("says a backup's time and a photo's the same way", () => {
      expect(describeMoment(new Date(2025, 8, 1, 11, 0))).toBe("1 Sep 2025, 11:00");
      expect(describeMoment(new Date(2025, 8, 1, 0, 5))).toBe("1 Sep 2025, 00:05");
      expect(describePhotoTime("2025-01-09 10:08:00")).toBe("9 Jan 2025, 10:08:00");
      expect(describePhotoTime(null)).toBeNull();
      // Not one the app can read: shown as it is rather than as no time.
      expect(describePhotoTime("2025")).toBe("2025");
    });

    it("says a filter's date the same way, on that day in any time zone", async () => {
      expect(describeISODay("2025-01-02")).toBe("2 Jan 2025");
      expect(describeISODay("…")).toBe("…");
      await setLocale("fr");
      expect(describeISODay("2025-01-02")).toBe("2 janv. 2025");
    });

    it("leaves other languages to their own order", async () => {
      await setLocale("de");
      expect(describeCapture(parseCapture("2025-06-14 15:04:05"))).toMatch(/^14\. Juni? 2025/);
    });
  });
});
