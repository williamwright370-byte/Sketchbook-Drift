'use strict';

const crypto = require('crypto');
const http = require('http');
const WebSocket = require('ws');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PLAYERS = 8;
const MAX_MESSAGE_BYTES = 16384;
const MIN_STATE_INTERVAL_MS = 40;
const VEHICLE_TYPES = new Set(['car', 'airplane', 'heli']);
const rooms = new Map();

function send(socket, message)
{
	if (socket.readyState === WebSocket.OPEN)
	{
		socket.send(JSON.stringify(message));
	}
}

function createPlayerId()
{
	return crypto.randomBytes(8).toString('hex');
}

function createRoomCode()
{
	let code;
	do
	{
		const bytes = crypto.randomBytes(6);
		code = Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
	}
	while (rooms.has(code));

	return code;
}

function cleanName(value)
{
	if (typeof value !== 'string') return 'Player';
	const name = value.trim().slice(0, 18);
	return name || 'Player';
}

function cleanColor(value)
{
	return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
		? value
		: '#ffffff';
}

function cleanScenarioId(value)
{
	if (typeof value !== 'string' || value.length > 80 || !/^[a-z0-9_.-]+$/i.test(value))
	{
		return null;
	}
	return value;
}

function readNumber(value, limit)
{
	return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
		? value
		: null;
}

function cleanTransform(position, quaternion)
{
	if (!position || !quaternion) return null;

	const x = readNumber(position.x, 10000);
	const y = readNumber(position.y, 10000);
	const z = readNumber(position.z, 10000);
	const qx = readNumber(quaternion.x, 2);
	const qy = readNumber(quaternion.y, 2);
	const qz = readNumber(quaternion.z, 2);
	const qw = readNumber(quaternion.w, 2);
	if ([x, y, z, qx, qy, qz, qw].some((component) => component === null)) return null;

	return {
		position: { x, y, z },
		quaternion: { x: qx, y: qy, z: qz, w: qw }
	};
}

function cleanPlayerState(value, player)
{
	if (!value || typeof value !== 'object') return null;
	const transform = cleanTransform(value.position, value.quaternion);
	if (!transform) return null;

	const state = {
		name: player.name,
		color: player.color,
		position: transform.position,
		quaternion: transform.quaternion,
		vehicle: null
	};
	if (value.vehicle === null || value.vehicle === undefined) return state;
	if (!value.vehicle || typeof value.vehicle !== 'object' ||
		!VEHICLE_TYPES.has(value.vehicle.type)) return null;

	const vehicleTransform = cleanTransform(
		value.vehicle.position,
		value.vehicle.quaternion
	);
	if (!vehicleTransform) return null;
	state.vehicle = {
		type: value.vehicle.type,
		position: vehicleTransform.position,
		quaternion: vehicleTransform.quaternion
	};
	return state;
}

function sendError(socket, message)
{
	send(socket, { type: 'error', message: message });
}

function leaveRoom(socket)
{
	const code = socket.roomCode;
	const room = rooms.get(code);
	if (!room) return;

	if (room.host === socket)
	{
		for (const [peerSocket] of room.players)
		{
			if (peerSocket !== socket)
			{
				send(peerSocket, { type: 'room-closed', reason: 'The host left the lobby.' });
				peerSocket.roomCode = null;
			}
		}
		rooms.delete(code);
	}
	else
	{
		const playerId = socket.playerId;
		room.players.delete(socket);
		socket.roomCode = null;
		for (const [peerSocket] of room.players)
		{
			send(peerSocket, { type: 'player-left', playerId: playerId });
		}
		if (room.players.size === 0) rooms.delete(code);
	}
}

