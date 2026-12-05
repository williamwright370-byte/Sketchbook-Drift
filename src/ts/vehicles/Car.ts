import * as CANNON from 'cannon';

import { Vehicle } from './Vehicle';
import { IControllable } from '../interfaces/IControllable';
import { KeyBinding } from '../core/KeyBinding';
import * as THREE from 'three';
import * as Utils from '../core/FunctionLibrary';
import { SpringSimulator } from '../physics/spring_simulation/SpringSimulator';
import { World } from '../world/World';
import { EntityType } from '../enums/EntityType';
import { Side } from '../enums/Side';

function getSideBounds(object: THREE.Object3D, side: number, worldToScene: THREE.Matrix4): THREE.Box3
{
	const bounds = new THREE.Box3().makeEmpty();
	const center = new THREE.Vector3();

	object.traverse((child: THREE.Object3D) => {
		if (child.type !== 'Mesh') return;

		const mesh = child as THREE.Mesh;
		const geometry = mesh.geometry as THREE.BufferGeometry;
		const positions = geometry.attributes.position;
		const index = geometry.index;
		const vertexCount = index === null ? positions.count : index.count;
		const meshToScene = worldToScene.clone().multiply(mesh.matrixWorld);

		for (let i = 0; i + 2 < vertexCount; i += 3)
		{
			const a = index === null ? i : index.getX(i);
			const b = index === null ? i + 1 : index.getX(i + 1);
			const c = index === null ? i + 2 : index.getX(i + 2);
			center.set(
				(positions.getX(a) + positions.getX(b) + positions.getX(c)) / 3,
				(positions.getY(a) + positions.getY(b) + positions.getY(c)) / 3,
				(positions.getZ(a) + positions.getZ(b) + positions.getZ(c)) / 3
			).applyMatrix4(meshToScene);

			if (center.x * side <= 0) continue;

			bounds.expandByPoint(new THREE.Vector3(positions.getX(a), positions.getY(a), positions.getZ(a)).applyMatrix4(meshToScene));
			bounds.expandByPoint(new THREE.Vector3(positions.getX(b), positions.getY(b), positions.getZ(b)).applyMatrix4(meshToScene));
			bounds.expandByPoint(new THREE.Vector3(positions.getX(c), positions.getY(c), positions.getZ(c)).applyMatrix4(meshToScene));
		}
	});

	return bounds;
}

function getSideGeometry(
	geometry: THREE.BufferGeometry,
	side: number,
	meshToScene: THREE.Matrix4
): THREE.BufferGeometry
{
	const positions = geometry.attributes.position;
	const index = geometry.index;
	const vertexCount = index === null ? positions.count : index.count;
	const center = new THREE.Vector3();
	const groups = geometry.groups.length > 0
		? geometry.groups
		: [{ start: 0, count: vertexCount, materialIndex: 0 }];
	const indices: number[] = [];
	const filteredGroups: { start: number; count: number; materialIndex: number; }[] = [];

	for (const group of groups)
	{
		const start = indices.length;

		for (let i = group.start; i + 2 < group.start + group.count; i += 3)
		{
			const a = index === null ? i : index.getX(i);
			const b = index === null ? i + 1 : index.getX(i + 1);
			const c = index === null ? i + 2 : index.getX(i + 2);
			center.set(
				(positions.getX(a) + positions.getX(b) + positions.getX(c)) / 3,
				(positions.getY(a) + positions.getY(b) + positions.getY(c)) / 3,
				(positions.getZ(a) + positions.getZ(b) + positions.getZ(c)) / 3
			).applyMatrix4(meshToScene);

			if (center.x * side > 0)
			{
				indices.push(a, b, c);
			}
		}

		if (indices.length > start)
		{
			filteredGroups.push({
				start: start,
				count: indices.length - start,
				materialIndex: group.materialIndex
			});
		}
	}

	const result = geometry.clone();
	result.setIndex(indices);
	result.clearGroups();
	filteredGroups.forEach((group) => {
		if (geometry.groups.length > 0) result.addGroup(group.start, group.count, group.materialIndex);
	});

	return result;
}

