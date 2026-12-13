require("../utils/config");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const connect = require("../utils/dbConnection");
const models = require("../models");

async function main() {
  await connect();
  for (const model of Object.values(models)) {
    const indexes = await model.listIndexes();
    for (const [key, options] of model.schema.indexes()) {
      const actual = indexes.find((index) => JSON.stringify(index.key) === JSON.stringify(key));
      assert.ok(actual, model.modelName + " is missing " + JSON.stringify(key));
      for (const setting of ["unique", "sparse", "partialFilterExpression", "expireAfterSeconds"]) {
        if (options[setting] !== undefined) assert.deepEqual(actual[setting], options[setting]);
      }
    }
    console.log(model.modelName + " indexes verified");
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
