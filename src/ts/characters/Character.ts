import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as _ from 'lodash';
import * as Utils from '../core/FunctionLibrary';

import { KeyBinding } from '../core/KeyBinding';
import { VectorSpringSimulator } from '../physics/spring_simulation/VectorSpringSimulator';
import { RelativeSpringSimulator } from '../physics/spring_simulation/RelativeSpringSimulator';
import { Idle } from './character_states/Idle';
import { Falling } from './character_states/Falling';
import { EnteringVehicle } from './character_states/vehicles/EnteringVehicle';
import { ExitingVehicle } from './character_states/vehicles/ExitingVehicle';
import { OpenVehicleDoor as OpenVehicleDoor } from './character_states/vehicles/OpenVehicleDoor';
import { Driving } from './character_states/vehicles/Driving';
import { ExitingAirplane } from './character_states/vehicles/ExitingAirplane';
import { ICharacterAI } from '../interfaces/ICharacterAI';
import { World } from '../world/World';
import { IControllable } from '../interfaces/IControllable';
import { ICharacterState } from '../interfaces/ICharacterState';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Vehicle } from '../vehicles/Vehicle';
import { CollisionGroups } from '../enums/CollisionGroups';
import { CapsuleCollider } from '../physics/colliders/CapsuleCollider';
import { VehicleEntryInstance } from './VehicleEntryInstance';
import { SeatType } from '../enums/SeatType';
import { GroundImpactData } from './GroundImpactData';
import { ClosestObjectFinder } from '../core/ClosestObjectFinder';
import { Object3D } from 'three';
import { EntityType } from '../enums/EntityType';
import { Side } from '../enums/Side';

interface RagdollBoneDefinition
{
	name: string;
	parent: string | null;
	radius: number;
	mass: number;
	segmentChild?: string;
}

interface RagdollPart
{
	bone: THREE.Bone;
	body: CANNON.Body;
}

const ragdollBoneDefinitions: RagdollBoneDefinition[] = [
	{ name: 'body_IK', parent: null, radius: 0.18, mass: 2.5 },
	{ name: 'body_lower', parent: 'body_IK', radius: 0.18, mass: 2.5, segmentChild: 'body_upper' },
	{ name: 'body_upper', parent: 'body_lower', radius: 0.17, mass: 2.3, segmentChild: 'head' },
	{ name: 'head', parent: 'body_upper', radius: 0.14, mass: 1 },
	{ name: 'arm_upper.L', parent: 'body_IK', radius: 0.1, mass: 0.8, segmentChild: 'arm_lower.L' },
	{ name: 'arm_lower.L', parent: 'arm_upper.L', radius: 0.08, mass: 0.6 },
	{ name: 'arm_upper.R', parent: 'body_IK', radius: 0.1, mass: 0.8, segmentChild: 'arm_lower.R' },
	{ name: 'arm_lower.R', parent: 'arm_upper.R', radius: 0.08, mass: 0.6 },
	{ name: 'leg_upper.L', parent: 'body_IK', radius: 0.12, mass: 1.5, segmentChild: 'leg_lower.L' },
	{ name: 'leg_lower.L', parent: 'leg_upper.L', radius: 0.1, mass: 1 },
	{ name: 'leg_upper.R', parent: 'body_IK', radius: 0.12, mass: 1.5, segmentChild: 'leg_lower.R' },
	{ name: 'leg_lower.R', parent: 'leg_upper.R', radius: 0.1, mass: 1 }
];

export class Character extends THREE.Object3D implements IWorldEntity
{
	public updateOrder: number = 1;
	public entityType: EntityType = EntityType.Character;

	public height: number = 0;
	public tiltContainer: THREE.Group;
	public modelContainer: THREE.Group;
	public materials: THREE.Material[] = [];
	public mixer: THREE.AnimationMixer;
	public animations: any[];

	// Movement
	public acceleration: THREE.Vector3 = new THREE.Vector3();
	public velocity: THREE.Vector3 = new THREE.Vector3();
	public arcadeVelocityInfluence: THREE.Vector3 = new THREE.Vector3();
	public velocityTarget: THREE.Vector3 = new THREE.Vector3();
	public arcadeVelocityIsAdditive: boolean = false;

	public defaultVelocitySimulatorDamping: number = 0.8;
	public defaultVelocitySimulatorMass: number = 50;
	public velocitySimulator: VectorSpringSimulator;
	public moveSpeed: number = 4;
	public angularVelocity: number = 0;
	public orientation: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
	public orientationTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
	public defaultRotationSimulatorDamping: number = 0.5;
	public defaultRotationSimulatorMass: number = 10;
	public rotationSimulator: RelativeSpringSimulator;
	public viewVector: THREE.Vector3;
	public actions: { [action: string]: KeyBinding };
	public characterCapsule: CapsuleCollider;
	
	// Ray casting
	public rayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
	public rayHasHit: boolean = false;
	public rayCastLength: number = 0.57;
	public raySafeOffset: number = 0.03;
	public wantsToJump: boolean = false;
	public initJumpSpeed: number = -1;
	public groundImpactData: GroundImpactData = new GroundImpactData();
	public raycastBox: THREE.Mesh;
	
	public world: World;
	public charState: ICharacterState;
	public behaviour: ICharacterAI;
	public isNPC: boolean = false;
	public isRagdolling: boolean = false;
	public isRemotePlayer: boolean = false;
	public characterColor: string = '#ffffff';
	
	// Vehicles
	public controlledObject: IControllable;
	public occupyingSeat: VehicleSeat = null;
	public vehicleEntryInstance: VehicleEntryInstance = null;
	
