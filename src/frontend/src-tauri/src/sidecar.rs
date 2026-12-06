//! Phase 3 Sidecar Supervision Blueprint (Inactive during Phase 1 & Phase 2 VSCode dev mode)
//!
//! When packaging the standalone Windows installer in Phase 3:
//! 1. Bind `127.0.0.1:0` to allocate a free ephemeral loopback port.
//! 2. Generate a 32-byte random hex `NOTEBOOK_API_TOKEN` and spawn the bundled
//!    `notebook-engine` Python sidecar binary on that port.
//! 3. Attach the sidecar handle to a Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`)
//!    so the engine process always exits cleanly without zombie processes.
//! 4. Poll `GET /api/v1/health` before revealing the main WebView window.
