import { describe, expect, it, vi } from 'vitest';
import { TORCH_SETTLE_MS, better, runBracket, zoomToTry, type BracketCamera, type Reading } from './bracket';

const reading = (over: Partial<Reading> = {}): Reading => ({
  sharpness: 1,
  brightness: 120,
  glare: 0,
  cellPx: 8,
  share: 0.3,
  ...over,
});

/**
 * A camera whose picture depends on its torch and zoom: `scene(torch, zoom)` gives the reading.
 * `takes` lists the settings the camera accepts (a phone may refuse either).
 */
function fakeCamera(
  scene: (torch: boolean, zoom: number) => Reading | null,
  start = { torch: false, zoom: 1 },
  takes = { torch: true, zoom: true },
) {
  const state = { ...start };
  const calls: string[] = [];
  const camera: BracketCamera = {
    measure: () => Promise.resolve(scene(state.torch, state.zoom)),
    wait: () => Promise.resolve(),
    setTorch: vi.fn((on: boolean) => {
      calls.push(`torch:${on}`);
      if (takes.torch) state.torch = on;
      return Promise.resolve(takes.torch);
    }),
    setZoom: vi.fn((zoom: number) => {
      calls.push(`zoom:${zoom}`);
      if (takes.zoom) state.zoom = zoom;
      return Promise.resolve(takes.zoom);
    }),
  };
  return { camera, state, calls };
}

describe('choosing between two readings', () => {
  it('needs a clear gain to change the setting', () => {
    expect(better(reading({ sharpness: 1 }), reading({ sharpness: 1.05 }))).toBe(false);
    expect(better(reading({ sharpness: 1 }), reading({ sharpness: 1.2 }))).toBe(true);
  });

  it('never chooses a glaring picture, and leaves one that glares', () => {
    expect(better(reading(), reading({ sharpness: 3, glare: 0.05 }))).toBe(false);
    expect(better(reading({ glare: 0.05 }), reading({ sharpness: 0.8 }))).toBe(true);
  });

  it('prefers a picture with enough light over a dark one', () => {
    expect(better(reading({ brightness: 40 }), reading({ brightness: 110, sharpness: 0.9 }))).toBe(true);
    expect(better(reading({ brightness: 110 }), reading({ brightness: 40, sharpness: 2 }))).toBe(false);
  });
});

describe('the zoom to try', () => {
  it('zooms in as far as the frame allows, at most 2x', () => {
    expect(zoomToTry({ torch: false, zoom: 1, zoomMax: 8 }, reading({ share: 0.2 }))).toBe(2);
    expect(zoomToTry({ torch: false, zoom: 1, zoomMax: 8 }, reading({ share: 0.5 }))).toBe(1.5);
    expect(zoomToTry({ torch: false, zoom: 1, zoomMax: 8 }, reading({ share: 0.7 }))).toBeNull();
  });

  it('tries zooming out when already zoomed in, and nothing without zoom', () => {
    expect(zoomToTry({ torch: false, zoom: 2, zoomMax: 8, zoomMin: 1 }, reading())).toBe(1);
    expect(zoomToTry({ torch: false, zoom: 1 }, reading())).toBeNull();
  });
});

