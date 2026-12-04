import * as THREE from 'three';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { Character } from '../Character';
export declare class WanderBehaviour implements ICharacterAI {
    character: Character;
    private origin;
    private target;
    private radius;
    private waitTimer;
    constructor(origin: THREE.Vector3, radius?: number);
    update(timeStep: number): void;
    private chooseTarget;
}
