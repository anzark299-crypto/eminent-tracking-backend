const { initializeApp, cert, getApps } = require("firebase-admin/app");
const fs = require("fs");
const path = require("path");

let firebaseApp = null;

try {
  let serviceAccount = null;

  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    serviceAccount = JSON.parse(
      Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, "base64").toString("utf8")
    );
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } else {
    const localKeyPath = path.join(__dirname, "../../serviceAccountKey.json");

    if (fs.existsSync(localKeyPath)) {
      serviceAccount = require(localKeyPath);
    }
  }

  if (serviceAccount) {
    firebaseApp = getApps().length
      ? getApps()[0]
      : initializeApp({ credential: cert(serviceAccount) });

    console.log("Firebase Admin initialized successfully.");
  } else {
    console.warn("Firebase Admin credentials not configured; push notifications are disabled.");
  }
} catch (error) {
  console.error("Firebase Admin initialization failed; push notifications are disabled:", error.message);
}

module.exports = firebaseApp;