	private physicsEnabled: boolean = true;
	private ragdollTimer: number = 0;
	private impactCooldown: number = 0;
	private pendingRagdollImpact: CANNON.Vec3 = null;
	private ragdollParts: RagdollPart[] = [];
	private ragdollConstraints: CANNON.Constraint[] = [];
	private ragdollRootOffset: THREE.Vector3 = new THREE.Vector3();
	private remoteTargetPosition: THREE.Vector3 = new THREE.Vector3();
	private remoteTargetQuaternion: THREE.Quaternion = new THREE.Quaternion();

	constructor(gltf: any)
	{
		super();

		this.readCharacterData(gltf);
		this.setAnimations(gltf.animations);

		// The visuals group is centered for easy character tilting
		this.tiltContainer = new THREE.Group();
		this.add(this.tiltContainer);

		// Model container is used to reliably ground the character, as animation can alter the position of the model itself
		this.modelContainer = new THREE.Group();
		this.modelContainer.position.y = -0.57;
		this.tiltContainer.add(this.modelContainer);
		this.modelContainer.add(gltf.scene);

		this.mixer = new THREE.AnimationMixer(gltf.scene);

		this.velocitySimulator = new VectorSpringSimulator(60, this.defaultVelocitySimulatorMass, this.defaultVelocitySimulatorDamping);
		this.rotationSimulator = new RelativeSpringSimulator(60, this.defaultRotationSimulatorMass, this.defaultRotationSimulatorDamping);

		this.viewVector = new THREE.Vector3();

		// Actions
		this.actions = {
			'up': new KeyBinding('KeyW'),
			'down': new KeyBinding('KeyS'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'run': new KeyBinding('ShiftLeft'),
			'jump': new KeyBinding('Space'),
			'use': new KeyBinding('KeyE'),
			'enter': new KeyBinding('KeyF'),
			'enter_passenger': new KeyBinding('KeyG'),
			'seat_switch': new KeyBinding('KeyX'),
			'primary': new KeyBinding('Mouse0'),
			'secondary': new KeyBinding('Mouse1'),
		};

		// Physics
		// Player Capsule
		this.characterCapsule = new CapsuleCollider({
			mass: 1,
			position: new CANNON.Vec3(),
			height: 0.5,
			radius: 0.25,
			segments: 8,
			friction: 0.0
		});
		// capsulePhysics.physical.collisionFilterMask = ~CollisionGroups.Trimesh;
		this.characterCapsule.body.shapes.forEach((shape) => {
			shape.collisionFilterMask = CollisionGroups.Default | CollisionGroups.Characters |
				CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles;
		});
		this.characterCapsule.body.allowSleep = false;

		// Move character to different collision group for raycasting
		this.characterCapsule.body.collisionFilterGroup = CollisionGroups.Characters;

		// Disable character rotation
		this.characterCapsule.body.fixedRotation = true;
		this.characterCapsule.body.updateMassProperties();

		// Ray cast debug
		const boxGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
		const boxMat = new THREE.MeshLambertMaterial({
			color: 0xff0000
		});
		this.raycastBox = new THREE.Mesh(boxGeo, boxMat);
		this.raycastBox.visible = false;

		// Physics pre/post step callback bindings
		this.characterCapsule.body.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };
		this.characterCapsule.body.postStep = (body: CANNON.Body) => { this.physicsPostStep(body, this); };

		// States
		this.setState(new Idle(this));
	}

	public setAnimations(animations: []): void
	{
		this.animations = animations;
	}

	public setArcadeVelocityInfluence(x: number, y: number = x, z: number = x): void
	{
		this.arcadeVelocityInfluence.set(x, y, z);
	}

	public setViewVector(vector: THREE.Vector3): void
	{
		this.viewVector.copy(vector).normalize();
	}

	/**
	 * Set state to the player. Pass state class (function) name.
	 * @param {function} State 
	 */
	public setState(state: ICharacterState): void
	{
		this.charState = state;
		this.charState.onInputChange();
	}

	public setPosition(x: number, y: number, z: number): void
	{
		if (this.physicsEnabled)
		{
			this.characterCapsule.body.previousPosition = new CANNON.Vec3(x, y, z);
			this.characterCapsule.body.position = new CANNON.Vec3(x, y, z);
			this.characterCapsule.body.interpolatedPosition = new CANNON.Vec3(x, y, z);
		}
		else
		{
			this.position.x = x;
			this.position.y = y;
			this.position.z = z;
		}
	}

	public resetVelocity(): void
	{
		this.velocity.x = 0;
		this.velocity.y = 0;
		this.velocity.z = 0;

		this.characterCapsule.body.velocity.x = 0;
		this.characterCapsule.body.velocity.y = 0;
		this.characterCapsule.body.velocity.z = 0;

		this.velocitySimulator.init();
	}

	public setArcadeVelocityTarget(velZ: number, velX: number = 0, velY: number = 0): void
	{
		this.velocityTarget.z = velZ;
		this.velocityTarget.x = velX;
		this.velocityTarget.y = velY;
	}

	public setOrientation(vector: THREE.Vector3, instantly: boolean = false): void
	{
		let lookVector = new THREE.Vector3().copy(vector).setY(0).normalize();
		this.orientationTarget.copy(lookVector);
		
		if (instantly)
		{
			this.orientation.copy(lookVector);
		}
	}

	public resetOrientation(): void
	{
		const forward = Utils.getForward(this);
		this.setOrientation(forward, true);
	}

	public setBehaviour(behaviour: ICharacterAI): void
	{
		behaviour.character = this;
		this.behaviour = behaviour;
	}

	public setColor(color: string): void
	{
		this.characterColor = color;
		this.materials.forEach((material) => {
			const colorMaterial = material as THREE.Material & { color?: THREE.Color };
			if (colorMaterial.color) colorMaterial.color.set(color);
		});
	}

	public setRemoteTransform(position: THREE.Vector3, quaternion: THREE.Quaternion): void
	{
		this.remoteTargetPosition.copy(position);
		this.remoteTargetQuaternion.copy(quaternion);
	}

