# حصاد البلد: صورة الخادم (بلا تبعيات npm، يكفي Node 22)
FROM node:22-bookworm-slim
# ffmpeg لضغط الفيديو بعد الرفع (اختياري: HASAD_FFMPEG=off لإيقافه)
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
ENV NODE_ENV=production HASAD_MODE=live PORT=3000 HASAD_DB=/data/hasad.sqlite HASAD_UPLOADS=/data/uploads HASAD_BACKUPS=/data/backups
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server/server.js"]
