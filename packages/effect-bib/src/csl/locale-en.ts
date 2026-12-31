/**
 * The built-in US-English CSL locale, written for this package.
 *
 * @module effect-bib/csl/locale-en
 * @since 0.9.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { CslLocale, CslTerm, CslTermForm, CslTermForms } from "./locale.ts";

/** Terms with one form: `name=text`, or `name=text|short form`. */
const PLAIN = `accessed=accessed
advance-online-publication=advance online publication|adv. online pub.
album=album
and others=and others
and=and
anonymous=anonymous|anon.
at=at
audio-recording=audio recording|au. rec.
available at=available at|avail. at
by=by
circa=circa|c.
cited=cited|cit.
et-al=et al.
film=film
forthcoming=forthcoming
from=from
henceforth=henceforth
ibid=ibid.
in press=in press
in=in
internet=internet
letter=letter
loc-cit=loc. cit.
no date=no date|n.d.
no-place=no place|n.p.
no-publisher=no publisher|n.p.
on=on
online=online
op-cit=op. cit.
original-work-published=original work published|orig. pub.
personal-communication=personal communication|pers. comm.
podcast=podcast
podcast-episode=podcast episode|podcast ep.
preprint=preprint
presented at=presented at the
radio-broadcast=radio broadcast|radio bdcst.
radio-series=radio series|radio ser.
radio-series-episode=radio series episode|radio ser. ep.
retrieved=retrieved
review-of=review of|rev. of
scale=scale
special-issue=special issue|spec. iss.
special-section=special section|spec. sec.
television-broadcast=television broadcast|TV bdcst.
television-series=television series|TV ser.
television-series-episode=television series episode|TV ser. ep.
video=video|vid.
working-paper=working paper|wkg. paper
ad= AD
bc= BC
bce= BCE
ce= CE
open-quote=“
close-quote=”
open-inner-quote=‘
close-inner-quote=’
page-range-delimiter=–
colon=:
comma=,
semicolon=;
season-01=spring
season-02=summer
season-03=autumn
season-04=winter
long-ordinal-01=first
long-ordinal-02=second
long-ordinal-03=third
long-ordinal-04=fourth
long-ordinal-05=fifth
long-ordinal-06=sixth
long-ordinal-07=seventh
long-ordinal-08=eighth
long-ordinal-09=ninth
long-ordinal-10=tenth
month-01=January|Jan.
month-02=February|Feb.
month-03=March|Mar.
month-04=April|Apr.
month-05=May|May
month-06=June|June
month-07=July|July
month-08=August|Aug.
month-09=September|Sept.
month-10=October|Oct.
month-11=November|Nov.
month-12=December|Dec.
ordinal=th
ordinal-01=st
ordinal-02=nd
ordinal-03=rd
ordinal-11=th
ordinal-12=th
ordinal-13=th`;

/** What a locator or a number counts: `name=one,several|short one,short several|symbol one,symbol several`. */
const COUNTED = `act=act,acts|act,acts
appendix=appendix,appendices|app.,apps.
article-locator=article,articles|art.,arts.
book=book,books|bk.,bks.
canon=canon,canons|can.,cann.
chapter=chapter,chapters|chap.,chaps.
column=column,columns|col.,cols.
elocation=location,locations|loc.,locs.
equation=equation,equations|eq.,eqs.
figure=figure,figures|fig.,figs.
folio=folio,folios|fol.,fols.
issue=number,numbers|no.,nos.
line=line,lines|l.,ll.
note=note,notes|n.,nn.
opus=opus,opera|op.,opp.
page=page,pages|p.,pp.
paragraph=paragraph,paragraphs|para.,paras.|¶,¶¶
part=part,parts|pt.,pts.
rule=rule,rules|r.,rr.
scene=scene,scenes|sc.,scs.
section=section,sections|sec.,secs.|§,§§
sub-verbo=sub verbo,sub verbis|s.v.,s.vv.
supplement=supplement,supplements|suppl.,suppls.
table=table,tables|tbl.,tbls.
timestamp=time,times|time,times
title-locator=title,titles|tit.,tits.
verse=verse,verses|v.,vv.
version=version,versions|v.,v.
volume=volume,volumes|vol.,vols.
chapter-number=chapter,chapters|chap.,chaps.
citation-number=citation,citations|cit.,cits.
collection-number=number,numbers|no.,nos.
edition=edition,editions|ed.,eds.
first-reference-note-number=reference,references|ref.,refs.
number=number,numbers|no.,nos.
number-of-pages=page,pages|p.,pp.
number-of-volumes=volume,volumes|vol.,vols.
page-first=page,pages|p.,pp.
part-number=part,parts|pt.,pts.
printing=printing,printings|print.,prints.
printing-number=printing,printings|print.,prints.
reference=reference,references|ref.,refs.
supplement-number=supplement,supplements|suppl.,suppls.`;

