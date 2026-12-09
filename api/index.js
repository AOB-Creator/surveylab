// Vercel Function: every /api/* request is rewritten here (vercel.json) and handled by the NestJS app,
// which is compiled to apps/api/dist by the build command.
module.exports = require('../apps/api/dist/src/vercel').default;
