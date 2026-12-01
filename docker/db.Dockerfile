# Build context: repository root. Builds a SQLite file from the synthetic seed into a shared volume.
FROM alpine:3.20
RUN apk add --no-cache sqlite
COPY data/synthetic_seed.sql /seed/synthetic_seed.sql
CMD ["sh", "-c", "if [ -f /data/timesheet.db ]; then echo \"Keeping existing /data/timesheet.db\"; exit 0; fi; sqlite3 /data/timesheet.db < /seed/synthetic_seed.sql && chown -R 1000:1000 /data && echo \"Seeded $(sqlite3 /data/timesheet.db 'SELECT COUNT(*) FROM work_entries') work entries\""]
