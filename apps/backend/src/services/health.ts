import type { Health } from '@irrigation/contract';
import type { ClockSync } from '../clock-sync.js';
import type { DeviceGateway } from '../device/gateway.js';

/** For the container's health check and for people checking the Pi (DESIGN.md §5). */
export class HealthService {
  constructor(
    private readonly gateway: DeviceGateway,
    private readonly clockSync: ClockSync,
  ) {}

  check(): Health {
    return {
      status: 'ok',
      broker: this.gateway.isBrokerConnected() ? 'connected' : 'disconnected',
      clockSynced: this.clockSync.isSynced(),
    };
  }
}
