import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../i18n";
import { applyReading, readQuery, withoutReading, type Part, type Vocabulary } from "./queryReading";
import { EMPTY_FILTER } from "../types";

// Sunday 27 September 2026.
const NOW = new Date(2026, 8, 27, 15, 0);

const VOCAB: Vocabulary = {
  people: [
    { id: 1, name: "Anna" },
    { id: 2, name: "Ben Okafor" },
    { id: 3, name: "Paris" },
    { id: 4, name: "June" },
    { id: 5, name: "Ada Lovelace" },
  ],
  places: [
    { id: 10, name: "Edinburgh, United Kingdom", country: "United Kingdom" },
    { id: 11, name: "London, United Kingdom", country: "United Kingdom" },
    { id: 12, name: "Paris, France", country: "France" },
    { id: 13, name: "Cape Point", country: "South Africa" },
  ],
  genres: ["landscape", "portrait", "street", "still-life", "sports"],
  conditions: ["golden hour", "overcast", "night"],
  cameras: ["Sony ILCE-6400", "Nikon Z 6"],
  lenses: ["E 18-135mm F3.5-5.6 OSS", "NIKKOR Z 50mm f/1.8 S", "FE 50mm F1.8"],
};

const read = (q: string) => readQuery(q, VOCAB, NOW);
/** Each part as `kind:label`, for compact expectations. */
const labels = (q: string) => read(q).parts.map((p) => `${p.kind}:${p.label}`);
const dateOf = (q: string) => {
  const d = read(q).parts.find((p): p is Extract<Part, { kind: "date" }> => p.kind === "date");
  return d ? [d.from, d.to, d.label] : null;
};

