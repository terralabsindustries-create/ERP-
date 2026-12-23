#!/bin/zsh
# Demo API on :4111 against the LOCAL carbon_training_ml DB. Runs from .demo-run so the
# backend's own .env (production credentials) is never loaded. Mail goes to the local sink.
cd "/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/.demo-run"
exec env -i PATH="$PATH" HOME="$HOME" TZ=Asia/Kolkata \
  MONGODB_URI=mongodb://127.0.0.1:27017/carbon_training_ml PORT=4111 NODE_ENV=development \
  JWT_SECRET=demo-training-local-secret FRONTEND_URL=http://localhost:5184 CORS_ORIGINS=http://localhost:5184 \
  BASE_URL=http://localhost:4111 \
  EMAIL_HOST=127.0.0.1 EMAIL_PORT=2525 EMAIL_USER=demo EMAIL_PASS=demo EMAIL_FROM="Nila Print House <billing@nilaprint.test>" \
  node ../../backend/src/server.js
