import { WebSocket } from 'ws';

export function GET() {
  return new Response('WebSocket upgrade required', { status: 426 });
}

export function UPGRADE(client: import('ws').WebSocket) {
  const upstreamUrl = process.env.DATASTREAM_URL;
  if (!upstreamUrl) {
    client.close(1011, 'DATASTREAM_URL is not configured');
    return;
  }

  const upstream = new WebSocket(upstreamUrl);
  const pending: { data: import('ws').RawData; isBinary: boolean }[] = [];

  const flushPending = () => {
    for (const msg of pending) {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(msg.data, { binary: msg.isBinary });
      }
    }
    pending.length = 0;
  };

  upstream.on('open', flushPending);

  upstream.on('message', (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data, { binary: isBinary });
    }
  });

  client.on('message', (data, isBinary) => {
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary });
    } else {
      pending.push({ data, isBinary });
    }
  });

  const closeBoth = () => {
    if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
      client.close();
    }
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close();
    }
  };

  client.once('close', closeBoth);
  upstream.once('close', closeBoth);
  client.once('error', closeBoth);
  upstream.once('error', closeBoth);
}