describe("reading a search", () => {
  it("takes the issue's own example apart", () => {
    const r = read("Anna in Edinburgh last summer, sunset");
    expect(r.parts.map((p) => `${p.kind}:${p.label}`)).toEqual([
      "person:Anna",
      "place:Edinburgh",
      "date:Summer 2026",
    ]);
    expect(r.rest).toBe("sunset");
    expect(dateOf("last summer")).toEqual(["2026-06-01", "2026-08-31", "Summer 2026"]);
  });

  describe("people", () => {
    it("are matched whole-word and without regard to case", () => {
      expect(labels("ANNA")).toEqual(["person:Anna"]);
      expect(labels("annabel")).toEqual([]);
      expect(labels("ben okafor")).toEqual(["person:Ben Okafor"]);
    });

    it("answer to a first name nobody else has, and to a possessive", () => {
      expect(labels("Ada")).toEqual(["person:Ada Lovelace"]);
      const r = read("Anna's birthday");
      expect(r.parts.map((p) => p.label)).toEqual(["Anna"]);
      expect(r.rest).toBe("birthday");
    });

    it("together, leave only what the photo shows", () => {
      const r = read("sunset with Anna and Ben");
      expect(r.parts.map((p) => p.label)).toEqual(["Anna", "Ben Okafor"]);
      expect(r.rest).toBe("sunset");
      expect(read("Anna or Ben").rest).toBe("");
    });
  });

  describe("places", () => {
    it("are matched by name, by the name before its comma, and by country", () => {
      expect(read("Edinburgh, United Kingdom").parts).toMatchObject([{ kind: "place", ids: [10] }]);
      expect(read("edinburgh").parts).toMatchObject([{ kind: "place", ids: [10], label: "Edinburgh" }]);
      expect(read("united kingdom").parts).toMatchObject([
        { kind: "place", ids: [10, 11], label: "United Kingdom" },
      ]);
    });

    it("come first when a person has the same name, with the person offered", () => {
      const r = read("Paris");
      expect(r.parts).toMatchObject([{ kind: "place", ids: [12] }]);
      expect(r.alternatives).toHaveLength(1);
      expect(r.alternatives[0]?.other).toMatchObject({ kind: "person", id: 3 });
    });
  });

  describe("dates", () => {
    it.each([
      ["2023", "2023-01-01", "2023-12-31", "2023"],
      ["2024-06", "2024-06-01", "2024-06-30", "June 2024"],
      ["2024-06-15", "2024-06-15", "2024-06-15", "2024-06-15"],
      ["2019-2021", "2019-01-01", "2021-12-31", "2019–2021"],
      ["june 2024", "2024-06-01", "2024-06-30", "June 2024"],
      ["Sept 2022", "2022-09-01", "2022-09-30", "September 2022"],
      ["may 2024", "2024-05-01", "2024-05-31", "May 2024"],
      ["summer 2023", "2023-06-01", "2023-08-31", "Summer 2023"],
      ["winter 2023", "2023-12-01", "2024-02-29", "Winter 2023"],
      ["autumn 2025", "2025-09-01", "2025-11-30", "Autumn 2025"],
      ["christmas 2023", "2023-12-24", "2023-12-26", "Christmas 2023"],
      ["last christmas", "2025-12-24", "2025-12-26", "Christmas 2025"],
      ["last winter", "2025-12-01", "2026-02-28", "Winter 2025"],
      ["this winter", "2026-12-01", "2027-02-28", "Winter 2026"],
      ["last month", "2026-08-01", "2026-08-31", "August 2026"],
      ["this year", "2026-01-01", "2026-12-31", "2026"],
      ["last year", "2025-01-01", "2025-12-31", "2025"],
      ["this week", "2026-09-21", "2026-09-27", "This week"],
      ["last week", "2026-09-14", "2026-09-20", "Last week"],
      ["yesterday", "2026-09-26", "2026-09-26", "Yesterday"],
      ["october", "2025-10-01", "2025-10-31", "October 2025"],
      ["march", "2026-03-01", "2026-03-31", "March 2026"],
    ])("%s", (q, from, to, label) => {
      expect(dateOf(q)).toEqual([from, to, label]);
      expect(read(q).rest).toBe("");
    });

    it.each([
      ["June 12 2024", "2024-06-12", "2024-06-12"],
      ["12 June 2024", "2024-06-12", "2024-06-12"],
      ["12th of June, 2024", "2024-06-12", "2024-06-12"],
      ["12 august", "2026-08-12", "2026-08-12"],
      ["october 3rd", "2025-10-03", "2025-10-03"],
      ["29 february", "2024-02-29", "2024-02-29"],
      ["since 2020", "2020-01-01", null],
      ["after 2020", "2021-01-01", null],
      ["before 2020", null, "2019-12-31"],
      ["before June 2024", null, "2024-05-31"],
      ["until 2021", null, "2021-12-31"],
      ["since last summer", "2026-06-01", null],
      ["2020 to 2023", "2020-01-01", "2023-12-31"],
      ["from 2020 to 2023", "2020-01-01", "2023-12-31"],
      ["from 2020 until 2023", "2020-01-01", "2023-12-31"],
      ["since 2020 until 2023", "2020-01-01", "2023-12-31"],
      ["after 2020 and before 2023", "2021-01-01", "2022-12-31"],
      ["between 2020 and 2023", "2020-01-01", "2023-12-31"],
      ["2020 - 2023", "2020-01-01", "2023-12-31"],
      ["july to august 2024", "2024-07-01", "2024-08-31"],
      ["july and august 2024", "2024-07-01", "2024-08-31"],
      ["november to february 2024", "2023-11-01", "2024-02-29"],
      ["november 2023 to february", "2023-11-01", "2024-02-29"],
      ["august to october", "2025-08-01", "2025-10-31"],
      ["may to july 2024", "2024-05-01", "2024-07-31"],
      ["jan to mar 2024", "2024-01-01", "2024-03-31"],
      ["in may", "2026-05-01", "2026-05-31"],
      // Not June the person, with a date after it.
      ["june to august 2024", "2024-06-01", "2024-08-31"],
      ["christmas last year", "2025-12-24", "2025-12-26"],
      ["october last year", "2025-10-01", "2025-10-31"],
    ])("in a phrase: %s", (q, from, to) => {
      expect(dateOf(q)?.slice(0, 2)).toEqual([from, to]);
      expect(read(q).rest).toBe("");
    });

    it("say which side of them was meant", () => {
      expect(dateOf("since 2020")?.[2]).toBe("Since 2020");
      expect(dateOf("july to august 2024")?.[2]).toBe("July 2024 – August 2024");
    });

    it("are not made one long range when nothing joins them", () => {
      const r = read("2021 beach 2023");
      expect(r.parts).toMatchObject([{ kind: "date", from: "2021-01-01", to: "2021-12-31" }]);
      expect(r.rest).toBe("beach 2023");
      // One within the other is the narrower; a month takes the year said.
      expect(dateOf("2024 beach july 2024")?.slice(0, 2)).toEqual(["2024-07-01", "2024-07-31"]);
      const july = read("july in London 2022");
      expect(july.parts.map((p) => p.label)).toEqual(["July 2022", "London"]);
      expect(july.rest).toBe("");
      expect(read("31 february 2024").parts).toMatchObject([{ kind: "date", label: "February 2024" }]);
    });

    it("leave words that only look like them", () => {
      for (const q of ["may the fourth", "christmas tree", "summer dress", "the fall of rome", "dec", "the march of the penguins"]) {
        expect(labels(q), q).toEqual([]);
      }
    });

    it("give way to a person of the same name when it is only a month", () => {
      const r = read("June");
      expect(r.parts).toMatchObject([{ kind: "person", id: 4 }]);
      expect(r.alternatives[0]?.other).toMatchObject({ kind: "date", label: "June 2026" });
      expect(labels("june 2024")).toEqual(["date:June 2024"]);
    });
  });

  describe("gear", () => {
    it("is matched by name, by model, and a lens by its focal length", () => {
      expect(read("z 6").parts).toMatchObject([{ kind: "camera", values: ["Nikon Z 6"] }]);
      expect(read("ILCE-6400").parts).toMatchObject([{ kind: "camera", values: ["Sony ILCE-6400"] }]);
      expect(read("50mm").parts).toMatchObject([
        { kind: "lens", values: ["NIKKOR Z 50mm f/1.8 S", "FE 50mm F1.8"] },
      ]);
    });
  });

  describe("genres and conditions", () => {
    it("are taken where they plainly are one", () => {
      expect(labels("portrait 2024")).toEqual(["genre:portrait", "date:2024"]);
      expect(labels("street photography in London")).toEqual(["genre:street", "place:London"]);
      expect(read("street photography in London").rest).toBe("");
      expect(labels("portraits of Anna")).toEqual(["genre:portrait", "person:Anna"]);
      expect(labels("Anna, golden hour")).toEqual(["person:Anna", "condition:golden hour"]);
      expect(labels("landscape")).toEqual(["genre:landscape"]);
    });

    it("stay part of a description", () => {
      for (const q of ["busy street at night", "golden hour beach", "portrait of a dog in the snow"]) {
        const r = read(q);
        expect(r.parts, q).toEqual([]);
        expect(r.rest, q).toBe(q);
      }
    });
  });

  it("leaves text it does not know alone", () => {
    const r = read("golden retriever on a beach");
    expect(r.parts).toEqual([]);
    expect(r.rest).toBe("golden retriever on a beach");
    expect(read("").parts).toEqual([]);
  });

  it("drops the words that only asked for photos", () => {
    const r = read("show me photos of Anna from 2023");
    expect(r.parts.map((p) => p.kind)).toEqual(["person", "date"]);
    expect(r.rest).toBe("");
  });
});

