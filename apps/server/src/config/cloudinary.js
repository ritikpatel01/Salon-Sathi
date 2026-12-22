const { authorize } = require("../bootstrap/startupPolicy");
let media;
let owner;

function createMedia(policy) {
  authorize(policy, "providers");
  if (policy.mode === "isolated") {
    const { Writable } = require("node:stream");
    const imageMimeType = (buffer) => {
      if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
      if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
      if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
      return null;
    };
    return { uploader: {
      upload_stream(options, done) {
        const chunks = [];
        return new Writable({
          write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); },
          final(next) {
            const image = Buffer.concat(chunks);
            const mimeType = imageMimeType(image);
            if (!mimeType) {
              const error = Object.assign(new Error("Unsupported local service image."), { code: "UNSUPPORTED_SERVICE_IMAGE" });
              done(error);
              return next(error);
            }
            done(null, { public_id: options.public_id, secure_url: `data:${mimeType};base64,${image.toString("base64")}` });
            next();
          },
        });
      },
      async destroy() { return { result: "not found" }; },
    } };
  }
  authorize(policy, "realMedia");
  const provider = require("cloudinary").v2;
  provider.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  return provider;
}

function configureMedia(policy) {
  media = createMedia(policy);
  owner = policy;
  return () => { media = owner = undefined; };
}

function verifyMediaOwner(policy) {
  authorize(policy, "providers");
  if (!media || owner !== policy) throw new Error("Media provider unavailable");
}

function getMedia() {
  const config = media?.config?.();
  if (!media || (media.config && !(config.cloud_name && config.api_key && config.api_secret))) {
    throw Object.assign(new Error("Cloudinary is not configured."), { code: "CLOUDINARY_NOT_CONFIGURED" });
  }
  return media;
}
module.exports = { createMedia, configureMedia, verifyMediaOwner, getMedia };
