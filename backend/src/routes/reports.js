const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser, requireManager } = require('../middleware/auth');
const { teamWorkloadQuerySchema } = require('../validation/schemas');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;
const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('crypto');

const router = express.Router();

const UTILIZATION_THRESHOLDS = {
  OVERLOADED: 110,
  HIGH: 90,
  NORMAL: 60
};

function parsePositiveEnvNumber(raw, fallback, max = Infinity) {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) {
    return fallback;
  }
  return parsed;
}

function formatIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function normalizeEntryDate(rawDate) {
  if (typeof rawDate === 'number') {
    return new Date(rawDate).toISOString().slice(0, 10);
  }
  if (rawDate instanceof Date) {
    return rawDate.toISOString().slice(0, 10);
  }
  const str = String(rawDate);
  if (/^\d+$/.test(str)) {
    return new Date(Number(str)).toISOString().slice(0, 10);
  }
  return str.slice(0, 10);
}

function getCurrentIsoWeekRange() {
  const now = new Date();
  const day = now.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + diffToMonday));
  const sunday = new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6));
  return {
    start: formatIsoDate(monday),
    end: formatIsoDate(sunday)
  };
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function getWorkloadStatus(utilizationPct, totalHours = 0, overloadThresholdHours = null) {
  if (overloadThresholdHours !== null && overloadThresholdHours !== undefined) {
    if (totalHours > overloadThresholdHours) {
      return 'overloaded';
    }
  } else if (utilizationPct > UTILIZATION_THRESHOLDS.OVERLOADED) {
    return 'overloaded';
  }
  if (utilizationPct >= UTILIZATION_THRESHOLDS.HIGH) {
    return 'high';
  }
  if (utilizationPct >= UTILIZATION_THRESHOLDS.NORMAL) {
    return 'normal';
  }
  return 'underutilized';
}

// All routes require authentication
router.use(authenticateUser);

