/**
 * Walks the real import graphs (source and built) to prove the entry-point
 * split: `.` reaches only `effect` and effect-parse, never `Sources.ts`,
 * `Xml.ts`, `Yaml.ts`, `Csl.ts` or an `effect` platform module
 * (`fixtures/forbidden-effect-modules.mjs`); `./Record` and `./Identifiers`
 * reach only `effect`; `./Xml` and `./Csl` add only `effect/encoding/Xml`;
 * `./Yaml` adds only `effect/encoding/Yaml`.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as Array from "effect/Array";
import * as Function from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import ts from "typescript";
import { describe, expect, it } from "vite-plus/test";
import { expectSome } from "./assert.ts";
import {
  FORBIDDEN_DIRECTORIES,
  FORBIDDEN_ENCODING_MODULES,
  FORBIDDEN_SPECIFIER,
} from "./fixtures/forbidden-effect-modules.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");

/**
 * Module specifiers of `file`, read off the AST. Type-only imports count: an
 * `import type … from "effect/http"` emits no runtime edge, but it
 * still makes the published `.d.ts` unresolvable without that surface.
 */
const specifiersOf = (file: string): ReadonlyArray<string> => {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: Array<string> = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

/** Code-unit order, the order a bare `Array.prototype.sort()` gives strings. */
const sorted = (items: Iterable<string>): ReadonlyArray<string> =>
  Array.sortWith(Array.fromIterable(items), Function.identity, Order.String);

const resolveRelative = (from: string, specifier: string): Option.Option<string> => {
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [base.replace(/\.js$/, ".ts"), base, `${base}.ts`];
  return Array.findFirst(
    candidates,
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
};

/** The public modules: every PascalCase file of `src/`. */
const MODULES = sorted(
  Array.filterMap(fs.readdirSync(SRC), (file) =>
    Result.fromOption(
      Option.map(String.match(/^([A-Z]\w*)\.ts$/)(file), (match) => match[1] ?? ""),
      () => file,
    ),
  ),
);

/** Modules left out of the root entry, for what they import. */
const OWN_ENTRY = HashSet.make("Sources", "Xml", "Yaml", "Csl");

/** Each published subpath and its file, less the extension; the last four are deprecated. */
const ENTRIES: Record.ReadonlyRecord<string, string> = {
  ".": "index",
  ...Record.fromEntries(Array.map(MODULES, (name) => [`./${name}`, name] as const)),
  "./rdf": "rdf/index",
  "./record": "record/index",
  "./sources": "sources/index",
  "./xml": "xml/index",
  "./yaml": "yaml/index",
};

interface Graph {
  /** Files reached, relative to `dir`. */
  readonly modules: ReadonlyArray<string>;
  /** Bare specifiers reached, each mapped to the chain of files that reached it. */
  readonly externals: ReadonlyArray<readonly [string, ReadonlyArray<string>]>;
}

/** Walks the transitive import graph from `entry`, recording how each external was reached. */
const graphFrom = (entry: string, dir: string): Graph => {
  const modules = MutableHashSet.empty<string>();
  const externals = MutableHashMap.empty<string, ReadonlyArray<string>>();
  const walk = (file: string, trail: ReadonlyArray<string>): void => {
    if (MutableHashSet.has(modules, file)) return;
    MutableHashSet.add(modules, file);
    const here = [...trail, path.relative(dir, file)];
    Array.forEach(specifiersOf(file), (specifier) => {
      if (!specifier.startsWith(".")) {
        if (!MutableHashMap.has(externals, specifier)) {
          MutableHashMap.set(externals, specifier, here);
        }
        return;
      }
      // An unresolvable relative import is a broken graph, not a pass.
      const resolved = expectSome(
        resolveRelative(file, specifier),
        `a resolution of "${specifier}", imported by ${path.relative(dir, file)}`,
      );
      walk(resolved, here);
    });
  };
  walk(entry, []);
  return {
    modules: sorted(Array.map(Array.fromIterable(modules), (file) => path.relative(dir, file))),
    externals: Array.fromIterable(externals),
  };
};

/** The root entry's one dependency besides `effect`: the BibTeX scanner's combinators. */
const EFFECT_PARSE = "@thomasfosterau/effect-parse";

/** Matches effect-parse and every subpath of it, for the module-resolution hook. */
const EFFECT_PARSE_PATTERN = "^@thomasfosterau/effect-parse(?:/|$)";

/** Bare specifiers in `graph` other than `effect` and its modules. */
const nonEffect = (graph: Graph): ReadonlyArray<string> =>
  Array.filter(
    Array.map(graph.externals, ([specifier]) => specifier),
    (specifier) => specifier !== "effect" && !specifier.startsWith("effect/"),
  );

const unstable = (graph: Graph): ReadonlyArray<string> =>
  sorted(
    Array.map(
      Array.filter(graph.externals, ([specifier]) => FORBIDDEN_SPECIFIER.test(specifier)),
      ([specifier, trail]) => `${specifier} via ${trail.join(" -> ")}`,
    ),
  );

describe("root entry point", () => {
  const root = graphFrom(path.join(SRC, "index.ts"), SRC);
  const sources = graphFrom(path.join(SRC, "Sources.ts"), SRC);

  it("resolves no formerly-unstable effect surface at all", () => {
    expect(unstable(root)).toEqual([]);
  });

  it("resolves only `effect` modules and effect-parse subpaths", () => {
    expect(
      nonEffect(root).filter((specifier) => !specifier.startsWith(`${EFFECT_PARSE}/`)),
    ).toEqual([]);
  });

  // The subpaths, not the barrel: the barrel loads every effect-parse module
  // (the binary, bit and streaming parsers included) for the three the
  // scanner uses.
  it("imports effect-parse through its subpaths, never its root barrel", () => {
    expect(nonEffect(root)).not.toContain(EFFECT_PARSE);
    expect(nonEffect(root)).toContain(`${EFFECT_PARSE}/Parser`);
  });

  it("reaches nothing but stable `effect` modules through effect-parse", () => {
    const entry = createRequire(import.meta.url).resolve(EFFECT_PARSE);
    const graph = graphFrom(entry, path.dirname(entry));
    expect(graph.modules.length).toBeGreaterThan(1);
    expect(unstable(graph)).toEqual([]);
    expect(nonEffect(graph)).toEqual([]);
  });

  it("reaches no lookup, XML, YAML, CSL or RDF module", () => {
    expect(
      Array.filter(root.modules, (module) =>
        /^(?:sources\/|xml\/|yaml\/|csl\/|rdf\/|Sources|Xml|Yaml|Csl)/.test(module),
      ),
    ).toEqual([]);
  });

  /**
   * The control. Without it every assertion above could pass because the
   * walker stopped finding imports rather than because the property holds.
   * The sources barrel genuinely does reach `effect/http`, so a
   * walker that cannot see it here cannot be trusted to see it above.
   */
  it("is checked by a walker that does detect the HTTP surface (control: `./Sources`)", () => {
    expect(unstable(sources).join("\n")).toContain("effect/http");
    expect(sources.modules.filter((module) => module.startsWith("sources/"))).not.toEqual([]);
  });

  it("exports one namespace per pure module, each the module its subpath imports", async () => {
    const index = await import("@thomasfosterau/effect-bib");
    expect(sorted(Record.keys(index))).toEqual(
      Array.filter(MODULES, (name) => !HashSet.has(OWN_ENTRY, name)),
    );
    const { fromCslJson } = await import("@thomasfosterau/effect-bib/Record");
    expect(index.Record.fromCslJson).toBe(fromCslJson);
  });

  // `Parse.ts` names its exports, so the readers' shared internals stay out.
  it("keeps the readers' internals out of `Parse`", async () => {
    expect(sorted(Record.keys(await import("@thomasfosterau/effect-bib/Parse")))).toEqual([
      "ImportFormat",
      "MAX_INPUT_LENGTH",
      "MAX_RECORDS",
      "ParseMode",
      "SkipReason",
      "detectFormat",
      "parseBibliographicFile",
      "parseBibtex",
      "parseCslYaml",
      "parseCsv",
      "parseMedline",
      "parseRefer",
      "parseRis",
      "parseZoteroJson",
    ]);
  });
});

describe("record entry points", () => {
  const record = graphFrom(path.join(SRC, "Record.ts"), SRC);
  const identifiers = graphFrom(path.join(SRC, "Identifiers.ts"), SRC);

  it("reach neither the parsers nor the lookups", () => {
    expect(record.modules).toEqual(["Identifiers.ts", "Record.ts", "limits.ts"]);
    expect(identifiers.modules).toEqual(["Identifiers.ts"]);
  });
});

describe("modules that need no effect-parse", () => {
  it.each(["Dedup", "Embedded", "Highlights", "Identifiers", "Record", "Render"])(
    "%s resolves stable `effect` modules and nothing else",
    (name) => {
      const graph = graphFrom(path.join(SRC, `${name}.ts`), SRC);
      expect(nonEffect(graph)).toEqual([]);
      expect(unstable(graph)).toEqual([]);
    },
  );
});

describe("deprecated entry points", () => {
  it("re-export the modules that replace them", async () => {
    const [record, sources, xml, yaml] = await Promise.all([
      import("@thomasfosterau/effect-bib/record"),
      import("@thomasfosterau/effect-bib/sources"),
      import("@thomasfosterau/effect-bib/xml"),
      import("@thomasfosterau/effect-bib/yaml"),
    ]);
    // The same bindings, not copies: a schema or brand from one entry is the other's.
    expect({ ...record }).toEqual({
      ...(await import("@thomasfosterau/effect-bib/Identifiers")),
      ...(await import("@thomasfosterau/effect-bib/Record")),
    });
    expect({ ...sources }).toEqual({ ...(await import("@thomasfosterau/effect-bib/Sources")) });
    expect({ ...xml }).toEqual({ ...(await import("@thomasfosterau/effect-bib/Xml")) });
    expect({ ...yaml }).toEqual({ ...(await import("@thomasfosterau/effect-bib/Yaml")) });
  });
});

describe("sources entry point", () => {
  it("exports the service, its layers, the per-source lookups and the error channel", async () => {
    const sources = await import("@thomasfosterau/effect-bib/Sources");
    expect(sorted(Record.keys(sources))).toEqual([
      "BiblioLookup",
      "CrossrefResponse",
      "InvalidIdentifier",
      "LookupFailed",
      "LookupFailureReason",
      "LookupSource",
      "OpenAlexSearchResponse",
      "OpenAlexWork",
      "OpenLibraryAuthor",
      "OpenLibraryEdition",
      "RedirectReason",
      "RefusedUrl",
      "StatusReason",
      "TimeoutReason",
      "TooLargeReason",
      "TransportReason",
      "UnexpectedBodyReason",
      "biblioLookupClientLayer",
      "biblioLookupLayer",
      "lookupCrossrefByDoi",
      "lookupDoiCsl",
      "lookupOpenAlexByDoi",
      "lookupOpenLibraryByIsbn",
      "lookupWebPage",
      "normaliseCrossrefRecord",
      "normaliseOpenAlexRecord",
      "normaliseOpenLibraryRecord",
      "openLibraryAuthorKeys",
      "openLibraryAuthorName",
      "searchOpenAlexByTitle",
      "streamOpenAlexByTitle",
    ]);
  });
});

describe("xml entry point", () => {
  const xml = graphFrom(path.join(SRC, "Xml.ts"), SRC);

  // The control for the root's guard on `effect/encoding/Xml`, and the reason
  // this entry exists.
  it("reaches effect/encoding/Xml and no other formerly-unstable surface", () => {
    expect(sorted(Array.map(unstable(xml), (line) => line.split(" ")[0] ?? ""))).toEqual([
      "effect/encoding/Xml",
    ]);
  });

  it("reaches no `sources/` module", () => {
    expect(xml.modules.filter((module) => module.startsWith("sources/"))).toEqual([]);
  });

  it("exports the XML parsers and the format detector", async () => {
    const entry = await import("@thomasfosterau/effect-bib/Xml");
    expect(sorted(Record.keys(entry))).toEqual([
      "XmlImportFormat",
      "detectXmlFormat",
      "parseBibliographicXml",
      "parseEndnoteXml",
      "parseMods",
    ]);
  });
});

describe("yaml entry point", () => {
  const yaml = graphFrom(path.join(SRC, "Yaml.ts"), SRC);

  it("reaches effect/encoding/Yaml and no other formerly-unstable surface", () => {
    expect(sorted(Array.map(unstable(yaml), (line) => line.split(" ")[0] ?? ""))).toEqual([
      "effect/encoding/Yaml",
    ]);
  });

  it("reaches no `sources/` module", () => {
    expect(yaml.modules.filter((module) => module.startsWith("sources/"))).toEqual([]);
  });

  it("exports the CFF and Hayagriva readers and writers, the dispatcher and the format detector", async () => {
    const entry = await import("@thomasfosterau/effect-bib/Yaml");
    expect(sorted(Record.keys(entry))).toEqual([
      "YamlImportFormat",
      "detectYamlFormat",
      "parseBibliographicYaml",
      "parseCff",
      "parseHayagriva",
      "toCff",
      "toHayagriva",
    ]);
  });
});

describe("csl entry point", () => {
  const csl = graphFrom(path.join(SRC, "Csl.ts"), SRC);

  // The control for the root's guard on `effect/encoding/Xml`, and the reason
  // this entry exists.
  it("reaches effect/encoding/Xml and no other formerly-unstable surface", () => {
    expect(sorted(Array.map(unstable(csl), (line) => line.split(" ")[0] ?? ""))).toEqual([
      "effect/encoding/Xml",
    ]);
  });

  it("reaches no `sources/` module", () => {
    expect(csl.modules.filter((module) => module.startsWith("sources/"))).toEqual([]);
  });

  it("exports the CSL style processor, the locale loader and the AST", async () => {
    const entry = await import("@thomasfosterau/effect-bib/Csl");
    expect(sorted(Record.keys(entry))).toEqual([
      "CslGivenNameRule",
      "CslLocale",
      "CslPageRangeFormat",
      "CslStyle",
      "CslTextCase",
      "CslXmlError",
      "enCslLocale",
    ]);
  });
});

describe("rdf entry point", () => {
  const rdf = graphFrom(path.join(SRC, "rdf/index.ts"), SRC);

  it("reaches effect-rdf and, through the DOI lookups, effect/http", () => {
    expect(
      Array.some(nonEffect(rdf), (specifier) => specifier.startsWith("@thomasfosterau/effect-rdf")),
    ).toBe(true);
    expect(unstable(rdf).some((line) => line.startsWith("effect/http"))).toBe(true);
  });

  it("exports the six namespaces", async () => {
    const entry = await import("@thomasfosterau/effect-bib/rdf");
    expect(sorted(Record.keys(entry))).toEqual([
      "Dataset",
      "Doi",
      "Embedded",
      "Shacl",
      "Vocab",
      "Zotero",
    ]);
  });
});

describe("package exports map", () => {
  // The two exports maps stay raw, so `toEqual` below sees every condition
  // in them rather than only the ones a schema would keep.
  const manifest = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Struct({
        exports: Schema.Unknown,
        publishConfig: Schema.Struct({ exports: Schema.Unknown }),
        dependencies: Schema.optional(Schema.Unknown),
        peerDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
        peerDependenciesMeta: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
  )(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

  it("gives every module a subpath of its name, in the workspace and in dist/", () => {
    expect(manifest.exports).toEqual(Record.map(ENTRIES, (file) => `./src/${file}.ts`));
    expect(manifest.publishConfig.exports).toEqual(
      Record.map(ENTRIES, (file) => ({
        types: `./dist/${file}.d.ts`,
        default: `./dist/${file}.js`,
      })),
    );
  });

  // An optional peer, not a dependency: a `./Record` consumer installs no
  // effect-parse, and one that has its own shares the copy.
  it("declares effect-parse as an optional peer and not as a dependency", () => {
    expect(manifest.dependencies).toBeUndefined();
    expect(Record.keys(manifest.peerDependencies ?? {})).toContain(EFFECT_PARSE);
    expect(manifest.peerDependenciesMeta?.[EFFECT_PARSE]).toEqual({ optional: true });
  });
});

/**
 * The end-to-end statement, and the one that does not depend on the walker
 * above being right: load the built entry in a process where
 * the former `effect/unstable/*` modules (`effect/http`, ...) cannot be resolved at all.
 */
const loadWithoutUnstable = (entry: string, env: Record.ReadonlyRecord<string, string> = {}) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      fileURLToPath(new URL("./fixtures/forbid-http-peer.mjs", import.meta.url)),
      "--input-type=module",
      "-e",
      // The entry arrives as an argument, so no path is spliced into the code.
      `await import(process.argv[1]); console.log("LOADED")`,
      entry,
    ],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } },
  );

