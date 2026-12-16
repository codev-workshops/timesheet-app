---
description: SQL safety rules for backend routes
trigger: glob
globs: "backend/src/routes/**"
---

Never interpolate values into SQL strings. Use `?` placeholders for all query parameters. Scope `work_entries` queries with `user_email = ?` so each user's time entries stay isolated; `clients` are shared across all authenticated users (do not filter `clients` by `user_email`), and client reports aggregate all entries for the client.
