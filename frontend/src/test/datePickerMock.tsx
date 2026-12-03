import { TextField, type TextFieldProps } from '@mui/material';
import { format, isValid } from 'date-fns';

interface MockDatePickerProps {
  label: string;
  value: Date | null;
  onChange: (date: Date | null) => void;
  slotProps?: { textField?: TextFieldProps };
}

// Plain text-field stand-in for the MUI X DatePicker: "" -> null, "yyyy-MM-dd" -> Date, anything else -> Invalid Date.
export const MockDatePicker = ({ label, value, onChange, slotProps }: MockDatePickerProps) => (
  <TextField
    {...slotProps?.textField}
    label={label}
    value={value && isValid(value) ? format(value, 'yyyy-MM-dd') : ''}
    onChange={(e) => {
      const raw = e.target.value;
      if (!raw) {
        onChange(null);
        return;
      }
      onChange(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(Number.NaN));
    }}
  />
);
