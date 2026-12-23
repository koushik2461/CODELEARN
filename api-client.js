(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CodelearnApi = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  const STORAGE_KEY = "codelearn-api-session";
  const DEFAULT_BASE = "http://127.0.0.1:4174";
  function createClient({ baseUrl = DEFAULT_BASE, fetchImpl = globalThis.fetch, storage = globalThis.sessionStorage } = {}) {
    let session = null;
    try { session = JSON.parse(storage?.getItem(STORAGE_KEY) || "null"); } catch { session = null; }
    function saveSession(value) {
      session = value && typeof value.accessToken === "string" && typeof value.refreshToken === "string" ? value : null;
      try { if (session) storage?.setItem(STORAGE_KEY, JSON.stringify(session)); else storage?.removeItem(STORAGE_KEY); } catch { /* Keep current-tab state when storage is unavailable. */ }
    }
    function getSession() { return session; }
    function responseError(payload, status) {
      const error = new Error(payload?.error?.message || `Backend request failed (${status}).`);
      error.code = payload?.error?.code || (status === 503 ? "backend_unavailable" : "backend_request_failed");
      error.status = status;
      return error;
    }
    function credentials(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw Object.assign(new TypeError("Credentials must be provided as { email, password }."), { code: "invalid_credentials" });
      const email = typeof value.email === "string" ? value.email.trim() : "";
      const password = typeof value.password === "string" ? value.password : "";
      if (!email || !password) throw Object.assign(new TypeError("Enter an email and password."), { code: "invalid_credentials" });
      return { email, password };
    }
    async function request(path, { method = "GET", body, retry = true } = {}) {
      const headers = { accept: "application/json" };
      if (session?.accessToken) headers.authorization = `Bearer ${session.accessToken}`;
      if (body !== undefined) headers["content-type"] = "application/json";
      let response;
      try { response = await fetchImpl(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
      catch { throw Object.assign(new Error("Cannot reach the optional Codelearn backend. Your local learning is still available."), { code: "backend_unavailable" }); }
      if (response.status === 401 && retry && session?.refreshToken && path !== "/api/v1/auth/refresh") {
        try {
          const refreshed = await rawRequest("/api/v1/auth/refresh", { method: "POST", body: { refreshToken: session.refreshToken } });
          if (refreshed.session?.accessToken && refreshed.session?.refreshToken) { saveSession(refreshed.session); return request(path, { method, body, retry: false }); }
        } catch { /* Clear stale credentials below. */ }
        saveSession(null);
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw responseError(payload, response.status);
      return payload;
    }
    async function rawRequest(path, { method = "GET", body } = {}) {
      const headers = { accept: "application/json" };
      if (body !== undefined) headers["content-type"] = "application/json";
      let response;
      try { response = await fetchImpl(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
      catch { throw Object.assign(new Error("Cannot reach the optional Codelearn backend."), { code: "backend_unavailable" }); }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw responseError(payload, response.status);
      return payload;
    }
    return {
      getSession, saveSession,
      health: () => rawRequest("/health"),
      signUp: async (input) => { const body = credentials(input); const result = await rawRequest("/api/v1/auth/signup", { method: "POST", body }); if (result.session) saveSession(result.session); return result; },
      signIn: async (input) => { const body = credentials(input); const result = await rawRequest("/api/v1/auth/login", { method: "POST", body }); if (!result.session?.accessToken) throw new Error("Sign-in did not return an active session. Check email verification and try again."); saveSession(result.session); return result; },
      signOut: async () => { try { if (session?.accessToken) await request("/api/v1/auth/logout", { method: "POST", body: {} }); } catch { /* Local sign-out must still work offline. */ } finally { saveSession(null); } },
      validateSession: () => request("/api/v1/session"),
      profile: () => request("/api/v1/me"),
      updateProfile: (changes) => request("/api/v1/me", { method: "PATCH", body: changes }),
      progressSummary: () => request("/api/v1/me/progress/summary"),
      curriculum: () => request("/api/v1/curriculum"),
      questions: (lessonId, level, locale) => request(`/api/v1/lessons/${encodeURIComponent(lessonId)}/levels/${encodeURIComponent(level)}/questions?locale=${encodeURIComponent(locale)}`),
      startPracticeSession: (lessonId, levelNumber) => request("/api/v1/practice-sessions", { method: "POST", body: { lessonId, levelNumber } }),
      submitAttempt: (sessionId, questionId, selectedOptionId, locale) => request(`/api/v1/practice-sessions/${encodeURIComponent(sessionId)}/attempts`, { method: "POST", body: { questionId, selectedOptionId, locale } }),
      finalizePracticeSession: (sessionId) => request(`/api/v1/practice-sessions/${encodeURIComponent(sessionId)}/finalize`, { method: "POST", body: {} }),
      abandonPracticeSession: (sessionId) => request(`/api/v1/practice-sessions/${encodeURIComponent(sessionId)}/abandon`, { method: "POST", body: {} }),
      submitCode: (sessionId, questionId, sourceCode, language = "c") => request(`/api/v1/practice-sessions/${encodeURIComponent(sessionId)}/submissions`, { method: "POST", body: { questionId, language, sourceCode } }),
      practiceHistory: () => request("/api/v1/submissions"),
      workspace: () => request("/api/v1/workspace"),
      projects: () => request("/api/v1/workspace/projects"),
      createProject: (name) => request("/api/v1/workspace/projects", { method: "POST", body: { name } }),
      projectFiles: (projectId) => request(`/api/v1/workspace/projects/${encodeURIComponent(projectId)}/files`),
      createProjectFile: (projectId, file) => request(`/api/v1/workspace/projects/${encodeURIComponent(projectId)}/files`, { method: "POST", body: file }),
      updateProjectFile: (fileId, changes) => request(`/api/v1/workspace/files/${encodeURIComponent(fileId)}`, { method: "PATCH", body: changes }),
      deleteProjectFile: (fileId) => request(`/api/v1/workspace/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }),
      programs: () => request("/api/v1/programs"),
      getProgram: (id) => request(`/api/v1/programs/${encodeURIComponent(id)}`),
      createProgram: (program) => request("/api/v1/programs", { method: "POST", body: program }),
      updateProgram: (id, changes) => request(`/api/v1/programs/${encodeURIComponent(id)}`, { method: "PATCH", body: changes }),
      deleteProgram: (id) => request(`/api/v1/programs/${encodeURIComponent(id)}`, { method: "DELETE" }),
      adminStatus: () => request("/api/v1/admin/status"),
      adminCurriculum: () => request("/api/v1/admin/curriculum"),
      adminStudents: () => request("/api/v1/admin/students"),
      adminStudentProgress: (userId) => request(`/api/v1/admin/students/${encodeURIComponent(userId)}/progress`),
      adminSetCurriculumStatus: (kind, id, status) => request(`/api/v1/admin/curriculum/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/status`, { method: "PATCH", body: { status } }),
      adminUpdateTranslation: (kind, id, locale, changes) => request(`/api/v1/admin/content/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/${encodeURIComponent(locale)}`, { method: "PATCH", body: changes }),
      adminAudit: (filters = {}) => { const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)); const value = query.toString(); return request(`/api/v1/admin/audit${value ? `?${value}` : ""}`); },
      request
    };
  }
  return { createClient, STORAGE_KEY, DEFAULT_BASE };
});
