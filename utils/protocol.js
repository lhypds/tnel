// What the server and the agent say to each other.
//
// The agent holds one WebSocket open to the server. Every visitor request is a
// "stream" multiplexed over it, each binary frame being
//
//     [type: 1 byte][stream id: 4 bytes, big endian][payload]
//
//     OPEN    server → agent   JSON: which tunnel, the request line and headers
//     HEAD    agent → server   JSON: the response status and headers
//     DATA    both ways        a piece of the body
//     END     both ways        that side has nothing more to send
//     RESET   both ways        the stream is dead; the payload says why
//
// A WebSocket a visitor opens to a published page is a stream too, flagged
// `upgrade` in OPEN: there is no HEAD, and DATA is the raw bytes of the
// connection in both directions.
//
// Text frames are the control channel, JSON: the agent's `register` and the
// server's `registered`, and the server's `unlinked` when a page is removed
// from the dashboard.
'use strict';

const T = { OPEN: 1, HEAD: 2, DATA: 3, END: 4, RESET: 5 };

const AGENT_PATH = '/_tnel/agent';
const MAX_FRAME = 16 * 1024 * 1024;

// Above HIGH bytes waiting to go out, whatever is feeding the WebSocket is
// paused; it resumes once the backlog is back under LOW.
const HIGH = 4 * 1024 * 1024;
const LOW = 1024 * 1024;

const EMPTY = Buffer.alloc(0);
const OPEN_STATE = 1;

function encode(type, id, payload) {
    let body = EMPTY;
    if (Buffer.isBuffer(payload)) body = payload;
    else if (typeof payload === 'string') body = Buffer.from(payload);
    else if (payload !== undefined) body = Buffer.from(JSON.stringify(payload));

    const frame = Buffer.allocUnsafe(5 + body.length);
    frame[0] = type;
    frame.writeUInt32BE(id, 1);
    body.copy(frame, 5);
    return frame;
}

function decode(frame) {
    if (frame.length < 5) return null;
    return { type: frame[0], id: frame.readUInt32BE(1), payload: frame.subarray(5) };
}

// The sources paused for each WebSocket. Kept per socket rather than per
// stream: one busy stream can hold the backlog up, and the one that finally
// drains it has to wake the others.
const paused = new WeakMap();

function send(ws, type, id, payload) {
    if (ws.readyState !== OPEN_STATE) return;
    ws.send(encode(type, id, payload), () => {
        const waiting = paused.get(ws);
        if (!waiting || waiting.size === 0 || ws.bufferedAmount > LOW) return;
        for (const source of waiting) source.resume();
        waiting.clear();
    });
}

/** Forward a readable's data as DATA frames, pausing it while the socket is backed up. */
function pipeToWs(source, ws, id) {
    source.on('data', (chunk) => {
        send(ws, T.DATA, id, chunk);
        if (ws.readyState === OPEN_STATE && ws.bufferedAmount > HIGH) {
            if (!paused.has(ws)) paused.set(ws, new Set());
            paused.get(ws).add(source);
            source.pause();
        }
    });
}

// Headers that describe one connection rather than the message, and so are not
// carried across the tunnel.
const HOP_BY_HOP = new Set([
    'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer',
]);

/**
 * rawHeaders minus the names in `drop`, in the same flat shape Node hands them
 * over in and takes them back in: [name, value, name, value, …]. Flat rather
 * than an object so repeated headers (Set-Cookie) and their casing survive.
 */
function filterHeaders(rawHeaders, drop) {
    const out = [];
    for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
        if (drop.has(rawHeaders[i].toLowerCase())) continue;
        out.push(rawHeaders[i], rawHeaders[i + 1]);
    }
    return out;
}

module.exports = { T, AGENT_PATH, MAX_FRAME, HOP_BY_HOP, encode, decode, send, pipeToWs, filterHeaders };
