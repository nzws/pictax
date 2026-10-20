Ranked by owner impact. Row numbers below are TSV line numbers, including the header.

1. **Instagram readiness remains unproved.** Rows **9, 24, 27**; commits `58d64b0`, `5697f6a`. The client and connection UI exist, but the E2E connection test fabricates the OAuth redirect and uses the fake backend. `docs/instagram-api.md` explicitly leaves desktop redirect support and development-mode publishing unresolved. No recorded real OAuth → R2 fetch → approved test-post result closes the acceptance criterion.

2. **“Final gates” has weak audit evidence.** Row **27** cites `90f6fe3`, which changes only `AGENTS.md`; the cited screenshots are absent from the checkout and ignored by Git. No retained command output or CI-run reference proves the claimed check/E2E/build results. Also, `pnpm build` builds the frontend—not an installable Tauri app/DMG—and CI runs neither E2E nor packaging.

3. **The real desktop integration gap is broader than command names.** Rows **23, 30**; `d89756c`. The parity test compares registered names only. It cannot verify argument serialization, runtime responses/events, asset-protocol permissions, folder dialogs, Keychain access, or WebView rendering. The logged **INCONCLUSIVE** is appropriate; the substitute test closes only one narrow failure mode.

4. **The export-cache fix weakens the review’s requested guarantee.** Row **13**; `c952df1`, review **02**, `src-tauri/src/edit/repo.rs`. The fix keys exports on source size and mtime, rather than content identity. A same-size replacement preserving mtime can still return stale output. The later full-file hashing fix (`a00da51`, row **19**) protects library cache identity but is not used by this export key.

5. **Preview/export equivalence is only partially verified.** Rows **10, 24**; `6282252`, review **05 #6**. Shared vectors verify LUT arithmetic; the new preview test uses a mocked canvas whose transforms do nothing and whose resampling always returns grey. It proves operation order, not actual browser-versus-Rust crop, rotation, interpolation, or colour fidelity. There is no demonstrated cross-renderer image comparison.

6. **Performance and decoder choices lack representative evidence.** Rows **5, 19**; `ee5cd69`, `4c83304`. The “0.64 s/GB” measurement has no retained benchmark, hardware, storage, or workload description. The vertical slice uses five synthetic JPEGs; HEIC coverage is a generated round-trip, and there is no camera RAW fixture. Thousands-of-photos responsiveness, external-drive behaviour, and camera-specific decoding remain unestablished.

7. **Review and regression provenance is overstated.** Rows **19–21, 24, 29**. Fix commits contain relevant tests, but the reports contain findings—not failing-before/passing-after output, the claimed ten repeated runs, or the mutation run. Review **06** also has no reviewed base/head or coverage record establishing that it replaced the abandoned foundation review. Treat those historical verification claims as uncorroborated, rather than disproved.

8. **Parallel implementation ran ahead of the integration contract.** Rows **2, 11, 16, 28**; `1b31f48`, `29212fb`. “Contract and types are fixed” was contradicted by stopgap settings/snapshot implementations and later adaptations for approval states, import errors, and auth commands. Live publishing also landed before the integrated Mock vertical slice (`2ab2f7b`). The history shows real integration rework and premature scope expansion, despite the later fixes.

No files modified; tests were not rerun.