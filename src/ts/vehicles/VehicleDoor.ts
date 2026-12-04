import * as CANNON from 'cannon';
import * as THREE from 'three';

import { Side } from '../enums/Side';
import { CollisionGroups } from '../enums/CollisionGroups';
import * as Utils from '../core/FunctionLibrary';
import { Vehicle } from './Vehicle';
import { VehicleSeat } from './VehicleSeat';

export class VehicleDoor
{
	public vehicle: Vehicle;
	public seat: VehicleSeat;
	public doorObject: THREE.Object3D;

	public rotation: number = 0;
	public achievingTargetRotation: boolean = false;
	public physicsEnabled: boolean = false;
	public targetRotation: number = 0;
	public rotationSpeed: number = 5;
	public side: Side;

	private sideMultiplier: number;
	private breakRequested: boolean = false;
	private colliderCenter: CANNON.Vec3 = new CANNON.Vec3();
	private colliderHalfExtents: CANNON.Vec3 = new CANNON.Vec3(0.06, 0.12, 0.06);
	private colliderSphereRadius: number = 0.08;
	private hingeAnchor: CANNON.Body;
	private hingedBody: CANNON.Body;
	private hingeConstraint: CANNON.HingeConstraint;
	private detachedBody: CANNON.Body;

	constructor(seat: VehicleSeat, doorObject: THREE.Object3D)
	{
		this.vehicle = seat.vehicle as Vehicle;
		this.seat = seat;
		this.doorObject = doorObject;
		this.side = doorObject.userData.side as Side;
		this.sideMultiplier = this.side === Side.Left ? -1 : 1;
		this.prepareCollider();
	}

	public get isDetached(): boolean
	{
		return this.detachedBody !== undefined || this.breakRequested;
	}

	public update(timestep: number): void
	{
		if (this.breakRequested && this.detachedBody === undefined) this.detach();

		if (this.detachedBody !== undefined)
		{
			this.syncDoorTransform(this.detachedBody);
			return;
		}

		if (this.hingedBody !== undefined)
		{
			this.syncDoorTransform(this.hingedBody);
			this.rotation = this.readDoorAngle(this.hingedBody);
			if (this.physicsEnabled) return;

			this.removeHingeBody();
		}

		if (this.achievingTargetRotation)
		{
			const direction = this.targetRotation >= this.rotation ? 1 : -1;
			this.rotation += direction * this.rotationSpeed * timestep;

			if ((direction > 0 && this.rotation >= this.targetRotation) ||
				(direction < 0 && this.rotation <= this.targetRotation))
			{
				this.rotation = this.targetRotation;
				this.achievingTargetRotation = false;

				if (this.targetRotation > 0) this.physicsEnabled = true;
			}
		}

		this.doorObject.setRotationFromEuler(new THREE.Euler(0, this.sideMultiplier * this.rotation, 0));
		this.doorObject.updateMatrixWorld(true);

		if (this.physicsEnabled && !this.achievingTargetRotation) this.createHingedBody();
	}

	public prePhysicsStep(): void
	{
		if (this.hingeAnchor === undefined) return;

		this.hingeAnchor.position.copy(this.vehicle.collision.position);
		this.hingeAnchor.quaternion.copy(this.vehicle.collision.quaternion);
	}

	public toggle(): void
	{
		if (this.isDetached) return;
		if (this.targetRotation > 0.1 || this.rotation > 0.1) this.close();
		else this.open();
	}

	public open(): void
	{
		if (this.isDetached) return;
		this.achievingTargetRotation = true;
		this.targetRotation = 1.15;
	}

	public close(): void
	{
		if (this.isDetached) return;

		if (this.hingedBody !== undefined)
		{
			this.syncDoorTransform(this.hingedBody);
			this.rotation = this.readDoorAngle(this.hingedBody);
			this.removeHingeBody();
		}

		this.physicsEnabled = false;
		this.achievingTargetRotation = true;
		this.targetRotation = 0;
	}

	public requestBreakOff(): void
	{
		if (this.rotation > 0.3 && !this.isDetached) this.breakRequested = true;
	}

