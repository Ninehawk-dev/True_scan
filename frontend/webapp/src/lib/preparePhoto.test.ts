import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_SIDE, fitWithin, preparePhoto } from './preparePhoto';

describe('preparePhoto', () => {
  it('keeps 12 MP phone photos at full size and scales larger ones down', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 4032, height: 3024 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 3024, height: 4032 });
    expect(fitWithin(8064, 6048)).toEqual({ width: MAX_UPLOAD_SIDE, height: 3072 });
  });

  it('sends the original when the browser cannot decode images (e.g. jsdom)', async () => {
    const photo = new Blob(['heic bytes'], { type: 'image/heic' });
    expect(await preparePhoto(photo)).toBe(photo);
  });
});