function createSidePart(
	scene: THREE.Object3D,
	source: THREE.Object3D,
	side: number,
	name: string,
	userData: { [key: string]: any }
): THREE.Object3D
{
	const worldToScene = new THREE.Matrix4().getInverse(scene.matrixWorld);
	const bounds = getSideBounds(source, side, worldToScene);
	if (bounds.isEmpty())
	{
		throw new Error('Nissan 180SX model is missing geometry for ' + name + '.');
	}

	const part = new THREE.Object3D();
	part.name = name;
	part.position.copy(bounds.getCenter(new THREE.Vector3()));
	part.userData = userData;
	scene.add(part);
	scene.updateMatrixWorld(true);

	const inversePartMatrix = new THREE.Matrix4().getInverse(part.matrixWorld);
	source.traverse((child: THREE.Object3D) => {
		if (child.type !== 'Mesh') return;

		const mesh = child as THREE.Mesh;
		const meshToScene = worldToScene.clone().multiply(mesh.matrixWorld);
		const geometry = getSideGeometry(mesh.geometry as THREE.BufferGeometry, side, meshToScene);
		if (geometry.index === null || geometry.index.count === 0) return;

		const partMesh = mesh.clone();
		partMesh.geometry = geometry;
		inversePartMatrix.clone().multiply(mesh.matrixWorld).decompose(
			partMesh.position,
			partMesh.quaternion,
			partMesh.scale
		);
		part.add(partMesh);
	});

	return part;
}

