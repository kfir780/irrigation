import Box from '@mui/material/Box';
import Drawer from '@mui/material/Drawer';
import type { ReactNode } from 'react';

interface BottomSheetProps {
  readonly open: boolean;
  /** The element with the sheet's title, for screen readers. */
  readonly titleId: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** A dialog at the bottom of the screen. Its content starts fresh each time it opens. */
export function BottomSheet({ open, titleId, onClose, children }: BottomSheetProps) {
  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId } }}
    >
      <Box sx={{ padding: 2, width: '100%', maxWidth: 'sm', marginInline: 'auto' }}>{children}</Box>
    </Drawer>
  );
}
