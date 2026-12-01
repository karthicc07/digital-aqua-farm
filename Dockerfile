# Digital Aqua Farm — Production Multi-Runtime Container (Node 24 + Python FastAPI Twin)
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TWIN_API_PORT=8000 \
    DATA_DIR=/data \
    DB_PATH=/data/aquafarm.db \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      python3-venv \
      python3-pip \
      curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python simulation & FastAPI dependencies into an isolated venv
COPY twin/backend/requirements.txt ./twin/backend/requirements.txt
RUN python3 -m venv /app/twin/backend/.venv \
    && /app/twin/backend/.venv/bin/pip install --no-cache-dir -r ./twin/backend/requirements.txt

# Copy application source & 3D twin assets
COPY package.json server.js ./
COPY src ./src
COPY public ./public
COPY twin ./twin
COPY tests ./tests

RUN mkdir -p /data /app/data

EXPOSE 3000 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/health" || exit 1

CMD ["node", "server.js"]
