import Alert from '@mui/material/Alert';
import { ApiError } from '../api/api-client.ts';
import { strings } from '../text/strings.ts';

interface SaveErrorAlertProps {
  /** Null: nothing failed, so nothing is shown. */
  readonly error: Error | null;
  readonly onHide: () => void;
}

/** Why an edit was not saved. Without an answer we cannot know, so it says "may". */
export function SaveErrorAlert({ error, onHide }: SaveErrorAlertProps) {
  if (!error) return null;
  return (
    <Alert severity="error" closeText={strings.hide} onClose={onHide}>
      {error instanceof ApiError
        ? `${strings.notSaved} ${strings.errors[error.code]}`
        : `${strings.mayNotBeSaved} ${strings.noAnswer}`}
    </Alert>
  );
}
