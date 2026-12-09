const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');

const router = express.Router();

const DEFAULT_DEADLINE_DAYS = 14;
const MAX_DEADLINE_DAYS = 365;

// All routes require authentication
router.use(authenticateUser);

/**
 * GET /api/dashboard/team-workload
 *
 * Returns team-wide workload aggregations across all users (intentionally not scoped
 * to req.userEmail, consistent with the app's shared-data dashboard model):
 * - hoursByUser: hours logged in the current week (since most recent Sunday via
 *   date('now', 'weekday 0', '-7 days')) ranked by total_hours DESC
 * - upcomingDeadlines: clients with deadlines in the next N days (default 14, via ?days=),
 *   annotated with users who logged entries for that client in the last 30 days
 * - topClients: top 10 clients ranked by active work entry count DESC
 */
router.get('/team-workload', (req, res) => {
  let days = DEFAULT_DEADLINE_DAYS;

  if (req.query.days !== undefined) {
    const parsedDays = Number(req.query.days);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > MAX_DEADLINE_DAYS) {
      return res.status(400).json({
        error: `Invalid days parameter. Must be an integer between 1 and ${MAX_DEADLINE_DAYS}`
      });
    }
    days = parsedDays;
  }

  const db = getDatabase();
  const daysModifier = `+${days} days`;

  const hoursByUserQuery = `
    SELECT user_email, SUM(hours) AS total_hours, COUNT(*) AS entry_count
    FROM work_entries
    WHERE date >= date('now', 'weekday 0', '-7 days')
    GROUP BY user_email
    ORDER BY total_hours DESC
  `;

  const upcomingDeadlinesQuery = `
    SELECT
      c.id,
      c.name,
      c.deadline,
      CAST(julianday(c.deadline) - julianday(date('now')) AS INTEGER) AS days_remaining,
      GROUP_CONCAT(DISTINCT we.user_email) AS recent_contributors
    FROM clients c
    LEFT JOIN work_entries we
      ON we.client_id = c.id
      AND we.date >= date('now', '-30 days')
    WHERE c.deadline IS NOT NULL
      AND c.deadline >= date('now')
      AND c.deadline <= date('now', ?)
    GROUP BY c.id
    ORDER BY c.deadline ASC
  `;

  const topClientsQuery = `
    SELECT c.id, c.name, COUNT(we.id) AS active_entries, SUM(we.hours) AS total_hours
    FROM clients c
    JOIN work_entries we ON we.client_id = c.id
    GROUP BY c.id
    ORDER BY active_entries DESC
    LIMIT 10
  `;

  db.all(hoursByUserQuery, [], (err, hoursByUser) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }

    db.all(upcomingDeadlinesQuery, [daysModifier], (err, deadlineRows) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      db.all(topClientsQuery, [], (err, topClients) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        const upcomingDeadlines = deadlineRows.map((row) => ({
          id: row.id,
          name: row.name,
          deadline: row.deadline,
          days_remaining: row.days_remaining,
          contributors: row.recent_contributors
            ? row.recent_contributors.split(',').filter(Boolean)
            : []
        }));

        res.json({
          windowDays: days,
          weekPeriod: 'current_week_from_sunday',
          hoursByUser,
          upcomingDeadlines,
          topClients
        });
      });
    });
  });
});

module.exports = router;