/** The same, with effect-parse unresolvable too. */
const loadWithoutEffectParse = (entry: string) =>
  loadWithoutUnstable(entry, { FORBID_ALSO: EFFECT_PARSE_PATTERN });

/**
 * `tsc` emits one file per module and only rewrites the `.ts` extensions, so
 * the source graph above is the built graph. This re-checks it on the
 * artifact anyway, because that is what actually ships. The `test:unit` and
 * `test:coverage` tasks depend on `build`, so `vp run` always has `dist/`
 * here. A bare `vp test` may not, and there the cases are reported as
 * skipped rather than silently passing; under `CI` they run regardless, so a
 * missing `dist/` fails instead of skipping.
 */
describe("built artifact", () => {
  const built = path.join(DIST, "index.js");
  const unbuilt = !fs.existsSync(built) && process.env["CI"] === undefined;

  it.skipIf(unbuilt)("ships a root entry that resolves no unstable effect surface", () => {
    expect(unstable(graphFrom(built, DIST))).toEqual([]);
  });

  it.skipIf(unbuilt)("ships a yaml entry that resolves only effect/encoding/Yaml", () => {
    const yaml = graphFrom(path.join(DIST, "Yaml.js"), DIST);
    expect(sorted(Array.map(unstable(yaml), (line) => line.split(" ")[0] ?? ""))).toEqual([
      "effect/encoding/Yaml",
    ]);
  });

  it.skipIf(unbuilt)("ships declarations for every entry point", () => {
    const missing = Array.filter(
      Array.flatMap(Record.values(ENTRIES), (file) => [`${file}.js`, `${file}.d.ts`]),
      (file) => !fs.existsSync(path.join(DIST, file)),
    );
    expect(missing, "dist/ files missing").toEqual([]);
  });

  it.skipIf(unbuilt)("loads the root entry with effect/http and its siblings unresolvable", () => {
    const result = loadWithoutUnstable(built);
    expect(`${result.stdout}${result.stderr}`).toContain("LOADED");
    expect(result.status).toBe(0);
  });

  it.skipIf(unbuilt)("loads the record entry with effect-parse unresolvable", () => {
    const result = loadWithoutEffectParse(path.join(DIST, "Record.js"));
    expect(`${result.stdout}${result.stderr}`).toContain("LOADED");
    expect(result.status).toBe(0);
  });

  it.skipIf(unbuilt)("is checked by hooks that do block effect-parse (control: root)", () => {
    const result = loadWithoutEffectParse(built);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain(`FORBIDDEN_PEER:${EFFECT_PARSE}/`);
    expect(output).not.toContain("LOADED");
    expect(result.status).not.toBe(0);
  });

  it.skipIf(unbuilt)("is checked by hooks that do block the sources entry (control)", () => {
    const result = loadWithoutUnstable(path.join(DIST, "Sources.js"));
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain("FORBIDDEN_PEER:effect/http");
    expect(output).not.toContain("LOADED");
    expect(result.status).not.toBe(0);
  });
});