	public knockdownFromImpact(impactVelocity: CANNON.Vec3): void
	{
		if (!this.isNPC || this.occupyingSeat !== null || this.isRagdolling ||
			this.pendingRagdollImpact !== null || this.impactCooldown > 0) return;

		this.resetControls();
		this.setState(new Falling(this));
		this.ragdollTimer = 2.2;
		this.impactCooldown = 3;
		this.pendingRagdollImpact = new CANNON.Vec3().copy(impactVelocity);
	}

	public setPhysicsEnabled(value: boolean): void {
		this.physicsEnabled = value;

		if (value === true)
		{
			this.world.physicsWorld.addBody(this.characterCapsule.body);
		}
		else
		{
			this.world.physicsWorld.remove(this.characterCapsule.body);
		}
	}

	public readCharacterData(gltf: any): void
	{
		gltf.scene.traverse((child) => {

			if (child.isMesh)
			{
				Utils.setupMeshProperties(child);

				if (child.material !== undefined)
				{
					const sourceMaterials = Array.isArray(child.material)
						? child.material
						: [child.material];
					const clonedMaterials = sourceMaterials.map((material: THREE.Material) => {
						const clone = material.clone();
						this.materials.push(clone);
						return clone;
					});
					child.material = Array.isArray(child.material) ? clonedMaterials : clonedMaterials[0];
				}
			}
		});
	}

