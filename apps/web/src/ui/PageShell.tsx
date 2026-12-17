import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

interface PageShellProps {
  readonly title: string;
  /** What the left side of the title bar shows. */
  readonly side?: ReactNode;
  readonly children?: ReactNode;
}

/** The frame of every screen: a title bar that stays visible, and one column below it. */
export function PageShell({ title, side, children }: PageShellProps) {
  return (
    <>
      <AppBar position="sticky">
        {/* Equal sides keep the title in the middle of the page, whatever the left side shows. */}
        <Toolbar
          sx={{ display: 'grid', gridTemplateColumns: '1fr minmax(0, auto) 1fr', columnGap: 1 }}
        >
          <Typography variant="h6" component="h1" noWrap sx={{ gridColumn: 2 }}>
            <bdi>{title}</bdi>
          </Typography>
          <Box sx={{ gridColumn: 3, justifySelf: 'end' }}>{side}</Box>
        </Toolbar>
      </AppBar>
      <Container component="main" maxWidth="sm" sx={{ paddingBlock: 2 }}>
        {children}
      </Container>
    </>
  );
}
