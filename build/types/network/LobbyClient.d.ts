export interface LobbyPeer {
    id: string;
    name: string;
    color: string;
}
export interface LobbyVehicleState {
    type: string;
    position: {
        x: number;
        y: number;
        z: number;
    };
    quaternion: {
        x: number;
        y: number;
        z: number;
        w: number;
    };
}
export interface LobbyPlayerState {
    name: string;
    color: string;
    position: {
        x: number;
        y: number;
        z: number;
    };
    quaternion: {
        x: number;
        y: number;
        z: number;
        w: number;
    };
    vehicle: LobbyVehicleState | null;
}
export interface LobbyClientCallbacks {
    onStatus: (status: string) => void;
    onCreated: (code: string) => void;
    onJoined: (code: string, scenarioId: string, peers: LobbyPeer[]) => void;
    onPeerJoined: (peer: LobbyPeer) => void;
    onPeerLeft: (peerId: string) => void;
    onPlayerState: (peerId: string, state: LobbyPlayerState) => void;
    onClosed: (reason: string) => void;
}
export declare class LobbyClient {
    playerId: string;
    roomCode: string;
    connected: boolean;
    private socket;
    private request;
    private callbacks;
    private closing;
    constructor(callbacks: LobbyClientCallbacks);
    create(serverUrl: string, name: string, color: string, scenarioId: string): void;
    join(serverUrl: string, name: string, color: string, code: string): void;
    sendState(state: LobbyPlayerState): void;
    disconnect(): void;
    private connect;
    private handleMessage;
    private isPeer;
    private isPlayerState;
    private isVehicleState;
    private isTransform;
}
