const mongoose = require('mongoose');

const BASE_URI = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017';

/** Tests drop databases: refuse anything that is not a MongoDB on this machine. */
const assertLocal = (uri) => {
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(uri)) {
    throw new Error('Refusing to run tests against a non-local MongoDB. Set MONGODB_TEST_URI to a local server (mongodb://127.0.0.1:27017).');
  }
};
assertLocal(BASE_URI);

/** Connect to a fresh database just for this test file. */
async function connectTestDb(label) {
  const name = `terralabs_test_${label}_${process.pid}_${Date.now()}`;
  await mongoose.connect(`${BASE_URI}/${name}`);
  return name;
}

async function disconnectTestDb() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
}

module.exports = { connectTestDb, disconnectTestDb };
