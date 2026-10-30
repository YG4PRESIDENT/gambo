FROM node:24.22.1-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/package.json
COPY packages/core/package.json packages/core/package.json
COPY tools/dependency-compat.mjs tools/dependency-compat.mjs
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.22.1-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 EXECUTION_ENV=live PORT=3010
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3010
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health/live').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
# Separate worker service overrides CMD with: node tools/start-node.mjs --worker
# No SQL migration, provisioning, signer or transaction is run at container start.
CMD ["node", "tools/start-node.mjs"]