function prepareNissan180SX(gltf: any): boolean
{
	const scene: THREE.Object3D = gltf.scene;
	if (scene.userData.nissan180SXPrepared === true) return true;

	const model = scene.getObjectByName('RootNode');
	const chassis = scene.getObjectByName('chassis_ok');
	const frontAxle = scene.getObjectByName('wheels');
	const rearAxle = scene.getObjectByName('wheels2');
	const leftDoor = scene.getObjectByName('door_lf_ok');
	const rightDoor = scene.getObjectByName('door_rf_ok');
	const doorGlass = scene.getObjectByName('door_hi_glass_ok');
	const steeringWheel = scene.getObjectByName('steeringwheel');

	if (!model || !chassis || !frontAxle || !rearAxle || !leftDoor || !rightDoor || !doorGlass || !steeringWheel)
	{
		return false;
	}

	scene.updateMatrixWorld(true);

	const wheelAxles = [
		{ object: frontAxle, name: 'Front', steering: 'true', drive: 'fwd' },
		{ object: rearAxle, name: 'Rear', steering: 'false', drive: 'rwd' }
	];
	for (const axle of wheelAxles)
	{
		for (const side of [-1, 1])
		{
			const wheel = createSidePart(scene, axle.object, side, 'NissanWheel' + axle.name + (side < 0 ? 'Left' : 'Right'), {
				data: 'wheel',
				steering: axle.steering,
				drive: axle.drive
			});
			wheel.position.y += 0.05;
		}
		axle.object.parent.remove(axle.object);
	}

	const doorObjects = [
		{ object: leftDoor, name: 'NissanDoorLeftPivot', side: -1 },
		{ object: rightDoor, name: 'NissanDoorRightPivot', side: 1 }
	];
	for (const doorInfo of doorObjects)
	{
		const bounds = new THREE.Box3().setFromObject(doorInfo.object);
		const pivot = new THREE.Object3D();
		pivot.name = doorInfo.name;
		pivot.position.set(
			(bounds.min.x + bounds.max.x) / 2,
			(bounds.min.y + bounds.max.y) / 2,
			bounds.min.z
		);
		pivot.userData.side = doorInfo.side < 0 ? Side.Left : Side.Right;
		scene.add(pivot);
		scene.updateMatrixWorld(true);

		const originalDoorMatrix = doorInfo.object.matrixWorld.clone();
		doorInfo.object.parent.remove(doorInfo.object);
		pivot.add(doorInfo.object);
		new THREE.Matrix4().getInverse(pivot.matrixWorld).multiply(originalDoorMatrix).decompose(
			doorInfo.object.position,
			doorInfo.object.quaternion,
			doorInfo.object.scale
		);

		const glassPart = createSidePart(scene, doorGlass, doorInfo.side, doorInfo.name + 'Glass', {});
		const originalGlassMatrix = glassPart.matrixWorld.clone();
		scene.remove(glassPart);
		pivot.add(glassPart);
		new THREE.Matrix4().getInverse(pivot.matrixWorld).multiply(originalGlassMatrix).decompose(
			glassPart.position,
			glassPart.quaternion,
			glassPart.scale
		);
	}
	doorGlass.parent.remove(doorGlass);

	const leftEntry = new THREE.Object3D();
	leftEntry.name = 'NissanEntryLeft';
	leftEntry.position.set(-1.35, -0.55, -0.1);
	leftEntry.rotation.y = Math.PI / 2;
	scene.add(leftEntry);

	const rightEntry = new THREE.Object3D();
	rightEntry.name = 'NissanEntryRight';
	rightEntry.position.set(1.35, -0.55, -0.1);
	rightEntry.rotation.y = -Math.PI / 2;
	scene.add(rightEntry);

	const leftSeat = new THREE.Object3D();
	leftSeat.name = 'NissanDriverSeat';
	leftSeat.position.set(-0.4, -0.2, 0.4);
	leftSeat.rotation.y = Math.PI;
	leftSeat.userData = {
		data: 'seat',
		seat_type: 'driver',
		door_object: 'NissanDoorLeftPivot',
		entry_points: leftEntry.name,
		connected_seats: 'NissanPassengerSeat'
	};
	scene.add(leftSeat);

	const rightSeat = new THREE.Object3D();
	rightSeat.name = 'NissanPassengerSeat';
	rightSeat.position.set(0.4, -0.2, 0.4);
	rightSeat.rotation.y = Math.PI;
	rightSeat.userData = {
		data: 'seat',
		seat_type: 'passenger',
		door_object: 'NissanDoorRightPivot',
		entry_points: rightEntry.name,
		connected_seats: 'NissanDriverSeat'
	};
	scene.add(rightSeat);

	const camera = new THREE.Object3D();
	camera.name = 'NissanCamera';
	camera.position.set(-0.4, 0.55, 0.1);
	camera.userData.data = 'camera';
	scene.add(camera);

	const steeringWheelBounds = new THREE.Box3().setFromObject(steeringWheel);
	const steeringWheelPivot = new THREE.Object3D();
	steeringWheelPivot.name = 'NissanSteeringWheelPivot';
	steeringWheelPivot.position.copy(scene.worldToLocal(steeringWheelBounds.getCenter(new THREE.Vector3())));
	steeringWheelPivot.userData.data = 'steering_wheel';
	scene.add(steeringWheelPivot);
	scene.updateMatrixWorld(true);

	const originalSteeringWheelMatrix = steeringWheel.matrixWorld.clone();
	steeringWheelPivot.add(steeringWheel);
	new THREE.Matrix4().getInverse(steeringWheelPivot.matrixWorld).multiply(originalSteeringWheelMatrix).decompose(
		steeringWheel.position,
		steeringWheel.quaternion,
		steeringWheel.scale
	);

	const chassisBounds = new THREE.Box3().setFromObject(chassis);
	const chassisSize = chassisBounds.getSize(new THREE.Vector3());
	const collision = new THREE.Object3D();
	collision.name = 'NissanCollision';
	collision.position.copy(chassisBounds.getCenter(new THREE.Vector3()));
	collision.scale.copy(chassisSize).multiplyScalar(0.5);
	collision.userData = { data: 'collision', shape: 'box' };
	scene.add(collision);

	const guardRadius = 0.07;
	for (const side of [-1, 1])
	{
		for (const end of [-1, 1])
		{
			const guard = new THREE.Object3D();
			guard.name = 'NissanUnderbodyGuard';
			guard.position.set(
				side * chassisSize.x * 0.28,
				chassisBounds.min.y + guardRadius - 0.06,
				end * chassisSize.z * 0.2
			);
			guard.scale.setScalar(guardRadius);
			guard.userData = { data: 'collision', shape: 'sphere' };
			scene.add(guard);
		}
	}

	scene.userData.nissan180SXPrepared = true;
	scene.updateMatrixWorld(true);

	return true;
}

export class Car extends Vehicle implements IControllable
{
	public entityType: EntityType = EntityType.Car;
	public drive: string = 'awd';
	get speed(): number {
		return this._speed;
	}
	private _speed: number = 0;

