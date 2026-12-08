import apiHandler from "../netlify/functions/api.mjs";

// Vercel routes /api/* requests to this Web Standard function handler.
// Reuse the existing backend so Netlify and Vercel enforce the same auth and data rules.
export default {
  fetch(request) {
    return apiHandler(request);
  }
};
