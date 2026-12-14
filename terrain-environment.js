import * as THREE from './vendor/three/three.module.js';
import { sceneManifest } from './terrain-height-detail.js';
import { fogRange, skyColors, skyTexture } from './scene-atmosphere.js';
import { applyGroundMaterial } from './ground-material.js';
import { versionedAsset } from './asset-url.js';

const groundFadeMs = 320;

export function temperatureColor(temperature) {
  const value = Math.max(1000, Math.min(40000, temperature)) / 100;
  const red = value <= 66 ? 255 : 329.698727446 * (value - 60) ** -.1332047592;
  const green = value <= 66 ? 99.4708025861 * Math.log(value) - 161.1195681661 : 288.1221695283 * (value - 60) ** -.0755148492;
  const blue = value >= 66 ? 255 : value <= 19 ? 0 : 138.5177312231 * Math.log(value - 10) - 305.0447927307;
  return new THREE.Color().setRGB(...[red, green, blue].map(component => Math.max(0, Math.min(255, component)) / 255), THREE.SRGBColorSpace);
}

export class TerrainEnvironment {
  constructor(terrain) {
    this.terrain = terrain;
    this.textures = [];
    this.revision = 0;
    this.fogStamp = '';
    this.groundMix = { value: 0 };
  }

  releaseSky() {
    const terrain = this.terrain;
    terrain.scene.background = terrain.baseBackground || null;
    terrain.scene.environment = null;
    terrain.scene.environmentIntensity = 1;
    terrain.props?.setEnvironment?.(null);
    this.sky?.dispose();
    this.sky = null;
    this.environmentMap?.dispose();
    this.environmentMap = null;
    this.skySettings = null;
    this.fogStamp = '';
    terrain.scene.fog = null;
  }

  clear() {
    this.revision++;
    this.releaseSky();
    this.releaseGroundTextures();
    this.groundReady = false;
    this.groundFadeStart = null;
    this.groundMix.value = 0;
    const terrain = this.terrain;
    terrain.sunDirection = new THREE.Vector3(-500, 1400, 700).normalize();
    terrain.sun.color.set('#fff0d3');
    terrain.sun.intensity = 1.4;
    terrain.sun.target.position.set(0, 0, 0);
    terrain.sun.position.set(-500, 1400, 700);
    terrain.hemisphere.color.set('#d9e5c8');
    terrain.hemisphere.groundColor.set('#38402b');
    terrain.hemisphere.intensity = 1.5;
    const metadata = terrain.renderer.domElement.dataset;
    for (const key of ['skyWorld', 'fogNearMetres', 'fogFarMetres', 'environmentLighting', 'groundLayers', 'groundSurface']) delete metadata[key];
  }

  releaseGroundTextures() {
    for (const texture of this.textures) texture.dispose();
    this.textures = [];
  }

