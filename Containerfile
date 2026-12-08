FROM docker.io/library/node:22-alpine

ENV NODE_ENV=production \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate

WORKDIR /app

# Dependencies first so source edits don't invalidate the install layer.
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY tsconfig.json ./
COPY src ./src

# Never run as root; the bot needs no file system writes.
USER node

EXPOSE 8080
# NOTE: Podman's default OCI image format drops HEALTHCHECK; compose.yaml repeats it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# node + tsx directly: no package manager at run time, and SIGTERM reaches the bot.
ENTRYPOINT ["node", "--import", "tsx", "src/main.ts"]