function createLobbyServer(port)
{
	const server = http.createServer((request, response) => {
		if (request.url === '/health')
		{
			response.writeHead(200, { 'Content-Type': 'text/plain' });
			response.end('Lobby server is running.');
			return;
		}
		response.writeHead(404);
		response.end();
	});

	const sockets = new WebSocket.Server({
		server: server,
		maxPayload: MAX_MESSAGE_BYTES
	});

	sockets.on('connection', (socket) => {
		socket.roomCode = null;
		socket.playerId = null;
		socket.lastStateAt = 0;

		socket.on('message', (raw) => {
			let message;
			try
			{
				message = JSON.parse(raw.toString());
			}
			catch (error)
			{
				sendError(socket, 'Invalid JSON message.');
				return;
			}

			if (!message || typeof message.type !== 'string')
			{
				sendError(socket, 'Message type is required.');
				return;
			}

			if (message.type === 'create')
			{
				if (socket.roomCode)
				{
					sendError(socket, 'Leave the current lobby before creating another.');
					return;
				}
				const scenarioId = cleanScenarioId(message.scenarioId);
				if (!scenarioId)
				{
					sendError(socket, 'A valid loaded scenario is required to create a lobby.');
					return;
				}

				const code = createRoomCode();
				const player = {
					id: createPlayerId(),
					name: cleanName(message.name),
					color: cleanColor(message.color)
				};
				const room = {
					host: socket,
					scenarioId: scenarioId,
					players: new Map([[socket, player]])
				};
				rooms.set(code, room);
				socket.roomCode = code;
				socket.playerId = player.id;
				send(socket, { type: 'created', code: code, playerId: player.id });
				return;
			}

			if (message.type === 'join')
			{
				if (socket.roomCode)
				{
					sendError(socket, 'Leave the current lobby before joining another.');
					return;
				}
				const code = typeof message.code === 'string' ? message.code.trim().toUpperCase() : '';
				const room = rooms.get(code);
				if (!room)
				{
					sendError(socket, 'Lobby code was not found.');
					return;
				}
				if (room.players.size >= MAX_PLAYERS)
				{
					sendError(socket, 'Lobby is full.');
					return;
				}

				const player = {
					id: createPlayerId(),
					name: cleanName(message.name),
					color: cleanColor(message.color)
				};
				const peers = Array.from(room.players.values()).map((entry) => ({
					id: entry.id,
					name: entry.name,
					color: entry.color
				}));
				room.players.set(socket, player);
				socket.roomCode = code;
				socket.playerId = player.id;
				send(socket, {
					type: 'joined',
					code: code,
					playerId: player.id,
					scenarioId: room.scenarioId,
					peers: peers
				});
				for (const [peerSocket] of room.players)
				{
					if (peerSocket !== socket)
					{
						send(peerSocket, {
							type: 'player-joined',
							peer: { id: player.id, name: player.name, color: player.color }
						});
					}
				}
				return;
			}

			if (message.type === 'state')
			{
				const room = rooms.get(socket.roomCode);
				const player = room && room.players.get(socket);
				if (!player)
				{
					sendError(socket, 'Join a lobby before sending player state.');
					return;
				}
				const now = Date.now();
				if (now - socket.lastStateAt < MIN_STATE_INTERVAL_MS) return;
				socket.lastStateAt = now;
				player.name = cleanName(message.state && message.state.name);
				player.color = cleanColor(message.state && message.state.color);
				const state = cleanPlayerState(message.state, player);
				if (!state)
				{
					sendError(socket, 'Player state contains invalid position or rotation values.');
					return;
				}
				for (const [peerSocket] of room.players)
				{
					if (peerSocket !== socket)
					{
						send(peerSocket, { type: 'player-state', playerId: player.id, state: state });
					}
				}
				return;
			}

			if (message.type === 'leave')
			{
				leaveRoom(socket);
				return;
			}

			sendError(socket, 'Unsupported lobby message.');
		});

		socket.on('close', () => leaveRoom(socket));
	});

	server.listen(port, '0.0.0.0', () => {
		console.log(`Lobby server listening on port ${port}.`);
	});
	return server;
}

if (require.main === module)
{
	const port = Number(process.env.PORT || 8081);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
	{
		throw new Error('PORT must be an integer between 1 and 65535.');
	}
	createLobbyServer(port);
}

module.exports = { createLobbyServer: createLobbyServer };
