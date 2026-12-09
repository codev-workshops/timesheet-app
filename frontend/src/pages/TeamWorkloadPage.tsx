import React, { useState } from 'react';
import axios from 'axios';
import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Collapse,
  Grid,
  IconButton,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  KeyboardArrowDown as KeyboardArrowDownIcon,
  KeyboardArrowUp as KeyboardArrowUpIcon,
} from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { type MemberWorkload, type TeamWorkloadReport, type WorkloadStatus } from '../types/api';

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getCurrentWeekMonday(): string {
  return format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
}

function getStatusChipColor(
  status: WorkloadStatus
): 'error' | 'warning' | 'success' | 'default' {
  switch (status) {
    case 'overloaded':
      return 'error';
    case 'high':
      return 'warning';
    case 'normal':
      return 'success';
    case 'underutilized':
    default:
      return 'default';
  }
}

function getProgressColor(
  status: WorkloadStatus
): 'error' | 'warning' | 'success' | 'primary' {
  switch (status) {
    case 'overloaded':
      return 'error';
    case 'high':
      return 'warning';
    case 'normal':
      return 'success';
    case 'underutilized':
    default:
      return 'primary';
  }
}

function getStatusLabel(status: WorkloadStatus): string {
  switch (status) {
    case 'overloaded':
      return 'Overloaded';
    case 'high':
      return 'High';
    case 'normal':
      return 'Normal';
    case 'underutilized':
    default:
      return 'Underutilized';
  }
}

interface MemberRowProps {
  member: MemberWorkload;
  weekStart: string;
}

const MemberRow: React.FC<MemberRowProps> = ({ member, weekStart }) => {
  const [open, setOpen] = useState(false);

  const dayHoursMap = new Map(member.byDay.map((d) => [d.date, d.hours]));
  const weekDays = DAY_LABELS.map((label, idx) => {
    const dateObj = addDays(parseISO(weekStart), idx);
    const isoDate = format(dateObj, 'yyyy-MM-dd');
    return {
      label,
      shortDate: format(dateObj, 'MMM d'),
      isoDate,
      hours: dayHoursMap.get(isoDate) ?? 0,
    };
  });

  return (
    <>
      <TableRow hover>
        <TableCell>
          <Typography variant="body2" fontWeight={500}>
            {member.name || member.email}
          </Typography>
          {member.name && (
            <Typography variant="caption" color="text.secondary">
              {member.email}
            </Typography>
          )}
        </TableCell>
        <TableCell align="right">{member.totalHours.toFixed(1)}h</TableCell>
        <TableCell align="right">{member.capacityHours.toFixed(1)}h</TableCell>
        <TableCell sx={{ minWidth: 220 }}>
          <Stack spacing={0.5}>
            <Box display="flex" alignItems="center" justifyContent="space-between" gap={1}>
              <Typography variant="body2" fontWeight={500}>
                {member.utilizationPct.toFixed(1)}%
              </Typography>
              {member.entryCount === 0 ? (
                <Chip label="No entries" size="small" variant="outlined" />
              ) : (
                <Chip
                  label={getStatusLabel(member.status)}
                  color={getStatusChipColor(member.status)}
                  size="small"
                />
              )}
            </Box>
            <LinearProgress
              variant="determinate"
              value={Math.min(member.utilizationPct, 100)}
              color={getProgressColor(member.status)}
              sx={{ height: 6, borderRadius: 3 }}
            />
          </Stack>
        </TableCell>
        <TableCell align="right">{member.entryCount}</TableCell>
        <TableCell align="right">
          <IconButton
            aria-label={open ? 'Collapse row' : 'Expand row'}
            size="small"
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
          </IconButton>
        </TableCell>
      </TableRow>
      <TableRow>
        <TableCell colSpan={6} sx={{ py: 0, borderBottom: open ? undefined : 'none' }}>
          <Collapse in={open} timeout="auto" unmountOnExit>
            <Box sx={{ py: 2, px: 1 }}>
              <Grid container spacing={3}>
                <Grid size={{ xs: 12, md: 5 }}>
                  <Typography variant="subtitle2" gutterBottom>
                    By Client
                  </Typography>
                  {member.byClient.length > 0 ? (
                    <Stack spacing={0.75}>
                      {member.byClient.map((client) => (
                        <Box
                          key={client.clientId}
                          display="flex"
                          justifyContent="space-between"
                          alignItems="center"
                        >
                          <Typography variant="body2">{client.clientName}</Typography>
                          <Typography variant="body2" fontWeight={500}>
                            {client.hours.toFixed(1)}h
                          </Typography>
                        </Box>
                      ))}
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      No client entries for this period.
                    </Typography>
                  )}
                </Grid>
                <Grid size={{ xs: 12, md: 7 }}>
                  <Typography variant="subtitle2" gutterBottom>
                    Daily Breakdown (Mon–Sun)
                  </Typography>
                  <Grid container spacing={1}>
                    {weekDays.map((day) => (
                      <Grid key={day.isoDate} size={{ xs: 4, sm: 'grow' }}>
                        <Paper
                          variant="outlined"
                          sx={{
                            p: 1,
                            textAlign: 'center',
                            bgcolor: day.hours > 0 ? 'action.hover' : 'background.paper',
                          }}
                        >
                          <Typography variant="caption" color="text.secondary" display="block">
                            {day.label}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {day.shortDate}
                          </Typography>
                          <Typography variant="body2" fontWeight={day.hours > 0 ? 600 : 400}>
                            {day.hours.toFixed(1)}h
                          </Typography>
                        </Paper>
                      </Grid>
                    ))}
                  </Grid>
                </Grid>
              </Grid>
            </Box>
          </Collapse>
        </TableCell>
      </TableRow>
    </>
  );
};

