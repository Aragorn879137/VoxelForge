import * as THREE from 'three';
import { DAY_LENGTH_SECONDS } from '../voxel/constants';
import { VoxelShaderUniforms } from './chunkManager';

export class SkySystem {
  readonly group = new THREE.Group();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  private sunMesh: THREE.Mesh;
  private sunHalo: THREE.Mesh;
  private moonMesh: THREE.Mesh;
  private stars: THREE.Points;
  private starMaterial: THREE.PointsMaterial;
  private cloudGroup = new THREE.Group();
  private cloudMaterial: THREE.MeshLambertMaterial;
  private cloudDrift = 0;
  private shadersEnabled = false;

  /** Normalized time of day in [0, 1): 0.0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight */
  timeOfDay = 0.22;

  private readonly daySky = new THREE.Color(0x7cc0ff);
  private readonly shaderDaySky = new THREE.Color(0x5faef9);
  private readonly duskSky = new THREE.Color(0xdc7648);
  private readonly nightSky = new THREE.Color(0x0b1024);
  private readonly currentSky = new THREE.Color(0x7cc0ff);
  private readonly sunDirVec = new THREE.Vector3(0.4, 0.85, -0.25);

  constructor(private scene: THREE.Scene) {
    this.sunLight = new THREE.DirectionalLight(0xfff8e8, 1.15);
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0xaad6ff, 0x4b5c3e, 0.65);
    this.scene.add(this.hemiLight);

    // Blocky Sun + soft glow halo (visible in Shaders mode)
    const sunGeo = new THREE.BoxGeometry(18, 18, 18);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff3a8, fog: false });
    this.sunMesh = new THREE.Mesh(sunGeo, sunMat);
    this.group.add(this.sunMesh);

    const haloGeo = new THREE.BoxGeometry(36, 36, 4);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.26,
      fog: false,
      depthWrite: false,
    });
    this.sunHalo = new THREE.Mesh(haloGeo, haloMat);
    this.sunHalo.visible = false;
    this.group.add(this.sunHalo);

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

    // Drifting blocky 3D clouds
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      fog: false,
    });
    for (let i = 0; i < 24; i++) {
      const w = 14 + ((i * 19) % 24);
      const d = 10 + ((i * 13) % 18);
      const h = 3.2;
      const cloud = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.cloudMaterial);
      const cx = (((i * 73) % 260) - 130);
      const cz = (((i * 131) % 260) - 130);
      cloud.position.set(cx, 108, cz);
      this.cloudGroup.add(cloud);
    }
    this.scene.add(this.cloudGroup);

    this.scene.add(this.group);
    this.scene.background = this.currentSky;
  }

  setShadersEnabled(enabled: boolean) {
    this.shadersEnabled = enabled;
    this.sunHalo.visible = enabled;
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
    this.sunHalo.position.set(cosX * (orbitRadius - 4), sinY * (orbitRadius - 4), -40);
    this.sunHalo.lookAt(playerPos);
    this.sunHalo.visible = this.shadersEnabled && sinY > -0.15;

    this.moonMesh.position.set(-cosX * orbitRadius, -sinY * orbitRadius, 40);
    this.moonMesh.lookAt(playerPos);
    this.stars.rotation.z = angle * 0.25;

    this.sunDirVec.set(cosX, Math.max(0.08, sinY), -0.19).normalize();

    const sunLevel = this.getSunLevel();
    const twilight = Math.max(0, 1 - Math.abs(sinY) / 0.28);

    const targetDay = this.shadersEnabled ? this.shaderDaySky : this.daySky;
    this.currentSky.copy(this.nightSky).lerp(targetDay, sunLevel);
    if (twilight > 0) {
      this.currentSky.lerp(this.duskSky, twilight * (this.shadersEnabled ? 0.68 : 0.55));
    }

    this.scene.background = this.currentSky;
    this.starMaterial.opacity = Math.max(0, 1 - sunLevel * 1.8) * 0.9;

    // Drift 3D clouds smoothly across the sky and tint them with time of day
    this.cloudDrift = (this.cloudDrift + dt * 1.6) % 260;
    this.cloudGroup.position.set(
      Math.floor(playerPos.x / 260) * 260 + this.cloudDrift - 130,
      0,
      Math.floor(playerPos.z / 260) * 260,
    );
    const cloudColor = new THREE.Color(0x28324c).lerp(new THREE.Color(0xffffff), sunLevel);
    if (twilight > 0) {
      cloudColor.lerp(new THREE.Color(0xffb478), twilight * (this.shadersEnabled ? 0.72 : 0.45));
    }
    this.cloudMaterial.color.copy(cloudColor);
    this.cloudMaterial.opacity = this.shadersEnabled ? 0.86 : 0.68;

    // Directional and hemisphere lights (used by mobs, dropped items, clouds, and held-item viewmodel)
    this.sunLight.position.set(
      playerPos.x + cosX * 80,
      playerPos.y + Math.max(15, sinY * 80),
      playerPos.z - 30,
    );
    this.sunLight.intensity = (0.2 + sunLevel * 1.05) * (this.shadersEnabled ? 1.15 : 1.0);
    this.hemiLight.intensity = 0.24 + sunLevel * 0.55;
    this.hemiLight.color.copy(this.currentSky).lerp(new THREE.Color(0xffffff), 0.35);

    if (uniforms) {
      uniforms.uSunLevel.value = sunLevel;
      uniforms.uSunDir.value.copy(this.sunDirVec);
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
    this.scene.remove(this.cloudGroup);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.hemiLight);
    this.sunMesh.geometry.dispose();
    (this.sunMesh.material as THREE.Material).dispose();
    this.sunHalo.geometry.dispose();
    (this.sunHalo.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    this.stars.geometry.dispose();
    this.starMaterial.dispose();
    this.cloudGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
    });
    this.cloudMaterial.dispose();
  }
}
