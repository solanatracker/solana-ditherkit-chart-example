import { Datastream } from '@solana-tracker/data-api';

let datastream: Datastream | null = null;

function localDatastreamUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getDatastream(): Datastream | null {
  if (typeof window === 'undefined') return null;
  if (!datastream) {
    datastream = new Datastream({ wsUrl: localDatastreamUrl() });
  }
  return datastream;
}

export function disconnectDatastream(): void {
  datastream?.disconnect();
  datastream = null;
}
