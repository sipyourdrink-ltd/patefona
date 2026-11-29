# Patefona radio image: Icecast + ffmpeg playout. One image, two services (see compose.yaml).
FROM python:3.12-slim-bookworm
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends icecast2 ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY icecast_entry.py /usr/local/bin/icecast_entry.py
WORKDIR /app