// Manager-only team workload report
router.get('/team-workload', requireManager, (req, res, next) => {
  const { error, value } = teamWorkloadQuerySchema.validate(req.query);
  if (error) {
    return next(error);
  }

  let start;
  let end;
  if (value.start && value.end) {
    start = formatIsoDate(value.start);
    end = formatIsoDate(value.end);
  } else if (value.start) {
    start = formatIsoDate(value.start);
    const endDate = new Date(value.start.getTime());
    endDate.setUTCDate(endDate.getUTCDate() + 6);
    end = formatIsoDate(endDate);
  } else if (value.end) {
    end = formatIsoDate(value.end);
    const startDate = new Date(value.end.getTime());
    startDate.setUTCDate(startDate.getUTCDate() - 6);
    start = formatIsoDate(startDate);
  } else {
    ({ start, end } = getCurrentIsoWeekRange());
  }

  const defaultCapacityHours = parsePositiveEnvNumber(
    process.env.DEFAULT_WEEKLY_CAPACITY_HOURS,
    40,
    168
  );
  const envOverloadThreshold = parsePositiveEnvNumber(
    process.env.OVERLOAD_THRESHOLD_HOURS,
    null,
    168
  );
  const overloadThresholdHours =
    value.overloadThreshold !== undefined ? value.overloadThreshold : envOverloadThreshold;

  const db = getDatabase();

  db.all(
    `SELECT u.email, u.name, u.weekly_capacity_hours, c.id AS client_id, c.name AS client_name,
            CASE
              WHEN typeof(we.date) IN ('integer', 'real') THEN date(we.date / 1000.0, 'unixepoch')
              ELSE substr(we.date, 1, 10)
            END AS date,
            we.id AS entry_id, we.hours
     FROM users u
     LEFT JOIN work_entries we
       ON we.user_email = u.email
      AND (
            CASE
              WHEN typeof(we.date) IN ('integer', 'real') THEN date(we.date / 1000.0, 'unixepoch')
              ELSE substr(we.date, 1, 10)
            END
          ) BETWEEN ? AND ?
     LEFT JOIN clients c ON we.client_id = c.id
     ORDER BY u.email, date`,
    [start, end],
    (err, rows) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      const memberMap = rows.reduce((acc, row) => {
        if (!acc.has(row.email)) {
          acc.set(row.email, {
            email: row.email,
            name: row.name ?? null,
            capacityHours: Number(row.weekly_capacity_hours ?? defaultCapacityHours),
            totalHours: 0,
            entryCount: 0,
            byClientMap: new Map(),
            byDayMap: new Map()
          });
        }

        const member = acc.get(row.email);
        if (row.entry_id !== null && row.entry_id !== undefined) {
          const hours = parseFloat(row.hours);
          member.totalHours += hours;
          member.entryCount += 1;

          if (row.client_id !== null && row.client_id !== undefined) {
            const existingClient = member.byClientMap.get(row.client_id);
            if (existingClient) {
              existingClient.hours += hours;
            } else {
              member.byClientMap.set(row.client_id, {
                clientId: row.client_id,
                clientName: row.client_name,
                hours
              });
            }
          }

          if (row.date !== null && row.date !== undefined) {
            const dateKey = normalizeEntryDate(row.date);
            member.byDayMap.set(dateKey, (member.byDayMap.get(dateKey) || 0) + hours);
          }
        }

        return acc;
      }, new Map());

      const members = Array.from(memberMap.values())
        .map((member) => {
          const totalHours = roundTo(member.totalHours, 2);
          const capacityHours = member.capacityHours;
          const utilizationPct = capacityHours > 0
            ? roundTo((totalHours / capacityHours) * 100, 1)
            : 0;
          const status = getWorkloadStatus(utilizationPct, totalHours, overloadThresholdHours);

          const byClient = Array.from(member.byClientMap.values())
            .map((item) => ({
              clientId: item.clientId,
              clientName: item.clientName,
              hours: roundTo(item.hours, 2)
            }))
            .sort((a, b) => b.hours - a.hours);

          const byDay = Array.from(member.byDayMap.entries())
            .map(([date, hours]) => ({
              date,
              hours: roundTo(hours, 2)
            }))
            .sort((a, b) => a.date.localeCompare(b.date));

          return {
            email: member.email,
            name: member.name,
            capacityHours,
            totalHours,
            entryCount: member.entryCount,
            utilizationPct,
            status,
            byClient,
            byDay
          };
        })
        .sort((a, b) => b.totalHours - a.totalHours);

      const memberCount = members.length;
      const totalHours = roundTo(
        members.reduce((sum, m) => sum + m.totalHours, 0),
        2
      );
      const avgUtilizationPct = memberCount > 0
        ? roundTo(
            members.reduce((sum, m) => sum + m.utilizationPct, 0) / memberCount,
            1
          )
        : 0;
      const overloadedCount = members.filter((m) => m.status === 'overloaded').length;

      res.json({
        period: { start, end },
        overloadThresholdHours,
        members,
        teamTotals: {
          memberCount,
          totalHours,
          avgUtilizationPct,
          overloadedCount
        }
      });
    }
  );
});

// Get hourly report for specific client
router.get('/client/:clientId', (req, res) => {
  const clientId = parseInt(req.params.clientId);
  
  if (isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }
  
  const db = getDatabase();
  
  // Verify client exists (clients are shared among authenticated users)
  db.get(
    'SELECT id, name FROM clients WHERE id = ?',
    [clientId],
    (err, client) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!client) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      // Get work entries for this client
      db.all(
        `SELECT id, hours, description, date, created_at, updated_at
         FROM work_entries 
         WHERE client_id = ? AND user_email = ? 
         ORDER BY date DESC`,
        [clientId, req.userEmail],
        (err, workEntries) => {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Internal server error' });
          }
          
          // Calculate total hours
          const totalHours = workEntries.reduce((sum, entry) => sum + parseFloat(entry.hours), 0);
          
          res.json({
            client: client,
            workEntries: workEntries,
            totalHours: totalHours,
            entryCount: workEntries.length
          });
        }
      );
    }
  );
});

