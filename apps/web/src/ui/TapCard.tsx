import type { SseTapState } from '@irrigation/contract';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import { strings } from '../text/strings.ts';
import { formatTime, minutesUntil } from '../time/format.ts';

interface TapCardProps {
  readonly tap: SseTapState;
  readonly now: Date;
  /** False: this is the last known state, and the tap may have changed since. */
  readonly current: boolean;
}

function describeState({ tap, now, current }: TapCardProps): string {
  if (!tap.open) return strings.tapClosed;
  if (tap.endsAt === undefined) return current ? strings.wateringUpdating : strings.watering;
  const end = new Date(tap.endsAt);
  return strings.wateringUntil(formatTime(end), minutesUntil(end, now));
}

/** One tap, as the ESP32 last reported it. A list item: use it inside a list. */
export function TapCard(props: TapCardProps) {
  const { tap, current } = props;
  return (
    <Card
      component="li"
      variant="outlined"
      sx={{
        opacity: current ? 1 : 0.7,
        borderWidth: 2,
        borderColor: tap.open ? 'primary.main' : 'divider',
      }}
    >
      <CardContent>
        <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
          {/* A name can be in Hebrew or English; bdi keeps it from mixing up the text around it. */}
          <bdi>{tap.name}</bdi>
        </Typography>
        <Typography
          sx={{
            color: tap.open ? 'primary.main' : 'text.secondary',
            fontWeight: tap.open ? 'bold' : 'normal',
          }}
        >
          {describeState(props)}
        </Typography>
        {tap.open && tap.source && (
          <Typography variant="body2" color="textSecondary">
            {tap.source === 'schedule' ? strings.openedBySchedule : strings.openedManually}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
