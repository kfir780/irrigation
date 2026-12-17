import AppBar from '@mui/material/AppBar';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import { strings } from '../text/strings.ts';

interface PageShellProps {
  readonly title: string;
  /** Where the back button leads. Without it there is no back button. */
  readonly backHref?: string;
  readonly children?: ReactNode;
}

/** The frame of every screen: a title bar that stays visible, and one column below it. */
export function PageShell({ title, backHref, children }: PageShellProps) {
  return (
    <>
      <AppBar position="sticky">
        {/* Equal sides keep the title in the middle of the page, with or without a button. */}
        <Toolbar
          sx={{ display: 'grid', gridTemplateColumns: '1fr minmax(0, auto) 1fr', columnGap: 1 }}
        >
          <Typography variant="h6" component="h1" noWrap sx={{ gridColumn: 2 }}>
            <bdi>{title}</bdi>
          </Typography>
          {backHref !== undefined && (
            <Button
              color="inherit"
              variant="outlined"
              href={backHref}
              sx={{ gridColumn: 3, justifySelf: 'end' }}
            >
              {strings.back}
            </Button>
          )}
        </Toolbar>
      </AppBar>
      <Container component="main" maxWidth="sm" sx={{ paddingBlock: 2 }}>
        {children}
      </Container>
    </>
  );
}
