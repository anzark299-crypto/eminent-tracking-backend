const multer = require("multer");
const path = require("path");

const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();

    if (extension !== ".xlsx") {
      return cb(new Error("Only .xlsx Excel workbooks are supported."));
    }

    cb(null, true);
  },
});

module.exports = uploadExcel;