	// private wheelsDebug: THREE.Mesh[] = [];
	private steeringWheel: THREE.Object3D;
	private airSpinTimer: number = 0;

	private steeringSimulator: SpringSimulator;
	private gear: number = 1;
	private rearFrictionSlip: number = 1.5;
	private baseRearFrictionSlip: number = 1.5;

	// Transmission
	private shiftTimer: number;
	private timeToShift: number = 0.2;

	private canTiltForwards: boolean = false;
	private characterWantsToExit: boolean = false;
	private nissan180SX: boolean;

	public static prepareModel(gltf: any): void
	{
		prepareNissan180SX(gltf);
	}

	constructor(gltf: any)
	{
		super(gltf, {
			radius: gltf.scene.userData.nissan180SXPrepared === true ? 0.35 : 0.25,
			suspensionStiffness: gltf.scene.userData.nissan180SXPrepared === true ? 200 : 20,
			suspensionRestLength: gltf.scene.userData.nissan180SXPrepared === true ? 0.25 : 0.35,
			maxSuspensionTravel: gltf.scene.userData.nissan180SXPrepared === true ? 0.15 : 1,
			frictionSlip: gltf.scene.userData.nissan180SXPrepared === true ? 1.5 : 0.8,
			dampingRelaxation: gltf.scene.userData.nissan180SXPrepared === true ? 10 : 2,
			dampingCompression: gltf.scene.userData.nissan180SXPrepared === true ? 10 : 2,
			rollInfluence: 0.8
		});

		this.nissan180SX = gltf.scene.userData.nissan180SXPrepared === true;
		this.baseRearFrictionSlip = this.nissan180SX ? 1.5 : 0.8;
		this.rearFrictionSlip = this.baseRearFrictionSlip;
		if (this.nissan180SX) this.drive = 'rwd';
		this.readCarData(gltf);

		this.collision.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };
		this.collision.addEventListener('collide', (event: any) => {
			const relativeVelocity = this.collision.velocity.vsub(event.body.velocity, new CANNON.Vec3());
			const npc = this.world?.characters.find((character) =>
				character.isNPC && character.characterCapsule.body === event.body
			);
			const relativeHorizontalSpeed = Math.sqrt(
				relativeVelocity.x * relativeVelocity.x + relativeVelocity.z * relativeVelocity.z
			);
			const carHorizontalSpeed = Math.sqrt(
				this.collision.velocity.x * this.collision.velocity.x +
				this.collision.velocity.z * this.collision.velocity.z
			);
			const isHardImpact = relativeHorizontalSpeed > 2.5 ||
				(carHorizontalSpeed > 8 && relativeHorizontalSpeed > 1.5);

			if (npc !== undefined && isHardImpact)
			{
				npc.knockdownFromImpact(relativeVelocity);
			}

		});

		this.actions = {
			'throttle': new KeyBinding('KeyW'),
			'reverse': new KeyBinding('KeyS'),
			'brake': new KeyBinding('Space'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'exitVehicle': new KeyBinding('KeyF'),
			'seat_switch': new KeyBinding('KeyX'),
			'view': new KeyBinding('KeyV'),
			'spawnPedestrian': new KeyBinding('KeyN'),
			'doorLeft': new KeyBinding('KeyQ'),
			'doorRight': new KeyBinding('KeyE'),
		};

		this.steeringSimulator = new SpringSimulator(60, 10, 0.6);
	}

	public noDirectionPressed(): boolean
	{
		let result = 
		!this.actions.throttle.isPressed &&
		!this.actions.reverse.isPressed &&
		!this.actions.left.isPressed &&
		!this.actions.right.isPressed;

		return result;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);
		this.checkDoorImpacts();

		const targetFrictionSlip = this.actions.brake.isPressed
			? (this.nissan180SX ? 0.25 : 0.4)
			: this.baseRearFrictionSlip;
		const gripBlend = Math.min(1, timeStep * 8);
		this.rearFrictionSlip += (targetFrictionSlip - this.rearFrictionSlip) * gripBlend;
		this.wheels.forEach((wheel) => {
			if (!wheel.steering)
			{
				this.rayCastVehicle.wheelInfos[wheel.rayCastWheelInfoIndex].frictionSlip = this.rearFrictionSlip;
			}
		});

