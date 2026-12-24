import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { wordsAt } from "../src/ui/page";
import { langFrom, WORDS } from "../src/ui/text";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

it("takes the address, then the kept choice, then the browser, then English", () => {
  expect(langFrom("tr", "en", ["en-US"])).toBe("tr");
  expect(langFrom(null, "en", ["tr-TR"])).toBe("en");
  expect(langFrom("de", null, ["tr-TR", "en"])).toBe("tr");
  expect(langFrom(null, null, ["de-DE", "en-GB", "tr"])).toBe("en");
  expect(langFrom(null, null, ["de-DE"])).toBe("en");
});

it("says in index.html exactly what the English table says, for every name it gives", () => {
  const found = [...html.matchAll(/<(\w+)[^>]*\sdata-t="([^"]+)"[^>]*>([^<]*)<\/\1>/g)];
  expect(found.length).toBe(html.match(/\sdata-t="/g)!.length); // nothing with elements inside: translating would drop them
  for (const [, , name, words] of found) {
    expect(wordsAt(WORDS.en, name!), name).toBe(words);
    expect(typeof wordsAt(WORDS.tr, name!), name).toBe("string");
  }
  for (const [, words, name] of html.matchAll(/aria-label="([^"]*)" data-t-aria="([^"]+)"/g)) expect(wordsAt(WORDS.en, name!), name).toBe(words);
});

it("leaves no word of the page out of the tables", () => {
  const body = html.slice(html.indexOf("<body>"));
  const loose = body
    .replace(/<(\w+)[^>]*\sdata-t="[^"]+"[^>]*>[^<]*<\/\1>/g, "")
    .replace(/<[^>]+>/g, "\n")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => /\p{L}{2}/u.test(s));
  expect(loose).toEqual(["Skyfall"]);
});
