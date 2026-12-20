FROM node:22-alpine
WORKDIR /app
COPY src ./src
RUN adduser -D app && mkdir -p /data && chown app /data
USER app
ENV YDPC_DATA_DIR=/data
CMD ["node","src/keepalive.js"]
