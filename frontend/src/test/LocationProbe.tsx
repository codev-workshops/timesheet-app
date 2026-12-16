import { Typography } from '@mui/material';
import { useLocation } from 'react-router-dom';

const LocationProbe = () => {
  const location = useLocation();
  return (
    <Typography component="span" data-testid="location">
      {location.pathname}
    </Typography>
  );
};

export default LocationProbe;
