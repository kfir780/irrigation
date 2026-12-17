import AppBar from '@mui/material/AppBar';
import Container from '@mui/material/Container';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

interface PageShellProps {
  readonly title: string;
  readonly children?: ReactNode;
}

/** The frame of every screen: a title bar that stays visible, and one column below it. */
export function PageShell({ title, children }: PageShellProps) {
  return (
    <>
      <AppBar position="sticky">
        <Toolbar>
          <Typography variant="h6" component="h1">
            {title}
          </Typography>
        </Toolbar>
      </AppBar>
      <Container component="main" maxWidth="sm" sx={{ paddingBlock: 2 }}>
        {children}
      </Container>
    </>
  );
}
