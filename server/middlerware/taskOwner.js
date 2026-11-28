import { db } from "../firebase.js";

export async function taskOwner(req, res, next) {
  try {
    const ref = db.collection("tasks").doc(req.params.id);
    const doc = await ref.get();

    if (!doc.exists) {
      return res.status(404).json({
        success: false,
        message: "Task not found",
      });
    }

    if (doc.data().userId !== req.user.uid) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    req.taskRef = ref;
    req.task = doc;

    next();
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}