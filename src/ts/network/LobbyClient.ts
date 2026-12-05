export interface LobbyPeer
{
	id: string;
	name: string;
	color: string;
}

export interface LobbyVehicleState
{
	type: string;
	position: { x: number; y: number; z: number; };
	quaternion: { x: number; y: number; z: number; w: number; };
}

export interface LobbyPlayerState
{
	name: string;
	color: string;
	position: { x: number; y: number; z: number; };
	quaternion: { x: number; y: number; z: number; w: number; };
	vehicle: LobbyVehicleState | null;
}

export interface LobbyClientCallbacks
{
	onStatus: (status: string) => void;
	onCreated: (code: string) => void;
	onJoined: (code: string, scenarioId: string, peers: LobbyPeer[]) => void;
	onPeerJoined: (peer: LobbyPeer) => void;
	onPeerLeft: (peerId: string) => void;
	onPlayerState: (peerId: string, state: LobbyPlayerState) => void;
	onClosed: (reason: string) => void;
}

export class LobbyClient
{
	public playerId: string;
	public roomCode: string;
	public connected: boolean = false;

	private socket: WebSocket;
	private request: { [key: string]: string };
	private callbacks: LobbyClientCallbacks;
	private closing: boolean = false;

	constructor(callbacks: LobbyClientCallbacks)
	{
		this.callbacks = callbacks;
	}

	public create(serverUrl: string, name: string, color: string, scenarioId: string): void
	{
		this.connect(serverUrl, {
			type: 'create',
			name: name,
			color: color,
			scenarioId: scenarioId
		});
	}

	public join(serverUrl: string, name: string, color: string, code: string): void
	{
		this.connect(serverUrl, {
			type: 'join',
			name: name,
			color: color,
			code: code.trim().toUpperCase()
		});
	}

	public sendState(state: LobbyPlayerState): void
	{
		if (!this.connected || this.socket.readyState !== WebSocket.OPEN) return;
		this.socket.send(JSON.stringify({ type: 'state', state: state }));
	}

	public disconnect(): void
	{
		this.closing = true;
		this.connected = false;
		if (this.socket && this.socket.readyState === WebSocket.OPEN)
		{
			this.socket.send(JSON.stringify({ type: 'leave' }));
			this.socket.close();
		}
		else if (this.socket && this.socket.readyState === WebSocket.CONNECTING)
		{
			this.socket.close();
		}
	}

	private connect(serverUrl: string, request: { [key: string]: string }): void
	{
		let url: URL;
		try
		{
			url = new URL(serverUrl);
		}
		catch (error)
		{
			this.callbacks.onStatus('Enter a valid lobby server URL.');
			return;
		}

		if (url.protocol !== 'ws:' && url.protocol !== 'wss:')
		{
			this.callbacks.onStatus('Lobby server URL must use ws:// or wss://.');
			return;
		}

		this.request = request;
		this.closing = false;
		this.callbacks.onStatus('Connecting to lobby server...');
		try
		{
			this.socket = new WebSocket(url.toString());
		}
		catch (error)
		{
			const detail = error instanceof Error ? ` ${error.message}` : '';
			this.callbacks.onStatus(`Could not open the lobby connection.${detail}`);
			return;
		}
		this.socket.onopen = () => {
			this.socket.send(JSON.stringify(this.request));
		};
		this.socket.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
		this.socket.onerror = () => {
			this.callbacks.onStatus('Could not connect to the lobby server.');
		};
		this.socket.onclose = () => {
			this.connected = false;
			if (!this.closing) this.callbacks.onStatus('Disconnected from the lobby server.');
		};
	}

