import type { HistoryDay, HistoryItem } from '@irrigation/contract';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import { useId, useState, type ReactNode } from 'react';
import {
  describeItem,
  describeShortDrops,
  type ItemContext,
  type ItemTexts,
} from '../history/describe.ts';
import { strings } from '../text/strings.ts';
import { formatDay } from '../time/format.ts';

const TONES: Record<ItemTexts['tone'], { color: string; fontWeight: string }> = {
  plain: { color: 'text.primary', fontWeight: 'normal' },
  active: { color: 'primary.main', fontWeight: 'bold' },
  // Darker than the theme's warning color, which is hard to read as text on white.
  problem: { color: '#b23c00', fontWeight: 'bold' },
};

function Row({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Box component="li" sx={{ padding: 2, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
      <Typography variant="h6" component="h3" sx={{ overflowWrap: 'anywhere' }}>
        <bdi>{title}</bdi>
      </Typography>
      {children}
    </Box>
  );
}

interface ItemRowProps {
  readonly item: HistoryItem;
  readonly context: ItemContext;
}

function ItemRow({ item, context }: ItemRowProps) {
  const { title, main, details, tone } = describeItem(item, context);
  return (
    <Row title={title}>
      <Typography sx={TONES[tone]}>{main}</Typography>
      {details.map((detail) => (
        <Typography key={detail} variant="body2" color="textSecondary">
          {detail}
        </Typography>
      ))}
    </Row>
  );
}

/** How many short drops there were, and when, if the user asks. */
function ShortDropsRow({ shortDrops }: { readonly shortDrops: HistoryDay['shortDrops'] }) {
  const [open, setOpen] = useState(false);
  const hoursId = useId();
  const { title, length, hours } = describeShortDrops(shortDrops);
  return (
    <Row title={title}>
      <Typography variant="body2" color="textSecondary">
        {length}
      </Typography>
      <Button
        aria-expanded={open}
        aria-controls={open ? hoursId : undefined}
        sx={{ marginInlineStart: -1 }}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? strings.hideHours : strings.showByHour}
      </Button>
      {open && (
        <Box id={hoursId}>
          {hours.map(({ hour, drops }) => (
            <Box key={hour} sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="body2">{hour}</Typography>
              <Typography variant="body2">{drops}</Typography>
            </Box>
          ))}
        </Box>
      )}
    </Row>
  );
}

interface HistoryDayCardProps {
  readonly day: HistoryDay;
  readonly now: Date;
  readonly context: ItemContext;
}

/** What happened on one day, newest first, and its short drops last. */
export function HistoryDayCard({ day, now, context }: HistoryDayCardProps) {
  const { date, items, shortDrops } = day;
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
          <ItemRow key={item.id} item={item} context={context} />
        ))}
        {shortDrops.count > 0 && <ShortDropsRow shortDrops={shortDrops} />}
      </Card>
    </section>
  );
}
