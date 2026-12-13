const mongoose = require("mongoose");
const models = require("../models");

let connection;
async function connect() {
  if (connection) return connection;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw Object.assign(new Error("MongoDB is not configured"), { status: 503 });
  connection = (async () => {
    await mongoose.connect(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 5000 });
    for (const model of Object.values(models)) await model.init();
    return mongoose.connection;
  })().catch((cause) => {
    connection = undefined;
    throw Object.assign(new Error("Database unavailable"), { status: 503, cause });
  });
  return connection;
}
module.exports = connect;
