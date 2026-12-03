import { useLocation } from 'react-router-dom';

const LocationProbe = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
};

export default LocationProbe;