  async load(map) {
    const revision = ++this.revision;
    if (!this.groundReady) this.releaseGroundTextures();
    let failed = false;
    try {
      const record = (await sceneManifest())[map.id];
      if (revision !== this.revision) return;
      if (!record) return false;
      if (record.sky && this.skySettings !== record.sky) this.skyFor(record.sky);
      const reflected = this.loadReflections();
      if (this.groundReady) return reflected;
      const landscape = record.landscape;
      const loader = new THREE.TextureLoader();
      const files = [...landscape.files, ...landscape.layers.map(layer => layer + '.webp'), '@ground-surface.webp'];
      const textures = await Promise.all(files.map(async (filename, index) => {
        const path = filename.startsWith('@') ? 'assets/material-surfaces/' + filename.slice(1) : landscape.directory + '/' + filename;
        const texture = await loader.loadAsync(versionedAsset('./' + path, record.files?.[path]?.sha256));
        if (failed || revision !== this.revision) { texture.dispose(); return null; }
        this.textures.push(texture);
        const isAlbedo = index >= landscape.files.length && !filename.startsWith('@');
        texture.colorSpace = isAlbedo ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.flipY = !filename.startsWith('@');
        texture.wrapS = texture.wrapT = isAlbedo ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        const anisotropy = this.terrain.renderProfile === 'high' ? 8 : this.terrain.renderProfile === 'low' ? 2 : 4;
        texture.anisotropy = Math.min(anisotropy, this.terrain.renderer.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;
        return texture;
      }));
      if (revision !== this.revision) return;
      const terrain = this.terrain;
      const masks = textures.slice(0, landscape.files.length);
      const layers = textures.slice(landscape.files.length, -1);
      for (const material of [terrain.terrainMaterial, terrain.detail.detailMaterial]) {
        if (material) applyGroundMaterial(material, terrain, landscape, masks, layers, textures.at(-1), this.groundMix);
      }
      this.groundReady = true;
      this.groundFadeStart = null;
      Object.assign(terrain.renderer.domElement.dataset, { groundLayers: String(layers.length), groundSurface: 'normal-roughness-atlas' });
      terrain.invalidate();
      return reflected;
    } catch (error) {
      failed = true;
      if (revision === this.revision && !this.groundReady) {
        this.releaseGroundTextures();
        this.terrain.renderer.domElement.dataset.groundLayers = 'error';
      }
      return false;
    }
  }

  skyFor(settings) {
    if (!settings) return;
    this.releaseSky();
    const terrain = this.terrain;
    const pitch = settings.sun.pitch * Math.PI / 180;
    const yaw = settings.sun.yaw * Math.PI / 180;
    const sun = new THREE.Vector3(-Math.cos(pitch) * Math.cos(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.sin(yaw)).normalize();
    terrain.sunDirection = sun;
    terrain.sun.color.copy(temperatureColor(settings.sun.temperature));
    terrain.sun.intensity = 2;
    terrain.sun.target.position.copy(terrain.controls.target);
    terrain.sun.position.copy(terrain.sun.target.position).addScaledVector(sun, 1000);
    if (!terrain.sun.target.parent) terrain.scene.add(terrain.sun.target);
    terrain.shadowRevision = (terrain.shadowRevision || 0) + 1;
    const colors = skyColors(settings);
    terrain.hemisphere.intensity = 1.25 * settings.skyLightIntensity;
    terrain.hemisphere.color.copy(colors.horizon);
    terrain.hemisphere.groundColor.copy(colors.ground);
    this.sky = skyTexture(settings, sun, terrain.sun.color);
    terrain.scene.background = this.sky;
    this.skySettings = settings;
    const range = fogRange(settings.fog, terrain);
    terrain.scene.fog = new THREE.Fog(colors.horizon, range.near, range.far);
    Object.assign(terrain.renderer.domElement.dataset, {
      environmentLighting: 'direct',
      fogNearMetres: String(range.near / terrain.metresToWorld),
      fogFarMetres: String(range.far / terrain.metresToWorld),
      skyWorld: settings.world
    });
    terrain.invalidate();
  }

  loadReflections() {
    const terrain = this.terrain;
    if (!this.sky || this.environmentMap || !terrain.renderer.isWebGLRenderer) return true;
    const generator = new THREE.PMREMGenerator(terrain.renderer);
    try {
      this.environmentMap = generator.fromEquirectangular(this.sky);
      terrain.scene.environment = this.environmentMap.texture;
      // A modest fill on ordinary rough surfaces keeps the preview exposure stable.
      // Props use their own material-specific reflection strengths.
      terrain.scene.environmentIntensity = .12 * this.skySettings.skyLightIntensity;
      terrain.props?.setEnvironment?.(this.environmentMap.texture, this.skySettings.skyLightIntensity);
      terrain.renderer.domElement.dataset.environmentLighting = 'sky-reflection';
      terrain.invalidate();
      return true;
    } catch {
      return false;
    } finally {
      generator.dispose();
    }
  }

  update(timestamp) {
    const terrain = this.terrain;
    if (this.groundReady && this.groundMix.value < 1) {
      this.groundFadeStart ??= timestamp;
      const time = Math.min(1, (timestamp - this.groundFadeStart) / groundFadeMs);
      this.groundMix.value = time * time * (3 - 2 * time);
      if (time < 1) terrain.invalidate();
    }
    if (!this.skySettings || !terrain.scene.fog) return;
    const range = fogRange(this.skySettings.fog, terrain);
    const stamp = range.near.toFixed(1) + ':' + range.far.toFixed(1);
    if (stamp === this.fogStamp) return;
    this.fogStamp = stamp;
    Object.assign(terrain.scene.fog, range);
    terrain.renderer.domElement.dataset.fogFarMetres = String(Math.round(range.far / terrain.metresToWorld));
  }
}
