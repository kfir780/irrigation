import Alert from '@mui/material/Alert';
import type { Command, CommandAction, CommandFailure } from '../commands/command.ts';
import { strings } from '../text/strings.ts';

interface FailureAlertProps {
  readonly command: Command | undefined;
  readonly onHide: () => void;
}

function describeFailure(action: CommandAction, failure: CommandFailure): string {
  switch (failure.kind) {
    case 'error':
      return `${strings.failed[action]} ${strings.errors[failure.code]}`;
    case 'rejected':
      return `${strings.failed[action]} ${strings.rejections[failure.reason]}`;
    case 'no-answer':
      return `${strings.mayHaveFailed[action]} ${strings.noAnswer}`;
    case 'not-confirmed':
      return `${strings.mayHaveFailed[action]} ${strings.notConfirmed}`;
  }
}

/** Why a command failed, until the user hides it. Nothing if it did not fail. */
export function FailureAlert({ command, onHide }: FailureAlertProps) {
  if (!command?.failure) return null;
  return (
    <Alert severity="error" closeText={strings.hide} onClose={onHide}>
      {describeFailure(command.action, command.failure)}
    </Alert>
  );
}
