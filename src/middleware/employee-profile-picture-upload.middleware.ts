import type { RequestHandler } from "express";
import multer from "multer";
import path from "node:path";

const MAX_PROFILE_PICTURE_SIZE = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const ALLOWED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

class InvalidProfilePictureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidProfilePictureError";
  }
}

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: MAX_PROFILE_PICTURE_SIZE,
    files: 1,
  },

  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();

    const validMimeType = ALLOWED_MIME_TYPES.has(file.mimetype);
    const validExtension = ALLOWED_EXTENSIONS.has(extension);

    if (!validMimeType || !validExtension) {
      return callback(
        new InvalidProfilePictureError(
          "Invalid profile picture. Only JPG, JPEG, PNG and WEBP images are allowed.",
        ),
      );
    }

    callback(null, true);
  },
});

export const uploadEmployeeProfilePicture: RequestHandler = (
  req,
  res,
  next,
) => {
  upload.single("profilePicture")(req, res, (error: unknown) => {
    if (!error) {
      return next();
    }

    if (error instanceof InvalidProfilePictureError) {
      return res.status(400).json({
        success: false,
        data: null,
        error: {
          code: "INVALID_PROFILE_PICTURE",
          message: error.message,
        },
        meta: {
          timestamp: new Date().toISOString(),
        },
      });
    }

    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({
          success: false,
          data: null,
          error: {
            code: "PROFILE_PICTURE_TOO_LARGE",
            message: "Profile picture must not exceed 5 MB.",
          },
          meta: {
            timestamp: new Date().toISOString(),
          },
        });
      }

      return res.status(400).json({
        success: false,
        data: null,
        error: {
          code: "PROFILE_PICTURE_UPLOAD_ERROR",
          message:
            error.code === "LIMIT_UNEXPECTED_FILE"
              ? "Only one profile picture is allowed, using the field name 'profilePicture'."
              : "Unable to process the profile picture upload.",
        },
        meta: {
          timestamp: new Date().toISOString(),
        },
      });
    }

    return next(error);
  });
};
