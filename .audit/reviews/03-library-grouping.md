1. **High — [library/repo.rs:237](/Users/nzws/ghq/github.com/nzws/pictax/src-tauri/src/library/repo.rs:237): A cancelled worker can overwrite another photo.**  
   Remove a root while a worker is decoding one of its photos, then import another root before decoding finishes. SQLite can reuse the deleted photo’s `INTEGER PRIMARY KEY`. The old worker commits by ID alone, overwriting the new photo’s metadata and import state. Cancellation is checked only before analysis.  
   **Fix:** Commit outcomes conditionally against the expected root, source path, fingerprint, and import generation; invalidate that generation atomically when removing a root.

2. **High — [library/repo.rs:142](/Users/nzws/ghq/github.com/nzws/pictax/src-tauri/src/library/repo.rs:142): Overlapping roots silently transfer photo ownership.**  
   Import `/Photos`, then `/Photos/Trip`. The second import conflicts on `source_path` and changes existing photos’ `root_id` to the nested root. Removing `/Photos/Trip` then cascades deletion of those photos, including their picks, recipes, and draft memberships, although `/Photos` remains registered.  
   **Fix:** Reject overlapping canonical roots, or represent root membership separately without transferring ownership during upsert.

3. **Medium — [library/scan.rs:35](/Users/nzws/ghq/github.com/nzws/pictax/src-tauri/src/library/scan.rs:35): Incomplete scans are treated as confirmed deletions.**  
   Rescan an unavailable external drive or a temporarily unreadable subdirectory. Traversal errors are discarded, and every omitted known file is marked `missing`. Regrouping then removes affected photos from automatic groups and may delete those groups. The import reports completion despite the scan failure.  
   **Fix:** Track traversal failures and mark files missing only within successfully enumerated directories; fail an unavailable-root scan without changing existing records.

4. **Medium — [library/scan.rs:82](/Users/nzws/ghq/github.com/nzws/pictax/src-tauri/src/library/scan.rs:82): Partial fingerprints can return stale or incorrect previews.**  
   Two equal-sized TIFFs with identical first 64 KiB but different pixel data receive the same cache key. Their thumbnails overwrite each other, and previews reuse whichever image was generated first. Likewise, modifying data beyond that prefix without changing size leaves an existing preview stale even after rescan detects the changed mtime.  
   **Fix:** Use a full-content hash for shared cache identity, or a cache key that reliably distinguishes both files and source revisions.

5. **Medium — [lib.rs:38](/Users/nzws/ghq/github.com/nzws/pictax/src-tauri/src/lib.rs:38): Interrupted imports never resume at startup.**  
   Quit after scan commits pending rows but before analysis or regrouping finishes. Startup creates an empty import tracker and starts no imports. Pending photos remain unprocessed indefinitely; a crash after analysis can also leave ready photos ungrouped. Recovery requires manually rescanning or adding the root again.  
   **Fix:** Persist import completion state and restart unfinished root imports during setup, including imports whose analysis finished but regrouping did not.