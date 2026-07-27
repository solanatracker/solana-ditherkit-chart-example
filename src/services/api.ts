import { Client } from '@solana-tracker/data-api';

const API_KEY = process.env.NEXT_PUBLIC_DATA_API_KEY || '';
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'https://data.solanatracker.io';

let client: Client | null = null;

export function getClient(): Client {
  if (!client) {
    client = new Client({ apiKey: API_KEY, baseUrl: API_BASE });
  }
  return client;
}
