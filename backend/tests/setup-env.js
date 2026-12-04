// Runs before each test file loads the app.
process.env.NODE_ENV = 'test';
// Safeguard: backend/.env points at the hosted database. Tests must never see it
// (dotenv would otherwise load it for any code path that reads MONGODB_URI).
const LOCAL = /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/;
if (process.env.MONGODB_URI && !LOCAL.test(process.env.MONGODB_URI)) delete process.env.MONGODB_URI;
if (process.env.MONGODB_TEST_URI && !LOCAL.test(process.env.MONGODB_TEST_URI)) {
  throw new Error('MONGODB_TEST_URI must point at a MongoDB on this machine; tests drop their databases.');
}
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/terralabs_jest_unused';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.FRONTEND_URL = 'http://localhost:8080';
// Never send real mail from tests; individual tests mock the transport.
process.env.EMAIL_USER = '';
process.env.EMAIL_PASS = '';

// supertest starts a short-lived server per request. With Node's default
// keep-alive agent a later request can reuse a socket that server already
// closed, which shows up as an occasional "socket hang up".
const http = require('http');
http.globalAgent = new http.Agent({ keepAlive: false });

// The routes log every request in detail; keep test output readable.
if (!process.env.TEST_VERBOSE) {
  console.log = () => {};
  console.info = () => {};
  console.warn = () => {};
}
