FROM node:22-alpine

WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/protocol/package.json ./packages/protocol/package.json
COPY apps/gateway/package.json ./apps/gateway/package.json

RUN npm install --workspace @speechcoach/protocol --workspace @speechcoach/gateway --include-workspace-root

COPY packages/protocol ./packages/protocol
COPY apps/gateway ./apps/gateway

EXPOSE 8787

CMD ["npm", "--workspace", "@speechcoach/gateway", "run", "start"]
