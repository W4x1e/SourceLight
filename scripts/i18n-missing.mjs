/**
 * Which interface strings each language has not translated yet.
 *
 *   npm run i18n:missing          # a count per language and area
 *   npm run i18n:missing -- de    # ...and every missing German key, with its English
 *
 * A missing key is not a bug — the interface shows the English until it is
 * translated (docs/I18N.md) — so this is a to-do list, not a check, and it
 * never fails.
 */
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// The catalogues are TypeScript with extensionless imports, which Node alone
// cannot load; Vite can.
const load = async (path) => {
  const file = fileURLToPath(new URL(`../src/i18n/${path}/index.ts`, import.meta.url));
  return (await runnerImport(file, { configFile: false, logLevel: "error" })).module;
};

const LANGUAGES = ["de", "es", "fr", "ja"];
const detail = process.argv[2];
const { AREAS } = await load("en");

const show = (m) => (typeof m === "string" ? m : m.other);

for (const code of LANGUAGES) {
  if (detail && detail !== code) continue;
  const catalogue = (await load(code)).default;
  const rows = [];
  let missing = 0;
  let total = 0;
  for (const [area, strings] of Object.entries(AREAS)) {
    const keys = Object.keys(strings);
    const absent = keys.filter((k) => !(k in catalogue));
    total += keys.length;
    missing += absent.length;
    if (absent.length) rows.push(`  ${area.padEnd(10)} ${absent.length} of ${keys.length}`);
    if (detail) for (const k of absent) rows.push(`    ${k}  ${JSON.stringify(show(strings[k]))}`);
  }
  console.log(`${code}: ${missing ? `${missing} of ${total} missing` : `all ${total} translated`}`);
  for (const r of rows) console.log(r);
}
