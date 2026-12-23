import * as THREE from 'three';
import { DAY_LENGTH_SECONDS } from '../voxel/constants';
import { VoxelShaderUniforms } from './chunkManager';

export class SkySystem {
  readonly group = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  private sunMesh: THREE.Mesh;
  private moonMesh: THREE.Mesh;
  private stars: THREE.Points;
  private starMaterial: THREE.PointsMaterial;

  /** Normalized time of day in [0, 1): 0.0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight */
  timeOfDay = 0.22;

  private readonly daySky = new THREE.Color(0x7cc0ff);
  private readonly duskSky = new THREE.Color(0xdc7648);
  private readonly nightSky = new THREE.Color(0x0b1024);
  private readonly currentSky = new THREE.Color(0x7cc0ff);

  constructor(private scene: THREE.Scene) {
    this.sunLight = new THREE.DirectionalLight(0xfff8e8, 1.15);
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0xaad6ff, 0x4b5c3e, 0.65);
    this.scene.add(this.hemiLight);

    // Blocky Sun
    const sunGeo = new THREE.BoxGeometry(18, 18, 18);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff3a8, fog: false });
    this.sunMesh = new THREE.Mesh(sunGeo, sunMat);
    this.group.add(this.sunMesh);

    // Blocky Moon
    const moonGeo = new THREE.BoxGeometry(14, 14, 14);
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xd8e4ff, fog: false });
    this.moonMesh = new THREE.Mesh(moonGeo, moonMat);
    this.group.add(this.moonMesh);

    // Procedural Starfield
    const starCount = 500;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 240;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMaterial);
    this.group.add(this.stars);

    this.scene.add(this.group);
    this.scene.background = this.currentSky;
  }

  getSunLevel(): number {
    const angle = this.timeOfDay * Math.PI * 2;
    const sinY = Math.sin(angle);
    return Math.max(0, Math.min(1, (sinY + 0.18) / 0.55));
  }

  isNight(): boolean {
    return this.getSunLevel() < 0.25;
  }

  update(dt: number, playerPos: THREE.Vector3, uniforms?: VoxelShaderUniforms) {
    this.timeOfDay = (this.timeOfDay + dt / DAY_LENGTH_SECONDS) % 1;
    const angle = this.timeOfDay * Math.PI * 2;
    const sinY = Math.sin(angle);
    const cosX = Math.cos(angle);

    this.group.position.copy(playerPos);

    const orbitRadius = 210;
    this.sunMesh.position.set(cosX * orbitRadius, sinY * orbitRadius, -40);
    this.sunMesh.lookAt(playerPos);
    this.moonMesh.position.set(-cosX * orbitRadius, -sinY * orbitRadius, 40);
    this.moonMesh.lookAt(playerPos);
    this.stars.rotation.z = angle * 0.25;

    const sunLevel = this.getSunLevel();
    const twilight = Math.max(0, 1 - Math.abs(sinY) / 0.28);

    this.currentSky.copy(this.nightSky).lerp(this.daySky, sunLevel);
    if (twilight > 0) {
      this.currentSky.lerp(this.duskSky, twilight * 0.55);
    }

    this.scene.background = this.currentSky;
    this.starMaterial.opacity = Math.max(0, 1 - sunLevel * 1.8) * 0.9;

    // Directional and hemisphere lights (used by articulated mobs, dropped items, and viewmodel)
    this.sunLight.position.set(
      playerPos.x + cosX * 80,
      playerPos.y + Math.max(15, sinY * 80),
      playerPos.z - 30,
    );
    this.sunLight.intensity = 0.2 + sunLevel * 1.05;
    this.hemiLight.intensity = 0.22 + sunLevel * 0.55;
    this.hemiLight.color.copy(this.currentSky).lerp(new THREE.Color(0xffffff), 0.35);

    if (uniforms) {
      uniforms.uSunLevel.value = sunLevel;
      uniforms.uFogColor.value.copy(this.currentSky);
      uniforms.uDayColor.value.setRGB(
        1.0,
        0.97 - twilight * 0.14,
        0.94 - twilight * 0.25,
      );
      uniforms.uTime.value += dt;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.hemiLight);
    this.sunMesh.geometry.dispose();
    (this.sunMesh.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    this.stars.geometry.dispose();
    this.starMaterial.dispose();
  }
}
