/**
 * SHACL validation of the datasets this entry emits, through effect-rdf's
 * `./shacl`: a built-in shapes graph for the `schema:Dataset` bibliographic
 * shape, plus the generic validate / conforms functions over any shapes
 * graph.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/shacl
 * @since 0.8.0
 */

import * as Effect from "effect/Effect";
import { Dataset, Serialization } from "@thomasfosterau/effect-rdf";
import { Validator, type ValidationReport } from "@thomasfosterau/effect-rdf/shacl";
import * as ShaclGraphs from "@thomasfosterau/effect-rdf/shacl/Shapes";
import { Turtle } from "@thomasfosterau/effect-rdf/turtle";

/**
 * A parsed SHACL shapes graph, as effect-rdf's validator takes it.
 *
 * @since 0.8.0
 */
export type ShaclGraph = Effect.Success<ReturnType<typeof ShaclGraphs.parse>>;

/**
 * The error of parsing a SHACL shapes graph.
 *
 * @since 0.8.0
 */
export type ShaclGraphError = Effect.Error<ReturnType<typeof ShaclGraphs.parse>>;

/**
 * The built-in SHACL shapes (Turtle) for the datasets `./rdf` emits: every
 * `schema:Dataset` node carries a `schema:name` and a `dcterms:title`, and
 * authors are `schema:Person` nodes.
 *
 * @since 0.8.0
 */
export const biblioShaclTurtle = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix schema: <https://schema.org/> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

schema:BibliographicDatasetShape a sh:NodeShape ;
  sh:targetClass schema:Dataset ;
  sh:property [
    sh:path schema:name ;
    sh:minCount 1 ;
    sh:datatype xsd:string ;
  ] , [
    sh:path dcterms:title ;
    sh:minCount 1 ;
    sh:datatype xsd:string ;
  ] , [
    sh:path schema:author ;
    sh:nodeKind sh:BlankNodeOrIRI ;
  ] .
`;

/**
 * Parses a SHACL shapes graph from its Turtle form.
 *
 * @since 0.8.0
 */
export const parseShacl = (
  turtle: string,
): Effect.Effect<ShaclGraph, ShaclGraphError | Serialization.RdfParseError> =>
  Effect.flatMap(Turtle.parse(turtle), (result) => ShaclGraphs.parse(result.dataset));

/**
 * The built-in {@link biblioShaclTurtle}, parsed.
 *
 * @since 0.8.0
 */
export const biblioShacl: Effect.Effect<ShaclGraph, ShaclGraphError | Serialization.RdfParseError> =
  parseShacl(biblioShaclTurtle);

/**
 * Validates a data graph against a shapes graph (a dataset, parsed first,
 * or a pre-parsed {@link ShaclGraph}), returning the full
 * {@link ValidationReport}.
 *
 * @since 0.8.0
 */
export const validateDataset = (
  dataGraph: Dataset.Dataset,
  shacl: Dataset.Dataset | ShaclGraph,
  options?: Validator.ValidateOptions,
): Effect.Effect<ValidationReport.ValidationReport, Validator.ValidationError> =>
  Validator.validate(dataGraph, shacl, options);

/**
 * Whether a data graph conforms to the built-in {@link biblioShacl} (or a
 * caller-supplied shapes graph).
 *
 * @since 0.8.0
 */
export const conformsToShacl = (
  dataGraph: Dataset.Dataset,
  shacl?: Dataset.Dataset | ShaclGraph,
): Effect.Effect<
  boolean,
  Validator.ValidationError | ShaclGraphError | Serialization.RdfParseError
> =>
  Effect.flatMap(shacl === undefined ? biblioShacl : Effect.succeed(shacl), (graph) =>
    Validator.conforms(dataGraph, graph),
  );
