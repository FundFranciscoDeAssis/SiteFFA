// Identifica o deploy atual (o Admin usa para saber quando a alteração já foi publicada).
module.exports = { commit: process.env.VERCEL_GIT_COMMIT_SHA || "local" };