	public removePhysics(world: Vehicle['world']): void
	{
		if (this.hingeConstraint !== undefined) world.physicsWorld.removeConstraint(this.hingeConstraint);
		if (this.hingeAnchor !== undefined) world.physicsWorld.remove(this.hingeAnchor);
		if (this.hingedBody !== undefined) world.physicsWorld.remove(this.hingedBody);
		if (this.detachedBody !== undefined)
		{
			world.physicsWorld.remove(this.detachedBody);
			world.graphicsWorld.remove(this.doorObject);
		}

		this.hingeConstraint = undefined;
		this.hingedBody = undefined;
		this.detachedBody = undefined;
		this.breakRequested = false;
		this.physicsEnabled = false;
	}

	private createHingedBody(): void
	{
		const world = this.vehicle.world;
		if (world === undefined || this.hingedBody !== undefined || this.isDetached) return;

		const body = this.createDoorBody(2.5);
		const anchor = new CANNON.Body({
			mass: 0,
			position: this.vehicle.collision.position.clone(),
			quaternion: this.vehicle.collision.quaternion.clone()
		});
		anchor.collisionFilterGroup = 0;
		anchor.collisionFilterMask = 0;
		anchor.collisionResponse = false;

		body.allowSleep = false;

		const vehiclePosition = Utils.threeVector(this.vehicle.collision.position);
		const vehicleRotation = Utils.threeQuat(this.vehicle.collision.quaternion);
		const doorPivotWorld = new THREE.Vector3();
		this.doorObject.getWorldPosition(doorPivotWorld);
		const pivotA = doorPivotWorld.sub(vehiclePosition).applyQuaternion(vehicleRotation.conjugate());
		const constraint = new CANNON.HingeConstraint(anchor, body, {
			pivotA: Utils.cannonVector(pivotA),
			pivotB: new CANNON.Vec3(),
			axisA: new CANNON.Vec3(0, 1, 0),
			axisB: new CANNON.Vec3(0, 1, 0),
			maxForce: 1500
		});
		constraint.collideConnected = false;
		world.physicsWorld.addBody(anchor);
		world.physicsWorld.addBody(body);
		world.physicsWorld.addConstraint(constraint);

		this.hingeAnchor = anchor;
		this.hingedBody = body;
		this.hingeConstraint = constraint;
	}

	private createDoorBody(mass: number): CANNON.Body
	{
		this.doorObject.updateMatrixWorld(true);

		const doorWorldPosition = new THREE.Vector3();
		const doorWorldQuaternion = new THREE.Quaternion();
		this.doorObject.getWorldPosition(doorWorldPosition);
		this.doorObject.getWorldQuaternion(doorWorldQuaternion);

		const body = new CANNON.Body({
			mass: mass,
			position: Utils.cannonVector(doorWorldPosition),
			quaternion: Utils.cannonQuat(doorWorldQuaternion),
			linearDamping: 0.15,
			angularDamping: 0.25
		});
		body.collisionFilterGroup = CollisionGroups.Default;
		body.collisionFilterMask = CollisionGroups.Default | CollisionGroups.Characters;
		body.addShape(
			new CANNON.Box(this.colliderHalfExtents.clone()),
			this.colliderCenter.clone()
		);

		for (const offset of [-0.3, 0, 0.3])
		{
			const sphere = new CANNON.Sphere(this.colliderSphereRadius);
			sphere.collisionFilterGroup = CollisionGroups.TrimeshColliders;
			sphere.collisionFilterMask = -1;
			body.addShape(sphere, new CANNON.Vec3(0, 0, offset));
		}

		const carBody = this.vehicle.collision;
		const offsetFromCar = body.position.vsub(carBody.position, new CANNON.Vec3());
		const angularVelocity = carBody.angularVelocity.cross(offsetFromCar, new CANNON.Vec3());
		body.velocity.copy(carBody.velocity).vadd(angularVelocity, body.velocity);
		body.angularVelocity.copy(carBody.angularVelocity);
		body.previousPosition.copy(body.position);
		body.interpolatedPosition.copy(body.position);
		body.interpolatedQuaternion.copy(body.quaternion);

		body.addEventListener('collide', (event: any) => {
			const relativeVelocity = body.velocity.vsub(event.body.velocity, new CANNON.Vec3());
			const npc = this.vehicle.world?.characters.find((character) =>
				character.isNPC && character.characterCapsule.body === event.body
			);
			if (npc !== undefined && relativeVelocity.length() > 2)
			{
				npc.knockdownFromImpact(body.velocity);
			}

			if (!this.physicsEnabled || this.isDetached || Math.abs(event.contact.ni.y) > 0.6) return;
			if (Math.abs(relativeVelocity.dot(event.contact.ni)) > 7) this.requestBreakOff();
		});

		return body;
	}

