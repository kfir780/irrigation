import type { TapId } from '@irrigation/contract';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import { useId } from 'react';
import { describeItem, type TapItem } from '../history/describe.ts';
import { formatDay } from '../time/format.ts';

/** Darker than the theme's warning color, which is hard to read as text on white. */
const DID_NOT_RUN_COLOR = '#b23c00';

interface HistoryItemRowProps {
  readonly item: TapItem;
  readonly tapName: string;
  readonly current: boolean;
}

function mainColor(item: TapItem): string {
  if (item.kind !== 'run') return DID_NOT_RUN_COLOR;
  return item.closedBy === null ? 'primary.main' : 'text.primary';
}

function HistoryItemRow({ item, tapName, current }: HistoryItemRowProps) {
  const { main, details } = describeItem(item, current);
  const isPlain = item.kind === 'run' && item.closedBy !== null;
  return (
    <Box component="li" sx={{ padding: 2, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
      <Typography variant="h6" component="h3" sx={{ overflowWrap: 'anywhere' }}>
        <bdi>{tapName}</bdi>
      </Typography>
      <Typography sx={{ color: mainColor(item), fontWeight: isPlain ? 'normal' : 'bold' }}>
        {main}
      </Typography>
      {details.map((detail) => (
        <Typography key={detail} variant="body2" color="textSecondary">
          {detail}
        </Typography>
      ))}
    </Box>
  );
}

interface HistoryDayCardProps {
  /** YYYY-MM-DD */
  readonly date: string;
  readonly items: readonly TapItem[];
  readonly now: Date;
  readonly tapName: (tapId: TapId) => string;
  /** False: we do not know whether an open tap is still open. */
  readonly current: boolean;
}

/** What happened on one day, newest first. */
export function HistoryDayCard({ date, items, now, tapName, current }: HistoryDayCardProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <Typography id={headingId} variant="h6" component="h2" gutterBottom>
        {formatDay(date, now)}
      </Typography>
      <Card
        component="ul"
        variant="outlined"
        sx={{ borderWidth: 2, listStyle: 'none', margin: 0, padding: 0 }}
      >
        {items.map((item) => (
          <HistoryItemRow
            key={item.id}
            item={item}
            tapName={tapName(item.tapId)}
            current={current}
          />
        ))}
      </Card>
    </section>
  );
}
