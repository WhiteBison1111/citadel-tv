FROM node:22-alpine

RUN apk add --no-cache ffmpeg

WORKDIR /app
COPY package.json server.mjs ./

EXPOSE 11471
ENV PORT=11471 HOST=0.0.0.0

CMD ["node", "server.mjs"]
