import * as THREE from 'three';

import { Side } from '../enums/Side';

export class VehicleDoor
{
	public doorObject: THREE.Object3D;

	public rotation: number = 0;
	public achievingTargetRotation: boolean = false;
	public targetRotation: number = 0;
	public rotationSpeed: number = 5;
	public side: Side;

	private sideMultiplier: number;

	constructor(doorObject: THREE.Object3D)
	{
		this.doorObject = doorObject;
		this.side = doorObject.userData.side as Side;
		this.sideMultiplier = this.side === Side.Left ? -1 : 1;
	}

	public update(timestep: number): void
	{
		if (this.achievingTargetRotation)
		{
			const direction = this.targetRotation >= this.rotation ? 1 : -1;
			this.rotation += direction * this.rotationSpeed * timestep;

			if ((direction > 0 && this.rotation >= this.targetRotation) ||
				(direction < 0 && this.rotation <= this.targetRotation))
			{
				this.rotation = this.targetRotation;
				this.achievingTargetRotation = false;
			}
		}

		this.doorObject.setRotationFromEuler(new THREE.Euler(0, this.sideMultiplier * this.rotation, 0));
		this.doorObject.updateMatrixWorld(true);
	}

	public toggle(): void
	{
		if (this.targetRotation > 0.1 || this.rotation > 0.1) this.close();
		else this.open();
	}

	public open(): void
	{
		this.achievingTargetRotation = true;
		this.targetRotation = 1.15;
	}

	public close(): void
	{
		this.achievingTargetRotation = true;
		this.targetRotation = 0;
	}
}
