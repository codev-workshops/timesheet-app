import React, { useState } from 'react';
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  type SelectChangeEvent,
} from '@mui/material';
import {
  Groups as GroupsIcon,
  AccessTime as AccessTimeIcon,
  Event as EventIcon,
  Business as BusinessIcon,
} from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import type {
  TeamWorkloadUserHours,
  UpcomingDeadline,
  TopClient,
} from '../types/api';

const DEADLINE_WINDOW_OPTIONS = [7, 14, 30, 60];

const TeamDashboardPage: React.FC = () => {
  const [days, setDays] = useState<number>(14);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['teamWorkload', days],
    queryFn: () => apiClient.getTeamWorkload(days),
  });

  const handleDaysChange = (event: SelectChangeEvent<number>) => {
    setDays(Number(event.target.value));
  };

  if (isLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  if (isError) {
    return (
      <Alert severity="error">
        Failed to load team workload dashboard. Please try again.
      </Alert>
    );
  }

  const hoursByUser: TeamWorkloadUserHours[] = data?.hoursByUser ?? [];
  const upcomingDeadlines: UpcomingDeadline[] = data?.upcomingDeadlines ?? [];
  const topClients: TopClient[] = data?.topClients ?? [];

  const totalWeeklyHours = hoursByUser.reduce(
    (sum, member) => sum + Number(member.total_hours || 0),
    0
  );

  const summaryCards = [
    {
      title: 'Active Members (Week)',
      value: hoursByUser.length,
      icon: <GroupsIcon />,
      color: '#1976d2',
    },
    {
      title: 'Team Hours (Week)',
      value: totalWeeklyHours.toFixed(2),
      icon: <AccessTimeIcon />,
      color: '#388e3c',
    },
    {
      title: `Deadlines (${days}d)`,
      value: upcomingDeadlines.length,
      icon: <EventIcon />,
      color: '#d32f2f',
    },
    {
      title: 'Active Clients',
      value: topClients.length,
      icon: <BusinessIcon />,
      color: '#f57c00',
    },
  ];

  const getUrgencyColor = (daysRemaining: number): 'error' | 'warning' | 'info' => {
    if (daysRemaining <= 3) return 'error';
    if (daysRemaining <= 7) return 'warning';
    return 'info';
  };

  const formatDaysRemaining = (daysRemaining: number): string => {
    if (daysRemaining === 0) return 'Due today';
    if (daysRemaining === 1) return '1 day left';
    return `${daysRemaining} days left`;
  };

  return (
    <Box>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={3} flexWrap="wrap" gap={2}>
        <Typography variant="h4">Team Workload Dashboard</Typography>
        <FormControl size="small" sx={{ minWidth: 180 }}>
          <InputLabel id="deadline-window-label">Deadline Window</InputLabel>
          <Select
            labelId="deadline-window-label"
            value={days}
            label="Deadline Window"
            onChange={handleDaysChange}
          >
            {DEADLINE_WINDOW_OPTIONS.map((option) => (
              <MenuItem key={option} value={option}>
                Next {option} days
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Box>

      <Grid container spacing={3} sx={{ mb: 4 }}>
        {summaryCards.map((stat) => (
          <Grid size={{ xs: 12, sm: 6, md: 3 }} key={stat.title}>
            <Card>
              <CardContent>
                <Box display="flex" alignItems="center" justifyContent="space-between" gap={2}>
                  <Box>
                    <Typography color="text.secondary" gutterBottom variant="subtitle2">
                      {stat.title}
                    </Typography>
                    <Typography variant="h4" component="div">
                      {stat.value}
                    </Typography>
                  </Box>
                  <Box
                    sx={{
                      backgroundColor: stat.color,
                      borderRadius: 1,
                      p: 1,
                      color: 'white',
                      flexShrink: 0,
                      display: 'flex',
                    }}
                  >
                    {stat.icon}
                  </Box>
                </Box>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Paper sx={{ p: 3, height: '100%' }}>
            <Typography variant="h6" gutterBottom>
              Weekly Hours Leaderboard
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Hours logged by team members since the start of the current week
            </Typography>
            {hoursByUser.length > 0 ? (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Rank</TableCell>
                      <TableCell>Team Member</TableCell>
                      <TableCell align="right">Entries</TableCell>
                      <TableCell align="right">Hours</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {hoursByUser.map((member, index) => (
                      <TableRow key={member.user_email}>
                        <TableCell>
                          <Chip
                            label={`#${index + 1}`}
                            size="small"
                            color={index === 0 ? 'primary' : 'default'}
                            variant={index === 0 ? 'filled' : 'outlined'}
                          />
                        </TableCell>
                        <TableCell>{member.user_email}</TableCell>
                        <TableCell align="right">{member.entry_count}</TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" fontWeight="medium">
                            {Number(member.total_hours).toFixed(2)}h
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Typography color="text.secondary">
                No hours logged by team members this week.
              </Typography>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, lg: 6 }}>
          <Paper sx={{ p: 3, height: '100%' }}>
            <Typography variant="h6" gutterBottom>
              Upcoming Client Deadlines
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Clients due within the next {days} days and recent contributors
            </Typography>
            {upcomingDeadlines.length > 0 ? (
              <Box display="flex" flexDirection="column" gap={2}>
                {upcomingDeadlines.map((item) => (
                  <Box
                    key={item.id}
                    sx={{
                      p: 2,
                      border: '1px solid',
                      borderColor: 'divider',
                      borderRadius: 1,
                    }}
                  >
                    <Box display="flex" justifyContent="space-between" alignItems="center" mb={1} gap={1}>
                      <Typography variant="subtitle1" fontWeight="medium">
                        {item.name}
                      </Typography>
                      <Chip
                        label={formatDaysRemaining(item.days_remaining)}
                        color={getUrgencyColor(item.days_remaining)}
                        size="small"
                      />
                    </Box>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      Deadline: {item.deadline}
                    </Typography>
                    <Box display="flex" flexWrap="wrap" gap={0.75} alignItems="center">
                      <Typography variant="caption" color="text.secondary">
                        Contributors:
                      </Typography>
                      {item.contributors.length > 0 ? (
                        item.contributors.map((email) => (
                          <Chip key={email} label={email} size="small" variant="outlined" />
                        ))
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          No recent contributors
                        </Typography>
                      )}
                    </Box>
                  </Box>
                ))}
              </Box>
            ) : (
              <Typography color="text.secondary">
                No client deadlines within the next {days} days.
              </Typography>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12 }}>
          <Paper sx={{ p: 3 }}>
            <Typography variant="h6" gutterBottom>
              Top Clients by Active Work Entries
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Ranked across all team members by number of logged work entries
            </Typography>
            {topClients.length > 0 ? (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Rank</TableCell>
                      <TableCell>Client</TableCell>
                      <TableCell align="right">Active Entries</TableCell>
                      <TableCell align="right">Total Hours</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {topClients.map((client, index) => (
                      <TableRow key={client.id}>
                        <TableCell>#{index + 1}</TableCell>
                        <TableCell>
                          <Typography variant="body2" fontWeight="medium">
                            {client.name}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">{client.active_entries}</TableCell>
                        <TableCell align="right">
                          {Number(client.total_hours).toFixed(2)}h
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Typography color="text.secondary">
                No client work entries recorded yet.
              </Typography>
            )}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
};

export default TeamDashboardPage;