		const tiresHaveContact = this.rayCastVehicle.numWheelsOnGround > 0;

		// Air spin
		if (!tiresHaveContact)
		{
			// Timer grows when car is off ground, resets once you touch the ground again
			this.airSpinTimer += timeStep;
			if (!this.actions.throttle.isPressed) this.canTiltForwards = true;
		}
		else
		{
			this.canTiltForwards = false;
			this.airSpinTimer = 0;
		}

		// Engine
		const engineForce = this.nissan180SX ? 1000 : 500;
		const maxGears = 5;
		const gearsMaxSpeeds = this.nissan180SX ? {
			'R': -8,
			'0': 0,
			'1': 9,
			'2': 16,
			'3': 25,
			'4': 36,
			'5': 45,
		} : {
			'R': -4,
			'0': 0,
			'1': 5,
			'2': 9,
			'3': 13,
			'4': 17,
			'5': 22,
		};

		if (this.shiftTimer > 0)
		{
			this.shiftTimer -= timeStep;
			if (this.shiftTimer < 0) this.shiftTimer = 0;
		}
		else
		{
			// Transmission 
			if (this.actions.reverse.isPressed)
			{
				const powerFactor = (gearsMaxSpeeds['R'] - this.speed) / Math.abs(gearsMaxSpeeds['R']);
				const force = (engineForce / this.gear) * (Math.abs(powerFactor) ** 1);

				this.applyEngineForce(this.nissan180SX ? -force : force);
			}
			else
			{
				const powerFactor = (gearsMaxSpeeds[this.gear] - this.speed) / (gearsMaxSpeeds[this.gear] - gearsMaxSpeeds[this.gear - 1]);

				if (powerFactor < 0.1 && this.gear < maxGears) this.shiftUp();
				else if (this.gear > 1 && powerFactor > 1.2) this.shiftDown();
				else if (this.actions.throttle.isPressed)
				{
					const force = (engineForce / this.gear) * (powerFactor ** 1);
					this.applyEngineForce(this.nissan180SX ? force : -force);
				}
			}
		}

		// Steering
		this.steeringSimulator.simulate(timeStep);
		this.setSteeringValue(this.steeringSimulator.position);
		if (this.steeringWheel !== undefined) this.steeringWheel.rotation.z = this.steeringSimulator.position * 2;

		const vehicleUp = this.collision.quaternion.vmult(new CANNON.Vec3(0, 1, 0));
		if (
			this.rayCastVehicle.numWheelsOnGround < 3 &&
			Math.abs(this.collision.velocity.length()) < 0.5 &&
			vehicleUp.y < 0
		)
		{
			this.collision.quaternion.copy(this.collision.initQuaternion);
			this.collision.previousQuaternion.copy(this.collision.initQuaternion);
			this.collision.interpolatedQuaternion.copy(this.collision.initQuaternion);
			this.collision.angularVelocity.set(0, 0, 0);
		}

