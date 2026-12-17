import { TAP_NAME_MAX_LENGTH, tapNameSchema, type TapId } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import { useId, useState } from 'react';
import { useRenameTap } from '../queries/use-edits.ts';
import { strings } from '../text/strings.ts';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';

interface RenameTapProps {
  readonly tapId: TapId;
  readonly name: string;
}

interface RenameFormProps extends RenameTapProps {
  readonly titleId: string;
  readonly onClose: () => void;
}

function RenameForm({ tapId, name, titleId, onClose }: RenameFormProps) {
  const [text, setText] = useState(name);
  const rename = useRenameTap(tapId);
  const newName = tapNameSchema.safeParse(text).data;
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (newName === undefined || rename.isPending) return;
        rename.mutate(newName, { onSuccess: onClose });
      }}
    >
      <DialogTitle id={titleId}>{strings.renameTitle}</DialogTitle>
      <DialogContent>
        <TextField
          fullWidth
          autoFocus
          margin="dense"
          label={strings.tapName}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          error={newName === undefined}
          helperText={strings.nameLength(TAP_NAME_MAX_LENGTH)}
          slotProps={{ htmlInput: { dir: 'auto', autoComplete: 'off' } }}
        />
        <SaveErrorAlert error={rename.error} onHide={rename.reset} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{strings.cancel}</Button>
        <Button
          type="submit"
          variant="contained"
          disabled={newName === undefined || rename.isPending}
        >
          {rename.isPending ? strings.saving : strings.save}
        </Button>
      </DialogActions>
    </form>
  );
}

/** A button that asks for a new name. The form starts fresh each time it opens. */
export function RenameTap(props: RenameTapProps) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <Button
        variant="outlined"
        sx={{ marginBlockEnd: 2 }}
        onClick={() => {
          setOpen(true);
        }}
      >
        {strings.rename}
      </Button>
      <Dialog open={open} onClose={close} fullWidth maxWidth="xs" aria-labelledby={titleId}>
        <RenameForm {...props} titleId={titleId} onClose={close} />
      </Dialog>
    </>
  );
}
