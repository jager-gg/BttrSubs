FROM node:25-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json vitest.config.ts ./
COPY src ./src
COPY test ./test
# The tests import scripts/score-metrics.ts (the score's line measures) and scripts/cross-pairs.ts
# (the cross check's pairs), so scripts/ is copied for them; nothing in it ships.
COPY scripts ./scripts
# The logo routes are tested too. (Logo drafts are left out by .dockerignore.)
COPY assets ./assets
# The dashboard's What's new reads it, and its tests with it.
COPY CHANGELOG.md ./
# The release workflow runs the tests natively before it builds the images (RUN_TESTS=false there, since
# the arm64 image builds under emulation); a build from source runs them here, so a broken one never starts.
ARG RUN_TESTS=true
RUN if [ "$RUN_TESTS" = "true" ]; then npx vitest run test; fi && npm run build && npm prune --omit=dev
# ONNX Runtime ships its native library for every platform; only this image's own is kept.
RUN arch="$(node -p process.arch)" && cd node_modules/onnxruntime-node/bin/napi-v6 \
  && find . -mindepth 1 -maxdepth 1 -type d ! -name linux -exec rm -rf {} + \
  && find linux -mindepth 1 -maxdepth 1 -type d ! -name "$arch" -exec rm -rf {} +

FROM debian:bookworm-slim AS ffbuild
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential nasm libssl-dev zlib1g-dev libzstd-dev curl xz-utils pkg-config \
    && rm -rf /var/lib/apt/lists/*
ADD https://ffmpeg.org/releases/ffmpeg-8.1.2.tar.xz /tmp/ff.tar.xz
RUN echo "464beb5e7bf0c311e68b45ae2f04e9cc2af88851abb4082231742a74d97b524c  /tmp/ff.tar.xz" | sha256sum -c - \
    && tar -xJf /tmp/ff.tar.xz -C /tmp && cd /tmp/ffmpeg-8.1.2 && \
    ./configure --prefix=/slim \
      --disable-everything --enable-small --disable-doc --disable-ffplay --disable-debug \
      --enable-network --enable-openssl --disable-autodetect --enable-zlib \
      --enable-protocol=http,https,tcp,tls,crypto,pipe,file,udp \
      --enable-demuxer=matroska,mov,avi,mpegts,mpegps,asf,flv,aac,ac3,eac3,dts,dtshd,truehd,flac,ogg,wav,mp3 \
      --enable-decoder=aac,ac3,eac3,dca,truehd,mlp,flac,opus,vorbis,mp3,pcm_s16le,pcm_s24le,pcm_f32le,ass,ssa,subrip,webvtt,movtext,text,mp2,mp1,alac,pcm_s16be,pcm_s24be,pcm_s32le,pcm_s32be,pcm_u8,pcm_bluray,pcm_dvd,wmav2,pgssub,dvdsub,dvbsub,h264,hevc,av1,vp9,vp8,mpeg2video,mpeg1video,mpeg4,vc1 \
      --enable-parser=aac,aac_latm,ac3,dca,mlp,mpegaudio,opus,vorbis,flac,h264,hevc,av1,vp9,vp8,mpeg4video,mpegvideo,vc1,dvdsub,dvbsub \
      --enable-filter=atrim,aresample,aformat,anull,null \
      --enable-muxer=ass,pcm_s16le,null,wav \
      --enable-encoder=ass,pcm_s16le \
      --enable-bsf=null,aac_adtstoasc \
      --extra-ldflags=-static --extra-libs="-lz -lzstd" \
    && make -j"$(nproc)" && make install \
    && /slim/bin/ffmpeg -hide_banner -muxers 2>/dev/null | grep -qw s16le \
    && /slim/bin/ffmpeg -hide_banner -muxers 2>/dev/null | grep -qw ass \
    && /slim/bin/ffmpeg -hide_banner -encoders 2>/dev/null | grep -qw ass

FROM node:25-bookworm-slim
# ffmpeg/ffprobe read the anchor windows of the playing file. The header probe's bounded range requests
# (-initial_request_size) need FFmpeg 8.1, which Debian doesn't package, so the ffbuild stage above compiles
# a slim static pair (~10MB a binary) whitelisted to those uses; HTTPS checks the system's certificate store.
COPY --from=ffbuild /slim/bin/ffmpeg /slim/bin/ffprobe /usr/local/bin/
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=7000 CACHE_DIR=cache
# glibc keeps freed memory per thread; these hand it back after the speech model's batches.
# Calibration (4-core ARM server, 57 stored 40 s samples): program memory after the run 100-104 MB with them,
# 153-161 MB without; time 24.3-24.6 s against 23.1-23.8 s.
ENV MALLOC_TRIM_THRESHOLD_=131072 MALLOC_ARENA_MAX=2
# ONNX Runtime sends usage events to Microsoft unless told not to (src/vad.ts sets it too).
ENV ORT_DISABLE_TELEMETRY=1
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY assets ./assets
# The bundled model and fonts ship with their licenses (licenses/, named in THIRD_PARTY_NOTICES.md). REVISION, when the build context has one (a
# deploy can write the commit it built from there), names the build in the dashboard's diagnostics.
COPY LICENSE THIRD_PARTY_NOTICES.md CHANGELOG.md REVISION* ./
COPY licenses ./licenses
# The cache (and the edited links in it) belongs to the unprivileged node user; a new named volume
# takes this ownership. A bind mount needs `chown 1000:1000` on the host, or compose's `user:`.
RUN mkdir -p cache && chown node:node cache
USER node
VOLUME ["/app/cache"]
EXPOSE 7000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 7000) + '/manifest.json').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/server.js"]