/** Roles: `name=one,several|short one,short several|verb|short verb`. */
const ROLES = `chair=chair,chairs|chair,chairs|chaired by|chaired by
collection-editor=series editor,series editors|ser. ed.,ser. eds.|edited by|ed. by
compiler=compiler,compilers|comp.,comps.|compiled by|comp. by
composer=composer,composers|comp.,comps.|composed by|comp. by
container-author=author,authors|author,authors|by|by
contributor=contributor,contributors|contrib.,contribs.|with|w.
curator=curator,curators|cur.,curs.|curated by|cur. by
director=director,directors|dir.,dirs.|directed by|dir. by
editor=editor,editors|ed.,eds.|edited by|ed. by
editor-translator=editor and translator,editors and translators|ed. & trans.,eds. & trans.|edited and translated by|ed. & trans. by
editorial-director=editor,editors|ed.,eds.|edited by|ed. by
editortranslator=editor and translator,editors and translators|ed. & trans.,eds. & trans.|edited and translated by|ed. & trans. by
executive-producer=executive producer,executive producers|exec. prod.,exec. prods.|executive produced by|exec. prod. by
guest=guest,guests|guest,guests|with guest|w. guest
host=host,hosts|host,hosts|hosted by|hosted by
illustrator=illustrator,illustrators|ill.,ills.|illustrated by|illus. by
interviewer=interviewer,interviewers|int.,ints.|interview by|int. by
narrator=narrator,narrators|narr.,narrs.|narrated by|narr. by
organizer=organizer,organizers|org.,orgs.|organized by|org. by
original-author=author,authors|author,authors|by|by
performer=performer,performers|perf.,perfs.|performed by|perf. by
producer=producer,producers|prod.,prods.|produced by|prod. by
recipient=recipient,recipients|recip.,recips.|to|to
reviewed-author=author,authors|author,authors|by|by
script-writer=writer,writers|writ.,writs.|written by|writ. by
series-creator=series creator,series creators|cre.,cres.|created by|cre. by
translator=translator,translators|trans.,trans.|translated by|trans. by`;

const formsOf = (text: string): CslTermForms => {
  const [single = "", multiple = single] = text === "," ? [text] : text.split(",");
  return { single, multiple };
};

/** The terms of a table whose columns are `columns`. */
const table = (
  source: string,
  columns: readonly CslTermForm[],
  parse: (text: string) => CslTermForms,
): ReadonlyArray<readonly [string, CslTerm]> =>
  Array.map(source.split("\n"), (line) => {
    const at = line.indexOf("=");
    const cells = line.slice(at + 1).split("|");
    return [
      line.slice(0, at),
      {
        forms: Record.fromEntries(
          Array.getSomes(
            Array.map(columns, (form, index) =>
              Option.map(
                Option.filter(Array.get(cells, index), String.isNonEmpty),
                (cell) => [form, parse(cell)] as const,
              ),
            ),
          ),
        ),
      },
    ] as const;
  });

const same = (text: string): CslTermForms => ({ single: text, multiple: text });

const terms = /* @__PURE__ */ HashMap.fromIterable<string, CslTerm>([
  .../* @__PURE__ */ table(PLAIN, ["long", "short"], same),
  .../* @__PURE__ */ table(COUNTED, ["long", "short", "symbol"], formsOf),
  .../* @__PURE__ */ table(ROLES, ["long", "short", "verb", "verb-short"], formsOf),
]);

/**
 * The built-in US-English CSL locale. A style renders with it unless it is
 * given another.
 *
 * @since 0.8.0
 */
export const enCslLocale: CslLocale = {
  id: "en-US",
  punctuationInQuote: true,
  limitDayOrdinals: false,
  terms: /* @__PURE__ */ HashMap.set(terms, "and", {
    forms: { long: same("and"), symbol: same("&") },
  }),
  dateFormats: /* @__PURE__ */ HashMap.fromIterable([
    [
      "text",
      {
        dateParts: [
          { name: "month", suffix: " " },
          { name: "day", suffix: ", " },
          { name: "year" },
        ],
      },
    ],
    [
      "numeric",
      {
        dateParts: [
          { name: "month", form: "numeric-leading-zeros", suffix: "/" },
          { name: "day", form: "numeric-leading-zeros", suffix: "/" },
          { name: "year" },
        ],
      },
    ],
  ]),
};