describe("a reading in the filter", () => {
  it("joins what is already chosen, and comes back out without touching it", () => {
    const before = { ...EMPTY_FILTER, personIds: [2], dateFrom: "2020-01-01", dateTo: "2020-12-31" };
    const r = read("Anna and Ben in United Kingdom 2023");
    const { filter, applied } = applyReading(before, r);
    expect(filter.personIds).toEqual([2, 1]);
    expect(filter.placeIds).toEqual([10, 11]);
    expect([filter.dateFrom, filter.dateTo]).toEqual(["2023-01-01", "2023-12-31"]);
    expect(applied.personIds).toEqual([1]);
    expect(applied.groups).toEqual([{ label: "United Kingdom", placeIds: [10, 11] }]);

    const after = withoutReading(filter, applied);
    expect(after.personIds).toEqual([2]);
    expect(after.placeIds).toEqual([]);
    expect([after.dateFrom, after.dateTo]).toEqual(["2020-01-01", "2020-12-31"]);
  });

  it("makes several dates one range", () => {
    const { filter } = applyReading(EMPTY_FILTER, read("summer 2023 and summer 2024"));
    expect([filter.dateFrom, filter.dateTo]).toEqual(["2023-06-01", "2024-08-31"]);
  });

  it("leaves dates changed since alone", () => {
    const { filter, applied } = applyReading(EMPTY_FILTER, read("2023"));
    const moved = { ...filter, dateTo: "2023-06-30" };
    expect(withoutReading(moved, applied).dateTo).toBe("2023-06-30");
  });
});

