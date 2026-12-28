FROM mcr.microsoft.com/playwright:v1.65.1-noble
WORKDIR /verifier
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
CMD ["node","scripts/run-tests.mjs"]
