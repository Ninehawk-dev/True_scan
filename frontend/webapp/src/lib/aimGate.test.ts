import { describe, expect, it } from 'vitest';
import { FOCUS_FLOOR, NEW_GATE, nextGate, READY_CELL, tapTooFar, type Gate, type Look } from './aimGate';

const EVERY = 200;
type Colour = Extract<Look, { kind: 'colour' }>;
const label = (change: Partial<Colour> = {}): Look => ({ kind: 'colour', cellPx: 7.5, sharpness: 0.7, moving: false, light: 'ok', ...change });

/** Feeds the same look for `ms`, one every 200 ms, and returns every gate on the way. */
function look(from: { gate: Gate; at: number }, what: Look | ((n: number) => Look), ms: number) {
  const seen: Gate[] = [];
  let { gate, at } = from;
  for (let n = 0; n * EVERY < ms; n++) {
    at += EVERY;
    gate = nextGate(gate, typeof what === 'function' ? what(n) : what, at);
    seen.push(gate);
  }
  return { gate, at, seen, states: seen.map((g) => g.state), fired: seen.some((g) => g.fire) };
}
const start = { gate: NEW_GATE, at: 1000 };

describe('when the live scanner takes the photo', () => {
  it('waits until a label of the right size has been in focus for half a second, then shows it is ready first', () => {
    const run = look(start, label(), 1400);
    expect(run.states.slice(0, 3)).not.toContain('ready');
    expect(run.fired).toBe(true);
    expect(run.states.indexOf('ready')).toBeLessThan(run.seen.findIndex((g) => g.fire));
  });

  it('never takes a blurred one, however long it stays the sharpest seen', () => {
    const run = look(start, label({ sharpness: FOCUS_FLOOR - 0.05 }), 20_000);
    expect(run.fired).toBe(false);
    expect(run.states).not.toContain('ready');
  });

  it('waits while the lens is still getting sharper or has lost its focus again', () => {
    const sharp = look(start, label({ sharpness: 1 }), 400);
    expect(look(sharp, label({ sharpness: 0.6 }), 2000).fired).toBe(false);
  });

  it('is not reset by one bad look, but is by two', () => {
    const aimed = look(start, label(), 400);
    expect(look(aimed, (n) => label(n === 1 ? { moving: true } : {}), 1000).fired).toBe(true);
    expect(look(aimed, (n) => label(n % 3 === 0 ? {} : { moving: true }), 4000).fired).toBe(false);
  });

  it('does not fire on a look that missed the label', () => {
    const ready = look(start, label(), 1000);
    expect(ready.gate.state).toBe('ready');
    const missed = nextGate(ready.gate, { kind: 'none' }, ready.at + EVERY);
    expect(missed.state).toBe('ready');
    expect(missed.fire).toBe(false);
  });

  it('does the same for a classic label, by its codes', () => {
    const classic: Look = { kind: 'classic', size: 'ok', sharp: true, moving: false, light: 'ok' };
    expect(look(start, classic, 1400).fired).toBe(true);
    expect(look(start, { ...classic, sharp: false }, 5000).fired).toBe(false);
  });
});

describe('a tap on the button', () => {
  const held = (what: Look, ms = 1000) => {
    const { gate, at } = look(start, what, ms);
    return tapTooFar(gate, at);
  };

  it('is answered with "Move closer" while the label is too small for a photo', () => {
    expect(held(label({ cellPx: 5.5 }))).toBe(true);
    expect(held({ kind: 'classic', size: 'too_far', sharp: true, moving: false, light: 'ok' })).toBe(true);
  });

  it('takes the photo in every other case', () => {
    expect(held(label())).toBe(false);
    expect(held(label({ cellPx: 6.5 }))).toBe(false); // a little small, but the server reads it
    expect(held(label({ cellPx: 10 }))).toBe(false);
    expect(held(label({ sharpness: 0.2 }))).toBe(false);
    expect(held({ kind: 'partial' })).toBe(false);
    expect(held({ kind: 'none' })).toBe(false); // a label on a brown box may never be found
    expect(tapTooFar(NEW_GATE, 5000)).toBe(false);
  });

  it('is let through when coming closer has not worked for ten seconds', () => {
    expect(held(label({ cellPx: 5.5 }), 9000)).toBe(true);
    expect(held(label({ cellPx: 5.5 }), 11_000)).toBe(false);
  });
});

describe('what the live scanner asks for', () => {
  it('says which way to move', () => {
    expect(look(start, { kind: 'none' }, 600).gate.state).toBe('searching');
    expect(look(start, { kind: 'partial' }, 600).gate.state).toBe('partial');
    expect(look(start, label({ cellPx: 5.5 }), 600).gate.state).toBe('too_far');
    expect(look(start, label({ cellPx: 10 }), 600).gate.state).toBe('too_close');
    expect(look(start, label({ light: 'dark' }), 600).gate.state).toBe('dark');
    expect(look(start, label({ light: 'glare' }), 600).gate.state).toBe('glare');
  });

  it('changes only when two looks agree, so the words do not flicker', () => {
    const far = look(start, label({ cellPx: 5.5 }), 600);
    const run = look(far, (n) => label({ cellPx: n % 2 ? 5.5 : 7.5 }), 3000);
    expect(new Set(run.states)).toEqual(new Set(['too_far']));
  });

  it('keeps a size that was right a little past the limit, in both directions', () => {
    const right = look(start, label(), 400);
    expect(look(right, label({ cellPx: READY_CELL.max + 0.1 }), 600).states).not.toContain('too_close');
    expect(look(right, label({ cellPx: READY_CELL.min - 0.1 }), 600).states).not.toContain('too_far');
    expect(look(start, label({ cellPx: READY_CELL.max + 0.1 }), 600).gate.state).toBe('too_close');
  });

  it('asks for more distance after three seconds out of focus, and offers the button after six', () => {
    const run = look(start, label({ sharpness: 0.2 }), 7000);
    expect(run.states[8]).toBe('blurred');
    expect(run.states[20]).toBe('refocus');
    expect(run.gate.state).toBe('tap');
    expect(run.fired).toBe(false);
  });

  it('keeps saying which way to move while the shopper is getting there', () => {
    const far = look(start, label({ cellPx: 5.5 }), 4000);
    const close = look(far, label({ cellPx: 10 }), 4000);
    expect(close.states).not.toContain('tap');
    expect(look(close, label({ sharpness: 0.2 }), 1000).gate.state).toBe('blurred');
  });

  it('still takes the photo by itself when the label comes right after the button was offered', () => {
    const stuck = look(start, label({ sharpness: 0.2 }), 7000);
    expect(look(stuck, label({ sharpness: 0.8 }), 1600).fired).toBe(true);
  });

  it('never offers the button for a label far too small to read', () => {
    expect(look(start, label({ cellPx: 3 }), 10_000).states).not.toContain('tap');
  });

  it('starts again when the label has left the picture', () => {
    const stuck = look(start, label({ sharpness: 0.2 }), 7000);
    expect(look(stuck, { kind: 'none' }, 1000).gate).toEqual(NEW_GATE);
  });
});
