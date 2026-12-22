const { initializeApp, cert, getApps } = require("firebase-admin/app");

let firebaseApp = null;

try {
  let serviceAccount = null;

  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    serviceAccount = JSON.parse(
      Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, "base64").toString("utf8")
    );
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  }

  if (serviceAccount) {
    firebaseApp = getApps().length
      ? getApps()[0]
      : initializeApp({ credential: cert(serviceAccount) });
    console.log("Firebase Admin initialized from environment credentials.");
  } else {
    console.warn("Firebase Admin credentials not configured; push notifications are disabled.");
  }
} catch (error) {
  console.error("Firebase Admin initialization failed; push notifications are disabled:", error.message);
}

module.exports = firebaseApp;
