# Bench protocol: originals against copies

The scanner's limits (pattern blur, the registered line, colour separation) were set on 16 photos
from one day. This bench gives them real numbers. Nothing here changes a shopper's scan: bench
photos go to the calibration page, and limits only move after the numbers below are read.

## What you need

- 10 printed labels of each size (7.5 mm and 15 mm), printed on the production printer
  (office laser or inkjet).
- From at least 3 different originals, one copy of each kind:
  - **Black-and-white copy**: photocopier, greyscale.
  - **Colour copy**: colour photocopier or colour laser, at 100 %.
  - **Scanned and reprinted**: scan at 600 dpi, print again on the same kind of printer.
  - **Shown on a screen**: a photo of the label shown on a phone or laptop.
  - **Reprint of the label file**: the brand's own PDF printed again. It is a real print as far
    as any print check can tell; it is recorded but never counted for or against the scanner.
- Each phone that will be tested: the Android phone, the iPhone, and one low-cost Android.
- Two lights: daylight near a window, and warm indoor light in the evening.

## How to run it

1. Open the shopper app's calibration page, enter the passcode, choose **Teach**.
2. Type the phone and the light into the two fields. They are remembered until changed.
3. One phone at a time. Alternate: original, copy, original, copy. Don't do all the originals
   first: light and hand change over a session, and alternating spreads that evenly.
4. Hold the phone about 10–15 cm from the label, steady, as a shopper would. Take the photo with
   the scanner's own camera. Then press the kind of label it really is.
5. Each label: 2 photos per light. A photo the engine refuses is still kept and counted, so don't
   retake to get a "better" one.
6. Change the light, repeat. Then the next phone.

About 200 photos per phone: 10 labels × 2 sizes × 2 lights × 2 photos = 80 originals, plus the
copies (3 originals × 5 kinds × 2 lights × 2 photos = 60), plus a few extra.

The "Bench so far" panel on the calibration page shows, per kind, how many photos passed, the
reasons the others stopped, and the spread of the score and pattern blur.

## Reading the numbers

Run the replay in the server container (it needs the label keys). The script is not part of the
server image, so copy it in, run it, and remove it:

    docker cp replay_bench.py truescan-app:/tmp/replay_bench.py
    docker exec -w /app/backend -e BACKEND_DIR=/app/backend truescan-app python /tmp/replay_bench.py
    docker exec truescan-app rm /tmp/replay_bench.py

To try another limit without changing the server:

    ... replay_bench.py --blur-limit 0.45
    ... replay_bench.py --line 0.70

Choose limits on the labels with an even pattern id (`--half fit`), then judge them once on the odd
ones (`--half check`). Labels are split by label, never by photo, so several photos of one label
cannot flatter a limit. Freeze the limits before looking at the check half.

## Targets

| What | Target |
|---|---|
| Every scan ends with an answer and a reason | within 3 photos |
| Originals answered Registered | at least 95 % within 2 photos, on each phone |
| Copies answered Registered | 0 of each kind tested, with the count stated |
| Wrong label named | 0 |
| Time to an answer | under 10 s for 95 % of scans |

With 0 passes out of n copies of one kind, the true pass rate is below about 3/n at 95 %
confidence (rule of three): 0 of 30 bounds it under 10 %, 0 of 60 under 5 %.

## What is never claimed

- No copy kind that was not on the bench is claimed as caught.
- If any copy kind passes half the time or more, the app makes no print claim for that kind, and
  scan history is the only defence there. That is written into the docs, not hidden.
- A reprint of the brand's own file cannot be told from an original by any print check.

## Where the bench data lives

Calibration and bench rows are kept in their own Postgres database (a separate container on the
server, `BENCH_DATABASE_URL`), never in the live MongoDB. The live scanner only sees a model when one
is published from the calibration page. To look at the rows directly:

    docker exec -it truescan-benchdb psql -U bench bench -c "select id, created_at, doc->'bench' from bench_photos"

## Privacy

Bench photos stay on the server's private disk, never served. They are photos of labels only: no
faces, no places. Don't copy them into the repo.
