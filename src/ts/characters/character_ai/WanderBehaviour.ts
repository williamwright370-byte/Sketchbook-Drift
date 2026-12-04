import * as THREE from 'three';

import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { Character } from '../Character';

export class WanderBehaviour implements ICharacterAI
{
	public character: Character;

	private origin: THREE.Vector3;
	private target: THREE.Vector3;
	private radius: number;
	private waitTimer: number = 0;

	constructor(origin: THREE.Vector3, radius: number = 7)
	{
		this.origin = origin.clone();
		this.target = origin.clone();
		this.radius = radius;
	}

	public update(timeStep: number): void
	{
		if (this.character.isRagdolling) return;

		const direction = this.target.clone().sub(this.character.position);
		direction.y = 0;

		if (direction.lengthSq() < 1)
		{
			this.character.triggerAction('up', false);
			this.waitTimer -= timeStep;

			if (this.waitTimer <= 0) this.chooseTarget();
			return;
		}

		this.character.setViewVector(direction);
		this.character.triggerAction('up', true);
	}

	private chooseTarget(): void
	{
		const angle = Math.random() * Math.PI * 2;
		const distance = this.radius * (0.25 + Math.random() * 0.75);
		this.target.set(
			this.origin.x + Math.cos(angle) * distance,
			this.origin.y,
			this.origin.z + Math.sin(angle) * distance
		);
		this.waitTimer = 1 + Math.random() * 2;
	}
}
