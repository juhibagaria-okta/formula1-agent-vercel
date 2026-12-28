// Vercel Function entrypoint. vercel.json rewrites every path here, and the Express
// app routes on the original URL (/login, /callback, /chat, /api/*, /health).
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

export default createApp(loadConfig());