	private handleMessage(raw: unknown): void
	{
		if (typeof raw !== 'string')
		{
			this.callbacks.onStatus('Lobby server sent an invalid message.');
			return;
		}

		let parsed: unknown;
		try
		{
			parsed = JSON.parse(raw);
		}
		catch (error)
		{
			this.callbacks.onStatus('Lobby server sent an invalid message.');
			return;
		}

		if (typeof parsed !== 'object' || parsed === null ||
			typeof (parsed as { type?: unknown }).type !== 'string')
		{
			this.callbacks.onStatus('Lobby server sent an invalid message.');
			return;
		}
		const message = parsed as { [key: string]: unknown; type: string };

		switch (message.type)
		{
			case 'created':
				if (typeof message.playerId !== 'string' || typeof message.code !== 'string')
				{
					this.callbacks.onStatus('Lobby server sent an invalid create response.');
					break;
				}
				this.playerId = message.playerId;
				this.roomCode = message.code;
				this.connected = true;
				this.callbacks.onCreated(message.code);
				break;
			case 'joined':
				if (typeof message.playerId !== 'string' || typeof message.code !== 'string' ||
					typeof message.scenarioId !== 'string' || !Array.isArray(message.peers) ||
					!message.peers.every((peer) => this.isPeer(peer)))
				{
					this.callbacks.onStatus('Lobby server sent an invalid join response.');
					break;
				}
				this.playerId = message.playerId;
				this.roomCode = message.code;
				this.connected = true;
				this.callbacks.onJoined(
					message.code,
					message.scenarioId,
					message.peers as LobbyPeer[]
				);
				break;
			case 'player-joined':
				if (this.isPeer(message.peer)) this.callbacks.onPeerJoined(message.peer);
				else this.callbacks.onStatus('Lobby server sent an invalid player message.');
				break;
			case 'player-left':
				if (typeof message.playerId === 'string') this.callbacks.onPeerLeft(message.playerId);
				else this.callbacks.onStatus('Lobby server sent an invalid player message.');
				break;
			case 'player-state':
				if (typeof message.playerId === 'string' && this.isPlayerState(message.state))
				{
					this.callbacks.onPlayerState(message.playerId, message.state);
				}
				else this.callbacks.onStatus('Lobby server sent an invalid player state.');
				break;
			case 'room-closed':
				this.connected = false;
				this.callbacks.onClosed(
					typeof message.reason === 'string' ? message.reason : 'The lobby was closed.'
				);
				break;
			case 'error':
				this.callbacks.onStatus(
					typeof message.message === 'string' ? message.message : 'Lobby request failed.'
				);
				break;
			default:
				this.callbacks.onStatus('Lobby server sent an unknown message.');
				break;
		}
	}

	private isPeer(value: unknown): value is LobbyPeer
	{
		if (typeof value !== 'object' || value === null) return false;
		const peer = value as { [key: string]: unknown };
		return typeof peer.id === 'string' && typeof peer.name === 'string' &&
			typeof peer.color === 'string';
	}

	private isPlayerState(value: unknown): value is LobbyPlayerState
	{
		if (typeof value !== 'object' || value === null) return false;
		const state = value as { [key: string]: unknown };
		if (typeof state.name !== 'string' || typeof state.color !== 'string' ||
			!this.isTransform(state)) return false;
		return state.vehicle === null || state.vehicle === undefined ||
			this.isVehicleState(state.vehicle);
	}

	private isVehicleState(value: unknown): value is LobbyVehicleState
	{
		if (typeof value !== 'object' || value === null) return false;
		const vehicle = value as { [key: string]: unknown };
		return (vehicle.type === 'car' || vehicle.type === 'airplane' || vehicle.type === 'heli') &&
			this.isTransform(vehicle);
	}

	private isTransform(value: { [key: string]: unknown }): boolean
	{
		const position = value.position;
		const quaternion = value.quaternion;
		if (typeof position !== 'object' || position === null ||
			typeof quaternion !== 'object' || quaternion === null) return false;
		const pos = position as { [key: string]: unknown };
		const quat = quaternion as { [key: string]: unknown };
		return typeof pos.x === 'number' && Number.isFinite(pos.x) &&
			typeof pos.y === 'number' && Number.isFinite(pos.y) &&
			typeof pos.z === 'number' && Number.isFinite(pos.z) &&
			typeof quat.x === 'number' && Number.isFinite(quat.x) &&
			typeof quat.y === 'number' && Number.isFinite(quat.y) &&
			typeof quat.z === 'number' && Number.isFinite(quat.z) &&
			typeof quat.w === 'number' && Number.isFinite(quat.w);
	}
}