// Export client report as CSV
router.get('/export/csv/:clientId', (req, res) => {
  const clientId = parseInt(req.params.clientId);
  
  if (isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }
  
  const db = getDatabase();
  
  // Verify client exists and get data (clients are shared among authenticated users)
  db.get(
    'SELECT id, name FROM clients WHERE id = ?',
    [clientId],
    (err, client) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!client) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      // Get work entries
      db.all(
        `SELECT hours, description, date, created_at
         FROM work_entries 
         WHERE client_id = ? AND user_email = ? 
         ORDER BY date DESC`,
        [clientId, req.userEmail],
        (err, workEntries) => {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Internal server error' });
          }
          
          // Create temporary CSV file
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const filename = `${client.name.replace(/[^a-zA-Z0-9]/g, '_')}_report_${timestamp}.csv`;
          const tempPath = path.join(__dirname, '../../temp', `${randomUUID()}.csv`);
          
          // Ensure temp directory exists
          const tempDir = path.dirname(tempPath);
          if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
          }
          
          const csvWriter = createCsvWriter({
            path: tempPath,
            header: [
              { id: 'date', title: 'Date' },
              { id: 'hours', title: 'Hours' },
              { id: 'description', title: 'Description' },
              { id: 'created_at', title: 'Created At' }
            ]
          });
          
          csvWriter.writeRecords(workEntries)
            .then(() => {
              // Send file and clean up
              res.download(tempPath, filename, (err) => {
                if (err) {
                  console.error('Error sending file:', err);
                }
                // Clean up temp file
                fs.unlink(tempPath, (unlinkErr) => {
                  if (unlinkErr) {
                    console.error('Error deleting temp file:', unlinkErr);
                  }
                });
              });
            })
            .catch((error) => {
              console.error('Error creating CSV:', error);
              res.status(500).json({ error: 'Failed to generate CSV report' });
            });
        }
      );
    }
  );
});

// Export client report as PDF
router.get('/export/pdf/:clientId', (req, res) => {
  const clientId = parseInt(req.params.clientId);
  
  if (isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }
  
  const db = getDatabase();
  
  // Verify client exists and get data (clients are shared among authenticated users)
  db.get(
    'SELECT id, name FROM clients WHERE id = ?',
    [clientId],
    (err, client) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!client) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      // Get work entries
      db.all(
        `SELECT hours, description, date, created_at
         FROM work_entries 
         WHERE client_id = ? AND user_email = ? 
         ORDER BY date DESC`,
        [clientId, req.userEmail],
        (err, workEntries) => {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Internal server error' });
          }
          
          // Create PDF
          const doc = new PDFDocument();
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const filename = `${client.name.replace(/[^a-zA-Z0-9]/g, '_')}_report_${timestamp}.pdf`;
          
          // Set response headers
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          
          // Pipe PDF to response
          doc.pipe(res);
          
          // Add content to PDF
          doc.fontSize(20).text(`Time Report for ${client.name}`, { align: 'center' });
          doc.moveDown();
          
          const totalHours = workEntries.reduce((sum, entry) => sum + parseFloat(entry.hours), 0);
          doc.fontSize(14).text(`Total Hours: ${totalHours.toFixed(2)}`);
          doc.text(`Total Entries: ${workEntries.length}`);
          doc.text(`Generated: ${new Date().toLocaleString()}`);
          doc.moveDown();
          
          // Add table header
          doc.fontSize(12).text('Date', 50, doc.y, { width: 100 });
          doc.text('Hours', 150, doc.y - 15, { width: 80 });
          doc.text('Description', 230, doc.y - 15, { width: 300 });
          doc.moveDown();
          
          // Add horizontal line
          doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
          doc.moveDown(0.5);
          
          // Add work entries
          workEntries.forEach((entry, index) => {
            const y = doc.y;
            
            // Check if we need a new page
            if (y > 700) {
              doc.addPage();
            }
            
            doc.text(entry.date, 50, doc.y, { width: 100 });
            doc.text(entry.hours.toString(), 150, y, { width: 80 });
            doc.text(entry.description || 'No description', 230, y, { width: 300 });
            doc.moveDown();
            
            // Add separator line every 5 entries
            if ((index + 1) % 5 === 0) {
              doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
              doc.moveDown(0.5);
            }
          });
          
          // Finalize PDF
          doc.end();
        }
      );
    }
  );
});

module.exports = router;
