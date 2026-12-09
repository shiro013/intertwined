# Builds ONLY the Node server (folder "server"). The Flutter app is not part of this image.
# Used by hosts that build from a Dockerfile, such as SnapDeploy. Render ignores it when
# "Root Directory" is set to "server".
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

# Install production dependencies first (cached unless package files change).
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

# Then the server code. The root .dockerignore keeps secrets (.env) and the Flutter app out.
COPY server/ ./

# Uploaded photos go to /app/uploads. Hosts without a persistent disk lose them on restart.
RUN mkdir -p uploads && chown -R node:node /app
USER node

# The host sets PORT; the server reads it. 3000 is only the fallback.
EXPOSE 3000
CMD ["node", "src/index.js"]
