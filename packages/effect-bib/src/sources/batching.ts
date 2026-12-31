/**
 * Lookups that share requests: those made at the same moment are grouped,
 * and each group is asked for together.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/batching
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Request from "effect/Request";
import * as RequestResolver from "effect/RequestResolver";
import { type BiblioRecord } from "../Record.ts";
import { type LookupFailed } from "./errors.ts";

/** The outcome of looking one identifier up. */
type Answer = Effect.Effect<Option.Option<BiblioRecord>, LookupFailed>;

/**
 * The records a list request found, by identifier.
 *
 * @since 0.6.0
 */
export type Found<Id extends string> = HashMap.HashMap<Id, BiblioRecord>;

/**
 * How one service answers for identifiers of one kind.
 *
 * @since 0.6.0
 */
export interface RecordSource<Id extends string> {
  /** The requests to make for some identifiers, each a group to ask for together. */
  readonly groups: (ids: readonly Id[]) => ReadonlyArray<readonly Id[]>;
  /** Asks for a group of one. */
  readonly one: (id: Id) => Answer;
  readonly many: (ids: readonly Id[]) => Effect.Effect<Found<Id>, LookupFailed>;
  /** Settles an identifier the list request did not return. */
  readonly missing: (id: Id) => Answer;
}

/** One identifier to look up. */
interface RecordRequest<Id extends string> extends Request.Request<
  Option.Option<BiblioRecord>,
  LookupFailed
> {
  readonly _tag: "RecordRequest";
  readonly id: Id;
}

/**
 * Groups the lookups of one kind of identifier.
 *
 * @since 0.6.0
 */
export type RecordResolver<Id extends string> = RequestResolver.RequestResolver<RecordRequest<Id>>;

/**
 * Looks an identifier up, together with the others asked for at the same moment.
 *
 * @since 0.6.0
 */
export const requestRecord = <Id extends string>(id: Id, resolver: RecordResolver<Id>): Answer =>
  Effect.request(Request.tagged<RecordRequest<Id>>("RecordRequest")({ id }), resolver);

/**
 * Builds a resolver that asks a source once for each distinct identifier. A
 * failed request fails only its own group.
 *
 * @since 0.6.0
 */
export const recordResolver = <Id extends string>({
  groups,
  one,
  many,
  missing,
}: RecordSource<Id>): RecordResolver<Id> =>
  RequestResolver.make((entries) => {
    const waiting = Array.groupBy(entries, ({ request }): string => request.id);
    const settle = (id: Id, answer: Answer) =>
      Effect.flatMap(Effect.exit(answer), (exit) =>
        Effect.forEach(waiting[id] ?? [], Request.complete(exit), {
          concurrency: 1,
          discard: true,
        }),
      );
    const ask = (group: readonly Id[]) =>
      group.length === 1
        ? Effect.forEach(group, (id) => settle(id, one(id)), { concurrency: 1, discard: true })
        : Effect.flatMap(Effect.exit(many(group)), (exit) =>
            Effect.forEach(
              group,
              (id) =>
                settle(
                  id,
                  Exit.isFailure(exit)
                    ? Effect.failCause(exit.cause)
                    : Option.match(HashMap.get(exit.value, id), {
                        onNone: () => missing(id),
                        onSome: Effect.succeedSome,
                      }),
                ),
              { concurrency: "unbounded", discard: true },
            ),
          );
    return Effect.forEach(
      groups(Array.map(Record.values(waiting), ([first]) => first.request.id)),
      ask,
      {
        concurrency: "unbounded",
        discard: true,
      },
    );
  });
