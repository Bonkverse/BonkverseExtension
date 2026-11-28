/**
 * Bonkverse — confirmed-steps.js  (RFC-0007 5.3)
 *
 * Turns bonk's physics step calls into one stream of CONFIRMED steps.
 *
 * How bonk runs a game (read from alpha2s.js, the deobfuscated build in
 * ReplayRenderer's vendor/bonk-core.mjs):
 *
 *   - The game session keeps `steps[i]` (the state after step i) and, per
 *     player, a sparse list of input changes keyed by step.
 *   - Every frame it computes steps[i + 1] = physics.step(steps[i], inputs(i),
 *     admin[i], 30, gameSettings, ...). 30 steps a second.
 *   - When another player's input arrives late for an older step, it sets a
 *     "dirty from" step and re-simulates from there up to the current step,
 *     overwriting those states. Inputs older than 60 s are refused.
 *
 * So a step is "confirmed" once no late input can change it any more. bonk
 * has no such signal, so we wait LAG steps behind the newest step (default
 * 90 = 3 s, far more than normal network delay). If a re-simulation ever
 * reaches a step we already confirmed, onLate is called: the round's stream
 * may then differ from other players' and its hash shouldn't be trusted.
 *
 * We need no new hooks into bonk's private arrays: each step call's output
 * gets the index of its input state + 1. A WeakMap remembers which state
 * object has which index, so re-simulated states replace earlier ones. Calls
 * on states we never saw (bonk's own replay player, map previews, the
 * tutorial) are ignored.
 *
 * onHead gets each NEW newest step as soon as it's computed (no wait), for
 * things that should feel instant, like the Kill Tracker. Re-simulated steps
 * aren't sent there again; the confirmed stream is what corrects them.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.bonkverse) root.bonkverse.confirmedSteps = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const DEFAULT_LAG = 90;

  function createConfirmedSteps(opts = {}) {
    const lag = opts.lag ?? DEFAULT_LAG;
    const onStep = opts.onStep || (() => {});
    const onLate = opts.onLate || (() => {});
    const onGap = opts.onGap || (() => {});
    const onHead = opts.onHead || null;

    let indexOf = new WeakMap(); // state object → step index
    let pending = new Map();     // step index → { state, inputs, admin, settings, extra }
    let head = -1;               // newest step index computed
    let confirmed = -1;          // last step index handed to onStep
    let active = false;
    let session = 0;

    function seed(state, index, meta = {}) {
      indexOf = new WeakMap();
      pending = new Map();
      session++;
      active = true;
      head = index;
      confirmed = index - 1;
      if (state && typeof state === 'object') {
        indexOf.set(state, index);
        const entry = { state, inputs: null, admin: null, settings: meta.settings || null, extra: null, seed: true };
        pending.set(index, entry);
        if (onHead) callHead(index, entry);
      }
    }

    function computed(prev, inputs, admin, settings, out, extra) {
      if (!active || !prev || !out || typeof out !== 'object') return;
      const prevIndex = indexOf.get(prev);
      if (prevIndex === undefined) return;
      const index = prevIndex + 1;
      indexOf.set(out, index);

      if (index <= confirmed) {
        onLate({ step: index, confirmed });
        return;
      }
      const entry = { state: out, inputs, admin, settings, extra: extra || null };
      pending.set(index, entry);
      if (index > head) {
        head = index;
        if (onHead) callHead(index, entry);
      }
      drain(head - lag);
    }

    function callHead(index, entry) {
      try {
        onHead({ step: index, ...entry, session });
      } catch (err) {
        console.error('[Bonkverse] head step listener failed', err);
      }
    }

    function drain(upTo) {
      while (confirmed < upTo) {
        const next = confirmed + 1;
        const entry = pending.get(next);
        if (!entry) {
          // bonk reused a precomputed state without calling step (rare).
          // Skip ahead rather than stall the stream.
          onGap({ step: next });
          confirmed = next;
          continue;
        }
        pending.delete(next);
        confirmed = next;
        try {
          onStep({ step: next, ...entry, session });
        } catch (err) {
          console.error('[Bonkverse] confirmed step listener failed', err);
        }
      }
    }

    // Session over (left the game, or the match ended): hand out the steps
    // still waiting. They can't change any more because nothing re-simulates.
    function end() {
      if (!active) return;
      drain(head);
      active = false;
      pending.clear();
    }

    return {
      seed,
      computed,
      end,
      get head() { return head; },
      get confirmed() { return confirmed; },
      get active() { return active; },
      lag,
    };
  }

  return { createConfirmedSteps, DEFAULT_LAG };
});