describe('the light and zoom bracket', () => {
  it('keeps the torch on when it shows the label clearly better', async () => {
    const { camera, state } = fakeCamera((torch) => reading({ sharpness: torch ? 1.6 : 1, brightness: torch ? 160 : 90 }));
    const result = await runBracket(camera, { torch: false, zoom: 1 });
    expect(result.torch).toBe(true);
    expect(state.torch).toBe(true);
    expect(result.note).toContain('torch=on');
  });

  it('switches the torch back when it glares', async () => {
    const { camera, state } = fakeCamera((torch) =>
      reading({ sharpness: torch ? 2 : 1, brightness: torch ? 180 : 100, glare: torch ? 0.04 : 0 }),
    );
    const result = await runBracket(camera, { torch: false, zoom: 1 });
    expect(result.torch).toBe(false);
    expect(state.torch).toBe(false);
    expect(result.note).toContain('torch=kept');
  });

  it('switches the torch back when it changes nothing visible, and waits for the light to settle', async () => {
    const { camera, state, calls } = fakeCamera(() => reading());
    const waits: string[] = [];
    camera.wait = (ms) => {
      waits.push(`${calls.length}:${ms}`);
      return Promise.resolve();
    };
    const result = await runBracket({ ...camera, setZoom: undefined }, { torch: false, zoom: 1 });
    expect(result.torch).toBe(false);
    expect(state.torch).toBe(false);
    expect(calls).toEqual(['torch:true', 'torch:false']);
    // The last wait comes after the torch went back off: the photo is never taken mid-change.
    expect(waits[waits.length - 1]).toBe(`2:${TORCH_SETTLE_MS}`);
    expect(result.note).toContain('torch=back');
  });

  it('waits once more when the label is out of view after the torch goes back', async () => {
    let looks = 0;
    const { camera, calls } = fakeCamera((torch) => {
      looks++;
      // Seen at first (look 1); lost under the torch (look 2) and in the first look after it goes back off (look 3).
      return torch || looks === 3 ? null : reading();
    });
    const waits: number[] = [];
    camera.wait = (ms) => {
      if (calls.length === 2) waits.push(ms);
      return Promise.resolve();
    };
    await runBracket({ ...camera, setZoom: undefined }, { torch: false, zoom: 1 });
    expect(waits).toEqual([TORCH_SETTLE_MS, TORCH_SETTLE_MS]);
  });

  it('says when the camera would not switch the torch at all', async () => {
    const { camera } = fakeCamera(() => reading(), { torch: false, zoom: 1 }, { torch: false, zoom: true });
    const result = await runBracket({ ...camera, setZoom: undefined }, { torch: false, zoom: 1 });
    expect(result.note).toContain('torch=none');
  });

  it('turns the torch off when the shopper had it on and the label shows better without it', async () => {
    const { camera } = fakeCamera(
      (torch) => reading({ sharpness: torch ? 1 : 1.5, brightness: torch ? 200 : 120 }),
      { torch: true, zoom: 1 },
      { torch: true, zoom: false },
    );
    expect((await runBracket({ ...camera, setZoom: undefined }, { torch: true, zoom: 1 })).torch).toBe(false);
  });

  it('keeps a zoom that adds real detail', async () => {
    const { camera, state } = fakeCamera((_torch, zoom) => reading({ cellPx: 6 * zoom, sharpness: zoom > 1 ? 1.5 : 1, share: 0.25 * zoom }));
    const result = await runBracket({ ...camera, setTorch: undefined }, { torch: false, zoom: 1, zoomMax: 8 });
    expect(result.zoom).toBe(2);
    expect(state.zoom).toBe(2);
  });

  it('undoes a zoom that only enlarges the picture', async () => {
    const { camera, state } = fakeCamera((_torch, zoom) => reading({ cellPx: 6 * zoom, sharpness: 1, share: 0.25 * zoom }));
    const result = await runBracket({ ...camera, setTorch: undefined }, { torch: false, zoom: 1, zoomMax: 8 });
    expect(result.zoom).toBe(1);
    expect(state.zoom).toBe(1);
    expect(result.note).toContain('zoom=kept');
  });

  it('undoes a zoom the camera ignored (cells did not grow)', async () => {
    const { camera, state } = fakeCamera((_torch, zoom) => reading({ cellPx: 6, sharpness: zoom > 1 ? 2 : 1 }));
    const result = await runBracket({ ...camera, setTorch: undefined }, { torch: false, zoom: 1, zoomMax: 8 });
    expect(result.zoom).toBe(1);
    expect(state.zoom).toBe(1);
  });

  it('changes nothing when the label is out of view', async () => {
    const { camera, calls } = fakeCamera(() => null);
    const result = await runBracket(camera, { torch: false, zoom: 1, zoomMax: 8 });
    expect(result).toEqual({ torch: false, zoom: 1, note: 'bracket=lost' });
    expect(calls).toEqual([]);
  });

  it('works on a camera with neither torch nor zoom', async () => {
    const { camera } = fakeCamera(() => reading());
    const result = await runBracket({ ...camera, setTorch: undefined, setZoom: undefined }, { torch: false, zoom: 1 });
    expect(result.torch).toBe(false);
    expect(result.zoom).toBe(1);
  });
});
