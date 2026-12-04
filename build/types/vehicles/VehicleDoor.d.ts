import * as THREE from 'three';
import { Side } from '../enums/Side';
export declare class VehicleDoor {
    doorObject: THREE.Object3D;
    rotation: number;
    achievingTargetRotation: boolean;
    targetRotation: number;
    rotationSpeed: number;
    side: Side;
    private sideMultiplier;
    constructor(doorObject: THREE.Object3D);
    update(timestep: number): void;
    toggle(): void;
    open(): void;
    close(): void;
}
