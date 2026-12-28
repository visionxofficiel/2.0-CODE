import { Context, Effect, Layer, PubSub, Stream } from "effect"
import type { BusEvent } from "@twocode/schema"

export interface BusService {
  readonly publish: (event: BusEvent) => Effect.Effect<void>
  readonly subscribe: () => Stream.Stream<BusEvent>
  readonly listen: (listener: (event: BusEvent) => void) => () => void
}

export class Bus extends Context.Service<Bus, BusService>()("@twocode/Bus") {}

export const layer: Layer.Layer<Bus> = Layer.effect(
  Bus,
  Effect.gen(function* () {
    const pubsub = yield* PubSub.unbounded<BusEvent>()
    const listeners = new Set<(event: BusEvent) => void>()
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        listeners.clear()
        yield* PubSub.shutdown(pubsub)
      }),
    )
    return {
      publish: (event) =>
        Effect.gen(function* () {
          yield* Effect.asVoid(PubSub.publish(pubsub, event))
          for (const listener of [...listeners]) {
            try {
              listener(event)
            } catch {
              // A broken subscriber must never break the agent pipeline.
            }
          }
        }),
      subscribe: () => Stream.fromPubSub(pubsub),
      listen: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    }
  }),
)
