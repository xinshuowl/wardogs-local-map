// Average linear-light luminance of the eight shared landscape albedo tiles.
// It normalizes material detail against the same aerial exposure at every zoom.
const layerLuminance = { Grass: .079, Soil: .065, Rock: .093, Stones: .131, Forest: .046, Sand: .183, Snow: .751, Fields: .082 };
const detailMarker = '// wardogs terrain detail';

export function applyTerrainColor(material, terrain) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = shader => {
    previous(shader);
    shader.uniforms.atlasBrightness = terrain.brightnessUniform;
    shader.uniforms.atlasSaturation = terrain.saturationUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float atlasBrightness;\nuniform float atlasSaturation;\nconst vec3 atlasLumaWeights = vec3(0.2126, 0.7152, 0.0722);')
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + [
        'float aerialLuma = dot(diffuseColor.rgb, atlasLumaWeights);',
        'float aerialYellow = max(0.0, min(diffuseColor.r, diffuseColor.g) - diffuseColor.b) / max(aerialLuma, 0.01);',
        'float warmGround = smoothstep(0.10, 0.67, aerialYellow);',
        'vec3 aerialGrade = mix(vec3(aerialLuma), diffuseColor.rgb, atlasSaturation * mix(1.0, 0.72, warmGround));',
        'diffuseColor.rgb = aerialGrade * mix(vec3(1.0), vec3(0.42, 0.50, 0.45), warmGround) * atlasBrightness;',
        detailMarker
      ].join('\n'));
  };
  material.customProgramCacheKey = () => 'wardogs-terrain-aerial-v3';
}

export function applyGroundMaterial(material, terrain, landscape, masks, layers, surface, groundMix) {
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = shader => {
    previous(shader);
    masks.forEach((texture, index) => { shader.uniforms['groundMask' + index] = { value: texture }; });
    layers.forEach((texture, index) => { shader.uniforms['groundLayer' + index] = { value: texture }; });
    shader.uniforms.groundSurface = { value: surface };
    shader.uniforms.groundDetailMix = groundMix;
    shader.uniforms.groundMetres = { value: terrain.map.bounds[2] / 100 };
    shader.uniforms.groundFactor = { value: terrain.metresToWorld };
    const declarations = masks.map((_, index) => 'uniform sampler2D groundMask' + index + ';').concat(layers.map((_, index) => 'uniform sampler2D groundLayer' + index + ';')).join('\n');
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 groundUv; varying float groundDistance;').replace('#include <begin_vertex>', '#include <begin_vertex>\ngroundUv = vec2((position.x + 1024.0) / 2048.0, 1.0 - (position.z + 1024.0) / 2048.0);').replace('#include <project_vertex>', '#include <project_vertex>\ngroundDistance = length(mvPosition.xyz);');
    const weights = layers.map((_, index) => 'texture2D(groundMask' + Math.floor(index / 3) + ', groundUv).' + ['r', 'g', 'b'][index % 3]);
    const blended = layers.map((_, index) => {
      const period = landscape.layers[index] === 'Rock' ? '10.24' : '4.0';
      return `vec2 groundTile${index} = groundUv * groundMetres / ${period};
        groundBlend += texture2D(groundLayer${index}, groundTile${index}).rgb * groundWeight${index};
        if (groundRelief > 0.0) {
          vec2 surfaceUv${index} = vec2(fract(groundTile${index}.x), 1.0 - fract(groundTile${index}.y)) * (252.0 / 256.0) + vec2(2.0 / 256.0);
          surfaceUv${index}.y = (surfaceUv${index}.y + ${index.toFixed(1)}) / ${layers.length.toFixed(1)};
          groundSurfaceBlend += texture2D(groundSurface, surfaceUv${index}) * groundWeight${index};
        }`;
    }).join('\n');
    const referenceLuma = landscape.layers.map((name, index) => (layerLuminance[name] ?? .18).toFixed(3) + ' * groundWeight' + index).join(' + ');
    const logic = weights.map((weight, index) => 'float groundWeight' + index + ' = ' + weight + ';').join('\n') + `
      float groundTotal = ${layers.map((_, index) => 'groundWeight' + index).join(' + ')};
      vec3 groundBlend = vec3(0.0);
      vec4 groundSurfaceBlend = vec4(0.0);
      float groundFade = groundDetailMix * (1.0 - smoothstep(1300.0 * groundFactor, 4000.0 * groundFactor, groundDistance));
      float groundRelief = groundDetailMix * (1.0 - smoothstep(80.0 * groundFactor, 250.0 * groundFactor, groundDistance));
      if (groundTotal > 0.001 && groundFade > 0.0) {
        ${blended}
        vec3 layerColor = groundBlend / groundTotal;
        float layerLuma = max(dot(layerColor, atlasLumaWeights), 0.001);
        float meanLayerLuma = max((${referenceLuma}) / groundTotal, 0.001);
        float gradedLuma = dot(diffuseColor.rgb, atlasLumaWeights);
        float aerialVariation = clamp(gradedLuma / (meanLayerLuma * atlasBrightness), 0.6, 1.7);
        vec3 textured = mix(vec3(layerLuma), layerColor, atlasSaturation)
          * atlasBrightness * mix(1.0, aerialVariation, 0.34);
        float groundWeight = mix(0.92, 0.70, smoothstep(300.0 * groundFactor, 1300.0 * groundFactor, groundDistance)) * groundFade;
        diffuseColor.rgb = mix(diffuseColor.rgb, textured, groundWeight);
        groundSurfaceBlend /= groundTotal;
      } else { groundRelief = 0.0; }
    `;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + declarations + '\nuniform sampler2D groundSurface; uniform float groundDetailMix; varying vec2 groundUv; varying float groundDistance; uniform float groundMetres; uniform float groundFactor;')
      .replace(detailMarker, logic)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, groundSurfaceBlend.a, groundRelief);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (groundRelief > 0.0) {
          vec3 groundEast = (viewMatrix * vec4(1.0,0.0,0.0,0.0)).xyz;
          vec3 groundNorth = normalize(cross(normal, groundEast));
          groundEast = normalize(cross(groundNorth, normal));
          vec3 groundNormal = normalize(groundSurfaceBlend.rgb * 2.0 - 1.0);
          normal = normalize(mix(normal, mat3(groundEast, groundNorth, normal) * groundNormal, groundRelief));
        }`);
  };
  material.customProgramCacheKey = () => key + '-ground-detail-v4-' + masks.length + '-' + landscape.layers.join('-');
  material.needsUpdate = true;
}
