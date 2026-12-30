import { afterEach, describe, expect, it, vi } from "vitest";
import { daysInMonth, monthGrid, parseISO, shiftMonth, toISO, weekStart } from "./calendar";

describe("parseISO", () => {
  it("reads a valid date and rejects junk", () => {
    expect(parseISO("2026-08-15")).toEqual({ year: 2026, month0: 7, day: 15 });
    expect(parseISO(null)).toBeNull();
    expect(parseISO("")).toBeNull();
    expect(parseISO("2026/08/15")).toBeNull();
    expect(parseISO("2026-13-01")).toBeNull(); // no month 13
    expect(parseISO("2026-08-00")).toBeNull(); // no day 0
  });
});

describe("toISO", () => {
  it("zero-pads month and day", () => {
    expect(toISO(2026, 0, 3)).toBe("2026-01-03");
    expect(toISO(2026, 11, 25)).toBe("2026-12-25");
  });

  it("round-trips with parseISO", () => {
    const p = parseISO("2024-02-29")!; // leap day
    expect(toISO(p.year, p.month0, p.day)).toBe("2024-02-29");
  });
});

describe("daysInMonth", () => {
  it("knows month lengths, including leap February", () => {
    expect(daysInMonth(2024, 1)).toBe(29); // Feb 2024 is a leap year
    expect(daysInMonth(2026, 1)).toBe(28); // Feb 2026 is not
    expect(daysInMonth(2026, 3)).toBe(30); // April
    expect(daysInMonth(2026, 0)).toBe(31); // January
  });
});

describe("monthGrid", () => {
  it("pads to whole weeks and lays days in the right cells", () => {
    // August 2026: the 1st is a Saturday (weekday 6).
    const grid = monthGrid(2026, 7, 0);
    expect(grid.length % 7).toBe(0);
    expect(grid.slice(0, 6).every((c) => c === null)).toBe(true); // Sun–Fri pad
    expect(grid[6]).toBe(1); // Saturday holds the 1st
    expect(grid.filter((c) => c !== null)).toHaveLength(31);
  });

  it("starts its weeks on the day asked for", () => {
    expect(monthGrid(2026, 7, 1).indexOf(1)).toBe(5); // Saturday, after Mon–Fri
    // February 2026 starts on a Sunday: the last column of a Monday week.
    expect(monthGrid(2026, 1, 0).indexOf(1)).toBe(0);
    expect(monthGrid(2026, 1, 1).indexOf(1)).toBe(6);
  });
});

describe("weekStart", () => {
  const SUNDAY = 0;
  const MONDAY = 1;
  const cases: [string, string[], number][] = [
    ["de", ["de-DE", "en-US"], MONDAY],
    ["fr", ["fr"], MONDAY],
    ["es", ["es-ES"], MONDAY],
    ["es", ["es-MX"], SUNDAY],
    ["ja", ["ja"], SUNDAY],
    ["en", ["en-GB", "en-US", "en"], MONDAY],
    ["en", ["en-US", "en"], SUNDAY],
    // English shown to a Swedish system: the week is still Sweden's.
    ["en", ["sv-SE", "sv", "en-US", "en"], MONDAY],
    // A language chosen in Settings that the system doesn't list.
    ["de", ["en-US"], MONDAY],
    ["en", [], SUNDAY],
  ];
  afterEach(() => vi.restoreAllMocks());

  it.each(cases)("%s on a %j system", (locale, system, day) => {
    expect(weekStart(locale, system)).toBe(day);
  });

  it.each(cases)("%s on a %j system, without getWeekInfo", (locale, system, day) => {
    const Real = Intl.Locale;
    vi.spyOn(Intl, "Locale").mockImplementation(function (tag: string | Intl.Locale) {
      const region = new Real(tag).maximize().region;
      return { maximize: () => ({ region }) } as Intl.Locale;
    });
    expect(weekStart(locale, system)).toBe(day);
  });

  it("falls back to Monday for a tag it can't read", () => {
    expect(weekStart("de", ["de-!"])).toBe(MONDAY);
  });
});

describe("shiftMonth", () => {
  it("rolls the year over at both ends", () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month0: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month0: 11 });
    expect(shiftMonth(2026, 5, 0)).toEqual({ year: 2026, month0: 5 });
  });
});
