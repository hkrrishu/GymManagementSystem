require("../utils/config");
const mongoose = require("mongoose");
const connect = require("../utils/dbConnection");
const { addMember } = require("../controllers/userController");
const { jwtSecret } = require("../utils/config");

async function main() {
  jwtSecret();
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 12) throw new Error("Set ADMIN_PASSWORD to at least 12 characters");
  await connect();
  const user = await addMember({
    name: process.env.ADMIN_NAME, email: process.env.ADMIN_EMAIL, phone: process.env.ADMIN_PHONE, password,
  }, "admin");
  console.log("Owner account created for " + user.email);
}
main().catch((error) => {
  console.error(error.code === 11000 ? "Email already registered" : error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
