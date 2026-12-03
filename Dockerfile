# Container image for GoFind (used by Hugging Face Spaces or any Docker host).
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Data lives in /tmp so the app can write to it as a non-root user.
# It is not permanent: it resets whenever the container restarts.
ENV NODE_ENV=production DATA_DIR=/tmp/gofind-data PORT=7860 TRUST_PROXY=1
RUN chown -R 1000:1000 /app
USER 1000
EXPOSE 7860
CMD ["node", "server/index.js"]
