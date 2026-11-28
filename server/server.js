import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { db, auth } from "./firebase.js";
import { authenticate } from "./middlerware/authenticate.js";
import { authorize } from "./middlerware/authorize.js";
import { taskOwner } from "./middlerware/taskOwner.js";
import path from "node:path";
import { fileURLToPath } from "node:url";


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json());

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "Express server is running",
  });
});

const PORT = process.env.PORT || 5000;
app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;

    const user = await auth.createUser({
      email,
      password,
      displayName: name,
    });

    res.status(201).json({
      success: true,
      data: {
        uid: user.uid,
        name: user.displayName,
        email: user.email,
      },
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
});
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${process.env.FIREBASE_API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          password,
          returnSecureToken: true,
        }),
      },
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
    }

    res.json({
      success: true,
      data: {
        uid: data.localId,
        email: data.email,
        token: data.idToken,
        refreshToken: data.refreshToken,
        expiresIn: data.expiresIn,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/auth/me", authenticate, async (req, res) => {
  res.json({
    success: true,
    data: {
      uid: req.user.uid,
      email: req.user.email,
      name: req.user.name,
    },
  });
});
app.get("/api/admin/users", authenticate, authorize("admin"), async (req, res) => {
    try {
      const result = await auth.listUsers();

      res.json({
        success: true,
        data: result.users.map((user) => ({
          uid: user.uid,
          name: user.displayName,
          email: user.email,
          role: user.customClaims?.role || "user",
        })),
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  },
);
app.use("/api/tasks", authenticate);
app.use("/api/projects", authenticate);

app.post("/api/tasks", async (req, res) => {
  try {
    const task = {
      title: req.body.title,
      description: req.body.description,
      projectId: req.body.projectId || null,
      completed: false,
      userId: req.user.uid,
      createdAt: new Date(),
    };

    const doc = await db.collection("tasks").add(task);

    res.status(201).json({
      success: true,
      id: doc.id,
      message: "Task created",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/tasks", async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 5));

    let query = db.collection("tasks").where("userId", "==", req.user.uid);

    if (req.query.completed !== undefined) {
      query = query.where("completed", "==", req.query.completed === "true");
    }

    query = query.orderBy("createdAt", "desc");

    if (req.query.cursor) {
      const lastDoc = await db.collection("tasks").doc(req.query.cursor).get();

      if (!lastDoc.exists || lastDoc.data().userId !== req.user.uid) {
        return res.status(400).json({
          success: false,
          message: "Invalid cursor",
        });
      }

      query = query.startAfter(lastDoc);
    }

    const snapshot = await query.limit(limit + 1).get();

    const hasMore = snapshot.docs.length > limit;
    const docs = snapshot.docs.slice(0, limit);

    const tasks = docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json({
      success: true,
      data: tasks,
      pagination: {
        limit,
        hasMore,
        nextCursor: hasMore ? docs[docs.length - 1].id : null,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/tasks/:id", taskOwner, (req, res) => {
  res.json({
    success: true,
    data: {
      id: req.task.id,
      ...req.task.data(),
    },
  });
});
app.patch("/api/tasks/:id", taskOwner, async (req, res) => {
  try {
    const allowedFields = ["title", "description", "completed"];

    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }

    await req.taskRef.update({
      ...updates,
      updatedAt: new Date(),
    });

    res.json({
      success: true,
      message: "Task updated",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.delete("/api/tasks/:id", taskOwner, async (req, res) => {
  try {
    await db.recursiveDelete(req.taskRef);

    res.json({
      success: true,
      message: "Task deleted",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.post("/api/projects", async (req, res) => {
  try {
    if (req.body.projectId) {
      const project = await db
        .collection("projects")
        .doc(req.body.projectId)
        .get();

      if (!project.exists || project.data().userId !== req.user.uid) {
        return res.status(403).json({
          success: false,
          message: "Invalid or inaccessible project",
        });
      }
    }

    const doc = await db.collection("projects").add({
      name: req.body.name,
      userId: req.user.uid,
      createdAt: new Date(),
    });

    res.status(201).json({
      success: true,
      id: doc.id,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.get("/api/projects/:id/tasks", async (req, res) => {
  try {
    const project = await db.collection("projects").doc(req.params.id).get();

    if (!project.exists) {
      return res.status(404).json({
        success: false,
        message: "Project not found",
      });
    }

    if (project.data().userId !== req.user.uid) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    const snapshot = await db
      .collection("tasks")
      .where("projectId", "==", req.params.id)
      .where("userId", "==", req.user.uid)
      .get();

    res.json({
      success: true,
      data: {
        id: project.id,
        ...project.data(),
        tasks: snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});
app.post("/api/tasks/:id/comments", taskOwner, async (req, res) => {
  try {
    const task = db.collection("tasks").doc(req.params.id);

    if (!(await task.get()).exists) {
      return res.status(404).json({
        success: false,
        message: "Task not found",
      });
    }

    const doc = await task.collection("comments").add({
      message: req.body.message,
      createdAt: new Date(),
    });

    res.status(201).json({
      success: true,
      id: doc.id,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

const clientDist = path.join(__dirname, "../client/dist");

app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API not found",
  });
});

app.use(express.static(clientDist));

app.get(/.*/, (req, res) => {
  res.sendFile(path.join(clientDist, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