	public handleKeyboardEvent(event: KeyboardEvent, code: string, pressed: boolean): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleKeyboardEvent(event, code, pressed);
		}
		else
		{
			// Free camera
			if (code === 'KeyC' && pressed === true && event.shiftKey === true)
			{
				this.resetControls();
				this.world.cameraOperator.characterCaller = this;
				this.world.inputManager.setInputReceiver(this.world.cameraOperator);
			}
			else if (code === 'KeyR' && pressed === true && event.shiftKey === true)
			{
				this.world.restartScenario();
			}
			else if (pressed && !event.repeat && !event.shiftKey && code === 'KeyN')
			{
				const forward = Utils.getForward(this);
				const spawnPosition = this.position.clone().add(forward.clone().multiplyScalar(5));
				this.world.spawnPedestrian(spawnPosition, forward);
			}
			else if (pressed && !event.repeat && !event.shiftKey &&
				(code === 'KeyQ' || code === 'KeyE') &&
				this.toggleNearbyVehicleDoor(code === 'KeyQ' ? Side.Left : Side.Right))
			{
				return;
			}
			else
			{
				for (const action in this.actions) {
					if (this.actions.hasOwnProperty(action)) {
						const binding = this.actions[action];
	
						if (_.includes(binding.eventCodes, code))
						{
							this.triggerAction(action, pressed);
						}
					}
				}
			}
		}
	}

	private toggleNearbyVehicleDoor(side: Side): boolean
	{
		const maxDistanceSquared = 3.5 * 3.5;
		let closestDoor: VehicleSeat['door'];
		let closestDistanceSquared = maxDistanceSquared;
		const doorPosition = new THREE.Vector3();

		this.world.vehicles.forEach((vehicle) => {
			vehicle.seats.forEach((seat) => {
				const door = seat.door;
				if (door === undefined || door.side !== side) return;

				door.doorObject.getWorldPosition(doorPosition);
				const distanceSquared = this.position.distanceToSquared(doorPosition);
				if (distanceSquared < closestDistanceSquared)
				{
					closestDoor = door;
					closestDistanceSquared = distanceSquared;
				}
			});
		});

		if (closestDoor === undefined) return false;
		closestDoor.toggle();
		return true;
	}

	public handleMouseButton(event: MouseEvent, code: string, pressed: boolean): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseButton(event, code, pressed);
		}
		else
		{
			for (const action in this.actions) {
				if (this.actions.hasOwnProperty(action)) {
					const binding = this.actions[action];

					if (_.includes(binding.eventCodes, code))
					{
						this.triggerAction(action, pressed);
					}
				}
			}
		}
	}

	public handleMouseMove(event: MouseEvent, deltaX: number, deltaY: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseMove(event, deltaX, deltaY);
		}
		else
		{
			this.world.cameraOperator.move(deltaX, deltaY);
		}
	}
	
	public handleMouseWheel(event: WheelEvent, value: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseWheel(event, value);
		}
		else
		{
			this.world.scrollTheTimeScale(value);
		}
	}

	public triggerAction(actionName: string, value: boolean): void
	{
		// Get action and set it's parameters
		let action = this.actions[actionName];

		if (action.isPressed !== value)
		{
			// Set value
			action.isPressed = value;

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;

			// Set the 'just' attributes
			if (value) action.justPressed = true;
			else action.justReleased = true;

			// Tell player to handle states according to new input
			this.charState.onInputChange();

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;
		}
	}

	public takeControl(): void
	{
		if (this.world !== undefined)
		{
			this.world.inputManager.setInputReceiver(this);
		}
		else
		{
			console.warn('Attempting to take control of a character that doesn\'t belong to a world.');
		}
	}

	public resetControls(): void
	{
		for (const action in this.actions) {
			if (this.actions.hasOwnProperty(action)) {
				this.triggerAction(action, false);
			}
		}
	}

	public update(timeStep: number): void
	{
		if (this.isRemotePlayer)
		{
			const interpolation = Math.min(1, timeStep * 12);
			this.position.lerp(this.remoteTargetPosition, interpolation);
			this.quaternion.slerp(this.remoteTargetQuaternion, interpolation);
			this.mixer?.update(timeStep);
			this.updateMatrixWorld();
			return;
		}

		if (this.pendingRagdollImpact !== null)
		{
			const impactVelocity = this.pendingRagdollImpact;
			this.pendingRagdollImpact = null;
			this.beginRagdoll(impactVelocity);
		}

		if (this.impactCooldown > 0) this.impactCooldown = Math.max(0, this.impactCooldown - timeStep);
		this.behaviour?.update(timeStep);
		this.vehicleEntryInstance?.update(timeStep);

		if (!this.isRagdolling) this.charState?.update(timeStep);
		if (this.isRagdolling)
		{
			if (this.ragdollParts.length > 0) this.feetRaycast();
			this.ragdollTimer -= timeStep;
			if (this.ragdollTimer <= 0 && this.rayHasHit) this.recoverFromRagdoll();
		}

		if (this.physicsEnabled && !this.isRagdolling) this.springMovement(timeStep);
		if (this.physicsEnabled && !this.isRagdolling) this.springRotation(timeStep);
		if (this.physicsEnabled && !this.isRagdolling) this.rotateModel();
		if (this.mixer !== undefined && !this.isRagdolling) this.mixer.update(timeStep);

		// Sync physics/graphics
		if (this.physicsEnabled)
		{
			if (this.isRagdolling && this.ragdollParts.length > 0)
			{
				this.syncRagdoll();
			}
			else
			{
				this.position.set(
					this.characterCapsule.body.interpolatedPosition.x,
					this.characterCapsule.body.interpolatedPosition.y,
					this.characterCapsule.body.interpolatedPosition.z
				);
				if (this.isRagdolling)
				{
					this.quaternion.copy(Utils.threeQuat(this.characterCapsule.body.interpolatedQuaternion));
				}
			}
		}
		else {
			let newPos = new THREE.Vector3();
			this.getWorldPosition(newPos);

			this.characterCapsule.body.position.copy(Utils.cannonVector(newPos));
			this.characterCapsule.body.interpolatedPosition.copy(Utils.cannonVector(newPos));
		}

		this.updateMatrixWorld();
	}

	private recoverFromRagdoll(): void
	{
		const body = this.characterCapsule.body;
		const rotation = Utils.threeQuat(body.interpolatedQuaternion);
		const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation);
		forward.y = 0;
		if (forward.lengthSq() < 0.001) forward.set(0, 0, 1);
		forward.normalize();

		const ragdollRoot = this.ragdollParts.find((part) => part.bone.name === 'body_IK');
		if (ragdollRoot)
		{
			body.velocity.copy(ragdollRoot.body.velocity);
		}
		this.setOrientation(forward, true);
		this.clearRagdoll(this.world);
		body.fixedRotation = true;
		body.updateMassProperties();
		body.shapes.forEach((shape) => {
			shape.collisionFilterMask = CollisionGroups.Default | CollisionGroups.Characters |
				CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles;
		});
		body.quaternion.setFromAxisAngle(
			new CANNON.Vec3(0, 1, 0),
			Math.atan2(forward.x, forward.z)
		);
		body.previousQuaternion.copy(body.quaternion);
		body.interpolatedQuaternion.copy(body.quaternion);
		body.angularVelocity.setZero();
		body.velocity.y = 0;
		body.wakeUp();
		this.position.copy(Utils.threeVector(body.position));
		this.quaternion.copy(Utils.threeQuat(body.quaternion));
		this.ragdollRootOffset.set(0, 0, 0);

		this.isRagdolling = false;
		this.ragdollTimer = 0;
		this.setState(new Idle(this));
	}

	private beginRagdoll(impactVelocity: CANNON.Vec3): void
	{
		if (!this.createRagdoll())
		{
			this.startCapsuleRagdoll(impactVelocity);
		}
		else
		{
			const velocity = this.ragdollImpactVelocity(impactVelocity);
			this.ragdollParts.forEach((part) => {
				part.body.velocity.copy(velocity);
				part.body.wakeUp();
			});

			const root = this.ragdollParts.find((part) => part.bone.name === 'body_IK');
			root.body.angularVelocity.set(impactVelocity.z * 0.2, 0, -impactVelocity.x * 0.2);
		}

		this.isRagdolling = true;
	}

	private createRagdoll(): boolean
	{
		if (!this.world || !this.physicsEnabled) return false;

		this.updateMatrixWorld(true);
		this.modelContainer.updateMatrixWorld(true);

		const bones: { [name: string]: THREE.Bone } = {};
		this.modelContainer.traverse((child) => {
			if (child instanceof THREE.Bone) bones[child.name] = child;
		});

		const missingBones = ragdollBoneDefinitions
			.filter((definition) => bones[definition.name] === undefined)
			.map((definition) => definition.name);
		if (missingBones.length > 0)
		{
			console.error(`Cannot create character ragdoll; model is missing bones: ${missingBones.join(', ')}`);
			return false;
		}

		const initialCharacterPosition = this.getWorldPosition(new THREE.Vector3());
		const initialCharacterRotation = this.getWorldQuaternion(new THREE.Quaternion());
		const rootBonePosition = bones.body_IK.getWorldPosition(new THREE.Vector3());
		this.ragdollRootOffset.copy(initialCharacterPosition.sub(rootBonePosition))
			.applyQuaternion(initialCharacterRotation.clone().inverse());

		ragdollBoneDefinitions.forEach((definition) => {
			const bone = bones[definition.name];
			const position = bone.getWorldPosition(new THREE.Vector3());
			const rotation = bone.getWorldQuaternion(new THREE.Quaternion());
			const body = new CANNON.Body({
				mass: definition.mass,
				position: Utils.cannonVector(position),
				collisionFilterGroup: CollisionGroups.Characters,
				collisionFilterMask: CollisionGroups.Default | CollisionGroups.Characters |
					CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles
			});
			body.quaternion.copy(Utils.cannonQuat(rotation));
			body.allowSleep = true;
			body.linearDamping = 0.05;
			body.angularDamping = 0.65;
			body.addShape(new CANNON.Sphere(definition.radius));

			if (definition.segmentChild)
			{
				const childPosition = bones[definition.segmentChild].getWorldPosition(new THREE.Vector3());
				const localDirection = childPosition.sub(position).applyQuaternion(rotation.clone().inverse());
				const segmentLength = localDirection.length();
				if (segmentLength > 0.02)
				{
					localDirection.normalize();
					const shapeRotation = new THREE.Quaternion().setFromUnitVectors(
						new THREE.Vector3(0, 1, 0),
						localDirection
					);
					body.addShape(
						new CANNON.Box(new CANNON.Vec3(
							definition.radius,
							segmentLength * 0.5,
							definition.radius
						)),
						Utils.cannonVector(localDirection.clone().multiplyScalar(segmentLength * 0.5)),
						Utils.cannonQuat(shapeRotation)
					);
				}
			}

			body.shapes.forEach((shape) => {
				shape.collisionFilterGroup = CollisionGroups.Characters;
				shape.collisionFilterMask = CollisionGroups.Default | CollisionGroups.Characters |
					CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles;
			});
			body.previousPosition.copy(body.position);
			body.interpolatedPosition.copy(body.position);
			body.previousQuaternion.copy(body.quaternion);
			body.interpolatedQuaternion.copy(body.quaternion);

			this.ragdollParts.push({ bone: bone, body: body });
			this.world.physicsWorld.addBody(body);
		});

		ragdollBoneDefinitions.forEach((definition) => {
			if (definition.parent === null) return;

			const parent = this.ragdollParts.find((part) => part.bone.name === definition.parent);
			const child = this.ragdollParts.find((part) => part.bone.name === definition.name);
			const jointPosition = child.bone.getWorldPosition(new THREE.Vector3());
			const constraint = new CANNON.PointToPointConstraint(
				parent.body,
				parent.body.pointToLocalFrame(Utils.cannonVector(jointPosition)),
				child.body,
				child.body.pointToLocalFrame(Utils.cannonVector(jointPosition)),
				100000
			);
			constraint.collideConnected = false;
			this.ragdollConstraints.push(constraint);
			this.world.physicsWorld.addConstraint(constraint);
		});

		this.world.physicsWorld.remove(this.characterCapsule.body);
		this.mixer?.stopAllAction();
		return true;
	}

	private startCapsuleRagdoll(impactVelocity: CANNON.Vec3): void
	{
		const body = this.characterCapsule.body;
		body.fixedRotation = false;
		body.updateMassProperties();
		body.shapes.forEach((shape) => {
			shape.collisionFilterMask = -1;
		});
		body.velocity.copy(this.ragdollImpactVelocity(impactVelocity));
		body.angularVelocity.set(impactVelocity.z * 0.2, 0, -impactVelocity.x * 0.2);
		body.wakeUp();
	}

	private ragdollImpactVelocity(impactVelocity: CANNON.Vec3): CANNON.Vec3
	{
		let velocityX = impactVelocity.x * 0.65;
		let velocityZ = impactVelocity.z * 0.65;
		const horizontalSpeed = Math.sqrt(velocityX * velocityX + velocityZ * velocityZ);
		if (horizontalSpeed > 8)
		{
			const scale = 8 / horizontalSpeed;
			velocityX *= scale;
			velocityZ *= scale;
		}

		return new CANNON.Vec3(velocityX, Math.max(1.5, impactVelocity.y * 0.25), velocityZ);
	}

	private syncRagdoll(): void
	{
		const root = this.ragdollParts.find((part) => part.bone.name === 'body_IK');
		if (!root) return;

		const rootPosition = Utils.threeVector(root.body.interpolatedPosition);
		const rootRotation = Utils.threeQuat(root.body.interpolatedQuaternion);
		this.position.copy(rootPosition)
			.add(this.ragdollRootOffset.clone().applyQuaternion(rootRotation));
		this.quaternion.copy(rootRotation);
		this.characterCapsule.body.position.copy(Utils.cannonVector(this.position));
		this.characterCapsule.body.previousPosition.copy(this.characterCapsule.body.position);
		this.characterCapsule.body.interpolatedPosition.copy(this.characterCapsule.body.position);
		this.characterCapsule.body.quaternion.copy(Utils.cannonQuat(rootRotation));
		this.characterCapsule.body.previousQuaternion.copy(this.characterCapsule.body.quaternion);
		this.characterCapsule.body.interpolatedQuaternion.copy(this.characterCapsule.body.quaternion);

		this.updateMatrixWorld(true);
		this.ragdollParts.forEach((part) => {
			const boneParent = part.bone.parent;
			if (!boneParent) return;

			const worldPosition = Utils.threeVector(part.body.interpolatedPosition);
			const worldRotation = Utils.threeQuat(part.body.interpolatedQuaternion);
			const localPosition = boneParent.worldToLocal(worldPosition);
			const parentRotation = boneParent.getWorldQuaternion(new THREE.Quaternion());
			part.bone.position.copy(localPosition);
			part.bone.quaternion.copy(parentRotation.inverse().multiply(worldRotation));
			part.bone.updateMatrixWorld(true);
		});
	}

	private clearRagdoll(world: World): void
	{
		this.ragdollConstraints.forEach((constraint) => {
			world.physicsWorld.removeConstraint(constraint);
		});
		this.ragdollParts.forEach((part) => {
			world.physicsWorld.remove(part.body);
		});
		this.ragdollConstraints = [];
		this.ragdollParts = [];
	}

	public inputReceiverInit(): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.inputReceiverInit();
			return;
		}

		this.world.cameraOperator.setRadius(1.6, true);
		this.world.cameraOperator.followMode = false;
		// this.world.dirLight.target = this;

		this.displayControls();
	}

	public displayControls(): void
	{
		this.world.updateControls([
			{
				keys: ['W', 'A', 'S', 'D'],
				desc: 'Movement'
			},
			{
				keys: ['Shift'],
				desc: 'Sprint'
			},
			{
				keys: ['Space'],
				desc: 'Jump'
			},
			{
				keys: ['F', 'or', 'G'],
				desc: 'Enter vehicle'
			},
			{
				keys: ['Q', 'E'],
				desc: 'Open / close left / right vehicle door nearby'
			},
			{
				keys: ['N'],
				desc: 'Spawn walking pedestrian'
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

	public inputReceiverUpdate(timeStep: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.inputReceiverUpdate(timeStep);
		}
		else
		{
			// Look in camera's direction
			this.viewVector = new THREE.Vector3().subVectors(this.position, this.world.camera.position);
			this.getWorldPosition(this.world.cameraOperator.target);
		}
		
	}

	public setAnimation(clipName: string, fadeIn: number): number
	{
		if (this.mixer !== undefined)
		{
			// gltf
			let clip = THREE.AnimationClip.findByName( this.animations, clipName );

			let action = this.mixer.clipAction(clip);
			if (action === null)
			{
				console.error(`Animation ${clipName} not found!`);
				return 0;
			}

			this.mixer.stopAllAction();
			action.fadeIn(fadeIn);
			action.play();

			return action.getClip().duration;
		}
	}

	public springMovement(timeStep: number): void
	{
		// Simulator
		this.velocitySimulator.target.copy(this.velocityTarget);
		this.velocitySimulator.simulate(timeStep);

		// Update values
		this.velocity.copy(this.velocitySimulator.position);
		this.acceleration.copy(this.velocitySimulator.velocity);
	}

	public springRotation(timeStep: number): void
	{
		// Spring rotation
		// Figure out angle between current and target orientation
		let angle = Utils.getSignedAngleBetweenVectors(this.orientation, this.orientationTarget);

		// Simulator
		this.rotationSimulator.target = angle;
		this.rotationSimulator.simulate(timeStep);
		let rot = this.rotationSimulator.position;

		// Updating values
		this.orientation.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
		this.angularVelocity = this.rotationSimulator.velocity;
	}

	public getLocalMovementDirection(): THREE.Vector3
	{
		const positiveX = this.actions.right.isPressed ? -1 : 0;
		const negativeX = this.actions.left.isPressed ? 1 : 0;
		const positiveZ = this.actions.up.isPressed ? 1 : 0;
		const negativeZ = this.actions.down.isPressed ? -1 : 0;

		return new THREE.Vector3(positiveX + negativeX, 0, positiveZ + negativeZ).normalize();
	}

	public getCameraRelativeMovementVector(): THREE.Vector3
	{
		const localDirection = this.getLocalMovementDirection();
		const flatViewVector = new THREE.Vector3(this.viewVector.x, 0, this.viewVector.z).normalize();

		return Utils.appplyVectorMatrixXZ(flatViewVector, localDirection);
	}

	public setCameraRelativeOrientationTarget(): void
	{
		if (this.vehicleEntryInstance === null)
		{
			let moveVector = this.getCameraRelativeMovementVector();
	
			if (moveVector.x === 0 && moveVector.y === 0 && moveVector.z === 0)
			{
				this.setOrientation(this.orientation);
			}
			else
			{
				this.setOrientation(moveVector);
			}
		}
	}

	public rotateModel(): void
	{
		this.lookAt(this.position.x + this.orientation.x, this.position.y + this.orientation.y, this.position.z + this.orientation.z);
		this.tiltContainer.rotation.z = (-this.angularVelocity * 2.3 * this.velocity.length());
		this.tiltContainer.position.setY((Math.cos(Math.abs(this.angularVelocity * 2.3 * this.velocity.length())) / 2) - 0.5);
	}

	public jump(initJumpSpeed: number = -1): void
	{
		this.wantsToJump = true;
		this.initJumpSpeed = initJumpSpeed;
	}

	public findVehicleToEnter(wantsToDrive: boolean): void
	{
		// reusable world position variable
		let worldPos = new THREE.Vector3();

		// Find best vehicle
		let vehicleFinder = new ClosestObjectFinder<Vehicle>(this.position, 10);
		this.world.vehicles.forEach((vehicle) =>
		{
			vehicleFinder.consider(vehicle, vehicle.position);
		});

		if (vehicleFinder.closestObject !== undefined)
		{
			let vehicle = vehicleFinder.closestObject;
			let vehicleEntryInstance = new VehicleEntryInstance(this);
			vehicleEntryInstance.wantsToDrive = wantsToDrive;

			// Find best seat
			let seatFinder = new ClosestObjectFinder<VehicleSeat>(this.position);
			for (const seat of vehicle.seats)
			{
				if (wantsToDrive)
				{
					// Consider driver seats
					if (seat.type === SeatType.Driver)
					{
						seat.seatPointObject.getWorldPosition(worldPos);
						seatFinder.consider(seat, worldPos);
					}
					// Consider passenger seats connected to driver seats
					else if (seat.type === SeatType.Passenger)
					{
						for (const connSeat of seat.connectedSeats)
						{
							if (connSeat.type === SeatType.Driver)
							{
								seat.seatPointObject.getWorldPosition(worldPos);
								seatFinder.consider(seat, worldPos);
								break;
							}
						}
					}
				}
				else
				{
					// Consider passenger seats
					if (seat.type === SeatType.Passenger)
					{
						seat.seatPointObject.getWorldPosition(worldPos);
						seatFinder.consider(seat, worldPos);
					}
				}
			}

			if (seatFinder.closestObject !== undefined)
			{
				let targetSeat = seatFinder.closestObject;
				vehicleEntryInstance.targetSeat = targetSeat;

				let entryPointFinder = new ClosestObjectFinder<Object3D>(this.position);

				for (const point of targetSeat.entryPoints) {
					point.getWorldPosition(worldPos);
					entryPointFinder.consider(point, worldPos);
				}

				if (entryPointFinder.closestObject !== undefined)
				{
					vehicleEntryInstance.entryPoint = entryPointFinder.closestObject;
					this.triggerAction('up', true);
					this.vehicleEntryInstance = vehicleEntryInstance;
				}
			}
		}
	}

	public enterVehicle(seat: VehicleSeat, entryPoint: THREE.Object3D): void
	{
		this.resetControls();

		if (seat.door?.rotation < 0.5)
		{
			this.setState(new OpenVehicleDoor(this, seat, entryPoint));
		}
		else
		{
			this.setState(new EnteringVehicle(this, seat, entryPoint));
		}
	}

	public teleportToVehicle(vehicle: Vehicle, seat: VehicleSeat): void
	{
		this.resetVelocity();
		this.rotateModel();
		this.setPhysicsEnabled(false);
		(vehicle as unknown as THREE.Object3D).attach(this);

		this.setPosition(seat.seatPointObject.position.x, seat.seatPointObject.position.y + 0.6, seat.seatPointObject.position.z);
		this.quaternion.copy(seat.seatPointObject.quaternion);

		this.occupySeat(seat);
		this.setState(new Driving(this, seat));

		this.startControllingVehicle(vehicle, seat);
	}

	public startControllingVehicle(vehicle: IControllable, seat: VehicleSeat): void
	{
		if (this.controlledObject !== vehicle)
		{
			this.transferControls(vehicle);
			this.resetControls();
	
			this.controlledObject = vehicle;
			this.controlledObject.allowSleep(false);
			vehicle.inputReceiverInit();
	
			vehicle.controllingCharacter = this;
		}
	}

	public transferControls(entity: IControllable): void
	{
		// Currently running through all actions of this character and the vehicle,
		// comparing keycodes of actions and based on that triggering vehicle's actions
		// Maybe we should ask input manager what's the current state of the keyboard
		// and read those values... TODO
		for (const action1 in this.actions) {
			if (this.actions.hasOwnProperty(action1)) {
				for (const action2 in entity.actions) {
					if (entity.actions.hasOwnProperty(action2)) {

						let a1 = this.actions[action1];
						let a2 = entity.actions[action2];

						a1.eventCodes.forEach((code1) => {
							a2.eventCodes.forEach((code2) => {
								if (code1 === code2)
								{
									entity.triggerAction(action2, a1.isPressed);
								}
							});
						});
					}
				}
			}
		}
	}

	public stopControllingVehicle(): void
	{
		if (this.controlledObject?.controllingCharacter === this)
		{
			this.controlledObject.allowSleep(true);
			this.controlledObject.controllingCharacter = undefined;
			this.controlledObject.resetControls();
			this.controlledObject = undefined;
			this.inputReceiverInit();
		}
	}

	public exitVehicle(): void
	{
		if (this.occupyingSeat !== null)
		{
			if (this.occupyingSeat.vehicle.entityType === EntityType.Airplane)
			{
				this.setState(new ExitingAirplane(this, this.occupyingSeat));
			}
			else
			{
				this.setState(new ExitingVehicle(this, this.occupyingSeat));
			}
			
			this.stopControllingVehicle();
		}
	}

	public occupySeat(seat: VehicleSeat): void
	{
		this.occupyingSeat = seat;
		seat.occupiedBy = this;
	}

	public leaveSeat(): void
	{
		if (this.occupyingSeat !== null)
		{
			this.occupyingSeat.occupiedBy = null;
			this.occupyingSeat = null;
		}
	}

	public physicsPreStep(body: CANNON.Body, character: Character): void
	{
		character.feetRaycast();

		// Raycast debug
		if (character.rayHasHit)
		{
			if (character.raycastBox.visible) {
				character.raycastBox.position.x = character.rayResult.hitPointWorld.x;
				character.raycastBox.position.y = character.rayResult.hitPointWorld.y;
				character.raycastBox.position.z = character.rayResult.hitPointWorld.z;
			}
		}
		else
		{
			if (character.raycastBox.visible) {
				character.raycastBox.position.set(body.position.x, body.position.y - character.rayCastLength - character.raySafeOffset, body.position.z);
			}
		}
	}

	public feetRaycast(): void
	{
		// Player ray casting
		const ragdollRoot = this.ragdollParts.find((part) => part.bone.name === 'body_IK');
		const body = ragdollRoot ? ragdollRoot.body : this.characterCapsule.body;
		const start = new CANNON.Vec3(body.position.x, body.position.y, body.position.z);
		const rayLength = ragdollRoot ? 2 : this.rayCastLength + this.raySafeOffset;
		const end = new CANNON.Vec3(body.position.x, body.position.y - rayLength, body.position.z);
		// Raycast options
		const rayCastOptions = {
			collisionFilterMask: CollisionGroups.Default | CollisionGroups.TrimeshColliders |
				CollisionGroups.Vehicles,
			skipBackfaces: true      /* ignore back faces */
		};
		// Cast the ray
		this.rayHasHit = this.world.physicsWorld.raycastClosest(start, end, rayCastOptions, this.rayResult);
	}

	public physicsPostStep(body: CANNON.Body, character: Character): void
	{
		if (character.isRagdolling) return;

		// Get velocities
		let simulatedVelocity = new THREE.Vector3(body.velocity.x, body.velocity.y, body.velocity.z);

		// Take local velocity
		let arcadeVelocity = new THREE.Vector3().copy(character.velocity).multiplyScalar(character.moveSpeed);
		// Turn local into global
		arcadeVelocity = Utils.appplyVectorMatrixXZ(character.orientation, arcadeVelocity);

		let newVelocity = new THREE.Vector3();

		// Additive velocity mode
		if (character.arcadeVelocityIsAdditive)
		{
			newVelocity.copy(simulatedVelocity);

			let globalVelocityTarget = Utils.appplyVectorMatrixXZ(character.orientation, character.velocityTarget);
			let add = new THREE.Vector3().copy(arcadeVelocity).multiply(character.arcadeVelocityInfluence);

			if (Math.abs(simulatedVelocity.x) < Math.abs(globalVelocityTarget.x * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.x, arcadeVelocity.x)) { newVelocity.x += add.x; }
			if (Math.abs(simulatedVelocity.y) < Math.abs(globalVelocityTarget.y * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.y, arcadeVelocity.y)) { newVelocity.y += add.y; }
			if (Math.abs(simulatedVelocity.z) < Math.abs(globalVelocityTarget.z * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.z, arcadeVelocity.z)) { newVelocity.z += add.z; }
		}
		else
		{
			newVelocity = new THREE.Vector3(
				THREE.MathUtils.lerp(simulatedVelocity.x, arcadeVelocity.x, character.arcadeVelocityInfluence.x),
				THREE.MathUtils.lerp(simulatedVelocity.y, arcadeVelocity.y, character.arcadeVelocityInfluence.y),
				THREE.MathUtils.lerp(simulatedVelocity.z, arcadeVelocity.z, character.arcadeVelocityInfluence.z),
			);
		}

		// If we're hitting the ground, stick to ground
		if (character.rayHasHit)
		{
			// Flatten velocity
			newVelocity.y = 0;

			// Move on top of moving objects
			if (character.rayResult.body.mass > 0)
			{
				let pointVelocity = new CANNON.Vec3();
				character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, pointVelocity);
				newVelocity.add(Utils.threeVector(pointVelocity));
			}

			// Measure the normal vector offset from direct "up" vector
			// and transform it into a matrix
			let up = new THREE.Vector3(0, 1, 0);
			let normal = new THREE.Vector3(character.rayResult.hitNormalWorld.x, character.rayResult.hitNormalWorld.y, character.rayResult.hitNormalWorld.z);
			let q = new THREE.Quaternion().setFromUnitVectors(up, normal);
			let m = new THREE.Matrix4().makeRotationFromQuaternion(q);

			// Rotate the velocity vector
			newVelocity.applyMatrix4(m);

			// Compensate for gravity
			// newVelocity.y -= body.world.physicsWorld.gravity.y / body.character.world.physicsFrameRate;

			// Apply velocity
			body.velocity.x = newVelocity.x;
			body.velocity.y = newVelocity.y;
			body.velocity.z = newVelocity.z;
			// Ground character
			body.position.y = character.rayResult.hitPointWorld.y + character.rayCastLength + (newVelocity.y / character.world.physicsFrameRate);
		}
		else
		{
			// If we're in air
			body.velocity.x = newVelocity.x;
			body.velocity.y = newVelocity.y;
			body.velocity.z = newVelocity.z;

			// Save last in-air information
			character.groundImpactData.velocity.x = body.velocity.x;
			character.groundImpactData.velocity.y = body.velocity.y;
			character.groundImpactData.velocity.z = body.velocity.z;
		}

		// Jumping
		if (character.wantsToJump)
		{
			// If initJumpSpeed is set
			if (character.initJumpSpeed > -1)
			{
				// Flatten velocity
				body.velocity.y = 0;
				let speed = Math.max(character.velocitySimulator.position.length() * 4, character.initJumpSpeed);
				body.velocity = Utils.cannonVector(character.orientation.clone().multiplyScalar(speed));
			}
			else {
				// Moving objects compensation
				let add = new CANNON.Vec3();
				character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, add);
				body.velocity.vsub(add, body.velocity);
			}

			// Add positive vertical velocity 
			body.velocity.y += 4;
			// Move above ground by 2x safe offset value
			body.position.y += character.raySafeOffset * 2;
			// Reset flag
			character.wantsToJump = false;
		}
	}

	public addToWorld(world: World): void
	{
		if (_.includes(world.characters, this))
		{
			console.warn('Adding character to a world in which it already exists.');
		}
		else
		{
			// Set world
			this.world = world;

			// Register character
			world.characters.push(this);

			// Register physics
			world.physicsWorld.addBody(this.characterCapsule.body);

			// Add to graphicsWorld
			world.graphicsWorld.add(this);
			world.graphicsWorld.add(this.raycastBox);

			// Shadow cascades
			this.materials.forEach((mat) =>
			{
				world.sky.csm.setupMaterial(mat);
			});
		}
	}

	public removeFromWorld(world: World): void
	{
		if (!_.includes(world.characters, this))
		{
			console.warn('Removing character from a world in which it isn\'t present.');
		}
		else
		{
			this.pendingRagdollImpact = null;
			this.clearRagdoll(world);
			this.isRagdolling = false;
			this.ragdollTimer = 0;

			if (world.inputManager.inputReceiver === this)
			{
				world.inputManager.inputReceiver = undefined;
			}

			this.world = undefined;

			// Remove from characters
			_.pull(world.characters, this);

			// Remove physics
			world.physicsWorld.remove(this.characterCapsule.body);
			this.characterCapsule.body.fixedRotation = true;
			this.characterCapsule.body.updateMassProperties();
			this.characterCapsule.body.angularVelocity.setZero();
			this.characterCapsule.body.shapes.forEach((shape) => {
				shape.collisionFilterMask = CollisionGroups.Default | CollisionGroups.Characters |
					CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles;
			});

			// Remove visuals
			world.graphicsWorld.remove(this);
			world.graphicsWorld.remove(this.raycastBox);
		}
	}
}