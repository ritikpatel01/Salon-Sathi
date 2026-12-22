FROM node:24-alpine

WORKDIR /workspace

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/mobile/package.json ./apps/mobile/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN npm ci

COPY . .

EXPOSE 5173
CMD ["npm", "run", "dev", "--workspace=web", "--", "--host", "0.0.0.0", "--port", "5173"]
