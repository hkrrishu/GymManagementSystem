const { randomUUID } = require("node:crypto");
const sharp = require("sharp");
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const { fail } = require("../utils/validation");

let client;
function storage() {
  const bucket = process.env.AWS_PROFILE_BUCKET;
  const region = process.env.AWS_REGION;
  if (!bucket || !region) fail(503, "Profile photo storage is unavailable");
  client ||= new S3Client({ region });
  return { bucket, client };
}

async function normalize(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 2 * 1024 * 1024) fail(400, "Choose an image up to 2 MB");
  try {
    const image = sharp(buffer, { limitInputPixels: 16_000_000, failOn: "warning" });
    const { format, pages } = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(format) || pages > 1) throw new Error("Unsupported image");
    return await image.rotate().resize(480, 480, { fit: "cover" }).flatten({ background: "#0e1210" }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    fail(400, "Choose a valid, non-animated JPEG, PNG or WebP image");
  }
}

async function upload(memberId, bytes) {
  const { bucket, client } = storage();
  const key = "gympulse/profile/" + memberId + "/" + randomUUID() + ".jpg";
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: "image/jpeg" }));
  return key;
}

async function read(key) {
  const { bucket, client } = storage();
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return Buffer.from(await object.Body.transformToByteArray());
}

async function remove(key) {
  if (!key) return;
  try {
    const { bucket, client } = storage();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    console.error("Profile photo cleanup:", error.name);
  }
}

module.exports = { normalize, upload, read, remove };
