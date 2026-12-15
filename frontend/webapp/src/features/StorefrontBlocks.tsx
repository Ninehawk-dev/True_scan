import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui/Button';
import { SECTION_LABEL_CLASS } from '../components/ui/classes';
import type { Storefront } from '../services/storefrontService';

const CAROUSEL_MS = 4500;

/** Ad images, advancing slowly. Stops on touch, and never moves when the phone asks for less motion. */
function Carousel({ images }: { images: string[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useRef(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    if (images.length < 2 || paused || reduced.current) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % images.length), CAROUSEL_MS);
    return () => clearInterval(timer);
  }, [images.length, paused]);

  if (images.length === 0) return null;
  return (
    <div className="mt-3.5">
      <div
        className="relative overflow-hidden rounded-xl bg-fill-2"
        onPointerDown={() => setPaused(true)}
        onPointerUp={() => setPaused(false)}
        onPointerCancel={() => setPaused(false)}
      >
        <img
          src={images[index]}
          alt={`From the brand, ${index + 1} of ${images.length}`}
          className="h-auto w-full object-cover"
          loading="lazy"
        />
      </div>
      {images.length > 1 && (
        <div className="mt-2 flex justify-center gap-1.5" role="tablist" aria-label="Images">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Image ${i + 1}`}
              className={`h-1.5 w-1.5 rounded-full ${i === index ? 'bg-ink' : 'bg-line'}`}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Nothing is fetched from YouTube until the shopper presses play. */
function VideoBlock({ videoId }: { videoId: string }) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="mt-3.5">
      <h3 className={SECTION_LABEL_CLASS}>Product demo</h3>
      <div className="relative mt-2 aspect-video overflow-hidden rounded-xl bg-shade">
        {playing ? (
          <iframe
            className="h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1`}
            title="Product demo"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button type="button" className="group h-full w-full" onClick={() => setPlaying(true)} aria-label="Play the product demo">
            <img
              src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
              alt=""
              className="h-full w-full object-cover opacity-90"
              loading="lazy"
            />
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-panel/90 text-[1.1rem] text-ink">▶</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function RelatedBlock({ items }: { items: Storefront['related'] }) {
  return (
    <div className="mt-3.5">
      <h3 className={SECTION_LABEL_CLASS}>You may also like</h3>
      <div className="mt-2 flex snap-x gap-2.5 overflow-x-auto pb-1">
        {items.map((item) => (
          <a
            key={item.url}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="w-[128px] flex-none snap-start rounded-xl border border-line p-2"
          >
            {item.image_url ? (
              <img src={item.image_url} alt="" className="mb-1.5 h-[88px] w-full rounded-lg object-cover" loading="lazy" />
            ) : (
              <span className="mb-1.5 block h-[88px] w-full rounded-lg bg-fill-2" />
            )}
            <span className="block text-[0.78rem] font-semibold leading-tight">{item.name}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/** Everything the brand switched on, below the verification. Absent by default. */
export function StorefrontBlocks({ storefront }: { storefront: Storefront }) {
  const { videoId, images, related, storeUrl, storeLabel } = storefront;
  return (
    <>
      {images.length > 0 && <Carousel images={images} />}
      {videoId && <VideoBlock videoId={videoId} />}
      {related.length > 0 && <RelatedBlock items={related} />}
      {storeUrl && (
        <Button className="mt-3.5" onClick={() => window.open(storeUrl, '_blank', 'noopener')}>
          {storeLabel || 'Visit the brand store'}
        </Button>
      )}
    </>
  );
}