const TeamWorkloadPage: React.FC = () => {
  const [weekStart, setWeekStart] = useState<string>(getCurrentWeekMonday);
  const [overloadThresholdInput, setOverloadThresholdInput] = useState<string>('');
  const weekEnd = format(addDays(parseISO(weekStart), 6), 'yyyy-MM-dd');

  const parsedThreshold = overloadThresholdInput.trim() === ''
    ? undefined
    : Number(overloadThresholdInput);
  const overloadThreshold =
    parsedThreshold !== undefined &&
    Number.isFinite(parsedThreshold) &&
    parsedThreshold > 0 &&
    parsedThreshold <= 168
      ? parsedThreshold
      : undefined;

  const { data, isLoading, isError, error } = useQuery<TeamWorkloadReport>({
    queryKey: ['teamWorkload', weekStart, overloadThreshold],
    queryFn: () => apiClient.getTeamWorkload(weekStart, weekEnd, overloadThreshold),
    retry: (failureCount, err) => {
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const handlePrevWeek = () => {
    setWeekStart((prev) => format(addDays(parseISO(prev), -7), 'yyyy-MM-dd'));
  };

  const handleThisWeek = () => {
    setWeekStart(getCurrentWeekMonday());
  };

  const handleNextWeek = () => {
    setWeekStart((prev) => format(addDays(parseISO(prev), 7), 'yyyy-MM-dd'));
  };

  const rangeLabel = `${format(parseISO(weekStart), 'MMM d, yyyy')} – ${format(
    parseISO(weekEnd),
    'MMM d, yyyy'
  )}`;

  const errorMessage = (() => {
    if (!isError) return '';
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 403) {
        return 'Manager access required';
      }
      const serverError = error.response?.data as { error?: string } | undefined;
      if (serverError?.error) {
        return serverError.error;
      }
    }
    return 'Failed to load team workload report';
  })();

  return (
    <Box>
      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        gap={2}
        mb={3}
      >
        <Typography variant="h4">Team Workload</Typography>
        <Box display="flex" alignItems="center" flexWrap="wrap" gap={1.5}>
          <TextField
            label="Overload threshold (h)"
            type="number"
            size="small"
            placeholder="Default (110%)"
            value={overloadThresholdInput}
            onChange={(e) => setOverloadThresholdInput(e.target.value)}
            slotProps={{ htmlInput: { min: 1, max: 168, step: 0.5 } }}
            sx={{ width: 185 }}
          />
          <Box display="flex" alignItems="center" gap={1}>
            <IconButton aria-label="Previous week" onClick={handlePrevWeek} size="small">
              <ChevronLeftIcon />
            </IconButton>
            <Button variant="outlined" size="small" onClick={handleThisWeek}>
              This Week
            </Button>
            <IconButton aria-label="Next week" onClick={handleNextWeek} size="small">
              <ChevronRightIcon />
            </IconButton>
            <Typography variant="body1" fontWeight={500} sx={{ ml: 1 }}>
              {rangeLabel}
            </Typography>
          </Box>
        </Box>
      </Box>

      {isLoading && (
        <Box display="flex" justifyContent="center" alignItems="center" minHeight="300px">
          <CircularProgress />
        </Box>
      )}

      {isError && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {errorMessage}
        </Alert>
      )}

      {data && (
        <>
          <Grid container spacing={3} sx={{ mb: 3 }}>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <Card>
                <CardContent>
                  <Typography color="text.secondary" gutterBottom>
                    Total Hours
                  </Typography>
                  <Typography variant="h4" component="div">
                    {data.teamTotals.totalHours.toFixed(1)}h
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <Card>
                <CardContent>
                  <Typography color="text.secondary" gutterBottom>
                    Avg Utilization
                  </Typography>
                  <Typography variant="h4" component="div">
                    {data.teamTotals.avgUtilizationPct.toFixed(1)}%
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <Card>
                <CardContent>
                  <Typography color="text.secondary" gutterBottom>
                    Overloaded Members
                  </Typography>
                  <Typography
                    variant="h4"
                    component="div"
                    color={data.teamTotals.overloadedCount > 0 ? 'error.main' : 'text.primary'}
                  >
                    {data.teamTotals.overloadedCount}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <Card>
                <CardContent>
                  <Typography color="text.secondary" gutterBottom>
                    Team Members
                  </Typography>
                  <Typography variant="h4" component="div">
                    {data.teamTotals.memberCount}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          <Paper>
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell align="right">Hours</TableCell>
                    <TableCell align="right">Capacity</TableCell>
                    <TableCell>Utilization</TableCell>
                    <TableCell align="right">Entries</TableCell>
                    <TableCell align="right" width={56} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.members.length > 0 ? (
                    data.members.map((member) => (
                      <MemberRow key={member.email} member={member} weekStart={weekStart} />
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} align="center">
                        <Typography color="text.secondary" sx={{ py: 3 }}>
                          No team members found.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </>
      )}
    </Box>
  );
};

export default TeamWorkloadPage;