		// Getting out
		if (this.characterWantsToExit && this.controllingCharacter !== undefined && this.controllingCharacter.charState.canLeaveVehicles)
		{
			let speed = this.collision.velocity.length();

			if (speed > 0.1 && speed < 4)
			{
				if (this.nissan180SX) this.forceCharacterOut();
				else this.triggerAction('brake', true);
			}
			else
			{
				this.forceCharacterOut();
			}
		}
	}

	public shiftUp(): void
	{
		this.gear++;
		this.shiftTimer = this.timeToShift;

		this.applyEngineForce(0);
	}

	public shiftDown(): void
	{
		this.gear--;
		this.shiftTimer = this.timeToShift;

		this.applyEngineForce(0);
	}

	public physicsPreStep(body: CANNON.Body, car: Car): void
	{
		// Constants
		const quat = Utils.threeQuat(body.quaternion);
		const forward = new THREE.Vector3(0, 0, this.nissan180SX ? -1 : 1).applyQuaternion(quat);
		const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
		const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);

		// Measure speed
		this._speed = this.collision.velocity.dot(Utils.cannonVector(forward));

		// Air spin
		// It takes 2 seconds until you have max spin air control since you leave the ground
		let airSpinInfluence = THREE.MathUtils.clamp(this.airSpinTimer / 2, 0, 1);
		airSpinInfluence *= THREE.MathUtils.clamp(this.speed, 0, 1);
		
		const flipSpeedFactor = THREE.MathUtils.clamp(1 - this.speed, 0, 1);
		const upFactor = (up.dot(new THREE.Vector3(0, -1, 0)) / 2) + 0.5;
		const flipOverInfluence = flipSpeedFactor * upFactor * 3;

		const maxAirSpinMagnitude = 2.0;
		const airSpinAcceleration = 0.15;
		const angVel = this.collision.angularVelocity;

		const spinVectorForward = Utils.cannonVector(forward.clone());
		const spinVectorRight = Utils.cannonVector(right.clone());

		const effectiveSpinVectorForward = Utils.cannonVector(forward.clone().multiplyScalar(airSpinAcceleration * (airSpinInfluence + flipOverInfluence)));
		const effectiveSpinVectorRight = Utils.cannonVector(right.clone().multiplyScalar(airSpinAcceleration * (airSpinInfluence)));

		const gyroStrength = car.world?.params.Gyroscope_Enabled
			? car.world.params.Gyroscope_Strength
			: 0;
		if (gyroStrength > 0 && car.rayCastVehicle.numWheelsOnGround >= 2)
		{
			const worldUp = new CANNON.Vec3(0, 1, 0);
			const currentUp = Utils.cannonVector(up);
			const tiltError = currentUp.cross(worldUp, new CANNON.Vec3());
			const yawRate = body.angularVelocity.dot(worldUp);
			const tiltAngularVelocity = new CANNON.Vec3(
				body.angularVelocity.x,
				body.angularVelocity.y - yawRate,
				body.angularVelocity.z
			);
			const springStrength = body.mass * 9.81 * gyroStrength;
			const dampingStrength = body.mass * 1.25 * gyroStrength;
			const stabilizingTorque = tiltError.scale(springStrength)
				.vsub(tiltAngularVelocity.scale(dampingStrength), new CANNON.Vec3());
			body.torque.vadd(stabilizingTorque, body.torque);
		}

		// Right
		if (this.actions.right.isPressed && !this.actions.left.isPressed) {
			if (angVel.dot(spinVectorForward) < maxAirSpinMagnitude) {
				angVel.vadd(effectiveSpinVectorForward, angVel);
			}
		} else
		// Left
		if (this.actions.left.isPressed && !this.actions.right.isPressed) {
			if (angVel.dot(spinVectorForward) > -maxAirSpinMagnitude) {
				angVel.vsub(effectiveSpinVectorForward, angVel);
			}
		}

		// Forwards
		if (this.canTiltForwards && this.actions.throttle.isPressed && !this.actions.reverse.isPressed) {
			if (angVel.dot(spinVectorRight) < maxAirSpinMagnitude) {
				angVel.vadd(effectiveSpinVectorRight, angVel);
			}
		} else
		// Backwards
		if (this.actions.reverse.isPressed && !this.actions.throttle.isPressed) {
			if (angVel.dot(spinVectorRight) > -maxAirSpinMagnitude) {
				angVel.vsub(effectiveSpinVectorRight, angVel);
			}
		}

		// Steering
		const horizontalVelocity = new THREE.Vector3(this.collision.velocity.x, 0, this.collision.velocity.z);
		const horizontalForward = new THREE.Vector3(forward.x, 0, forward.z);
		let driftCorrection = 0;
		if (horizontalVelocity.lengthSq() > 0.25 && horizontalForward.lengthSq() > 0.25)
		{
			horizontalVelocity.normalize();
			horizontalForward.normalize();
			driftCorrection = Utils.getSignedAngleBetweenVectors(horizontalVelocity, horizontalForward);
		}

		const maxSteerVal = this.nissan180SX ? 0.55 : 0.8;
		const speedFactor = this.nissan180SX
			? THREE.MathUtils.clamp(Math.abs(this.speed) * 0.08, 1, 1.6)
			: THREE.MathUtils.clamp(this.speed * 0.3, 1, Number.MAX_VALUE);

		if (this.actions.right.isPressed)
		{
			let steering = Math.min(-maxSteerVal / speedFactor, -driftCorrection);
			this.steeringSimulator.target = THREE.MathUtils.clamp(steering, -maxSteerVal, maxSteerVal);
		}
		else if (this.actions.left.isPressed)
		{
			let steering = Math.max(maxSteerVal / speedFactor, -driftCorrection);
			this.steeringSimulator.target = THREE.MathUtils.clamp(steering, -maxSteerVal, maxSteerVal);
		}
		else this.steeringSimulator.target = 0;

	}

	public onInputChange(): void {
		super.onInputChange();

		const brakeForce = 1000000;

		if (this.actions.exitVehicle.justPressed)
		{
			this.characterWantsToExit = true;
		}
		if (this.actions.exitVehicle.justReleased)
		{
			this.characterWantsToExit = false;
			this.triggerAction('brake', false);
		}
		if (this.actions.throttle.justReleased || this.actions.reverse.justReleased)
		{
			this.applyEngineForce(0);
		}
		if (this.actions.brake.justPressed)
		{
			if (!this.nissan180SX) this.setBrake(brakeForce, 'rwd');
		}
		if (this.actions.brake.justReleased)
		{
			if (!this.nissan180SX) this.setBrake(0, 'rwd');
		}
		if (this.actions.view.justPressed)
		{
			this.toggleFirstPersonView();
		}
		if (this.actions.spawnPedestrian.justPressed)
		{
			const forward = Utils.getForward(this);
			const spawnPosition = this.position.clone().add(forward.clone().multiplyScalar(5));
			this.world.spawnPedestrian(spawnPosition, forward);
		}
		if (this.actions.doorLeft.justPressed) this.toggleDoor(Side.Left);
		if (this.actions.doorRight.justPressed) this.toggleDoor(Side.Right);
	}

	private toggleDoor(side: Side): void
	{
		const seat = this.seats.find((vehicleSeat) => vehicleSeat.door?.side === side);
		seat?.door?.toggle();
	}

	private checkDoorImpacts(): void
	{
		if (!this.world) return;

		const right = Utils.getRight(this);
		this.seats.forEach((seat) => {
			const door = seat.door;
			if (!door || !door.achievingTargetRotation || door.targetRotation <= door.rotation) return;

			const doorBounds = new THREE.Box3().setFromObject(door.doorObject);
			doorBounds.expandByScalar(0.2);
			const direction = right.clone().multiplyScalar(door.side === Side.Left ? -1 : 1);
			const impactVelocity = new CANNON.Vec3(
				direction.x * 3 + this.collision.velocity.x * 0.25,
				0,
				direction.z * 3 + this.collision.velocity.z * 0.25
			);

			this.world.characters.forEach((character) => {
				if (
					character.isNPC &&
					doorBounds.distanceToPoint(Utils.threeVector(character.characterCapsule.body.position)) <= 0.3
				)
				{
					character.knockdownFromImpact(impactVelocity);
				}
			});
		});
	}

	public inputReceiverInit(): void
	{
		super.inputReceiverInit();

		this.world.updateControls([
			{
				keys: ['W', 'S'],
				desc: 'Accelerate, Brake / Reverse'
			},
			{
				keys: ['A', 'D'],
				desc: 'Steering'
			},
			{
				keys: ['Space'],
				desc: 'Handbrake / drift'
			},
			{
				keys: ['Q', 'E'],
				desc: 'Open / close left / right door'
			},
			{
				keys: ['N'],
				desc: 'Spawn walking pedestrian'
			},
			{
				keys: ['V'],
				desc: 'View select'
			},
			{
				keys: ['F'],
				desc: 'Exit vehicle'
			},
			{
				keys: ['Shift', '+', 'R'],
				desc: 'Respawn'
			},
			{
				keys: ['Shift', '+', 'C'],
				desc: 'Free camera'
			},
		]);
	}

	public readCarData(gltf: any): void
	{
		gltf.scene.traverse((child: THREE.Object3D) => {
			if (child.hasOwnProperty('userData'))
			{
				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'steering_wheel')
					{
						this.steeringWheel = child;
					}
				}
			}
		});
	}
}