describe("reading a search in other languages", () => {
  afterEach(async () => {
    await setLocale("en");
  });
  const range = (q: string) => dateOf(q)?.slice(0, 2);

  it("reads German dates, joining words and months", async () => {
    await setLocale("de");
    expect(range("letzten Sommer")).toEqual(["2026-06-01", "2026-08-31"]);
    expect(range("Weihnachten 2024")).toEqual(["2024-12-24", "2024-12-26"]);
    expect(range("März 2025")).toEqual(["2025-03-01", "2025-03-31"]);
    const r = read("Fotos von Anna in Edinburgh gestern");
    expect(r.parts.map((p) => p.kind)).toEqual(["person", "place", "date"]);
    expect(r.rest).toBe("");
  });

  it("reads French with the adjective after its noun, and elisions", async () => {
    await setLocale("fr");
    expect(range("l'été dernier")).toEqual(["2026-06-01", "2026-08-31"]);
    expect(range("la semaine dernière")).toEqual(["2026-09-14", "2026-09-20"]);
    expect(range("aout 2024")).toEqual(["2024-08-01", "2024-08-31"]);
    expect(labels("photos d'Anna")).toEqual(["person:Anna"]);
  });

  it("reads Spanish the same way", async () => {
    await setLocale("es");
    expect(range("el verano pasado")).toEqual(["2026-06-01", "2026-08-31"]);
    expect(range("este año")).toEqual(["2026-01-01", "2026-12-31"]);
    expect(read("fotos de Anna en París, atardecer").rest).toBe("atardecer");
  });

  it("reads Japanese without spaces", async () => {
    await setLocale("ja");
    // The summer of last year — not the latest summer, as English "last summer" is.
    expect(range("去年の夏")).toEqual(["2025-06-01", "2025-08-31"]);
    expect(range("今年の冬")?.[0]).toBe("2026-12-01");
    expect(range("去年")).toEqual(["2025-01-01", "2025-12-31"]);
    expect(range("先週")).toEqual(["2026-09-14", "2026-09-20"]);
    expect(range("2024年6月")).toEqual(["2024-06-01", "2024-06-30"]);
    const r = read("去年の夏のAnnaの写真");
    expect(r.parts.map((p) => p.kind)).toEqual(["date", "person"]);
  });

  it("reads one side of a date, days and ranges in each language", async () => {
    const cases: Record<string, [string, string | null, string | null][]> = {
      de: [
        ["seit 2020", "2020-01-01", null],
        ["nach 2020", "2021-01-01", null],
        ["vor 2020", null, "2019-12-31"],
        ["bis 2021", null, "2021-12-31"],
        ["12. Juni 2024", "2024-06-12", "2024-06-12"],
        ["von 2020 bis 2023", "2020-01-01", "2023-12-31"],
        ["zwischen 2020 und 2023", "2020-01-01", "2023-12-31"],
        ["Juli bis August 2024", "2024-07-01", "2024-08-31"],
        ["im Mai", "2026-05-01", "2026-05-31"],
        ["seit letztem Jahr", "2025-01-01", null],
      ],
      fr: [
        ["depuis 2020", "2020-01-01", null],
        ["après 2020", "2021-01-01", null],
        ["avant l'été 2023", null, "2023-05-31"],
        ["jusqu'en 2021", null, "2021-12-31"],
        ["1er juin 2024", "2024-06-01", "2024-06-01"],
        ["de 2020 à 2023", "2020-01-01", "2023-12-31"],
        ["l'an dernier", "2025-01-01", "2025-12-31"],
        ["entre 2020 et 2023", "2020-01-01", "2023-12-31"],
        ["juillet et août 2024", "2024-07-01", "2024-08-31"],
      ],
      es: [
        ["desde 2020", "2020-01-01", null],
        ["después de 2020", "2021-01-01", null],
        ["antes de 2020", null, "2019-12-31"],
        ["hasta 2021", null, "2021-12-31"],
        ["12 de junio de 2024", "2024-06-12", "2024-06-12"],
        ["julio de 2024", "2024-07-01", "2024-07-31"],
        ["de 2020 a 2023", "2020-01-01", "2023-12-31"],
        ["entre julio y agosto de 2024", "2024-07-01", "2024-08-31"],
      ],
      ja: [
        ["2020年以降", "2020-01-01", null],
        ["2020年より後", "2021-01-01", null],
        ["2020年より前", null, "2019-12-31"],
        ["2021年まで", null, "2021-12-31"],
        ["2024年6月12日", "2024-06-12", "2024-06-12"],
        ["2020年から2023年", "2020-01-01", "2023-12-31"],
        ["2020年から2023年まで", "2020-01-01", "2023-12-31"],
        ["2024-06-12", "2024-06-12", "2024-06-12"],
        ["2020年〜2023年", "2020-01-01", "2023-12-31"],
      ],
    };
    for (const [locale, list] of Object.entries(cases)) {
      await setLocale(locale as "de");
      for (const [q, from, to] of list) {
        expect(range(q), q).toEqual([from, to]);
        expect(read(q).rest, q).toBe("");
      }
    }
  });

  it("reads names that hold a joining word, and countries, in each language", async () => {
    const V: Vocabulary = {
      ...VOCAB,
      people: [{ id: 6, name: "山田 花子" }],
      places: [
        { id: 20, name: "Palma de Mallorca, Spain", country: "Spain" },
        { id: 21, name: "Frankfurt am Main, Germany", country: "Germany" },
      ],
    };
    for (const [locale, q, found] of [
      ["es", "fotos de Palma de Mallorca", { ids: [20] }],
      ["es", "España", { ids: [20] }],
      ["de", "Frankfurt am Main", { ids: [21] }],
      ["de", "nach Deutschland", { ids: [21] }],
      ["ja", "山田花子の写真", { id: 6 }],
      ["ja", "ILCE-6400", { values: ["Sony ILCE-6400"] }],
    ] as const) {
      await setLocale(locale);
      const r = readQuery(q, V, NOW);
      expect(r.parts, q).toMatchObject([found]);
      expect(r.rest, q).toBe("");
    }
  });

  it("does not take an ordinary word for a short month name", async () => {
    for (const [locale, q] of [["es", "puesta de sol en el mar"], ["fr", "sept chats"], ["de", "Jan"]] as const) {
      await setLocale(locale);
      expect(labels(q), q).toEqual([]);
    }
  });

  it("does not show who or where was turned away, in each language", async () => {
    const cases: Record<string, string[]> = {
      de: ["Strand ohne Anna", "nicht in Edinburgh", "kein Paris", "Strand nicht 2023"],
      fr: ["plage sans Anna", "pas Edinburgh", "sauf Anna et Ben", "plage pas 2023"],
      es: ["playa sin Anna", "no en Edinburgh", "excepto Anna y Ben", "playa no 2023"],
      ja: ["Anna以外", "Annaなし", "AnnaとBen以外", "2023年以外"],
    };
    for (const [locale, list] of Object.entries(cases)) {
      await setLocale(locale as "de");
      for (const q of list) {
        expect(read(q).parts, q).toEqual([]);
        expect(read(q).rest.replace(/ /g, ""), q).toBe(q.replace(/ /g, ""));
      }
    }
  });

  it("keeps English working whatever the language", async () => {
    await setLocale("de");
    expect(range("last summer")).toEqual(["2026-06-01", "2026-08-31"]);
    // …without reading English as if it put "this" after its noun.
    await setLocale("en");
    expect(labels("June this year")).toEqual(["person:June", "date:2026"]);
  });

  it("shows back what was typed, not the words it read", async () => {
    await setLocale("de");
    expect(read("letzten Sommer").parts[0]?.text).toBe("letzten Sommer");
    await setLocale("ja");
    expect(read("先週 夕焼け").parts[0]?.text).toBe("先週");
    expect(read("先週 夕焼け").rest).toBe("夕焼け");
  });
});

