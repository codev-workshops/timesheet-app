---
description: SQL safety rules for backend routes
trigger: glob
globs: "backend/src/routes/**"
---

Never interpolate values into SQL strings. Use PostgreSQL positional parameters (`$1`, `$2`, etc.) and scope tenant queries by `user_email` so data stays isolated per user.