	private prepareCollider(): void
	{
		this.doorObject.updateMatrixWorld(true);
		const doorWorldInverse = new THREE.Matrix4().getInverse(this.doorObject.matrixWorld);
		const bounds = new THREE.Box3();

		this.doorObject.traverse((child: THREE.Object3D) => {
			if (!(child instanceof THREE.Mesh)) return;
			if (child.geometry.boundingBox === null) child.geometry.computeBoundingBox();

			const meshToDoor = doorWorldInverse.clone().multiply(child.matrixWorld);
			bounds.union(child.geometry.boundingBox.clone().applyMatrix4(meshToDoor));
		});

		if (bounds.isEmpty()) throw new Error('Vehicle door has no mesh geometry for collision.');

		const size = bounds.getSize(new THREE.Vector3());
		const center = bounds.getCenter(new THREE.Vector3());
		this.colliderCenter.copy(Utils.cannonVector(center));
		this.colliderHalfExtents.set(
			Math.max(size.x * 0.5, 0.06),
			Math.max(size.y * 0.5, 0.12),
			Math.max(size.z * 0.5, 0.06)
		);
		this.colliderSphereRadius = Math.max(Math.min(size.x, size.y, size.z) * 0.2, 0.08);
	}

	private syncDoorTransform(body: CANNON.Body): void
	{
		const parent = this.doorObject.parent;
		if (parent === null) return;

		const worldPosition = Utils.threeVector(body.interpolatedPosition);
		const worldQuaternion = Utils.threeQuat(body.interpolatedQuaternion);
		const parentQuaternion = new THREE.Quaternion();

		parent.updateMatrixWorld(true);
		parent.getWorldQuaternion(parentQuaternion);
		parent.worldToLocal(worldPosition);

		this.doorObject.position.copy(worldPosition);
		this.doorObject.quaternion.copy(parentQuaternion.conjugate().multiply(worldQuaternion));
		this.doorObject.updateMatrixWorld(true);
	}

	private readDoorAngle(body: CANNON.Body): number
	{
		const vehicleQuaternion = Utils.threeQuat(this.vehicle.collision.interpolatedQuaternion);
		const doorQuaternion = Utils.threeQuat(body.interpolatedQuaternion);
		const relativeQuaternion = vehicleQuaternion.conjugate().multiply(doorQuaternion);
		const angle = new THREE.Euler().setFromQuaternion(relativeQuaternion, 'YXZ').y;

		return Math.max(0, Math.min(1.4, Math.abs(angle)));
	}

	private removeHingeBody(): void
	{
		const world = this.vehicle.world;
		if (world !== undefined)
		{
			if (this.hingeConstraint !== undefined) world.physicsWorld.removeConstraint(this.hingeConstraint);
			if (this.hingeAnchor !== undefined) world.physicsWorld.remove(this.hingeAnchor);
			if (this.hingedBody !== undefined) world.physicsWorld.remove(this.hingedBody);
		}

		this.hingeConstraint = undefined;
		this.hingeAnchor = undefined;
		this.hingedBody = undefined;
	}

	private detach(): void
	{
		const world = this.vehicle.world;
		if (world === undefined) return;

		let body: CANNON.Body;
		if (this.hingedBody !== undefined)
		{
			body = this.hingedBody;
			this.syncDoorTransform(body);
			if (this.hingeConstraint !== undefined) world.physicsWorld.removeConstraint(this.hingeConstraint);
			if (this.hingeAnchor !== undefined) world.physicsWorld.remove(this.hingeAnchor);
			this.hingedBody = undefined;
			this.hingeAnchor = undefined;
			this.hingeConstraint = undefined;
		}
		else
		{
			body = this.createDoorBody(6);
			world.physicsWorld.addBody(body);
		}

		body.collisionFilterMask = ~CollisionGroups.Vehicles;
		this.detachedBody = body;
		this.breakRequested = false;
		this.physicsEnabled = false;
		world.graphicsWorld.attach(this.doorObject);

		const outward = Utils.cannonVector(new THREE.Vector3(this.sideMultiplier, 0.2, 0))
			.vmul(3, new CANNON.Vec3());
		body.velocity.vadd(outward, body.velocity);
		body.angularVelocity.vadd(new CANNON.Vec3(0, this.sideMultiplier * 2, 0), body.angularVelocity);
	}
}