describe("leaving things out", () => {
  const V: Vocabulary = { ...VOCAB, keywords: ["clouds", "dog", "sky", "landscape"] };
  const readV = (q: string) => readQuery(q, V, NOW);
  const parts = (q: string) =>
    readV(q).parts.map((p) => (p.kind === "exclude" ? `${p.facet}:${p.label}` : `${p.kind}:${p.label}`));

  it("reads a keyword after a negation as one to leave out", () => {
    const r = readV("sunset, not clouds");
    expect(parts("sunset, not clouds")).toEqual(["subject:not clouds"]);
    expect(r.rest).toBe("sunset");
    expect(parts("without dog")).toEqual(["subject:not dog"]);
  });

  it("leaves a person, place or date turned away as typed, rather than asking for it", () => {
    for (const q of ["beach without Anna", "not Edinburgh", "beach not 2023", "without Anna and Ben", "not in London", "not portraits"]) {
      expect(readV(q).parts, q).toEqual([]);
      expect(readV(q).rest, q).toBe(q);
    }
    expect(parts("London, not Anna")).toEqual(["place:London"]);
    expect(parts("Anna without Ben")).toEqual(["person:Anna"]);
    expect(parts("not the clouds")).toEqual(["subject:not clouds"]);
  });

  it("takes a dash as a negation", () => {
    const r = readV("-clouds beach");
    expect(parts("-clouds beach")).toEqual(["subject:not clouds"]);
    expect(r.rest).toBe("beach");
  });

  it("leaves out genres and conditions too, a genre first when a word is both", () => {
    expect(parts("not golden hour")).toEqual(["condition:not golden hour"]);
    expect(parts("no landscape")).toEqual(["genre:not landscape"]);
  });

  it("knows a tag by its name in the interface's language", async () => {
    for (const [locale, q] of [["fr", "sans chien"], ["es", "sin perro"], ["de", "ohne Hund"]] as const) {
      await setLocale(locale);
      expect(readV(q).parts, q).toMatchObject([{ kind: "exclude", value: "dog" }]);
    }
    await setLocale("en");
  });

  it("leaves a keyword said plainly to content search", () => {
    const r = readV("clouds over the sea");
    expect(r.parts).toEqual([]);
    expect(r.rest).toBe("clouds over the sea");
  });

  it("goes into the filter and comes back out whole", () => {
    const r = readV("Anna, not clouds, -landscape");
    const { filter, applied } = applyReading(EMPTY_FILTER, r);
    expect(filter.excludeSubjects).toEqual(["clouds"]);
    expect(filter.excludeGenres).toEqual(["landscape"]);
    expect(filter.personIds).toEqual([1]);
    const back = withoutReading(filter, applied);
    expect(back.excludeSubjects).toEqual([]);
    expect(back.excludeGenres).toEqual([]);
    expect(back.personIds).toEqual([]);
  });
});
