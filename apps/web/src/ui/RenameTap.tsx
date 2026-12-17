import { TAP_NAME_MAX_LENGTH, tapNameSchema, type TapId } from '@irrigation/contract';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import SvgIcon from '@mui/material/SvgIcon';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import { useId, useState } from 'react';
import { useRenameTap } from '../queries/use-edits.ts';
import { strings } from '../text/strings.ts';
import { SaveErrorAlert } from './SaveErrorAlert.tsx';

interface RenameTapProps {
  readonly tapId: TapId;
  readonly name: string;
  /** The element that shows the name, to tell the pencils apart when read aloud. */
  readonly nameId: string;
}

interface RenameFormProps extends Omit<RenameTapProps, 'nameId'> {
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

function PencilIcon() {
  return (
    <SvgIcon fontSize="small">
      <path d="M3 17.25V21h3.75L17.8 9.95 14.05 6.2 3 17.25zM20.7 7.05a1 1 0 0 0 0-1.4L18.35 3.3a1 1 0 0 0-1.4 0L15.1 5.1l3.75 3.75 1.85-1.8z" />
    </SvgIcon>
  );
}

/** A pencil that opens a form for a new name. The form starts fresh each time it opens. */
export function RenameTap({ nameId, ...tap }: RenameTapProps) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      {/* The tooltip is also the button's name for screen readers. */}
      <Tooltip title={strings.rename}>
        <IconButton
          aria-describedby={nameId}
          onClick={() => {
            setOpen(true);
          }}
        >
          <PencilIcon />
        </IconButton>
      </Tooltip>
      <Dialog open={open} onClose={close} fullWidth maxWidth="xs" aria-labelledby={titleId}>
        <RenameForm {...tap} titleId={titleId} onClose={close} />
      </Dialog>
    </>
  );
}
