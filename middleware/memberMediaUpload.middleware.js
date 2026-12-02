import multer from "multer";
import path from "path";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";

const AVATAR_DIR = "uploads/avatars";
const DOC_DIR = "uploads/member-docs";

for (const dir of [AVATAR_DIR, DOC_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const targetDir = file.fieldname === "avatar" ? AVATAR_DIR : DOC_DIR;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    cb(null, targetDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  },
});

const fileFilter = (req, file, cb) => {
  if (file.fieldname === "avatar") {
    const allowed = /\.(jpg|jpeg|png|webp)$/i.test(file.originalname) && /^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype);
    return allowed
      ? cb(null, true)
      : cb(new Error("Profile photo must be a JPG, JPEG, PNG, or WEBP image"), false);
  }

  const allowedDoc = /\.(pdf|doc|docx|jpg|jpeg|png|webp)$/i.test(file.originalname);
  return allowedDoc
    ? cb(null, true)
    : cb(new Error("Supporting document must be PDF, DOC, DOCX, or an image"), false);
};

const memberMediaUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
});

export default memberMediaUpload;
