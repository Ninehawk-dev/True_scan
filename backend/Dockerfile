FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 libgl1 \
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
    libgbm1 libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 \
    libdmtx0t64 \
    && rm -rf /var/lib/apt/lists/*

# Build context is the repo root (see render.yaml: dockerContext "."), so both the
# server (backend/) and the CDP algorithm it imports (algorithm/) can be copied in.
#   docker build -f backend/Dockerfile -t truescan-engine .
WORKDIR /app/backend

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN playwright install chromium

COPY algorithm/ /app/algorithm/
COPY backend/ /app/backend/
# config.py also adds ../algorithm to the path; this keeps other entry points working too.
ENV PYTHONPATH=/app/backend:/app/algorithm
# Engine progress lines ([MATRIX], [VERIFY], [QUALITY]) reach `docker logs` as they happen.
ENV PYTHONUNBUFFERED=1

RUN mkdir -p patterns uploads data

EXPOSE 8000

# Shell form (not exec form) so ${PORT} expands. Render injects PORT at
# runtime; falling back to 8000 keeps local `docker run` working unchanged.
# One worker: the free tier is 512 MB and each worker loads OpenCV + NumPy
# and can spawn a Playwright Chromium for label rendering.
CMD gunicorn app:app -k uvicorn.workers.UvicornWorker --bind 0.0.0.0:${PORT:-8000} --timeout 120 --workers 1
