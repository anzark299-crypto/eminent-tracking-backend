const jwt = require("jsonwebtoken");
const User = require("../models/user");

const protect = async (req, res, next) => {
  let decoded;
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Access denied. No token provided." });
    }

    const token = authHeader.slice("Bearer ".length).trim();
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  try {
    if (!decoded?.userId) {
      return res.status(401).json({ message: "Invalid or expired token" });
    }

    const user = await User.findById(decoded.userId).select("_id role");
    if (!user) {
      return res.status(401).json({ message: "This account no longer exists. Please sign in again." });
    }

    req.user = { userId: String(user._id), role: user.role };
    return next();
  } catch (error) {
    // A database outage is not evidence that the user's token is invalid.
    console.error("Authentication account lookup failed:", error.message);
    return res.status(503).json({ message: "Unable to verify your session right now. Please retry." });
  }
};

module.exports = protect;