/** The immediate subdirectory names of `dir`. */
const subdirectories = (dir: string): ReadonlyArray<string> =>
  sorted(
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );

/**
 * The forbidden set is a hand-kept list, so check it against the installed
 * `effect`: every directory of `effect/` except `encoding`, `testing` and
 * `internal` must be on it, and so must every `effect/encoding` module other
 * than the four that were always stable. A new directory or module in a later
 * release fails here rather than slipping past the guard.
 */
describe("forbidden effect module list", () => {
  const dist = path.join(
    path.dirname(createRequire(import.meta.url).resolve("effect/package.json")),
    "dist",
  );
  const STABLE_ENCODING = HashSet.make("Base64", "Base64Url", "Hex", "EncodingError", "index");

  it("covers every effect directory except encoding, testing and internal", () => {
    const expected = subdirectories(dist).filter(
      (name) => !["encoding", "testing", "internal"].includes(name),
    );
    // Containment, not equality: the list also names directories later 4.x
    // releases added, so it holds on every `effect` the peer range admits.
    expect(Array.difference(expected, FORBIDDEN_DIRECTORIES)).toEqual([]);
  });

  it("covers every effect/encoding module that was unstable", () => {
    const expected = sorted(
      fs
        .readdirSync(path.join(dist, "encoding"))
        .filter((name) => name.endsWith(".js") && !name.endsWith(".map"))
        .map((name) => name.replace(/\.js$/, ""))
        .filter((name) => !HashSet.has(STABLE_ENCODING, name)),
    );
    expect(Array.difference(expected, FORBIDDEN_ENCODING_MODULES)).toEqual([]);
  });

  it("matches the forbidden modules and leaves the stable ones alone", () => {
    const forbidden = [
      "effect/http",
      "effect/http/HttpClient",
      "effect/http-api/HttpApi",
      "effect/encoding/Yaml",
    ];
    const allowed = [
      "effect",
      "effect/Schema",
      "effect/Option",
      "effect/encoding/Base64",
      "effect/encoding",
      "effect/testing",
      "effect/httpx",
    ];
    expect(Array.filter(forbidden, (specifier) => !FORBIDDEN_SPECIFIER.test(specifier))).toEqual(
      [],
    );
    expect(Array.filter(allowed, (specifier) => FORBIDDEN_SPECIFIER.test(specifier))).toEqual([]);
  });
});
